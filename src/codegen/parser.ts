import { parse } from 'yaml';
import { YamlModelError } from './types';
import type {
  FieldSpec,
  FirestoreIndexField,
  IndexSpec,
  ModelSpec,
  ModelsConfig,
  TimestampsSpec,
  ValidateOnUpdateSpec,
} from './types';

type YamlMap = Record<string, unknown>;
type Fields = Readonly<Record<string, FieldSpec>>;
/** Looks up a named type from the `types:` block. */
type Resolve = (name: string) => FieldSpec | undefined;

const PRIMITIVES = ['string', 'number', 'int', 'boolean', 'date', 'timestamp', 'unknown'] as const;
const FORMATS = ['email', 'url', 'uuid'] as const;
const MODEL_KEYS = [
  'name', 'fields', 'archive', 'archiveCollectionName', 'injectId', 'immutableFields',
  'ignoreAttributesAtUpdate', 'parentalIdField', 'validateOnGet', 'validateOnWrite',
  'validateOnUpdate', 'timestamps', 'subcollections', 'indexes',
];
const FIELD_KEYS = ['type', 'optional', 'nullable', 'default', 'immutable', 'ignoreOnUpdate', 'validateOnUpdate'];
const TYPE_KEYS: Record<string, readonly string[]> = {
  string: ['format', 'min', 'max', 'trim', 'lowercase', 'uppercase', 'pattern'],
  number: ['min', 'max'], int: ['min', 'max'],
  boolean: [], date: [], timestamp: [], unknown: [],
  enum: ['values'], array: ['item', 'min', 'max'], record: ['value'], object: ['fields'],
  union: ['discriminator', 'variants'],
};
const RESERVED_TYPE_NAMES = [...Object.keys(TYPE_KEYS), 'null'];
const QUERY_SCOPES = ['COLLECTION', 'COLLECTION_GROUP'] as const;
const INDEX_MODES = ['asc', 'desc', 'array'] as const;

function fail(message: string, path: string): never {
  throw new YamlModelError(message, path);
}

const isMap = (value: unknown): value is YamlMap =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isOneOf = <T extends string>(list: readonly T[], value: unknown): value is T =>
  (list as readonly unknown[]).includes(value);

function asMap(value: unknown, path: string): YamlMap {
  if (!isMap(value)) fail('expected a mapping', path);
  if (Object.hasOwn(value, '__proto__')) fail('"__proto__" is not an allowed key', path);
  return value;
}

function assertKeys(map: YamlMap, allowed: readonly string[], path: string): void {
  for (const key of Object.keys(map)) {
    if (!allowed.includes(key)) fail(`unknown option "${key}"`, `${path}.${key}`);
  }
}

function optional<T>(map: YamlMap, key: string, type: 'boolean' | 'string' | 'number', path: string): T | undefined {
  const value = map[key];
  if (value === undefined) return undefined;
  if (typeof value !== type || (type === 'number' && !Number.isFinite(value))) {
    fail(`expected a ${type}`, `${path}.${key}`);
  }
  return value as T;
}

/** Drops undefined entries so results satisfy exactOptionalPropertyTypes. */
function compact<T extends object>(object: { [K in keyof T]: T[K] | undefined }): T {
  return Object.fromEntries(Object.entries(object).filter(([, value]) => value !== undefined)) as T;
}

/** Whether `value` is assignable to the schema's output type, so the generated default compiles. */
function matches(spec: FieldSpec, value: unknown): boolean {
  if (value === null) return spec.nullable === true || spec.kind === 'unknown';
  switch (spec.kind) {
    case 'string': return typeof value === 'string';
    case 'number': return Number.isFinite(value);
    case 'int': return Number.isInteger(value);
    case 'boolean': return typeof value === 'boolean';
    case 'enum': return isOneOf(spec.values, value);
    case 'unknown': return true;
    case 'array': return Array.isArray(value) && value.every(item => matches(spec.item, item));
    case 'record': return isMap(value) && Object.values(value).every(item => matches(spec.value, item));
    case 'object': return isMap(value) && matchesFields(spec.fields, value);
    case 'union': {
      if (!isMap(value)) return false;
      const { [spec.discriminator]: tag, ...rest } = value;
      const fields = typeof tag === 'string' && Object.hasOwn(spec.variants, tag) ? spec.variants[tag] : undefined;
      return fields !== undefined && matchesFields(fields, rest);
    }
    default: return false; // date and timestamp have no literal form
  }
}

function matchesFields(fields: Fields, value: YamlMap): boolean {
  return Object.keys(value).every(key => Object.hasOwn(fields, key)) &&
    Object.entries(fields).every(([key, field]) => Object.hasOwn(value, key)
      ? matches(field, value[key])
      : field.optional === true && field.default === undefined);
}

function withDefault(spec: FieldSpec, value: unknown, path: string): FieldSpec {
  if (value === undefined) return spec;
  if (!matches(spec, value)) fail(`default ${JSON.stringify(value)} does not match type "${spec.kind}"`, path);
  return { ...spec, default: value };
}

/** Splits on `separator` outside quotes and parentheses. */
function split(text: string, separator: ',' | '='): string[] {
  const parts = [''];
  let depth = 0;
  let quote = '';
  for (const char of text) {
    if (quote) quote = char === quote ? '' : quote;
    else if (char === '"' || char === "'") quote = char;
    else if (char === '(') depth++;
    else if (char === ')') depth--;
    else if (char === separator && depth === 0) {
      parts.push('');
      continue;
    }
    parts[parts.length - 1] += char;
  }
  return parts.map(part => part.trim());
}

const unquote = (text: string): string | undefined => /^(["'])(.*)\1$/.exec(text)?.[2];

function parseLiteral(text: string, spec: FieldSpec, path: string): unknown {
  const quoted = unquote(text);
  if (quoted !== undefined) return quoted;
  if (text === 'null') return null;
  if (text === '[]') return [];
  const bare = /^[\p{ID_Start}_][\p{ID_Continue}-]*$/u.test(text);
  const numeric = /^-?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?$/.test(text);
  if (!bare && !numeric) fail(`invalid default literal "${text}"`, path);
  // `enum(true, false) = true` and `string = 1` mean the string, not the boolean or number.
  if (spec.kind === 'string' || spec.kind === 'enum') return text;
  if (text === 'true' || text === 'false') return text === 'true';
  return numeric ? Number(text) : text;
}

function parseShorthand(text: string, path: string, resolve: Resolve): FieldSpec {
  const [type = '', literal, ...rest] = split(text, '=');
  if (rest.length > 0) fail(`more than one default in "${text}"`, path);
  const spec = parseType(type, path, resolve);
  return literal === undefined ? spec : withDefault(spec, parseLiteral(literal, spec, path), path);
}

function parseType(text: string, path: string, resolve: Resolve): FieldSpec {
  let type = text.trim();
  const modifiers: { optional?: true; nullable?: true } = {};
  for (;;) {
    const nullable = /\|\s*null$/.exec(type);
    if (type.endsWith('?')) {
      modifiers.optional = true;
      type = type.slice(0, -1).trim();
    } else if (nullable) {
      modifiers.nullable = true;
      type = type.slice(0, nullable.index).trim();
    } else break;
  }
  if (type.endsWith('[]')) {
    return { kind: 'array', item: parseType(type.slice(0, -2), path, resolve), ...modifiers };
  }
  if (isOneOf(PRIMITIVES, type)) return { kind: type, ...modifiers };

  const [, call, argument = ''] = /^(\w+)\s*\((.*)\)$/.exec(type) ?? [];
  if (call === 'string') {
    const format = argument.trim();
    if (!isOneOf(FORMATS, format)) fail(`unknown string format "${format}"`, path);
    return { kind: 'string', format, ...modifiers };
  }
  if (call === 'enum') {
    const values = split(argument, ',').map(value => unquote(value) ?? value);
    return { kind: 'enum', values: enumValues(values, path), ...modifiers };
  }
  if (call === 'record') return { kind: 'record', value: parseType(argument, path, resolve), ...modifiers };
  const named = resolve(type);
  if (named) return { ...named, ...modifiers };
  return fail(`unknown type "${text}"`, path);
}

function enumValues(values: unknown, path: string): string[] {
  if (!Array.isArray(values) || values.length === 0 || values.some(v => v === '' || v === null || typeof v === 'object')) {
    fail('enum needs a non-empty list of scalar values', path);
  }
  const strings = values.map(String);
  if (new Set(strings).size !== strings.length) fail('enum values must be unique', path);
  return strings;
}

function checkPattern(pattern: string | undefined, path: string): string | undefined {
  if (pattern === undefined) return undefined;
  try {
    new RegExp(pattern);
  } catch (error) {
    fail(`invalid pattern: ${(error as Error).message}`, path);
  }
  return pattern;
}

function parseUnion(
  map: YamlMap,
  path: string,
  resolve: Resolve,
): { discriminator: string; variants: Record<string, Fields> } {
  const { discriminator } = map;
  if (typeof discriminator !== 'string' || discriminator === '' || discriminator === '__proto__') {
    fail('expected a non-empty field name', `${path}.discriminator`);
  }
  const entries = Object.entries(asMap(map.variants, `${path}.variants`));
  if (entries.length === 0) fail('union needs at least one variant', `${path}.variants`);
  const variants = Object.fromEntries(entries.map(([tag, value]) => {
    const fields = parseFields(value, `${path}.variants.${tag}`, resolve);
    if (Object.hasOwn(fields, discriminator)) {
      fail('a variant cannot redeclare the discriminator', `${path}.variants.${tag}.${discriminator}`);
    }
    return [tag, fields];
  }));
  return { discriminator, variants };
}

function parseField(value: unknown, path: string, resolve: Resolve): FieldSpec {
  if (typeof value === 'string') return parseShorthand(value, path, resolve);
  const map = asMap(value, path);
  // A non-string `type` is a nested field that happens to be called "type".
  if (typeof map.type !== 'string') return { kind: 'object', fields: parseFields(map, path, resolve) };

  const kind = map.type;
  const keys = Object.hasOwn(TYPE_KEYS, kind) ? TYPE_KEYS[kind] : undefined;
  const named = keys ? undefined : resolve(kind);
  if (!keys && !named) fail(`unknown type "${kind}"`, `${path}.type`);
  assertKeys(map, [...FIELD_KEYS, ...(keys ?? [])], path);

  const modifiers = compact<{
    optional?: boolean;
    nullable?: boolean;
    immutable?: boolean;
    ignoreOnUpdate?: boolean;
    validateOnUpdate?: boolean;
  }>({
    optional: optional(map, 'optional', 'boolean', path),
    nullable: optional(map, 'nullable', 'boolean', path),
    immutable: optional(map, 'immutable', 'boolean', path),
    ignoreOnUpdate: optional(map, 'ignoreOnUpdate', 'boolean', path),
    validateOnUpdate: optional(map, 'validateOnUpdate', 'boolean', path),
  });
  if (named) return withDefault({ ...named, ...modifiers }, map.default, `${path}.default`);

  const min = optional<number>(map, 'min', 'number', path);
  const max = optional<number>(map, 'max', 'number', path);
  if (min !== undefined && max !== undefined && min > max) fail('min is greater than max', path);
  if (map.format !== undefined && !isOneOf(FORMATS, map.format)) {
    fail(`unknown string format "${String(map.format)}"`, `${path}.format`);
  }

  const spec = compact<FieldSpec>({
    kind,
    format: map.format,
    min,
    max,
    trim: optional(map, 'trim', 'boolean', path),
    lowercase: optional(map, 'lowercase', 'boolean', path),
    uppercase: optional(map, 'uppercase', 'boolean', path),
    pattern: checkPattern(optional<string>(map, 'pattern', 'string', path), `${path}.pattern`),
    values: kind === 'enum' ? enumValues(map.values, `${path}.values`) : undefined,
    item: kind === 'array' ? parseField(map.item, `${path}.item`, resolve) : undefined,
    value: kind === 'record' ? parseField(map.value, `${path}.value`, resolve) : undefined,
    fields: kind === 'object' ? parseFields(map.fields, `${path}.fields`, resolve) : undefined,
    ...(kind === 'union' ? parseUnion(map, path, resolve) : {}),
    ...modifiers,
  } as never);
  return withDefault(spec, map.default, `${path}.default`);
}

function parseFields(value: unknown, path: string, resolve: Resolve): Record<string, FieldSpec> {
  return Object.fromEntries(
    Object.entries(asMap(value, path)).map(([key, field]) => [key, parseField(field, `${path}.${key}`, resolve)]),
  );
}

/** Parses the `types:` block. Types resolve on demand, so they may reference each other in any order. */
function parseTypes(value: unknown): Resolve {
  const definitions = value === undefined ? {} : asMap(value, 'types');
  const resolved = new Map<string, FieldSpec>();
  const stack: string[] = [];
  const resolve: Resolve = name => {
    if (!Object.hasOwn(definitions, name)) return undefined;
    const cached = resolved.get(name);
    if (cached) return cached;
    if (stack.includes(name)) {
      const cycle = [...stack.slice(stack.indexOf(name)), name].join(' -> ');
      fail(`circular type reference: ${cycle}`, `types.${name}`);
    }
    stack.push(name);
    const spec = parseField(definitions[name], `types.${name}`, resolve);
    stack.pop();
    resolved.set(name, spec);
    return spec;
  };

  for (const name of Object.keys(definitions)) {
    if (!/^[\p{ID_Start}_$][\p{ID_Continue}$]*$/u.test(name) || RESERVED_TYPE_NAMES.includes(name)) {
      fail(`"${name}" cannot be used as a type name`, `types.${name}`);
    }
  }
  // Validate unused types too.
  for (const name of Object.keys(definitions)) resolve(name);
  return resolve;
}

/** Dot-paths of fields carrying `flag`. Array items and record values have no static path. */
function flaggedPaths(fields: Fields, flag: 'immutable' | 'ignoreOnUpdate', prefix = ''): string[] {
  return Object.entries(fields).flatMap(([key, spec]) => {
    const path = `${prefix}${key}`;
    const nested = spec.kind === 'object' ? [spec.fields] : spec.kind === 'union' ? Object.values(spec.variants) : [];
    return [
      ...(spec[flag] === true ? [path] : []),
      ...nested.flatMap(child => flaggedPaths(child, flag, `${path}.`)),
    ];
  });
}

const mergePaths = (declared: string[] | undefined, flagged: string[]): string[] | undefined =>
  flagged.length === 0 ? declared : [...new Set([...(declared ?? []), ...flagged])];

function collectionId(value: unknown, path: string): string {
  if (typeof value !== 'string' || value === '' || value.includes('/')) {
    fail('expected a non-empty collection name without "/"', path);
  }
  return value;
}

function stringList(value: unknown, path: string): string[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.some(item => typeof item !== 'string')) fail('expected a list of strings', path);
  return value;
}

export function parseIndexField(spec: string, path: string): FirestoreIndexField {
  const [fieldPath = '', mode = 'asc', ...rest] = spec.trim().split(/\s+/);
  if (fieldPath === '' || rest.length > 0 || !isOneOf(INDEX_MODES, mode)) {
    fail(`invalid index field "${spec}"; expected "<fieldPath> [asc|desc|array]"`, path);
  }
  if (mode === 'array') return { fieldPath, arrayConfig: 'CONTAINS' };
  return { fieldPath, order: mode === 'desc' ? 'DESCENDING' : 'ASCENDING' };
}

function indexFields(value: unknown, path: string): string[] {
  const fields = stringList(value, path);
  if (fields === undefined || fields.length === 0) fail('expected a non-empty list of fields', path);
  fields.forEach((field, index) => parseIndexField(field, `${path}.${index}`));
  return fields;
}

function parseIndexes(value: unknown, path: string): IndexSpec[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) fail('expected a list of indexes', path);
  return value.map((entry: unknown, index): IndexSpec => {
    const at = `${path}.${index}`;
    if (Array.isArray(entry)) return indexFields(entry, at);
    const map = asMap(entry, at);
    assertKeys(map, ['fields', 'queryScope'], at);
    const fields = indexFields(map.fields, `${at}.fields`);
    const { queryScope } = map;
    if (queryScope === undefined) return { fields };
    if (!isOneOf(QUERY_SCOPES, queryScope)) fail('expected "COLLECTION" or "COLLECTION_GROUP"', `${at}.queryScope`);
    return { fields, queryScope };
  });
}

function parseTimestamps(value: unknown, path: string): TimestampsSpec | undefined {
  if (value === undefined || typeof value === 'boolean') return value;
  const map = asMap(value, path);
  const fields = ['createdAtField', 'updatedAtField', 'archivedAtField'];
  assertKeys(map, ['enabled', ...fields], path);
  optional(map, 'enabled', 'boolean', path);
  for (const field of fields) optional(map, field, 'string', path);
  return map as TimestampsSpec;
}

function parseValidateOnUpdate(value: unknown, path: string): ValidateOnUpdateSpec | undefined {
  if (value === undefined || typeof value === 'boolean' || value === 'strict') return value;
  return fail("expected a boolean or 'strict'", path);
}

function parseModel(key: string, value: unknown, path: string, resolve: Resolve): ModelSpec {
  const map = asMap(value, path);
  assertKeys(map, MODEL_KEYS, path);
  const archive = map.archiveCollectionName ?? map.archive;
  const parentalIdField = map.parentalIdField === false
    ? false
    : optional<string>(map, 'parentalIdField', 'string', path);

  const fields = map.fields === undefined ? {} : parseFields(map.fields, `${path}.fields`, resolve);
  // The pipeline strips `id` before validating writes, so a declared one would break `create`.
  if (map.injectId !== false && Object.hasOwn(fields, 'id')) {
    fail('"id" is injected automatically; remove it or set injectId: false', `${path}.fields.id`);
  }

  const timestamps = parseTimestamps(map.timestamps, `${path}.timestamps`);
  const declaredImmutable = stringList(map.immutableFields, `${path}.immutableFields`);
  const flaggedImmutable = flaggedPaths(fields, 'immutable');
  const timestampsEnabled = timestamps === undefined
    ? true
    : typeof timestamps === 'boolean'
      ? timestamps
      : timestamps.enabled !== false;
  const createdAtField = typeof timestamps === 'object' ? (timestamps.createdAtField ?? 'createdAt') : 'createdAt';
  const immutableBase = declaredImmutable === undefined && flaggedImmutable.length > 0 && timestampsEnabled
    ? [createdAtField]
    : declaredImmutable;

  return compact<ModelSpec>({
    name: collectionId(map.name ?? key, `${path}.name`),
    fields,
    archiveCollectionName: archive === undefined ? undefined : collectionId(archive, `${path}.archive`),
    injectId: optional(map, 'injectId', 'boolean', path),
    immutableFields: mergePaths(immutableBase, flaggedImmutable),
    ignoreAttributesAtUpdate: mergePaths(
      stringList(map.ignoreAttributesAtUpdate, `${path}.ignoreAttributesAtUpdate`),
      flaggedPaths(fields, 'ignoreOnUpdate'),
    ),
    parentalIdField,
    validateOnGet: optional(map, 'validateOnGet', 'boolean', path),
    validateOnWrite: optional(map, 'validateOnWrite', 'boolean', path),
    validateOnUpdate: parseValidateOnUpdate(map.validateOnUpdate, `${path}.validateOnUpdate`),
    timestamps,
    subcollections: map.subcollections === undefined
      ? undefined
      : parseModels(map.subcollections, `${path}.subcollections`, resolve),
    indexes: parseIndexes(map.indexes, `${path}.indexes`),
  });
}

function parseModels(value: unknown, path: string, resolve: Resolve): Record<string, ModelSpec> {
  return Object.fromEntries(
    Object.entries(asMap(value, path || '<root>')).map(([key, model]) => [
      key,
      parseModel(key, model, path ? `${path}.${key}` : key, resolve),
    ]),
  );
}

/** Accepts either a bare model map or `{ schema?, packageName?, types?, models }`. */
export function parseModelsYaml(yamlText: string): ModelsConfig {
  let document: unknown;
  try {
    document = parse(yamlText);
  } catch (error) {
    throw new YamlModelError(`invalid YAML: ${(error as Error).message}`);
  }
  const root = asMap(document, '<root>');
  const wrapped = Object.hasOwn(root, 'models') &&
    Object.keys(root).every(key => ['schema', 'packageName', 'types', 'models'].includes(key));
  const { schema, packageName, types } = wrapped ? root : ({} as YamlMap);
  if (schema !== undefined && schema !== 'zod' && schema !== 'valibot') fail('expected "zod" or "valibot"', 'schema');
  if (packageName !== undefined && typeof packageName !== 'string') fail('expected a string', 'packageName');

  const resolve = parseTypes(types);
  const models = wrapped ? parseModels(root.models, 'models', resolve) : parseModels(root, '', resolve);
  if (Object.keys(models).length === 0) fail('define at least one model', wrapped ? 'models' : '<root>');
  return compact<ModelsConfig>({ schema, packageName, models });
}
