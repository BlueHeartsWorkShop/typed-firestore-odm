import type { CoerceTarget, MigrationOp, MigrationStep } from '../converters/migrations';
import { isValidPathSegment } from '../types/paths';
import { isSafeFieldName, isSafeTopLevelFieldName } from '../types/plain-object';
import { asMap, assertKeys, checkLiteralValue, compact, fail, isMap, isOneOf, optional } from './shorthand';
import { paramName } from './model-fields';
import type {
  AccessPolicy,
  FirestoreIndexField,
  IndexSpec,
  ModelAccessSpec,
  ModelRulesSpec,
  ModelHookName,
  ModelHooksSpec,
  ModelSpec,
  ModelTransformStage,
  ModelTransformsSpec,
  SeedEntry,
  TimestampsSpec,
  ValidateOnUpdateSpec,
  YamlNearestSpec,
  YamlScopeSpec,
} from './types';

export { PARAM_PATTERN, paramName } from './model-fields';

export const QUERY_SCOPES = ['COLLECTION', 'COLLECTION_GROUP'] as const;
export const INDEX_MODES = ['asc', 'desc', 'array'] as const;
export const RULE_OPERATIONS = ['read', 'write', 'create', 'update', 'delete'] as const;
export const SCOPE_KEYS = ['where', 'orderBy', 'select', 'limit', 'limitToLast', 'params', 'nearest'];
export const NEAREST_KEYS = ['field', 'queryVector', 'limit', 'distanceMeasure', 'distanceResultField', 'distanceThreshold'];
export const DISTANCE_MEASURES = ['EUCLIDEAN', 'COSINE', 'DOT_PRODUCT'] as const;
export const WHERE_OPERATORS = ['eq', 'ne', 'lt', 'lte', 'gt', 'gte', 'in', 'notIn', 'arrayContains', 'arrayContainsAny'];
export const UNKNOWN_UPDATE_PATHS = ['allow', 'strip', 'error'] as const;
export const COERCE_TARGETS = ['number', 'int', 'string', 'boolean', 'date'] as const satisfies readonly CoerceTarget[];

export function collectionId(value: unknown, path: string): string {
  if (typeof value !== 'string' || !isValidPathSegment(value)) {
    fail('expected a valid single Firestore collection name (non-empty, no "/" or "\\0", not "." or "..", and not matching /^__.*__$/)', path);
  }
  return value;
}

export function stringList(value: unknown, path: string): string[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.some(item => typeof item !== 'string')) fail('expected a list of strings', path);
  return value;
}

export function positiveInt(value: unknown, path: string): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value <= 0) fail('expected a positive integer', path);
  return value;
}

export function nonEmptyField(value: unknown, path: string): string {
  if (typeof value !== 'string' || value.trim() === '') fail('expected a non-empty field path', path);
  return value;
}

export function metadataField(value: unknown, path: string, topLevel = false): string | undefined {
  if (value === undefined) return undefined;
  if (topLevel) {
    if (!isSafeTopLevelFieldName(value)) fail('expected a non-empty field name without dots or reserved names', path);
  } else if (!isSafeFieldName(value)) {
    fail('expected a non-empty field name without reserved names', path);
  }
  return value;
}

export function parseIndexField(spec: string, path: string): FirestoreIndexField {
  const [fieldPath = '', mode = 'asc', ...rest] = spec.trim().split(/\s+/);
  if (fieldPath === '' || rest.length > 0 || !isOneOf(INDEX_MODES, mode)) {
    fail(`invalid index field "${spec}"; expected "<fieldPath> [asc|desc|array]"`, path);
  }
  if (fieldPath.includes('/') || fieldPath.includes('\0') || fieldPath.split('.').some(segment => !isSafeFieldName(segment))) {
    fail(`invalid index field path "${fieldPath}"`, path);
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

export function parseIndexes(value: unknown, path: string): IndexSpec[] | undefined {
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

export function parseTimestamps(value: unknown, path: string): TimestampsSpec | undefined {
  if (value === undefined || typeof value === 'boolean') return value;
  const map = asMap(value, path);
  const fields = ['createdAtField', 'updatedAtField', 'archivedAtField'];
  assertKeys(map, ['enabled', ...fields], path);
  optional(map, 'enabled', 'boolean', path);
  metadataField(map.createdAtField, `${path}.createdAtField`, true);
  metadataField(map.updatedAtField, `${path}.updatedAtField`, true);
  metadataField(map.archivedAtField, `${path}.archivedAtField`, true);
  return map as TimestampsSpec;
}

export function parseValidateOnUpdate(value: unknown, path: string): ValidateOnUpdateSpec | undefined {
  if (value === undefined || typeof value === 'boolean' || value === 'strict') return value;
  return fail("expected a boolean or 'strict'", path);
}

function collectParams(value: unknown, into: string[]): void {
  const name = paramName(value);
  if (name !== undefined) {
    if (!into.includes(name)) into.push(name);
  } else if (Array.isArray(value)) {
    for (const item of value) collectParams(item, into);
  }
}

function parseScopeWhere(value: unknown, path: string, used: string[]): NonNullable<YamlScopeSpec['where']> {
  const where = asMap(value, path);
  for (const [field, condition] of Object.entries(where)) {
    const at = `${path}.${field}`;
    nonEmptyField(field, at);
    if (!isMap(condition)) {
      checkLiteralValue(condition, at, 'scope');
      collectParams(condition, used);
      continue;
    }
    const operators = Object.entries(asMap(condition, at));
    if (operators.length === 0) fail('expected at least one operator', at);
    for (const [op, operand] of operators) {
      const operandPath = `${at}.${op}`;
      if (!WHERE_OPERATORS.includes(op)) fail(`unknown operator "${op}"; expected one of ${WHERE_OPERATORS.join(', ')}`, operandPath);
      if (['in', 'notIn', 'arrayContainsAny'].includes(op) && (!Array.isArray(operand) || operand.length === 0)) {
        fail('expected a non-empty list of values', operandPath);
      }
      checkLiteralValue(operand, operandPath, 'scope');
      collectParams(operand, used);
    }
  }
  return where;
}

function parseScopeNearest(value: unknown, path: string, used: string[]): YamlNearestSpec {
  const map = asMap(value, path);
  assertKeys(map, NEAREST_KEYS, path);
  const field = nonEmptyField(map.field, `${path}.field`);
  let queryVector: readonly number[] | string;
  if (typeof map.queryVector === 'string') {
    if (paramName(map.queryVector) === undefined) fail('expected a vector array or "$param" placeholder', `${path}.queryVector`);
    collectParams(map.queryVector, used);
    queryVector = map.queryVector;
  } else if (
    Array.isArray(map.queryVector) &&
    map.queryVector.length > 0 &&
    map.queryVector.every(item => typeof item === 'number' && Number.isFinite(item))
  ) {
    queryVector = map.queryVector;
  } else {
    fail('expected a non-empty array of finite numbers or "$param" placeholder', `${path}.queryVector`);
  }
  let limit: number | string;
  if (typeof map.limit === 'string') {
    if (paramName(map.limit) === undefined) fail('expected a positive integer or "$param" placeholder', `${path}.limit`);
    collectParams(map.limit, used);
    limit = map.limit;
  } else {
    limit = positiveInt(map.limit, `${path}.limit`);
  }
  if (typeof map.distanceMeasure !== 'string') {
    fail('expected "EUCLIDEAN", "COSINE", or "DOT_PRODUCT"', `${path}.distanceMeasure`);
  }
  const distanceMeasure = map.distanceMeasure.toUpperCase();
  if (!isOneOf(DISTANCE_MEASURES, distanceMeasure)) {
    fail('expected "EUCLIDEAN", "COSINE", or "DOT_PRODUCT"', `${path}.distanceMeasure`);
  }
  const distanceResultField = map.distanceResultField === undefined
    ? undefined
    : nonEmptyField(map.distanceResultField, `${path}.distanceResultField`);
  let distanceThreshold: number | string | undefined;
  if (map.distanceThreshold !== undefined) {
    if (typeof map.distanceThreshold === 'string') {
      if (paramName(map.distanceThreshold) === undefined) {
        fail('expected a finite number or "$param" placeholder', `${path}.distanceThreshold`);
      }
      collectParams(map.distanceThreshold, used);
      distanceThreshold = map.distanceThreshold;
    } else if (typeof map.distanceThreshold === 'number' && Number.isFinite(map.distanceThreshold)) {
      distanceThreshold = map.distanceThreshold;
    } else {
      fail('expected a finite number or "$param" placeholder', `${path}.distanceThreshold`);
    }
  }
  return compact<YamlNearestSpec>({
    field,
    queryVector,
    limit,
    distanceMeasure,
    distanceResultField,
    distanceThreshold,
  });
}

function orderDirection(value: unknown, path: string): 'asc' | 'desc' {
  if (value === 'asc' || value === 'desc') return value;
  return fail('expected "asc" or "desc"', path);
}

function parseScopeOrderBy(value: unknown, path: string): NonNullable<YamlScopeSpec['orderBy']> {
  if (!Array.isArray(value)) {
    return Object.fromEntries(Object.entries(asMap(value, path)).map(([field, direction]) => {
      const at = `${path}.${field}`;
      return [nonEmptyField(field, at), orderDirection(direction, at)];
    }));
  }
  if (value.length === 0) fail('expected a non-empty list of orderBy entries', path);
  return value.map((entry, i) => {
    const at = `${path}.${i}`;
    const map = asMap(entry, at);
    assertKeys(map, ['field', 'direction'], at);
    const field = nonEmptyField(map.field, `${at}.field`);
    return map.direction === undefined ? { field } : { field, direction: orderDirection(map.direction, `${at}.direction`) };
  });
}

function migrationPath(value: unknown, path: string): string {
  const field = nonEmptyField(value, path);
  if (field.split('.').some(segment => !isSafeFieldName(segment))) {
    fail('field path contains an empty or reserved segment', path);
  }
  return field;
}

function parseMigrationOp(value: unknown, path: string): MigrationOp {
  const map = asMap(value, path);
  switch (map.op) {
    case 'rename':
    case 'copy':
      assertKeys(map, ['op', 'from', 'to'], path);
      return {
        op: map.op,
        from: migrationPath(map.from, `${path}.from`),
        to: migrationPath(map.to, `${path}.to`),
      };
    case 'default':
      assertKeys(map, ['op', 'field', 'value'], path);
      checkLiteralValue(map.value, `${path}.value`, 'migration default');
      return { op: map.op, field: migrationPath(map.field, `${path}.field`), value: map.value };
    case 'coerce':
      assertKeys(map, ['op', 'field', 'to'], path);
      if (!isOneOf(COERCE_TARGETS, map.to)) fail('expected a number, int, string, boolean or date target', `${path}.to`);
      return { op: map.op, field: migrationPath(map.field, `${path}.field`), to: map.to };
    case 'drop':
      assertKeys(map, ['op', 'field'], path);
      return { op: map.op, field: migrationPath(map.field, `${path}.field`) };
    default: return fail('expected a rename, copy, default, coerce or drop operation', `${path}.op`);
  }
}

export function parseMigrations(value: unknown, path: string, schemaVersion: number | undefined): MigrationStep[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) fail('expected a list of migration steps', path);
  let previousVersion = 0;
  return value.map((entry, index) => {
    const at = `${path}.${index}`;
    const map = asMap(entry, at);
    assertKeys(map, ['toVersion', 'ops'], at);
    const toVersion = positiveInt(map.toVersion, `${at}.toVersion`);
    if (toVersion <= previousVersion) fail('migration versions must be strictly ascending', `${at}.toVersion`);
    if (schemaVersion !== undefined && toVersion > schemaVersion) {
      fail('migration version must not exceed schemaVersion', `${at}.toVersion`);
    }
    previousVersion = toVersion;
    if (!Array.isArray(map.ops)) fail('expected a list of migration operations', `${at}.ops`);
    return { toVersion, ops: map.ops.map((op, i) => parseMigrationOp(op, `${at}.ops.${i}`)) };
  });
}

export function parseSoftDelete(value: unknown, path: string): ModelSpec['softDelete'] {
  if (value === undefined || typeof value === 'boolean') return value;
  const map = asMap(value, path);
  assertKeys(map, ['enabled', 'field'], path);
  return compact({
    enabled: optional<boolean>(map, 'enabled', 'boolean', path),
    field: metadataField(map.field, `${path}.field`, true),
  });
}

export function parseScopes(value: unknown, path: string): Record<string, YamlScopeSpec> | undefined {
  if (value === undefined) return undefined;
  return Object.fromEntries(Object.entries(asMap(value, path)).map(([name, scope]) => {
    const at = `${path}.${name}`;
    if (!isSafeFieldName(name)) fail(`unsafe scope name "${name}"`, at);
    const map = asMap(scope, at);
    assertKeys(map, SCOPE_KEYS, at);
    const select = stringList(map.select, `${at}.select`);
    if (select?.length === 0) fail('expected a non-empty list of fields', `${at}.select`);
    select?.forEach((field, i) => nonEmptyField(field, `${at}.select.${i}`));
    const used: string[] = [];
    const where = map.where === undefined ? undefined : parseScopeWhere(map.where, `${at}.where`, used);
    const limitOf = (key: 'limit' | 'limitToLast'): number | string | undefined => {
      const raw = map[key];
      if (raw === undefined) return undefined;
      const param = paramName(raw);
      if (param === undefined) return positiveInt(raw, `${at}.${key}`);
      collectParams(raw, used);
      return raw as string;
    };
    const limit = limitOf('limit');
    const limitToLast = limitOf('limitToLast');
    const nearest = map.nearest === undefined ? undefined : parseScopeNearest(map.nearest, `${at}.nearest`, used);
    let declared: string[] | undefined;
    if (map.params !== undefined) {
      if (!Array.isArray(map.params)) fail('expected a list of parameter names', `${at}.params`);
      declared = map.params.map((param, i) => {
        if (typeof param !== 'string' || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(param) || !isSafeFieldName(param)) {
          fail('expected a valid identifier', `${at}.params.${i}`);
        }
        return param;
      });
      if (new Set(declared).size !== declared.length) fail('parameter names must be unique', `${at}.params`);
      for (const param of used) {
        if (!declared.includes(param)) fail(`parameter "$${param}" is not declared in params`, `${at}.params`);
      }
    }
    const params = declared ?? (used.length > 0 ? used : undefined);
    return [name, compact<YamlScopeSpec>({
      where,
      orderBy: map.orderBy === undefined ? undefined : parseScopeOrderBy(map.orderBy, `${at}.orderBy`),
      select,
      limit,
      limitToLast,
      nearest,
      params,
    })];
  }));
}

const HANDLER_NAME = /^[A-Za-z_][A-Za-z0-9_.-]*$/;
const PROTOTYPE_KEYS = ['__proto__', 'constructor', 'prototype'];
export const HOOK_NAMES = [
  'beforeCreate', 'afterCreate', 'beforeSet', 'afterSet', 'beforeUpdate', 'afterUpdate',
  'beforeDelete', 'afterDelete', 'beforeArchive', 'afterArchive',
] as const satisfies readonly ModelHookName[];
export const TRANSFORM_STAGES = ['read', 'write', 'create', 'set', 'update'] as const satisfies readonly ModelTransformStage[];

function handlerNames(value: unknown, path: string): string[] {
  const list = Array.isArray(value) ? value : [value];
  if (list.length === 0) fail('expected a non-empty handler name or list of handler names', path);
  return list.map((name, i) => {
    const at = Array.isArray(value) ? `${path}.${i}` : path;
    if (
      typeof name !== 'string' ||
      !HANDLER_NAME.test(name) ||
      name.split('.').some(segment => PROTOTYPE_KEYS.includes(segment))
    ) {
      fail('expected a handler name matching /^[A-Za-z_][A-Za-z0-9_.-]*$/ (not a prototype key)', at);
    }
    return name;
  });
}

function parseHandlerMap<K extends string>(value: unknown, allowed: readonly K[], path: string): Partial<Record<K, readonly string[]>> | undefined {
  if (value === undefined) return undefined;
  const map = asMap(value, path);
  assertKeys(map, allowed, path);
  return Object.fromEntries(Object.entries(map).map(([key, handlers]) => [key, handlerNames(handlers, `${path}.${key}`)])) as unknown as Partial<Record<K, readonly string[]>>;
}

export function parseHooks(value: unknown, path: string): ModelHooksSpec | undefined {
  return parseHandlerMap(value, HOOK_NAMES, path);
}

export function parseTransforms(value: unknown, path: string): ModelTransformsSpec | undefined {
  return parseHandlerMap(value, TRANSFORM_STAGES, path);
}

const SEED_KEYS = ['id', 'data', 'subcollections'];
const MAX_SEED_DEPTH = 16;

function checkSeedData(value: unknown, path: string, depth = 0): void {
  if (depth > 64) fail('seed data exceeds maximum nesting depth of 64', path);
  if (Array.isArray(value)) {
    value.forEach((item, i) => checkSeedData(item, `${path}.${i}`, depth + 1));
  } else if (isMap(value)) {
    for (const [key, child] of Object.entries(value)) {
      if (PROTOTYPE_KEYS.includes(key)) fail(`"${key}" is not an allowed key`, `${path}.${key}`);
      checkSeedData(child, `${path}.${key}`, depth + 1);
    }
  } else if (typeof value === 'number' && !Number.isFinite(value)) {
    fail('expected a finite number', path);
  } else if (typeof value === 'object' && value !== null && !(value instanceof Date)) {
    fail('expected a YAML literal', path);
  }
}

export function parseSeedEntries(value: unknown, path: string, depth = 0): SeedEntry[] {
  if (depth > MAX_SEED_DEPTH) fail(`seeds exceed maximum subcollection depth of ${MAX_SEED_DEPTH}`, path);
  if (!Array.isArray(value)) fail('expected a list of seed entries', path);
  return value.map((entry, i) => {
    const at = `${path}.${i}`;
    const map = asMap(entry, at);
    assertKeys(map, SEED_KEYS, at);
    if (!isMap(map.data)) fail('expected a mapping', `${at}.data`);
    checkSeedData(map.data, `${at}.data`);
    if (map.id !== undefined && (typeof map.id !== 'string' || map.id === '' || map.id.includes('/'))) {
      fail('expected a non-empty string without "/"', `${at}.id`);
    }
    let subcollections: Record<string, SeedEntry[]> | undefined;
    if (map.subcollections !== undefined) {
      const subs = asMap(map.subcollections, `${at}.subcollections`);
      subcollections = Object.fromEntries(Object.entries(subs).map(([name, list]) => {
        const sat = `${at}.subcollections.${name}`;
        if (!isSafeFieldName(name)) fail(`unsafe subcollection name "${name}"`, sat);
        collectionId(name, sat);
        return [name, parseSeedEntries(list, sat, depth + 1)];
      }));
    }
    return compact<SeedEntry>({
      id: map.id as string | undefined,
      data: map.data,
      subcollections,
    });
  });
}

export function parseUnknownUpdatePath(
  value: unknown,
  validateOnUpdate: unknown,
  path: string,
): ModelSpec['unknownUpdatePath'] {
  if (value === undefined) return undefined;
  if (!isOneOf(UNKNOWN_UPDATE_PATHS, value)) return fail('expected "allow", "strip" or "error"', path);
  if (validateOnUpdate === 'strict' && value !== 'error') {
    fail('conflicts with validateOnUpdate: strict, which implies "error"; remove it or use "error"', path);
  }
  return value;
}

/**
 * Validates a Firestore Rules CEL expression to prevent Rules injection.
 * Rejects `;`, `{`, `}`, block comments, raw/byte/triple-quoted strings,
 * raw newlines inside quoted strings, `\ballow\b`, `\bmatch\b`, and unbalanced `()` / `[]`
 * outside string literals and single-line `//` comments.
 */
export function validateRuleExpr(expr: string, path: string): void {
  if (expr.trim() === '') fail('rule expression must not be empty', path);
  if (expr.includes('\u2028') || expr.includes('\u2029')) {
    fail('rule expression must not contain raw U+2028 or U+2029 line separator characters', path);
  }
  const stack: string[] = [];
  let quote = '';
  let escaped = false;
  let outside = '';

  const isLineBreak = (c: string): boolean => c === '\n' || c === '\r';
  const isIdentChar = (c: string | undefined): boolean => c !== undefined && /[A-Za-z0-9_$]/.test(c);

  for (let i = 0; i < expr.length; i++) {
    const char = expr[i]!;
    if (quote) {
      if (isLineBreak(char)) {
        fail('unterminated string literal in rule expression (newline inside string)', path);
      }
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === quote) quote = '';
      continue;
    }
    const next = expr[i + 1];
    if (char === '/' && next === '/') {
      outside += ' ';
      i += 2;
      while (i < expr.length && !isLineBreak(expr[i]!)) i++;
      if (i < expr.length && expr[i] === '\r' && expr[i + 1] === '\n') i++;
      continue;
    }
    if (char === '"' || char === "'") {
      if (next === char && expr[i + 2] === char) {
        fail('triple-quoted string literals are not allowed in rule expressions', path);
      }
      quote = char;
      outside += ' ';
      continue;
    }
    if (!isIdentChar(expr[i - 1])) {
      const lower = char.toLowerCase();
      const nextLower = next?.toLowerCase();
      const third = expr[i + 2];
      const isSinglePrefix = (lower === 'r' || lower === 'b') && (next === '"' || next === "'");
      const isDoublePrefix =
        ((lower === 'r' && nextLower === 'b') || (lower === 'b' && nextLower === 'r')) &&
        (third === '"' || third === "'");
      if (isSinglePrefix || isDoublePrefix) {
        fail('raw or byte string literals are not allowed in rule expressions', path);
      }
    }
    if (char === '/' && next === '*') {
      fail('rule expression must not contain "/*"', path);
    }
    if (char === '*' && next === '/') {
      fail('rule expression must not contain "*/"', path);
    }
    if (char === ';' || char === '{' || char === '}') {
      fail(`rule expression must not contain "${char}"`, path);
    }
    if (char === '(' || char === '[') {
      stack.push(char);
    } else if (char === ')' || char === ']') {
      const expected = char === ')' ? '(' : '[';
      if (stack.pop() !== expected) {
        fail(`unbalanced "${char}" in rule expression`, path);
      }
    }
    outside += char;
  }

  if (quote) fail('unterminated string literal in rule expression', path);
  if (stack.length > 0) fail(`unbalanced "${stack[stack.length - 1]}" in rule expression`, path);
  if (outside.trim() === '') fail('rule expression must not be empty', path);

  const keyword = /\b(allow|match)\b/.exec(outside);
  if (keyword) {
    fail(`rule expression must not contain keyword "${keyword[1]}"`, path);
  }
}

export function parseRules(value: unknown, path: string): ModelRulesSpec | undefined {
  if (value === undefined) return undefined;
  const map = asMap(value, path);
  assertKeys(map, RULE_OPERATIONS, path);
  return Object.fromEntries(Object.entries(map).map(([operation, expression]) => {
    const at = `${path}.${operation}`;
    if (typeof expression !== 'string' || expression.trim() === '') {
      fail('expected a non-empty Rules expression string', at);
    }
    const trimmed = expression.trim();
    validateRuleExpr(trimmed, at);
    return [operation, trimmed];
  }));
}

export function parseRoles(value: unknown, path: string): Readonly<Record<string, string>> | undefined {
  if (value === undefined) return undefined;
  const map = asMap(value, path);
  const roles: Record<string, string> = {};
  for (const [name, expr] of Object.entries(map)) {
    const at = `${path}.${name}`;
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name) || !isSafeFieldName(name)) {
      fail(`invalid role name "${name}"`, at);
    }
    if (typeof expr !== 'string' || expr.trim() === '') {
      fail('expected a non-empty Rules expression string', at);
    }
    const trimmed = expr.trim();
    validateRuleExpr(trimmed, at);
    roles[name] = trimmed;
  }
  return roles;
}

function validateAccessToken(token: string, path: string, knownRoles: ReadonlySet<string>): string {
  const trimmed = token.trim();
  if (trimmed === 'public' || trimmed === 'none' || trimmed === 'authenticated' || trimmed === 'owner') {
    return trimmed;
  }
  const ownerMatch = /^owner\(([^()]+)\)$/.exec(trimmed);
  if (ownerMatch !== null) {
    const field = ownerMatch[1]!.trim();
    if (!field || field.split('.').some(seg => !isSafeFieldName(seg))) {
      fail(`invalid owner field "${field}"`, path);
    }
    return `owner(${field})`;
  }
  const roleMatch = /^role\(([^()]+)\)$/.exec(trimmed);
  if (roleMatch !== null) {
    const names = roleMatch[1]!.split(',').map(s => s.trim()).filter(Boolean);
    if (names.length === 0) fail('role(...) requires at least one role name', path);
    for (const name of names) {
      if (!knownRoles.has(name)) {
        fail(`unknown role "${name}" (declare it under top-level "roles:")`, path);
      }
    }
    return `role(${names.join(', ')})`;
  }
  fail(
    `invalid access policy "${trimmed}" (expected "public", "none", "authenticated", "owner", "owner(field)", or "role(name)")`,
    path,
  );
}

export function parseAccess(
  value: unknown,
  path: string,
  knownRoles: ReadonlySet<string>,
): ModelAccessSpec | undefined {
  if (value === undefined) return undefined;
  const map = asMap(value, path);
  assertKeys(map, RULE_OPERATIONS, path);
  const result: Record<string, AccessPolicy> = {};
  for (const [operation, raw] of Object.entries(map)) {
    const at = `${path}.${operation}`;
    if (typeof raw === 'string') {
      result[operation] = validateAccessToken(raw, at, knownRoles);
    } else if (Array.isArray(raw) && raw.length > 0 && raw.every(item => typeof item === 'string')) {
      result[operation] = raw.map((item, i) => validateAccessToken(item, `${at}.${i}`, knownRoles));
    } else {
      fail('expected an access policy string or non-empty list of policy strings', at);
    }
  }
  return result as ModelAccessSpec;
}
