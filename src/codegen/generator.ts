import { isSafeFieldName } from '../types/plain-object';
import { explicitIgnoreAttributesAtUpdateOf, explicitImmutableFieldsOf, flaggedPathSegments, parseIndexField, parseModelsYaml } from './parser';
import { paramName } from './yaml-validator';
import { MAX_LITERAL_DEPTH, hasUnsafeQuantifiers, normalizeDefaultValue } from './shorthand';
export { normalizeDefaultValue };
import { YamlModelError } from './types';
import type {
  FieldSpec,
  FirestoreFieldOverride,
  FirestoreIndex,
  FirestoreIndexesConfig,
  GenerateOptions,
  IndexSpec,
  ModelSpec,
  ModelsConfig,
  SchemaLibrary,
  YamlScopeSpec,
} from './types';

type Fields = Readonly<Record<string, FieldSpec>>;
type Emit = (spec: FieldSpec, indent: string, timestampHelper: string) => string;

const DEFAULT_PACKAGE = '@blueheartsworkshop/typed-firestore-odm';
const IMPORTED_TYPES = ['FirestoreAdapter', 'TimestampLike', 'ModelGetData', 'ModelCreateInput', 'ModelUpdateInput'];
const MODEL_OPTIONS = [
  'archiveCollectionName', 'injectId', 'immutableFields', 'ignoreAttributesAtUpdate',
  'parentalIdField', 'validateOnGet', 'validateOnWrite',
  'schemaVersion', 'versionField', 'migrations', 'softDelete',
] as const;

const RESERVED_KEYWORDS = new Set([
  'default', 'class', 'function', 'return', 'import', 'export', 'var', 'let', 'const',
  'switch', 'case', 'delete', 'new', 'void', 'typeof', 'in', 'instanceof', 'with',
  'this', 'super', 'enum', 'await', 'async', 'implements', 'interface', 'package',
  'private', 'protected', 'public', 'static', 'yield', 'break', 'catch', 'continue',
  'debugger', 'do', 'else', 'extends', 'finally', 'for', 'if', 'throw', 'try', 'while',
  'true', 'false', 'null', 'undefined', 'as', 'from', 'of', 'type', 'namespace',
  'declare', 'module', 'require', 'global',
]);

const MODULE_RESERVED_NAMES = new Set([
  'models', 'createTypedDatabase',
  'z', 'v', 'createDatabase', 'defineModel', 'isTimestampLike', ...IMPORTED_TYPES,
]);

const GLOBAL_RESERVED_TYPES = new Set([
  'Date', 'String', 'Number', 'Boolean', 'Record', 'Array', 'Object', 'Map',
  'Set', 'Promise', 'Error', 'RegExp', 'Symbol', 'BigInt', 'Function', 'Uint8Array',
]);

export const quote = (text: string): string =>
  `'${JSON.stringify(text).slice(1, -1).replace(/\\"/g, '"').replace(/'/g, "\\'").replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029')}'`;

export const propertyKey = (key: string): string =>
  key === '__proto__' ? "['__proto__']" : /^[\p{ID_Start}$_][\p{ID_Continue}$]*$/u.test(key) ? key : quote(key);

function block(entries: readonly string[], indent: string): string {
  if (entries.length === 0) return '{}';
  return `{\n${entries.map(entry => `${indent}  ${entry},\n`).join('')}${indent}}`;
}

export function literal(value: unknown, ancestors = new Set<object>(), depth = 0): string {
  if (depth > MAX_LITERAL_DEPTH) {
    throw new YamlModelError(`literal value exceeds maximum nesting depth of ${MAX_LITERAL_DEPTH}`);
  }
  if (typeof value === 'string') return quote(value);
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new YamlModelError('literal number must be finite');
    return String(value);
  }
  if (Array.isArray(value)) {
    if (ancestors.has(value)) throw new YamlModelError('circular literal value');
    ancestors.add(value);
    try {
      return `[${value.map(item => literal(item, ancestors, depth + 1)).join(', ')}]`;
    } finally {
      ancestors.delete(value);
    }
  }
  if (typeof value !== 'object' || value === null) return String(value);
  if (ancestors.has(value)) throw new YamlModelError('circular literal value');
  if (Object.hasOwn(value, '__proto__')) {
    throw new YamlModelError('"__proto__" is not an allowed key in literal');
  }
  ancestors.add(value);
  try {
    const entries = Object.entries(value).map(([key, item]) => `${propertyKey(key)}: ${literal(item, ancestors, depth + 1)}`);
    return entries.length === 0 ? '{}' : `{ ${entries.join(', ')} }`;
  } finally {
    ancestors.delete(value);
  }
}

/** `literal` that turns whole-value `"$name"` strings into `params.name`. */
function paramLiteral(value: unknown): string {
  const name = paramName(value);
  if (name !== undefined) return `params.${name} as never`;
  if (Array.isArray(value)) return `[${value.map(paramLiteral).join(', ')}]`;
  if (typeof value === 'object' && value !== null) {
    const entries = Object.entries(value).map(([key, item]) => `${propertyKey(key)}: ${paramLiteral(item)}`);
    return entries.length === 0 ? '{}' : `{ ${entries.join(', ')} }`;
  }
  return literal(value);
}

function scopeFunction(spec: YamlScopeSpec): string {
  if (spec.params === undefined) return `(q) => q.apply(${literal(spec)})`;
  const { params, ...rest } = spec;
  const body = Object.entries(rest).map(([key, value]) => {
    if ((key === 'limit' || key === 'limitToLast') && typeof value === 'string') {
      return `${key}: Number(params.${paramName(value)})`;
    }
    return `${key}: ${key === 'where' ? paramLiteral(value) : literal(value)}`;
  });
  const type = params.length === 0 ? '{}' : `{ ${params.map(name => `readonly ${name}: unknown`).join('; ')} }`;
  return `(q, params: ${type}) => q.apply({ ${body.join(', ')} })`;
}

function zodBase(spec: FieldSpec, indent: string, timestampHelper: string): string {
  const bounds = (min?: number, max?: number): string =>
    `${min === undefined ? '' : `.min(${min})`}${max === undefined ? '' : `.max(${max})`}`;
  switch (spec.kind) {
    case 'string': return [
      'z.string()',
      // Normalization comes first so that the checks see the normalized value.
      spec.trim ? '.trim()' : '',
      spec.lowercase ? '.toLowerCase()' : '',
      spec.uppercase ? '.toUpperCase()' : '',
      spec.format ? `.${spec.format}()` : '',
      bounds(spec.min, spec.max),
      spec.pattern === undefined ? '' : `.regex(new RegExp(${quote(spec.pattern)}))`,
    ].join('');
    case 'number': return `z.number()${bounds(spec.min, spec.max)}`;
    case 'int': return `z.number().int()${bounds(spec.min, spec.max)}`;
    case 'boolean': return 'z.boolean()';
    case 'date': return 'z.date()';
    case 'timestamp': return `${timestampHelper}()`;
    case 'unknown': return 'z.unknown()';
    case 'ref': return 'z.string().min(1)';
    case 'enum': return `z.enum([${spec.values.map(quote).join(', ')}])`;
    case 'array': return `z.array(${zodField(spec.item, indent, timestampHelper)})${bounds(spec.min, spec.max)}`;
    case 'record': return `z.record(z.string(), ${zodField(spec.value, indent, timestampHelper)})`;
    case 'object': return `z.object(${shape(spec.fields, zodField, indent, timestampHelper)})`;
    case 'union':
      return `z.discriminatedUnion(${quote(spec.discriminator)}, ${variants(spec, 'z', zodField, indent, timestampHelper)})`;
  }
}

function zodField(spec: FieldSpec, indent: string, timestampHelper: string): string {
  const base = `${zodBase(spec, indent, timestampHelper)}${spec.nullable ? '.nullable()' : ''}`;
  if (spec.default !== undefined) return `${base}.default(${literal(normalizeDefaultValue(spec, spec.default))})`;
  return spec.optional ? `${base}.optional()` : base;
}

function valibotBase(spec: FieldSpec, indent: string, timestampHelper: string): string {
  const pipe = (base: string, ...actions: (string | false)[]): string => {
    const used = actions.filter(Boolean);
    return used.length === 0 ? base : `v.pipe(${[base, ...used].join(', ')})`;
  };
  const bound = (action: string, value: number | undefined): string | false =>
    value !== undefined && `v.${action}(${value})`;
  switch (spec.kind) {
    case 'string':
      return pipe('v.string()',
        spec.trim === true && 'v.trim()',
        spec.lowercase === true && 'v.toLowerCase()',
        spec.uppercase === true && 'v.toUpperCase()',
        spec.format !== undefined && `v.${spec.format}()`,
        bound('minLength', spec.min), bound('maxLength', spec.max),
        spec.pattern !== undefined && `v.regex(new RegExp(${quote(spec.pattern)}))`);
    case 'number':
    case 'int':
      return pipe('v.number()', spec.kind === 'int' && 'v.integer()',
        bound('minValue', spec.min), bound('maxValue', spec.max));
    case 'boolean': return 'v.boolean()';
    case 'date': return 'v.date()';
    case 'timestamp': return `${timestampHelper}()`;
    case 'unknown': return 'v.unknown()';
    case 'ref': return 'v.pipe(v.string(), v.minLength(1))';
    case 'enum': return `v.picklist([${spec.values.map(quote).join(', ')}])`;
    case 'array':
      return pipe(`v.array(${valibotField(spec.item, indent, timestampHelper)})`,
        bound('minLength', spec.min), bound('maxLength', spec.max));
    case 'record': return `v.record(v.string(), ${valibotField(spec.value, indent, timestampHelper)})`;
    case 'object': return `v.object(${shape(spec.fields, valibotField, indent, timestampHelper)})`;
    case 'union':
      return `v.variant(${quote(spec.discriminator)}, ${variants(spec, 'v', valibotField, indent, timestampHelper)})`;
  }
}

function valibotField(spec: FieldSpec, indent: string, timestampHelper: string): string {
  const base = valibotBase(spec, indent, timestampHelper);
  const nullable = spec.nullable ? `v.nullable(${base})` : base;
  if (spec.default !== undefined) return `v.optional(${nullable}, ${literal(normalizeDefaultValue(spec, spec.default))})`;
  return spec.optional ? `v.optional(${nullable})` : nullable;
}

function properties(fields: Fields, emit: Emit, indent: string, timestampHelper: string): string[] {
  return Object.entries(fields).map(([key, spec]) => `${propertyKey(key)}: ${emit(spec, indent, timestampHelper)}`);
}

function shape(fields: Fields, emit: Emit, indent: string, timestampHelper: string): string {
  return block(properties(fields, emit, `${indent}  `, timestampHelper), indent);
}

function variants(
  spec: Extract<FieldSpec, { kind: 'union' }>,
  namespace: 'z' | 'v',
  emit: Emit,
  indent: string,
  timestampHelper: string,
): string {
  const objects = Object.entries(spec.variants).map(([tag, fields]) => {
    const entries = [
      `${propertyKey(spec.discriminator)}: ${namespace}.literal(${quote(tag)})`,
      ...properties(fields, emit, `${indent}    `, timestampHelper),
    ];
    return `${indent}  ${namespace}.object(${block(entries, `${indent}  `)}),\n`;
  });
  return `[\n${objects.join('')}${indent}]`;
}

/** `['users', 'user-posts']` → `UsersUserPosts` */
export function pascalName(path: readonly string[]): string {
  const name = path
    .flatMap(segment => segment.split(/[^\p{ID_Continue}$]+/u))
    .map(word => word.charAt(0).toUpperCase() + word.slice(1))
    .join('');
  if (name === '') throw new YamlModelError('model key cannot form a TypeScript identifier', path.join('.'));
  return /^[\p{ID_Start}$_]/u.test(name) ? name : `_${name}`;
}

const camelName = (pascal: string): string => pascal.charAt(0).toLowerCase() + pascal.slice(1);

/** Dot-path entries for `fieldSchemas`; records use `*` and unions are kept whole. */
function collectFieldSchemas(model: ModelSpec, excluded: ReadonlySet<string>, flaggedSegments: ReadonlySet<string>): Array<[string, FieldSpec]> {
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

type Stage = 'get' | 'create' | 'set';

const omittedAt = (spec: FieldSpec, stage: Stage): boolean =>
  stage === 'get' ? spec.writeOnly === true
    : spec.readOnly === true || (stage === 'set' && spec.createOnly === true);

const excludedFromUpdate = (spec: FieldSpec): boolean =>
  spec.immutable === true || spec.ignoreOnUpdate === true || spec.validateOnUpdate === false || omittedAt(spec, 'set');

const hasStageFields = (fields: Fields): boolean => Object.values(fields).some(spec =>
  spec.readOnly === true || spec.writeOnly === true || spec.createOnly === true || hasNestedStageFields(spec));

function hasNestedStageFields(spec: FieldSpec): boolean {
  switch (spec.kind) {
    case 'object': return hasStageFields(spec.fields);
    case 'array': return hasNestedStageFields(spec.item);
    case 'record': return hasNestedStageFields(spec.value);
    case 'union': return Object.values(spec.variants).some(hasStageFields);
    default: return false;
  }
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

/**
 * Spec for a `fieldSchemas` entry: children that `update()` never validates (immutable, ignored or opted out)
 * are removed, and defaults are dropped so that an `undefined` value cannot be rewritten into the default.
 */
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

function emitModel(
  model: ModelSpec,
  path: readonly string[],
  library: SchemaLibrary,
  timestampHelper: string,
): string {
  const type = pascalName(path);
  const id = camelName(type);
  const schema = library === 'zod'
    ? `z.object(${shape(model.fields, zodField, '', timestampHelper)})`
    : `v.object(${shape(model.fields, valibotField, '', timestampHelper)})`;

  // Object schemas strip unknown keys, so reads need `id` declared or the injected value is lost.
  const getSchema = library === 'zod'
    ? `z.object({ id: z.string(), ...${id}Schema.shape })`
    : `v.object({ id: v.string(), ...${id}Schema.entries })`;
  const emit = library === 'zod' ? zodField : valibotField;
  const get = model.injectId === false ? '' : `, get: ${getSchema}`;
  let schemas = `{ base: ${id}Schema${get} }`;
  if (hasStageFields(model.fields)) {
    const object = library === 'zod' ? 'z.object' : 'v.object';
    const stages: readonly Stage[] = ['get', 'create', 'set'];
    schemas = block([`base: ${id}Schema`, ...stages.map(stage => {
      const fields = stageFields(model.fields, stage);
      if (stage === 'get' && model.injectId !== false) {
        const { id: _id, ...rest } = fields;
        return `get: ${object}(${shape({ id: { kind: 'string' }, ...rest }, emit, '    ', timestampHelper)})`;
      }
      return `${stage}: ${object}(${shape(fields, emit, '    ', timestampHelper)})`;
    })], '  ');
  }
  const options = [`name: ${quote(model.name)}`, `schemas: ${schemas}`];
  const explicitImmutable = explicitImmutableFieldsOf(model) ?? model.immutableFields ?? [];
  const explicitIgnore = explicitIgnoreAttributesAtUpdateOf(model) ?? model.ignoreAttributesAtUpdate ?? [];
  const excludedPaths = new Set([...explicitImmutable, ...explicitIgnore]);
  const flaggedSegments = new Set<string>([
    ...flaggedPathSegments(model.fields, 'immutable'),
    ...flaggedPathSegments(model.fields, 'createOnly'),
    ...flaggedPathSegments(model.fields, 'ignoreOnUpdate'),
    ...flaggedPathSegments(model.fields, 'readOnly'),
  ].map(segments => JSON.stringify(segments)));
  const fieldSchemas = collectFieldSchemas(model, excludedPaths, flaggedSegments);
  const unknownUpdatePath = model.unknownUpdatePath ?? (model.validateOnUpdate === 'strict' ? 'error' : undefined);
  if (fieldSchemas.length > 0 || unknownUpdatePath === 'strip' || unknownUpdatePath === 'error') {
    options.push(`fieldSchemas: ${block(fieldSchemas.map(([key, spec]) => `${propertyKey(key)}: ${emit(pruneForUpdate(spec, key, [key], excludedPaths, flaggedSegments), '    ', timestampHelper)}`), '  ')}`);
  }
  if (unknownUpdatePath !== undefined) options.push(`unknownUpdatePath: ${quote(unknownUpdatePath)}`);
  for (const key of MODEL_OPTIONS) {
    if (model[key] !== undefined) options.push(`${key}: ${literal(model[key])}`);
  }
  // The library enables timestamps unless told otherwise, so `false` must be emitted.
  if (model.timestamps !== undefined) {
    const timestamps = typeof model.timestamps === 'boolean' ? { enabled: model.timestamps } : model.timestamps;
    options.push(`timestamps: ${literal(timestamps)}`);
  }
  const scopes = Object.entries(model.scopes ?? {})
    .map(([name, spec]) => `${propertyKey(name)}: ${scopeFunction(spec)}`);
  if (scopes.length > 0) options.push(`scopes: ${block(scopes, '  ')}`);
  const children = Object.keys(model.subcollections ?? {})
    .map(key => `${propertyKey(key)}: ${camelName(pascalName([...path, key]))}Model`);
  if (children.length > 0) options.push(`subcollections: ${block(children, '  ')}`);

  return [
    `export const ${id}Schema = ${schema};`,
    `export const ${id}Model = defineModel(${block(options, '')});`,
    `export type ${type} = ModelGetData<typeof ${id}Model>;`,
    `export type ${type}CreateInput = ModelCreateInput<typeof ${id}Model>;`,
    `export type ${type}UpdateInput = ModelUpdateInput<typeof ${id}Model>;`,
  ].join('\n');
}

const usesTimestamp = (spec: FieldSpec): boolean => {
  if (spec.kind === 'timestamp') return true;
  if (spec.kind === 'array') return usesTimestamp(spec.item);
  if (spec.kind === 'record') return usesTimestamp(spec.value);
  if (spec.kind === 'union') {
    return Object.values(spec.variants).some(fields => Object.values(fields).some(usesTimestamp));
  }
  return spec.kind === 'object' && Object.values(spec.fields).some(usesTimestamp);
};

export function generateTypeScript(config: ModelsConfig, options: GenerateOptions = {}): string {
  const assertSafeField = (spec: FieldSpec, path: string): void => {
    if (spec.kind === 'string' && spec.pattern !== undefined && hasUnsafeQuantifiers(spec.pattern)) {
      throw new YamlModelError(
        'pattern contains unsafe nested quantifiers and cannot be safely emitted as a JavaScript RegExp',
        `${path}.pattern`,
      );
    }
    if (spec.kind === 'object') {
      for (const [name, child] of Object.entries(spec.fields)) {
        if (!isSafeFieldName(name)) throw new YamlModelError(`unsafe field name "${name}"`, `${path}.fields.${name}`);
        assertSafeField(child, `${path}.fields.${name}`);
      }
    } else if (spec.kind === 'array') {
      assertSafeField(spec.item, `${path}.item`);
    } else if (spec.kind === 'record') {
      assertSafeField(spec.value, `${path}.value`);
    } else if (spec.kind === 'union') {
      if (!isSafeFieldName(spec.discriminator)) {
        throw new YamlModelError(`unsafe discriminator "${spec.discriminator}"`, `${path}.discriminator`);
      }
      for (const [tag, variant] of Object.entries(spec.variants)) {
        for (const [name, child] of Object.entries(variant)) {
          if (!isSafeFieldName(name)) throw new YamlModelError(`unsafe field name "${name}"`, `${path}.variants.${tag}.${name}`);
          assertSafeField(child, `${path}.variants.${tag}.${name}`);
        }
      }
    }
  };
  const assertSafeKeys = (models: Readonly<Record<string, ModelSpec>>, path: string): void => {
    for (const [key, model] of Object.entries(models)) {
      const here = path === '' ? key : `${path}.${key}`;
      if (!isSafeFieldName(key)) throw new YamlModelError(`unsafe model key "${key}"`, here);
      for (const [name, spec] of Object.entries(model.fields ?? {})) {
        if (!isSafeFieldName(name)) throw new YamlModelError(`unsafe field name "${name}"`, `${here}.fields.${name}`);
        assertSafeField(spec, `${here}.fields.${name}`);
      }
      for (const name of Object.keys(model.scopes ?? {})) {
        if (!isSafeFieldName(name)) throw new YamlModelError(`unsafe scope name "${name}"`, `${here}.scopes.${name}`);
      }
      assertSafeKeys(model.subcollections ?? {}, path === '' ? key : `${path}.${key}`);
    }
  };
  assertSafeKeys(config.models, '');
  const library = options.schema ?? config.schema ?? 'zod';
  const packageName = options.packageName ?? config.packageName ?? DEFAULT_PACKAGE;
  const names = new Set<string>(IMPORTED_TYPES);
  const allIdentifiers = new Set<string>(IMPORTED_TYPES);
  const collectIdentifiers = (models: Readonly<Record<string, ModelSpec>>, path: readonly string[]): void => {
    for (const [key, model] of Object.entries(models)) {
      const next = [...path, key];
      const type = pascalName(next);
      const id = camelName(type);
      allIdentifiers.add(id);
      allIdentifiers.add(`${id}Schema`);
      allIdentifiers.add(`${id}Model`);
      allIdentifiers.add(type);
      allIdentifiers.add(`${type}CreateInput`);
      allIdentifiers.add(`${type}UpdateInput`);
      collectIdentifiers(model.subcollections ?? {}, next);
    }
  };
  collectIdentifiers(config.models, []);
  let timestampHelper = library === 'zod' ? '_odmDateOrTimestampSchema' : '_odmTimestampSchema';
  while (allIdentifiers.has(timestampHelper)) timestampHelper = `_${timestampHelper}`;
  const blocks: string[] = [];
  let timestamps = false;

  // Post-order: subcollection models must be declared before their parents reference them.
  const visit = (model: ModelSpec, path: readonly string[]): void => {
    for (const [key, child] of Object.entries(model.subcollections ?? {})) visit(child, [...path, key]);
    const type = pascalName(path);
    const id = camelName(type);
    const pathStr = path.join('.');
    if (RESERVED_KEYWORDS.has(id) || RESERVED_KEYWORDS.has(type)) {
      throw new YamlModelError(`model key "${pathStr}" conflicts with reserved keyword "${RESERVED_KEYWORDS.has(id) ? id : type}"`, pathStr);
    }
    if (MODULE_RESERVED_NAMES.has(id) || MODULE_RESERVED_NAMES.has(type)) {
      throw new YamlModelError(`model key "${pathStr}" conflicts with reserved module symbol "${MODULE_RESERVED_NAMES.has(id) ? id : type}"`, pathStr);
    }
    if (GLOBAL_RESERVED_TYPES.has(type)) {
      throw new YamlModelError(`model key "${pathStr}" conflicts with reserved built-in type "${type}"`, pathStr);
    }
    for (const name of [type, `${type}CreateInput`, `${type}UpdateInput`]) {
      if (names.has(name)) throw new YamlModelError(`generated name "${name}" is already taken`, pathStr);
      names.add(name);
    }
    timestamps ||= Object.values(model.fields).some(usesTimestamp);
    blocks.push(emitModel(model, path, library, timestampHelper));
  };
  for (const [key, model] of Object.entries(config.models)) visit(model, [key]);

  const core = ['createDatabase', 'defineModel'];
  const types = ['FirestoreAdapter', 'ModelCreateInput', 'ModelGetData', 'ModelUpdateInput'];
  const imports: string[] = [];
  let helper = '';
  if (library === 'zod') {
    imports.push("import { z } from 'zod';");
    if (timestamps) imports.push(`import { dateOrTimestampSchema as ${timestampHelper} } from ${quote(`${packageName}/zod`)};`);
  } else {
    imports.push("import * as v from 'valibot';");
    if (timestamps) {
      core.push('isTimestampLike');
      types.push('TimestampLike');
      helper = `const ${timestampHelper} = () => v.union([v.date(), v.custom<TimestampLike>(isTimestampLike)]);`;
    }
  }

  const header = [
    '/* eslint-disable */',
    `// Auto-generated by ${DEFAULT_PACKAGE} codegen. Do not edit manually.`,
    ...(options.sourceFile ? [`// Source: ${options.sourceFile.replace(/\s+/g, ' ')}`] : []),
  ];
  const models = Object.keys(config.models)
    .map(key => `${propertyKey(key)}: ${camelName(pascalName([key]))}Model`);

  return `${[
    header.join('\n'),
    [
      `import { ${core.join(', ')} } from ${quote(packageName)};`,
      `import type { ${types.join(', ')} } from ${quote(packageName)};`,
      ...imports,
    ].join('\n'),
    ...(helper ? [helper] : []),
    ...blocks,
    `export const models = ${block(models, '')} as const;`,
    'export function createTypedDatabase(adapter: FirestoreAdapter) {\n  return createDatabase(adapter, models);\n}',
  ].join('\n\n')}\n`;
}

export function generateFromYaml(yamlText: string, options?: GenerateOptions): string {
  return generateTypeScript(parseModelsYaml(yamlText), options);
}

export function generateFirestoreIndexes(config: ModelsConfig): FirestoreIndexesConfig {
  // Keyed by content: same-named subcollections share a collection group, and Firebase rejects duplicates.
  const indexes = new Map<string, FirestoreIndex>();
  // Track COLLECTION_GROUP fields per collectionGroup so overrides preserve COLLECTION_GROUP scope.
  const collectionGroupFields = new Map<string, Set<string>>();
  const add = (collectionGroup: string, spec: IndexSpec, path: string): void => {
    const { fields, queryScope = 'COLLECTION' }: Extract<IndexSpec, { fields: unknown }> =
      'fields' in spec ? spec : { fields: spec };
    const parsedFields = fields.map(field => parseIndexField(field, path));
    const index: FirestoreIndex = {
      collectionGroup,
      queryScope,
      fields: parsedFields,
    };
    indexes.set(JSON.stringify(index), index);
    if (queryScope === 'COLLECTION_GROUP') {
      if (!collectionGroupFields.has(collectionGroup)) collectionGroupFields.set(collectionGroup, new Set());
      const groupSet = collectionGroupFields.get(collectionGroup)!;
      for (const f of parsedFields) groupSet.add(f.fieldPath);
    }
  };
  const overrides = new Map<string, FirestoreFieldOverride>();
  const defaultIndexesFor = (collectionGroup: string, fieldPath: string): FirestoreFieldOverride['indexes'] => {
    const list: FirestoreFieldOverride['indexes'] = [
      { order: 'ASCENDING', queryScope: 'COLLECTION' },
      { order: 'DESCENDING', queryScope: 'COLLECTION' },
      { arrayConfig: 'CONTAINS', queryScope: 'COLLECTION' },
    ];
    if (collectionGroupFields.get(collectionGroup)?.has(fieldPath)) {
      return [
        ...list,
        { order: 'ASCENDING', queryScope: 'COLLECTION_GROUP' },
        { order: 'DESCENDING', queryScope: 'COLLECTION_GROUP' },
        { arrayConfig: 'CONTAINS', queryScope: 'COLLECTION_GROUP' },
      ];
    }
    return list;
  };
  const recordUnionSetting = (
    target: Map<string, { index?: boolean; ttl?: boolean }>,
    fieldPath: string,
    next: { index?: boolean; ttl?: boolean },
    errPath: string,
  ): void => {
    const prev = target.get(fieldPath) ?? {};
    if (prev.index !== undefined && next.index !== undefined && prev.index !== next.index) {
      throw new YamlModelError(
        `conflicting index settings (${prev.index} vs ${next.index}) across union variants for "${fieldPath}"`,
        errPath,
      );
    }
    if (prev.ttl !== undefined && next.ttl !== undefined && prev.ttl !== next.ttl) {
      throw new YamlModelError(
        `conflicting ttl settings (${prev.ttl} vs ${next.ttl}) across union variants for "${fieldPath}"`,
        errPath,
      );
    }
    target.set(fieldPath, {
      ...(next.index !== undefined || prev.index !== undefined ? { index: next.index ?? prev.index } : {}),
      ...(next.ttl !== undefined || prev.ttl !== undefined ? { ttl: next.ttl ?? prev.ttl } : {}),
    });
  };
  const walkFields = (
    collectionGroup: string,
    fields: Fields,
    prefix: string,
    modelPath: string,
    unionSettings?: Map<string, { index?: boolean; ttl?: boolean }>,
  ): void => {
    for (const [key, spec] of Object.entries(fields)) {
      const fieldPath = `${prefix}${key}`;
      const errPath = `${modelPath}.fields.${fieldPath}`;
      if (unionSettings && (spec.index !== undefined || spec.ttl !== undefined)) {
        recordUnionSetting(unionSettings, fieldPath, {
          ...(spec.index !== undefined ? { index: spec.index } : {}),
          ...(spec.ttl !== undefined ? { ttl: spec.ttl } : {}),
        }, errPath);
      }
      if (spec.ttl === true || spec.index === false) {
        const overrideKey = JSON.stringify([collectionGroup, fieldPath]);
        const previous = overrides.get(overrideKey);
        const ttl = spec.ttl === true || previous?.ttl === true;
        const disabled = spec.index === false || previous?.indexes.length === 0;
        overrides.set(overrideKey, {
          collectionGroup,
          fieldPath,
          ...(ttl ? { ttl: true } : {}),
          indexes: disabled ? [] : defaultIndexesFor(collectionGroup, fieldPath),
        });
      }
      // Recurse into nested objects and union variants with isolated maps to avoid mutating parent state mid-walk.
      if (spec.kind === 'object') {
        const objSettings = unionSettings ? new Map<string, { index?: boolean; ttl?: boolean }>() : undefined;
        walkFields(collectionGroup, spec.fields, `${fieldPath}.`, modelPath, objSettings);
        if (unionSettings && objSettings) {
          for (const [subPath, setting] of objSettings) {
            recordUnionSetting(unionSettings, subPath, setting, `${modelPath}.fields.${subPath}`);
          }
        }
      } else if (spec.kind === 'union') {
        const settings = new Map<string, { index?: boolean; ttl?: boolean }>();
        for (const variantFields of Object.values(spec.variants)) {
          walkFields(collectionGroup, variantFields, `${fieldPath}.`, modelPath, settings);
        }
        if (unionSettings) {
          for (const [subPath, setting] of settings) {
            recordUnionSetting(unionSettings, subPath, setting, `${modelPath}.fields.${subPath}`);
          }
        }
      }
    }
  };
  const visitIndexes = (model: ModelSpec, path: string): void => {
    model.indexes?.forEach((spec, i) => add(model.name, spec, `${path}.indexes.${i}`));
    for (const [key, child] of Object.entries(model.subcollections ?? {})) {
      visitIndexes(child, `${path}.subcollections.${key}`);
    }
  };
  const visitOverrides = (model: ModelSpec, path: string): void => {
    walkFields(model.name, model.fields, '', path);
    for (const [key, child] of Object.entries(model.subcollections ?? {})) {
      visitOverrides(child, `${path}.subcollections.${key}`);
    }
  };
  // Collect all indexes first so collectionGroupFields is populated before building overrides.
  for (const [key, model] of Object.entries(config.models)) visitIndexes(model, key);
  for (const [key, model] of Object.entries(config.models)) visitOverrides(model, key);
  return overrides.size === 0
    ? { indexes: [...indexes.values()] }
    : { indexes: [...indexes.values()], fieldOverrides: [...overrides.values()] };
}

export function generateIndexesFromYaml(yamlText: string): string {
  return `${JSON.stringify(generateFirestoreIndexes(parseModelsYaml(yamlText)), null, 2)}\n`;
}
