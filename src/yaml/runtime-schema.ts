import { softDeleteField } from '../converters/soft-delete';
import { explicitIgnoreAttributesAtUpdateOf, explicitImmutableFieldsOf, flaggedPathSegments } from '../codegen/parser';
import { stageFields } from '../codegen/generator';
import { hasUnsafeQuantifiers, normalizeDefaultValue } from '../codegen/shorthand';
import { YamlModelError } from '../codegen/types';
import type { FieldSpec, ModelSpec } from '../codegen/types';
import { isFieldValueSentinel } from '../types/firestore';
import { isPlainObject, setOwnProperty } from '../types/plain-object';
import type { StandardSchemaV1 } from '../types/schema';

type Fields = Readonly<Record<string, FieldSpec>>;
type Issue = StandardSchemaV1.Issue;
type PathKey = PropertyKey;
type Stage = 'get' | 'create' | 'set';

/** A compiled node validates `value` at `path`, pushing issues, and returns the (possibly transformed) output. */
type Node = (value: unknown, path: readonly PathKey[], issues: Issue[]) => unknown;

export const YAML_VENDOR = 'typed-firestore-odm-yaml';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

const fail = (issues: Issue[], path: readonly PathKey[], message: string): undefined => {
  issues.push({ message, path: [...path] });
  return undefined;
};

/** Deep clone of a default so that documents never share arrays/objects. */
function cloneDefault(value: unknown): unknown {
  if (value === null || typeof value !== 'object') return value;
  if (value instanceof Date) return new Date(value.getTime());
  if (Array.isArray(value)) return value.map(cloneDefault);
  const out: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) setOwnProperty(out, key, cloneDefault(item));
  return out;
}

const isValidDate = (value: unknown): value is Date => value instanceof Date && !Number.isNaN(value.getTime());

const isTimestampish = (value: unknown): boolean => {
  if (typeof value !== 'object' || value === null) return false;
  const rec = value as Record<string, unknown>;
  if (typeof rec.toDate === 'function') return true;
  return typeof rec.seconds === 'number' && typeof rec.nanoseconds === 'number';
};

function checkBounds(
  value: number, min: number | undefined, max: number | undefined, what: string, path: readonly PathKey[], issues: Issue[],
): void {
  if (min !== undefined && value < min) fail(issues, path, `${what} must be at least ${min}`);
  if (max !== undefined && value > max) fail(issues, path, `${what} must be at most ${max}`);
}

function compileObjectFields(fields: Fields): (value: Record<string, unknown>, path: readonly PathKey[], issues: Issue[], out: Record<string, unknown>) => void {
  const entries = Object.entries(fields).map(([key, spec]) => [key, compileNode(spec)] as const);
  return (value, path, issues, out) => {
    for (const [key, node] of entries) {
      const result = node(Object.hasOwn(value, key) ? value[key] : undefined, [...path, key], issues);
      if (result !== undefined) setOwnProperty(out, key, result);
    }
  };
}

function compileBase(spec: FieldSpec): Node {
  switch (spec.kind) {
    case 'string': {
      const { trim, lowercase, uppercase, format, min, max } = spec;
      let pattern: RegExp | undefined;
      if (spec.pattern !== undefined) {
        if (hasUnsafeQuantifiers(spec.pattern)) {
          throw new YamlModelError('pattern contains unsafe nested quantifiers', 'pattern');
        }
        pattern = new RegExp(spec.pattern);
      }
      return (value, path, issues) => {
        if (typeof value !== 'string') return fail(issues, path, 'Expected string');
        let text = value;
        if (trim) text = text.trim();
        if (lowercase) text = text.toLowerCase();
        if (uppercase) text = text.toUpperCase();
        if (format === 'email' && !EMAIL.test(text)) fail(issues, path, 'Invalid email');
        else if (format === 'uuid' && !UUID.test(text)) fail(issues, path, 'Invalid UUID');
        else if (format === 'url' && !URL.canParse(text)) fail(issues, path, 'Invalid URL');
        if (min !== undefined && text.length < min) fail(issues, path, `String must contain at least ${min} character(s)`);
        if (max !== undefined && text.length > max) fail(issues, path, `String must contain at most ${max} character(s)`);
        if (pattern !== undefined && !pattern.test(text)) fail(issues, path, 'Invalid string: must match pattern');
        return text;
      };
    }
    case 'number':
    case 'int': {
      const { min, max } = spec;
      const integer = spec.kind === 'int';
      return (value, path, issues) => {
        if (typeof value !== 'number' || (integer ? !Number.isInteger(value) : !Number.isFinite(value))) {
          return fail(issues, path, integer ? 'Expected integer' : 'Expected number');
        }
        checkBounds(value, min, max, 'Number', path, issues);
        return value;
      };
    }
    case 'boolean':
      return (value, path, issues) => typeof value === 'boolean' ? value : fail(issues, path, 'Expected boolean');
    case 'date':
      return (value, path, issues) =>
        isValidDate(value) || (!(value instanceof Date) && isTimestampish(value)) ? value : fail(issues, path, 'Expected date');
    case 'timestamp':
      return (value, path, issues) =>
        isValidDate(value) || (!(value instanceof Date) && isTimestampish(value)) || isFieldValueSentinel(value)
          ? value
          : fail(issues, path, 'Expected timestamp');
    case 'unknown':
      return value => value;
    case 'enum': {
      const values = spec.values;
      return (value, path, issues) =>
        typeof value === 'string' && values.includes(value)
          ? value
          : fail(issues, path, `Invalid enum value. Expected ${values.map(v => `'${v}'`).join(' | ')}`);
    }
    case 'ref':
      return (value, path, issues) =>
        typeof value === 'string' && value.length > 0 ? value : fail(issues, path, 'Expected non-empty reference');
    case 'array': {
      const item = compileNode(spec.item);
      const { min, max } = spec;
      return (value, path, issues) => {
        if (!Array.isArray(value)) return fail(issues, path, 'Expected array');
        if (min !== undefined && value.length < min) fail(issues, path, `Array must contain at least ${min} element(s)`);
        if (max !== undefined && value.length > max) fail(issues, path, `Array must contain at most ${max} element(s)`);
        return value.map((entry, i) => item(entry, [...path, i], issues));
      };
    }
    case 'record': {
      const inner = compileNode(spec.value);
      return (value, path, issues) => {
        if (!isPlainObject(value)) return fail(issues, path, 'Expected object');
        const out: Record<string, unknown> = {};
        for (const key of Object.keys(value)) {
          if (UNSAFE_KEYS.has(key)) {
            fail(issues, [...path, key], `Unsafe key "${key}"`);
            continue;
          }
          const result = inner(value[key], [...path, key], issues);
          if (result !== undefined) setOwnProperty(out, key, result);
        }
        return out;
      };
    }
    case 'object': {
      const run = compileObjectFields(spec.fields);
      return (value, path, issues) => {
        if (!isPlainObject(value)) return fail(issues, path, 'Expected object');
        const out: Record<string, unknown> = {};
        run(value, path, issues, out);
        return out;
      };
    }
    case 'union': {
      const { discriminator } = spec;
      const variants = new Map(Object.entries(spec.variants).map(([tag, fields]) => [tag, compileObjectFields(fields)] as const));
      return (value, path, issues) => {
        if (!isPlainObject(value)) return fail(issues, path, 'Expected object');
        const tag = Object.hasOwn(value, discriminator) ? value[discriminator] : undefined;
        const run = typeof tag === 'string' ? variants.get(tag) : undefined;
        if (run === undefined) {
          return fail(issues, [...path, discriminator],
            `Invalid discriminator value. Expected ${[...variants.keys()].map(v => `'${v}'`).join(' | ')}`);
        }
        const out: Record<string, unknown> = {};
        setOwnProperty(out, discriminator, tag);
        run(value, path, issues, out);
        return out;
      };
    }
  }
}

function compileNode(spec: FieldSpec): Node {
  const base = compileBase(spec);
  const hasDefault = spec.default !== undefined;
  const fallback = hasDefault ? normalizeDefaultValue(spec, spec.default) : undefined;
  const { optional, nullable } = spec;
  return (value, path, issues) => {
    if (value === undefined) {
      if (hasDefault) return cloneDefault(fallback);
      if (optional) return undefined;
      return fail(issues, path, 'Required');
    }
    if (value === null && nullable) return null;
    return base(value, path, issues);
  };
}

function toStandard(node: Node): StandardSchemaV1<unknown, unknown> {
  return {
    '~standard': {
      version: 1,
      vendor: YAML_VENDOR,
      validate(value: unknown): StandardSchemaV1.Result<unknown> {
        const issues: Issue[] = [];
        const result = node(value, [], issues);
        return issues.length > 0 ? { issues } : { value: result };
      },
    },
  };
}

/** Compiles one `FieldSpec` into a synchronous Standard Schema v1 (no Zod/Valibot involved). */
export function compileFieldSchema(spec: FieldSpec): StandardSchemaV1<unknown, unknown> {
  return toStandard(compileNode(spec));
}

function compileObjectSchema(fields: Fields): StandardSchemaV1<unknown, unknown> {
  return compileFieldSchema({ kind: 'object', fields });
}

// --- update-path (fieldSchemas) selection, mirroring `generator.ts` ---

const omittedAt = (spec: FieldSpec, stage: Stage): boolean =>
  stage === 'get' ? spec.writeOnly === true
    : spec.readOnly === true || (stage === 'set' && spec.createOnly === true);

const excludedFromUpdate = (spec: FieldSpec): boolean =>
  spec.immutable === true || spec.ignoreOnUpdate === true || spec.validateOnUpdate === false || omittedAt(spec, 'set');

function collectFieldSchemas(model: ModelSpec, excluded: ReadonlySet<string>, flaggedSegments: ReadonlySet<string>): Array<[string, FieldSpec]> {
  const out: Array<[string, FieldSpec]> = [];
  const seenPaths = new Set<string>();
  const activePaths = new Set<string>();
  const walk = (fields: Fields, prefix: string, segments: readonly string[], active: boolean): void => {
    for (const [key, spec] of Object.entries(fields)) {
      const path = prefix === '' ? key : `${prefix}.${key}`;
      const nextSegments = [...segments, key];
      const isExcluded = excludedFromUpdate(spec) || flaggedSegments.has(JSON.stringify(nextSegments)) || excluded.has(path);
      const on = active || spec.validateOnUpdate === true;
      if (seenPaths.has(path) && on && activePaths.has(path)) {
        throw new YamlModelError(`duplicate fieldSchemas path "${path}": a literal dotted key collides with a nested field`, path);
      }
      seenPaths.add(path);
      if (isExcluded) continue;
      if (on) {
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

function pruneForUpdate(
  spec: FieldSpec,
  path: string,
  segments: readonly string[],
  excluded: ReadonlySet<string>,
  flaggedSegments: ReadonlySet<string>,
): FieldSpec {
  const pruned = (spec.default === undefined ? spec : { ...spec, default: undefined }) as FieldSpec;
  const prune = (fields: Fields, prefix: string, parentSegments: readonly string[]): Fields => Object.fromEntries(
    Object.entries(fields)
      .filter(([key, child]) =>
        !excludedFromUpdate(child) &&
        !flaggedSegments.has(JSON.stringify([...parentSegments, key])) &&
        !excluded.has(`${prefix}.${key}`),
      )
      .map(([key, child]) => [key, pruneForUpdate(child, `${prefix}.${key}`, [...parentSegments, key], excluded, flaggedSegments)]),
  );
  switch (pruned.kind) {
    case 'object': return { ...pruned, fields: prune(pruned.fields, path, segments) };
    case 'record': return { ...pruned, value: pruneForUpdate(pruned.value, `${path}.*`, [...segments, '*'], excluded, flaggedSegments) };
    case 'array': return { ...pruned, item: pruneForUpdate(pruned.item, `${path}.*`, [...segments, '*'], excluded, flaggedSegments) };
    case 'union': {
      const variants = Object.fromEntries(
        Object.entries(pruned.variants).map(([tag, fields]) => [tag, prune(fields, path, segments)]),
      );
      return { ...pruned, variants };
    }
    default: return pruned;
  }
}

export interface CompiledModelSchemas {
  readonly base: StandardSchemaV1<unknown, unknown>;
  readonly get: StandardSchemaV1<unknown, unknown>;
  readonly create: StandardSchemaV1<unknown, unknown>;
  readonly set: StandardSchemaV1<unknown, unknown>;
  /** Dot-path schemas for `validateOnUpdate` (empty when nothing opted in). */
  readonly fieldSchemas: Readonly<Record<string, StandardSchemaV1<unknown, unknown>>>;
  readonly unknownUpdatePath: 'allow' | 'strip' | 'error' | undefined;
}

/** Fields injected by the pipeline that valid Firestore documents carry on read. */
function injectedGetFields(model: ModelSpec): Fields {
  const extra: Record<string, FieldSpec> = {};
  const add = (name: string | undefined, spec: FieldSpec): void => {
    if (name !== undefined && !Object.hasOwn(model.fields, name)) extra[name] = spec;
  };
  if (model.injectId !== false) add('id', { kind: 'string' });
  const ts = model.timestamps;
  const tsOptions = typeof ts === 'object' ? ts : undefined;
  if (ts !== false && tsOptions?.enabled !== false) {
    add(tsOptions?.createdAtField ?? 'createdAt', { kind: 'timestamp', optional: true });
    add(tsOptions?.updatedAtField ?? 'updatedAt', { kind: 'timestamp', optional: true });
    add(tsOptions?.archivedAtField ?? 'archivedAt', { kind: 'timestamp', optional: true });
  }
  add(softDeleteField(model.softDelete), { kind: 'timestamp', optional: true, nullable: true });
  if (model.schemaVersion !== undefined) add(model.versionField ?? 'schemaVersion', { kind: 'int', optional: true });
  if (typeof model.parentalIdField === 'string') add(model.parentalIdField, { kind: 'string', optional: true });
  return extra;
}

/** Stage-aware schema set for a `ModelSpec`, built without any schema library. */
export function compileModelSchemas(model: ModelSpec): CompiledModelSchemas {
  const stage = (s: Stage): Fields => stageFields(model.fields, s);
  const getFields: Fields = { ...injectedGetFields(model), ...stage('get') };

  const explicitImmutable = explicitImmutableFieldsOf(model) ?? model.immutableFields ?? [];
  const explicitIgnore = explicitIgnoreAttributesAtUpdateOf(model) ?? model.ignoreAttributesAtUpdate ?? [];
  const excludedPaths = new Set([...explicitImmutable, ...explicitIgnore]);
  const flaggedSegments = new Set<string>([
    ...flaggedPathSegments(model.fields, 'immutable'),
    ...flaggedPathSegments(model.fields, 'createOnly'),
    ...flaggedPathSegments(model.fields, 'ignoreOnUpdate'),
    ...flaggedPathSegments(model.fields, 'readOnly'),
  ].map(segments => JSON.stringify(segments)));
  const fieldSchemas: Record<string, StandardSchemaV1<unknown, unknown>> = {};
  for (const [path, spec] of collectFieldSchemas(model, excludedPaths, flaggedSegments)) {
    setOwnProperty(fieldSchemas, path, compileFieldSchema(pruneForUpdate(spec, path, [path], excludedPaths, flaggedSegments)));
  }
  const unknownUpdatePath = model.unknownUpdatePath ?? (model.validateOnUpdate === 'strict' ? 'error' : undefined);

  return {
    base: compileObjectSchema(model.fields),
    get: compileObjectSchema(getFields),
    create: compileObjectSchema(stage('create')),
    set: compileObjectSchema(stage('set')),
    fieldSchemas,
    unknownUpdatePath,
  };
}
