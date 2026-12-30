import { parse } from 'yaml';
import { optimisticLockField } from '../converters/optimistic-lock';
import { softDeleteField } from '../converters/soft-delete';
import { isSafeFieldName } from '../types/plain-object';
import {
  FORMATS,
  PRIMITIVES,
  refTarget,
  RESERVED_TYPE_NAMES,
  TYPE_KEYS,
  asMap,
  assertKeys,
  compact,
  dynamicField,
  enumValues,
  fail,
  isMap,
  isOneOf,
  optional,
  parseShorthand,
  withDefault,
} from './shorthand';
import type { Fields, Resolve, YamlMap } from './shorthand';
import {
  RULE_OPERATIONS,
  SCOPE_KEYS,
  collectionId,
  metadataField,
  parseHooks,
  parseIndexes,
  parseMigrations,
  parseRules,
  parseRoles,
  parseAccess,
  parseScopes,
  parseSeedEntries,
  parseSoftDelete,
  parseTimestamps,
  parseTransforms,
  parseUnknownUpdatePath,
  parseValidateOnUpdate,
  positiveInt,
  stringList,
} from './yaml-validator';
import { explicitIgnoreMap, explicitImmutableMap, flaggedPaths } from './model-fields';
import { YamlModelError } from './types';
import type { FieldSpec, ModelSpec, ModelsConfig, SeedEntry } from './types';

export { explicitIgnoreAttributesAtUpdateOf, explicitImmutableFieldsOf, flaggedPathSegments, flaggedPaths } from './model-fields';
export { parseLiteral, parseShorthand, parseType, split, unquote } from './shorthand';
export {
  parseHooks,
  parseSeedEntries,
  parseTransforms,
  parseIndexField,
  parseIndexes,
  parseMigrations,
  parseRules,
  parseRoles,
  parseAccess,
  parseScopes,
  parseSoftDelete,
  parseTimestamps,
  parseUnknownUpdatePath,
  parseValidateOnUpdate,
  validateRuleExpr,
} from './yaml-validator';

const DERIVE_OPS = ['lowercase', 'uppercase', 'trim', 'slug', 'tokens', 'prefixes', 'concat'] as const;

function parseEnumTransitions(
  value: unknown,
  enumVals: readonly string[] | undefined,
  path: string,
): Readonly<Record<string, readonly string[]>> | undefined {
  if (value === undefined) return undefined;
  const map = asMap(value, path);
  const allowed = new Set(enumVals ?? []);
  const result: Record<string, readonly string[]> = {};
  for (const [from, targets] of Object.entries(map)) {
    const at = `${path}.${from}`;
    if (!allowed.has(from)) fail(`unknown enum state "${from}" in transitions`, at);
    if (!Array.isArray(targets) || targets.some(t => typeof t !== 'string')) {
      fail('expected a list of enum target strings', at);
    }
    for (const target of targets as readonly string[]) {
      if (!allowed.has(target)) fail(`unknown enum target state "${target}" in transitions`, at);
    }
    result[from] = [...new Set(targets as readonly string[])];
  }
  return result;
}

function parseOptimisticLock(value: unknown, path: string): ModelSpec['optimisticLock'] {
  if (value === undefined) return undefined;
  if (typeof value === 'boolean') return value;
  const map = asMap(value, path);
  assertKeys(map, ['enabled', 'field'], path);
  const enabled = optional<boolean>(map, 'enabled', 'boolean', path);
  const field = map.field === undefined ? undefined : metadataField(map.field, `${path}.field`, true);
  return compact({ enabled, field });
}

function parseComputed(value: unknown, path: string): ModelSpec['computed'] {
  if (value === undefined) return undefined;
  const map = asMap(value, path);
  const result: Record<string, string> = {};
  for (const [name, template] of Object.entries(map)) {
    if (!isSafeFieldName(name)) fail(`unsafe computed field name "${name}"`, `${path}.${name}`);
    if (typeof template !== 'string' || template.trim() === '') {
      fail('expected a non-empty template string', `${path}.${name}`);
    }
    result[name] = template;
  }
  return result;
}

function parseDerive(value: unknown, path: string): ModelSpec['derive'] {
  if (value === undefined) return undefined;
  const map = asMap(value, path);
  const result: Record<string, { from: string | readonly string[]; op: (typeof DERIVE_OPS)[number]; separator?: string }> = {};
  for (const [name, raw] of Object.entries(map)) {
    const at = `${path}.${name}`;
    if (!isSafeFieldName(name)) fail(`unsafe derive field name "${name}"`, at);
    const entry = asMap(raw, at);
    assertKeys(entry, ['from', 'op', 'separator'], at);
    let from: string | readonly string[];
    if (typeof entry.from === 'string' && entry.from.trim() !== '') {
      from = entry.from;
    } else if (Array.isArray(entry.from) && entry.from.length > 0 && entry.from.every(s => typeof s === 'string' && s.trim() !== '')) {
      from = entry.from as readonly string[];
    } else {
      fail('expected a non-empty field name or list of field names', `${at}.from`);
    }
    if (!isOneOf(DERIVE_OPS, entry.op)) {
      fail(`expected one of ${DERIVE_OPS.join(', ')}`, `${at}.op`);
    }
    const separator = optional<string>(entry, 'separator', 'string', at);
    result[name] = compact({ from, op: entry.op, separator });
  }
  return result;
}

function parseKey(value: unknown, path: string): ModelSpec['key'] {
  if (value === undefined) return undefined;
  if (typeof value === 'string') {
    if (value.trim() === '') fail('key template must not be empty', path);
    return value;
  }
  if (Array.isArray(value) && value.length > 0 && value.every(item => typeof item === 'string' && item.trim() !== '')) {
    return value as readonly string[];
  }
  fail('expected a non-empty key template string or list of field names', path);
}

const MODEL_KEYS = [
  'name', 'fields', 'archive', 'archiveCollectionName', 'injectId', 'immutableFields',
  'ignoreAttributesAtUpdate', 'parentalIdField', 'validateOnGet', 'validateOnWrite',
  'validateOnUpdate', 'unknownUpdatePath', 'scopes', 'timestamps', 'subcollections', 'indexes', 'rules', 'access',
  'schemaVersion', 'versionField', 'migrations', 'softDelete', 'optimisticLock', 'computed', 'derive', 'key',
  'hooks', 'transforms', 'seeds',
];
const FIELD_KEYS = [
  'type', 'optional', 'nullable', 'default', 'immutable', 'ignoreOnUpdate', 'validateOnUpdate',
  'readOnly', 'writeOnly', 'createOnly', 'index', 'ttl',
];

const MAP_MODEL_KEYS = ['fields', 'subcollections', 'scopes'];
const TIMESTAMP_KEYS = ['enabled', 'createdAtField', 'updatedAtField', 'archivedAtField'];
const SOFT_DELETE_KEYS = ['enabled', 'field'];
const MAX_SCHEMA_DEPTH = 64;
const MAX_EXPANDED_SCHEMA_NODES = 4096;

interface SchemaBudget {
  remaining: number;
}

function consumeSchemaNodes(budget: SchemaBudget, count: number, path: string): void {
  budget.remaining -= count;
  if (budget.remaining < 0) {
    fail(`schema exceeds maximum expanded node count of ${MAX_EXPANDED_SCHEMA_NODES}`, path);
  }
}

function fieldDepth(spec: FieldSpec, cache: WeakMap<FieldSpec, number> = new WeakMap()): number {
  const cached = cache.get(spec);
  if (cached !== undefined) return cached;
  let deepest = 0;
  if (spec.kind === 'array') deepest = fieldDepth(spec.item, cache);
  else if (spec.kind === 'record') deepest = fieldDepth(spec.value, cache);
  else if (spec.kind === 'object') {
    for (const child of Object.values(spec.fields)) deepest = Math.max(deepest, fieldDepth(child, cache));
  } else if (spec.kind === 'union') {
    for (const variant of Object.values(spec.variants)) {
      for (const child of Object.values(variant)) deepest = Math.max(deepest, fieldDepth(child, cache));
    }
  }
  const depth = deepest + 1;
  cache.set(spec, depth);
  return depth;
}

function fieldNodeCount(spec: FieldSpec, cache: WeakMap<FieldSpec, number>): number {
  const cached = cache.get(spec);
  if (cached !== undefined) return cached;
  const limit = MAX_EXPANDED_SCHEMA_NODES;
  let total = 1;
  const add = (n: number): void => {
    total = total > limit ? limit + 1 : total + n;
  };
  if (spec.kind === 'array') {
    add(fieldNodeCount(spec.item, cache));
  } else if (spec.kind === 'record') {
    add(fieldNodeCount(spec.value, cache));
  } else if (spec.kind === 'object') {
    for (const child of Object.values(spec.fields)) {
      add(fieldNodeCount(child, cache));
      if (total > limit) break;
    }
  } else if (spec.kind === 'union') {
    for (const variant of Object.values(spec.variants)) {
      add(1);
      for (const child of Object.values(variant)) {
        add(fieldNodeCount(child, cache));
        if (total > limit) break;
      }
      if (total > limit) break;
    }
  }
  const bounded = Math.min(total, limit + 1);
  cache.set(spec, bounded);
  return bounded;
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
  ancestors: Set<object>,
  depth: number,
  budget: SchemaBudget,
  sizeCache: WeakMap<FieldSpec, number>,
): { discriminator: string; variants: Record<string, Fields> } {
  const { discriminator } = map;
  if (!isSafeFieldName(discriminator)) {
    fail('expected a non-empty field name without reserved names', `${path}.discriminator`);
  }
  const entries = Object.entries(asMap(map.variants, `${path}.variants`));
  if (entries.length === 0) fail('union needs at least one variant', `${path}.variants`);
  const variants = Object.fromEntries(entries.map(([tag, value]) => {
    const fields = parseFields(value, `${path}.variants.${tag}`, resolve, ancestors, depth, budget, sizeCache);
    if (Object.hasOwn(fields, discriminator)) {
      fail('a variant cannot redeclare the discriminator', `${path}.variants.${tag}.${discriminator}`);
    }
    return [tag, fields];
  }));
  return { discriminator, variants };
}

function checkStages(
  modifiers: Pick<FieldSpec, 'readOnly' | 'writeOnly' | 'createOnly'>,
  path: string,
): void {
  const { readOnly, writeOnly, createOnly } = modifiers;
  if (readOnly === true && writeOnly === true) fail('readOnly and writeOnly cannot be combined', path);
  if (readOnly === true && createOnly === true) fail('readOnly and createOnly cannot be combined', path);
  if (writeOnly === true && createOnly === true) fail('writeOnly and createOnly cannot be combined', path);
}

function parseFieldEntries(
  map: YamlMap,
  path: string,
  resolve: Resolve,
  ancestors: Set<object>,
  depth: number,
  budget: SchemaBudget,
  sizeCache: WeakMap<FieldSpec, number>,
): Record<string, FieldSpec> {
  return Object.fromEntries(
    Object.entries(map).map(([key, field]) => {
      if (!isSafeFieldName(key)) fail(`unsafe field name "${key}"`, `${path}.${key}`);
      return [
        key,
        parseField(field, `${path}.${key}`, resolve, ancestors, depth, budget, sizeCache),
      ];
    }),
  );
}

function parseField(
  value: unknown,
  path: string,
  resolve: Resolve,
  ancestors: Set<object> = new Set(),
  depth = 0,
  budget: SchemaBudget = { remaining: MAX_EXPANDED_SCHEMA_NODES },
  sizeCache: WeakMap<FieldSpec, number> = new WeakMap(),
): FieldSpec {
  if (depth > MAX_SCHEMA_DEPTH) fail(`schema exceeds maximum nesting depth of ${MAX_SCHEMA_DEPTH}`, path);
  if (typeof value === 'string') {
    const spec = parseShorthand(value, path, resolve);
    if (depth + fieldDepth(spec) - 1 > MAX_SCHEMA_DEPTH) fail(`schema exceeds maximum nesting depth of ${MAX_SCHEMA_DEPTH}`, path);
    consumeSchemaNodes(budget, fieldNodeCount(spec, sizeCache), path);
    return spec;
  }
  const map = asMap(value, path);
  if (ancestors.has(map)) fail('circular YAML alias in field definition', path);
  ancestors.add(map);
  try {
    // A non-string `type` is a nested field that happens to be called "type".
    if (typeof map.type !== 'string') {
      consumeSchemaNodes(budget, 1, path);
      return { kind: 'object', fields: parseFieldEntries(map, path, resolve, ancestors, depth + 1, budget, sizeCache) };
    }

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
      readOnly?: boolean;
      writeOnly?: boolean;
      createOnly?: boolean;
      index?: boolean;
      ttl?: boolean;
    }>({
      optional: optional(map, 'optional', 'boolean', path),
      nullable: optional(map, 'nullable', 'boolean', path),
      immutable: optional(map, 'immutable', 'boolean', path),
      ignoreOnUpdate: optional(map, 'ignoreOnUpdate', 'boolean', path),
      validateOnUpdate: optional(map, 'validateOnUpdate', 'boolean', path),
      readOnly: optional(map, 'readOnly', 'boolean', path),
      writeOnly: optional(map, 'writeOnly', 'boolean', path),
      createOnly: optional(map, 'createOnly', 'boolean', path),
      index: optional(map, 'index', 'boolean', path),
      ttl: optional(map, 'ttl', 'boolean', path),
    });
    checkStages({ ...named, ...modifiers }, path);
    if (modifiers.ttl === true && !['timestamp', 'date'].includes(named?.kind ?? kind)) {
      fail('ttl is only allowed on timestamp or date fields', `${path}.ttl`);
    }
    if (named) {
      if (depth + fieldDepth(named) - 1 > MAX_SCHEMA_DEPTH) fail(`schema exceeds maximum nesting depth of ${MAX_SCHEMA_DEPTH}`, path);
      consumeSchemaNodes(budget, fieldNodeCount(named, sizeCache), path);
      return withDefault({ ...named, ...modifiers }, map.default, `${path}.default`);
    }

    consumeSchemaNodes(budget, 1, path);

    const min = optional<number>(map, 'min', 'number', path);
    const max = optional<number>(map, 'max', 'number', path);
    if ((kind === 'string' || kind === 'array') && min !== undefined && min < 0) {
      fail('min must not be negative', `${path}.min`);
    }
    if ((kind === 'string' || kind === 'array') && max !== undefined && max < 0) {
      fail('max must not be negative', `${path}.max`);
    }
    if (min !== undefined && max !== undefined && min > max) fail('min is greater than max', path);
    if (
      (kind === 'int' || kind === 'string' || kind === 'array') &&
      min !== undefined &&
      max !== undefined &&
      Math.ceil(min) > Math.floor(max)
    ) {
      fail(kind === 'int' ? 'no integer in the specified bounds' : 'no integer length in the specified bounds', path);
    }
    if (map.format !== undefined && !isOneOf(FORMATS, map.format)) {
      fail(`unknown string format "${String(map.format)}"`, `${path}.format`);
    }

const DISTANCE_MEASURES = ['EUCLIDEAN', 'COSINE', 'DOT_PRODUCT'] as const;

function parseVectorDimension(value: unknown, path: string): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > 2048) {
    fail('expected an integer between 1 and 2048', path);
  }
  return value;
}

function parseDistanceMeasure(value: unknown, path: string): 'EUCLIDEAN' | 'COSINE' | 'DOT_PRODUCT' | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string') fail('expected "EUCLIDEAN", "COSINE", or "DOT_PRODUCT"', path);
  const normalized = value.toUpperCase();
  if (!isOneOf(DISTANCE_MEASURES, normalized)) {
    fail('expected "EUCLIDEAN", "COSINE", or "DOT_PRODUCT"', path);
  }
  return normalized;
}

    const enumVals = kind === 'enum' ? enumValues(map.values, `${path}.values`) : undefined;
    const transitions = kind === 'enum' ? parseEnumTransitions(map.transitions, enumVals, `${path}.transitions`) : undefined;
    const spec = compact<FieldSpec>({
      kind,
      format: map.format,
      min,
      max,
      trim: optional(map, 'trim', 'boolean', path),
      lowercase: optional(map, 'lowercase', 'boolean', path),
      uppercase: optional(map, 'uppercase', 'boolean', path),
      pattern: checkPattern(optional<string>(map, 'pattern', 'string', path), `${path}.pattern`),
      target: kind === 'ref' ? refTarget(map.target, `${path}.target`) : undefined,
      dimension: kind === 'vector' ? parseVectorDimension(map.dimension, `${path}.dimension`) : undefined,
      distanceMeasure: kind === 'vector' ? parseDistanceMeasure(map.distanceMeasure, `${path}.distanceMeasure`) : undefined,
      values: enumVals,
      transitions,
      item: kind === 'array' ? dynamicField(parseField(map.item, `${path}.item`, resolve, ancestors, depth + 1, budget, sizeCache), `${path}.item`) : undefined,
      value: kind === 'record' ? dynamicField(parseField(map.value, `${path}.value`, resolve, ancestors, depth + 1, budget, sizeCache), `${path}.value`) : undefined,
      fields: kind === 'object' ? parseFields(map.fields, `${path}.fields`, resolve, ancestors, depth + 1, budget, sizeCache) : undefined,
      ...(kind === 'union' ? parseUnion(map, path, resolve, ancestors, depth + 1, budget, sizeCache) : {}),
      ...modifiers,
    } as never);
    return withDefault(spec, map.default, `${path}.default`);
  } finally {
    ancestors.delete(map);
  }
}

function parseFields(
  value: unknown,
  path: string,
  resolve: Resolve,
  ancestors: Set<object> = new Set(),
  depth = 0,
  budget: SchemaBudget = { remaining: MAX_EXPANDED_SCHEMA_NODES },
  sizeCache: WeakMap<FieldSpec, number> = new WeakMap(),
): Record<string, FieldSpec> {
  if (depth > MAX_SCHEMA_DEPTH) fail(`schema exceeds maximum nesting depth of ${MAX_SCHEMA_DEPTH}`, path);
  const map = asMap(value, path);
  if (ancestors.has(map)) fail('circular YAML alias in fields mapping', path);
  ancestors.add(map);
  try {
    return parseFieldEntries(map, path, resolve, ancestors, depth + 1, budget, sizeCache);
  } finally {
    ancestors.delete(map);
  }
}

/** Parses the `types:` block. Types resolve on demand, so they may reference each other in any order. */
function parseTypes(value: unknown, sizeCache: WeakMap<FieldSpec, number>): Resolve {
  const definitions = value === undefined ? {} : asMap(value, 'types');
  const resolved = new Map<string, FieldSpec>();
  const stack: string[] = [];
  const rawTypeBudget: SchemaBudget = { remaining: MAX_EXPANDED_SCHEMA_NODES };
  const resolve: Resolve = name => {
    if (!Object.hasOwn(definitions, name)) return undefined;
    const cached = resolved.get(name);
    if (cached) return cached;
    if (stack.includes(name)) {
      const cycle = [...stack.slice(stack.indexOf(name)), name].join(' -> ');
      fail(`circular type reference: ${cycle}`, `types.${name}`);
    }
    if (stack.length >= MAX_SCHEMA_DEPTH) fail(`type composition exceeds maximum nesting depth of ${MAX_SCHEMA_DEPTH}`, `types.${name}`);
    consumeSchemaNodes(rawTypeBudget, 1, `types.${name}`);
    stack.push(name);
    const typeBudget: SchemaBudget = { remaining: MAX_EXPANDED_SCHEMA_NODES };
    const spec = parseField(definitions[name], `types.${name}`, resolve, new Set(), 0, typeBudget, sizeCache);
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

const mergePaths = (declared: string[] | undefined, flagged: string[]): string[] | undefined =>
  flagged.length === 0 ? declared : [...new Set([...(declared ?? []), ...flagged])];

function parseModel(
  key: string,
  value: unknown,
  path: string,
  resolve: Resolve,
  isSubcollection = false,
  ancestors: Set<object> = new Set(),
  depth = 0,
  budget: SchemaBudget = { remaining: MAX_EXPANDED_SCHEMA_NODES },
  sizeCache: WeakMap<FieldSpec, number> = new WeakMap(),
  knownRoles: ReadonlySet<string> = new Set(),
): ModelSpec {
  if (depth > MAX_SCHEMA_DEPTH) fail(`schema exceeds maximum nesting depth of ${MAX_SCHEMA_DEPTH}`, path);
  consumeSchemaNodes(budget, 1, path);
  const map = asMap(value, path);
  if (ancestors.has(map)) fail('circular YAML alias in model definition', path);
  ancestors.add(map);
  try {
    assertKeys(map, MODEL_KEYS, path);
    const archive = map.archiveCollectionName ?? map.archive;
    const parentalIdField = map.parentalIdField === false
      ? false
      : metadataField(map.parentalIdField, `${path}.parentalIdField`, true);

    const fields = map.fields === undefined ? {} : parseFields(map.fields, `${path}.fields`, resolve, ancestors, depth + 1, budget, sizeCache);
    // The pipeline strips `id` before validating writes, so a declared one would break `create`.
    if (map.injectId !== false && Object.hasOwn(fields, 'id')) {
      fail('"id" is injected automatically; remove it or set injectId: false', `${path}.fields.id`);
    }

    const timestamps = parseTimestamps(map.timestamps, `${path}.timestamps`);
    const schemaVersion = map.schemaVersion === undefined ? undefined : positiveInt(map.schemaVersion, `${path}.schemaVersion`);
    const versionField = metadataField(map.versionField, `${path}.versionField`, true);
    const softDelete = parseSoftDelete(map.softDelete, `${path}.softDelete`);
    const declaredImmutable = stringList(map.immutableFields, `${path}.immutableFields`);
    const declaredIgnore = stringList(map.ignoreAttributesAtUpdate, `${path}.ignoreAttributesAtUpdate`);
    const flaggedImmutable = flaggedPaths(fields, 'immutable');
    const flaggedIgnore = flaggedPaths(fields, 'ignoreOnUpdate');
    const timestampsEnabled = timestamps === undefined
      ? true
      : typeof timestamps === 'boolean'
        ? timestamps
        : timestamps.enabled !== false;
    const createdAtField = typeof timestamps === 'object' ? (timestamps.createdAtField ?? 'createdAt') : 'createdAt';
    const updatedAtField = typeof timestamps === 'object' ? (timestamps.updatedAtField ?? 'updatedAt') : 'updatedAt';
    const archivedAtField = typeof timestamps === 'object' ? (timestamps.archivedAtField ?? 'archivedAt') : 'archivedAt';

    // Reject collisions across enabled metadata fields so Rules types/nullability cannot silently overwrite each other.
    const metadataEntries: Array<[label: string, field: string]> = [];
    if (timestampsEnabled) {
      metadataEntries.push(['timestamps.createdAtField', createdAtField]);
      metadataEntries.push(['timestamps.updatedAtField', updatedAtField]);
      metadataEntries.push(['timestamps.archivedAtField', archivedAtField]);
    }
    if (schemaVersion !== undefined || versionField !== undefined || (Array.isArray(map.migrations) && map.migrations.length > 0)) {
      metadataEntries.push(['versionField', versionField ?? 'schemaVersion']);
    }
    const deletedAt = softDeleteField(softDelete);
    if (deletedAt !== undefined) {
      metadataEntries.push(['softDelete.field', deletedAt]);
    }
    const optimisticLock = parseOptimisticLock(map.optimisticLock, `${path}.optimisticLock`);
    const lockField = optimisticLockField(optimisticLock);
    if (lockField !== undefined) {
      metadataEntries.push(['optimisticLock.field', lockField]);
    }
    if (map.injectId !== false) metadataEntries.push(['injectId', 'id']);
    if (parentalIdField !== false) {
      metadataEntries.push(['parentalIdField', parentalIdField ?? 'parentalId']);
    }
    const seenMetadata = new Map<string, string>();
    for (const [label, name] of metadataEntries) {
      const previous = seenMetadata.get(name);
      if (previous !== undefined) {
        fail(`metadata field "${name}" collides between ${previous} and ${label}`, `${path}.${label}`);
      }
      seenMetadata.set(name, label);
    }

    const flaggedCreateOnly = flaggedPaths(fields, 'createOnly');
    const immutableBase = declaredImmutable === undefined && (flaggedImmutable.length > 0 || flaggedCreateOnly.length > 0) && timestampsEnabled
      ? [createdAtField]
      : declaredImmutable;

    const rules = parseRules(map.rules, `${path}.rules`);
    const access = parseAccess(map.access, `${path}.access`, knownRoles);
    if (rules !== undefined && access !== undefined) {
      for (const op of ['read', 'write', 'create', 'update', 'delete'] as const) {
        if (rules[op] !== undefined && access[op] !== undefined) {
          fail(`cannot specify both "rules.${op}" and "access.${op}"`, `${path}.access.${op}`);
        }
      }
    }
    const collectedTransitions: Record<string, Readonly<Record<string, readonly string[]>>> = {};
    for (const [fieldName, fieldSpec] of Object.entries(fields)) {
      if (fieldSpec.kind === 'enum' && fieldSpec.transitions !== undefined) {
        collectedTransitions[fieldName] = fieldSpec.transitions;
      }
    }
    const transitions = Object.keys(collectedTransitions).length > 0 ? collectedTransitions : undefined;
    const computed = parseComputed(map.computed, `${path}.computed`);
    const derive = parseDerive(map.derive, `${path}.derive`);
    const keySpec = parseKey(map.key, `${path}.key`);

    const spec = compact<ModelSpec>({
      name: collectionId(map.name ?? key, `${path}.name`),
      fields,
      archiveCollectionName: archive === undefined ? undefined : collectionId(archive, `${path}.archive`),
      injectId: optional(map, 'injectId', 'boolean', path),
      immutableFields: mergePaths(immutableBase, [...flaggedImmutable, ...flaggedCreateOnly]),
      ignoreAttributesAtUpdate: mergePaths(declaredIgnore, flaggedIgnore),
      parentalIdField,
      validateOnGet: optional(map, 'validateOnGet', 'boolean', path),
      validateOnWrite: optional(map, 'validateOnWrite', 'boolean', path),
      validateOnUpdate: parseValidateOnUpdate(map.validateOnUpdate, `${path}.validateOnUpdate`),
      unknownUpdatePath: parseUnknownUpdatePath(map.unknownUpdatePath, map.validateOnUpdate, `${path}.unknownUpdatePath`),
      scopes: parseScopes(map.scopes, `${path}.scopes`),
      timestamps,
      schemaVersion,
      versionField,
      migrations: parseMigrations(map.migrations, `${path}.migrations`, schemaVersion),
      softDelete,
      optimisticLock,
      transitions,
      computed,
      derive,
      key: keySpec,
      subcollections: map.subcollections === undefined
        ? undefined
        : parseModels(map.subcollections, `${path}.subcollections`, resolve, true, ancestors, depth + 1, budget, sizeCache, knownRoles),
      indexes: parseIndexes(map.indexes, `${path}.indexes`),
      rules,
      access,
      hooks: parseHooks(map.hooks, `${path}.hooks`),
      transforms: parseTransforms(map.transforms, `${path}.transforms`),
      seeds: map.seeds === undefined ? undefined : parseSeedEntries(map.seeds, `${path}.seeds`),
    });
    if (declaredImmutable !== undefined) {
      explicitImmutableMap.set(spec, declaredImmutable);
    } else if (flaggedImmutable.length > 0 || flaggedCreateOnly.length > 0) {
      explicitImmutableMap.set(spec, timestampsEnabled ? [createdAtField] : []);
    }
    if (declaredIgnore !== undefined) {
      explicitIgnoreMap.set(spec, declaredIgnore);
    } else if (flaggedIgnore.length > 0) {
      explicitIgnoreMap.set(spec, []);
    }
    return spec;
  } finally {
    ancestors.delete(map);
  }
}

function parseModels(
  value: unknown,
  path: string,
  resolve: Resolve,
  isSubcollection = false,
  ancestors: Set<object> = new Set(),
  depth = 0,
  budget: SchemaBudget = { remaining: MAX_EXPANDED_SCHEMA_NODES },
  sizeCache: WeakMap<FieldSpec, number> = new WeakMap(),
  knownRoles: ReadonlySet<string> = new Set(),
): Record<string, ModelSpec> {
  if (depth > MAX_SCHEMA_DEPTH) fail(`schema exceeds maximum nesting depth of ${MAX_SCHEMA_DEPTH}`, path);
  const map = asMap(value, path || '<root>');
  if (ancestors.has(map)) fail('circular YAML alias in models mapping', path || '<root>');
  ancestors.add(map);
  try {
    for (const key of Object.keys(map)) {
      if (!isSafeFieldName(key)) fail(`unsafe model key "${key}"`, path ? `${path}.${key}` : key);
    }
    return Object.fromEntries(
      Object.entries(map).map(([key, model]) => [
        key,
        parseModel(key, model, path ? `${path}.${key}` : key, resolve, isSubcollection, ancestors, depth + 1, budget, sizeCache, knownRoles),
      ]),
    );
  } finally {
    ancestors.delete(map);
  }
}

/**
 * Detects whether a root `{ models: { ... } }` document actually defines a single
 * bare collection literally named `models` rather than a wrapper envelope.
 */
function isBareModelsCollection(value: unknown): boolean {
  if (!isMap(value)) return false;
  const keys = Object.keys(value);
  if (keys.length === 0) return false;
  if (keys.some(k => MODEL_KEYS.includes(k) && value[k] !== null && value[k] !== undefined && !isMap(value[k]))) {
    return true;
  }
  if (!keys.every(k => MODEL_KEYS.includes(k))) return false;
  if (Object.hasOwn(value, 'fields') && isMap(value.fields)) {
    const fieldEntries = Object.entries(value.fields);
    const isFieldSpecMap = (k: string, v: YamlMap): boolean => {
      if (typeof v.type !== 'string') return false;
      if (k !== 'fields') return true;
      return (Object.hasOwn(TYPE_KEYS, v.type) && !isOneOf(PRIMITIVES, v.type)) ||
        Object.keys(v).some(fk =>
          fk !== 'type' && (
            (!isMap(v[fk]) && typeof v[fk] !== 'string') ||
            (v.type === 'string' && typeof v[fk] === 'string' && (
              (fk === 'format' && isOneOf(FORMATS, v[fk])) ||
              (fk === 'pattern' && !isOneOf(PRIMITIVES, v[fk]))
            )) ||
            (fk === 'default' && typeof v[fk] === 'string' && !isOneOf(PRIMITIVES, v[fk]))
          ),
        );
    };
    if (fieldEntries.length > 0 && fieldEntries.some(([k, v]) =>
      !isMap(v) ||
      !MAP_MODEL_KEYS.includes(k) ||
      isFieldSpecMap(k, v),
    )) {
      return true;
    }
    if (fieldEntries.length === 0 && keys.length === 1) {
      return true;
    }
  }
  if (Object.hasOwn(value, 'timestamps') && isMap(value.timestamps)) {
    const tsEntries = Object.entries(value.timestamps);
    if (tsEntries.length > 0 && tsEntries.every(([k, v]) => TIMESTAMP_KEYS.includes(k) && !isMap(v))) {
      return true;
    }
  }
  if (Object.hasOwn(value, 'softDelete') && isMap(value.softDelete)) {
    const sdEntries = Object.entries(value.softDelete);
    if (sdEntries.length > 0 && sdEntries.every(([k, v]) => SOFT_DELETE_KEYS.includes(k) && !isMap(v))) {
      return true;
    }
  }
  if (Object.hasOwn(value, 'subcollections') && isMap(value.subcollections)) {
    const subEntries = Object.entries(value.subcollections);
    if (subEntries.length > 0 && subEntries.every(([k, v]) =>
      !MODEL_KEYS.includes(k) && isMap(v) && Object.keys(v).every(mk => MODEL_KEYS.includes(mk)),
    )) {
      return true;
    }
  }
  if (Object.hasOwn(value, 'rules') && isMap(value.rules)) {
    const ruleEntries = Object.entries(value.rules);
    if (ruleEntries.length > 0 && ruleEntries.every(([k, v]) => isOneOf(RULE_OPERATIONS, k) && typeof v === 'string')) {
      return true;
    }
  }
  if (Object.hasOwn(value, 'scopes') && isMap(value.scopes)) {
    const scopeEntries = Object.entries(value.scopes);
    if (
      scopeEntries.length > 0 &&
      scopeEntries.every(([k, v]) =>
        !MODEL_KEYS.includes(k) && isMap(v) && Object.keys(v).every(sk => SCOPE_KEYS.includes(sk)),
      ) &&
      scopeEntries.some(([, v]) => Object.keys(v as YamlMap).length > 0)
    ) {
      return true;
    }
  }
  return false;
}

const WRAPPER_KEYS = ['schema', 'packageName', 'types', 'roles', 'models', 'seeds', 'autoIndexes'];

/** Accepts either a bare model map or `{ schema?, packageName?, types?, models, seeds? }`. */
export function parseModelsYaml(yamlText: string): ModelsConfig {
  let document: unknown;
  try {
    document = parse(yamlText, { maxAliasCount: 50, uniqueKeys: true });
  } catch (error) {
    throw new YamlModelError(`invalid YAML: ${(error as Error).message}`);
  }
  return parseModelsObject(document);
}

/**
 * Parses an already-loaded YAML document. `forceWrapped` treats the root as a
 * `{ schema?, packageName?, types?, models, seeds? }` envelope (used by the multi-file loader).
 */
function resolveRefTarget(target: string, models: Readonly<Record<string, ModelSpec>>): boolean {
  let level: Readonly<Record<string, ModelSpec>> | undefined = models;
  for (const segment of target.split('.')) {
    if (level === undefined) return false;
    const found: ModelSpec | undefined = Object.hasOwn(level, segment)
      ? level[segment]
      : Object.values(level).find(model => model.name === segment);
    if (found === undefined) return false;
    level = found.subcollections;
  }
  return true;
}

function checkRefs(spec: FieldSpec, path: string, models: Readonly<Record<string, ModelSpec>>): void {
  switch (spec.kind) {
    case 'ref':
      if (!resolveRefTarget(spec.target, models)) fail(`unknown ref target "${spec.target}"`, path);
      break;
    case 'array':
      checkRefs(spec.item, `${path}[]`, models);
      break;
    case 'record':
      checkRefs(spec.value, `${path}.*`, models);
      break;
    case 'object':
      for (const [k, child] of Object.entries(spec.fields)) checkRefs(child, `${path}.${k}`, models);
      break;
    case 'union':
      for (const [v, variant] of Object.entries(spec.variants)) {
        for (const [k, child] of Object.entries(variant)) checkRefs(child, `${path}.${v}.${k}`, models);
      }
      break;
    default:
  }
}

function validateRefTargets(models: Readonly<Record<string, ModelSpec>>, prefix: string): void {
  const walk = (level: Readonly<Record<string, ModelSpec>>, base: string): void => {
    for (const [key, model] of Object.entries(level)) {
      for (const [f, spec] of Object.entries(model.fields)) checkRefs(spec, `${base}${key}.fields.${f}`, models);
      if (model.subcollections) walk(model.subcollections, `${base}${key}.subcollections.`);
    }
  };
  walk(models, prefix);
}

export function parseModelsObject(document: unknown, forceWrapped = false): ModelsConfig {
  const root = asMap(document, '<root>');
  if (!forceWrapped && Object.hasOwn(root, 'include')) {
    const include = root.include;
    if (typeof include === 'string' || (Array.isArray(include) && include.every(item => typeof item === 'string'))) {
      fail('"include" needs file context; use loadModelsFromFile for YAML files with `include`', 'include');
    }
  }
  const hasWrapperMeta = ['schema', 'packageName', 'types', 'roles', 'seeds', 'autoIndexes'].some(key => Object.hasOwn(root, key));
  const wrapped = forceWrapped || (Object.hasOwn(root, 'models') &&
    Object.keys(root).every(key => WRAPPER_KEYS.includes(key)) &&
    (hasWrapperMeta || !isBareModelsCollection(root.models)));
  const { schema, packageName, types, roles: rawRoles, autoIndexes } = wrapped ? root : ({} as YamlMap);
  if (schema !== undefined && schema !== 'zod' && schema !== 'valibot') fail('expected "zod" or "valibot"', 'schema');
  if (packageName !== undefined && typeof packageName !== 'string') fail('expected a string', 'packageName');
  if (autoIndexes !== undefined && typeof autoIndexes !== 'boolean') fail('expected a boolean', 'autoIndexes');
  const roles = wrapped ? parseRoles(rawRoles, 'roles') : undefined;
  const knownRoles = new Set(Object.keys(roles ?? {}));

  const sizeCache = new WeakMap<FieldSpec, number>();
  const resolve = parseTypes(types, sizeCache);
  const modelBudget: SchemaBudget = { remaining: MAX_EXPANDED_SCHEMA_NODES };
  const models = wrapped
    ? parseModels(root.models, 'models', resolve, false, new Set([root]), 0, modelBudget, sizeCache, knownRoles)
    : parseModels(root, '', resolve, false, new Set(), 0, modelBudget, sizeCache, knownRoles);
  if (Object.keys(models).length === 0) fail('define at least one model', wrapped ? 'models' : '<root>');
  validateRefTargets(models, wrapped ? 'models.' : '');
  let seeds: Record<string, readonly SeedEntry[]> | undefined;
  if (wrapped && root.seeds !== undefined) {
    const seedMap = asMap(root.seeds, 'seeds');
    seeds = {};
    for (const [key, entries] of Object.entries(seedMap)) {
      if (!Object.hasOwn(models, key)) fail(`unknown model "${key}"`, `seeds.${key}`);
      seeds[key] = parseSeedEntries(entries, `seeds.${key}`);
    }
  }
  return compact<ModelsConfig>({ schema, packageName, roles, models, seeds, autoIndexes: autoIndexes as boolean | undefined });
}
