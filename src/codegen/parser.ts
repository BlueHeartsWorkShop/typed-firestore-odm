import { parse } from 'yaml';
import { YamlModelError } from './types';
import type { FieldSpec, ModelSpec, ModelsConfig, TimestampsSpec } from './types';

type YamlMap = Record<string, unknown>;

const PRIMITIVES = ['string', 'number', 'int', 'boolean', 'date', 'timestamp', 'unknown'] as const;
const FORMATS = ['email', 'url', 'uuid'] as const;
const MODEL_KEYS = [
  'name', 'fields', 'archive', 'archiveCollectionName', 'injectId', 'immutableFields',
  'ignoreAttributesAtUpdate', 'parentalIdField', 'validateOnGet', 'validateOnWrite',
  'timestamps', 'subcollections',
];
const TYPE_KEYS: Record<string, readonly string[]> = {
  string: ['format', 'min', 'max'], number: ['min', 'max'], int: ['min', 'max'],
  boolean: [], date: [], timestamp: [], unknown: [],
  enum: ['values'], array: ['item', 'min', 'max'], record: ['value'], object: ['fields'],
};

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
    case 'object':
      return isMap(value) &&
        Object.keys(value).every(key => Object.hasOwn(spec.fields, key)) &&
        Object.entries(spec.fields).every(([key, field]) => Object.hasOwn(value, key)
          ? matches(field, value[key])
          : field.optional === true && field.default === undefined);
    default: return false; // date and timestamp have no literal form
  }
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

function parseShorthand(text: string, path: string): FieldSpec {
  const [type = '', literal, ...rest] = split(text, '=');
  if (rest.length > 0) fail(`more than one default in "${text}"`, path);
  const spec = parseType(type, path);
  return literal === undefined ? spec : withDefault(spec, parseLiteral(literal, spec, path), path);
}

function parseType(text: string, path: string): FieldSpec {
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
  if (type.endsWith('[]')) return { kind: 'array', item: parseType(type.slice(0, -2), path), ...modifiers };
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
  if (call === 'record') return { kind: 'record', value: parseType(argument, path), ...modifiers };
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

function parseField(value: unknown, path: string): FieldSpec {
  if (typeof value === 'string') return parseShorthand(value, path);
  const map = asMap(value, path);
  // A non-string `type` is a nested field that happens to be called "type".
  if (typeof map.type !== 'string') return { kind: 'object', fields: parseFields(map, path) };

  const kind = map.type;
  const keys = Object.hasOwn(TYPE_KEYS, kind) ? TYPE_KEYS[kind] : undefined;
  if (!keys) fail(`unknown type "${kind}"`, `${path}.type`);
  assertKeys(map, ['type', 'optional', 'nullable', 'default', ...keys], path);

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
    values: kind === 'enum' ? enumValues(map.values, `${path}.values`) : undefined,
    item: kind === 'array' ? parseField(map.item, `${path}.item`) : undefined,
    value: kind === 'record' ? parseField(map.value, `${path}.value`) : undefined,
    fields: kind === 'object' ? parseFields(map.fields, `${path}.fields`) : undefined,
    optional: optional(map, 'optional', 'boolean', path),
    nullable: optional(map, 'nullable', 'boolean', path),
  } as never);
  return withDefault(spec, map.default, `${path}.default`);
}

function parseFields(value: unknown, path: string): Record<string, FieldSpec> {
  return Object.fromEntries(
    Object.entries(asMap(value, path)).map(([key, field]) => [key, parseField(field, `${path}.${key}`)]),
  );
}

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

function parseTimestamps(value: unknown, path: string): TimestampsSpec | undefined {
  if (value === undefined || typeof value === 'boolean') return value;
  const map = asMap(value, path);
  const fields = ['createdAtField', 'updatedAtField', 'archivedAtField'];
  assertKeys(map, ['enabled', ...fields], path);
  optional(map, 'enabled', 'boolean', path);
  for (const field of fields) optional(map, field, 'string', path);
  return map as TimestampsSpec;
}

function parseModel(key: string, value: unknown, path: string): ModelSpec {
  const map = asMap(value, path);
  assertKeys(map, MODEL_KEYS, path);
  const archive = map.archiveCollectionName ?? map.archive;
  const parentalIdField = map.parentalIdField === false
    ? false
    : optional<string>(map, 'parentalIdField', 'string', path);

  const fields = map.fields === undefined ? {} : parseFields(map.fields, `${path}.fields`);
  // The pipeline strips `id` before validating writes, so a declared one would break `create`.
  if (map.injectId !== false && Object.hasOwn(fields, 'id')) {
    fail('"id" is injected automatically; remove it or set injectId: false', `${path}.fields.id`);
  }

  return compact<ModelSpec>({
    name: collectionId(map.name ?? key, `${path}.name`),
    fields,
    archiveCollectionName: archive === undefined ? undefined : collectionId(archive, `${path}.archive`),
    injectId: optional(map, 'injectId', 'boolean', path),
    immutableFields: stringList(map.immutableFields, `${path}.immutableFields`),
    ignoreAttributesAtUpdate: stringList(map.ignoreAttributesAtUpdate, `${path}.ignoreAttributesAtUpdate`),
    parentalIdField,
    validateOnGet: optional(map, 'validateOnGet', 'boolean', path),
    validateOnWrite: optional(map, 'validateOnWrite', 'boolean', path),
    timestamps: parseTimestamps(map.timestamps, `${path}.timestamps`),
    subcollections: map.subcollections === undefined
      ? undefined
      : parseModels(map.subcollections, `${path}.subcollections`),
  });
}

function parseModels(value: unknown, path: string): Record<string, ModelSpec> {
  return Object.fromEntries(
    Object.entries(asMap(value, path || '<root>')).map(([key, model]) => [
      key,
      parseModel(key, model, path ? `${path}.${key}` : key),
    ]),
  );
}

/** Accepts either a bare model map or `{ schema?, packageName?, models }`. */
export function parseModelsYaml(yamlText: string): ModelsConfig {
  let document: unknown;
  try {
    document = parse(yamlText);
  } catch (error) {
    throw new YamlModelError(`invalid YAML: ${(error as Error).message}`);
  }
  const root = asMap(document, '<root>');
  const wrapped = Object.hasOwn(root, 'models') &&
    Object.keys(root).every(key => ['schema', 'packageName', 'models'].includes(key));
  const { schema, packageName } = wrapped ? root : ({} as YamlMap);
  if (schema !== undefined && schema !== 'zod' && schema !== 'valibot') fail('expected "zod" or "valibot"', 'schema');
  if (packageName !== undefined && typeof packageName !== 'string') fail('expected a string', 'packageName');

  const models = wrapped ? parseModels(root.models, 'models') : parseModels(root, '');
  if (Object.keys(models).length === 0) fail('define at least one model', wrapped ? 'models' : '<root>');
  return compact<ModelsConfig>({ schema, packageName, models });
}
