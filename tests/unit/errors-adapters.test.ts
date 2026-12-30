import { beforeEach, describe, expect, expectTypeOf, it, vi } from 'vitest';
import {
  DocumentAlreadyExistsError,
  DocumentNotFoundError,
  InvalidPathError,
  MigrationError,
  OdmError,
  PartialBulkWriteError,
  PermissionDeniedError,
  QueryConstraintError,
  QuotaExceededError,
  TransactionConflictError,
  UnsupportedOperationError,
} from '../../src/core/errors';
import {
  assertBatchLimit,
  isAdapterCodedError,
  MAX_BATCH_WRITES,
  normalizeAdapterError,
  validateQueryConstraints,
} from '../../src/adapters/shared';
import { createMemoryAdapter } from '../../src/adapters/memory';
import { createAdminAdapter } from '../../src/adapters/admin';
import type { OdmOperationEvent, OdmRetryEvent } from '../../src/adapters/types';
import type { PartialWithFieldValue, WithFieldValue } from '../../src/types/firestore-values';
import type { FieldPath, PathValue, WhereValue } from '../../src/types/field-paths';

const webMocks = vi.hoisted(() => {
  const docsStore = new Map<string, Record<string, unknown>>();
  const getDoc = vi.fn(async (ref: { path: string; id: string }) => {
    const data = docsStore.get(ref.path);
    return {
      id: ref.id,
      ref,
      exists: () => data !== undefined,
      data: () => data,
    };
  });
  const getDocs = vi.fn(async () => ({ docs: [] as unknown[] }));
  const writeBatchCommit = vi.fn(async () => {});
  const writeBatch = vi.fn(() => ({
    set: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    commit: writeBatchCommit,
  }));
  const txGet = vi.fn(async (ref: { path: string; id: string }) => {
    const data = docsStore.get(ref.path);
    return {
      id: ref.id,
      ref,
      exists: () => data !== undefined,
      data: () => data,
    };
  });
  const txSet = vi.fn();
  const txUpdate = vi.fn();
  const txDelete = vi.fn();
  const runTransaction = vi.fn(async (_db: unknown, cb: (tx: unknown) => Promise<unknown>) => {
    return cb({ get: txGet, set: txSet, update: txUpdate, delete: txDelete });
  });
  const doc = vi.fn((_dbOrCol: unknown, path?: string) => {
    const p = path ?? 'auto/id';
    const id = p.slice(p.lastIndexOf('/') + 1);
    return { path: p, id };
  });
  const collection = vi.fn((_db: unknown, path: string) => ({ path }));
  const where = vi.fn((...args: unknown[]) => ({ type: 'where', args }));
  const query = vi.fn((base: unknown, ...constraints: unknown[]) => ({ base, constraints }));
  const documentId = vi.fn(() => '__name__');
  const setDoc = vi.fn(async () => {});
  const updateDoc = vi.fn(async () => {});
  const deleteDoc = vi.fn(async () => {});
  return {
    docsStore,
    getDoc,
    getDocs,
    writeBatch,
    writeBatchCommit,
    txGet,
    txSet,
    txUpdate,
    txDelete,
    runTransaction,
    doc,
    collection,
    where,
    query,
    documentId,
    setDoc,
    updateDoc,
    deleteDoc,
  };
});

vi.mock('firebase/firestore', () => ({
  arrayRemove: (...elements: unknown[]) => ({ __mock: 'arrayRemove', elements }),
  arrayUnion: (...elements: unknown[]) => ({ __mock: 'arrayUnion', elements }),
  average: (field: string) => ({ __mock: 'average', field }),
  collection: webMocks.collection,
  collectionGroup: (db: unknown, id: string) => ({ db, id }),
  count: () => ({ __mock: 'count' }),
  deleteDoc: webMocks.deleteDoc,
  deleteField: () => ({ __mock: 'deleteField' }),
  doc: webMocks.doc,
  documentId: webMocks.documentId,
  endAt: (...values: unknown[]) => ({ type: 'endAt', values }),
  endBefore: (...values: unknown[]) => ({ type: 'endBefore', values }),
  getAggregateFromServer: vi.fn(async () => ({ data: () => ({}) })),
  getDoc: webMocks.getDoc,
  getDocs: webMocks.getDocs,
  increment: (n: number) => ({ __mock: 'increment', n }),
  limit: (n: number) => ({ type: 'limit', n }),
  limitToLast: (n: number) => ({ type: 'limitToLast', n }),
  orderBy: (field: string, dir?: string) => ({ type: 'orderBy', field, dir }),
  query: webMocks.query,
  runTransaction: webMocks.runTransaction,
  serverTimestamp: () => ({ __mock: 'serverTimestamp' }),
  setDoc: webMocks.setDoc,
  startAfter: (...values: unknown[]) => ({ type: 'startAfter', values }),
  startAt: (...values: unknown[]) => ({ type: 'startAt', values }),
  sum: (field: string) => ({ __mock: 'sum', field }),
  Timestamp: { now: () => ({ seconds: 1, nanoseconds: 0, toDate: () => new Date(1000), toMillis: () => 1000 }) },
  updateDoc: webMocks.updateDoc,
  where: webMocks.where,
  writeBatch: webMocks.writeBatch,
}));

import { createWebAdapter } from '../../src/adapters/web';

describe('error hierarchy', () => {
  it('preserves backward compatibility for DocumentNotFoundError and exposes OdmError metadata', () => {
    const err = new DocumentNotFoundError('users/u1');
    expect(err).toBeInstanceOf(Error);
    expect(err).toBeInstanceOf(OdmError);
    expect(err).toBeInstanceOf(DocumentNotFoundError);
    expect(err.code).toBe('not-found');
    expect(err.path).toBe('users/u1');
    expect(err.id).toBe('u1');
    expect(err.retryable).toBe(false);
    expect(err.message).toBe('Document not found: users/u1');

    const cause = new Error('root cause');
    const custom = new DocumentNotFoundError('users/u2', 'custom-id', {
      operation: 'getDocument',
      model: 'users',
      cause,
    });
    expect(custom.id).toBe('custom-id');
    expect(custom.operation).toBe('getDocument');
    expect(custom.model).toBe('users');
    expect(custom.cause).toBe(cause);
  });

  it('constructs all subclasses with expected codes and retryable flags', () => {
    expect(new DocumentAlreadyExistsError('users/u1').code).toBe('already-exists');
    expect(new TransactionConflictError().code).toBe('transaction-conflict');
    expect(new TransactionConflictError().retryable).toBe(true);
    expect(new QueryConstraintError('bad query').code).toBe('query-constraint');
    expect(new InvalidPathError('bad path').code).toBe('invalid-path');
    expect(new PermissionDeniedError().code).toBe('permission-denied');
    expect(new QuotaExceededError().code).toBe('quota-exceeded');
    expect(new QuotaExceededError().retryable).toBe(true);
    expect(new UnsupportedOperationError('nope').code).toBe('unsupported-operation');
    expect(new MigrationError('mig').code).toBe('migration-error');

    const chunkErr = new Error('boom');
    const bulk = new PartialBulkWriteError(
      'partial',
      ['1', '2'],
      [{ chunkIndex: 1, ids: ['3', '4'], error: chunkErr }],
      [chunkErr],
      { operation: 'bulkCreate' },
    );
    expect(bulk.code).toBe('partial-bulk-write');
    expect(bulk.succeededIds).toEqual(['1', '2']);
    expect(bulk.failedChunks).toEqual([{ chunkIndex: 1, ids: ['3', '4'], error: chunkErr }]);
    expect(bulk.errors).toEqual([chunkErr]);
    expect(bulk.operation).toBe('bulkCreate');
  });
});

describe('shared adapter utilities', () => {
  it('enforces batch limit', () => {
    expect(MAX_BATCH_WRITES).toBe(500);
    expect(() => assertBatchLimit(500)).not.toThrow();
    expect(() => assertBatchLimit(501)).toThrow(QueryConstraintError);
    expect(() => assertBatchLimit(6, 5)).toThrow(QueryConstraintError);
  });

  it('validates Firestore query constraints', () => {
    expect(() => validateQueryConstraints([])).not.toThrow();
    expect(() => validateQueryConstraints([
      { type: 'where', field: 'a', op: 'in', value: Array.from({ length: 30 }, (_, i) => i) },
    ])).not.toThrow();
    expect(() => validateQueryConstraints([
      { type: 'where', field: 'a', op: 'in', value: [] },
    ])).toThrow(QueryConstraintError);
    expect(() => validateQueryConstraints([
      { type: 'where', field: 'a', op: 'in', value: Array.from({ length: 31 }, (_, i) => i) },
    ])).toThrow(QueryConstraintError);
    expect(() => validateQueryConstraints([
      { type: 'where', field: 'a', op: 'not-in', value: Array.from({ length: 11 }, (_, i) => i) },
    ])).toThrow(QueryConstraintError);
    expect(() => validateQueryConstraints([
      { type: 'where', field: 'tags', op: 'array-contains', value: 'x' },
      { type: 'where', field: 'roles', op: 'array-contains-any', value: ['admin'] },
    ])).toThrow(QueryConstraintError);
    expect(() => validateQueryConstraints([
      { type: 'where', field: 'a', op: '!=', value: 1 },
      { type: 'where', field: 'b', op: 'not-in', value: [2] },
    ])).toThrow(QueryConstraintError);
    expect(() => validateQueryConstraints([
      { type: 'where', field: 'a', op: '!=', value: 1 },
      { type: 'where', field: 'a', op: '!=', value: 2 },
    ])).not.toThrow();
  });

  it('normalizes gRPC numeric, uppercase, and Web error codes preserving cause', () => {
    const existing = new QueryConstraintError('already odm');
    expect(normalizeAdapterError(existing)).toBe(existing);

    const cases: Array<[unknown, new (...args: never[]) => OdmError, string]> = [
      [Object.assign(new Error('nf'), { code: 5 }), DocumentNotFoundError, 'not-found'],
      [Object.assign(new Error('nf'), { code: 'NOT_FOUND' }), DocumentNotFoundError, 'not-found'],
      [Object.assign(new Error('nf'), { code: 'not-found' }), DocumentNotFoundError, 'not-found'],
      [Object.assign(new Error('ae'), { code: 6 }), DocumentAlreadyExistsError, 'already-exists'],
      [Object.assign(new Error('ae'), { code: 'ALREADY_EXISTS' }), DocumentAlreadyExistsError, 'already-exists'],
      [Object.assign(new Error('ab'), { code: 10 }), TransactionConflictError, 'transaction-conflict'],
      [Object.assign(new Error('ab'), { code: 'aborted' }), TransactionConflictError, 'transaction-conflict'],
      [Object.assign(new Error('pd'), { code: 7 }), PermissionDeniedError, 'permission-denied'],
      [Object.assign(new Error('pd'), { code: 'PERMISSION_DENIED' }), PermissionDeniedError, 'permission-denied'],
      [Object.assign(new Error('re'), { code: 8 }), QuotaExceededError, 'quota-exceeded'],
      [Object.assign(new Error('re'), { code: 'resource-exhausted' }), QuotaExceededError, 'quota-exceeded'],
      [Object.assign(new Error('ia'), { code: 3 }), OdmError, 'invalid-argument'],
      [Object.assign(new Error('ia'), { code: 'INVALID_ARGUMENT' }), OdmError, 'invalid-argument'],
      [Object.assign(new Error('un'), { code: 12 }), UnsupportedOperationError, 'unsupported-operation'],
      [Object.assign(new Error('un'), { code: 'UNIMPLEMENTED' }), UnsupportedOperationError, 'unsupported-operation'],
      [Object.assign(new Error('ua'), { code: 14 }), OdmError, 'unavailable'],
      [Object.assign(new Error('ua'), { code: 'UNAVAILABLE' }), OdmError, 'unavailable'],
      [Object.assign(new Error('de'), { code: 4 }), OdmError, 'deadline-exceeded'],
      [Object.assign(new Error('de'), { code: 'DEADLINE_EXCEEDED' }), OdmError, 'deadline-exceeded'],
      [new Error('mystery'), OdmError, 'internal'],
    ];

    for (const [raw, ExpectedClass, expectedCode] of cases) {
      const normalized = normalizeAdapterError(raw, { operation: 'op', path: 'users/1', model: 'users' });
      expect(normalized).toBeInstanceOf(ExpectedClass);
      expect(normalized.code).toBe(expectedCode);
      expect(normalized.cause).toBe(raw);
      expect(normalized.operation).toBe('op');
      expect(normalized.path).toBe('users/1');
      expect(normalized.model).toBe('users');
    }
  });
});

describe('MemoryAdapter hardening', () => {
  it('exposes capabilities and emits observer events including retries', async () => {
    const ops: OdmOperationEvent[] = [];
    const retries: OdmRetryEvent[] = [];
    const adapter = createMemoryAdapter({
      observer: {
        onOperation: event => ops.push(event),
        onRetry: event => retries.push(event),
      },
    });
    expect(adapter.capabilities).toEqual({
      supportsBatchCreate: true,
      supportsServerProjection: true,
      supportsBatchGet: true,
      supportsRealtime: true,
      supportsVectorSearch: true,
      maxBatchWrites: 500,
    });

    await adapter.createDocument('items/a', { count: 0 });
    await Promise.all([
      adapter.runTransaction(async tx => {
        const snap = await tx.get('items/a');
        await new Promise(resolve => setTimeout(resolve, 10));
        tx.update('items/a', { count: Number(snap.data()?.count) + 1 });
      }),
      adapter.runTransaction(async tx => {
        const snap = await tx.get('items/a');
        tx.update('items/a', { count: Number(snap.data()?.count) + 1 });
      }),
    ]);

    expect(ops.some(event => event.operation === 'createDocument' && event.ok)).toBe(true);
    expect(retries.length).toBeGreaterThanOrEqual(1);
    expect(retries[0]?.adapter).toBe('memory');
    expect((await adapter.getDocument('items/a')).data()?.count).toBe(2);
  });

  it('enforces batch limits and query constraint validation', async () => {
    const adapter = createMemoryAdapter();
    const batch = adapter.createBatch();
    for (let i = 0; i <= 500; i++) batch.set(`items/${i}`, { i });
    await expect(batch.commit()).rejects.toBeInstanceOf(QueryConstraintError);

    await expect(adapter.queryCollection('items', [
      { type: 'where', field: 'a', op: 'in', value: [] },
    ])).rejects.toBeInstanceOf(QueryConstraintError);
    await expect(adapter.aggregateCollection('items', { n: { type: 'count' } }, [
      { type: 'where', field: 'a', op: 'not-in', value: Array.from({ length: 11 }, (_, i) => i) },
    ])).rejects.toBeInstanceOf(QueryConstraintError);
  });

  it('supports cursor values for implicit inequality orderBy when explicitOrder is empty', async () => {
    const adapter = createMemoryAdapter();
    await adapter.createDocument('users/doc1', { age: 20 });
    await adapter.createDocument('users/doc2', { age: 20 });
    await adapter.createDocument('users/doc3', { age: 25 });

    const rows = await adapter.queryCollection('users', [
      { type: 'where', field: 'age', op: '>', value: 18 },
      { type: 'startAfter', values: [20, 'doc1'] },
    ]);
    expect(rows.map(row => row.id)).toEqual(['doc2', 'doc3']);
  });

  it('safely clones and compares Map, Set, RegExp, GeoPoint-like, and DocumentReference-like values', async () => {
    const adapter = createMemoryAdapter();
    const geo = { latitude: 37.5, longitude: 127.0 };
    const ref = { id: 'ref1', path: 'other/ref1' };
    const map = new Map([['k', { nested: 1 }]]);
    const set = new Set([1, 2]);
    const regex = /abc/gi;

    await adapter.createDocument('complex/a', { geo, ref, map, set, regex });
    geo.latitude = 0;
    map.set('k2', { nested: 2 });
    set.add(3);

    const data = (await adapter.getDocument('complex/a')).data();
    expect(data?.geo).toEqual({ latitude: 37.5, longitude: 127.0 });
    expect(data?.ref).toEqual(ref);
    expect(data?.ref).not.toBe(ref);
    expect(data?.map).toBeInstanceOf(Map);
    expect((data?.map as Map<string, unknown>).size).toBe(1);
    expect(data?.set).toBeInstanceOf(Set);
    expect((data?.set as Set<number>).size).toBe(2);
    expect(data?.regex).toBeInstanceOf(RegExp);
    expect((data?.regex as RegExp).source).toBe('abc');
    expect((data?.regex as RegExp).flags).toBe('gi');

    await adapter.createDocument('complex/b', { geo: { latitude: 38.0, longitude: 127.0 } });
    const ordered = await adapter.queryCollection('complex', [{ type: 'orderBy', field: 'geo' }]);
    expect(ordered.map(row => row.id)).toEqual(['a', 'b']);
  });

  it('merges dotted mergeFields as nested paths and throws OdmError subclasses', async () => {
    const adapter = createMemoryAdapter();
    await adapter.setDocument('items/dot', { a: { b: 1 }, keep: true }, { mergeFields: ['a.b', 'keep'] });
    expect((await adapter.getDocument('items/dot')).data()).toEqual({ a: { b: 1 }, keep: true });

    await expect(adapter.createDocument('items/dot', {})).rejects.toBeInstanceOf(DocumentAlreadyExistsError);
    await expect(adapter.updateDocument('items/missing', {})).rejects.toBeInstanceOf(DocumentNotFoundError);
    await expect(adapter.updateDocument('items/dot', { 'a..b': 1 })).rejects.toBeInstanceOf(InvalidPathError);
  });
});

describe('WebAdapter redesign', () => {
  beforeEach(() => {
    webMocks.docsStore.clear();
    vi.clearAllMocks();
  });

  it('defaults batchGetStrategy to getDoc and supports opt-in inQuery', async () => {
    webMocks.docsStore.set('users/1', { name: 'Ada' });
    const defaultAdapter = createWebAdapter({} as never);
    expect(defaultAdapter.capabilities).toEqual({
      supportsBatchCreate: false,
      supportsServerProjection: false,
      supportsBatchGet: false,
      supportsRealtime: true,
      supportsVectorSearch: false,
      maxBatchWrites: 500,
      maxBatchCreateWrites: 20,
    });
    const snaps = await defaultAdapter.getDocuments(['users/1', 'users/2']);
    expect(snaps.map(s => [s.id, s.exists])).toEqual([['1', true], ['2', false]]);
    expect(webMocks.getDoc).toHaveBeenCalledTimes(2);
    expect(webMocks.getDocs).not.toHaveBeenCalled();

    const inQueryAdapter = createWebAdapter({} as never, { batchGetStrategy: 'inQuery' });
    expect(inQueryAdapter.capabilities?.supportsBatchGet).toBe(true);
    await inQueryAdapter.getDocuments(['users/1', 'users/2']);
    expect(webMocks.getDocs).toHaveBeenCalledTimes(1);
  });

  it('enforces maxBatchCreateWrites and maxBatchWrites in createBatch()', async () => {
    const adapter = createWebAdapter({} as never, { maxBatchCreateWrites: 2 });
    const tooManyCreates = adapter.createBatch();
    tooManyCreates.create('items/1', { a: 1 });
    tooManyCreates.create('items/2', { a: 2 });
    tooManyCreates.create('items/3', { a: 3 });
    await expect(tooManyCreates.commit()).rejects.toBeInstanceOf(UnsupportedOperationError);
    expect(webMocks.runTransaction).not.toHaveBeenCalled();

    const tooManyWrites = adapter.createBatch();
    for (let i = 0; i <= 500; i++) tooManyWrites.set(`items/${i}`, { i });
    await expect(tooManyWrites.commit()).rejects.toBeInstanceOf(QueryConstraintError);
  });

  it('tracks update existence in applyTransactionWrites', async () => {
    const adapter = createWebAdapter({} as never);
    await expect(adapter.runTransaction(async tx => {
      tx.update('items/missing', { count: 1 });
    })).rejects.toBeInstanceOf(DocumentNotFoundError);

    webMocks.docsStore.set('items/exists', { count: 1 });
    await adapter.runTransaction(async tx => {
      tx.delete('items/exists');
      tx.update('items/exists', { count: 2 });
    }).then(
      () => { throw new Error('expected throw'); },
      err => { expect(err).toBeInstanceOf(DocumentNotFoundError); },
    );

    await adapter.runTransaction(async tx => {
      tx.create('items/new', { count: 1 });
      tx.update('items/new', { count: 2 });
    });
    expect(webMocks.txUpdate).toHaveBeenCalledTimes(1);
  });
});

describe('AdminAdapter hardening', () => {
  it('exposes capabilities, enforces batch limit, emits events, and normalizes errors', async () => {
    const ops: OdmOperationEvent[] = [];
    const batch = { create: vi.fn(), set: vi.fn(), update: vi.fn(), delete: vi.fn(), commit: vi.fn(async () => {}) };
    const db = {
      doc: (path: string) => ({
        path,
        get: async () => {
          throw Object.assign(new Error('denied'), { code: 7 });
        },
      }),
      collection: (path: string) => ({ doc: () => ({ id: `${path}-id` }) }),
      batch: () => batch,
    };

    const adapter = createAdminAdapter(db as never, {
      observer: { onOperation: event => ops.push(event) },
    });
    expect(adapter.capabilities).toEqual({
      supportsBatchCreate: true,
      supportsServerProjection: true,
      supportsBatchGet: true,
      supportsRealtime: true,
      supportsVectorSearch: true,
      maxBatchWrites: 500,
    });

    await expect(adapter.getDocument('secrets/1')).rejects.toBeInstanceOf(PermissionDeniedError);
    expect(ops.at(-1)?.ok).toBe(false);
    expect(ops.at(-1)?.error).toBeInstanceOf(PermissionDeniedError);

    const b = adapter.createBatch();
    for (let i = 0; i <= 500; i++) b.set(`items/${i}`, { i });
    await expect(b.commit()).rejects.toBeInstanceOf(QueryConstraintError);
  });
});

describe('type recursion safety', () => {
  it('treats Map, Set, RegExp, Error, GeoPointLike, and DocumentReferenceLike as leaves', () => {
    type Doc = {
      map: Map<string, number>;
      set: Set<string>;
      regex: RegExp;
      err: Error;
      geo: { latitude: number; longitude: number };
      ref: { id: string; path: string };
      nested: { title: string };
    };
    type Paths = FieldPath<Doc>;
    expectTypeOf<'map'>().toExtend<Paths>();
    expectTypeOf<'map.size'>().not.toExtend<Paths>();
    expectTypeOf<'set.size'>().not.toExtend<Paths>();
    expectTypeOf<'regex.source'>().not.toExtend<Paths>();
    expectTypeOf<'err.message'>().not.toExtend<Paths>();
    expectTypeOf<'geo.latitude'>().not.toExtend<Paths>();
    expectTypeOf<'ref.path'>().not.toExtend<Paths>();
    expectTypeOf<'nested.title'>().toExtend<Paths>();

    // Recursive self-referencing type must not hit TS2589
    interface RecursiveNode {
      value: number;
      next?: RecursiveNode;
    }
    type Wrapped = WithFieldValue<RecursiveNode>;
    type PartialWrapped = PartialWithFieldValue<RecursiveNode>;
    expectTypeOf<Wrapped>().not.toBeNever();
    expectTypeOf<PartialWrapped>().not.toBeNever();
  });

  it('preserves undefined on explicit undefined optionals, Record PathValue, and union WhereValue', () => {
    type Doc = {
      note?: string | undefined;
      strictOpt?: number;
      meta: Record<string, number>;
      tags: string | string[];
    };
    const okNote: WithFieldValue<Doc> = { note: undefined, meta: { a: 1 }, tags: 'x' };
    const okPartialNote: PartialWithFieldValue<Doc> = { note: undefined };
    expect(okNote.note).toBeUndefined();
    expect(okPartialNote.note).toBeUndefined();

    // @ts-expect-error strictOpt does not include undefined under exactOptionalPropertyTypes
    const badStrict: PartialWithFieldValue<Doc> = { strictOpt: undefined };
    expect(badStrict).toBeDefined();

    expectTypeOf<PathValue<Doc, 'meta.k'>>().toEqualTypeOf<number>();
    expectTypeOf<PathValue<Record<string, number>, 'k'>>().toEqualTypeOf<number>();
    expectTypeOf<PathValue<Record<string, { score: number }>, 'k.score'>>().toEqualTypeOf<number>();
    expectTypeOf<WhereValue<Doc['tags'], 'array-contains'>>().toEqualTypeOf<string>();
    expectTypeOf<WhereValue<Doc['tags'], 'array-contains-any'>>().toEqualTypeOf<readonly string[]>();
    expectTypeOf<WhereValue<string | number, 'array-contains'>>().toBeNever();
    expectTypeOf<WhereValue<string | number, 'array-contains-any'>>().toBeNever();
  });
});

describe('Round 2 adapter & observer regressions', () => {
  beforeEach(() => {
    webMocks.docsStore.clear();
    vi.clearAllMocks();
  });

  it('formats DocumentNotFoundError and DocumentAlreadyExistsError without trailing colon when path is empty', () => {
    const nf = normalizeAdapterError(Object.assign(new Error('missing'), { code: 5 }), { operation: 'batch.commit' });
    expect(nf).toBeInstanceOf(DocumentNotFoundError);
    expect(nf.message).toBe('Document not found: missing');

    const ae = normalizeAdapterError(Object.assign(new Error('dup'), { code: 6 }), { operation: 'batch.commit' });
    expect(ae).toBeInstanceOf(DocumentAlreadyExistsError);
    expect(ae.message).toBe('Document already exists: dup');
  });

  it('isolates throwing observer.onOperation and observer.onRetry from committed writes and original errors', async () => {
    let calls = 0;
    const adapter = createMemoryAdapter({
      observer: {
        onOperation: () => {
          calls++;
          throw new Error('observer boom');
        },
        onRetry: () => {
          throw new Error('retry observer boom');
        },
      },
    });
    await expect(adapter.createDocument('items/a', { count: 0 })).resolves.toBeUndefined();
    expect(calls).toBe(1);
    expect((await adapter.getDocument('items/a')).exists).toBe(true);

    const errBefore = calls;
    await expect(adapter.updateDocument('items/missing', { count: 1 })).rejects.toBeInstanceOf(DocumentNotFoundError);
    expect(calls).toBe(errBefore + 1);

    await Promise.all([
      adapter.runTransaction(async tx => {
        const snap = await tx.get('items/a');
        await new Promise(resolve => setTimeout(resolve, 10));
        tx.update('items/a', { count: Number(snap.data()?.count) + 1 });
      }),
      adapter.runTransaction(async tx => {
        const snap = await tx.get('items/a');
        tx.update('items/a', { count: Number(snap.data()?.count) + 1 });
      }),
    ]);
    expect((await adapter.getDocument('items/a')).data()?.count).toBe(2);
  });

  it('preserves user callback errors with .code property in runTransaction across adapters', async () => {
    const userErr = Object.assign(new Error('my domain error'), { code: 'not-found' });
    const memory = createMemoryAdapter();
    await expect(memory.runTransaction(() => { throw userErr; })).rejects.toBe(userErr);

    const web = createWebAdapter({} as never);
    await expect(web.runTransaction(() => { throw userErr; })).rejects.toBe(userErr);

    const adminDb = {
      doc: (path: string) => ({ path }),
      runTransaction: async (cb: (tx: unknown) => Promise<unknown>) => cb({
        get: async () => ({ id: 'a', ref: { path: 'items/a' }, exists: false, data: () => undefined }),
      }),
    };
    const admin = createAdminAdapter(adminDb as never);
    await expect(admin.runTransaction(() => { throw userErr; })).rejects.toBe(userErr);

    const numericErr = { code: 5, detail: 'custom' };
    await expect(memory.runTransaction(() => { throw numericErr; })).rejects.toBe(numericErr);
  });

  it('does not swallow SDK errors thrown from tx.get() in runTransaction', async () => {
    const sdkErr = Object.assign(new Error('aborted by server'), { code: 'aborted' });
    const adminDb = {
      doc: (path: string) => ({ path }),
      runTransaction: async (cb: (tx: unknown) => Promise<unknown>) => cb({
        get: async () => { throw sdkErr; },
      }),
    };
    const admin = createAdminAdapter(adminDb as never);
    await expect(admin.runTransaction(async tx => tx.get('items/a'))).rejects.toBeInstanceOf(TransactionConflictError);

    webMocks.txGet.mockRejectedValueOnce(sdkErr);
    const web = createWebAdapter({} as never);
    await expect(web.runTransaction(async tx => tx.get('items/a'))).rejects.toBeInstanceOf(TransactionConflictError);
  });

  it('does not inflate AdminAdapter batch writeCount when encodeData throws', async () => {
    const batch = { create: vi.fn(), set: vi.fn(), update: vi.fn(), delete: vi.fn(), commit: vi.fn(async () => {}) };
    const db = {
      doc: (path: string) => ({ path }),
      collection: (path: string) => ({ doc: () => ({ id: `${path}-id` }) }),
      batch: () => batch,
    };
    const adapter = createAdminAdapter(db as never);
    const b = adapter.createBatch();
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    expect(() => b.set('items/bad', circular)).toThrow(RangeError);
    for (let i = 0; i < 500; i++) b.set(`items/${i}`, { i });
    await expect(b.commit()).resolves.toBeUndefined();
    expect(batch.set).toHaveBeenCalledTimes(500);
  });

  it('counts precondition reads (create + update) against maxBatchCreateWrites in WebAdapter.createBatch()', async () => {
    const adapter = createWebAdapter({} as never, { maxBatchCreateWrites: 2 });
    const mixed = adapter.createBatch();
    mixed.create('items/1', { a: 1 });
    mixed.update('items/2', { a: 2 });
    mixed.update('items/3', { a: 3 });
    await expect(mixed.commit()).rejects.toBeInstanceOf(UnsupportedOperationError);
    expect(webMocks.runTransaction).not.toHaveBeenCalled();

    const samePath = adapter.createBatch();
    samePath.create('items/1', { a: 1 });
    samePath.update('items/1', { a: 2 });
    samePath.update('items/2', { a: 3 });
    webMocks.docsStore.set('items/2', { a: 0 });
    await expect(samePath.commit()).resolves.toBeUndefined();
    expect(webMocks.runTransaction).toHaveBeenCalledTimes(1);
  });

  it('validates maxBatchCreateWrites as a positive integer and marks unavailable/deadline-exceeded retryable', () => {
    for (const invalid of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => createWebAdapter({} as never, { maxBatchCreateWrites: invalid })).toThrow(RangeError);
    }
    const unavailable = normalizeAdapterError(Object.assign(new Error('down'), { code: 14 }));
    expect(unavailable.code).toBe('unavailable');
    expect(unavailable.retryable).toBe(true);
    const deadline = normalizeAdapterError(Object.assign(new Error('timeout'), { code: 'deadline-exceeded' }));
    expect(deadline.code).toBe('deadline-exceeded');
    expect(deadline.retryable).toBe(true);
  });
});

describe('Round 4 adapter error handling regressions', () => {
  it('recognizes all 16 standard Firestore/gRPC error codes in isAdapterCodedError', () => {
    const codes: Array<[number, string, string]> = [
      [1, 'cancelled', 'CANCELLED'],
      [2, 'unknown', 'UNKNOWN'],
      [3, 'invalid-argument', 'INVALID_ARGUMENT'],
      [4, 'deadline-exceeded', 'DEADLINE_EXCEEDED'],
      [5, 'not-found', 'NOT_FOUND'],
      [6, 'already-exists', 'ALREADY_EXISTS'],
      [7, 'permission-denied', 'PERMISSION_DENIED'],
      [8, 'resource-exhausted', 'RESOURCE_EXHAUSTED'],
      [9, 'failed-precondition', 'FAILED_PRECONDITION'],
      [10, 'aborted', 'ABORTED'],
      [11, 'out-of-range', 'OUT_OF_RANGE'],
      [12, 'unimplemented', 'UNIMPLEMENTED'],
      [13, 'internal', 'INTERNAL'],
      [14, 'unavailable', 'UNAVAILABLE'],
      [15, 'data-loss', 'DATA_LOSS'],
      [16, 'unauthenticated', 'UNAUTHENTICATED'],
    ];
    for (const [num, lower, upper] of codes) {
      expect(isAdapterCodedError({ code: num })).toBe(true);
      expect(isAdapterCodedError({ code: lower })).toBe(true);
      expect(isAdapterCodedError({ code: upper })).toBe(true);
    }
    expect(isAdapterCodedError({ code: 'custom-domain-error' })).toBe(false);
    expect(isAdapterCodedError({ code: 99 })).toBe(false);
    expect(isAdapterCodedError(new Error('no code'))).toBe(false);
  });

  it('normalizes synchronous SDK write errors thrown inside AdminAdapter.runTransaction', async () => {
    const sdkWriteErr = Object.assign(new Error('invalid write'), { code: 'invalid-argument' });
    const adminDb = {
      doc: (path: string) => ({ path }),
      runTransaction: async (cb: (tx: unknown) => Promise<unknown>) => cb({
        get: async () => ({ id: 'a', ref: { path: 'items/a' }, exists: true, data: () => ({}) }),
        create: () => { throw sdkWriteErr; },
        set: () => { throw sdkWriteErr; },
        update: () => { throw sdkWriteErr; },
        delete: () => { throw sdkWriteErr; },
      }),
    };
    const admin = createAdminAdapter(adminDb as never);
    for (const op of ['create', 'set', 'update', 'delete'] as const) {
      const err = await admin.runTransaction(async tx => {
        if (op === 'delete') tx.delete('items/a');
        else tx[op]('items/a', { a: 1 });
      }).catch(e => e);
      expect(err).toBeInstanceOf(OdmError);
      expect((err as OdmError).code).toBe('invalid-argument');
      expect((err as OdmError).cause).toBe(sdkWriteErr);
    }

    // Synchronous db.doc error during a write is also recorded in sdkErrors.
    const docErr = Object.assign(new Error('bad ref'), { code: 3 });
    const badDocDb = {
      doc: () => { throw docErr; },
      runTransaction: async (cb: (tx: unknown) => Promise<unknown>) => cb({
        get: async () => ({ id: 'a', ref: { path: 'items/a' }, exists: true, data: () => ({}) }),
        create: vi.fn(),
        set: vi.fn(),
        update: vi.fn(),
        delete: vi.fn(),
      }),
    };
    const adminBadDoc = createAdminAdapter(badDocDb as never);
    const refErr = await adminBadDoc.runTransaction(async tx => {
      tx.set('items/a', { a: 1 });
    }).catch(e => e);
    expect(refErr).toBeInstanceOf(OdmError);
    expect((refErr as OdmError).code).toBe('invalid-argument');
    expect((refErr as OdmError).cause).toBe(docErr);
  });

  it('normalizes newly recognized commit-phase SDK errors in WebAdapter.runTransaction', async () => {
    const commitErr = Object.assign(new Error('precondition failed'), { code: 'failed-precondition' });
    webMocks.runTransaction.mockRejectedValueOnce(commitErr);
    const web = createWebAdapter({} as never);
    const err = await web.runTransaction(async () => 'ok').catch(e => e);
    expect(err).toBeInstanceOf(OdmError);
    expect((err as OdmError).cause).toBe(commitErr);
  });
});
