import { isFieldValueSentinel, isTimestampLike } from '../types/firestore';
import type { TimestampLike, WhereFilterOp } from '../types/firestore';
import { isPlainObject } from '../types/plain-object';
import { getFieldByPath, projectFields, queueWrites } from './shared';
import type { Write } from './shared';
import type {
  AggregateResult, AggregateSpec, DocumentSnapshotLike, FirestoreAdapter, QueryConstraintSpec,
} from './types';

type DocumentData = Record<string, unknown>;
type Store = Map<string, DocumentData>;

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

function cloneValueInner(value: unknown, ancestors: WeakSet<object>): unknown {
  if (isFieldValueSentinel(value)) {
    if (value.__odmFieldValue === 'arrayUnion' || value.__odmFieldValue === 'arrayRemove') {
      return Object.freeze({ ...value, elements: Object.freeze(value.elements.map(item => cloneValueInner(item, ancestors))) });
    }
    return value;
  }
  if (value instanceof Date) return new Date(value.getTime());
  if (isTimestampLike(value)) return new MemoryTimestamp(value.seconds, value.nanoseconds);
  if (value instanceof Uint8Array) return new Uint8Array(value);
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
}

type IncrementDiagnostics = {
  readonly path: string;
  readonly field: string;
  readonly notify: (info: NonNumericIncrementInfo) => void;
};

function childDiagnostics(diagnostics: IncrementDiagnostics | undefined, key: string): IncrementDiagnostics | undefined {
  return diagnostics && { ...diagnostics, field: diagnostics.field === '' ? key : `${diagnostics.field}.${key}` };
}

const deleted = Symbol('deleted field');

function setField(data: DocumentData, field: string, value: unknown): void {
  const keys = field.split('.');
  const last = keys.pop();
  if (last === undefined || last === '' || keys.includes('')) throw new Error(`Invalid field path: ${field}`);
  let parent = data;
  for (const key of keys) {
    const child = ownValue(parent, key);
    if (isPlainObject(child)) {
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
          if (!includesValue(result, element)) result.push(cloneValue(element));
        }
        return result;
      }
      case 'arrayRemove': return array.filter(element => !includesValue(value.elements, element)).map(cloneValue);
      case 'deleteField': return deleted;
    }
  }
  if (!isPlainObject(value) || isTimestampLike(value)) return cloneValue(value);
  return resolveMap(value, previous, now, merge, diagnostics);
}

function resolveMap(
  value: DocumentData,
  previous: unknown,
  now: MemoryTimestamp,
  merge = false,
  diagnostics?: IncrementDiagnostics,
): DocumentData {
  const entries = Object.entries(value);
  const output = merge && entries.length > 0 && isPlainObject(previous) && !isTimestampLike(previous)
    ? cloneData(previous)
    : {};
  for (const [key, entry] of entries) {
    const resolved = resolveValue(entry, ownValue(previous, key), now, merge, childDiagnostics(diagnostics, key));
    if (resolved === deleted) delete output[key];
    else setOwnValue(output, key, resolved);
  }
  return output;
}

function applyWrite(
  store: Store,
  write: Write,
  now: MemoryTimestamp,
  report?: (info: NonNumericIncrementInfo) => void,
): void {
  const { path } = write;
  // Overlapping mergeFields can reach the same field twice; report it once per write.
  const seen = new Set<string>();
  const notify = report && ((info: NonNumericIncrementInfo): void => {
    const key = `${info.path}\0${info.field}`;
    if (seen.has(key)) return;
    seen.add(key);
    report(info);
  });
  const root = notify && { path, field: '', notify };
  const at = (field: string) => root && { ...root, field };
  const previous = store.get(path);
  switch (write.type) {
    case 'create':
      if (previous !== undefined) throw new Error(`Document already exists: ${path}`);
      store.set(path, resolveMap(write.data, undefined, now, false, root));
      return;
    case 'set': {
      const fields = write.options?.mergeFields;
      if (fields === undefined) {
        const data = Object.keys(write.data).length === 0 && write.options?.merge && previous !== undefined
          ? previous
          : resolveMap(write.data, write.options?.merge === true ? previous : undefined, now, write.options?.merge, root);
        store.set(path, data);
        return;
      }
      const merged = cloneData(previous ?? {});
      for (const field of fields) {
        const value = getFieldByPath(write.data, field);
        if (value === undefined) throw new Error(`Missing merge field: ${field}`);
        setField(merged, field, resolveValue(value, getFieldByPath(previous ?? {}, field), now, false, at(field)));
      }
      store.set(path, merged);
      return;
    }
    case 'update': {
      if (previous === undefined) throw new Error(`Document does not exist: ${path}`);
      const updated = cloneData(previous);
      for (const [field, value] of Object.entries(write.data)) {
        setField(updated, field, resolveValue(value, getFieldByPath(previous, field), now, false, at(field)));
      }
      store.set(path, updated);
      return;
    }
    case 'delete':
      store.delete(path);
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
  if (Array.isArray(value)) return 6;
  return 7;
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
  if (Array.isArray(left) && Array.isArray(right)) return compareArrays(left, right);
  const entries = (value: unknown) => Object.entries(Object(value)).sort(([a], [b]) => comparePrimitive(a, b));
  return compareArrays(entries(left), entries(right));
}

function includesValue(values: readonly unknown[], value: unknown): boolean {
  return values.some(candidate => compareValues(candidate, value) === 0);
}

function matchesWhere(actual: unknown, op: WhereFilterOp, value: unknown): boolean {
  if (actual === undefined) return false;
  const comparison = compareValues(actual, value);
  const sameType = valueRank(actual) === valueRank(value);
  switch (op) {
    case '<': return sameType && comparison < 0;
    case '<=': return sameType && comparison <= 0;
    case '==': return comparison === 0;
    case '!=': return comparison !== 0;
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
  const where = constraints.filter(spec => spec.type === 'where');
  const explicitOrder = constraints.filter(spec => spec.type === 'orderBy');
  const order = [...explicitOrder];
  const lastDirection = order.at(-1)?.direction;
  const inequalityFields = new Set(where
    .filter(spec => ['<', '<=', '>', '>=', '!=', 'not-in'].includes(spec.op))
    .map(spec => spec.field));
  for (const field of [...inequalityFields].sort()) {
    if (field !== '__name__' && !order.some(spec => spec.field === field)) {
      order.push({ type: 'orderBy', field, direction: lastDirection });
    }
  }
  const start = constraints.filter(spec => spec.type === 'startAt' || spec.type === 'startAfter').at(-1);
  const end = constraints.filter(spec => spec.type === 'endAt' || spec.type === 'endBefore').at(-1);
  const limits = constraints.filter(spec => 'count' in spec);
  const scopeParts = scope.split('/');
  const docKey = (path: string) => group ? path : path.slice(path.lastIndexOf('/') + 1);
  const valueAt = ([path, data]: [string, DocumentData], field: string) =>
    field === '__name__' ? docKey(path) : getFieldByPath(data, field);
  const compareField = (field: string, left: unknown, right: unknown) =>
    // Firestore compares collection-group document keys segment by segment.
    group && field === '__name__' && typeof left === 'string' && typeof right === 'string' && left !== right
      ? compareArrays(left.split('/'), right.split('/'))
      : compareValues(left, right);

  let rows = [...store].filter(row => {
    const parts = row[0].split('/');
    const inScope = group
      ? parts.at(-2) === scope
      : parts.length === scopeParts.length + 1 && row[0].startsWith(`${scope}/`);
    return inScope && order.every(spec => valueAt(row, spec.field) !== undefined) &&
      where.every(spec => matchesWhere(valueAt(row, spec.field), spec.op, spec.value));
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
    if (cursor.values.length > Math.max(explicitOrder.length, 1)) throw new Error('Too many cursor values');
    rows = rows.filter(row => {
      let comparison = 0;
      for (const [index, value] of cursor.values.entries()) {
        const field = order[index]?.field ?? '__name__';
        comparison = compareField(field, valueAt(row, field), value) * direction(index);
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
    if (!Number.isInteger(limit.count) || limit.count < 0) throw new Error('Invalid query limit');
    if (limit.type === 'limitToLast' && explicitOrder.length === 0) throw new Error('limitToLast requires orderBy');
    rows = limit.type === 'limit' ? rows.slice(0, limit.count) : rows.slice(Math.max(0, rows.length - limit.count));
  }
  const selectedFields = constraints.filter(spec => spec.type === 'select').at(-1)?.fields;
  return rows.map(([path, data]) => snapshot(path, selectedFields === undefined ? data : projectFields(data, selectedFields)));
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
          if (typeof value === 'number' && Number.isFinite(value)) total += value;
        }
        setOwnValue(result, key, total);
        break;
      }
      case 'average': {
        let total = 0;
        let count = 0;
        for (const doc of docs) {
          const value = getFieldByPath(doc.data() ?? {}, entry.field);
          if (typeof value === 'number' && Number.isFinite(value)) {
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
  let store: Store = new Map();
  function commit(writes: readonly Write[]): void {
    const next = new Map(store);
    const now = MemoryTimestamp.now();
    const events: NonNumericIncrementInfo[] = [];
    for (const write of writes) applyWrite(next, write, now, notify && (info => { events.push(info); }));
    store = next;
    // Only a committed write may notify; a rolled-back batch or transaction never reaches this point.
    if (notify) for (const info of events) notify(info);
  }

  return {
    kind: 'memory',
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
    getDocument: async path => snapshot(path, store.get(path)),
    getDocuments: async paths => paths.map(path => snapshot(path, store.get(path))),
    createDocument: async (path, data) => commit([{ type: 'create', path, data }]),
    setDocument: async (path, data, options) => commit([{ type: 'set', path, data, options }]),
    updateDocument: async (path, data) => commit([{ type: 'update', path, data }]),
    deleteDocument: async path => commit([{ type: 'delete', path }]),
    queryCollection: async (path, constraints = []) => runQuery(store, constraints, path, false),
    queryCollectionGroup: async (id, constraints = []) => runQuery(store, constraints, id, true),
    aggregateCollection: async (path, spec, constraints = []) => computeAggregate(store, spec, constraints, path, false),
    aggregateCollectionGroup: async (id, spec, constraints = []) => computeAggregate(store, spec, constraints, id, true),
    createBatch() {
      const writes: Write[] = [];
      let committed = false;
      const checkOpen = () => {
        if (committed) throw new Error('Batch has already been committed');
      };
      return {
        ...queueWrites(writes, cloneData, checkOpen),
        async commit() {
          checkOpen();
          committed = true;
          commit(writes);
        },
      };
    },
    async runTransaction(callback) {
      for (let attempt = 0; attempt < 5; attempt++) {
        const initial = store;
        const reads = new Set<string>();
        const writes: Write[] = [];
        const result = await callback({
          ...queueWrites(writes, cloneData),
          async get(path) {
            if (writes.length > 0) throw new Error('Transaction reads must precede writes');
            reads.add(path);
            return snapshot(path, initial.get(path));
          },
        });
        if ([...reads].every(path => initial.get(path) === store.get(path))) {
          commit(writes);
          return result;
        }
      }
      throw new Error('Transaction conflicted with concurrent writes');
    },
    encodeValue: cloneValue,
    nowTimestamp: MemoryTimestamp.now,
    clear: () => { store = new Map(); },
    dump: () => new Map([...store].map(([path, data]) => [path, cloneData(data)])),
  };
}
