import { isStandardSchema, safeValidateSchema, SchemaValidationError } from '../schema/standard-schema';
import { isFieldValueSentinel, isTimestampLike } from '../types/firestore';
import { isPlainObject, setOwnProperty } from '../types/plain-object';
import type { StandardSchemaV1 } from '../types/schema';
import type { FieldTransform, WriteContext } from './pipeline';
import {
  getDefType, getEnumValues, getSchemaDef, isAtOrBelow, OMIT, resolveDefShape, sentinelIssues, validateWrite,
} from './sentinels';
import type { DocumentData, SentinelPath } from './sentinels';

/** How `update()` and merge `set()` treat touched paths that no `fieldSchemas` entry matches. */
export type UnknownUpdatePathMode = 'allow' | 'strip' | 'error';

/** How `update()` treats fields listed in `immutableFields`. Defaults to `'strip'`. */
export type ImmutableUpdateMode = 'strip' | 'error';

export type FieldSchemaEntry = readonly [string, readonly string[], StandardSchemaV1];

const identity = (value: unknown): unknown => value;

export function splitPath(path: string): string[] {
  return path.split('.');
}

export function segmentsMatch(pattern: readonly string[], path: readonly string[]): boolean {
  // An empty segment is never a field name, so `*` does not match it.
  return path.every((segment, index) => pattern[index] === segment || (pattern[index] === '*' && segment !== ''));
}

export function prefixIssues(issues: readonly StandardSchemaV1.Issue[], path: readonly string[]): StandardSchemaV1.Issue[] {
  if (path.length === 0) {
    return issues.map(issue => (issue.path === undefined ? { ...issue } : { ...issue, path: [...issue.path] }));
  }
  return issues.map(issue => ({ ...issue, path: [...path, ...(issue.path ?? [])] }));
}

export function isValueObject(value: unknown): value is DocumentData {
  return isPlainObject(value) && !isFieldValueSentinel(value) && !isTimestampLike(value);
}

export function deletedPaths(value: unknown, prefix: SentinelPath = []): SentinelPath[] {
  if (isFieldValueSentinel(value)) return value.__odmFieldValue === 'deleteField' ? [prefix] : [];
  if (!isPlainObject(value) || isTimestampLike(value)) return [];
  return Object.entries(value).flatMap(([key, entry]) => deletedPaths(entry, [...prefix, key]));
}

export function readPath(data: unknown, path: readonly string[]): { exists: boolean; value?: unknown } {
  let current = data;
  for (const key of path) {
    if (isFieldValueSentinel(current)) return { exists: false };
    if (!isPlainObject(current) || isTimestampLike(current) || !Object.hasOwn(current, key)) return { exists: false };
    current = current[key];
  }
  return { exists: true, value: current };
}

export function writePath(data: DocumentData, path: readonly string[], value: unknown): DocumentData {
  const [key, ...rest] = path;
  if (key === undefined) return data;
  const hasOwn = Object.hasOwn(data, key);
  const existing = hasOwn ? data[key] : undefined;
  let next: unknown;
  if (rest.length === 0) {
    next = value;
  } else {
    if (!hasOwn || !isPlainObject(existing) || isFieldValueSentinel(existing) || isTimestampLike(existing)) {
      throw new TypeError(
        `Cannot write nested path "${path.join('.')}": intermediate value at "${key}" is not a plain object`,
      );
    }
    next = writePath(existing, rest, value);
  }
  if (hasOwn && existing === next) return data;
  const copy = { ...data };
  setOwnProperty(copy, key, next);
  return copy;
}

interface PathConflictNode {
  leafKey: string | undefined;
  readonly children: Map<string, PathConflictNode>;
}

/**
 * Throws a `TypeError` if any pair of top-level keys in an `update()` payload have an
 * ancestor-descendant conflict (e.g. `{ a: { b: 1 }, 'a.b': 2 }` or `{ a: 1, 'a.b': deleteField() }`).
 */
export function assertNoPathConflicts(data: DocumentData): void {
  const root: PathConflictNode = { leafKey: undefined, children: new Map() };
  for (const key of Object.keys(data)) {
    const segments = splitPath(key);
    let node = root;
    for (let i = 0; i < segments.length; i++) {
      const segment = segments[i]!;
      let child = node.children.get(segment);
      if (child === undefined) {
        child = { leafKey: undefined, children: new Map() };
        node.children.set(segment, child);
      } else if (child.leafKey !== undefined) {
        throw new TypeError(`Conflicting update paths: "${child.leafKey}" and "${key}"`);
      }
      node = child;
    }
    if (node.children.size > 0) {
      throw new TypeError(`Conflicting update paths: "${key}" overlaps with a nested update path`);
    }
    node.leafKey = key;
  }
}

export function applyWriteTransforms(
  data: DocumentData,
  transforms: Readonly<Record<string, FieldTransform | undefined>> | undefined,
  context: WriteContext,
): DocumentData {
  if (!transforms) return data;
  let result: DocumentData | undefined;
  for (const [key, transform] of Object.entries(transforms)) {
    if (transform?.write === undefined) continue;
    const current = result ?? data;
    if (Object.hasOwn(current, key)) {
      const value = current[key];
      if (value === undefined || isFieldValueSentinel(value)) continue;
      result ??= { ...data };
      setOwnProperty(result, key, transform.write(value, context));
    } else if (key.includes('.')) {
      let path = splitPath(key);
      let found = readPath(current, path);
      if (!found.exists && context.mode === 'update') {
        // `update()` accepts hybrid keys such as `{ 'a.b': { c: 3 } }` for the transform path `a.b.c`.
        for (const dataKey of Object.keys(current)) {
          if (!dataKey.includes('.') || !key.startsWith(`${dataKey}.`)) continue;
          const hybrid = [dataKey, ...splitPath(key.slice(dataKey.length + 1))];
          const hybridFound = readPath(current, hybrid);
          if (hybridFound.exists) {
            path = hybrid;
            found = hybridFound;
            break;
          }
        }
      }
      if (!found.exists || found.value === undefined || isFieldValueSentinel(found.value)) continue;
      result = writePath(current, path, transform.write(found.value, context));
    }
  }
  return result ?? data;
}

export interface StripUpdateFieldsConfig {
  readonly isExcludedPath: (path: string) => boolean;
  readonly isImmutableAncestorPath?: (path: string) => boolean;
  readonly isExcludedAncestorPath?: (path: string) => boolean;
  readonly replaceWholeMaps?: boolean;
  readonly hasNestedExclusions: boolean;
  readonly nestedPrefixes: ReadonlySet<string>;
}

/** Lazily strips excluded fields, allocating a new object only when a key is removed or a child changes. */
export function stripUpdateFields(
  data: DocumentData,
  config: StripUpdateFieldsConfig,
  prefix = '',
): DocumentData {
  const {
    isExcludedPath,
    isImmutableAncestorPath,
    isExcludedAncestorPath,
    replaceWholeMaps = false,
    hasNestedExclusions,
    nestedPrefixes,
  } = config;
  const keys = Object.keys(data);
  let result: DocumentData | undefined;

  const copyBefore = (endIndex: number): DocumentData => {
    const copy: DocumentData = {};
    for (let j = 0; j < endIndex; j++) {
      const prevKey = keys[j]!;
      setOwnProperty(copy, prevKey, data[prevKey]);
    }
    return copy;
  };

  for (let i = 0; i < keys.length; i++) {
    const key = keys[i]!;
    const path = prefix ? `${prefix}${key}` : key;
    if (isExcludedPath(path)) {
      result ??= copyBefore(i);
      continue;
    }
    const value = data[key];
    const isPlainMap = isPlainObject(value) && !isFieldValueSentinel(value) && !isTimestampLike(value);
    if (
      (isImmutableAncestorPath?.(path) || isExcludedAncestorPath?.(path)) &&
      (replaceWholeMaps || !isPlainMap)
    ) {
      result ??= copyBefore(i);
      continue;
    }
    if (!hasNestedExclusions || !isPlainMap || !nestedPrefixes.has(path)) {
      if (result !== undefined) setOwnProperty(result, key, value);
      continue;
    }
    const nested = stripUpdateFields(value, config, `${path}.`);
    // Writing {} would overwrite the stored map, so drop a parent that stripping emptied.
    if (Object.keys(value).length > 0 && Object.keys(nested).length === 0) {
      result ??= copyBefore(i);
      continue;
    }
    if (nested !== value) {
      result ??= copyBefore(i);
    }
    if (result !== undefined) setOwnProperty(result, key, nested);
  }
  return result ?? data;
}

function findFieldSchema(
  entries: readonly FieldSchemaEntry[],
  wildcardCounts: ReadonlyMap<readonly string[], number>,
  path: readonly string[],
): StandardSchemaV1 | undefined {
  let best: StandardSchemaV1 | undefined;
  let bestWildcards = Infinity;
  let bestFirstWildcard = -1;
  for (const [, segments, schema] of entries) {
    if (segments.length !== path.length || !segmentsMatch(segments, path)) continue;
    const wildcards = wildcardCounts.get(segments) ?? 0;
    // Fewer wildcards win; on a tie, the pattern whose first wildcard comes later has more leading literals.
    const first = segments.indexOf('*') === -1 ? Infinity : segments.indexOf('*');
    if (wildcards < bestWildcards || (wildcards === bestWildcards && first > bestFirstWildcard)) {
      best = schema;
      bestWildcards = wildcards;
      bestFirstWildcard = first;
    }
  }
  return best;
}

function hasChildFieldSchema(entries: readonly FieldSchemaEntry[], path: readonly string[]): boolean {
  return entries.some(([, segments]) => segments.length > path.length && segmentsMatch(segments, path));
}

function readIssuePath(data: unknown, issuePath: readonly PropertyKey[]): { exists: boolean; value?: unknown } {
  let current = data;
  for (const key of issuePath) {
    if (typeof key === 'number') {
      if (!Array.isArray(current) || key < 0 || key >= current.length || !(key in current)) {
        return { exists: false };
      }
      current = current[key];
    } else if (typeof key === 'string') {
      if (!isPlainObject(current) || !Object.hasOwn(current, key)) return { exists: false };
      current = current[key];
    } else {
      return { exists: false };
    }
  }
  return { exists: true, value: current };
}

function getObjectShape(schema: StandardSchemaV1): Record<string, StandardSchemaV1> | undefined {
  let current: unknown = schema;
  const seen = new WeakSet<object>();
  while (typeof current === 'object' && current !== null && !seen.has(current)) {
    seen.add(current);
    const candidate = current as {
      readonly shape?: unknown;
      readonly entries?: unknown;
      readonly type?: unknown;
      readonly wrapped?: unknown;
      readonly pipe?: unknown;
      readonly def?: Record<string, unknown>;
      readonly _def?: Record<string, unknown>;
      readonly _zod?: { readonly def?: Record<string, unknown> };
    };
    const def = getSchemaDef(current);
    const defType = getDefType(def);
    if (isPlainObject(candidate.shape)) return candidate.shape as Record<string, StandardSchemaV1>;
    const defShape = resolveDefShape(def);
    if (defShape !== undefined) return defShape as Record<string, StandardSchemaV1>;
    if (isPlainObject(candidate.entries) && candidate.type !== 'enum' && defType !== 'enum') {
      return candidate.entries as Record<string, StandardSchemaV1>;
    }
    if (defType === 'pipe' && def?.in !== undefined) {
      current = def.in;
      continue;
    }
    if (defType === 'effects' && def?.schema !== undefined) {
      current = def.schema;
      continue;
    }
    if (
      (defType === 'optional' || defType === 'nullable' || defType === 'default' || defType === 'readonly' ||
        defType === 'prefault' || defType === 'catch' || defType === 'nonoptional') &&
      def?.innerType !== undefined
    ) {
      current = def.innerType;
      continue;
    }
    if (Array.isArray(candidate.pipe) && candidate.pipe.length > 0 && candidate.pipe[0] !== current) {
      current = candidate.pipe[0];
      continue;
    }
    if ((candidate.type === 'optional' || candidate.type === 'nullable' || candidate.type === 'nullish' ||
       candidate.type === 'undefinedable' || candidate.type === 'exact_optional' ||
       candidate.type === 'non_optional' || candidate.type === 'non_nullable' || candidate.type === 'non_nullish') && candidate.wrapped !== undefined) {
      current = candidate.wrapped;
      continue;
    }
    break;
  }
  return undefined;
}

function isStrippingObjectSchema(schema: StandardSchemaV1): boolean {
  let current: unknown = schema;
  const seen = new WeakSet<object>();
  while (typeof current === 'object' && current !== null && !seen.has(current)) {
    seen.add(current);
    const s = current as {
      readonly type?: unknown;
      readonly wrapped?: unknown;
      readonly pipe?: unknown;
      readonly def?: Record<string, unknown>;
      readonly _def?: Record<string, unknown>;
      readonly _zod?: { readonly def?: Record<string, unknown> };
    };
    const def = getSchemaDef(current);
    const defType = getDefType(def);
    if (defType === 'pipe' && def?.in !== undefined) { current = def.in; continue; }
    if (defType === 'effects' && def?.schema !== undefined) { current = def.schema; continue; }
    if ((defType === 'optional' || defType === 'nullable' || defType === 'default' || defType === 'readonly' ||
        defType === 'prefault' || defType === 'catch' || defType === 'nonoptional') && def?.innerType !== undefined) {
      current = def.innerType;
      continue;
    }
    if (Array.isArray(s.pipe) && s.pipe.length > 0 && s.pipe[0] !== current) { current = s.pipe[0]; continue; }
    if ((s.type === 'optional' || s.type === 'nullable' || s.type === 'nullish' ||
        s.type === 'undefinedable' || s.type === 'exact_optional' ||
        s.type === 'non_optional' || s.type === 'non_nullable' || s.type === 'non_nullish') && s.wrapped !== undefined) {
      current = s.wrapped;
      continue;
    }
    // Zod v3/v4 object schemas: strict/passthrough/non-never catchall do not strip; unknownKeys === 'strip' or undefined catchall strips.
    if (defType === 'object' || isPlainObject(def?.shape)) {
      if (def?.unknownKeys === 'strict' || def?.unknownKeys === 'passthrough') return false;
      if (def?.unknownKeys === 'strip') {
        const catchallDef = getSchemaDef(def.catchall);
        return def.catchall === undefined || catchallDef?.typeName === 'ZodNever' || catchallDef?.type === 'never';
      }
      return def?.catchall === undefined;
    }
    // Valibot object schemas have no `def` and declare exact mode via `type`.
    if (s.type === 'object') return true;
    if (s.type === 'strict_object' || s.type === 'loose_object' || s.type === 'object_with_rest') return false;
    break;
  }
  return false;
}

interface SkipPredicate {
  readonly exact: (path: readonly string[]) => boolean;
  readonly descendantOnly: (path: readonly string[]) => boolean;
}

/**
 * When a `deleteField()` sibling prevents whole-object Standard Schema output, apply per-field
 * schemas (Zod `shape` / Valibot `entries`) to surviving siblings so transforms and defaults run.
 */
function transformSurvivingSiblings(
  schema: StandardSchemaV1,
  value: DocumentData,
  deleted: readonly SentinelPath[],
  allowAbsentDefaults: boolean,
  errorPrefix: readonly string[] = [],
  skip?: SkipPredicate,
): DocumentData {
  const shape = getObjectShape(schema);
  if (!shape) return value;
  const stripping = isStrippingObjectSchema(schema);

  const result: DocumentData = {};
  let changed = false;

  for (const [key, entry] of Object.entries(value)) {
    const exactDelete = deleted.some(deletedPath => deletedPath.length === 1 && deletedPath[0] === key);
    if (exactDelete || skip?.exact([...errorPrefix, key])) {
      setOwnProperty(result, key, entry);
      continue;
    }
    const childSchema = Object.hasOwn(shape, key) ? shape[key] : undefined;
    if (!childSchema || !isStandardSchema(childSchema)) {
      if (stripping) {
        changed = true;
        continue;
      }
      setOwnProperty(result, key, entry);
      continue;
    }
    const nestedDeleted = deleted
      .filter(deletedPath => deletedPath.length > 1 && deletedPath[0] === key)
      .map(deletedPath => deletedPath.slice(1));
    if ((nestedDeleted.length > 0 || skip?.descendantOnly([...errorPrefix, key])) && isValueObject(entry)) {
      const transformed = transformSurvivingSiblings(
        childSchema, entry, nestedDeleted, allowAbsentDefaults, [...errorPrefix, key], skip,
      );
      if (transformed !== entry) changed = true;
      setOwnProperty(result, key, transformed);
      continue;
    }
    if (isFieldValueSentinel(entry)) {
      const issues = sentinelIssues(childSchema, entry);
      if (issues !== undefined) throw new SchemaValidationError(prefixIssues(issues, [...errorPrefix, key]));
      setOwnProperty(result, key, entry);
      continue;
    }
    let transformed: unknown;
    try {
      transformed = validateWrite(childSchema, entry, identity, { preserveDeletes: true });
    } catch (error) {
      if (error instanceof SchemaValidationError) {
        throw new SchemaValidationError(prefixIssues(error.issues, [...errorPrefix, key]), error.schemaName);
      }
      throw error;
    }
    if (!Object.is(transformed, entry)) changed = true;
    setOwnProperty(result, key, transformed);
  }

  if (allowAbsentDefaults) {
    for (const [key, fieldSchema] of Object.entries(shape)) {
      if (Object.hasOwn(value, key) || !isStandardSchema(fieldSchema)) continue;
      const defaultResult = safeValidateSchema(fieldSchema, undefined);
      if (defaultResult.success && defaultResult.value !== undefined) {
        setOwnProperty(result, key, defaultResult.value);
        changed = true;
      }
    }
  }

  return changed ? result : value;
}

export interface ValidateTouchedOptions {
  readonly entries: readonly FieldSchemaEntry[];
  readonly wildcardCounts: ReadonlyMap<readonly string[], number>;
  readonly deletedAtField: string | undefined;
  readonly unknownUpdatePath: UnknownUpdatePathMode | undefined;
  readonly mode: 'update' | 'merge';
  readonly mergeFields?: readonly string[] | undefined;
}

/**
 * Validates only the paths a partial write touches against `fieldSchemas`. Sentinels are kept as given,
 * validated values replace the input, and unmatched paths follow `unknownUpdatePath`.
 */
function finiteCandidates(rawSchema: unknown, depth = 0, seen = new Set<object>()): readonly unknown[] | undefined {
  if (depth > 8 || typeof rawSchema !== 'object' || rawSchema === null || seen.has(rawSchema)) return undefined;
  seen.add(rawSchema);
  const s = rawSchema as {
    readonly type?: unknown; readonly pipe?: unknown; readonly options?: unknown;
    readonly wrapped?: unknown; readonly literal?: unknown;
  };
  const def = getSchemaDef(rawSchema);
  const type = getDefType(def) ?? (def?.typeName === 'ZodVoid' ? 'void' : typeof s.type === 'string' ? s.type : undefined);
  const addUnique = (target: unknown[], values: readonly unknown[]) => {
    for (const value of values) {
      if (!target.some(item => Object.is(item, value))) target.push(value);
    }
  };
  switch (type) {
    case 'boolean':
      return [true, false];
    case 'null':
      return [null];
    case 'undefined':
    case 'void':
      return [undefined];
    case 'literal': {
      if (Array.isArray(def?.values)) return def.values.length > 0 ? def.values : undefined;
      if (def !== undefined && 'value' in def) return [def.value];
      return 'literal' in s ? [s.literal] : undefined;
    }
    case 'enum': {
      const entries = def?.entries;
      if (entries !== null && typeof entries === 'object') {
        const vals = getEnumValues(entries as object);
        return vals.length > 0 ? vals : undefined;
      }
      if (Array.isArray(s.options)) return s.options.length > 0 ? s.options : undefined;
      if (Array.isArray(def?.values)) return def.values.length > 0 ? def.values : undefined;
      if (isPlainObject(def?.values)) {
        const vals = getEnumValues(def.values);
        return vals.length > 0 ? vals : undefined;
      }
      return undefined;
    }
    case 'picklist':
      return Array.isArray(s.options) && s.options.length > 0 ? s.options : undefined;
    case 'union':
    case 'variant': {
      const options = Array.isArray(def?.options) ? def.options : Array.isArray(s.options) ? s.options : undefined;
      if (!options || options.length === 0) return undefined;
      const collected: unknown[] = [];
      for (const opt of options) {
        const sub = finiteCandidates(opt, depth + 1, new Set(seen));
        if (sub === undefined || sub.length === 0) return undefined;
        addUnique(collected, sub);
      }
      return collected;
    }
    case 'optional':
    case 'undefinedable':
    case 'exact_optional': {
      const sub = finiteCandidates(def?.innerType ?? s.wrapped, depth + 1, seen);
      if (sub === undefined) return undefined;
      const out: unknown[] = [undefined];
      addUnique(out, sub);
      return out;
    }
    case 'nullish': {
      const sub = finiteCandidates(def?.innerType ?? s.wrapped, depth + 1, seen);
      if (sub === undefined) return undefined;
      const out: unknown[] = [undefined, null];
      addUnique(out, sub);
      return out;
    }
    case 'nullable': {
      const sub = finiteCandidates(def?.innerType ?? s.wrapped, depth + 1, seen);
      if (sub === undefined) return undefined;
      const out: unknown[] = [null];
      addUnique(out, sub);
      return out;
    }
    case 'default':
    case 'prefault':
    case 'catch':
    case 'readonly':
      return finiteCandidates(def?.innerType ?? s.wrapped, depth + 1, seen);
    case 'nonoptional':
    case 'non_optional': {
      const sub = finiteCandidates(def?.innerType ?? s.wrapped, depth + 1, seen);
      return sub === undefined ? undefined : sub.filter(item => item !== undefined);
    }
    case 'non_nullable': {
      const sub = finiteCandidates(def?.innerType ?? s.wrapped, depth + 1, seen);
      return sub === undefined ? undefined : sub.filter(item => item !== null);
    }
    case 'non_nullish': {
      const sub = finiteCandidates(def?.innerType ?? s.wrapped, depth + 1, seen);
      return sub === undefined ? undefined : sub.filter(item => item !== null && item !== undefined);
    }
    case 'effects':
      return finiteCandidates(def?.schema, depth + 1, seen);
    case 'pipe':
      return finiteCandidates(def?.in ?? (Array.isArray(s.pipe) ? s.pipe[0] : undefined), depth + 1, seen);
    default:
      if (Array.isArray(s.pipe) && s.pipe.length > 0 && s.pipe[0] !== rawSchema) {
        return finiteCandidates(s.pipe[0], depth + 1, seen);
      }
      return undefined;
  }
}

export function validateTouched(data: DocumentData, options: ValidateTouchedOptions): DocumentData {
  const { entries, wildcardCounts, deletedAtField, mode, mergeFields } = options;
  // A masked path was requested explicitly, so it is reported when unknown but never silently dropped.
  const unknownMode: UnknownUpdatePathMode = mergeFields !== undefined && options.unknownUpdatePath === 'strip'
    ? 'allow'
    : options.unknownUpdatePath ?? 'allow';
  const unknown: (readonly string[])[] = [];

  const handleUnknown = (path: readonly string[], value: unknown, currentMode: UnknownUpdatePathMode): unknown => {
    if (currentMode === 'strip') return OMIT;
    if (currentMode === 'error') unknown.push(path);
    return value;
  };

  /**
   * Soundness invariant for root-level `.refine()`/`v.check()` during partial merge validation:
   * because the stored document is unavailable, a root refinement failure is ONLY reported when
   * every absent top-level sibling has a completely enumerable finite domain (`boolean`, `enum`,
   * `picklist`, `literal`, literal `union`, or optional/nullable/default wrappers around those)
   * and the refinement fails for every combination within budget. If any absent sibling has an
   * infinite or non-enumerable domain (`string`, `number`, `date`, `array`, `object`, etc.), the
   * failure is suppressed to guarantee zero false positives on valid partial merges.
   */
  const isUndefinedableSchema = (rawSchema: unknown, seen = new Set<object>()): boolean => {
    let current = rawSchema;
    while (typeof current === 'object' && current !== null && !seen.has(current)) {
      seen.add(current);
      const s = current as {
        readonly type?: unknown;
        readonly wrapped?: unknown;
        readonly pipe?: unknown;
        readonly options?: unknown;
        readonly literal?: unknown;
      };
      const def = getSchemaDef(current);
      const defType = getDefType(def);
      const type = defType ?? (typeof s.type === 'string' ? s.type : undefined);
      if (s.type === 'undefinedable' || type === 'undefined' || type === 'void' || def?.typeName === 'ZodVoid') {
        return true;
      }
      if (type === 'literal') {
        if (Array.isArray(def?.values)) return def.values.some(item => item === undefined);
        if (def !== undefined && 'value' in def) return def.value === undefined;
        return 'literal' in s && s.literal === undefined;
      }
      if (type === 'union' || type === 'variant') {
        const options = Array.isArray(def?.options) ? def.options : Array.isArray(s.options) ? s.options : undefined;
        return options !== undefined && options.some(opt => isUndefinedableSchema(opt, seen));
      }
      if (
        (defType === 'default' || defType === 'prefault' || defType === 'catch' || defType === 'readonly' || defType === 'nullable') &&
        def?.innerType !== undefined
      ) {
        current = def.innerType;
        continue;
      }
      if (defType === 'pipe' && def?.in !== undefined) { current = def.in; continue; }
      if (defType === 'effects' && def?.schema !== undefined) { current = def.schema; continue; }
      if (
        (s.type === 'nullable' || s.type === 'non_nullable' || s.type === 'non_nullish') &&
        s.wrapped !== undefined
      ) {
        current = s.wrapped;
        continue;
      }
      if (Array.isArray(s.pipe) && s.pipe.length > 0 && s.pipe[0] !== current) { current = s.pipe[0]; continue; }
      break;
    }
    return false;
  };

  const probeRootIssues = (schema: StandardSchemaV1, childResult: DocumentData): StandardSchemaV1.Issue[] => {
    const shape = getObjectShape(schema);
    if (!shape) return [];
    const absent: string[] = [];
    const absentUndefinedable: boolean[] = [];
    const deletedKeys: string[] = [];
    const candidateLists: (readonly unknown[])[] = [];
    for (const [key, fieldSchema] of Object.entries(shape)) {
      const current = Object.hasOwn(childResult, key) ? childResult[key] : undefined;
      if (isFieldValueSentinel(current) && current.__odmFieldValue === 'deleteField') {
        if (isStandardSchema(fieldSchema) && safeValidateSchema(fieldSchema, undefined).success) {
          deletedKeys.push(key);
          continue;
        }
        const candidates = finiteCandidates(fieldSchema);
        if (candidates?.includes(undefined)) {
          deletedKeys.push(key);
          continue;
        }
        if (candidates === undefined || candidates.length === 0) return [];
        absent.push(key);
        absentUndefinedable.push(isUndefinedableSchema(fieldSchema));
        candidateLists.push(candidates);
        continue;
      }
      if (current !== undefined) continue;
      const candidates = finiteCandidates(fieldSchema);
      if (candidates === undefined || candidates.length === 0) return [];
      absent.push(key);
      absentUndefinedable.push(isUndefinedableSchema(fieldSchema));
      candidateLists.push(candidates);
    }
    if (absent.length === 0 && deletedKeys.length === 0) return [];
    let reported: StandardSchemaV1.Issue[] | undefined;
    let budget = 600;
    let exhausted = true;
    const indexes = candidateLists.map(() => 0);
    for (;;) {
      if (budget-- <= 0) { exhausted = false; break; }
      const candidate: DocumentData = { ...childResult };
      for (const key of deletedKeys) delete candidate[key];
      absent.forEach((key, i) => {
        const chosen = candidateLists[i]![indexes[i]!];
        if (chosen === undefined && !absentUndefinedable[i]) delete candidate[key];
        else setOwnProperty(candidate, key, chosen);
      });
      try {
        validateWrite(schema, candidate, identity);
        return [];
      } catch (probeError) {
        if (!(probeError instanceof SchemaValidationError)) return [];
        const isRoot = (issue: StandardSchemaV1.Issue): boolean => issue.path === undefined || issue.path.length === 0;
        const nonRoot = probeError.issues.filter(issue => !isRoot(issue));
        const roots = probeError.issues.filter(issue =>
          isRoot(issue) && (issue as { readonly code?: unknown }).code !== 'unrecognized_keys');
        // Only probes whose per-field constraints all pass can say anything about root-level refinements.
        if (nonRoot.length === 0 && roots.length > 0) reported ??= roots;
      }
      let pos = indexes.length - 1;
      while (pos >= 0) {
        indexes[pos]!++;
        if (indexes[pos]! < candidateLists[pos]!.length) break;
        indexes[pos] = 0;
        pos--;
      }
      if (pos < 0) break;
    }
    return exhausted ? reported ?? [] : [];
  };

  const visit = (value: unknown, path: readonly string[], unknownOverride?: 'allow'): unknown => {
    if (deletedAtField !== undefined && path.join('.') === deletedAtField &&
        (value === null || (isFieldValueSentinel(value) && value.__odmFieldValue === 'serverTimestamp'))) {
      return value;
    }
    const currentMode = unknownOverride ?? unknownMode;
    const schema = findFieldSchema(entries, wildcardCounts, path);
    if (isFieldValueSentinel(value)) {
      if (schema === undefined) return handleUnknown(path, value, currentMode);
      const issues = sentinelIssues(schema, value);
      if (issues !== undefined) throw new SchemaValidationError(prefixIssues(issues, path));
      return value;
    }
    if (isValueObject(value)) {
      const hasChildren = hasChildFieldSchema(entries, path);
      // An empty map has no touched children, so it is validated as a whole or treated as an unknown path.
      const recurse = hasChildren && Object.keys(value).length > 0 &&
        (mode === 'merge' || schema === undefined);
      if (recurse) {
        if (mode === 'merge' && schema !== undefined) {
          const parentShape = getObjectShape(schema);
          let filteredInput = value;
          let strippedAny = false;
          if (currentMode !== 'allow') {
            const kept: DocumentData = {};
            for (const [key, entry] of Object.entries(value)) {
              const childPath = [...path, key];
              const known =
                findFieldSchema(entries, wildcardCounts, childPath) !== undefined ||
                hasChildFieldSchema(entries, childPath) ||
                (parentShape !== undefined && Object.hasOwn(parentShape, key));
              if (!known) {
                const handled = handleUnknown(childPath, entry, currentMode);
                if (handled === OMIT) {
                  strippedAny = true;
                  continue;
                }
              }
              setOwnProperty(kept, key, entry);
            }
            if (strippedAny && Object.keys(kept).length === 0) return OMIT;
            filteredInput = kept;
          }
          const mergeChildValidated = (
            childObj: DocumentData,
            validatedObj: DocumentData,
            currentPath: readonly string[],
          ): DocumentData => {
            const out: DocumentData = {};
            for (const [key, childVal] of Object.entries(childObj)) {
              const subPath = [...currentPath, key];
              if (findFieldSchema(entries, wildcardCounts, subPath) !== undefined) {
                setOwnProperty(out, key, childVal);
              } else if (hasChildFieldSchema(entries, subPath)) {
                const valVal = Object.hasOwn(validatedObj, key) ? validatedObj[key] : undefined;
                setOwnProperty(
                  out,
                  key,
                  isValueObject(childVal) && isValueObject(valVal)
                    ? mergeChildValidated(childVal, valVal, subPath)
                    : childVal,
                );
              } else if (Object.hasOwn(validatedObj, key)) {
                setOwnProperty(out, key, validatedObj[key]);
              }
            }
            return out;
          };
          const childResult = visitEntries(filteredInput, path, 'allow');
          try {
            const validated = validateWrite(schema, childResult, identity, { preserveDeletes: true });
            if (!isValueObject(validated)) return childResult;
            // Keep child/grandchild-schema outputs and honor parent schema stripping for unmatched keys.
            return mergeChildValidated(childResult, validated, path);
          } catch (error) {
            if (error instanceof SchemaValidationError) {
              const deleted = deletedPaths(childResult);
              const toIssuePath = (issue: StandardSchemaV1.Issue) =>
                issue.path?.map(segment =>
                  segment !== null && typeof segment === 'object' ? segment.key : segment,
                );
              const isNeverKeyIssue = (issue: StandardSchemaV1.Issue): boolean =>
                (issue as { readonly expected?: unknown }).expected === 'never' &&
                (issue.path?.some(segment => segment !== null && typeof segment === 'object' &&
                  (segment as { readonly origin?: unknown }).origin === 'key') ?? false);
              const isUnrecognized = (issue: StandardSchemaV1.Issue): boolean =>
                (issue as { readonly code?: unknown }).code === 'unrecognized_keys' || isNeverKeyIssue(issue);
              const hasAbsentNonRootIssue = error.issues.some(issue => {
                if (isUnrecognized(issue)) return false;
                if (deleted.some(deletedPath => isAtOrBelow(issue, deletedPath))) return true;
                const issuePath = toIssuePath(issue);
                if (!issuePath || issuePath.length === 0) return false;
                const found = readIssuePath(childResult, issuePath);
                return !found.exists || found.value === undefined;
              });
              const hasAbsentInShape = (
                targetShape: Record<string, StandardSchemaV1> | undefined,
                obj: DocumentData,
                seen = new WeakSet<object>(),
              ): boolean => {
                if (targetShape === undefined || seen.has(obj)) return false;
                seen.add(obj);
                for (const [key, fieldSchema] of Object.entries(targetShape)) {
                  if (!Object.hasOwn(obj, key)) return true;
                  const val = obj[key];
                  if (val === undefined || (isFieldValueSentinel(val) && val.__odmFieldValue === 'deleteField')) {
                    return true;
                  }
                  if (isValueObject(val) && hasAbsentInShape(getObjectShape(fieldSchema), val, seen)) {
                    return true;
                  }
                }
                return false;
              };
              const getSchemaAtPath = (
                rootSchema: StandardSchemaV1,
                targetPath: readonly PropertyKey[],
              ): StandardSchemaV1 | undefined => {
                let current: StandardSchemaV1 | undefined = rootSchema;
                for (const segment of targetPath) {
                  if (current === undefined || typeof segment !== 'string') return undefined;
                  const shape = getObjectShape(current);
                  if (shape === undefined || !Object.hasOwn(shape, segment)) return undefined;
                  current = shape[segment];
                }
                return current;
              };
              const hasAbsentSibling = hasAbsentInShape(parentShape, childResult);
              const deferRootChecks = hasAbsentNonRootIssue || hasAbsentSibling;
              const hasRootIssue = error.issues.some(issue => {
                if (isUnrecognized(issue)) return false;
                const issuePath = toIssuePath(issue);
                return !issuePath || issuePath.length === 0;
              });
              const issueKey = (issue: StandardSchemaV1.Issue): string => {
                const rec = issue as {
                  readonly code?: unknown;
                  readonly type?: unknown;
                  readonly expected?: unknown;
                  readonly format?: unknown;
                };
                return `${(toIssuePath(issue) ?? []).map(String).join('.')}|${String(
                  rec.code ?? rec.type ?? issue.message,
                )}|${String(rec.expected ?? '')}|${String(rec.format ?? '')}`;
              };
              const isTypeMismatch = (issue: StandardSchemaV1.Issue): boolean => {
                const rec = issue as {
                  readonly code?: unknown;
                  readonly kind?: unknown;
                  readonly format?: unknown;
                  readonly expected?: unknown;
                };
                if (rec.code === 'invalid_type') {
                  return rec.expected !== 'int' && rec.format !== 'safeint' && rec.format !== 'int32' && rec.format !== 'uint32';
                }
                return rec.kind === 'schema';
              };
              let rawIssuesCache: StandardSchemaV1.Issue[] | undefined;
              let rawKeys: Set<string> | undefined;
              const ensureRaw = (): { issues: StandardSchemaV1.Issue[]; keys: Set<string> } => {
                if (rawIssuesCache === undefined || rawKeys === undefined) {
                  rawIssuesCache = [];
                  rawKeys = new Set();
                  try {
                    validateWrite(schema, filteredInput, identity);
                  } catch (rawError) {
                    if (rawError instanceof SchemaValidationError) {
                      for (const rawIssue of rawError.issues) {
                        rawIssuesCache.push(rawIssue);
                        rawKeys.add(issueKey(rawIssue));
                      }
                    }
                  }
                }
                return { issues: rawIssuesCache, keys: rawKeys };
              };
              const droppedKindChangedPaths = new Set<string>();
              const siblingIssues = error.issues.filter(issue => {
                if (deleted.some(deletedPath => isAtOrBelow(issue, deletedPath))) return false;
                // Never drop strict/unrecognized_keys issues, even when the offending value is `undefined`.
                if (isUnrecognized(issue)) return true;
                const issuePath = toIssuePath(issue);
                if (!issuePath || issuePath.length === 0) {
                  // Root checks cannot run once a sibling is absent (including optional/nullish/default siblings),
                  // so they are re-probed separately below.
                  return !deferRootChecks;
                }
                const stringPath = issuePath.map(String);
                const found = readIssuePath(childResult, issuePath);
                if (!found.exists || found.value === undefined) return false;
                if (isValueObject(found.value)) {
                  const nestedSchema = getSchemaAtPath(schema, issuePath);
                  if (nestedSchema !== undefined && hasAbsentInShape(getObjectShape(nestedSchema), found.value)) {
                    return false;
                  }
                }
                // Fields validated by a more specific child schema still honor stricter parent constraints;
                // if the child schema changed the value's kind (e.g. coercion), drop only type-mismatch issues
                // and preserve any raw non-type issues on the same path. Only suppress when a child schema
                // matches the failing path itself and that path existed in the raw input, so nested elements
                // of a container produced by an ancestor transform are still checked against the parent schema.
                if (findFieldSchema(entries, wildcardCounts, [...path, ...stringPath]) !== undefined) {
                  if (ensureRaw().keys.has(issueKey(issue))) return true;
                  const raw = readIssuePath(filteredInput, issuePath);
                  const kindChanged = raw.exists && (
                    typeof raw.value !== typeof found.value ||
                    Array.isArray(raw.value) !== Array.isArray(found.value)
                  );
                  if (!kindChanged) return true;
                  if (!isTypeMismatch(issue)) return true;
                  droppedKindChangedPaths.add(stringPath.join('.'));
                  return false;
                }
                return true;
              });
              if (droppedKindChangedPaths.size > 0) {
                const seenKeys = new Set(siblingIssues.map(issueKey));
                for (const rawIssue of ensureRaw().issues) {
                  if (deleted.some(deletedPath => isAtOrBelow(rawIssue, deletedPath))) continue;
                  if (isUnrecognized(rawIssue) || isTypeMismatch(rawIssue)) continue;
                  const rawIssuePath = toIssuePath(rawIssue);
                  if (!rawIssuePath || rawIssuePath.length === 0) continue;
                  if (!droppedKindChangedPaths.has(rawIssuePath.map(String).join('.'))) continue;
                  const key = issueKey(rawIssue);
                  if (seenKeys.has(key)) continue;
                  seenKeys.add(key);
                  siblingIssues.push(rawIssue);
                }
              }
              if (hasAbsentNonRootIssue || (hasAbsentSibling && hasRootIssue)) {
                siblingIssues.push(...probeRootIssues(schema, childResult));
              }
              if (siblingIssues.length > 0) {
                throw new SchemaValidationError(prefixIssues(siblingIssues, path), error.schemaName);
              }
              const skip: SkipPredicate = {
                exact: childPath => findFieldSchema(entries, wildcardCounts, childPath) !== undefined,
                descendantOnly: childPath =>
                  findFieldSchema(entries, wildcardCounts, childPath) === undefined && hasChildFieldSchema(entries, childPath),
              };
              return transformSurvivingSiblings(schema, childResult, deleted, false, path, skip);
            }
            throw error;
          }
        }
        return visitEntries(value, path, unknownOverride);
      }
      if (schema === undefined) return handleUnknown(path, value, currentMode);
    } else if (schema === undefined) {
      return handleUnknown(path, value, currentMode);
    }

    let validated: unknown;
    try {
      validated = validateWrite(schema, value, identity, { preserveDeletes: true });
    } catch (error) {
      if (error instanceof SchemaValidationError) {
        // Deleted keys are absent from the validated copy, so their missing-field issues do not count.
        const deleted = isValueObject(value) ? deletedPaths(value) : [];
        if (deleted.length > 0 && error.issues.every(issue => deleted.some(deletedPath => isAtOrBelow(issue, deletedPath)))) {
          // Preserve surviving sibling transforms/defaults even when no child schemas are registered.
          const transformed = transformSurvivingSiblings(schema, value as DocumentData, deleted, mode === 'update', path);
          return hasChildFieldSchema(entries, path) && Object.keys(transformed).length > 0
            ? visitEntries(transformed, path, 'allow')
            : transformed;
        }
        throw new SchemaValidationError(prefixIssues(error.issues, path), error.schemaName);
      }
      throw error;
    }
    // In update mode, also validate/transform child field schemas when both parent and child schemas exist.
    // Kept outside try/catch so child SchemaValidationErrors are not double-prefixed with `path`.
    if (mode === 'update' && isValueObject(validated) && hasChildFieldSchema(entries, path) && Object.keys(validated).length > 0) {
      return visitEntries(validated, path, 'allow');
    }
    return validated;
  };

  const visitEntries = (entriesMap: DocumentData, prefix: readonly string[], unknownOverride?: 'allow'): DocumentData => {
    const result: DocumentData = {};
    let stripped = false;
    for (const [key, value] of Object.entries(entriesMap)) {
      // Only `update()` treats a top-level dotted key as a field path; `set()` field names are literal.
      const output = visit(value, [...prefix, ...(prefix.length === 0 && mode === 'update' ? splitPath(key) : [key])], unknownOverride);
      if (output === OMIT) {
        stripped = true;
        continue;
      }
      setOwnProperty(result, key, output);
    }
    // Writing {} would overwrite the stored map, so drop a parent that stripping emptied.
    if (stripped && Object.keys(result).length === 0 && prefix.length > 0) return OMIT as unknown as DocumentData;
    return result;
  };

  let output: DocumentData;
  if (mergeFields === undefined) {
    output = visitEntries(data, []);
  } else {
    // Firestore ignores unmasked keys, so only the masked paths are validated.
    output = data;
    const unique = [...new Set(mergeFields)];
    for (const field of unique) {
      // A descendant of another masked path is validated with that ancestor.
      if (unique.some(other => other !== field && field.startsWith(`${other}.`))) continue;
      const path = splitPath(field);
      const found = readPath(output, path);
      if (!found.exists) continue;
      const validated = visit(found.value, path);
      output = writePath(output, path, validated === OMIT ? found.value : validated);
    }
  }
  if (unknown.length > 0) {
    throw new SchemaValidationError(unknown.map(path => ({
      message: `Unknown update path: ${path.join('.')}`,
      path,
    })));
  }
  return output;
}
