import { describe, expect, expectTypeOf, it, vi } from 'vitest';
import { z } from 'zod/v4';
import {
  createMemoryAdapter,
  defineModel,
  deleteField,
  DocumentAlreadyExistsError,
  DocumentNotFoundError,
  OdmError,
  QueryConstraintError,
} from '../../src/index';
import type { ModelArchivedData, SelectResult, TimestampLike } from '../../src/index';
import { createAdminAdapter } from '../../src/adapters/admin';
import { normalizeAdapterError, planLimits, UserCallbackError, validateQueryConstraints } from '../../src/adapters/shared';

const webMocks = vi.hoisted(() => {
  const getDocs = vi.fn(async () => ({ docs: [] as unknown[] }));
  const txGet = vi.fn(async (ref: { path: string; id: string }) => ({
    id: ref.id,
    ref,
    exists: () => false,
    data: () => undefined,
  }));
  const runTransaction = vi.fn(async (_db: unknown, cb: (tx: unknown) => Promise<unknown>) =>
    cb({ get: txGet, set: vi.fn(), update: vi.fn(), delete: vi.fn() }),
  );
  return { getDocs, txGet, runTransaction };
});

vi.mock('firebase/firestore', () => ({
  arrayRemove: (...elements: unknown[]) => ({ __mock: 'arrayRemove', elements }),
  arrayUnion: (...elements: unknown[]) => ({ __mock: 'arrayUnion', elements }),
  average: (field: string) => ({ __mock: 'average', field }),
  collection: (_db: unknown, path: string) => ({ path }),
  collectionGroup: (_db: unknown, id: string) => ({ id }),
  count: () => ({ __mock: 'count' }),
  deleteDoc: vi.fn(async () => {}),
  deleteField: () => ({ __mock: 'deleteField' }),
  doc: (_dbOrCol: unknown, path?: string) => {
    const p = path ?? 'auto/id';
    return { path: p, id: p.slice(p.lastIndexOf('/') + 1) };
  },
  documentId: () => '__name__',
  endAt: (...values: unknown[]) => ({ type: 'endAt', values }),
  endBefore: (...values: unknown[]) => ({ type: 'endBefore', values }),
  getAggregateFromServer: vi.fn(async () => ({ data: () => ({}) })),
  getDoc: vi.fn(async () => ({ id: 'x', ref: { path: 'c/x' }, exists: () => false, data: () => undefined })),
  getDocs: webMocks.getDocs,
  increment: (n: number) => ({ __mock: 'increment', n }),
  limit: (n: number) => ({ type: 'limit', n }),
  limitToLast: (n: number) => ({ type: 'limitToLast', n }),
  orderBy: (field: string, dir?: string) => ({ type: 'orderBy', field, dir }),
  query: (base: unknown, ...constraints: unknown[]) => ({ base, constraints }),
  runTransaction: webMocks.runTransaction,
  serverTimestamp: () => ({ __mock: 'serverTimestamp' }),
  setDoc: vi.fn(async () => {}),
  startAfter: (...values: unknown[]) => ({ type: 'startAfter', values }),
  startAt: (...values: unknown[]) => ({ type: 'startAt', values }),
  sum: (field: string) => ({ __mock: 'sum', field }),
  Timestamp: { now: () => ({ seconds: 1, nanoseconds: 0, toDate: () => new Date(1000), toMillis: () => 1000 }) },
  updateDoc: vi.fn(async () => {}),
  where: (...args: unknown[]) => ({ type: 'where', args }),
  writeBatch: vi.fn(() => ({ set: vi.fn(), update: vi.fn(), delete: vi.fn(), commit: vi.fn(async () => {}) })),
}));

import { createWebAdapter } from '../../src/adapters/web';

describe('r11 core P1 fixes', () => {
  it('P1-1: onlyDeleted() does not add redundant deletedAt != null for non-null range or not-in filters', async () => {
    const Post = defineModel({
      name: 'posts',
      schema: z.object({ title: z.string(), status: z.string(), deletedAt: z.date().nullable().optional() }),
      softDelete: true,
    });
    const adapter = createMemoryAdapter();
    const d0 = new Date('2026-01-01T00:00:00Z');
    const d1 = new Date('2026-01-02T00:00:00Z');
    const d2 = new Date('2026-01-03T00:00:00Z');
    await adapter.createDocument('posts/active', { title: 'a', status: 'open', deletedAt: null });
    await adapter.createDocument('posts/old', { title: 'b', status: 'open', deletedAt: d0 });
    await adapter.createDocument('posts/new-x', { title: 'c', status: 'x', deletedAt: d1 });
    await adapter.createDocument('posts/new-open', { title: 'd', status: 'open', deletedAt: d2 });

    const posts = Post.collection(adapter);
    const rows = await posts.onlyDeleted().where('deletedAt', '>', d0).where('status', '!=', 'x').get({ validate: false });
    expect(rows.map(r => r.id)).toEqual(['new-open']);

    const notInRows = await posts.onlyDeleted().where('deletedAt', 'not-in', [d1]).get({ validate: false });
    expect(notInRows.map(r => r.id).sort()).toEqual(['new-open', 'old']);
  });

  it('P1-2: ModelArchivedData omits existing archivedAt to avoid impossible intersection types', () => {
    const Custom = defineModel({
      name: 'custom_archive',
      schema: z.object({ title: z.string(), archivedAt: z.string() }),
      timestamps: false,
    });
    const CustomNoId = defineModel({
      name: 'custom_archive_no_id',
      schema: z.object({ title: z.string(), archivedAt: z.string() }),
      timestamps: false,
      injectId: false,
    });
    const UnionModel = defineModel({
      name: 'union_archive',
      schema: z.union([
        z.object({ kind: z.literal('a'), archivedAt: z.string(), a: z.number() }),
        z.object({ kind: z.literal('b'), b: z.boolean() }),
      ]),
    });

    type Archived = ModelArchivedData<typeof Custom>;
    expectTypeOf<Archived['archivedAt']>().toEqualTypeOf<TimestampLike | undefined>();
    expectTypeOf<ModelArchivedData<typeof CustomNoId>['archivedAt']>().toEqualTypeOf<TimestampLike | undefined>();
    type UnionA = Extract<ModelArchivedData<typeof UnionModel>, { kind: 'a' }>;
    expectTypeOf<UnionA['archivedAt']>().toEqualTypeOf<TimestampLike | undefined>();
  });

  it('P1-3: limit(0) validates cursor count consistently across memory, admin, and web adapters', async () => {
    const bad = [
      { type: 'startAt' as const, values: [1, 2] },
      { type: 'limit' as const, count: 0 },
    ];
    expect(() => validateQueryConstraints(bad)).toThrow(QueryConstraintError);
    expect(() => planLimits(bad)).toThrow(QueryConstraintError);

    const memory = createMemoryAdapter();
    await expect(memory.queryCollection('items', bad)).rejects.toBeInstanceOf(QueryConstraintError);
    await expect(memory.aggregateCollection('items', { n: { type: 'count' } }, bad)).rejects.toBeInstanceOf(QueryConstraintError);

    const get = vi.fn(async () => ({ docs: [] }));
    const admin = createAdminAdapter({ collection: () => ({ get }) } as never);
    await expect(admin.queryCollection('items', bad)).rejects.toBeInstanceOf(QueryConstraintError);
    expect(get).not.toHaveBeenCalled();

    const web = createWebAdapter({} as never);
    await expect(web.queryCollection('items', bad)).rejects.toBeInstanceOf(QueryConstraintError);
    expect(webMocks.getDocs).not.toHaveBeenCalled();

    // Still permits implicit inequality field + implicit __name__ tie-breaker.
    expect(() => validateQueryConstraints([
      { type: 'where', field: 'age', op: '>', value: 18 },
      { type: 'startAfter', values: [20, 'doc1'] },
    ])).not.toThrow();
    expect(() => validateQueryConstraints([
      { type: 'where', field: 'age', op: '>', value: 18 },
      { type: 'startAfter', values: [20, 'doc1', 'extra'] },
    ])).toThrow(QueryConstraintError);
  });

  it('P1-4: MemoryAdapter rejects deleteField() in create() and non-merge set(), allows it in merge set and update', async () => {
    const adapter = createMemoryAdapter();
    await expect(adapter.createDocument('items/1', { keep: 1, gone: deleteField() }))
      .rejects.toMatchObject({ code: 'invalid-argument' });
    await expect(adapter.createDocument('items/1', { nested: { gone: deleteField() } }))
      .rejects.toMatchObject({ code: 'invalid-argument' });
    await expect(adapter.setDocument('items/2', { keep: 2, gone: deleteField() }))
      .rejects.toMatchObject({ code: 'invalid-argument' });
    await expect(adapter.setDocument('items/2', { keep: 2, gone: deleteField() }, { merge: false }))
      .rejects.toMatchObject({ code: 'invalid-argument' });

    await adapter.setDocument('items/3', { keep: 3, gone: 'yes' });
    await adapter.setDocument('items/3', { gone: deleteField() }, { merge: true });
    expect((await adapter.getDocument('items/3')).data()).toEqual({ keep: 3 });

    await adapter.setDocument('items/4', { keep: 4, gone: 'yes' });
    await adapter.setDocument('items/4', { gone: deleteField() }, { mergeFields: ['gone'] });
    expect((await adapter.getDocument('items/4')).data()).toEqual({ keep: 4 });

    await adapter.setDocument('items/5', { keep: 5, gone: 'yes' });
    await adapter.updateDocument('items/5', { gone: deleteField() });
    expect((await adapter.getDocument('items/5')).data()).toEqual({ keep: 5 });
  });
});

describe('r11 core P2 fixes', () => {
  it('P2-5: SelectResult NestedValue omits null and inner undefined that projectFields never produces', () => {
    type NullableNested = SelectResult<{ id: string; a: { b: number; c: string } | null }, 'a.b'>;
    // @ts-expect-error projectFields omits 'a' instead of emitting { a: null }
    const badNull: NullableNested = { id: '1', a: null };
    void badNull;

    type OptionalNested = SelectResult<{ id: string; a?: { b: number } }, 'a.b'>;
    // @ts-expect-error under exactOptionalPropertyTypes, projectFields omits 'a' instead of emitting { a: undefined }
    const badUndef: OptionalNested = { id: '1', a: undefined };
    void badUndef;

    const okOmitted: NullableNested = { id: '1' };
    const okPresent: NullableNested = { id: '1', a: { b: 42 } };
    expect(okOmitted).toEqual({ id: '1' });
    expect(okPresent).toEqual({ id: '1', a: { b: 42 } });
  });

  it('P2-6: ArchiveCollection.find({ validate: true }) does not strip/reattach archivedAt when timestamps: false', async () => {
    const adapter = createMemoryAdapter();
    const Model = defineModel({
      name: 'no_ts_archive',
      schema: z.strictObject({ title: z.string(), archivedAt: z.string().optional() }),
      timestamps: false,
      injectId: false,
    });
    await adapter.createDocument(Model.archiveCollectionName + '/a1', { title: 'hi', archivedAt: 12345 });
    const archive = Model.collection(adapter).archiveCollection();
    await expect(archive.find(undefined, { validate: true })).rejects.toThrow();

    await adapter.setDocument(Model.archiveCollectionName + '/a1', { title: 'hi', archivedAt: '2026-01-01' });
    const rows = await archive.find(undefined, { validate: true });
    expect(rows).toEqual([{ title: 'hi', archivedAt: '2026-01-01' }]);
  });

  it('P2-7: validateQueryConstraints rejects undefined filter values and empty cursor arrays', async () => {
    const memory = createMemoryAdapter();
    await expect(memory.queryCollection('items', [{ type: 'where', field: 'n', op: '==', value: undefined }]))
      .rejects.toBeInstanceOf(QueryConstraintError);
    await expect(memory.queryCollection('items', [{ type: 'where', field: 'n', op: '!=', value: undefined }]))
      .rejects.toBeInstanceOf(QueryConstraintError);
    await expect(memory.queryCollection('items', [{ type: 'where', field: 'n', op: 'in', value: [1, undefined] }]))
      .rejects.toBeInstanceOf(QueryConstraintError);
    await expect(memory.queryCollection('items', [{ type: 'where', field: 'n', op: 'not-in', value: [undefined] }]))
      .rejects.toBeInstanceOf(QueryConstraintError);
    await expect(memory.queryCollection('items', [{ type: 'where', field: 'tags', op: 'array-contains-any', value: ['a', undefined] }]))
      .rejects.toBeInstanceOf(QueryConstraintError);
    // Sparse array hole
    // eslint-disable-next-line no-sparse-arrays
    await expect(memory.queryCollection('items', [{ type: 'where', field: 'n', op: 'in', value: [, 1] }]))
      .rejects.toBeInstanceOf(QueryConstraintError);

    for (const cursorType of ['startAt', 'startAfter', 'endAt', 'endBefore'] as const) {
      await expect(memory.queryCollection('items', [{ type: cursorType, values: [] }]))
        .rejects.toBeInstanceOf(QueryConstraintError);
      await expect(memory.queryCollection('items', [{ type: cursorType, values: [undefined] }]))
        .rejects.toBeInstanceOf(QueryConstraintError);
    }
  });

  it('P2-8: MemoryAdapter and WebAdapter reject writes and reads on a completed transaction handle', async () => {
    const memory = createMemoryAdapter();
    let capturedMemTx: Parameters<Parameters<typeof memory.runTransaction>[0]>[0] | undefined;
    await memory.runTransaction(async tx => {
      capturedMemTx = tx;
      tx.set('items/ok', { n: 1 });
    });
    expect(() => capturedMemTx!.set('items/after', { n: 999 })).toThrow(OdmError);
    expect(() => capturedMemTx!.update('items/ok', { n: 2 })).toThrow(OdmError);
    expect(() => capturedMemTx!.delete('items/ok')).toThrow(OdmError);
    await expect(capturedMemTx!.get('items/ok')).rejects.toBeInstanceOf(OdmError);
    expect((await memory.getDocument('items/after')).exists).toBe(false);

    const web = createWebAdapter({} as never);
    let capturedWebTx: Parameters<Parameters<typeof web.runTransaction>[0]>[0] | undefined;
    await web.runTransaction(async tx => {
      capturedWebTx = tx;
    });
    expect(() => capturedWebTx!.set('items/after', { n: 999 })).toThrow(OdmError);
    expect(() => capturedWebTx!.update('items/after', { n: 2 })).toThrow(OdmError);
    expect(() => capturedWebTx!.delete('items/after')).toThrow(OdmError);
    await expect(capturedWebTx!.get('items/after')).rejects.toBeInstanceOf(OdmError);
  });

  it('P2-9: normalizeAdapterError and UserCallbackError handle Object.create(null) without throwing TypeError', () => {
    const nullProto = Object.create(null) as Record<string, unknown>;
    const normalized = normalizeAdapterError(nullProto, { operation: 'getDocument' });
    expect(normalized).toBeInstanceOf(OdmError);
    expect(normalized.code).toBe('internal');
    expect(normalized.message).toBe('[Unstringifiable error]');

    const wrapped = new UserCallbackError(nullProto);
    expect(wrapped.message).toBe('[Unstringifiable error]');
    expect(wrapped.originalError).toBe(nullProto);
  });

  it('P2-10: DocumentNotFoundError and DocumentAlreadyExistsError unify path, id, and message with options.path', () => {
    const nf = new DocumentNotFoundError('', undefined, { path: 'users/u1' });
    expect(nf.path).toBe('users/u1');
    expect(nf.id).toBe('u1');
    expect(nf.message).toBe('Document not found: users/u1');

    const ae = new DocumentAlreadyExistsError('', undefined, { path: 'users/u2' });
    expect(ae.path).toBe('users/u2');
    expect(ae.id).toBe('u2');
    expect(ae.message).toBe('Document already exists: users/u2');

    const explicitId = new DocumentNotFoundError('', 'custom', { path: 'users/u3' });
    expect(explicitId.path).toBe('users/u3');
    expect(explicitId.id).toBe('custom');
  });
});
