import { safeValidateSchema, SchemaValidationError, validateSchema } from '../schema/standard-schema';
import { isFieldValueSentinel, isTimestampLike, serverTimestamp } from '../types/firestore';
import type { FieldValueSentinel } from '../types/firestore';
import { isPlainObject, setOwnProperty } from '../types/plain-object';
import { applyMigrations, assertMigrations, assertSchemaVersion } from './migrations';
import type { MigrationOptions } from './migrations';
import { softDeleteField } from './soft-delete';
import type { SoftDeleteConfig } from './soft-delete';
import type { AnyStandardSchema, SchemaSet, StandardSchemaV1 } from '../types/schema';

type DocumentData = Record<string, unknown>;

export type ConverterMode = 'raw' | 'get' | 'create' | 'set' | 'update' | 'archive';

export interface ReadContext {
  readonly id: string;
  readonly path: string;
  readonly parentId?: string | undefined;
}

export interface WriteContext {
  readonly id?: string | undefined;
  readonly path?: string | undefined;
  readonly parentId?: string | undefined;
  readonly mode: Exclude<ConverterMode, 'raw' | 'get'>;
}

export type ReadFilter = (data: DocumentData, context: ReadContext) => DocumentData;
export type WriteFilter = (data: DocumentData, context: WriteContext) => DocumentData;

/**
 * Per-field conversion. Declared with method syntax so that a transform typed for a
 * specific field value stays assignable to the untyped pipeline options.
 */
export interface FieldTransform<TValue = any> {
  read?(value: any, context: ReadContext): any;
  write?(value: TValue, context: WriteContext): any;
}

export interface LifecycleHooks {
  readonly beforeCreate?: WriteFilter | undefined;
  readonly beforeSet?: WriteFilter | undefined;
  readonly beforeUpdate?: WriteFilter | undefined;
  readonly afterRead?: ReadFilter | undefined;
}

export interface TimestampOptions {
  readonly enabled?: boolean;
  readonly createdAtField?: string;
  readonly updatedAtField?: string;
  readonly archivedAtField?: string;
}

/** How `update()` and merge `set()` treat touched paths that no `fieldSchemas` entry matches. */
export type UnknownUpdatePathMode = 'allow' | 'strip' | 'error';

export interface ConverterPipelineOptions<TSchemas extends SchemaSet = SchemaSet> extends MigrationOptions {
  readonly softDelete?: SoftDeleteConfig | undefined;
  readonly schemas?: TSchemas | undefined;
  readonly readFilters?: readonly ReadFilter[] | undefined;
  readonly writeFilters?: readonly WriteFilter[] | undefined;
  readonly immutableFields?: readonly string[] | undefined;
  readonly ignoreAttributesAtUpdate?: readonly string[] | undefined;
  readonly injectId?: boolean | undefined;
  /** `true` / `false` are shorthands for `{ enabled: true }` / `{ enabled: false }`. */
  readonly timestamps?: boolean | TimestampOptions | undefined;
  /** Top-level field conversions, applied after the read or write filters. */
  readonly transforms?: Readonly<Record<string, FieldTransform | undefined>> | undefined;
  readonly hooks?: LifecycleHooks | undefined;
  readonly parentalIdField?: string | false | undefined;
  readonly validateOnGet?: boolean | undefined;
  readonly validateOnWrite?: boolean | undefined;
  /**
   * Schemas for individual field paths (`'profile.visits'`, or `'scores.*'` where `*` matches one segment).
   * They validate only the paths that `update()` and merge `set()` touch, since those writes are partial.
   */
  readonly fieldSchemas?: Readonly<Record<string, AnyStandardSchema>> | undefined;
  /** Handling of touched paths without a matching `fieldSchemas` entry. Only active with `fieldSchemas`. Defaults to `'allow'`. */
  readonly unknownUpdatePath?: UnknownUpdatePathMode | undefined;
}

type SentinelPath = readonly (string | number)[];
type WriteTransform = Exclude<FieldValueSentinel, { readonly __odmFieldValue: 'deleteField' }>;
type Sentinel = { readonly path: SentinelPath; readonly value: WriteTransform };

const OMIT = /* @__PURE__ */ Symbol('omit');

// Keyed by JSON.stringify(path). OMIT removes the entry from its parent map.
type Replacements = ReadonlyMap<string, unknown>;

type CopyFrame = {
  readonly source: object;
  readonly key: string | number | undefined;
  readonly trackSentinels: boolean;
  index: number;
} & (
  | { readonly kind: 'array'; readonly values: unknown[]; readonly target: unknown[] }
  | { readonly kind: 'object'; readonly values: [string, unknown][]; readonly target: DocumentData }
);

function copyForValidation(value: unknown, sentinels?: Sentinel[], replacements?: Replacements): unknown {
  const stack: CopyFrame[] = [];
  const ancestors = new WeakSet<object>();

  function copy(entry: unknown, key: string | number | undefined, trackSentinels: boolean): unknown {
    const sentinel = key !== undefined && trackSentinels && isFieldValueSentinel(entry);
    if (sentinel) {
      // Full writes validate deletions as missing fields.
      if (entry.__odmFieldValue === 'deleteField') return OMIT;
      const path = new Array<string | number>(stack.length);
      for (let i = 1; i < stack.length; i++) path[i - 1] = stack[i]!.key!;
      path[stack.length - 1] = key;
      sentinels?.push({ path, value: entry });
      if (replacements !== undefined) {
        const replacementKey = JSON.stringify(path);
        if (replacements.has(replacementKey)) return replacements.get(replacementKey);
      }
      // A sentinel's payload is copied without collecting or replacing nested sentinels.
      trackSentinels = false;
    }
    if (entry instanceof Date) return new Date(entry.getTime());
    if (entry instanceof Uint8Array) return new Uint8Array(entry);
    if (!Array.isArray(entry) && !isPlainObject(entry)) return entry;
    if (ancestors.has(entry)) throw new RangeError('Cannot copy a circular value for validation');
    ancestors.add(entry);
    if (Array.isArray(entry)) {
      const target = new Array<unknown>(entry.length);
      stack.push({ kind: 'array', source: entry, values: entry, target, key, trackSentinels, index: 0 });
      return target;
    }

    const target: DocumentData = sentinel ? { ...entry } : {};
    stack.push({ kind: 'object', source: entry, values: Object.entries(entry), target, key, trackSentinels, index: 0 });
    return target;
  }

  const result = copy(value, undefined, sentinels !== undefined || replacements !== undefined);
  while (stack.length > 0) {
    const frame = stack[stack.length - 1]!;
    const index = frame.index++;
    const length = frame.kind === 'array' ? frame.target.length : frame.values.length;
    if (index >= length) {
      stack.pop();
      ancestors.delete(frame.source);
      continue;
    }

    if (frame.kind === 'array') {
      if (index in frame.values) {
        const item = copy(frame.values[index], index, frame.trackSentinels);
        frame.target[index] = item === OMIT ? undefined : item;
      }
    } else {
      const [key, entry] = frame.values[index]!;
      const item = copy(entry, key, frame.trackSentinels);
      if (item === OMIT) continue;
      setOwnProperty(frame.target, key, item);
    }
  }
  return result;
}

const ARRAY_PAD_SIZES = [2, 3, 4, 8, 16, 32, 64, 128] as const;

function paddedArray(elements: readonly unknown[], length: number): unknown[] {
  return Array.from({ length }, (_, index) => elements[index % elements.length]);
}

/** The elements as given, then repetitions of them in growing sizes so that array `min` limits can be met. */
function arrayCandidates(elements: readonly unknown[]): unknown[][] {
  if (elements.length === 0) return [[]];
  return [[...elements], ...ARRAY_PAD_SIZES.filter(size => size > elements.length).map(size => paddedArray(elements, size))];
}

/** Stand-ins to try, in order, for a sentinel that the schema rejects. */
function placeholdersFor(sentinel: WriteTransform): readonly unknown[] {
  switch (sentinel.__odmFieldValue) {
    case 'increment':
      // A non-finite operand is never storable, so it gets no stand-in.
      return Number.isFinite(sentinel.operand) ? [sentinel.operand, 1, 0] : [];
    case 'arrayUnion':
    case 'arrayRemove':
      return arrayCandidates(sentinel.elements).map(candidate => copyForValidation(candidate));
    case 'serverTimestamp': {
      const now = Date.now();
      const timestamp = {
        seconds: Math.floor(now / 1000),
        nanoseconds: 0,
        toDate: () => new Date(now),
        toMillis: () => now,
      };
      return [timestamp, new Date(now)];
    }
  }
}

function applySchemaOutput(value: unknown): DocumentData {
  if (!isPlainObject(value)) throw new TypeError('A Firestore document schema must return an object');
  return value;
}

function restoreSentinel(output: unknown, path: SentinelPath, value: FieldValueSentinel): unknown {
  const [key, ...rest] = path;
  if (key === undefined) return value;
  if (typeof key === 'number') {
    if (!Array.isArray(output) || !Object.hasOwn(output, key)) return output;
    const next = restoreSentinel(output[key], rest, value);
    if (next === output[key]) return output;
    const array = output.slice();
    array[key] = next;
    return array;
  }
  if (!isPlainObject(output) || !Object.hasOwn(output, key)) return output;
  const previous = output[key];
  const next = restoreSentinel(previous, rest, value);
  return next === previous ? output : { ...output, [key]: next };
}

function isAtOrBelow({ path: issuePath }: StandardSchemaV1.Issue, path: SentinelPath): boolean {
  return issuePath !== undefined && issuePath.length >= path.length && path.every((key, index) => {
    const segment = issuePath[index];
    return key === (typeof segment === 'object' ? segment.key : segment);
  });
}

function restoreSentinels(
  output: unknown,
  sentinels: readonly Sentinel[],
  coerce: (value: unknown) => unknown = applySchemaOutput,
): any {
  return coerce(sentinels.reduce<unknown>(
    (current, { path, value }) => restoreSentinel(current, path, value),
    coerce(output),
  ));
}

function containsSentinel(root: unknown): boolean {
  if (isFieldValueSentinel(root)) return true;
  if (root instanceof Date || root instanceof Uint8Array || isTimestampLike(root)) return false;
  if (!Array.isArray(root) && !isPlainObject(root)) return false;

  const ancestors = new WeakSet<object>();
  const visited = new WeakSet<object>();
  const stack: Array<{ value: object; exit: boolean }> = [{ value: root, exit: false }];

  while (stack.length > 0) {
    const frame = stack.pop()!;
    const { value } = frame;
    if (frame.exit) {
      ancestors.delete(value);
      visited.add(value);
      continue;
    }
    if (visited.has(value)) continue;
    if (ancestors.has(value)) {
      throw new RangeError('Cannot copy a circular value for validation');
    }
    ancestors.add(value);
    stack.push({ value, exit: true });

    if (Array.isArray(value)) {
      for (let i = value.length - 1; i >= 0; i--) {
        const child = value[i];
        if (isFieldValueSentinel(child)) return true;
        if (child instanceof Date || child instanceof Uint8Array || isTimestampLike(child)) continue;
        if (Array.isArray(child) || isPlainObject(child)) {
          stack.push({ value: child, exit: false });
        }
      }
    } else {
      const keys = Object.keys(value);
      for (let i = keys.length - 1; i >= 0; i--) {
        const child = (value as Record<string, unknown>)[keys[i]!];
        if (isFieldValueSentinel(child)) return true;
        if (child instanceof Date || child instanceof Uint8Array || isTimestampLike(child)) continue;
        if (Array.isArray(child) || isPlainObject(child)) {
          stack.push({ value: child, exit: false });
        }
      }
    }
  }
  return false;
}

function validateWrite(schema: StandardSchemaV1, data: DocumentData): DocumentData;
function validateWrite(schema: StandardSchemaV1, data: unknown, coerce: (value: unknown) => unknown): unknown;
function validateWrite(schema: StandardSchemaV1, data: unknown, coerce: (value: unknown) => unknown = applySchemaOutput): any {
  if (!containsSentinel(data)) {
    const result = safeValidateSchema(schema, data);
    if (!result.success) throw new SchemaValidationError(result.issues);
    return coerce(result.value);
  }

  const sentinels: Sentinel[] = [];
  const result = safeValidateSchema(schema, copyForValidation(data, sentinels));
  if (result.success) return restoreSentinels(result.value, sentinels, coerce);

  const nonSentinelIssues = result.issues.filter(issue => !sentinels.some(({ path }) => isAtOrBelow(issue, path)));
  if (nonSentinelIssues.length > 0 || sentinels.length === 0) {
    throw new SchemaValidationError(nonSentinelIssues.length > 0 ? nonSentinelIssues : result.issues);
  }

  // Standard Schema has no partial output, so retry with placeholders to keep the other fields' transforms.
  const attempts = sentinels.map(({ path, value }) => ({
    path, key: JSON.stringify(path), candidates: placeholdersFor(value), next: 0,
  }));
  const replacements = new Map<string, unknown>();
  let issues = result.issues;
  for (;;) {
    let advanced = false;
    for (const attempt of attempts) {
      if (attempt.next < attempt.candidates.length && issues.some(issue => isAtOrBelow(issue, attempt.path))) {
        replacements.set(attempt.key, attempt.candidates[attempt.next++]);
        advanced = true;
      }
    }
    if (!advanced) throw new SchemaValidationError(issues);
    const retry = safeValidateSchema(schema, copyForValidation(data, undefined, replacements));
    if (retry.success) return restoreSentinels(retry.value, sentinels, coerce);
    issues = retry.issues;
  }
}

const identity = (value: unknown): unknown => value;

function splitPath(path: string): string[] {
  return path.split('.');
}

function segmentsMatch(pattern: readonly string[], path: readonly string[]): boolean {
  // An empty segment is never a field name, so `*` does not match it.
  return path.every((segment, index) => pattern[index] === segment || (pattern[index] === '*' && segment !== ''));
}

function prefixIssues(issues: readonly StandardSchemaV1.Issue[], path: readonly string[]): StandardSchemaV1.Issue[] {
  return issues.map(issue => ({ ...issue, path: [...path, ...(issue.path ?? [])] }));
}

function isValueObject(value: unknown): value is DocumentData {
  return isPlainObject(value) && !isFieldValueSentinel(value) && !isTimestampLike(value);
}

function acceptsAny(schema: StandardSchemaV1, candidates: readonly unknown[]): StandardSchemaV1.Issue[] | undefined {
  let firstIssues: readonly StandardSchemaV1.Issue[] = [];
  for (let i = 0; i < candidates.length; i++) {
    const result = safeValidateSchema(schema, candidates[i]);
    if (result.success) return undefined;
    if (i === 0) firstIssues = result.issues;
  }
  return [...firstIssues];
}

const isRootIssue = (issue: StandardSchemaV1.Issue): boolean => issue.path === undefined || issue.path.length === 0;

// Library-neutral: zod says "Too small: expected array to have >=3 items", valibot "Invalid length: Expected >=3 ...".
const LENGTH_ISSUE = /too (?:small|big)|invalid length|at least|at most|[<>]=|\bitems?\b|\belements?\b/i;
const TYPE_ISSUE = /received array|invalid type|invalid input/i;

function isLengthIssue(issue: StandardSchemaV1.Issue): boolean {
  return isRootIssue(issue) && LENGTH_ISSUE.test(issue.message) && !TYPE_ISSUE.test(issue.message);
}

function arrayIssues(
  schema: StandardSchemaV1,
  sentinel: Extract<FieldValueSentinel, { readonly __odmFieldValue: 'arrayUnion' | 'arrayRemove' }>,
): StandardSchemaV1.Issue[] | undefined {
  const { elements } = sentinel;
  if (elements.length === 0) {
    // An empty change is valid whenever the schema accepts arrays at all; only length limits may object.
    const result = safeValidateSchema(schema, []);
    if (result.success || result.issues.every(isLengthIssue)) return undefined;
    return [...result.issues];
  }
  // Array-level limits concern the stored array, not the elements being added or removed.
  const issues = acceptsAny(schema, arrayCandidates(elements));
  if (issues === undefined) return undefined;
  if (sentinel.__odmFieldValue === 'arrayRemove' && issues.every(isRootIssue)) {
    // Removing cannot exceed a maximum length, so check each element on its own.
    const eachValid = elements.every(element =>
      acceptsAny(schema, arrayCandidates([element])) === undefined);
    if (eachValid) return undefined;
  }
  return issues;
}

/** Returns the issues that make `sentinel` invalid for `schema`, or `undefined` when it is acceptable. */
function sentinelIssues(schema: StandardSchemaV1, sentinel: FieldValueSentinel): StandardSchemaV1.Issue[] | undefined {
  switch (sentinel.__odmFieldValue) {
    case 'deleteField':
      return undefined;
    case 'increment':
      if (!Number.isFinite(sentinel.operand)) return [{ message: 'increment() operand must be a finite number' }];
      return acceptsAny(schema, placeholdersFor(sentinel));
    case 'serverTimestamp':
      return acceptsAny(schema, placeholdersFor(sentinel));
    case 'arrayUnion':
    case 'arrayRemove':
      return arrayIssues(schema, sentinel);
  }
}

function deletedPaths(value: unknown, prefix: SentinelPath = []): SentinelPath[] {
  if (isFieldValueSentinel(value)) return value.__odmFieldValue === 'deleteField' ? [prefix] : [];
  if (!isPlainObject(value) || isTimestampLike(value)) return [];
  return Object.entries(value).flatMap(([key, entry]) => deletedPaths(entry, [...prefix, key]));
}

function readPath(data: unknown, path: readonly string[]): { exists: boolean; value?: unknown } {
  let current = data;
  for (const key of path) {
    if (!isPlainObject(current) || !Object.hasOwn(current, key)) return { exists: false };
    current = current[key];
  }
  return { exists: true, value: current };
}

function writePath(data: DocumentData, path: readonly string[], value: unknown): DocumentData {
  const [key, ...rest] = path;
  if (key === undefined) return data;
  const next = rest.length === 0 ? value : writePath(data[key] as DocumentData, rest, value);
  if (data[key] === next) return data;
  const copy = { ...data };
  setOwnProperty(copy, key, next);
  return copy;
}

export class ConverterPipeline<TSchemas extends SchemaSet = SchemaSet> {
  private readonly excludedSet: ReadonlySet<string>;
  private readonly hasNestedExclusions: boolean;
  private readonly nestedPrefixes: ReadonlySet<string>;
  private readonly createdAtField: string;
  readonly updatedAtField: string;
  readonly deletedAtField: string | undefined;
  private readonly archivedAtField: string;
  private readonly timestampsEnabled: boolean;
  private readonly fieldSchemaEntries: readonly (readonly [string, readonly string[], StandardSchemaV1])[];
  private readonly wildcardCounts: ReadonlyMap<readonly string[], number>;

  get autoTimestamps(): boolean {
    return this.timestampsEnabled;
  }

  constructor(private readonly options: ConverterPipelineOptions<TSchemas> = {}) {
    assertSchemaVersion(options.schemaVersion, options.versionField);
    assertMigrations(options.migrations);
    this.deletedAtField = softDeleteField(options.softDelete);
    const { immutableFields = ['createdAt'], ignoreAttributesAtUpdate = [] } = options;
    const timestamps: TimestampOptions | undefined =
      typeof options.timestamps === 'boolean' ? { enabled: options.timestamps } : options.timestamps;
    const excludedSet = new Set([...immutableFields, ...ignoreAttributesAtUpdate]);
    if (options.injectId !== false) excludedSet.add('id');
    const nestedPrefixes = new Set<string>();
    let hasNestedExclusions = false;
    for (const field of excludedSet) {
      let dot = field.indexOf('.');
      if (dot !== -1) {
        hasNestedExclusions = true;
        while (dot !== -1) {
          nestedPrefixes.add(field.slice(0, dot));
          dot = field.indexOf('.', dot + 1);
        }
      }
    }
    this.fieldSchemaEntries = Object.entries(options.fieldSchemas ?? {}).map(([path, schema]) => [path, splitPath(path), schema]);
    this.wildcardCounts = new Map(this.fieldSchemaEntries.map(([, segments]) => [segments, segments.filter(segment => segment === '*').length]));
    this.excludedSet = excludedSet;
    this.hasNestedExclusions = hasNestedExclusions;
    this.nestedPrefixes = nestedPrefixes;
    this.timestampsEnabled = timestamps?.enabled !== false;
    this.createdAtField = timestamps?.createdAtField ?? 'createdAt';
    this.updatedAtField = timestamps?.updatedAtField ?? 'updatedAt';
    this.archivedAtField = timestamps?.archivedAtField ?? 'archivedAt';
  }

  fromFirestoreRaw(data: DocumentData): DocumentData {
    return data;
  }

  fromFirestoreGet(
    data: DocumentData,
    context: ReadContext,
    options?: { readonly validate?: boolean | undefined },
  ): DocumentData {
    const { schemaVersion, migrations } = this.options;
    const source = schemaVersion !== undefined || migrations?.length
      ? applyMigrations(data, this.options)
      : data;
    const initial = this.options.injectId === false ? { ...source } : { ...source, id: context.id };
    const readFiltered = this.options.readFilters?.reduce((value, filter) => filter(value, context), initial) ?? initial;
    const transformed = this.applyReadTransforms(readFiltered, context);
    const afterRead = this.options.hooks?.afterRead;
    const filtered = afterRead ? afterRead(transformed, context) : transformed;
    const schema = this.options.schemas?.get ?? this.options.schemas?.base;
    const shouldValidate = options?.validate ?? (this.options.validateOnGet !== false);
    if (!schema || !shouldValidate) return filtered;
    const validated = applySchemaOutput(validateSchema(schema, filtered));
    // Object schemas strip unknown keys, so restore the injected ID unless the schema produced one.
    if (this.options.injectId !== false && !Object.hasOwn(validated, 'id')) return { ...validated, id: context.id };
    return validated;
  }

  toFirestoreCreate(data: DocumentData, context: WriteContext): DocumentData {
    const filtered = this.applyWriteFilters(this.stripInjectedId(data), context);
    const createSchema = this.options.schemas?.create ?? this.options.schemas?.set ?? this.options.schemas?.base;
    const output = this.stripInjectedId(this.validateWrite(filtered, createSchema));
    const parentalIdField = this.options.parentalIdField ?? 'parentalId';
    return {
      ...output,
      ...(this.autoTimestamps ? { [this.createdAtField]: serverTimestamp() } : {}),
      ...this.updatedAt(),
      ...this.deletionStamp(output, filtered),
      ...this.versionStamp(),
      ...(parentalIdField !== false && context.parentId !== undefined &&
        !Object.hasOwn(filtered, parentalIdField) && !Object.hasOwn(output, parentalIdField)
        ? { [parentalIdField]: context.parentId }
        : {}),
    };
  }

  toFirestoreSet(
    data: DocumentData,
    context: WriteContext,
    options?: { merge?: boolean | undefined; mergeFields?: readonly string[] | undefined },
  ): DocumentData {
    const filtered = this.applyWriteFilters(data, context);
    const input = this.stripUpdateFields(filtered);
    if (options?.merge === true || options?.mergeFields !== undefined) {
      return { ...this.validateTouched(input, 'merge', options.mergeFields), ...this.updatedAt() };
    }
    const output = this.stripUpdateFields(this.validateWrite(input));
    return { ...output, ...this.updatedAt(), ...this.deletionStamp(output, filtered), ...this.versionStamp() };
  }

  toFirestoreUpdate(data: DocumentData, context: WriteContext): DocumentData {
    const filtered = this.applyWriteFilters(data, context);
    return { ...this.validateTouched(this.stripUpdateFields(filtered), 'update'), ...this.updatedAt() };
  }

  toFirestoreArchive(data: DocumentData, _context: WriteContext): DocumentData {
    const output = this.stripInjectedId(data);
    return {
      ...output,
      ...(this.autoTimestamps ? { [this.archivedAtField]: serverTimestamp() } : {}),
      ...this.updatedAt(),
    };
  }

  toFirestoreRestore(data: DocumentData, _context: WriteContext): DocumentData {
    const { [this.archivedAtField]: _archivedAt, ...output } = this.stripInjectedId(data);
    return { ...output, ...this.updatedAt() };
  }

  private stripInjectedId(data: DocumentData): DocumentData {
    if (this.options.injectId === false) return data;
    const { id: _id, ...output } = data;
    return output;
  }

  /** Runs the write filters, then the field transforms, then the hook matching the write mode. */
  private applyWriteFilters(data: DocumentData, context: WriteContext): DocumentData {
    const filtered = this.options.writeFilters?.reduce((value, filter) => filter(value, context), data) ?? data;
    const transformed = this.applyWriteTransforms(filtered, context);
    const hook = this.writeHook(context.mode);
    return hook ? hook(transformed, context) : transformed;
  }

  private writeHook(mode: WriteContext['mode']): WriteFilter | undefined {
    switch (mode) {
      case 'create': return this.options.hooks?.beforeCreate;
      case 'set': return this.options.hooks?.beforeSet;
      case 'update': return this.options.hooks?.beforeUpdate;
      default: return undefined;
    }
  }

  private applyReadTransforms(data: DocumentData, context: ReadContext): DocumentData {
    const transforms = this.options.transforms;
    if (!transforms) return data;
    let result: DocumentData | undefined;
    for (const [key, transform] of Object.entries(transforms)) {
      if (transform?.read === undefined || !Object.hasOwn(data, key) || data[key] === undefined) continue;
      result ??= { ...data };
      setOwnProperty(result, key, transform.read(data[key], context));
    }
    return result ?? data;
  }

  private applyWriteTransforms(data: DocumentData, context: WriteContext): DocumentData {
    const transforms = this.options.transforms;
    if (!transforms) return data;
    let result: DocumentData | undefined;
    for (const [key, transform] of Object.entries(transforms)) {
      if (transform?.write === undefined || !Object.hasOwn(data, key)) continue;
      const value = data[key];
      if (value === undefined || isFieldValueSentinel(value)) continue;
      result ??= { ...data };
      setOwnProperty(result, key, transform.write(value, context));
    }
    return result ?? data;
  }

  private validateWrite(
    data: DocumentData,
    schema: StandardSchemaV1 | undefined = this.options.schemas?.set ?? this.options.schemas?.base,
  ): DocumentData {
    return schema && this.options.validateOnWrite !== false ? validateWrite(schema, data) : data;
  }

  private findFieldSchema(path: readonly string[]): StandardSchemaV1 | undefined {
    let best: StandardSchemaV1 | undefined;
    let bestWildcards = Infinity;
    let bestFirstWildcard = -1;
    for (const [, segments, schema] of this.fieldSchemaEntries) {
      if (segments.length !== path.length || !segmentsMatch(segments, path)) continue;
      const wildcards = this.wildcardCounts.get(segments) ?? 0;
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

  private hasChildFieldSchema(path: readonly string[]): boolean {
    return this.fieldSchemaEntries.some(([, segments]) => segments.length > path.length && segmentsMatch(segments, path));
  }

  /**
   * Validates only the paths a partial write touches against `fieldSchemas`. Sentinels are kept as given,
   * validated values replace the input, and unmatched paths follow `unknownUpdatePath`.
   */
  private validateTouched(data: DocumentData, mode: 'update' | 'merge', mergeFields?: readonly string[]): DocumentData {
    if (this.options.fieldSchemas === undefined || this.options.validateOnWrite === false) return data;
    // A masked path was requested explicitly, so it is reported when unknown but never silently dropped.
    const unknownMode = mergeFields !== undefined && this.options.unknownUpdatePath === 'strip'
      ? 'allow'
      : this.options.unknownUpdatePath ?? 'allow';
    const unknown: string[] = [];

    const visit = (value: unknown, path: readonly string[], unknownOverride?: 'allow'): unknown => {
      if (this.deletedAtField !== undefined && path.join('.') === this.deletedAtField &&
          (value === null || (isFieldValueSentinel(value) && value.__odmFieldValue === 'serverTimestamp'))) {
        return value;
      }
      const mode_ = unknownOverride ?? unknownMode;
      const schema = this.findFieldSchema(path);
      if (isFieldValueSentinel(value)) {
        if (schema === undefined) return this.unknownPath(path, value, mode_, unknown);
        const issues = sentinelIssues(schema, value);
        if (issues !== undefined) throw new SchemaValidationError(prefixIssues(issues, path));
        return value;
      }
      if (isValueObject(value)) {
        const hasChildren = this.hasChildFieldSchema(path);
        // An empty map has no touched children, so it is validated as a whole or treated as an unknown path.
        const recurse = hasChildren && Object.keys(value).length > 0 &&
          (mode === 'merge' || schema === undefined);
        if (recurse) return visitEntries(value, path, unknownOverride);
        if (schema === undefined) return this.unknownPath(path, value, mode_, unknown);
      } else if (schema === undefined) {
        return this.unknownPath(path, value, mode_, unknown);
      }
      try {
        return validateWrite(schema!, value, identity);
      } catch (error) {
        if (error instanceof SchemaValidationError) {
          // Deleted keys are absent from the validated copy, so their missing-field issues do not count.
          const deleted = isValueObject(value) ? deletedPaths(value) : [];
          if (deleted.length > 0 && error.issues.every(issue => deleted.some(deletedPath => isAtOrBelow(issue, deletedPath)))) {
            // Still validate/transform the surviving siblings when child schemas exist.
            return this.hasChildFieldSchema(path) && Object.keys(value as object).length > 0
              ? visitEntries(value as DocumentData, path, 'allow')
              : value;
          }
          throw new SchemaValidationError(prefixIssues(error.issues, path), error.schemaName);
        }
        throw error;
      }
    };

    const visitEntries = (entries: DocumentData, prefix: readonly string[], unknownOverride?: 'allow'): DocumentData => {
      const result: DocumentData = {};
      let stripped = false;
      for (const [key, value] of Object.entries(entries)) {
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
        message: `Unknown update path: ${path}`,
        path: splitPath(path),
      })));
    }
    return output;
  }

  private unknownPath(path: readonly string[], value: unknown, mode: UnknownUpdatePathMode, unknown: string[]): unknown {
    if (mode === 'strip') return OMIT;
    if (mode === 'error') unknown.push(path.join('.'));
    return value;
  }

  isExcludedPath(path: string): boolean {
    if (this.excludedSet.has(path)) return true;
    let dot = path.indexOf('.');
    while (dot !== -1) {
      if (this.excludedSet.has(path.slice(0, dot))) return true;
      dot = path.indexOf('.', dot + 1);
    }
    return false;
  }

  private stripUpdateFields(data: DocumentData, prefix = ''): DocumentData {
    if (!this.hasNestedExclusions) {
      const keys = Object.keys(data);
      let result: DocumentData | undefined;
      for (let i = 0; i < keys.length; i++) {
        const key = keys[i]!;
        if (this.isExcludedPath(key)) {
          if (result === undefined) {
            result = {};
            for (let j = 0; j < i; j++) {
              const prevKey = keys[j]!;
              setOwnProperty(result, prevKey, data[prevKey]);
            }
          }
          continue;
        }
        if (result !== undefined) {
          setOwnProperty(result, key, data[key]);
        }
      }
      return result ?? data;
    }

    const keys = Object.keys(data);
    const result: DocumentData = {};
    for (let i = 0; i < keys.length; i++) {
      const key = keys[i]!;
      const path = prefix ? `${prefix}${key}` : key;
      if (this.isExcludedPath(path)) continue;
      const value = data[key];
      // Sentinels and timestamps can be plain objects, but they are values rather than maps.
      if (!isPlainObject(value) || isFieldValueSentinel(value) || isTimestampLike(value) || !this.nestedPrefixes.has(path)) {
        setOwnProperty(result, key, value);
        continue;
      }
      const nested = this.stripUpdateFields(value, `${path}.`);
      // Writing {} would overwrite the stored map, so drop a parent that stripping emptied.
      if (Object.keys(value).length > 0 && Object.keys(nested).length === 0) continue;
      setOwnProperty(result, key, nested);
    }
    return result;
  }

  private deletionStamp(output: DocumentData, filtered: DocumentData): DocumentData {
    const field = this.deletedAtField;
    if (field === undefined) return {};
    const value = Object.hasOwn(output, field) ? output[field]
      : Object.hasOwn(filtered, field) ? filtered[field] : undefined;
    return { [field]: value ?? null };
  }

  private versionStamp(): DocumentData {
    const { schemaVersion, versionField = 'schemaVersion' } = this.options;
    return schemaVersion === undefined ? {} : { [versionField]: schemaVersion };
  }

  private updatedAt(): DocumentData {
    return this.autoTimestamps ? { [this.updatedAtField]: serverTimestamp() } : {};
  }
}

export function createConverterPipeline<TSchemas extends SchemaSet = SchemaSet>(
  options?: ConverterPipelineOptions<TSchemas>,
): ConverterPipeline<TSchemas> {
  return new ConverterPipeline(options);
}

export const pipeline = /* @__PURE__ */ createConverterPipeline();
