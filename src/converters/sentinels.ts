import { safeValidateSchema, SchemaValidationError } from '../schema/standard-schema';
import { isFieldValueSentinel, isTimestampLike } from '../types/firestore';
import type { FieldValueSentinel } from '../types/firestore';
import { isPlainObject, setOwnProperty } from '../types/plain-object';
import type { StandardSchemaV1 } from '../types/schema';

export type DocumentData = Record<string, unknown>;
export type SentinelPath = readonly (string | number)[];
export type WriteTransform = Exclude<FieldValueSentinel, { readonly __odmFieldValue: 'deleteField' }>;
export type Sentinel = { readonly path: SentinelPath; readonly value: WriteTransform };
export type DeleteSentinel = {
  readonly path: SentinelPath;
  readonly value: Extract<FieldValueSentinel, { readonly __odmFieldValue: 'deleteField' }>;
};

export interface ValidateWriteOptions {
  readonly preserveDeletes?: boolean | undefined;
}

export const OMIT = /* @__PURE__ */ Symbol('omit');

type CopyFrame = {
  readonly source: object;
  readonly key: string | number | undefined;
  readonly trackSentinels: boolean;
  readonly inArray: boolean;
  index: number;
} & (
  | { readonly kind: 'array'; readonly values: unknown[]; readonly target: unknown[] }
  | { readonly kind: 'object'; readonly values: [string, unknown][]; readonly target: DocumentData }
);

export function applySchemaOutput(value: unknown): DocumentData {
  if (!isPlainObject(value)) throw new TypeError('A Firestore document schema must return an object');
  return value;
}

export function copyForValidation(
  value: unknown,
  sentinels?: Sentinel[],
  deletes?: DeleteSentinel[],
): unknown {
  const stack: CopyFrame[] = [];
  const ancestors = new WeakSet<object>();

  function copy(entry: unknown, key: string | number | undefined, trackSentinels: boolean, inArray: boolean): unknown {
    const sentinel = key !== undefined && trackSentinels && isFieldValueSentinel(entry);
    if (sentinel) {
      // Full writes validate deletions as missing fields; partial writes can record them for reattachment.
      if (entry.__odmFieldValue === 'deleteField') {
        if (inArray) throw new TypeError('deleteField() cannot be used inside an array');
        if (deletes !== undefined) {
          const path = new Array<string | number>(stack.length);
          for (let i = 1; i < stack.length; i++) path[i - 1] = stack[i]!.key!;
          path[stack.length - 1] = key;
          deletes.push({ path, value: entry });
        }
        return OMIT;
      }
      const path = new Array<string | number>(stack.length);
      for (let i = 1; i < stack.length; i++) path[i - 1] = stack[i]!.key!;
      path[stack.length - 1] = key;
      sentinels?.push({ path, value: entry });
      // A sentinel's payload is copied without collecting nested sentinels.
      trackSentinels = false;
    }
    if (entry instanceof Date) return new Date(entry.getTime());
    if (entry instanceof Uint8Array) {
      return typeof Buffer !== 'undefined' && Buffer.isBuffer(entry)
        ? Buffer.from(entry)
        : new Uint8Array(entry);
    }
    if (isTimestampLike(entry)) return entry;
    if (!Array.isArray(entry) && !isPlainObject(entry)) return entry;
    if (ancestors.has(entry)) throw new RangeError('Cannot copy a circular value for validation');
    ancestors.add(entry);
    if (Array.isArray(entry)) {
      const target = new Array<unknown>(entry.length);
      stack.push({ kind: 'array', source: entry, values: entry, target, key, trackSentinels, inArray: true, index: 0 });
      return target;
    }

    const target: DocumentData = sentinel ? { ...entry } : {};
    stack.push({ kind: 'object', source: entry, values: Object.entries(entry), target, key, trackSentinels, inArray, index: 0 });
    return target;
  }

  const result = copy(value, undefined, sentinels !== undefined, false);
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
        const raw = frame.values[index];
        frame.target[index] = copy(raw, index, frame.trackSentinels, true);
      }
    } else {
      const [key, entry] = frame.values[index]!;
      const item = copy(entry, key, frame.trackSentinels, frame.inArray);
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
export function arrayCandidates(elements: readonly unknown[]): unknown[][] {
  if (elements.length === 0) return [[]];
  return [[...elements], ...ARRAY_PAD_SIZES.filter(size => size > elements.length).map(size => paddedArray(elements, size))];
}

/** Stand-ins to try, in order, for a sentinel that the schema rejects. */
export function placeholdersFor(sentinel: WriteTransform): readonly unknown[] {
  switch (sentinel.__odmFieldValue) {
    case 'increment':
      // A non-finite operand is never storable, so it gets no stand-in.
      if (!Number.isFinite(sentinel.operand)) return [];
      // Preserve integrality: never fall back from a float operand to integer 1/0.
      return Number.isInteger(sentinel.operand)
        ? [sentinel.operand, 1, 0]
        : sentinel.operand < 0
          ? [sentinel.operand, Math.abs(sentinel.operand)]
          : [sentinel.operand];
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
    case 'vector': {
      if (!isValidVector(sentinel.values)) return [];
      // Only a vector value is offered: a schema expecting a plain array must not accept a stored vector.
      const values = [...sentinel.values];
      return [{
        toArray: () => [...values],
        isEqual: (other: { toArray(): number[] }) => {
          const next = other.toArray();
          return next.length === values.length && values.every((value, index) => value === next[index]);
        },
      }];
    }
  }
}

function isValidVector(values: readonly unknown[]): boolean {
  // Array.from turns holes into undefined so that sparse vectors are rejected.
  return values.length > 0 && Array.from(values).every(value => Number.isFinite(value));
}

const INVALID_VECTOR_MESSAGE = 'vectorValue() requires a non-empty array of finite numbers';

/** Shallowly clone only the nodes along `path` to substitute a sentinel placeholder without re-cloning the document. */
function replaceAtPath(root: unknown, path: SentinelPath, value: unknown): unknown {
  const [key, ...rest] = path;
  if (key === undefined) return value;
  if (typeof key === 'number') {
    if (!Array.isArray(root) || !Object.hasOwn(root, key)) return root;
    const next = replaceAtPath(root[key], rest, value);
    if (next === root[key]) return root;
    const copy = root.slice();
    copy[key] = next;
    return copy;
  }
  if (!isPlainObject(root) || !Object.hasOwn(root, key)) return root;
  const previous = root[key];
  const next = replaceAtPath(previous, rest, value);
  if (next === previous) return root;
  const copy = { ...root };
  setOwnProperty(copy, key, next);
  return copy;
}

export function restoreSentinel(output: unknown, path: SentinelPath, value: FieldValueSentinel): unknown {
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

export function isAtOrBelow({ path: issuePath }: StandardSchemaV1.Issue, path: SentinelPath): boolean {
  return issuePath !== undefined && issuePath.length >= path.length && path.every((key, index) => {
    const segment = issuePath[index];
    return key === (segment !== null && typeof segment === 'object' ? segment.key : segment);
  });
}

function restoreDeleteSentinel(output: unknown, path: SentinelPath, value: FieldValueSentinel): unknown {
  const [key, ...rest] = path;
  if (key === undefined) return value;
  if (typeof key === 'number') {
    if (!Array.isArray(output) || !Object.hasOwn(output, key)) return output;
    const next = restoreDeleteSentinel(output[key], rest, value);
    if (next === output[key]) return output;
    const array = output.slice();
    array[key] = next;
    return array;
  }
  if (!isPlainObject(output)) return output;
  if (rest.length === 0) {
    if (Object.hasOwn(output, key) && output[key] === value) return output;
    const copy = { ...output };
    setOwnProperty(copy, key, value);
    return copy;
  }
  if (!Object.hasOwn(output, key)) return output;
  const previous = output[key];
  const next = restoreDeleteSentinel(previous, rest, value);
  if (next === previous) return output;
  const copy = { ...output };
  setOwnProperty(copy, key, next);
  return copy;
}

export function restoreSentinels(
  output: unknown,
  sentinels: readonly Sentinel[],
  coerce: (value: unknown) => unknown = applySchemaOutput,
  deletes: readonly DeleteSentinel[] = [],
): any {
  const withSentinels = sentinels.reduce<unknown>(
    (current, { path, value }) => restoreSentinel(current, path, value),
    coerce(output),
  );
  const withDeletes = deletes.reduce<unknown>(
    (current, { path, value }) => restoreDeleteSentinel(current, path, value),
    withSentinels,
  );
  return coerce(withDeletes);
}

export function containsSentinel(root: unknown): boolean {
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

function findInvalidSentinelIssue(
  value: unknown,
  path: SentinelPath,
  inArrayOp: boolean,
): StandardSchemaV1.Issue | undefined {
  if (isFieldValueSentinel(value)) {
    if (inArrayOp) {
      return {
        message: `${value.__odmFieldValue}() cannot be nested inside arrayUnion()/arrayRemove()`,
        path: [...path],
      };
    }
    if (value.__odmFieldValue === 'increment') {
      if (!Number.isFinite(value.operand)) {
        return { message: 'increment() operand must be a finite number', path: [...path] };
      }
      return undefined;
    }
    if (value.__odmFieldValue === 'vector') {
      return isValidVector(value.values) ? undefined : { message: INVALID_VECTOR_MESSAGE, path: [...path] };
    }
    if (value.__odmFieldValue === 'arrayUnion' || value.__odmFieldValue === 'arrayRemove') {
      for (let i = 0; i < value.elements.length; i++) {
        const issue = findInvalidSentinelIssue(value.elements[i], [...path, i], true);
        if (issue !== undefined) return issue;
      }
    }
    return undefined;
  }
  if (!inArrayOp) return undefined;
  if (value instanceof Date || value instanceof Uint8Array || isTimestampLike(value)) return undefined;
  if (!Array.isArray(value) && !isPlainObject(value)) return undefined;

  const ancestors = new WeakSet<object>();
  const visited = new WeakSet<object>();
  const stack: Array<{ node: object; path: SentinelPath; exit: boolean }> = [{ node: value, path, exit: false }];

  while (stack.length > 0) {
    const frame = stack.pop()!;
    if (frame.exit) {
      ancestors.delete(frame.node);
      visited.add(frame.node);
      continue;
    }
    if (visited.has(frame.node)) continue;
    if (ancestors.has(frame.node)) {
      throw new RangeError('Cannot copy a circular value for validation');
    }
    ancestors.add(frame.node);
    stack.push({ node: frame.node, path: frame.path, exit: true });

    if (Array.isArray(frame.node)) {
      for (let i = frame.node.length - 1; i >= 0; i--) {
        const child = frame.node[i];
        const childPath = [...frame.path, i];
        if (isFieldValueSentinel(child)) {
          return {
            message: `${child.__odmFieldValue}() cannot be nested inside arrayUnion()/arrayRemove()`,
            path: childPath,
          };
        }
        if (child instanceof Date || child instanceof Uint8Array || isTimestampLike(child)) continue;
        if (Array.isArray(child) || isPlainObject(child)) {
          stack.push({ node: child, path: childPath, exit: false });
        }
      }
    } else {
      const keys = Object.keys(frame.node);
      for (let i = keys.length - 1; i >= 0; i--) {
        const key = keys[i]!;
        const child = (frame.node as DocumentData)[key];
        const childPath = [...frame.path, key];
        if (isFieldValueSentinel(child)) {
          return {
            message: `${child.__odmFieldValue}() cannot be nested inside arrayUnion()/arrayRemove()`,
            path: childPath,
          };
        }
        if (child instanceof Date || child instanceof Uint8Array || isTimestampLike(child)) continue;
        if (Array.isArray(child) || isPlainObject(child)) {
          stack.push({ node: child, path: childPath, exit: false });
        }
      }
    }
  }
  return undefined;
}

export function validateWrite(schema: StandardSchemaV1, data: DocumentData): DocumentData;
export function validateWrite(
  schema: StandardSchemaV1,
  data: unknown,
  coerce: (value: unknown) => unknown,
  options?: ValidateWriteOptions,
): unknown;
export function validateWrite(
  schema: StandardSchemaV1,
  data: unknown,
  coerce: (value: unknown) => unknown = applySchemaOutput,
  options?: ValidateWriteOptions,
): any {
  if (!containsSentinel(data)) {
    const result = safeValidateSchema(schema, data);
    if (!result.success) throw new SchemaValidationError(result.issues);
    return coerce(result.value);
  }

  if (isFieldValueSentinel(data)) {
    const issues = sentinelIssues(schema, data);
    if (issues !== undefined) throw new SchemaValidationError(issues);
    return data;
  }

  const sentinels: Sentinel[] = [];
  const deletes = options?.preserveDeletes ? ([] as DeleteSentinel[]) : undefined;
  const baseCopy = copyForValidation(data, sentinels, deletes);
  for (const { path, value: sentinel } of sentinels) {
    const invalid = findInvalidSentinelIssue(sentinel, path, false);
    if (invalid !== undefined) throw new SchemaValidationError([invalid]);
  }

  const result = safeValidateSchema(schema, baseCopy);
  if (result.success) return restoreSentinels(result.value, sentinels, coerce, deletes);

  const nonSentinelIssues = result.issues.filter(issue => !sentinels.some(({ path }) => isAtOrBelow(issue, path)));
  if (nonSentinelIssues.length > 0 || sentinels.length === 0) {
    throw new SchemaValidationError(nonSentinelIssues.length > 0 ? nonSentinelIssues : result.issues);
  }

  // Standard Schema has no partial output, so retry with placeholders along sentinel paths only.
  const attempts = sentinels.map(({ path, value }) => ({
    path, value, candidates: placeholdersFor(value), next: 0,
  }));
  let candidate = baseCopy;
  let issues = result.issues;
  for (;;) {
    let advanced = false;
    for (const attempt of attempts) {
      if (attempt.next < attempt.candidates.length && issues.some(issue => isAtOrBelow(issue, attempt.path))) {
        candidate = replaceAtPath(candidate, attempt.path, attempt.candidates[attempt.next++]);
        advanced = true;
      }
    }
    if (!advanced) break;
    const retry = safeValidateSchema(schema, candidate);
    if (retry.success) return restoreSentinels(retry.value, sentinels, coerce, deletes);
    issues = retry.issues;
  }

  // Apply shared array fallback checks for empty arrayUnion()/arrayRemove() and arrayRemove() with max-length schemas.
  const fallbackReplacements = new Map<number, unknown[]>();
  const satisfiedByFallback = new Set<number>();
  const testAtPath = (path: SentinelPath, value: unknown[]): readonly StandardSchemaV1.Issue[] | undefined => {
    const nextDoc = replaceAtPath(candidate, path, value);
    const res = safeValidateSchema(schema, nextDoc);
    if (res.success) return undefined;
    const ownIssues = res.issues.filter(issue => isAtOrBelow(issue, path));
    return ownIssues.length === 0 ? undefined : ownIssues;
  };

  for (let i = 0; i < attempts.length; i++) {
    const attempt = attempts[i]!;
    if (attempt.value.__odmFieldValue !== 'arrayUnion' && attempt.value.__odmFieldValue !== 'arrayRemove') continue;
    const pathIssues = issues.filter(issue => isAtOrBelow(issue, attempt.path));
    if (pathIssues.length === 0) continue;

    if (attempt.value.__odmFieldValue === 'arrayUnion' && attempt.value.elements.length > 0) {
      const exact = extractMinLength(getSchemaAtPath(schema, attempt.path));
      if (exact !== undefined && exact > attempt.value.elements.length) {
        const padded = paddedArray(attempt.value.elements.map(el => copyForValidation(el)), exact);
        if (testAtPath(attempt.path, padded) === undefined) {
          satisfiedByFallback.add(i);
          fallbackReplacements.set(i, padded);
        }
      }
    } else if (attempt.value.elements.length === 0) {
      const fieldSchema = getSchemaAtPath(schema, attempt.path);
      const probeResult = findEmptyArrayFallback(cand => testAtPath(attempt.path, cand), attempt.path, fieldSchema);
      if (probeResult.accepted && probeResult.replacement !== undefined) {
        satisfiedByFallback.add(i);
        fallbackReplacements.set(i, probeResult.replacement);
      }
    } else if (
      attempt.value.__odmFieldValue === 'arrayRemove' &&
      pathIssues.every(issue => isExactPathIssue(issue, attempt.path))
    ) {
      const removeResult = findArrayRemoveFallback(attempt.value.elements, cand => testAtPath(attempt.path, cand), getSchemaAtPath(schema, attempt.path));
      if (removeResult.accepted && removeResult.replacement !== undefined) {
        satisfiedByFallback.add(i);
        fallbackReplacements.set(i, removeResult.replacement);
      }
    }
  }

  const remainingIssues = issues.filter(issue =>
    !attempts.some((attempt, i) => satisfiedByFallback.has(i) && isAtOrBelow(issue, attempt.path)));
  if (satisfiedByFallback.size > 0 && remainingIssues.length === 0) {
    let finalCandidate = candidate;
    for (const i of satisfiedByFallback) {
      const replacement = fallbackReplacements.get(i);
      if (replacement === undefined) {
        // Never skip full-schema validation when no concrete replacement satisfied the field.
        throw new SchemaValidationError(issues);
      }
      finalCandidate = replaceAtPath(finalCandidate, attempts[i]!.path, replacement);
    }
    const finalResult = safeValidateSchema(schema, finalCandidate);
    if (finalResult.success) return restoreSentinels(finalResult.value, sentinels, coerce, deletes);
    throw new SchemaValidationError(finalResult.issues);
  }
  throw new SchemaValidationError(issues);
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

function hasIndexIssueBelow(issue: StandardSchemaV1.Issue, path: SentinelPath): boolean {
  if (issue.path === undefined || issue.path.length <= path.length) return false;
  if (!isAtOrBelow(issue, path)) return false;
  const segment = issue.path[path.length];
  const key = segment !== null && typeof segment === 'object' ? segment.key : segment;
  return typeof key === 'number';
}

function isExactPathIssue(issue: StandardSchemaV1.Issue, path: SentinelPath): boolean {
  if (issue.path === undefined) return path.length === 0;
  return issue.path.length === path.length && isAtOrBelow(issue, path);
}

const EMPTY_ARRAY_PROBES: readonly unknown[] = [
  'a',
  '',
  'a@b.co',
  'https://a.co',
  '00000000-0000-4000-8000-000000000000',
  1,
  0,
  true,
  null,
  {},
  [],
  new Date(0),
];

const ZOD_V3_TYPE_MAP: Readonly<Record<string, string>> = {
  ZodObject: 'object',
  ZodOptional: 'optional',
  ZodNullable: 'nullable',
  ZodDefault: 'default',
  ZodCatch: 'catch',
  ZodReadonly: 'readonly',
  ZodEffects: 'effects',
  ZodPipeline: 'pipe',
  ZodEnum: 'enum',
  ZodNativeEnum: 'enum',
  ZodLiteral: 'literal',
  ZodUnion: 'union',
  ZodDiscriminatedUnion: 'union',
  ZodRecord: 'record',
  ZodArray: 'array',
  ZodTuple: 'tuple',
  ZodString: 'string',
  ZodNumber: 'number',
  ZodBoolean: 'boolean',
  ZodNull: 'null',
  ZodDate: 'date',
};

interface IntrospectableSchema {
  readonly def?: Record<string, unknown>;
  readonly _def?: Record<string, unknown>;
  readonly _zod?: { readonly def?: Record<string, unknown> };
  readonly shape?: unknown;
  readonly entries?: unknown;
  readonly type?: unknown;
  readonly element?: unknown;
  readonly item?: unknown;
  readonly items?: unknown;
  readonly options?: unknown;
  readonly literal?: unknown;
  readonly wrapped?: unknown;
  readonly pipe?: unknown;
  readonly format?: unknown;
  readonly minLength?: unknown;
  readonly minValue?: unknown;
  readonly defaultValue?: unknown;
}

export function getSchemaDef(schema: unknown): Record<string, unknown> | undefined {
  if (typeof schema !== 'object' || schema === null) return undefined;
  const s = schema as IntrospectableSchema;
  if (isPlainObject(s.def)) return s.def;
  if (isPlainObject(s._zod?.def)) return s._zod.def;
  if (isPlainObject(s._def)) return s._def;
  return undefined;
}

export function getDefType(def: Record<string, unknown> | undefined): string | undefined {
  if (def === undefined) return undefined;
  if (typeof def.type === 'string') return def.type;
  if (typeof def.typeName === 'string') return ZOD_V3_TYPE_MAP[def.typeName];
  return undefined;
}

export function resolveDefShape(def: Record<string, unknown> | undefined): Record<string, unknown> | undefined {
  if (def === undefined) return undefined;
  if (isPlainObject(def.shape)) return def.shape;
  if (def.typeName === 'ZodObject' && typeof def.shape === 'function') {
    const resolved = (def.shape as () => unknown)();
    if (isPlainObject(resolved)) return resolved;
  }
  return undefined;
}

export function getEnumValues(entries: object): unknown[] {
  const record = entries as Record<string, unknown>;
  const values: unknown[] = [];
  for (const [key, value] of Object.entries(record)) {
    // TypeScript numeric enums emit reverse-mapping string keys (e.g. '0': 'Low' alongside Low: 0).
    if (
      typeof value === 'string' &&
      Object.hasOwn(record, value) &&
      typeof record[value] === 'number' &&
      String(record[value]) === key
    ) {
      continue;
    }
    if (!values.some(item => Object.is(item, value))) values.push(value);
  }
  return values;
}

export function unwrapSchema(schema: unknown, seen = new Set<object>()): unknown {
  let current = schema;
  while (typeof current === 'object' && current !== null && !seen.has(current)) {
    seen.add(current);
    const s = current as IntrospectableSchema;
    const def = getSchemaDef(current);
    const defType = getDefType(def);
    if (
      (defType === 'optional' || defType === 'nullable' || defType === 'nonoptional' ||
        defType === 'default' || defType === 'prefault' || defType === 'catch' || defType === 'readonly') &&
      def?.innerType !== undefined
    ) {
      current = def.innerType;
      continue;
    }
    if (defType === 'effects' && def?.schema !== undefined) {
      current = def.schema;
      continue;
    }
    if (defType === 'pipe' && def?.in !== undefined) {
      current = def.in;
      continue;
    }
    if (
      (s.type === 'optional' || s.type === 'nullable' || s.type === 'nullish' ||
        s.type === 'undefinedable' || s.type === 'exact_optional' ||
        s.type === 'non_optional' || s.type === 'non_nullable' || s.type === 'non_nullish') &&
      s.wrapped !== undefined
    ) {
      current = s.wrapped;
      continue;
    }
    if (Array.isArray(s.pipe) && s.pipe.length > 0 && s.pipe[0] !== current) {
      current = s.pipe[0];
      continue;
    }
    break;
  }
  return current;
}

export function getSchemaObjectShape(schema: unknown): Record<string, unknown> | undefined {
  const unwrapped = unwrapSchema(schema);
  if (typeof unwrapped !== 'object' || unwrapped === null) return undefined;
  const s = unwrapped as IntrospectableSchema;
  const def = getSchemaDef(unwrapped);
  if (isPlainObject(s.shape)) return s.shape;
  const defShape = resolveDefShape(def);
  if (defShape !== undefined) return defShape;
  if (isPlainObject(s.entries) && s.type !== 'enum' && getDefType(def) !== 'enum') return s.entries;
  return undefined;
}

export function isStrictObjectSchema(schema: unknown): boolean {
  const unwrapped = unwrapSchema(schema);
  if (typeof unwrapped !== 'object' || unwrapped === null) return false;
  const s = unwrapped as IntrospectableSchema;
  const def = getSchemaDef(unwrapped);
  const type = getDefType(def) ?? (typeof s.type === 'string' ? s.type : undefined);
  if (type === 'strict_object') return true;
  if (def?.unknownKeys === 'strict') return true;
  if (def?.catchall !== undefined) {
    const catchallType = getDefType(getSchemaDef(def.catchall));
    if (catchallType === 'never') return true;
  }
  return false;
}

function getSchemaAtPath(schema: unknown, path: SentinelPath): unknown {
  let current = schema;
  for (const segment of path) {
    const unwrapped = unwrapSchema(current);
    if (typeof unwrapped !== 'object' || unwrapped === null) return undefined;
    const s = unwrapped as IntrospectableSchema;
    const def = getSchemaDef(unwrapped);
    if (typeof segment === 'number') {
      const items = Array.isArray(def?.items) ? def.items : Array.isArray(s.items) ? s.items : undefined;
      if (items !== undefined && segment >= 0 && segment < items.length) {
        current = items[segment];
        continue;
      }
      const element = s.element ?? def?.element ?? s.item ?? (def?.typeName === 'ZodArray' ? def.type : undefined);
      if (element !== undefined) {
        current = element;
        continue;
      }
      return undefined;
    }
    const shape = getSchemaObjectShape(unwrapped);
    if (shape && Object.hasOwn(shape, segment)) {
      current = shape[segment];
      continue;
    }
    return undefined;
  }
  return current;
}

function sampleCharFromClass(classBody: string): string {
  let negated = false;
  let i = 0;
  if (classBody[0] === '^') {
    negated = true;
    i = 1;
  }
  const excluded = new Set<number>();
  const pickFirstAllowed = (): string => {
    for (let code = 97; code <= 122; code++) if (!excluded.has(code)) return String.fromCharCode(code);
    for (let code = 65; code <= 90; code++) if (!excluded.has(code)) return String.fromCharCode(code);
    for (let code = 48; code <= 57; code++) if (!excluded.has(code)) return String.fromCharCode(code);
    for (let code = 33; code <= 126; code++) if (!excluded.has(code)) return String.fromCharCode(code);
    return 'a';
  };
  const readEscaped = (): { char: string; chars?: number[] } => {
    const next = classBody[i++] ?? '';
    switch (next) {
      case 'd': return { char: '0', chars: [48, 49, 50, 51, 52, 53, 54, 55, 56, 57] };
      case 'w': return { char: 'a', chars: [97, 98, 99, 65, 48, 95] };
      case 's': return { char: ' ', chars: [32, 9, 10, 13] };
      case 'n': return { char: '\n' };
      case 'r': return { char: '\r' };
      case 't': return { char: '\t' };
      default: return { char: next };
    }
  };
  let firstCandidate: string | undefined;
  while (i < classBody.length) {
    let ch: string;
    if (classBody[i] === '\\') {
      i++;
      const esc = readEscaped();
      if (negated) {
        if (esc.chars) for (const c of esc.chars) excluded.add(c);
        else excluded.add(esc.char.charCodeAt(0));
        continue;
      }
      if (firstCandidate === undefined) firstCandidate = esc.char;
      continue;
    }
    ch = classBody[i++]!;
    if (i + 1 < classBody.length && classBody[i] === '-' && classBody[i + 1] !== ']') {
      i++;
      const endChar = classBody[i] === '\\' ? (i++, readEscaped().char) : classBody[i++]!;
      const startCode = ch.charCodeAt(0);
      const endCode = endChar.charCodeAt(0);
      if (negated) {
        for (let c = startCode; c <= Math.min(endCode, startCode + 128); c++) excluded.add(c);
      } else if (firstCandidate === undefined) {
        firstCandidate = ch;
      }
    } else if (negated) {
      excluded.add(ch.charCodeAt(0));
    } else if (firstCandidate === undefined) {
      firstCandidate = ch;
    }
  }
  return negated ? pickFirstAllowed() : (firstCandidate ?? 'a');
}

function sampleFromRegex(pattern: RegExp, minLen = 1, maxLen?: number): string | undefined {
  const source = pattern.source;
  if (source.length > 256) return undefined;
  const tester = pattern.global || pattern.sticky
    ? new RegExp(pattern.source, pattern.flags.replace(/[gy]/g, ''))
    : pattern;
  type Segment = { readonly unit: string; readonly min: number; readonly max: number; count: number };
  const expand = (segments: Segment[], targetMin: number): string | undefined => {
    let total = 0;
    for (const seg of segments) total += seg.unit.length * seg.count;
    if (maxLen !== undefined && total > maxLen) return undefined;
    if (total < targetMin && targetMin <= 256) {
      const cap = maxLen !== undefined ? Math.min(256, maxLen) : 256;
      for (const seg of segments) {
        if (total >= targetMin) break;
        if (seg.unit.length === 0 || seg.count >= seg.max) continue;
        const needed = Math.ceil((targetMin - total) / seg.unit.length);
        const room = Math.floor((cap - total) / seg.unit.length);
        const add = Math.min(seg.max - seg.count, needed, room);
        if (add > 0) {
          seg.count += add;
          total += add * seg.unit.length;
        }
      }
    }
    return segments.map(seg => seg.unit.repeat(seg.count)).join('');
  };
  const parse = (start: number, end: number, depth: number, collect?: Segment[]): string | undefined => {
    if (depth > 8) return undefined;
    // Split top-level alternation `a|b` and try the first branch that matches.
    let parenDepth = 0;
    let inClass = false;
    let altStart = start;
    let fallback: string | undefined;
    let fallbackSegments: Segment[] | undefined;
    for (let i = start; i <= end; i++) {
      const atEnd = i === end;
      const ch = atEnd ? '' : source[i]!;
      if (!atEnd && ch === '\\') { i++; continue; }
      if (!atEnd && inClass) { if (ch === ']') inClass = false; continue; }
      if (!atEnd && ch === '[') { inClass = true; continue; }
      if (!atEnd && ch === '(') { parenDepth++; continue; }
      if (!atEnd && ch === ')') { parenDepth--; continue; }
      if ((atEnd && altStart > start) || (ch === '|' && parenDepth === 0)) {
        const branchSegments: Segment[] | undefined = collect ? [] : undefined;
        const branch = parse(altStart, i, depth + 1, branchSegments);
        if (branch !== undefined) {
          if (!collect) return branch;
          const expanded = expand(branchSegments!, minLen);
          if (expanded !== undefined && expanded.length >= minLen && (maxLen === undefined || expanded.length <= maxLen)) {
            collect.push(...branchSegments!);
            return expanded;
          }
          if (fallback === undefined) {
            fallback = branch;
            fallbackSegments = branchSegments;
          }
        }
        altStart = i + 1;
      }
    }
    if (altStart > start) {
      if (collect && fallbackSegments !== undefined) collect.push(...fallbackSegments);
      return fallback;
    }
    let out = '';
    let i = altStart;
    while (i < end) {
      const ch = source[i]!;
      if (ch === '^' || ch === '$') { i++; continue; }
      let atom: string | undefined;
      if (ch === '\\') {
        i++;
        if (i >= end) return undefined;
        const esc = source[i++]!;
        switch (esc) {
          case 'd': atom = '0'; break;
          case 'w': atom = 'a'; break;
          case 's': atom = ' '; break;
          case 'b': case 'B': atom = ''; break;
          case 'n': atom = '\n'; break;
          case 'r': atom = '\r'; break;
          case 't': atom = '\t'; break;
          case 'D': case 'W': case 'S': atom = esc === 'D' ? 'a' : esc === 'W' ? '-' : 'a'; break;
          default: atom = esc; break;
        }
      } else if (ch === '[') {
        const close = (() => {
          let j = i + 1;
          if (j < end && source[j] === '^') j++;
          if (j < end && source[j] === ']') j++;
          while (j < end) {
            if (source[j] === '\\') { j += 2; continue; }
            if (source[j] === ']') return j;
            j++;
          }
          return -1;
        })();
        if (close === -1) return undefined;
        atom = sampleCharFromClass(source.slice(i + 1, close));
        i = close + 1;
      } else if (ch === '(') {
        let pDepth = 1;
        let cls = false;
        let j = i + 1;
        while (j < end && pDepth > 0) {
          const c = source[j]!;
          if (c === '\\') { j += 2; continue; }
          if (cls) { if (c === ']') cls = false; j++; continue; }
          if (c === '[') { cls = true; j++; continue; }
          if (c === '(') pDepth++;
          else if (c === ')') pDepth--;
          j++;
        }
        if (pDepth !== 0) return undefined;
        let groupStart = i + 1;
        const groupEnd = j - 1;
        if (source.startsWith('?:', groupStart)) groupStart += 2;
        else if (source.startsWith('?<', groupStart) && source[groupStart + 2] !== '=' && source[groupStart + 2] !== '!') {
          const gt = source.indexOf('>', groupStart + 2);
          if (gt !== -1 && gt < groupEnd) groupStart = gt + 1;
        } else if (source[groupStart] === '?') {
          // Skip lookahead/lookbehind assertions.
          i = j;
          continue;
        }
        atom = parse(groupStart, groupEnd, depth + 1);
        i = j;
      } else if (ch === '.') {
        atom = 'a';
        i++;
      } else {
        atom = ch;
        i++;
      }
      if (atom === undefined) return undefined;
      let minRepeat = 1;
      let maxRepeat = 1;
      if (i < end) {
        const q = source[i]!;
        if (q === '*') { minRepeat = 0; maxRepeat = 256; i++; }
        else if (q === '+') { minRepeat = 1; maxRepeat = 256; i++; }
        else if (q === '?') { minRepeat = 0; maxRepeat = 1; i++; }
        else if (q === '{') {
          const braceEnd = source.indexOf('}', i + 1);
          if (braceEnd !== -1 && braceEnd < end) {
            const spec = source.slice(i + 1, braceEnd);
            const match = /^(\d+)(?:,(\d*))?$/.exec(spec);
            if (match) {
              minRepeat = Math.min(Number(match[1]), 64);
              maxRepeat = match[2] === undefined
                ? minRepeat
                : match[2] === ''
                  ? 256
                  : Math.min(Number(match[2]), 256);
              i = braceEnd + 1;
            }
          }
        }
        if (i < end && source[i] === '?') i++;
      }
      if (collect) collect.push({ unit: atom, min: minRepeat, max: Math.max(minRepeat, maxRepeat), count: minRepeat });
      out += atom.repeat(minRepeat);
      if (out.length > 256) return undefined;
    }
    return out;
  };
  const segments: Segment[] = [];
  const base = parse(0, source.length, 0, segments);
  if (base === undefined) return undefined;
  const candidate = (base.length < minLen || (maxLen !== undefined && base.length > maxLen))
    ? (expand(segments, minLen) ?? base)
    : base;
  try {
    if (tester.test(candidate)) return candidate;
    return tester.test(base) ? base : undefined;
  } catch {
    return undefined;
  }
}

function buildEmailProbe(minLen: number, maxLen: number | undefined): string {
  const base = 'a@b.co';
  if (minLen <= base.length) return base;
  const target = maxLen !== undefined ? Math.min(minLen, maxLen) : minLen;
  if (target <= base.length || target > 254) return base;
  const extra = target - base.length;
  // RFC 5321 caps local part at 64 chars and each domain label at 63 chars.
  const localExtra = Math.min(extra, 63);
  let rem = extra - localExtra;
  let domainPrefix = '';
  while (rem > 0) {
    if (rem === 1) {
      domainPrefix += 'b';
      rem = 0;
    } else {
      const labelLen = Math.min(rem - 1, 63);
      domainPrefix += `${'b'.repeat(labelLen)}.`;
      rem -= labelLen + 1;
    }
  }
  return `${'a'.repeat(1 + localExtra)}@${domainPrefix}b.co`;
}

function buildUrlProbe(minLen: number, maxLen: number | undefined): string {
  const base = 'https://a.co';
  if (minLen <= base.length) return base;
  const target = maxLen !== undefined ? Math.min(minLen, maxLen) : minLen;
  if (target <= base.length || target > 256) return base;
  return `${base}/${'a'.repeat(target - base.length - 1)}`;
}

function extractStringProbe(rawSchema: unknown, unwrapped: unknown): string {
  const raw = rawSchema as IntrospectableSchema;
  const s = unwrapped as IntrospectableSchema;
  const def = getSchemaDef(unwrapped);
  const rawFormat = typeof s.format === 'string' ? s.format : typeof raw.format === 'string' ? raw.format : undefined;
  const pipe = Array.isArray(raw.pipe) ? raw.pipe : Array.isArray(s.pipe) ? s.pipe : undefined;
  const hasPipeValidation = (name: string) =>
    pipe?.some(item => isPlainObject(item) && item.kind === 'validation' && item.type === name) ?? false;
  let format: 'email' | 'url' | 'uuid' | undefined =
    rawFormat === 'email' || hasPipeValidation('email')
      ? 'email'
      : rawFormat === 'url' || hasPipeValidation('url')
        ? 'url'
        : rawFormat === 'uuid' || hasPipeValidation('uuid')
          ? 'uuid'
          : undefined;
  let minLen = typeof s.minLength === 'number' && Number.isFinite(s.minLength) ? Math.max(0, Math.ceil(s.minLength)) : 1;
  let maxLen = typeof (s as { maxLength?: unknown }).maxLength === 'number' && Number.isFinite((s as { maxLength: number }).maxLength)
    ? Math.max(0, Math.floor((s as { maxLength: number }).maxLength))
    : undefined;
  let regexPattern: RegExp | undefined;
  if (pipe) {
    for (const item of pipe) {
      if (!isPlainObject(item)) continue;
      if ((item.type === 'min_length' || item.type === 'length') && typeof item.requirement === 'number') {
        minLen = Math.max(minLen, Math.ceil(item.requirement));
      }
      if ((item.type === 'max_length' || item.type === 'length') && typeof item.requirement === 'number') {
        const cap = Math.floor(item.requirement);
        maxLen = maxLen === undefined ? cap : Math.min(maxLen, cap);
      }
      if (item.type === 'regex' && item.requirement instanceof RegExp) {
        regexPattern = item.requirement;
      }
    }
  }
  const checks = Array.isArray(def?.checks) ? def.checks : undefined;
  if (checks) {
    for (const check of checks) {
      const cDef = getSchemaDef(check);
      if (cDef?.check === 'min_length' && typeof cDef.minimum === 'number') {
        minLen = Math.max(minLen, Math.ceil(cDef.minimum));
      }
      if (cDef?.check === 'max_length' && typeof cDef.maximum === 'number') {
        const cap = Math.floor(cDef.maximum);
        maxLen = maxLen === undefined ? cap : Math.min(maxLen, cap);
      }
      if (cDef?.check === 'length_equals' && typeof cDef.length === 'number') {
        const exact = Math.floor(cDef.length);
        minLen = Math.max(minLen, exact);
        maxLen = maxLen === undefined ? exact : Math.min(maxLen, exact);
      }
      if (cDef?.format === 'email') format = 'email';
      if (cDef?.format === 'url') format = 'url';
      if (cDef?.format === 'uuid') format = 'uuid';
      if (cDef?.format === 'regex' && cDef.pattern instanceof RegExp) {
        regexPattern = cDef.pattern;
      }
      if (isPlainObject(check)) {
        if ((check.kind === 'min' || check.kind === 'length') && typeof check.value === 'number') {
          minLen = Math.max(minLen, Math.ceil(check.value));
        }
        if ((check.kind === 'max' || check.kind === 'length') && typeof check.value === 'number') {
          const cap = Math.floor(check.value);
          maxLen = maxLen === undefined ? cap : Math.min(maxLen, cap);
        }
        if (check.kind === 'email') format = 'email';
        if (check.kind === 'url') format = 'url';
        if (check.kind === 'uuid') format = 'uuid';
        if (check.kind === 'regex' && check.regex instanceof RegExp) {
          regexPattern = check.regex;
        }
      }
    }
  }
  if (format === 'uuid') return '00000000-0000-4000-8000-000000000000';
  if (format === 'email') return buildEmailProbe(minLen, maxLen);
  if (format === 'url') return buildUrlProbe(minLen, maxLen);
  if (regexPattern !== undefined) {
    const sample = sampleFromRegex(regexPattern, minLen, maxLen);
    if (sample !== undefined) return sample;
  }
  const targetLen = maxLen !== undefined && minLen > maxLen ? maxLen : minLen;
  if (targetLen <= 1) return targetLen === 0 ? '' : 'a';
  return targetLen <= 256 ? 'a'.repeat(targetLen) : 'a';
}

function extractNumberProbe(rawSchema: unknown, unwrapped: unknown): number {
  const raw = rawSchema as IntrospectableSchema;
  const s = unwrapped as IntrospectableSchema;
  const def = getSchemaDef(unwrapped);
  let min = typeof s.minValue === 'number' && Number.isFinite(s.minValue) ? s.minValue : undefined;
  let minInclusive = true;
  let max: number | undefined;
  let maxInclusive = true;
  let isInt = def?.type === 'int' || (def?.check === 'number_format' && (def.format === 'safeint' || def.format === 'int'));
  const pipe = Array.isArray(raw.pipe) ? raw.pipe : Array.isArray(s.pipe) ? s.pipe : undefined;
  if (pipe) {
    for (const item of pipe) {
      if (!isPlainObject(item)) continue;
      if (item.type === 'integer') isInt = true;
      if (typeof item.requirement !== 'number' || !Number.isFinite(item.requirement)) continue;
      if (item.type === 'min_value' || item.type === 'gt_value') {
        if (min === undefined || item.requirement > min || (item.requirement === min && item.type === 'gt_value')) {
          min = item.requirement;
          minInclusive = item.type === 'min_value';
        }
      } else if (item.type === 'max_value' || item.type === 'lt_value') {
        if (max === undefined || item.requirement < max || (item.requirement === max && item.type === 'lt_value')) {
          max = item.requirement;
          maxInclusive = item.type === 'max_value';
        }
      }
    }
  }
  const checks = Array.isArray(def?.checks) ? def.checks : undefined;
  if (checks) {
    for (const check of checks) {
      const cDef = getSchemaDef(check);
      if (cDef?.check === 'number_format' && (cDef.format === 'safeint' || cDef.format === 'int')) {
        isInt = true;
      }
      if (typeof cDef?.value === 'number' && Number.isFinite(cDef.value)) {
        if (cDef.check === 'greater_than') {
          const inc = cDef.inclusive !== false;
          if (min === undefined || cDef.value > min || (cDef.value === min && !inc)) {
            min = cDef.value;
            minInclusive = inc;
          }
        } else if (cDef.check === 'less_than') {
          const inc = cDef.inclusive !== false;
          if (max === undefined || cDef.value < max || (cDef.value === max && !inc)) {
            max = cDef.value;
            maxInclusive = inc;
          }
        }
      }
      if (isPlainObject(check)) {
        if (check.kind === 'int') isInt = true;
        if (typeof check.value === 'number' && Number.isFinite(check.value)) {
          if (check.kind === 'min') {
            const inc = check.inclusive !== false;
            if (min === undefined || check.value > min || (check.value === min && !inc)) {
              min = check.value;
              minInclusive = inc;
            }
          } else if (check.kind === 'max') {
            const inc = check.inclusive !== false;
            if (max === undefined || check.value < max || (check.value === max && !inc)) {
              max = check.value;
              maxInclusive = inc;
            }
          }
        }
      }
    }
  }
  if (min === undefined && max === undefined) return 0;
  if (isInt) {
    const norm = (n: number): number => (n === 0 ? 0 : n);
    const intMin = min === undefined ? undefined : norm(minInclusive ? Math.ceil(min) : Math.floor(min) + 1);
    const intMax = max === undefined ? undefined : norm(maxInclusive ? Math.floor(max) : Math.ceil(max) - 1);
    if (intMin !== undefined && intMax !== undefined) {
      if (intMin <= intMax) return intMin;
      return (min! + max!) / 2;
    }
    return intMin !== undefined ? intMin : intMax!;
  }
  if (min !== undefined && max !== undefined) {
    if (minInclusive && min <= max) return min;
    if (maxInclusive && min < max) return max;
    return (min + max) / 2;
  }
  if (min !== undefined) {
    return minInclusive ? min : Math.floor(min) + 1;
  }
  return maxInclusive ? max! : Math.ceil(max!) - 1;
}

/** Peels optional/nullable-style wrappers while keeping a Valibot `pipe` (and its length checks) intact. */
function peelOptionalWrappers(schema: unknown): unknown {
  let current = schema;
  const seen = new Set<object>();
  while (typeof current === 'object' && current !== null && !seen.has(current)) {
    seen.add(current);
    const s = current as IntrospectableSchema;
    const def = getSchemaDef(current);
    const defType = getDefType(def);
    if (
      (defType === 'optional' || defType === 'nullable' || defType === 'nonoptional' || defType === 'default' ||
        defType === 'prefault' || defType === 'catch' || defType === 'readonly') && def?.innerType !== undefined
    ) {
      current = def.innerType;
    } else if (defType === 'effects' && def?.schema !== undefined) {
      current = def.schema;
    } else if (
      (s.type === 'optional' || s.type === 'nullable' || s.type === 'nullish' ||
        s.type === 'undefinedable' || s.type === 'exact_optional' ||
        s.type === 'non_optional' || s.type === 'non_nullable' || s.type === 'non_nullish') &&
      s.wrapped !== undefined
    ) {
      current = s.wrapped;
    } else {
      break;
    }
  }
  return current;
}

function extractMinLength(rawSchema: unknown, depth = 0): number | undefined {
  if (depth > 8) return undefined;
  const schema = peelOptionalWrappers(rawSchema);
  if (typeof schema !== 'object' || schema === null) return undefined;
  const s = schema as IntrospectableSchema;
  const def = getSchemaDef(schema);
  let min: number | undefined;
  if (Array.isArray(def?.checks)) {
    for (const check of def.checks) {
      const cDef = getSchemaDef(check);
      if (cDef?.check === 'min_length' &&
          typeof cDef.minimum === 'number' && Number.isFinite(cDef.minimum) && cDef.minimum >= 0) {
        min = Math.max(min ?? 0, Math.ceil(cDef.minimum));
      } else if (cDef?.check === 'length_equals' && typeof cDef.length === 'number' && Number.isFinite(cDef.length) && cDef.length >= 0) {
        min = Math.max(min ?? 0, Math.ceil(cDef.length));
      }
    }
  }
  const defType = getDefType(def);
  if (def?.typeName === 'ZodArray') {
    for (const bound of [def.minLength, def.exactLength]) {
      if (isPlainObject(bound) && typeof bound.value === 'number' && Number.isFinite(bound.value) && bound.value >= 0) {
        min = Math.max(min ?? 0, Math.ceil(bound.value));
      }
    }
  }
  if (defType === 'pipe' && def?.in !== undefined && def.in !== schema) {
    const inner = extractMinLength(def.in, depth + 1);
    if (inner !== undefined) min = Math.max(min ?? 0, inner);
  }
  if (defType === 'pipe' && def?.out !== undefined && def.out !== schema) {
    const outer = extractMinLength(def.out, depth + 1);
    if (outer !== undefined) min = Math.max(min ?? 0, outer);
  }
  if (defType === 'effects' && def?.schema !== undefined && def.schema !== schema) {
    const inner = extractMinLength(def.schema, depth + 1);
    if (inner !== undefined) min = Math.max(min ?? 0, inner);
  }
  if (Array.isArray(s.pipe)) {
    for (const item of s.pipe) {
      if (isPlainObject(item) && (item.type === 'min_length' || item.type === 'length') &&
          typeof item.requirement === 'number' && Number.isFinite(item.requirement) && item.requirement >= 0) {
        min = Math.max(min ?? 0, Math.ceil(item.requirement));
      } else if (typeof item === 'object' && item !== null && item !== schema &&
          (item as { readonly kind?: unknown }).kind === 'schema') {
        const inner = extractMinLength(item, depth + 1);
        if (inner !== undefined) min = Math.max(min ?? 0, inner);
      }
    }
  }
  return min !== undefined && min <= 256 ? min : undefined;
}

export const NO_PROBE = Symbol('no probe');

export function synthesizeProbe(schema: unknown, depth = 0, seen = new Set<object>()): unknown {
  if (depth > 6 || typeof schema !== 'object' || schema === null) return NO_PROBE;
  const raw = schema as IntrospectableSchema;
  const rawDef = getSchemaDef(schema);
  const rawType = getDefType(rawDef) ?? (typeof raw.type === 'string' ? raw.type : undefined);
  if (rawType === 'default') {
    if ('defaultValue' in raw) return raw.defaultValue;
    if (rawDef !== undefined && 'defaultValue' in rawDef) {
      // Read Zod v4's getter once (each read re-invokes factory defaults); Zod v3 stores a thunk.
      const defaultVal = rawDef.defaultValue;
      return rawDef.typeName === 'ZodDefault' && typeof defaultVal === 'function'
        ? (defaultVal as () => unknown)()
        : defaultVal;
    }
  }
  if (rawType === 'optional' || rawType === 'nullish' || rawType === 'exact_optional') return undefined;

  const unwrapped = unwrapSchema(schema, seen);
  if (typeof unwrapped !== 'object' || unwrapped === null) return NO_PROBE;
  const s = unwrapped as IntrospectableSchema;
  const def = getSchemaDef(unwrapped);
  const type = getDefType(def) ?? (typeof s.type === 'string' ? s.type : undefined);

  switch (type) {
    case 'string':
      return extractStringProbe(schema, unwrapped);
    case 'number':
    case 'int':
      return extractNumberProbe(schema, unwrapped);
    case 'boolean':
      return true;
    case 'null':
      return null;
    case 'date':
      return new Date(0);
    case 'literal': {
      if (Array.isArray(def?.values) && def.values.length > 0) return def.values[0];
      if (def !== undefined && 'value' in def) return def.value;
      if ('literal' in s) return s.literal;
      return NO_PROBE;
    }
    case 'enum': {
      const entries = def?.entries ?? s.entries;
      if (isPlainObject(entries)) {
        const values = getEnumValues(entries);
        if (values.length > 0) return values[0];
      }
      if (Array.isArray(s.options) && s.options.length > 0) return s.options[0];
      if (Array.isArray(def?.values) && def.values.length > 0) return def.values[0];
      if (isPlainObject(def?.values)) {
        const values = getEnumValues(def.values);
        if (values.length > 0) return values[0];
      }
      return NO_PROBE;
    }
    case 'picklist': {
      if (Array.isArray(s.options) && s.options.length > 0) return s.options[0];
      return NO_PROBE;
    }
    case 'union':
    case 'variant': {
      const options = Array.isArray(def?.options) ? def.options : Array.isArray(s.options) ? s.options : undefined;
      if (options) {
        for (const opt of options) {
          const probe = synthesizeProbe(opt, depth + 1, new Set(seen));
          if (probe !== NO_PROBE) return probe;
        }
      }
      return NO_PROBE;
    }
    case 'tuple': {
      const items = Array.isArray(def?.items) ? def.items : Array.isArray(s.items) ? s.items : undefined;
      if (!items) return NO_PROBE;
      const result: unknown[] = [];
      for (const item of items) {
        const probe = synthesizeProbe(item, depth + 1, new Set(seen));
        if (probe === NO_PROBE) return NO_PROBE;
        result.push(probe);
      }
      return result;
    }
    case 'array': {
      const element = s.element ?? def?.element ?? s.item ?? (def?.typeName === 'ZodArray' ? def.type : undefined);
      const minLen = extractMinLength(schema) ?? extractMinLength(unwrapped) ?? 0;
      if (minLen === 0) return [];
      if (element === undefined) return NO_PROBE;
      const elProbe = synthesizeProbe(element, depth + 1, new Set(seen));
      if (elProbe === NO_PROBE) return NO_PROBE;
      return Array.from({ length: minLen }, () => copyForValidation(elProbe));
    }
    case 'object':
    case 'strict_object':
    case 'loose_object':
    case 'object_with_rest': {
      const shape = getSchemaObjectShape(unwrapped);
      if (!shape) return {};
      const result: DocumentData = {};
      for (const [key, fieldSchema] of Object.entries(shape)) {
        const probe = synthesizeProbe(fieldSchema, depth + 1, new Set(seen));
        if (probe === NO_PROBE) return NO_PROBE;
        if (probe !== undefined) setOwnProperty(result, key, probe);
      }
      return result;
    }
    default:
      return NO_PROBE;
  }
}

function synthesizeArrayCandidates(fieldSchema: unknown): unknown[][] {
  if (fieldSchema === undefined) return [];
  const unwrapped = unwrapSchema(fieldSchema);
  if (typeof unwrapped !== 'object' || unwrapped === null) return [];
  const s = unwrapped as IntrospectableSchema;
  const def = getSchemaDef(unwrapped);
  const type = getDefType(def) ?? (typeof s.type === 'string' ? s.type : undefined);
  if (type === 'tuple') {
    const items = Array.isArray(def?.items) ? def.items : Array.isArray(s.items) ? s.items : undefined;
    if (!items) return [];
    const tuple: unknown[] = [];
    for (const item of items) {
      const probe = synthesizeProbe(item);
      if (probe === NO_PROBE) return [];
      tuple.push(probe);
    }
    return [tuple];
  }
  if (type === 'array') {
    const element = s.element ?? def?.element ?? s.item ?? (def?.typeName === 'ZodArray' ? def.type : undefined);
    if (element === undefined) return [];
    const elProbe = synthesizeProbe(element);
    if (elProbe === NO_PROBE) return [];
    const candidates = arrayCandidates([elProbe]);
    const minLen = extractMinLength(fieldSchema) ?? extractMinLength(unwrapped);
    if (minLen !== undefined && minLen > 1 && !ARRAY_PAD_SIZES.includes(minLen as (typeof ARRAY_PAD_SIZES)[number])) {
      candidates.unshift(paddedArray([elProbe], minLen));
    }
    return candidates.map(c => copyForValidation(c) as unknown[]);
  }
  return [];
}

interface ArrayFallbackResult {
  readonly accepted: boolean;
  readonly replacement?: unknown[] | undefined;
}

/**
 * Structurally checks whether `schema` accepts array values, without relying on English error messages.
 * Returns `accepted: true` when a padded probe array either succeeds (returning `replacement`) or
 * fails at an element index below `path` (proving the schema treats the input as an array/tuple).
 */
function findEmptyArrayFallback(
  testCandidate: (candidate: unknown[]) => readonly StandardSchemaV1.Issue[] | undefined,
  path: SentinelPath,
  fieldSchema?: unknown,
): ArrayFallbackResult {
  let sawIndexIssue = false;
  for (const candidate of synthesizeArrayCandidates(fieldSchema)) {
    const issues = testCandidate(candidate);
    if (issues === undefined) return { accepted: true, replacement: candidate };
    if (issues.some(issue => hasIndexIssueBelow(issue, path))) {
      sawIndexIssue = true;
    }
  }
  for (const probe of EMPTY_ARRAY_PROBES) {
    for (const candidate of arrayCandidates([probe])) {
      const issues = testCandidate(candidate);
      if (issues === undefined) return { accepted: true, replacement: candidate };
      if (issues.some(issue => hasIndexIssueBelow(issue, path))) {
        sawIndexIssue = true;
      }
    }
  }
  return { accepted: sawIndexIssue };
}

function findArrayRemoveFallback(
  elements: readonly unknown[],
  testCandidate: (candidate: unknown[]) => readonly StandardSchemaV1.Issue[] | undefined,
  schema?: unknown,
): ArrayFallbackResult {
  let firstReplacement: unknown[] | undefined;
  const exactLength = schema === undefined ? undefined : extractMinLength(schema);
  for (const element of elements) {
    let elementAccepted = false;
    const copied = copyForValidation(element);
    const elementCandidates = arrayCandidates([copied]);
    if (exactLength !== undefined && exactLength > 0 && !elementCandidates.some(c => c.length === exactLength)) {
      elementCandidates.push(paddedArray([copied], exactLength));
    }
    for (const candidate of elementCandidates) {
      if (testCandidate(candidate) === undefined) {
        elementAccepted = true;
        firstReplacement ??= candidate;
        break;
      }
    }
    if (!elementAccepted) return { accepted: false };
  }
  return { accepted: true, replacement: firstReplacement };
}

export function arrayIssues(
  schema: StandardSchemaV1,
  sentinel: Extract<FieldValueSentinel, { readonly __odmFieldValue: 'arrayUnion' | 'arrayRemove' }>,
): StandardSchemaV1.Issue[] | undefined {
  const invalid = findInvalidSentinelIssue(sentinel, [], false);
  if (invalid !== undefined) return [invalid];

  const { elements } = sentinel;
  const testRoot = (candidate: unknown[]): readonly StandardSchemaV1.Issue[] | undefined => {
    const res = safeValidateSchema(schema, candidate);
    return res.success ? undefined : res.issues;
  };

  if (elements.length === 0) {
    const result = safeValidateSchema(schema, []);
    if (result.success) return undefined;
    const fallback = findEmptyArrayFallback(testRoot, [], schema);
    if (fallback.accepted && fallback.replacement !== undefined) {
      return undefined;
    }
    return [...result.issues];
  }
  // Array-level limits concern the stored array, not the elements being added or removed.
  const unionCandidates = arrayCandidates(elements);
  const unionLength = extractMinLength(schema);
  if (unionLength !== undefined && unionLength > elements.length && !unionCandidates.some(c => c.length === unionLength)) {
    unionCandidates.push(paddedArray(elements.map(el => copyForValidation(el)), unionLength));
  }
  const issues = acceptsAny(schema, unionCandidates);
  if (issues === undefined) return undefined;
  if (sentinel.__odmFieldValue === 'arrayRemove' && issues.every(issue => isExactPathIssue(issue, []))) {
    // Removing cannot exceed a maximum length, so check each element on its own.
    if (findArrayRemoveFallback(elements, testRoot, schema).accepted) return undefined;
  }
  return issues;
}

/** Returns the issues that make `sentinel` invalid for `schema`, or `undefined` when it is acceptable. */
export function sentinelIssues(schema: StandardSchemaV1, sentinel: FieldValueSentinel): StandardSchemaV1.Issue[] | undefined {
  switch (sentinel.__odmFieldValue) {
    case 'deleteField':
      return undefined;
    case 'increment':
      if (!Number.isFinite(sentinel.operand)) return [{ message: 'increment() operand must be a finite number' }];
      return acceptsAny(schema, placeholdersFor(sentinel));
    case 'serverTimestamp':
      return acceptsAny(schema, placeholdersFor(sentinel));
    case 'vector':
      if (!isValidVector(sentinel.values)) return [{ message: INVALID_VECTOR_MESSAGE }];
      return acceptsAny(schema, placeholdersFor(sentinel));
    case 'arrayUnion':
    case 'arrayRemove':
      return arrayIssues(schema, sentinel);
  }
}
