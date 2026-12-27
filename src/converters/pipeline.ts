import { safeValidateSchema, SchemaValidationError, validateSchema } from '../schema/standard-schema';
import { isFieldValueSentinel, isTimestampLike, serverTimestamp } from '../types/firestore';
import type { FieldValueSentinel } from '../types/firestore';
import { isPlainObject } from '../types/plain-object';
import type { SchemaSet, StandardSchemaV1 } from '../types/schema';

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

export interface ConverterPipelineOptions<TSchemas extends SchemaSet = SchemaSet> {
  readonly schemas?: TSchemas | undefined;
  readonly readFilters?: readonly ReadFilter[] | undefined;
  readonly writeFilters?: readonly WriteFilter[] | undefined;
  readonly immutableFields?: readonly string[] | undefined;
  readonly ignoreAttributesAtUpdate?: readonly string[] | undefined;
  readonly injectId?: boolean | undefined;
  readonly timestamps?: {
    readonly enabled?: boolean;
    readonly createdAtField?: string;
    readonly updatedAtField?: string;
    readonly archivedAtField?: string;
  } | undefined;
  readonly parentalIdField?: string | false | undefined;
  readonly validateOnGet?: boolean | undefined;
  readonly validateOnWrite?: boolean | undefined;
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
      if (key === '__proto__') {
        Object.defineProperty(frame.target, key, { value: item, enumerable: true, writable: true, configurable: true });
      } else {
        frame.target[key] = item;
      }
    }
  }
  return result;
}

/** Stand-ins to try, in order, for a sentinel that the schema rejects. */
function placeholdersFor(sentinel: WriteTransform): readonly unknown[] {
  switch (sentinel.__odmFieldValue) {
    case 'increment':
      return [sentinel.operand, 0];
    case 'arrayUnion':
    case 'arrayRemove':
      return [copyForValidation(sentinel.elements)];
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

function restoreSentinels(output: unknown, sentinels: readonly Sentinel[]): DocumentData {
  return applySchemaOutput(sentinels.reduce<unknown>(
    (current, { path, value }) => restoreSentinel(current, path, value),
    applySchemaOutput(output),
  ));
}

function containsSentinel(value: unknown): boolean {
  if (isFieldValueSentinel(value)) return true;
  if (value instanceof Date || value instanceof Uint8Array || isTimestampLike(value)) return false;
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      if (containsSentinel(value[i])) return true;
    }
    return false;
  }
  if (!isPlainObject(value)) return false;
  const keys = Object.keys(value);
  for (let i = 0; i < keys.length; i++) {
    if (containsSentinel(value[keys[i]!])) return true;
  }
  return false;
}

function validateWrite(schema: StandardSchemaV1, data: DocumentData): DocumentData {
  if (!containsSentinel(data)) {
    const result = safeValidateSchema(schema, data);
    if (!result.success) throw new SchemaValidationError(result.issues);
    return applySchemaOutput(result.value);
  }

  const sentinels: Sentinel[] = [];
  const result = safeValidateSchema(schema, copyForValidation(data, sentinels));
  if (result.success) return restoreSentinels(result.value, sentinels);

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
    if (retry.success) return restoreSentinels(retry.value, sentinels);
    issues = retry.issues;
  }
}

export class ConverterPipeline<TSchemas extends SchemaSet = SchemaSet> {
  private readonly excludedSet: ReadonlySet<string>;
  private readonly hasNestedExclusions: boolean;
  private readonly nestedPrefixes: ReadonlySet<string>;
  private readonly createdAtField: string;
  readonly updatedAtField: string;
  private readonly archivedAtField: string;

  get autoTimestamps(): boolean {
    return this.options.timestamps?.enabled !== false;
  }

  constructor(private readonly options: ConverterPipelineOptions<TSchemas> = {}) {
    const { timestamps, immutableFields = ['createdAt'], ignoreAttributesAtUpdate = [] } = options;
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
    this.excludedSet = excludedSet;
    this.hasNestedExclusions = hasNestedExclusions;
    this.nestedPrefixes = nestedPrefixes;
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
    const initial = this.options.injectId === false ? { ...data } : { ...data, id: context.id };
    const filtered = this.options.readFilters?.reduce((value, filter) => filter(value, context), initial) ?? initial;
    const schema = this.options.schemas?.get ?? this.options.schemas?.base;
    const shouldValidate = options?.validate ?? (this.options.validateOnGet !== false);
    return schema && shouldValidate
      ? applySchemaOutput(validateSchema(schema, filtered))
      : filtered;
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
      ...(parentalIdField !== false && context.parentId !== undefined &&
        !Object.hasOwn(filtered, parentalIdField) && !Object.hasOwn(output, parentalIdField)
        ? { [parentalIdField]: context.parentId }
        : {}),
    };
  }

  toFirestoreSet(data: DocumentData, context: WriteContext, options?: { merge?: boolean }): DocumentData {
    const filtered = this.applyWriteFilters(data, context);
    const input = this.stripUpdateFields(filtered);
    return { ...(options?.merge ? input : this.stripUpdateFields(this.validateWrite(input))), ...this.updatedAt() };
  }

  toFirestoreUpdate(data: DocumentData, context: WriteContext): DocumentData {
    const filtered = this.applyWriteFilters(data, context);
    return { ...this.stripUpdateFields(filtered), ...this.updatedAt() };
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

  private applyWriteFilters(data: DocumentData, context: WriteContext): DocumentData {
    const filters = this.options.writeFilters;
    if (!filters || filters.length === 0) return data;
    return filters.reduce((value, filter) => filter(value, context), data);
  }

  private validateWrite(
    data: DocumentData,
    schema: StandardSchemaV1 | undefined = this.options.schemas?.set ?? this.options.schemas?.base,
  ): DocumentData {
    return schema && this.options.validateOnWrite !== false ? validateWrite(schema, data) : data;
  }

  private isExcludedPath(path: string): boolean {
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
              result[prevKey] = data[prevKey];
            }
          }
          continue;
        }
        if (result !== undefined) {
          result[key] = data[key];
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
        result[key] = value;
        continue;
      }
      const nested = this.stripUpdateFields(value, `${path}.`);
      // Writing {} would overwrite the stored map, so drop a parent that stripping emptied.
      if (Object.keys(value).length > 0 && Object.keys(nested).length === 0) continue;
      result[key] = nested;
    }
    return result;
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
