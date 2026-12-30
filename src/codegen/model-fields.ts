import { isSafeFieldName } from '../types/plain-object';
import type { Fields } from './shorthand';
import { YamlModelError } from './types';
import type { FieldSpec, ModelSpec } from './types';

export const explicitImmutableMap = new WeakMap<ModelSpec, readonly string[]>();
export const explicitIgnoreMap = new WeakMap<ModelSpec, readonly string[]>();

/** Returns the YAML-declared `immutableFields` (excluding paths synthesized from nested field flags), if parsed by `parseModelsYaml`. */
export function explicitImmutableFieldsOf(model: ModelSpec): readonly string[] | undefined {
  return explicitImmutableMap.get(model);
}

/** Returns the YAML-declared `ignoreAttributesAtUpdate` (excluding paths synthesized from nested field flags), if parsed by `parseModelsYaml`. */
export function explicitIgnoreAttributesAtUpdateOf(model: ModelSpec): readonly string[] | undefined {
  return explicitIgnoreMap.get(model);
}

/** Segment arrays of fields carrying `flag`, preserving literal dotted keys. Array items and record values have no static path. */
export function flaggedPathSegments(
  fields: Fields,
  flag: 'immutable' | 'ignoreOnUpdate' | 'createOnly' | 'readOnly',
  prefix: readonly string[] = [],
): string[][] {
  return Object.entries(fields).flatMap(([key, spec]) => {
    const path = [...prefix, key];
    const nested = spec.kind === 'object' ? [spec.fields] : spec.kind === 'union' ? Object.values(spec.variants) : [];
    return [
      ...(spec[flag] === true ? [path] : []),
      ...nested.flatMap(child => flaggedPathSegments(child, flag, path)),
    ];
  });
}

/** Dot-paths of fields carrying `flag`. Array items and record values have no static path. */
export function flaggedPaths(
  fields: Fields,
  flag: 'immutable' | 'ignoreOnUpdate' | 'createOnly' | 'readOnly',
  prefix = '',
): string[] {
  const initial = prefix === '' ? [] : [prefix.replace(/\.$/, '')];
  return flaggedPathSegments(fields, flag, initial).map(segments => segments.join('.'));
}

export type Stage = 'get' | 'create' | 'set';

export const omittedAt = (spec: FieldSpec, stage: Stage): boolean =>
  stage === 'get' ? spec.writeOnly === true
    : spec.readOnly === true || (stage === 'set' && spec.createOnly === true);

export const excludedFromUpdate = (spec: FieldSpec): boolean =>
  spec.immutable === true || spec.ignoreOnUpdate === true || spec.validateOnUpdate === false || omittedAt(spec, 'set');

/** Dot-path entries for `fieldSchemas`; records use `*` and unions are kept whole. */
export function collectFieldSchemas(model: ModelSpec, excluded: ReadonlySet<string>, flaggedSegments: ReadonlySet<string>): Array<[string, FieldSpec]> {
  const out: Array<[string, FieldSpec]> = [];
  const seenPaths = new Set<string>();
  const excludedSeen = new Set<string>();
  const pathExcludedSkipped = new Set<string>();
  const activePaths = new Set<string>();
  const walk = (fields: Fields, prefix: string, segments: readonly string[], active: boolean): void => {
    for (const [key, spec] of Object.entries(fields)) {
      const path = prefix === '' ? key : `${prefix}.${key}`;
      const nextSegments = [...segments, key];
      const isFieldExcluded = excludedFromUpdate(spec) || flaggedSegments.has(JSON.stringify(nextSegments));
      const isPathExcluded = excluded.has(path);
      const isExcluded = isFieldExcluded || isPathExcluded;
      const on = active || spec.validateOnUpdate === true;
      // A literal dotted key and a nested field share one dot-path, so an exclusion cannot tell them apart.
      if (
        seenPaths.has(path) &&
        (
          (isPathExcluded && on) ||
          pathExcludedSkipped.has(path) ||
          (excludedSeen.has(path) && on && !isFieldExcluded) ||
          (isFieldExcluded && activePaths.has(path))
        )
      ) {
        throw new YamlModelError(`ambiguous excluded path "${path}": a literal dotted key collides with a nested field under validateOnUpdate`, path);
      }
      seenPaths.add(path);
      if (isExcluded) {
        excludedSeen.add(path);
        if (isPathExcluded && on) pathExcludedSkipped.add(path);
        continue;
      }
      if (on) {
        if (activePaths.has(path)) {
          throw new YamlModelError(`duplicate fieldSchemas path "${path}": a literal dotted key collides with a nested field`, path);
        }
        activePaths.add(path);
        out.push([path, spec]);
      }
      if (spec.kind === 'object') walk(spec.fields, path, nextSegments, on);
      else if (spec.kind === 'record') walk({ '*': spec.value }, path, [...nextSegments, '*'], on);
    }
  };
  walk(model.fields, '', [], model.validateOnUpdate === true || model.validateOnUpdate === 'strict');
  return out;
}

/** Project container defaults too, since a schema can return a default without parsing it. */
function stageDefault(spec: FieldSpec, value: unknown): unknown {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return spec.kind === 'array' ? value.map(item => stageDefault(spec.item, item)) : value;
  if (spec.kind === 'record') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, stageDefault(spec.value, item)]));
  }
  const project = (fields: Fields) => Object.fromEntries(
    Object.entries(value).flatMap(([key, item]) => {
      const child = Object.hasOwn(fields, key) ? fields[key] : undefined;
      return child === undefined ? [] : [[key, stageDefault(child, item)]];
    }),
  );
  if (spec.kind === 'object') return project(spec.fields);
  if (spec.kind === 'union') {
    const tag = (value as Record<string, unknown>)[spec.discriminator];
    if (typeof tag === 'string' && Object.hasOwn(spec.variants, tag)) {
      return { [spec.discriminator]: tag, ...project(spec.variants[tag]!) };
    }
  }
  return value;
}

function stageField(spec: FieldSpec, stage: Stage): FieldSpec {
  let staged: FieldSpec;
  switch (spec.kind) {
    case 'object': staged = { ...spec, fields: stageFields(spec.fields, stage) }; break;
    case 'array': staged = { ...spec, item: stageField(spec.item, stage) }; break;
    case 'record': staged = { ...spec, value: stageField(spec.value, stage) }; break;
    case 'union': {
      const variants = Object.fromEntries(
        Object.entries(spec.variants).map(([tag, fields]) => [tag, stageFields(fields, stage)]),
      );
      staged = { ...spec, variants };
      break;
    }
    default: return spec;
  }
  return spec.default === undefined ? staged : { ...staged, default: stageDefault(staged, spec.default) };
}

export function stageFields(fields: Fields, stage: Stage): Fields {
  return Object.fromEntries(
    Object.entries(fields).filter(([, spec]) => !omittedAt(spec, stage)).map(([key, spec]) => [key, stageField(spec, stage)]),
  );
}


export const PARAM_PATTERN = /^\$([A-Za-z_][A-Za-z0-9_]*)$/;

/** Returns the parameter name when `value` is a whole-value `"$name"` placeholder. */
export function paramName(value: unknown): string | undefined {
  const name = typeof value === 'string' ? PARAM_PATTERN.exec(value)?.[1] : undefined;
  return name !== undefined && isSafeFieldName(name) ? name : undefined;
}
