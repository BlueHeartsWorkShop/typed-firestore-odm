import { isSafeFieldName } from '../types/plain-object';
import { parseIndexField, parseModelsYaml } from './parser';
import { collectFieldSchemas, excludedFromUpdate, explicitIgnoreAttributesAtUpdateOf, explicitImmutableFieldsOf, flaggedPathSegments, stageFields } from './model-fields';
import type { Stage } from './model-fields';
export { stageFields } from './model-fields';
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

export const DEFAULT_PACKAGE = '@blueheartsworkshop/typed-firestore-odm';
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
    if (key === 'nearest') {
      return `${key}: ${paramLiteral(value)}`;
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
    case 'vector':
      return `z.custom<import(${quote(DEFAULT_PACKAGE)}).VectorValueLike | readonly number[]>(value => { const arr = typeof value === 'object' && value !== null && typeof (value as { toArray?: unknown }).toArray === 'function' ? (value as { toArray: () => number[] }).toArray() : Array.isArray(value) ? value : undefined; return Array.isArray(arr) && arr.length === ${spec.dimension} && arr.every(n => typeof n === 'number' && Number.isFinite(n)); }, 'Expected vector of ${spec.dimension} finite numbers')`;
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
    case 'vector':
      return `v.custom<import(${quote(DEFAULT_PACKAGE)}).VectorValueLike | readonly number[]>(value => { const arr = typeof value === 'object' && value !== null && typeof (value as { toArray?: unknown }).toArray === 'function' ? (value as { toArray: () => number[] }).toArray() : Array.isArray(value) ? value : undefined; return Array.isArray(arr) && arr.length === ${spec.dimension} && arr.every(n => typeof n === 'number' && Number.isFinite(n)); }, 'Expected vector of ${spec.dimension} finite numbers')`;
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
  topLevelModels: Readonly<Record<string, ModelSpec>>,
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
  if (model.optimisticLock !== undefined) options.push(`optimisticLock: ${literal(model.optimisticLock)}`);
  if (model.transitions !== undefined && Object.keys(model.transitions).length > 0) {
    options.push(`transitions: ${literal(model.transitions)}`);
  }
  if (model.derive !== undefined && Object.keys(model.derive).length > 0) {
    options.push(`derive: ${literal(model.derive)}`);
  }
  if (model.key !== undefined) options.push(`key: ${literal(model.key)}`);
  if (model.computed !== undefined && Object.keys(model.computed).length > 0) {
    const entries = Object.entries(model.computed).map(([k, tpl]) => `${propertyKey(k)}: compileTemplate(${quote(tpl)})`);
    options.push(`computed: ${block(entries, '  ')}`);
  }
  // The library enables timestamps unless told otherwise, so `false` must be emitted.
  if (model.timestamps !== undefined) {
    const timestamps = typeof model.timestamps === 'boolean' ? { enabled: model.timestamps } : model.timestamps;
    options.push(`timestamps: ${literal(timestamps)}`);
  }
  const scopes = Object.entries(model.scopes ?? {})
    .map(([name, spec]) => `${propertyKey(name)}: ${scopeFunction(spec)}`);
  if (scopes.length > 0) options.push(`scopes: ${block(scopes, '  ')}`);
  const relations: string[] = [];
  const usedRelNames = new Set<string>(Object.keys(model.subcollections ?? {}));
  for (const [fieldName, fieldSpec] of Object.entries(model.fields ?? {})) {
    let target: string | undefined;
    let multiple = false;
    if (fieldSpec.kind === 'ref') {
      target = fieldSpec.target;
    } else if (fieldSpec.kind === 'array' && fieldSpec.item.kind === 'ref') {
      target = fieldSpec.item.target;
      multiple = true;
    }
    if (target === undefined || target.includes('.')) continue;
    const targetKey = Object.hasOwn(topLevelModels, target)
      ? target
      : Object.entries(topLevelModels).find(([, spec]) => spec.name === target)?.[0];
    if (targetKey === undefined) continue;
    const candidate = multiple && fieldName.endsWith('Ids') && fieldName.length > 3
      ? `${fieldName.slice(0, -3)}s`
      : !multiple && fieldName.endsWith('Id') && fieldName.length > 2
        ? fieldName.slice(0, -2)
        : fieldName;
    const relName = candidate !== fieldName && !usedRelNames.has(candidate) && !Object.hasOwn(model.fields, candidate)
      ? candidate
      : fieldName;
    usedRelNames.add(relName);
    const targetIdent = `${camelName(pascalName([targetKey]))}Model`;
    relations.push(
      `${propertyKey(relName)}: { field: ${quote(fieldName)}, target: () => ${targetIdent}${multiple ? ', multiple: true' : ''} }`,
    );
  }
  if (relations.length > 0) options.push(`relations: ${block(relations, '  ')}`);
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

export const usesTimestamp = (spec: FieldSpec): boolean => {
  if (spec.kind === 'timestamp') return true;
  if (spec.kind === 'array') return usesTimestamp(spec.item);
  if (spec.kind === 'record') return usesTimestamp(spec.value);
  if (spec.kind === 'union') {
    return Object.values(spec.variants).some(fields => Object.values(fields).some(usesTimestamp));
  }
  return spec.kind === 'object' && Object.values(spec.fields).some(usesTimestamp);
};

export function assertSafeModelKeys(models: ModelsConfig['models']): void {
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
  const visit = (models: Readonly<Record<string, ModelSpec>>, path: string): void => {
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
      visit(model.subcollections ?? {}, here);
    }
  };
  visit(models, '');
}

export function assertModelIdentifiers(
  type: string, path: readonly string[], names: Set<string>, suffixes: readonly string[] = [],
): void {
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
  for (const name of [type, `${type}CreateInput`, `${type}UpdateInput`, ...suffixes.map(suffix => `${type}${suffix}`)]) {
    if (names.has(name)) throw new YamlModelError(`generated name "${name}" is already taken`, pathStr);
    names.add(name);
  }
}

export function generateTypeScript(config: ModelsConfig, options: GenerateOptions = {}): string {
  assertSafeModelKeys(config.models);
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
  let usesComputed = false;

  // Post-order: subcollection models must be declared before their parents reference them.
  const visit = (model: ModelSpec, path: readonly string[]): void => {
    for (const [key, child] of Object.entries(model.subcollections ?? {})) visit(child, [...path, key]);
    const type = pascalName(path);
    assertModelIdentifiers(type, path, names);
    timestamps ||= Object.values(model.fields).some(usesTimestamp);
    usesComputed ||= model.computed !== undefined && Object.keys(model.computed).length > 0;
    blocks.push(emitModel(model, path, library, timestampHelper, config.models));
  };
  for (const [key, model] of Object.entries(config.models)) visit(model, [key]);

  const core = ['createDatabase', 'defineModel', ...(usesComputed ? ['compileTemplate'] : [])];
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

export interface GenerateIndexesOptions {
  readonly autoIndexes?: boolean;
}

function findVectorSpec(fields: Fields, fieldPath: string): Extract<FieldSpec, { kind: 'vector' }> | undefined {
  const segments = fieldPath.split('.');
  let current: Fields = fields;
  for (let i = 0; i < segments.length; i++) {
    const key = segments[i]!;
    if (!Object.hasOwn(current, key)) return undefined;
    const spec = current[key]!;
    if (i === segments.length - 1) return spec.kind === 'vector' ? spec : undefined;
    if (spec.kind === 'object') {
      current = spec.fields;
      continue;
    }
    return undefined;
  }
  return undefined;
}

export function generateFirestoreIndexes(config: ModelsConfig, options?: GenerateIndexesOptions): FirestoreIndexesConfig {
  const autoIndexes = options?.autoIndexes ?? config.autoIndexes ?? false;
  // Keyed by content: same-named subcollections share a collection group, and Firebase rejects duplicates.
  const indexes = new Map<string, FirestoreIndex>();
  // Track COLLECTION_GROUP fields per collectionGroup so overrides preserve COLLECTION_GROUP scope.
  const collectionGroupFields = new Map<string, Set<string>>();
  const addIndexObject = (index: FirestoreIndex): void => {
    indexes.set(JSON.stringify(index), index);
    if (index.queryScope === 'COLLECTION_GROUP') {
      if (!collectionGroupFields.has(index.collectionGroup)) collectionGroupFields.set(index.collectionGroup, new Set());
      const groupSet = collectionGroupFields.get(index.collectionGroup)!;
      for (const f of index.fields) groupSet.add(f.fieldPath);
    }
  };
  const add = (collectionGroup: string, spec: IndexSpec, path: string): void => {
    const { fields, queryScope = 'COLLECTION' }: Extract<IndexSpec, { fields: unknown }> =
      'fields' in spec ? spec : { fields: spec };
    const parsedFields = fields.map(field => parseIndexField(field, path));
    const index: FirestoreIndex = {
      collectionGroup,
      queryScope,
      fields: parsedFields,
    };
    addIndexObject(index);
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
      if (spec.kind === 'vector') {
        addIndexObject({
          collectionGroup,
          queryScope: 'COLLECTION',
          fields: [{ fieldPath, vectorConfig: { dimension: spec.dimension, flat: {} } }],
        });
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
  const deriveScopeIndexes = (model: ModelSpec): void => {
    if (!autoIndexes || model.scopes === undefined) return;
    for (const scope of Object.values(model.scopes)) {
      const equality: FirestoreIndex['fields'][number][] = [];
      const arrays: FirestoreIndex['fields'][number][] = [];
      const inequalities: string[] = [];
      const seen = new Map<string, number>();
      const pushUnique = (target: FirestoreIndex['fields'][number][], entry: FirestoreIndex['fields'][number]): void => {
        if (seen.has(entry.fieldPath)) return;
        seen.set(entry.fieldPath, target.length);
        target.push(entry);
      };
      for (const [field, condition] of Object.entries(scope.where ?? {})) {
        if (condition === undefined) continue;
        if (typeof condition === 'object' && condition !== null && !Array.isArray(condition)) {
          const ops = Object.keys(condition);
          const isArrayOp = ops.some(op => op === 'arrayContains' || op === 'arrayContainsAny' || op === 'array-contains' || op === 'array-contains-any');
          const isEqOp = ops.some(op => op === 'eq' || op === '==' || op === 'in');
          const isIneqOp = ops.some(op => op === 'lt' || op === 'lte' || op === 'gt' || op === 'gte' || op === 'ne' || op === 'notIn' || op === '<' || op === '<=' || op === '>' || op === '>=' || op === '!=' || op === 'not-in');
          if (isArrayOp) pushUnique(arrays, { fieldPath: field, arrayConfig: 'CONTAINS' });
          else if (isIneqOp) inequalities.push(field);
          else if (isEqOp) pushUnique(equality, { fieldPath: field, order: 'ASCENDING' });
        } else {
          pushUnique(equality, { fieldPath: field, order: 'ASCENDING' });
        }
      }
      const orderFields: FirestoreIndex['fields'][number][] = [];
      if (Array.isArray(scope.orderBy)) {
        for (const item of scope.orderBy) {
          pushUnique(orderFields, {
            fieldPath: item.field,
            order: item.direction === 'desc' ? 'DESCENDING' : 'ASCENDING',
          });
        }
      } else if (scope.orderBy !== undefined) {
        for (const [field, direction] of Object.entries(scope.orderBy)) {
          if (direction === undefined) continue;
          pushUnique(orderFields, {
            fieldPath: field,
            order: direction === 'desc' ? 'DESCENDING' : 'ASCENDING',
          });
        }
      }
      const orderedSet = new Set(orderFields.map(f => f.fieldPath));
      for (const field of inequalities) {
        if (!orderedSet.has(field)) {
          pushUnique(orderFields, { fieldPath: field, order: 'ASCENDING' });
          orderedSet.add(field);
        }
      }
      if (scope.nearest !== undefined) {
        const vectorSpec = findVectorSpec(model.fields, scope.nearest.field);
        if (vectorSpec !== undefined) {
          const vectorFields = [
            ...equality,
            ...arrays,
            { fieldPath: scope.nearest.field, vectorConfig: { dimension: vectorSpec.dimension, flat: {} } },
          ];
          addIndexObject({
            collectionGroup: model.name,
            queryScope: 'COLLECTION',
            fields: vectorFields,
          });
        }
      }
      const composite = [...equality, ...arrays, ...orderFields];
      if (composite.length >= 2) {
        addIndexObject({
          collectionGroup: model.name,
          queryScope: 'COLLECTION',
          fields: composite,
        });
      }
    }
    for (const child of Object.values(model.subcollections ?? {})) {
      deriveScopeIndexes(child);
    }
  };
  // Collect all indexes first so collectionGroupFields is populated before building overrides.
  for (const [key, model] of Object.entries(config.models)) visitIndexes(model, key);
  for (const [key, model] of Object.entries(config.models)) deriveScopeIndexes(model);
  for (const [key, model] of Object.entries(config.models)) visitOverrides(model, key);
  return overrides.size === 0
    ? { indexes: [...indexes.values()] }
    : { indexes: [...indexes.values()], fieldOverrides: [...overrides.values()] };
}

export function generateIndexesFromYaml(yamlText: string, options?: GenerateIndexesOptions): string {
  return `${JSON.stringify(generateFirestoreIndexes(parseModelsYaml(yamlText), options), null, 2)}\n`;
}
