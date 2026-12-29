import type { Firestore as AdminFirestore } from 'firebase-admin/firestore';
import type { Firestore as WebFirestore } from 'firebase/firestore';
import { beforeEach, describe, expect, expectTypeOf, it, vi } from 'vitest';
import { z } from 'zod/v4';
import { createAdminAdapter } from '../../src/adapters/admin';
import { createWebAdapter } from '../../src/adapters/web';
import { createEncoder } from '../../src/adapters/shared';
import {
  ArchiveCollection, Collection, Document, MemoryTimestamp, PartialBulkWriteError, arrayRemove, arrayUnion, createConverterPipeline,
  createDatabase, createMemoryAdapter, defineModel, deleteField, increment, isFieldValueSentinel, SchemaValidationError,
  serverTimestamp, transaction,
} from '../../src/index';
import { parseModelsYaml } from '../../src/codegen/parser';
import type { FirestoreAdapter, ModelArchivedData, PageResult, TimestampLike } from '../../src/index';
import { getFieldByPath, projectFields } from '../../src/types/object-path';
import { getDocumentParentId } from '../../src/types/paths';

const web = vi.hoisted(() => ({
  collection: vi.fn((_db: unknown, path: string) => path),
  doc: vi.fn((_db: unknown, path: string) => ({ path: path.split('/').filter(Boolean).join('/') })),
  documentId: vi.fn(() => '__name__'),
  getDocs: vi.fn(),
  query: vi.fn((path: string, ids?: readonly string[]) => ({ path, ids })),
  runTransaction: vi.fn(),
  where: vi.fn((_field: string, _op: string, ids: readonly string[]) => ids),
}));

vi.mock('firebase/firestore', async importOriginal => ({
  ...await importOriginal<typeof import('firebase/firestore')>(),
  ...web,
}));

const webDb = {} as WebFirestore;
const itemBase = z.object({ name: z.string(), score: z.number(), meta: z.object({ rank: z.number() }).optional() });
const Item = defineModel({
  name: 'items',
  schemas: { base: itemBase, get: itemBase.extend({ id: z.string() }) },
  timestamps: { enabled: false },
});

function adminSnapshot(path: string, data?: Record<string, unknown>) {
  return { id: path.split('/').at(-1)!, ref: { path }, exists: data !== undefined, data: () => data };
}

function webSnapshot(path: string, data?: Record<string, unknown>) {
  const snapshot = adminSnapshot(path, data);
  return { ...snapshot, exists: () => snapshot.exists };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('field access and encoding', () => {
  it('uses own properties for simple and dotted lookups and safely projects __proto__', () => {
    const data = { simple: 1, nested: { rank: 2, untouched: true }, ['__proto__']: { flag: true } };
    expect(getFieldByPath(data, 'simple')).toBe(1);
    expect(getFieldByPath(data, 'nested.rank')).toBe(2);
    expect(getFieldByPath(data, 'nested.missing')).toBeUndefined();
    expect(getFieldByPath(data, 'toString')).toBeUndefined();
    expect(getFieldByPath(data, 'nested.__proto__.flag')).toBeUndefined();
    expect(getFieldByPath(data, '__proto__.flag')).toBe(true);
    const projected = projectFields(data, ['simple', 'nested.rank', '__proto__.flag', 'toString']);
    expect(projected).toStrictEqual({ simple: 1, nested: { rank: 2 }, ['__proto__']: { flag: true } });
    expect(Object.getPrototypeOf(projected)).toBe(Object.prototype);
    expect(projectFields(data, ['__proto__'])).toStrictEqual({ ['__proto__']: { flag: true } });
    expect(projectFields(data, ['nested.__proto__.flag'])).toStrictEqual({});
  });

  it('preserves own __proto__ keys and encodes nested transforms', () => {
    const { encodeData } = createEncoder({
      serverTimestamp: () => 'timestamp',
      increment: value => ['increment', value],
      arrayUnion: (...values) => ['union', ...values],
      arrayRemove: (...values) => ['remove', ...values],
      deleteField: () => 'delete',
    });
    const encoded = encodeData({
      ['__proto__']: { created: serverTimestamp() },
      nested: { ['__proto__']: { count: increment(3) }, gone: deleteField() },
      add: arrayUnion({ count: increment(2) }),
      remove: arrayRemove('old'),
    });
    expect(encoded).toStrictEqual({
      ['__proto__']: { created: 'timestamp' },
      nested: { ['__proto__']: { count: ['increment', 3] }, gone: 'delete' },
      add: ['union', { count: ['increment', 2] }],
      remove: ['remove', 'old'],
    });
    expect(Object.getPrototypeOf(encoded)).toBe(Object.prototype);
    expect(Object.getPrototypeOf(encoded.nested)).toBe(Object.prototype);
  });

  it('copies deep validation input, arrays and Dates when preserving sentinels', () => {
    const date = new Date('2026-01-01T00:00:00.000Z');
    const leaf = [{ date }];
    const input: Record<string, unknown> = { count: increment(1) };
    let node = input;
    for (let i = 0; i < 4_000; i++) {
      const child = {};
      node.child = child;
      node = child;
    }
    node.leaf = leaf;
    const validate = vi.fn((value: unknown) => ({ value: value as Record<string, unknown> }));
    const pipeline = createConverterPipeline({
      schemas: { base: { '~standard': { version: 1, vendor: 'test', validate } } },
      timestamps: { enabled: false },
    });
    const output = pipeline.toFirestoreCreate(input, { id: 'a', path: 'items/a', parentId: undefined, mode: 'create' });
    expect(validate).toHaveBeenCalledTimes(1);
    expect(output.count).toEqual(increment(1));
    let copied = output;
    for (let i = 0; i < 4_000; i++) copied = copied.child as Record<string, unknown>;
    expect(copied).not.toBe(node);
    expect(copied.leaf).toEqual(leaf);
    expect(copied.leaf).not.toBe(leaf);
    const copiedDate = (copied.leaf as typeof leaf)[0]!.date;
    expect(copiedDate).toBeInstanceOf(Date);
    expect(copiedDate).not.toBe(date);
  });
});

describe('adapter I/O', () => {
  it('chunks Admin getAll calls at 500 and preserves duplicates, misses and input order', async () => {
    const getAll = vi.fn(async (...paths: string[]) =>
      paths.map(path => adminSnapshot(path, path.endsWith('/missing') ? undefined : { path })));
    const db = { doc: (path: string) => path, getAll } as unknown as AdminFirestore;
    const adapter = createAdminAdapter(db);
    const paths = Array.from({ length: 1_001 }, (_, i) => `items/${1_000 - i}`);
    paths[499] = 'items/missing';
    paths[500] = paths[0]!;
    await expect(adapter.getDocuments([])).resolves.toEqual([]);
    const snapshots = await adapter.getDocuments(paths);
    expect(getAll.mock.calls.map(call => call.length)).toEqual([500, 500, 1]);
    expect(snapshots.map(snapshot => snapshot.path)).toEqual(paths);
    expect(snapshots[499]?.exists).toBe(false);
    expect(snapshots[500]?.data()).toEqual({ path: paths[0] });
  });

  it('normalizes Web paths, caps concurrent getDocs calls, and preserves caller order', async () => {
    const pending: (() => void)[] = [];
    web.getDocs.mockImplementation(({ path, ids }: { path: string; ids: readonly string[] }) =>
      new Promise(resolve => {
        pending.push(() => resolve({ docs: [...ids].reverse()
          .filter(id => id !== 'missing').map(id => webSnapshot(`${path}/${id}`, { id })) }));
      }));
    const paths = Array.from({ length: 620 }, (_, i) => `items/${i}`);
    paths.push('items//0/', '/parent//a/items//other/', '/items/missing/');
    const result = createWebAdapter(webDb, { batchGetStrategy: 'inQuery' }).getDocuments(paths);

    expect(pending).toHaveLength(20);
    pending.splice(0).reverse().forEach(release => release());
    await vi.waitFor(() => expect(pending).toHaveLength(2));
    pending.splice(0).reverse().forEach(release => release());

    const snapshots = await result;
    expect(web.getDocs).toHaveBeenCalledTimes(22);
    expect(web.where.mock.calls.every(([, , ids]) => ids.length <= 30)).toBe(true);
    expect(web.where.mock.calls.flatMap(([, , ids]) => ids).filter(id => id === '0')).toEqual(['0']);
    expect(snapshots.map(snapshot => snapshot.path)).toEqual([
      ...paths.slice(0, 620), 'items/0', 'parent/a/items/other', 'items/missing',
    ]);
    expect(snapshots.slice(-3).map(snapshot => snapshot.data())).toEqual([{ id: '0' }, { id: 'other' }, undefined]);
  });

  it('checks uncached Web transaction creates in parallel and reuses tx.get() existence', async () => {
    const pending = new Map<string, (snapshot: ReturnType<typeof webSnapshot>) => void>();
    const transaction = {
      get: vi.fn(({ path }: { path: string }) => path === 'items/cached'
        ? Promise.resolve(webSnapshot(path))
        : new Promise(resolve => pending.set(path, resolve))),
      set: vi.fn(),
    };
    web.runTransaction.mockImplementation((_db, callback) => callback(transaction));
    const adapter = createWebAdapter(webDb);
    const result = adapter.runTransaction(async tx => {
      expect((await tx.get('items//cached/')).exists).toBe(false);
      tx.create('/items/cached', { score: 1 });
      tx.create('items/a', { score: 2 });
      tx.create('items/b', { score: 3 });
      return 'committed';
    });
    await vi.waitFor(() => expect([...pending.keys()]).toEqual(['items/a', 'items/b']));
    expect(transaction.set).not.toHaveBeenCalled();
    for (const [path, release] of [...pending].reverse()) release(webSnapshot(path));
    await expect(result).resolves.toBe('committed');
    expect(transaction.get.mock.calls.map(([ref]) => ref.path)).toEqual(['items/cached', 'items/a', 'items/b']);
    expect(transaction.set.mock.calls.map(([ref, data]) => [ref.path, data])).toEqual([
      ['items/cached', { score: 1 }], ['items/a', { score: 2 }], ['items/b', { score: 3 }],
    ]);

    transaction.set.mockClear();
    transaction.get.mockResolvedValueOnce(webSnapshot('items/cached', { score: 1 }));
    await expect(adapter.runTransaction(async tx => {
      expect((await tx.get('items/cached')).exists).toBe(true);
      tx.create('items//cached', { score: 99 });
    })).rejects.toMatchObject({ code: 'already-exists', message: expect.stringMatching(/already exists/) });
    expect(transaction.get).toHaveBeenCalledTimes(4);
    expect(transaction.set).not.toHaveBeenCalled();
  });

  it.each(['admin', 'web', 'memory'] as const)('%s uses the last select(), including an empty select()', async kind => {
    const path = 'items/a';
    const data = { name: 'Alpha', score: 7 };
    let adapter: FirestoreAdapter;
    const select = vi.fn((...fields: string[]) => ({
      get: async () => ({ docs: [adminSnapshot(path, projectFields(data, fields))] }),
    }));
    switch (kind) {
      case 'admin':
        adapter = createAdminAdapter({ collection: () => ({ select }) } as unknown as AdminFirestore);
        break;
      case 'web':
        web.getDocs.mockResolvedValue({ docs: [webSnapshot(path, data)] });
        adapter = createWebAdapter(webDb);
        break;
      case 'memory':
        adapter = createMemoryAdapter();
        await adapter.setDocument(path, data);
        break;
    }
    const query = Item.collection(adapter).select('name');
    await expect(query.select('score').get()).resolves.toEqual([{ id: 'a', score: 7 }]);
    await expect(query.select().getRaw()).resolves.toEqual([{}]);
    if (kind === 'admin') expect(select.mock.calls).toEqual([['score'], []]);
  });
});

describe('TypedQuery pagination and first()', () => {
  it('rejects limitToLast and validates every explicit order against the last projection before any read', async () => {
    const adapter = createMemoryAdapter();
    const read = vi.spyOn(adapter, 'queryCollection');
    const items = Item.collection(adapter);
    await expect(items.orderBy('score').limitToLast(2).limit(3).paginate({ pageSize: 1 }))
      .rejects.toThrow(/paginate.*limitToLast/);
    await expect(items.orderBy('score').orderBy('meta.rank').select('score', 'meta').select('score')
      .paginate({ pageSize: 1 })).rejects.toThrow(/select.*meta\.rank/);
    await expect(items.orderBy('meta').select('meta.rank').paginate({ pageSize: 1 }))
      .rejects.toThrow(/select.*"meta"/);
    expect(read).not.toHaveBeenCalled();

    await expect(items.orderBy('meta.rank').select('name').select('meta').paginate({ pageSize: 1 }))
      .resolves.toEqual({ items: [], nextCursor: undefined, hasMore: false });
    await expect(items.orderBy('__name__').select().paginate({ pageSize: 1 }))
      .resolves.toEqual({ items: [], nextCursor: undefined, hasMore: false });
  });

  it('keeps all tied rows in order, reuses boundary data and adds orders before existing bounds', async () => {
    const adapter = createMemoryAdapter();
    const items = Item.collection(adapter);
    await items.bulkCreate(['c', 'a', 'b', 'd', 'e'].map(id => ({
      id, data: { name: id, score: id === 'e' ? 0 : 7, meta: { rank: 2 } },
    })));
    const read = adapter.queryCollection;
    const dataReads = vi.fn();
    vi.spyOn(adapter, 'queryCollection').mockImplementation(async (path, constraints) =>
      (await read(path, constraints)).map(snapshot => ({
        ...snapshot, data: () => { dataReads(snapshot.id); return snapshot.data(); },
      })));
    const query = items.orderBy('score', 'desc').orderBy('meta.rank', 'desc').startAt(7).select('score', 'meta');
    const first = await query.paginate({ pageSize: 2 });
    expect(first.items.map(item => item.id)).toEqual(['d', 'c']);
    expect(first.nextCursor).toEqual([7, 2, 'c']);
    expect(dataReads.mock.calls).toEqual([['c'], ['d']]);
    const second = await query.paginate({ pageSize: 2, cursor: first.nextCursor });
    expect(second.items.map(item => item.id)).toEqual(['b', 'a']);
    expect(second.nextCursor).toEqual([7, 2, 'a']);
    const third = await query.paginate({ pageSize: 2, cursor: second.nextCursor });
    expect(third.items.map(item => item.id)).toEqual(['e']);
    expect(third).toMatchObject({ hasMore: false, nextCursor: undefined });
  });

  it('uses the existing __name__ order once and carries full collection-group paths', async () => {
    const adapter = createMemoryAdapter();
    await adapter.setDocument('parents/a/items/same', { name: 'A', score: 1 });
    await adapter.setDocument('parents/a!/items/same', { name: 'B', score: 1 });
    await adapter.setDocument('parents/c/items/same', { name: 'C', score: 1 });
    const query = Item.collectionGroup(adapter).orderBy('score').orderBy('__name__', 'desc');
    const first = await query.paginate({ pageSize: 1 });
    expect(first.nextCursor).toEqual([1, 'parents/c/items/same']);
    const second = await query.paginate({ pageSize: 1, cursor: first.nextCursor });
    expect(second.nextCursor).toEqual([1, 'parents/a!/items/same']);
    const third = await query.paginate({ pageSize: 1, cursor: second.nextCursor });
    expect([first, second, third].map(page => page.items[0]?.name)).toEqual(['C', 'B', 'A']);
    expect(third.hasMore).toBe(false);
  });

  it('preserves explicit document ID ordering when paginating an inequality query', async () => {
    const base = z.object({ age: z.number() });
    const model = defineModel({
      name: 'people',
      schemas: { base, get: base.extend({ id: z.string() }) },
      timestamps: { enabled: false },
    });
    const col = model.collection(createMemoryAdapter());
    await col.bulkCreate([
      { id: 'a', data: { age: 30 } },
      { id: 'b', data: { age: 10 } },
      { id: 'c', data: { age: 20 } },
    ]);
    const query = col.where('age', '>', 0).orderBy('__name__');
    const expected = await query.get();
    expect(expected.map(item => item.id)).toEqual(['a', 'b', 'c']);
    expect((await query.paginate({ pageSize: 5 })).items).toEqual(expected);

    const first = await query.paginate({ pageSize: 2 });
    expect(first.nextCursor).toEqual(['b']);
    expect((await query.paginate({ pageSize: 2, cursor: first.nextCursor })).items).toEqual(expected.slice(2));
  });

  it.each([
    ['<', 30], ['<=', 20], ['>', 0], ['>=', 10], ['!=', 0], ['not-in', [0, 30]],
  ] as const)('orders unordered %s filters before the document ID', async (op, value) => {
    const adapter = createMemoryAdapter();
    const items = Item.collection(adapter);
    await items.bulkCreate([
      { id: 'a', data: { name: 'A', score: 20 } },
      { id: 'b', data: { name: 'B', score: 10 } },
      { id: 'c', data: { name: 'C', score: 10 } },
    ]);
    const query = items.where('score', op, value);
    await expect(query.select('name').paginate({ pageSize: 1 })).rejects.toThrow(/select.*score/);
    const first = await query.paginate({ pageSize: 2 });
    expect(first.items.map(item => item.id)).toEqual(['b', 'c']);
    expect(first.nextCursor).toEqual([10, 'c']);
    const second = await query.paginate({ pageSize: 2, cursor: first.nextCursor });
    expect(second.items.map(item => item.id)).toEqual(['a']);
    expect(second.hasMore).toBe(false);
  });

  it('limits first() to one result and keeps existing limitToLast and empty-limit semantics', async () => {
    const adapter = createMemoryAdapter();
    const items = Item.collection(adapter);
    await items.bulkCreate(['a', 'b', 'c'].map((name, score) => ({ id: name, data: { name, score } })));
    const read = vi.spyOn(adapter, 'queryCollection');
    await expect(items.orderBy('score').limit(3).first()).resolves.toMatchObject({ id: 'a' });
    expect(read.mock.calls[0]?.[1]?.at(-1)).toEqual({ type: 'limit', count: 1 });
    await expect(read.mock.results[0]?.value).resolves.toHaveLength(1);
    await expect(items.orderBy('score').limitToLast(2).first()).resolves.toMatchObject({ id: 'b' });
    expect(read.mock.calls[1]?.[1]?.at(-1)).toEqual({ type: 'limitToLast', count: 2 });
    await expect(items.limit(0).first()).resolves.toBeUndefined();
  });
});

describe('collection and archive references', () => {
  it.each([Collection, ArchiveCollection])('validates normalized collection paths with %p', Reference => {
    const adapter = createMemoryAdapter();
    expect(() => new Reference(Item, adapter, '//')).toThrow(/odd number/);
    expect(() => new Reference(Item, adapter, '/parents//root/')).toThrow(/odd number/);
    const reference = new Reference(Item, adapter, '/parents//root/items/');
    expect(reference.path).toBe('parents/root/items');
    expect(reference.parentId).toBe('root');
  });

  it.each([
    ['', undefined], ['///', undefined], ['/items///a/', undefined], ['a/b/c', undefined],
    ['/parents//root/items/a///', 'root'], ['parents/root/children/child/items/a', 'child'],
  ])('gets the document parent for %j', (path, parentId) => {
    expect(getDocumentParentId(path)).toBe(parentId);
  });

  it('preserves nested bulk write context and validates every ID before enqueueing', async () => {
    const adapter = createMemoryAdapter();
    const filter = vi.fn((data: Record<string, unknown>) => data);
    const model = Item.extend({ writeFilters: [filter] });
    const items = new Collection(model, adapter, 'parents/root/items');
    await items.bulkCreate(['a', 'b'].map(name => ({ id: name, data: { name, score: 1 } })));
    filter.mockClear();
    const doc = vi.spyOn(items, 'doc');
    const batch = vi.spyOn(adapter, 'createBatch');

    await expect(items.bulkUpdate([{ id: 'a', data: { score: 2 } }, { id: 'bad/id', data: {} }], { chunkSize: 1 }))
      .rejects.toThrow(/single Firestore path segment/);
    await expect(items.bulkDelete(['a', ''], { chunkSize: 1 })).rejects.toThrow(/single Firestore path segment/);
    expect(batch).not.toHaveBeenCalled();

    filter.mockClear();
    await items.bulkUpdate(['a', 'b'].map(id => ({ id, data: { score: increment(2) } })), { chunkSize: 1 });
    expect(filter.mock.calls).toHaveLength(2);
    expect(filter).toHaveBeenNthCalledWith(1, { score: increment(2) },
      { id: 'a', path: 'parents/root/items/a', parentId: 'root', mode: 'update' });
    await expect(items.sum('score')).resolves.toBe(6);
    await items.bulkDelete(['a', 'b'], { chunkSize: 1 });
    await expect(items.count()).resolves.toBe(0);
    expect(doc).not.toHaveBeenCalled();
    expect(batch).toHaveBeenCalledTimes(4);
  });

  it('keeps archive projections and raw types aligned while using the normal converted read pipeline', async () => {
    const adapter = createMemoryAdapter();
    const base = z.object({ name: z.string() });
    const archivedAt = MemoryTimestamp.now();
    const model = defineModel({
      name: 'items',
      schemas: { base, get: base.extend({ id: z.string(), parent: z.string() }) },
      readFilters: [(data, context) => ({ ...data, parent: context.parentId ?? 'top' })],
    });
    const archive = new ArchiveCollection(model, adapter, 'parents/root/archived_items');
    await adapter.setDocument(`${archive.path}/a`, { name: 'Alpha', archivedAt });
    await adapter.setDocument(`${archive.path}/b`, { name: 'Beta', archivedAt });
    const query = archive.query().where('archivedAt', '==', archivedAt).orderBy('archivedAt');
    const raw = query.getRaw();
    expectTypeOf(raw).toEqualTypeOf<Promise<readonly ModelArchivedData<typeof model>[]>>();
    await expect(raw).resolves.toEqual([{ name: 'Alpha', archivedAt }, { name: 'Beta', archivedAt }]);
    await expect(query.first()).resolves.toEqual({ id: 'a', name: 'Alpha', parent: 'root', archivedAt });
    await expect(query.get()).resolves.toEqual([
      { id: 'a', name: 'Alpha', parent: 'root', archivedAt },
      { id: 'b', name: 'Beta', parent: 'root', archivedAt },
    ]);
    const selected = query.select().select('archivedAt');
    expectTypeOf(selected.getRaw()).toEqualTypeOf<Promise<readonly { readonly archivedAt?: TimestampLike }[]>>();
    expectTypeOf(selected.first()).toEqualTypeOf<Promise<{ id: string; readonly archivedAt?: TimestampLike } | undefined>>();
    expectTypeOf(selected.paginate({ pageSize: 1 })).toEqualTypeOf<
      Promise<PageResult<{ id: string; readonly archivedAt?: TimestampLike }>>
    >();
    await expect(selected.getRaw()).resolves.toEqual([{ archivedAt }, { archivedAt }]);
    await expect(selected.first()).resolves.toMatchObject({ id: 'a', archivedAt, parent: 'root' });
    const first = await selected.paginate({ pageSize: 1 });
    expect(first.nextCursor).toEqual([archivedAt, 'a']);
    const second = await selected.paginate({ pageSize: 1, cursor: first.nextCursor });
    expect(second.items).toEqual([{ id: 'b', archivedAt, parent: 'root' }]);
    await expect(query.select().getRaw()).resolves.toEqual([{}, {}]);

    const top = model.archiveCollection(adapter);
    await adapter.setDocument(`${top.path}/a`, { name: 'Alpha', archivedAt });
    await expect(top.query().first()).resolves.toEqual({ id: 'a', name: 'Alpha', parent: 'top', archivedAt });
  });

  it('resolves the public ./memory subpath to the standalone ESM adapter', () => {
    expect(import.meta.resolve('@blueheartsworkshop/typed-firestore-odm/memory')).toBe(
      new URL('../../dist/adapters/memory.mjs', import.meta.url).href,
    );
  });
});

describe('adversarial audit regressions', () => {
  it('brands and freezes all sentinels and treats JSON lookalikes as data', async () => {
    const adapter = createMemoryAdapter();
    for (const sentinel of [increment(2), arrayUnion('x'), arrayRemove('x'), serverTimestamp(), deleteField()]) {
      expect(Object.isFrozen(sentinel)).toBe(true);
      expect(isFieldValueSentinel(sentinel)).toBe(true);
      expect(isFieldValueSentinel(JSON.parse(JSON.stringify(sentinel)))).toBe(false);
    }
    const fake = JSON.parse('{"__odmFieldValue":"increment","operand":1000000}') as unknown;
    const doc = Item.collection(adapter).doc('target');
    await expect(doc.create({ name: 'A', score: fake as number })).rejects.toThrow(SchemaValidationError);
    await doc.create({ name: 'A', score: 1 });
    await adapter.updateDocument(doc.path, { payload: fake });
    expect((await doc.getRaw())?.payload).toEqual(fake);
  });

  it('rejects exhausted sentinel validation without committing invalid or unknown data', async () => {
    const model = defineModel({ name: 'strict_items', schemas: { base: z.object({ score: z.number().min(100) }) } });
    const doc = model.collection(createMemoryAdapter()).doc('target');
    const input = { score: increment(1), isAdmin: true };
    await expect(doc.create(input)).rejects.toThrow(SchemaValidationError);
    await expect(doc.set(input)).rejects.toThrow(SchemaValidationError);
    expect(await doc.exists()).toBe(false);
  });

  it('restores transforms only where schema output retains their field', async () => {
    const model = defineModel({
      name: 'transforms',
      schemas: { base: z.object({
        name: z.string().trim(), score: z.number(), tags: z.array(z.string()), updatedAt: z.date(),
        profile: z.object({ label: z.string() }), optionalField: z.string().optional(),
      }) },
      timestamps: { enabled: false },
    });
    const doc = model.collection(createMemoryAdapter()).doc('target');
    const input = {
      name: ' a ', score: increment(1), tags: arrayUnion('x'), updatedAt: serverTimestamp(),
      optionalField: 'old', profile: { label: 'A', extra: increment(1) }, evil: arrayUnion('x'), isAdmin: true,
    };
    for (const write of [() => doc.create(input), () => doc.set(input)]) {
      await write();
      expect(await doc.getRaw()).toEqual({
        name: 'a', score: expect.any(Number), tags: ['x'], updatedAt: expect.any(MemoryTimestamp),
        optionalField: 'old', profile: { label: 'A' },
      });
    }
    await doc.set({ name: 'a', optionalField: deleteField() }, { merge: true });
    expect(await doc.getRaw()).not.toHaveProperty('optionalField');

    const invalid = { ...input, name: deleteField() as unknown as string };
    await expect(model.collection(doc.adapter).doc('new').create(invalid)).rejects.toThrow(SchemaValidationError);
    await expect(doc.set(invalid)).rejects.toThrow(SchemaValidationError);
    expect((await doc.getRaw())?.name).toBe('a');
  });

  it('runs refines and superRefines on writes with ordinary field values', async () => {
    const refine = vi.fn(() => false);
    const superRefine = vi.fn((_data, ctx: z.RefinementCtx) => ctx.addIssue({ code: 'custom', message: 'denied' }));
    const model = defineModel({
      name: 'refined_items',
      schemas: { base: itemBase.refine(refine).superRefine(superRefine) },
    });
    const doc = model.collection(createMemoryAdapter()).doc('target');
    await expect(doc.create({ name: 'a', score: 1 })).rejects.toThrow(SchemaValidationError);
    expect(refine).toHaveBeenCalledOnce();
    expect(superRefine).toHaveBeenCalledOnce();
  });

  it('includes deduplicated, sorted implicit order fields in a projected pagination cursor', async () => {
    const items = Item.collection(createMemoryAdapter());
    await items.bulkCreate([
      { id: 'a', data: { name: 'A', score: 1, meta: { rank: 2 } } },
      { id: 'b', data: { name: 'A', score: 2, meta: { rank: 1 } } },
      { id: 'c', data: { name: 'A', score: 1, meta: { rank: 1 } } },
    ]);
    const query = items.where('score', '>', 0).where('score', '<', 3).where('meta.rank', '>=', 1)
      .orderBy('name', 'desc');
    await expect(query.select('name', 'meta').paginate({ pageSize: 1 })).rejects.toThrow(/select.*score/);
    const projected = query.select('name', 'meta', 'score');
    const first = await projected.paginate({ pageSize: 1 });
    expect(first.nextCursor).toEqual(['A', 2, 1, 'a']);
    const second = await projected.paginate({ pageSize: 1, cursor: first.nextCursor });
    expect(second.nextCursor).toEqual(['A', 1, 2, 'b']);
    const last = await projected.paginate({ pageSize: 1, cursor: second.nextCursor });
    expect(last.items).toEqual([{ id: 'c', name: 'A', score: 1, meta: { rank: 1 } }]);
  });

  it('rejects limit on pagination and stream before executing a read', async () => {
    const adapter = createMemoryAdapter();
    const read = vi.spyOn(adapter, 'queryCollection');
    const query = Item.collection(adapter).limit(1);
    await expect(query.paginate({ pageSize: 2 })).rejects.toThrow(/limit\(\).*pageSize/);
    await expect(query.stream({ pageSize: 2 }).next()).rejects.toThrow(/limit\(\).*pageSize/);
    expect(read).not.toHaveBeenCalled();
  });

  it('uses nested merge payloads and includes the configured time field in every merge mask', async () => {
    const adapter = createMemoryAdapter();
    const model = Item.extend({ timestamps: { enabled: true, updatedAtField: 'modified' } });
    const doc = model.collection(adapter).doc('target');
    const mergeFields = Object.freeze(['meta.rank']);
    const old = new MemoryTimestamp(0, 0);
    const batch = () => transaction.batch(adapter);
    for (const write of [
      () => doc.set({ meta: { rank: 2 }, name: 'ignored' }, { mergeFields }),
      async () => {
        const writes = batch();
        writes.set(doc, { meta: { rank: 2 }, name: 'ignored' }, { mergeFields });
        await writes.commit();
      },
      () => transaction.run(adapter, tx => tx.set(doc, { meta: { rank: 2 }, name: 'ignored' }, { mergeFields })),
    ]) {
      await adapter.setDocument(doc.path, { name: 'A', score: 1, meta: { rank: 1, sibling: true }, modified: old });
      await write();
      const data = await doc.getRaw();
      expect(data).toEqual({ name: 'A', score: 1, meta: { rank: 2, sibling: true }, modified: expect.any(MemoryTimestamp) });
      expect((data?.modified as MemoryTimestamp).toMillis()).toBeGreaterThan(0);
    }
    expect(mergeFields).toEqual(['meta.rank']);
    const noTime = Item.collection(adapter).doc('no-time');
    await noTime.set({ meta: { rank: 3 } }, { mergeFields });
    expect(await noTime.getRaw()).toEqual({ meta: { rank: 3 } });
  });

  it('matches existing non-null fields for != null and handles null in not-in', async () => {
    const adapter = createMemoryAdapter();
    await adapter.setDocument('nullable/a', { f: null });
    await adapter.setDocument('nullable/b', {});
    await adapter.setDocument('nullable/c', { f: 0 });
    await adapter.setDocument('nullable/d', { f: false });
    for (const [op, value, ids] of [
      ['!=', null, ['d', 'c']], ['not-in', [null, 0], []], ['not-in', [0], ['d']],
    ] as const) {
      const docs = await adapter.queryCollection('nullable', [{ type: 'where', field: 'f', op, value }]);
      expect(docs.map(doc => doc.id)).toEqual(ids);
    }
  });

  it('persists a required user id when injectId is disabled', async () => {
    const base = z.object({ id: z.string(), name: z.string() });
    const model = defineModel({ name: 'user_ids', schemas: { base }, injectId: false });
    const doc = model.collection(createMemoryAdapter()).doc('firestore-key');
    await doc.create({ id: 'user-key', name: 'A' });
    expect(await doc.get()).toEqual({ id: 'user-key', name: 'A' });
    await doc.set({ id: 'new-key', name: 'B' });
    expect(await doc.get()).toEqual({ id: 'new-key', name: 'B' });
  });

  it('uses the last start and end cursors, even when they widen the range', async () => {
    const items = Item.collection(createMemoryAdapter());
    await items.bulkCreate([1, 2, 3, 4].map(score => ({ id: String(score), data: { name: 'A', score } })));
    const result = await items.orderBy('score')
      .startAfter(3).endAt(1).startAt(2).endBefore(4).get();
    expect(result.map(item => item.score)).toEqual([2, 3]);
  });

  it.each(['bulkCreate', 'bulkUpdate', 'bulkDelete'] as const)('%s stops dequeuing chunks after a worker fails', async method => {
    const adapter = createMemoryAdapter();
    const items = Item.collection(adapter);
    const error = new Error('chunk failed');
    let finishInFlight!: () => void;
    const inFlight = new Promise<void>(resolve => { finishInFlight = resolve; });
    const commit = vi.fn<() => Promise<void>>().mockRejectedValueOnce(error).mockReturnValueOnce(inFlight);
    const createBatch = adapter.createBatch;
    const batches = vi.spyOn(adapter, 'createBatch').mockImplementation(() => ({ ...createBatch(), commit }));
    const ids = ['a', 'b', 'c', 'd'];
    const options = { chunkSize: 1, concurrency: 2 };
    const writes = ids.map(id => ({ id, data: { name: id, score: 1 } }));
    const result = method === 'bulkDelete' ? items.bulkDelete(ids, options) : items[method](writes, options);
    await vi.waitFor(() => expect(commit).toHaveBeenCalledTimes(2));
    finishInFlight();
    await expect(result).rejects.toBeInstanceOf(PartialBulkWriteError);
    await expect(result).rejects.toMatchObject({
      code: 'partial-bulk-write',
      errors: [error],
      failedChunks: [expect.objectContaining({ chunkIndex: 0, ids: ['a'], error })],
    });
    expect(commit).toHaveBeenCalledTimes(2);
    expect(batches).toHaveBeenCalledTimes(2);
  });

  it('reports the SDK duplicate error code when a Web create finds an existing document', async () => {
    const write = vi.fn();
    web.runTransaction.mockImplementationOnce((_db, callback) => callback({
      get: async () => webSnapshot('items/a', { score: 1 }),
      set: write,
    }));
    await expect(createWebAdapter(webDb).createDocument('items/a', { score: 2 }))
      .rejects.toMatchObject({ code: 'already-exists', message: 'Document already exists: items/a' });
    expect(write).not.toHaveBeenCalled();
  });
});

describe('Round 1 deep audit regressions', () => {
  const User = defineModel({
    name: 'users',
    schema: z.object({ name: z.string(), age: z.number().optional() }),
  });

  it('rejects path traversal, null bytes, and Firestore reserved segments across entry points', () => {
    const adapter = createMemoryAdapter();
    const col = User.collection(adapter);
    const badSegments = ['.', '..', '__proto__', '__name__', '__reserved__', 'a\0b'];

    for (const bad of badSegments) {
      expect(() => col.doc(bad)).toThrow(TypeError);
      expect(() => defineModel({ name: bad, schema: z.object({ name: z.string() }) })).toThrow(TypeError);
      expect(() => defineModel({
        name: 'valid',
        archiveCollectionName: bad,
        schema: z.object({ name: z.string() }),
      })).toThrow(TypeError);
      expect(() => parseModelsYaml(`models:\n  valid:\n    name: ${JSON.stringify(bad)}\n    fields:\n      a: string\n`)).toThrow();
    }

    expect(() => User.collection(adapter, 'users/../admins')).toThrow(TypeError);
    expect(() => User.collection(adapter, 'users/./admins')).toThrow(TypeError);
    expect(() => User.collection(adapter, '__reserved__')).toThrow(TypeError);
    expect(() => User.collection(adapter, 'users/a\0b/sub')).toThrow(TypeError);
    expect(() => new Document(User, adapter, 'users/..')).toThrow(TypeError);
    expect(() => new Document(User, adapter, 'users/.')).toThrow(TypeError);
    expect(() => new Document(User, adapter, 'users/__name__')).toThrow(TypeError);
    expect(() => new Document(User, adapter, '__proto__/doc1')).toThrow(TypeError);
    expect(() => new Document(User, adapter, 'users/a\0b')).toThrow(TypeError);
  });

  it('throws RangeError instead of stack overflow on circular or deep inputs', async () => {
    const adapter = createMemoryAdapter();
    const Loose = defineModel({
      name: 'loose',
      schema: z.object({ name: z.string() }).passthrough(),
    });
    const col = Loose.collection(adapter);

    const circular: Record<string, unknown> = { name: 'a' };
    circular.self = circular;
    await expect(col.create(circular as never)).rejects.toThrow(RangeError);
    await expect(col.create(circular as never, 'c1')).rejects.toThrow(RangeError);

    // Circular array in validateOnWrite: false path (MemoryAdapter.cloneValue)
    const NoValidate = defineModel({
      name: 'novalidate',
      schema: z.object({ name: z.string() }).passthrough(),
      validateOnWrite: false,
    });
    await expect(NoValidate.collection(adapter).create(circular as never)).rejects.toMatchObject({
      code: 'internal',
      cause: expect.any(RangeError),
    });

    // Circular value in createEncoder
    const encoder = createEncoder({
      serverTimestamp: () => 'ts',
      increment: n => n,
      arrayUnion: (...e) => e,
      arrayRemove: (...e) => e,
      deleteField: () => 'del',
    });
    expect(() => encoder.encodeData(circular)).toThrow(RangeError);

    // Deep non-sentinel nested object should not stack overflow in containsSentinel
    let deep: Record<string, unknown> = { leaf: 'ok' };
    for (let i = 0; i < 15000; i++) {
      deep = { next: deep };
    }
    const pipeline = createConverterPipeline({});
    expect(() => pipeline.toFirestoreCreate(deep, { id: 'd1', path: 'loose/d1', parentId: undefined, mode: 'create' })).not.toThrow();
  });

  it('strips immutable/ignored/injected-id paths from mergeFields so MemoryAdapter matches Admin/Web', async () => {
    const adapter = createMemoryAdapter();
    const setSpy = vi.spyOn(adapter, 'setDocument');
    const col = defineModel({
      name: 'profiles',
      schema: z.object({
        name: z.string(),
        role: z.string().optional(),
        meta: z.object({ created: z.string().optional(), note: z.string().optional() }).optional(),
      }),
      immutableFields: ['createdAt', 'meta.created'],
      ignoreAttributesAtUpdate: ['role'],
    }).collection(adapter);

    const doc = col.doc('u1');
    await doc.create({ name: 'alice', role: 'user', meta: { created: 'v1', note: 'init' } });
    await doc.set(
      { id: 'spoofed', name: 'bobby', role: 'admin', createdAt: new Date(0), meta: { created: 'v2', note: 'updated' } } as never,
      { mergeFields: ['id', 'name', 'role', 'createdAt', 'meta.created', 'meta.note'] },
    );

    const callOptions = setSpy.mock.calls.at(-1)?.[2];
    expect(callOptions?.mergeFields).toEqual(['name', 'meta.note', 'updatedAt']);

    const saved = await doc.get();
    expect(saved?.name).toBe('bobby');
    expect(saved?.role).toBe('user');
    expect(saved?.meta?.created).toBe('v1');
    expect(saved?.meta?.note).toBe('updated');
  });

  it('omits prior startAt/startAfter bounds when paginate() or stream() receives a cursor', async () => {
    const adapter = createMemoryAdapter();
    const querySpy = vi.spyOn(adapter, 'queryCollection');
    const col = User.collection(adapter);
    await col.create({ name: 'a', age: 1 }, 'u1');
    await col.create({ name: 'b', age: 2 }, 'u2');
    await col.create({ name: 'c', age: 3 }, 'u3');

    const page1 = await col.orderBy('age').startAt(1).endAt(3).paginate({ pageSize: 1 });
    expect(page1.items.map(u => u.id)).toEqual(['u1']);
    expect(page1.nextCursor).toBeDefined();

    querySpy.mockClear();
    const page2 = await col.orderBy('age').startAt(1).endAt(3).paginate({
      pageSize: 1,
      cursor: page1.nextCursor,
    });
    expect(page2.items.map(u => u.id)).toEqual(['u2']);

    const constraints = querySpy.mock.calls[0]?.[1] ?? [];
    const startBounds = constraints.filter(c => c.type === 'startAt' || c.type === 'startAfter');
    const endBounds = constraints.filter(c => c.type === 'endAt' || c.type === 'endBefore');
    expect(startBounds).toEqual([{ type: 'startAfter', values: page1.nextCursor }]);
    expect(endBounds).toEqual([{ type: 'endAt', values: [3] }]);
  });

  it('uses own-property assignment for __proto__ in transforms, database maps, and aggregates', async () => {
    const adapter = createMemoryAdapter();
    const pipeline = createConverterPipeline({
      transforms: {
        ['__proto__']: {
          read: (v: unknown) => `read:${String(v)}`,
          write: (v: unknown) => `write:${String(v)}`,
        },
      } as never,
    });
    const input: Record<string, unknown> = {};
    Object.defineProperty(input, '__proto__', { value: 'val', enumerable: true, writable: true, configurable: true });
    const written = pipeline.toFirestoreCreate(input, { id: 'x', path: 'c/x', parentId: undefined, mode: 'create' });
    expect(Object.hasOwn(written, '__proto__')).toBe(true);
    expect(Object.getOwnPropertyDescriptor(written, '__proto__')?.value).toBe('write:val');
    expect(Object.getPrototypeOf(written)).toBe(Object.prototype);

    const read = pipeline.fromFirestoreGet(input, { id: 'x', path: 'c/x', parentId: undefined }, { validate: false });
    expect(Object.hasOwn(read, '__proto__')).toBe(true);
    expect(Object.getOwnPropertyDescriptor(read, '__proto__')?.value).toBe('read:val');
    expect(Object.getPrototypeOf(read)).toBe(Object.prototype);

    const models: Record<string, typeof User> = {};
    Object.defineProperty(models, '__proto__', { value: User, enumerable: true, writable: true, configurable: true });
    const db = createDatabase(adapter, models);
    expect(Object.hasOwn(db.collections, '__proto__')).toBe(true);
    expect(Object.hasOwn(db.archives, '__proto__')).toBe(true);
    expect(Object.hasOwn(db.groups, '__proto__')).toBe(true);
    expect(Object.getPrototypeOf(db.collections)).toBe(Object.prototype);

    const spec: Record<string, { readonly type: 'count' }> = {};
    Object.defineProperty(spec, '__proto__', { value: { type: 'count' }, enumerable: true, writable: true, configurable: true });
    const agg = await adapter.aggregateCollection('users', spec as never, []);
    expect(Object.hasOwn(agg, '__proto__')).toBe(true);
    expect(Object.getOwnPropertyDescriptor(agg, '__proto__')?.value).toBe(0);
    expect(Object.getPrototypeOf(agg)).toBe(Object.prototype);
  });
});
