import {
  DocumentAlreadyExistsError,
  DocumentNotFoundError,
  InvalidPathError,
  OdmError,
  QueryConstraintError,
  TransactionConflictError,
} from '../core/errors';
import { isFieldValueSentinel, isTimestampLike, isVectorValueLike } from '../types/firestore';
import type { TimestampLike, VectorDistanceMeasure, VectorValueLike, WhereFilterOp } from '../types/firestore';
import { splitPath } from '../types/paths';
import { isPlainObject } from '../types/plain-object';
import {
  assertBatchLimit,
  getFieldByPath,
  MAX_BATCH_WRITES,
  observeOperation,
  planLimits,
  projectFields,
  queueWrites,
  safeNotify,
  UserCallbackError,
  validateVectorQuerySpec,
} from './shared';
import type { Write } from './shared';
import type {
  AdapterCapabilities,
  AggregateResult,
  AggregateSpec,
  DocumentSnapshotLike,
  DocumentSnapshotListener,
  FirestoreAdapter,
  OdmObserver,
  QueryConstraintSpec,
  QuerySnapshotListener,
  SnapshotErrorHandler,
  Unsubscribe,
  VectorQuerySpec,
} from './types';

type DocumentData = Record<string, unknown>;
type Store = Map<string, DocumentData>;

const MEMORY_CAPABILITIES: AdapterCapabilities = Object.freeze({
  supportsBatchCreate: true,
  supportsServerProjection: true,
  supportsBatchGet: true,
  maxBatchWrites: MAX_BATCH_WRITES,
  supportsRealtime: true,
  supportsVectorSearch: true,
});

function hasExactKeys(value: object, k1: string, k2: string): boolean {
  const keys = Object.keys(value);
  return keys.length === 2 && Object.hasOwn(value, k1) && Object.hasOwn(value, k2);
}

function isGeoPointLike(value: unknown): value is { readonly latitude: number; readonly longitude: number } {
  if (typeof value !== 'object' || value === null ||
    value instanceof Date || Array.isArray(value) || value instanceof Map || value instanceof Set ||
    value instanceof RegExp || value instanceof Uint8Array ||
    !('latitude' in value) || typeof value.latitude !== 'number' ||
    !('longitude' in value) || typeof value.longitude !== 'number') {
    return false;
  }
  if (isPlainObject(value)) {
    return Number.isFinite(value.latitude) && Number.isFinite(value.longitude) &&
      hasExactKeys(value, 'latitude', 'longitude');
  }
  const obj: object = value;
  return !('isEqual' in obj) || typeof (obj as { isEqual: unknown }).isEqual === 'function';
}

function isDocRefLike(value: unknown): value is { readonly path: string; readonly id: string } {
  if (typeof value !== 'object' || value === null ||
    !('path' in value) || typeof value.path !== 'string' ||
    !('id' in value) || typeof value.id !== 'string' ||
    ('exists' in value)) {
    return false;
  }
  if (isPlainObject(value)) {
    return hasExactKeys(value, 'id', 'path');
  }
  return 'firestore' in value || 'parent' in value;
}

export class MemoryTimestamp implements TimestampLike {
  constructor(
    readonly seconds: number,
    readonly nanoseconds: number,
  ) {}

  static now(): MemoryTimestamp {
    const millis = Date.now();
    const seconds = Math.floor(millis / 1000);
    return new MemoryTimestamp(seconds, (millis - seconds * 1000) * 1_000_000);
  }

  toDate(): Date {
    return new Date(this.toMillis());
  }

  toMillis(): number {
    return this.seconds * 1000 + this.nanoseconds / 1_000_000;
  }

  isEqual(other: TimestampLike): boolean {
    return this.seconds === other.seconds && this.nanoseconds === other.nanoseconds;
  }
}

export class MemoryVectorValue implements VectorValueLike {
  private readonly _values: readonly number[];

  constructor(values: readonly number[]) {
    this._values = Object.freeze([...values]);
  }

  toArray(): number[] {
    return [...this._values];
  }

  isEqual(other: VectorValueLike): boolean {
    if (!other || typeof other.toArray !== 'function') return false;
    const a = this._values;
    const b = other.toArray();
    return a.length === b.length && a.every((v, i) => v === b[i]);
  }
}

function cloneValueInner(value: unknown, ancestors: WeakSet<object>): unknown {
  if (isFieldValueSentinel(value)) {
    if (value.__odmFieldValue === 'arrayUnion' || value.__odmFieldValue === 'arrayRemove') {
      return Object.freeze({ ...value, elements: Object.freeze(value.elements.map(item => cloneValueInner(item, ancestors))) });
    }
    return value;
  }
  if (value instanceof Date) return new Date(value.getTime());
  if (isTimestampLike(value)) return new MemoryTimestamp(value.seconds, value.nanoseconds);
  if (isVectorValueLike(value)) return new MemoryVectorValue(value.toArray());
  if (value instanceof Uint8Array) return new Uint8Array(value);
  if (value instanceof RegExp) return new RegExp(value.source, value.flags);
  if (value instanceof Map) {
    if (ancestors.has(value)) throw new RangeError('Cannot clone a circular value');
    ancestors.add(value);
    try {
      const cloned = new Map<unknown, unknown>();
      for (const [k, v] of value.entries()) {
        cloned.set(cloneValueInner(k, ancestors), cloneValueInner(v, ancestors));
      }
      return cloned;
    } finally {
      ancestors.delete(value);
    }
  }
  if (value instanceof Set) {
    if (ancestors.has(value)) throw new RangeError('Cannot clone a circular value');
    ancestors.add(value);
    try {
      const cloned = new Set<unknown>();
      for (const item of value.values()) cloned.add(cloneValueInner(item, ancestors));
      return cloned;
    } finally {
      ancestors.delete(value);
    }
  }
  if (isDocRefLike(value)) return isPlainObject(value) ? { id: value.id, path: value.path } : value;
  if (isGeoPointLike(value)) return isPlainObject(value) ? { latitude: value.latitude, longitude: value.longitude } : value;
  if (Array.isArray(value)) {
    if (ancestors.has(value)) throw new RangeError('Cannot clone a circular value');
    ancestors.add(value);
    try {
      return value.map(item => cloneValueInner(item, ancestors));
    } finally {
      ancestors.delete(value);
    }
  }
  if (isPlainObject(value)) {
    if (ancestors.has(value)) throw new RangeError('Cannot clone a circular value');
    ancestors.add(value);
    try {
      return cloneDataInner(value, ancestors);
    } finally {
      ancestors.delete(value);
    }
  }
  return value;
}

function cloneDataInner(data: DocumentData, ancestors: WeakSet<object>): DocumentData {
  return Object.fromEntries(Object.entries(data).map(([key, value]) => [key, cloneValueInner(value, ancestors)]));
}

function cloneValue(value: unknown): unknown {
  return cloneValueInner(value, new WeakSet());
}

function cloneData(data: DocumentData): DocumentData {
  return cloneDataInner(data, new WeakSet());
}

function encodeValue(value: unknown): unknown {
  if (isFieldValueSentinel(value) && value.__odmFieldValue === 'vector') return new MemoryVectorValue(value.values);
  return cloneValue(value);
}

function serializeForDiff(value: unknown, seen = new WeakSet<object>()): string {
  if (value === null) return 'null';
  if (typeof value === 'string') return JSON.stringify(value);
  if (typeof value !== 'object') {
    return `${typeof value}:${Object.is(value, -0) ? '-0' : JSON.stringify(String(value))}`;
  }
  if (value instanceof Date) return `date:${value.getTime()}`;
  if (isTimestampLike(value)) {
    return `timestamp:[${serializeForDiff(value.seconds)},${serializeForDiff(value.nanoseconds)}]`;
  }
  if (value instanceof Uint8Array) return `bytes:[${value.join(',')}]`;
  if (value instanceof RegExp) return `regexp:[${JSON.stringify(value.source)},${value.flags}]`;
  if (isVectorValueLike(value)) return `vector:[${value.toArray().join(',')}]`;
  if (isDocRefLike(value)) return `ref:${JSON.stringify(value.path)}`;
  if (isGeoPointLike(value)) {
    return `geopoint:[${serializeForDiff(value.latitude)},${serializeForDiff(value.longitude)}]`;
  }

  if (seen.has(value)) return 'circular';
  seen.add(value);
  try {
    if (value instanceof Map) {
      const entries = [...value].map(([key, entry]) =>
        `[${serializeForDiff(key, seen)},${serializeForDiff(entry, seen)}]`);
      return `map:[${entries.sort().join(',')}]`;
    }
    if (value instanceof Set) {
      const entries = [...value].map(entry => serializeForDiff(entry, seen));
      return `set:[${entries.sort().join(',')}]`;
    }
    if (Array.isArray(value)) {
      const entries = Array.from(value, (entry, index) =>
        Object.hasOwn(value, index) ? serializeForDiff(entry, seen) : 'hole');
      return `[${entries.join(',')}]`;
    }

    const record = value as Record<string, unknown>;
    const fields = Object.keys(record).sort().map(key =>
      `${JSON.stringify(key)}:${serializeForDiff(record[key], seen)}`);
    return `{${fields.join(',')}}`;
  } finally {
    seen.delete(value);
  }
}

function ownValue(data: unknown, key: string): unknown {
  return isPlainObject(data) && Object.hasOwn(data, key) ? data[key] : undefined;
}

function setOwnValue(data: DocumentData, key: string, value: unknown): void {
  Object.defineProperty(data, key, { value, enumerable: true, writable: true, configurable: true });
}

export interface NonNumericIncrementInfo {
  readonly path: string;
  readonly field: string;
  readonly previous: unknown;
  readonly operand: number;
}

export interface MemoryAdapterOptions {
  /**
   * Called when `increment()` meets an existing non-numeric value. The write still follows Firestore
   * semantics (the operand replaces the value); this only surfaces legacy data. Not called for missing fields.
   */
  readonly onNonNumericIncrement?: ((info: NonNumericIncrementInfo) => void) | undefined;
  readonly observer?: OdmObserver | undefined;
  /**
   * Mirrors Firestore's `ignoreUndefinedProperties`. When `true`, object properties whose value is `undefined`
   * are omitted; by default (`false`) they are rejected with `invalid-argument`. `undefined` array elements
   * are always rejected.
   */
  readonly ignoreUndefinedProperties?: boolean | undefined;
}

type IncrementDiagnostics = {
  readonly path: string;
  readonly field: string;
  readonly notify: (info: NonNumericIncrementInfo) => void;
};

function childDiagnostics(diagnostics: IncrementDiagnostics | undefined, key: string): IncrementDiagnostics | undefined {
  return diagnostics && { ...diagnostics, field: diagnostics.field === '' ? key : `${diagnostics.field}.${key}` };
}

function normalizePath(path: string): string {
  return splitPath(path).join('/');
}

function isMapObject(value: unknown): value is DocumentData {
  return isPlainObject(value) && !isTimestampLike(value);
}

const deleted = Symbol('deleted field');

function setField(data: DocumentData, field: string, value: unknown): void {
  const keys = field.split('.');
  const last = keys.pop();
  if (last === undefined || last === '' || keys.includes('')) {
    throw new InvalidPathError(`Invalid field path: ${field}`, { path: field });
  }
  let parent = data;
  for (const key of keys) {
    const child = ownValue(parent, key);
    if (isMapObject(child)) {
      parent = child;
    } else {
      if (value === deleted) return;
      const map: DocumentData = {};
      setOwnValue(parent, key, map);
      parent = map;
    }
  }
  if (value === deleted) delete parent[last];
  else setOwnValue(parent, last, value);
}

function resolveValue(
  value: unknown,
  previous: unknown,
  now: MemoryTimestamp,
  merge = false,
  diagnostics?: IncrementDiagnostics,
  ancestors: WeakSet<object> = new WeakSet(),
): unknown {
  if (isFieldValueSentinel(value)) {
    const array: readonly unknown[] = Array.isArray(previous) ? previous : [];
    switch (value.__odmFieldValue) {
      case 'serverTimestamp': return cloneValue(now);
      case 'increment':
        if (previous !== undefined && typeof previous !== 'number') {
          diagnostics?.notify({ path: diagnostics.path, field: diagnostics.field, previous: cloneValue(previous), operand: value.operand });
        }
        return typeof previous === 'number' ? previous + value.operand : value.operand;
      case 'arrayUnion': {
        const result = array.map(cloneValue);
        for (const element of value.elements) {
          if (!includesValue(result, element)) result.push(cloneValueInner(element, ancestors));
        }
        return result;
      }
      case 'arrayRemove': return array.filter(element => !includesValue(value.elements, element)).map(cloneValue);
      case 'deleteField': return deleted;
      case 'vector': return new MemoryVectorValue(value.values);
    }
  }
  if (!isMapObject(value)) return cloneValueInner(value, ancestors);
  return resolveMap(value, previous, now, merge, diagnostics, ancestors);
}

function resolveMap(
  value: DocumentData,
  previous: unknown,
  now: MemoryTimestamp,
  merge = false,
  diagnostics?: IncrementDiagnostics,
  ancestors: WeakSet<object> = new WeakSet(),
): DocumentData {
  if (ancestors.has(value)) throw new RangeError('Cannot clone a circular value');
  ancestors.add(value);
  try {
    const entries = Object.entries(value);
    const output = merge && entries.length > 0 && isMapObject(previous)
      ? cloneData(previous)
      : {};
    for (const [key, entry] of entries) {
      const resolved = resolveValue(entry, ownValue(previous, key), now, merge, childDiagnostics(diagnostics, key), ancestors);
      if (resolved === deleted) delete output[key];
      else setOwnValue(output, key, resolved);
    }
    return output;
  } finally {
    ancestors.delete(value);
  }
}

function invalidArgument(message: string, path: string): OdmError {
  return new OdmError('invalid-argument', message, { path, operation: 'write' });
}

function containsSentinel(value: unknown, ancestors: WeakSet<object>, visited: Set<object> = new Set()): boolean {
  if (isFieldValueSentinel(value)) return true;
  if (typeof value !== 'object' || value === null || ancestors.has(value) || visited.has(value)) return false;
  if (!Array.isArray(value) && !isPlainObject(value) && !(value instanceof Map) && !(value instanceof Set)) return false;
  ancestors.add(value);
  try {
    if (value instanceof Map) {
      for (const [key, entry] of value) if (containsSentinel(key, ancestors, visited) || containsSentinel(entry, ancestors, visited)) return true;
      visited.add(value);
      return false;
    }
    if (value instanceof Set) {
      for (const item of value) if (containsSentinel(item, ancestors, visited)) return true;
      visited.add(value);
      return false;
    }
    const found = (Array.isArray(value) ? value : Object.values(value)).some(item => containsSentinel(item, ancestors, visited));
    if (!found) visited.add(value);
    return found;
  } finally {
    ancestors.delete(value);
  }
}

/**
 * Validates a value about to be written and (with `ignoreUndefined`) drops undefined map properties.
 * Rejects `undefined`, circular references and nested sentinels inside `arrayUnion`/`arrayRemove`.
 */
function sanitizeValue(
  value: unknown,
  where: string,
  ignoreUndefined: boolean,
  ancestors: WeakSet<object>,
  rejectDeleteField = false,
): unknown {
  if (value === undefined) throw invalidArgument(`Unsupported field value: undefined (found in field ${where})`, where);
  if (isFieldValueSentinel(value)) {
    if (value.__odmFieldValue === 'deleteField' && rejectDeleteField) {
      throw invalidArgument(`deleteField() cannot be used with create() or non-merge set() (field ${where})`, where);
    }
    if (value.__odmFieldValue === 'arrayUnion' || value.__odmFieldValue === 'arrayRemove') {
      const elements = value.elements.map(element => {
        if (containsSentinel(element, new WeakSet())) {
          throw invalidArgument(`${value.__odmFieldValue}() cannot contain FieldValue sentinels (field ${where})`, where);
        }
        return sanitizeValue(element, where, ignoreUndefined, ancestors, rejectDeleteField);
      });
      return Object.freeze({ ...value, elements: Object.freeze(elements) });
    }
    return value;
  }
  if (Array.isArray(value)) {
    if (ancestors.has(value)) throw new RangeError('Cannot clone a circular value');
    ancestors.add(value);
    try {
      return value.map((item, index) => {
        if (containsSentinel(item, new WeakSet())) {
          throw invalidArgument(`FieldValue sentinels are not supported inside arrays (field ${where}[${index}])`, `${where}[${index}]`);
        }
        return sanitizeValue(item, `${where}[${index}]`, ignoreUndefined, ancestors, rejectDeleteField);
      });
    } finally {
      ancestors.delete(value);
    }
  }
  if (isPlainObject(value) && !isTimestampLike(value) && !isDocRefLike(value) && !isGeoPointLike(value)) {
    if (ancestors.has(value)) throw new RangeError('Cannot clone a circular value');
    ancestors.add(value);
    try {
      return sanitizeMap(value, where, ignoreUndefined, ancestors, rejectDeleteField);
    } finally {
      ancestors.delete(value);
    }
  }
  if (value instanceof Map || value instanceof Set) {
    if (ancestors.has(value)) throw new RangeError('Cannot clone a circular value');
    ancestors.add(value);
    try {
      if (value instanceof Map) {
        const result = new Map<unknown, unknown>();
        for (const [key, entry] of value) {
          if (containsSentinel(key, new WeakSet()) || containsSentinel(entry, new WeakSet())) {
            throw invalidArgument(`FieldValue sentinels are not supported inside Map (field ${where})`, where);
          }
          result.set(
            sanitizeValue(key, `${where}{key}`, ignoreUndefined, ancestors, rejectDeleteField),
            sanitizeValue(entry, `${where}{value}`, ignoreUndefined, ancestors, rejectDeleteField),
          );
        }
        return result;
      }
      const result = new Set<unknown>();
      for (const entry of value) {
        if (containsSentinel(entry, new WeakSet())) {
          throw invalidArgument(`FieldValue sentinels are not supported inside Set (field ${where})`, where);
        }
        result.add(sanitizeValue(entry, `${where}{item}`, ignoreUndefined, ancestors, rejectDeleteField));
      }
      return result;
    } finally {
      ancestors.delete(value);
    }
  }
  return value;
}

function sanitizeMap(
  data: DocumentData,
  where: string,
  ignoreUndefined: boolean,
  ancestors: WeakSet<object>,
  rejectDeleteField = false,
): DocumentData {
  const output: DocumentData = {};
  for (const [key, entry] of Object.entries(data)) {
    const location = where === '' ? key : `${where}.${key}`;
    if (entry === undefined && ignoreUndefined) continue;
    setOwnValue(output, key, sanitizeValue(entry, location, ignoreUndefined, ancestors, rejectDeleteField));
  }
  return output;
}

function assertNoUpdatePathConflicts(data: DocumentData): void {
  const keys = Object.keys(data);
  for (const key of keys) {
    const conflict = keys.find(other => other !== key && other.startsWith(`${key}.`));
    if (conflict !== undefined) {
      throw invalidArgument(`Conflicting update paths: "${key}" and "${conflict}"`, key);
    }
  }
}

function prepareWrite(write: Write, ignoreUndefined: boolean): Write {
  if (write.type === 'delete') return write;
  const rejectDeleteField = write.type === 'create' ||
    (write.type === 'set' && write.options?.merge !== true && write.options?.mergeFields === undefined);
  const data = sanitizeMap(write.data, '', ignoreUndefined, new WeakSet(), rejectDeleteField);
  if (write.type === 'update') assertNoUpdatePathConflicts(data);
  return { ...write, data };
}

function applyWrite(
  store: Store,
  write: Write,
  now: MemoryTimestamp,
  report?: (info: NonNumericIncrementInfo) => void,
): void {
  const { path } = write;
  const normalizedPath = normalizePath(path);
  // Overlapping mergeFields can reach the same field twice; report it once per write.
  const seen = new Set<string>();
  const notify = report && ((info: NonNumericIncrementInfo): void => {
    const key = `${info.path}\0${info.field}`;
    if (seen.has(key)) return;
    seen.add(key);
    report(info);
  });
  const root = notify && { path: normalizedPath, field: '', notify };
  const at = (field: string) => root && { ...root, field };
  const previous = store.get(normalizedPath);
  switch (write.type) {
    case 'create':
      if (previous !== undefined) {
        throw new DocumentAlreadyExistsError(normalizedPath, undefined, { operation: 'create' });
      }
      store.set(normalizedPath, resolveMap(write.data, undefined, now, false, root));
      return;
    case 'set': {
      const fields = write.options?.mergeFields;
      if (fields === undefined) {
        const data = Object.keys(write.data).length === 0 && write.options?.merge && previous !== undefined
          ? cloneData(previous)
          : resolveMap(write.data, write.options?.merge === true ? previous : undefined, now, write.options?.merge, root);
        store.set(normalizedPath, data);
        return;
      }
      const merged = cloneData(previous ?? {});
      for (const field of fields) {
        if (field === '') throw new InvalidPathError(`Invalid field path: ${field}`, { path: field });
        if (!field.includes('.') && Object.hasOwn(write.data, field)) {
          const value = write.data[field];
          if (value === undefined) {
            throw new OdmError('invalid-argument', `Missing merge field: ${field}`, { path: normalizedPath, operation: 'set' });
          }
          const prevValue = previous !== undefined && Object.hasOwn(previous, field) ? previous[field] : undefined;
          const resolved = resolveValue(value, prevValue, now, false, at(field));
          if (resolved === deleted) delete merged[field];
          else setOwnValue(merged, field, resolved);
          continue;
        }
        const value = getFieldByPath(write.data, field);
        if (value === undefined) {
          throw new OdmError('invalid-argument', `Missing merge field: ${field}`, { path: normalizedPath, operation: 'set' });
        }
        setField(merged, field, resolveValue(value, getFieldByPath(previous ?? {}, field), now, false, at(field)));
      }
      store.set(normalizedPath, merged);
      return;
    }
    case 'update': {
      if (previous === undefined) {
        throw new DocumentNotFoundError(normalizedPath, undefined, { operation: 'update' });
      }
      const updated = cloneData(previous);
      for (const [field, value] of Object.entries(write.data)) {
        setField(updated, field, resolveValue(value, getFieldByPath(previous, field), now, false, at(field)));
      }
      store.set(normalizedPath, updated);
      return;
    }
    case 'delete':
      store.delete(normalizedPath);
  }
}

function snapshot(path: string, data: DocumentData | undefined): DocumentSnapshotLike {
  return {
    id: path.slice(path.lastIndexOf('/') + 1),
    path,
    exists: data !== undefined,
    data: () => data === undefined ? undefined : cloneData(data),
  };
}

function valueRank(value: unknown): number {
  if (value === undefined) return -1;
  if (value === null) return 0;
  if (typeof value === 'boolean') return 1;
  if (typeof value === 'number') return 2;
  if (value instanceof Date || isTimestampLike(value)) return 3;
  if (typeof value === 'string') return 4;
  if (value instanceof Uint8Array) return 5;
  if (isDocRefLike(value)) return 6;
  if (isGeoPointLike(value)) return 7;
  if (Array.isArray(value)) return 8;
  if (value instanceof Map) return 9;
  if (value instanceof Set) return 10;
  if (value instanceof RegExp) return 11;
  return 12;
}

function comparePrimitive<T extends number | string>(left: T, right: T): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function compareArrays(left: readonly unknown[], right: readonly unknown[]): number {
  for (let index = 0; index < Math.min(left.length, right.length); index++) {
    const comparison = compareValues(left[index], right[index]);
    if (comparison !== 0) return comparison;
  }
  return comparePrimitive(left.length, right.length);
}

function timestampParts(value: Date | TimestampLike): readonly number[] {
  if (isTimestampLike(value)) return [value.seconds, value.nanoseconds];
  const millis = value.getTime();
  const seconds = Math.floor(millis / 1000);
  return [seconds, (millis - seconds * 1000) * 1_000_000];
}

function compareValues(left: unknown, right: unknown): number {
  if (left === right) return 0;
  const rank = valueRank(left) - valueRank(right);
  if (rank !== 0) return rank;
  if (typeof left === 'number' && typeof right === 'number') {
    if (Number.isNaN(left)) return Number.isNaN(right) ? 0 : -1;
    if (Number.isNaN(right)) return 1;
    return comparePrimitive(left, right);
  }
  if (typeof left === 'boolean' && typeof right === 'boolean') return Number(left) - Number(right);
  if (typeof left === 'string' && typeof right === 'string') return comparePrimitive(left, right);
  if ((left instanceof Date || isTimestampLike(left)) && (right instanceof Date || isTimestampLike(right))) {
    return compareArrays(timestampParts(left), timestampParts(right));
  }
  if (left instanceof Uint8Array && right instanceof Uint8Array) return compareArrays([...left], [...right]);
  if (isDocRefLike(left) && isDocRefLike(right)) return compareArrays(left.path.split('/'), right.path.split('/'));
  if (isGeoPointLike(left) && isGeoPointLike(right)) {
    return compareArrays([left.latitude, left.longitude], [right.latitude, right.longitude]);
  }
  if (Array.isArray(left) && Array.isArray(right)) return compareArrays(left, right);
  if (left instanceof Map && right instanceof Map) {
    const sortEntries = (m: Map<unknown, unknown>) =>
      [...m.entries()].sort((a, b) => compareValues(a[0], b[0]));
    return compareArrays(sortEntries(left), sortEntries(right));
  }
  if (left instanceof Set && right instanceof Set) {
    return compareArrays([...left].sort(compareValues), [...right].sort(compareValues));
  }
  if (left instanceof RegExp && right instanceof RegExp) {
    const srcCmp = comparePrimitive(left.source, right.source);
    return srcCmp !== 0 ? srcCmp : comparePrimitive(left.flags, right.flags);
  }
  const entries = (value: unknown) => Object.entries(Object(value)).sort(([a], [b]) => comparePrimitive(a, b));
  return compareArrays(entries(left), entries(right));
}

function includesValue(values: readonly unknown[], value: unknown): boolean {
  return values.some(candidate => compareValues(candidate, value) === 0);
}

function matchesWhere(
  actual: unknown,
  op: WhereFilterOp,
  value: unknown,
  compare: (left: unknown, right: unknown) => number = compareValues,
): boolean {
  if (actual === undefined) return false;
  const comparison = compare(actual, value);
  const sameType = valueRank(actual) === valueRank(value);
  switch (op) {
    case '<': return sameType && comparison < 0;
    case '<=': return sameType && comparison <= 0;
    case '==': return comparison === 0;
    case '!=': return actual !== null && comparison !== 0;
    case '>=': return sameType && comparison >= 0;
    case '>': return sameType && comparison > 0;
    case 'array-contains': return Array.isArray(actual) && includesValue(actual, value);
    case 'in': return Array.isArray(value) && includesValue(value, actual);
    case 'array-contains-any':
      return Array.isArray(actual) && Array.isArray(value) && value.some(item => includesValue(actual, item));
    case 'not-in': return actual !== null && Array.isArray(value) && !value.includes(null) && !includesValue(value, actual);
  }
}

function runQuery(store: Store, constraints: readonly QueryConstraintSpec[], scope: string, group: boolean) {
  const plan = planLimits(constraints);
  if (plan.empty) return [];
  const activeConstraints = plan.kept;
  const normalizedScope = group ? scope : normalizePath(scope);
  const where = activeConstraints.filter(spec => spec.type === 'where');
  const explicitOrder = activeConstraints.filter(spec => spec.type === 'orderBy');
  const order = [...explicitOrder];
  if (!order.some(spec => spec.field === '__name__')) {
    const lastDirection = order.at(-1)?.direction;
    const inequalityFields = new Set(where
      .filter(spec => ['<', '<=', '>', '>=', '!=', 'not-in'].includes(spec.op))
      .map(spec => spec.field));
    for (const field of [...inequalityFields].sort()) {
      if (field !== '__name__' && !order.some(spec => spec.field === field)) {
        order.push({ type: 'orderBy', field, direction: lastDirection });
      }
    }
  }
  const start = activeConstraints.filter(spec => spec.type === 'startAt' || spec.type === 'startAfter').at(-1);
  const end = activeConstraints.filter(spec => spec.type === 'endAt' || spec.type === 'endBefore').at(-1);
  const limits = activeConstraints.filter(spec => 'count' in spec);
  const scopeParts = normalizedScope.split('/');
  const docKey = (path: string) => group ? path : path.slice(path.lastIndexOf('/') + 1);
  const valueAt = ([path, data]: [string, DocumentData], field: string) =>
    field === '__name__' ? docKey(path) : getFieldByPath(data, field);
  const nameValue = (field: string, value: unknown): unknown => {
    if (field !== '__name__') return value;
    if (Array.isArray(value)) return value.map(item => nameValue(field, item));
    if (!isDocRefLike(value)) return value;
    if (group) return normalizePath(value.path);
    const refPath = normalizePath(value.path);
    return refPath.slice(0, refPath.lastIndexOf('/')) === normalizedScope ? value.id : refPath;
  };
  const compareField = (field: string, left: unknown, right: unknown) =>
    // Firestore compares collection-group document keys segment by segment.
    group && field === '__name__' && typeof left === 'string' && typeof right === 'string' && left !== right
      ? compareArrays(left.split('/'), right.split('/'))
      : compareValues(left, right);

  let rows = [...store].filter(row => {
    const parts = row[0].split('/');
    const inScope = group
      ? parts.at(-2) === normalizedScope
      : parts.length === scopeParts.length + 1 && row[0].startsWith(`${normalizedScope}/`);
    return inScope && order.every(spec => valueAt(row, spec.field) !== undefined) &&
      where.every(spec =>
        matchesWhere(valueAt(row, spec.field), spec.op, nameValue(spec.field, spec.value), (l, r) => compareField(spec.field, l, r)));
  });
  const direction = (index: number) => order[index]?.direction === 'desc' ? -1 : 1;
  rows.sort((left, right) => {
    for (const [index, spec] of order.entries()) {
      const comparison = compareField(spec.field, valueAt(left, spec.field), valueAt(right, spec.field));
      if (comparison !== 0) return comparison * direction(index);
    }
    return compareField('__name__', docKey(left[0]), docKey(right[0])) * direction(order.length - 1);
  });
  for (const cursor of [start, end]) {
    if (cursor === undefined) continue;
    rows = rows.filter(row => {
      let comparison = 0;
      for (const [index, value] of cursor.values.entries()) {
        const field = order[index]?.field ?? '__name__';
        const dir = order[index] !== undefined ? direction(index) : direction(order.length - 1);
        comparison = compareField(field, valueAt(row, field), nameValue(field, value)) * dir;
        if (comparison !== 0) break;
      }
      switch (cursor.type) {
        case 'startAt': return comparison >= 0;
        case 'startAfter': return comparison > 0;
        case 'endAt': return comparison <= 0;
        case 'endBefore': return comparison < 0;
      }
    });
  }
  for (const limit of limits.slice(-1)) {
    rows = limit.type === 'limit' ? rows.slice(0, limit.count) : rows.slice(Math.max(0, rows.length - limit.count));
  }
  const selectedFields = activeConstraints.filter(spec => spec.type === 'select').at(-1)?.fields;
  return rows.map(([path, data]) => snapshot(path, selectedFields === undefined ? data : projectFields(data, selectedFields)));
}

function vectorDistance(a: readonly number[], values: readonly number[], measure: VectorDistanceMeasure): number {
  // A custom VectorValueLike may yield non-numbers; NaN makes the caller skip it instead of coercing.
  if (!values.every(n => typeof n === 'number' && Number.isFinite(n))) return NaN;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  let squared = 0;
  for (let i = 0; i < a.length; i++) {
    const x = a[i]!;
    const y = values[i]!;
    dot += x * y;
    normA += x * x;
    normB += y * y;
    squared += (x - y) ** 2;
  }
  switch (measure) {
    case 'EUCLIDEAN': return Math.sqrt(squared);
    case 'DOT_PRODUCT': return dot;
    case 'COSINE': return normA === 0 || normB === 0 ? 1 : 1 - dot / (Math.sqrt(normA) * Math.sqrt(normB));
  }
}

function runVectorQuery(
  store: Store,
  vector: VectorQuerySpec,
  constraints: readonly QueryConstraintSpec[],
  scope: string,
  group: boolean,
): DocumentSnapshotLike[] {
  validateVectorQuerySpec(vector);
  const { vectorField, queryVector, limit, distanceMeasure, distanceResultField, distanceThreshold } = vector;
  // DOT_PRODUCT is a similarity: higher is closer, and the threshold is a lower bound.
  const descending = distanceMeasure === 'DOT_PRODUCT';
  const selectedFields = constraints.filter(spec => spec.type === 'select').at(-1)?.fields;
  // Project after ranking so that select() cannot hide the vector field.
  const candidates = runQuery(store, constraints.filter(spec => spec.type !== 'select'), scope, group);
  const matches: { path: string; data: DocumentData; distance: number }[] = [];
  for (const candidate of candidates) {
    const data = candidate.data() ?? {};
    const value = getFieldByPath(data, vectorField);
    if (!isVectorValueLike(value)) continue;
    const values = value.toArray();
    if (values.length !== queryVector.length) continue;
    const distance = vectorDistance(queryVector, values, distanceMeasure);
    if (!Number.isFinite(distance)) continue;
    if (distanceThreshold !== undefined &&
      (descending ? distance < distanceThreshold : distance > distanceThreshold)) continue;
    matches.push({ path: candidate.path, data, distance });
  }
  matches.sort((left, right) =>
    comparePrimitive(left.distance, right.distance) * (descending ? -1 : 1) ||
    compareArrays(left.path.split('/'), right.path.split('/')));
  return matches.slice(0, limit).map(({ path, data, distance }) => {
    const output = selectedFields === undefined ? data : projectFields(data, selectedFields);
    if (distanceResultField !== undefined) setField(output, distanceResultField, distance);
    return snapshot(path, output);
  });
}

function computeAggregate<TSpec extends AggregateSpec>(
  store: Store,
  spec: TSpec,
  constraints: readonly QueryConstraintSpec[],
  scope: string,
  group: boolean,
): AggregateResult<TSpec> {
  const queryConstraints = constraints.filter(constraint => constraint.type !== 'select');
  const docs = runQuery(store, queryConstraints, scope, group);
  const result: Record<string, number | null> = {};
  for (const [key, entry] of Object.entries(spec)) {
    switch (entry.type) {
      case 'count':
        setOwnValue(result, key, docs.length);
        break;
      case 'sum': {
        let total = 0;
        for (const doc of docs) {
          const value = getFieldByPath(doc.data() ?? {}, entry.field);
          if (typeof value === 'number') total += value;
        }
        setOwnValue(result, key, total);
        break;
      }
      case 'average': {
        let total = 0;
        let count = 0;
        for (const doc of docs) {
          const value = getFieldByPath(doc.data() ?? {}, entry.field);
          if (typeof value === 'number') {
            total += value;
            count++;
          }
        }
        setOwnValue(result, key, count === 0 ? null : total / count);
        break;
      }
    }
  }
  return result as AggregateResult<TSpec>;
}

export interface MemoryAdapter extends FirestoreAdapter {
  readonly kind: 'memory';
  clear(): void;
  dump(): Map<string, DocumentData>;
}

export function createMemoryAdapter(options: MemoryAdapterOptions = {}): MemoryAdapter {
  const notify = options.onNonNumericIncrement;
  const { observer } = options;
  const ignoreUndefined = options.ignoreUndefinedProperties === true;
  let store: Store = new Map();

  type DocListenerEntry = {
    active: boolean;
    path: string;
    lastKey: string | undefined;
    onNext: DocumentSnapshotListener;
    onError?: SnapshotErrorHandler | undefined;
  };
  type QueryListenerEntry = {
    active: boolean;
    target: string;
    isGroup: boolean;
    constraints: readonly QueryConstraintSpec[];
    lastKey: string | undefined;
    onNext: QuerySnapshotListener;
    onError?: SnapshotErrorHandler | undefined;
  };
  const docListeners = new Set<DocListenerEntry>();
  const queryListeners = new Set<QueryListenerEntry>();

  function emitDoc(entry: DocListenerEntry): void {
    if (!entry.active) return;
    let snap: DocumentSnapshotLike;
    let key: string;
    try {
      snap = snapshot(entry.path, store.get(entry.path));
      key = snap.exists ? '1:' + serializeForDiff(snap.data()) : '0';
    } catch (err) {
      entry.onError?.(err);
      return;
    }
    if (entry.lastKey === key) return;
    entry.lastKey = key;
    if (!entry.active) return;
    entry.onNext(snap);
  }

  function emitQuery(entry: QueryListenerEntry): void {
    if (!entry.active) return;
    let snaps: DocumentSnapshotLike[];
    let key: string;
    try {
      snaps = runQuery(store, entry.constraints, entry.target, entry.isGroup);
      key = serializeForDiff(snaps.map(snap => [snap.path, snap.data()]));
    } catch (err) {
      entry.onError?.(err);
      return;
    }
    if (entry.lastKey === key) return;
    entry.lastKey = key;
    if (!entry.active) return;
    entry.onNext(snaps);
  }

  function notifyListeners(): void {
    for (const entry of [...docListeners]) emitDoc(entry);
    for (const entry of [...queryListeners]) emitQuery(entry);
  }

  function subscribeQuery(
    target: string,
    isGroup: boolean,
    constraints: readonly QueryConstraintSpec[],
    onNext: QuerySnapshotListener,
    onError: SnapshotErrorHandler | undefined,
    start: number,
  ): Unsubscribe {
    const entry: QueryListenerEntry = {
      active: true, target, isGroup, constraints: [...constraints], lastKey: undefined, onNext, onError,
    };
    queryListeners.add(entry);
    queueMicrotask(() => emitQuery(entry));
    safeNotify(() => observer?.onOperation?.({
      adapter: 'memory',
      operation: isGroup ? 'subscribeCollectionGroup' : 'subscribeCollection',
      path: target,
      durationMs: Date.now() - start,
      ok: true,
    }));
    return () => {
      entry.active = false;
      queryListeners.delete(entry);
    };
  }

  function commit(writes: readonly Write[]): void {
    const next = new Map(store);
    const now = MemoryTimestamp.now();
    const events: NonNumericIncrementInfo[] = [];
    const prepared = writes.map(write => prepareWrite(write, ignoreUndefined));
    for (const write of prepared) applyWrite(next, write, now, notify && (info => { events.push(info); }));
    // Only notify after all writes validate/apply, and before mutating `store` so a throwing
    // callback never leaves a committed write behind when the operation/transaction rejects.
    if (notify) {
      try {
        for (const info of events) notify(info);
      } catch (err) {
        throw err instanceof OdmError || err instanceof UserCallbackError ? err : new UserCallbackError(err);
      }
    }
    store = next;
    notifyListeners();
  }

  return {
    kind: 'memory',
    capabilities: MEMORY_CAPABILITIES,
    generateId: () => {
      const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
      let id = '';
      while (id.length < 20) {
        for (const byte of globalThis.crypto.getRandomValues(new Uint8Array(20 - id.length))) {
          if (byte < 248) id += alphabet.charAt(byte % alphabet.length);
        }
      }
      return id;
    },
    getDocument: path => {
      const normalized = normalizePath(path);
      return observeOperation(
        observer,
        'memory',
        'getDocument',
        async () => snapshot(normalized, store.get(normalized)),
        { path: normalized, docCount: snap => snap.exists ? 1 : 0 },
      );
    },
    getDocuments: paths => observeOperation(
      observer,
      'memory',
      'getDocuments',
      async () => paths.map(path => {
        const normalized = normalizePath(path);
        return snapshot(normalized, store.get(normalized));
      }),
      { docCount: snaps => snaps.length },
    ),
    createDocument: (path, data) => {
      const normalized = normalizePath(path);
      return observeOperation(
        observer,
        'memory',
        'createDocument',
        async () => commit([{ type: 'create', path: normalized, data }]),
        { path: normalized },
      );
    },
    setDocument: (path, data, setOptions) => {
      const normalized = normalizePath(path);
      return observeOperation(
        observer,
        'memory',
        'setDocument',
        async () => commit([{ type: 'set', path: normalized, data, options: setOptions }]),
        { path: normalized },
      );
    },
    updateDocument: (path, data) => {
      const normalized = normalizePath(path);
      return observeOperation(
        observer,
        'memory',
        'updateDocument',
        async () => commit([{ type: 'update', path: normalized, data }]),
        { path: normalized },
      );
    },
    deleteDocument: path => {
      const normalized = normalizePath(path);
      return observeOperation(
        observer,
        'memory',
        'deleteDocument',
        async () => commit([{ type: 'delete', path: normalized }]),
        { path: normalized },
      );
    },
    queryCollection: (path, constraints = []) => {
      const normalized = normalizePath(path);
      return observeOperation(
        observer,
        'memory',
        'queryCollection',
        async () => runQuery(store, constraints, normalized, false),
        { path: normalized, docCount: snaps => snaps.length },
      );
    },
    queryCollectionGroup: (id, constraints = []) => observeOperation(
      observer,
      'memory',
      'queryCollectionGroup',
      async () => runQuery(store, constraints, id, true),
      { path: id, docCount: snaps => snaps.length },
    ),
    subscribeDocument: (path, onNext, onError): Unsubscribe => {
      const start = Date.now();
      const normalized = normalizePath(path);
      const entry: DocListenerEntry = { active: true, path: normalized, lastKey: undefined, onNext, onError };
      docListeners.add(entry);
      queueMicrotask(() => emitDoc(entry));
      safeNotify(() => observer?.onOperation?.({
        adapter: 'memory',
        operation: 'subscribeDocument',
        path: normalized,
        durationMs: Date.now() - start,
        ok: true,
      }));
      return () => {
        entry.active = false;
        docListeners.delete(entry);
      };
    },
    subscribeCollection: (path, constraints, onNext, onError) => {
      const start = Date.now();
      return subscribeQuery(normalizePath(path), false, constraints, onNext, onError, start);
    },
    subscribeCollectionGroup: (collectionId, constraints, onNext, onError) =>
      subscribeQuery(collectionId, true, constraints, onNext, onError, Date.now()),
    aggregateCollection: (path, spec, constraints = []) => {
      const normalized = normalizePath(path);
      return observeOperation(
        observer,
        'memory',
        'aggregateCollection',
        async () => computeAggregate(store, spec, constraints, normalized, false),
        { path: normalized },
      );
    },
    aggregateCollectionGroup: (id, spec, constraints = []) => observeOperation(
      observer,
      'memory',
      'aggregateCollectionGroup',
      async () => computeAggregate(store, spec, constraints, id, true),
      { path: id },
    ),
    findNearestCollection: (path, vector, constraints = []) => {
      const normalized = normalizePath(path);
      return observeOperation(
        observer,
        'memory',
        'findNearestCollection',
        async () => runVectorQuery(store, vector, constraints, normalized, false),
        { path: normalized, docCount: snaps => snaps.length },
      );
    },
    findNearestCollectionGroup: (id, vector, constraints = []) => observeOperation(
      observer,
      'memory',
      'findNearestCollectionGroup',
      async () => runVectorQuery(store, vector, constraints, id, true),
      { path: id, docCount: snaps => snaps.length },
    ),
    createBatch() {
      const writes: Write[] = [];
      let committed = false;
      const checkOpen = () => {
        if (committed) {
          throw new OdmError('invalid-argument', 'Batch has already been committed', { operation: 'batch.commit' });
        }
      };
      return {
        ...queueWrites(writes, cloneData, checkOpen),
        commit: () => observeOperation(
          observer,
          'memory',
          'batch.commit',
          async () => {
            checkOpen();
            assertBatchLimit(writes.length, MAX_BATCH_WRITES);
            committed = true;
            commit(writes);
          },
          { docCount: () => writes.length },
        ),
      };
    },
    runTransaction: callback => observeOperation(
      observer,
      'memory',
      'runTransaction',
      async () => {
        const maxAttempts = 5;
        for (let attempt = 0; attempt < maxAttempts; attempt++) {
          const initial = store;
          const reads = new Set<string>();
          const writes: Write[] = [];
          let open = true;
          const checkOpen = () => {
            if (!open) {
              throw new OdmError('invalid-argument', 'Transaction has already completed', {
                operation: 'transaction',
              });
            }
          };
          let result: Awaited<ReturnType<typeof callback>>;
          try {
            result = await callback({
              ...queueWrites(writes, cloneData, checkOpen),
              async get(path) {
                checkOpen();
                const normalized = normalizePath(path);
                if (writes.length > 0) {
                  throw new OdmError('invalid-argument', 'Transaction reads must precede writes', {
                    operation: 'transaction.get',
                    path: normalized,
                  });
                }
                reads.add(normalized);
                return snapshot(normalized, initial.get(normalized));
              },
            });
          } catch (err) {
            if (!(err instanceof OdmError) && !(err instanceof UserCallbackError)) {
              throw new UserCallbackError(err);
            }
            throw err;
          } finally {
            open = false;
          }
          if ([...reads].every(path => initial.get(path) === store.get(path))) {
            commit(writes);
            return result;
          }
          safeNotify(() => observer?.onRetry?.({
            adapter: 'memory',
            operation: 'runTransaction',
            attempt: attempt + 1,
            maxAttempts,
            error: new TransactionConflictError('Transaction conflicted with concurrent writes', {
              operation: 'runTransaction',
            }),
          }));
        }
        throw new TransactionConflictError('Transaction conflicted with concurrent writes', {
          operation: 'runTransaction',
        });
      },
      { preserveUserErrors: true },
    ),
    encodeValue,
    nowTimestamp: MemoryTimestamp.now,
    clear: () => {
      store = new Map();
      notifyListeners();
    },
    dump: () => new Map([...store].map(([path, data]) => [path, cloneData(data)])),
  };
}
