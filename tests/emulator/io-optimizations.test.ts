import { randomUUID } from 'node:crypto';
import { deleteApp as deleteAdminApp, initializeApp as initializeAdminApp } from 'firebase-admin/app';
import { getFirestore as getAdminFirestore } from 'firebase-admin/firestore';
import { deleteApp, initializeApp } from 'firebase/app';
import { connectFirestoreEmulator, getFirestore, terminate } from 'firebase/firestore';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod/v4';
import { createAdminAdapter } from '../../src/adapters/admin';
import { createWebAdapter } from '../../src/adapters/web';
import { defineModel, SchemaValidationError } from '../../src/index';
import type { FirestoreAdapter } from '../../src/index';

const projectId = 'demo-typed-firestore-odm';

function createModels(prefix: string) {
  const commentBase = z.object({
    text: z.string(),
    votes: z.number(),
  });
  const comments = defineModel({
    name: `${prefix}_comments`,
    schemas: { base: commentBase, get: commentBase.extend({ id: z.string() }) },
    timestamps: { enabled: false },
  });
  const itemBase = z.object({
    name: z.string(),
    category: z.string(),
    price: z.number(),
    meta: z.object({ weight: z.number(), tag: z.string() }).optional(),
  });
  const items = defineModel({
    name: `${prefix}_items`,
    schemas: { base: itemBase, get: itemBase.extend({ id: z.string() }) },
    timestamps: { enabled: false },
    subcollections: { comments },
  });
  return { items, comments };
}

describe.each(['admin', 'web'] as const)('Firestore Emulator I/O optimizations (%s adapter)', kind => {
  let adapter: FirestoreAdapter;
  let closeApp: (() => Promise<void>) | undefined;
  let models: ReturnType<typeof createModels>;

  beforeAll(() => {
    const host = process.env.FIRESTORE_EMULATOR_HOST ??= '127.0.0.1:8080';
    const name = `emulator-io-${kind}-${randomUUID()}`;
    if (kind === 'admin') {
      const app = initializeAdminApp({ projectId }, name);
      closeApp = () => deleteAdminApp(app);
      adapter = createAdminAdapter(getAdminFirestore(app));
    } else {
      const app = initializeApp({ projectId }, name);
      const db = getFirestore(app);
      closeApp = async () => {
        try {
          await terminate(db);
        } finally {
          await deleteApp(app);
        }
      };
      const endpoint = new URL(`http://${host}`);
      connectFirestoreEmulator(db, endpoint.hostname, Number(endpoint.port || 80));
      adapter = createWebAdapter(db);
    }
  });

  afterAll(async () => {
    await closeApp?.();
  });

  beforeEach(() => {
    models = createModels(`io_${randomUUID().replaceAll('-', '')}`);
  });

  it('supports getMany with >30 IDs, duplicates, missing docs, and order preservation', async () => {
    const items = models.items.collection(adapter);
    const ids = Array.from({ length: 35 }, (_, i) => `item-${String(i).padStart(2, '0')}`);
    await items.bulkCreate(ids.map((id, i) => ({
      id,
      data: { name: `Name ${i}`, category: 'bulk', price: i },
    })));

    const requested = ['item-34', 'missing-1', 'item-00', 'item-15', 'item-34', ...ids.slice(1, 34), 'missing-2'];
    const fetched = await items.getMany(requested);
    expect(fetched).toHaveLength(requested.length);
    expect(fetched[0]).toEqual({ id: 'item-34', name: 'Name 34', category: 'bulk', price: 34 });
    expect(fetched[1]).toBeUndefined();
    expect(fetched[2]).toEqual({ id: 'item-00', name: 'Name 0', category: 'bulk', price: 0 });
    expect(fetched[3]).toEqual({ id: 'item-15', name: 'Name 15', category: 'bulk', price: 15 });
    expect(fetched[4]).toEqual({ id: 'item-34', name: 'Name 34', category: 'bulk', price: 34 });
    expect(fetched.at(-1)).toBeUndefined();
    expect(await items.getMany([])).toEqual([]);
  });

  it('supports count, sum, average, and aggregate on Collection and CollectionGroup', async () => {
    const items = models.items.collection(adapter);
    await expect(items.count()).resolves.toBe(0);
    await expect(items.sum('price')).resolves.toBe(0);
    await expect(items.average('price')).resolves.toBeNull();

    const p1 = await items.create({ name: 'A', category: 'books', price: 10, meta: { weight: 2, tag: 'x' } }, 'a');
    const p2 = await items.create({ name: 'B', category: 'books', price: 20, meta: { weight: 4, tag: 'y' } }, 'b');
    await items.create({ name: 'C', category: 'games', price: 90 }, 'c');

    const books = items.where('category', '==', 'books');
    await expect(books.count()).resolves.toBe(2);
    await expect(books.sum('price')).resolves.toBe(30);
    await expect(books.average('price')).resolves.toBe(15);
    await expect(books.aggregate({
      total: { type: 'count' },
      sumPrice: { type: 'sum', field: 'price' },
      avgWeight: { type: 'average', field: 'meta.weight' },
    })).resolves.toEqual({ total: 2, sumPrice: 30, avgWeight: 3 });

    await p1.subcollection('comments').create({ text: 'c1', votes: 2 }, 'c1');
    await p2.subcollection('comments').create({ text: 'c2', votes: 6 }, 'c2');
    const group = models.comments.collectionGroup(adapter);
    await expect(group.count()).resolves.toBe(2);
    await expect(group.sum('votes')).resolves.toBe(8);
    await expect(group.average('votes')).resolves.toBe(4);
  });

  it('supports bulkCreate, bulkUpdate, and bulkDelete across multiple chunks', async () => {
    const items = models.items.collection(adapter);
    const docs = await items.bulkCreate(
      Array.from({ length: 12 }, (_, i) => ({
        id: `b-${String(i).padStart(2, '0')}`,
        data: { name: `Item ${i}`, category: 'c', price: i },
      })),
      { chunkSize: 5, concurrency: 2 },
    );
    expect(docs).toHaveLength(12);
    await expect(items.count()).resolves.toBe(12);

    await items.bulkUpdate(
      docs.map((doc, i) => ({ id: doc.id, data: { price: i * 10 } })),
      { chunkSize: 5, concurrency: 2 },
    );
    await expect(items.sum('price')).resolves.toBe(660);

    await items.bulkDelete(docs.map(doc => doc.id), { chunkSize: 5, concurrency: 2 });
    await expect(items.count()).resolves.toBe(0);
  });

  it('supports select projection (skipping full-schema validation by default)', async () => {
    const items = models.items.collection(adapter);
    await items.create({ name: 'Book', category: 'media', price: 15, meta: { weight: 1, tag: 'paper' } }, 'b1');

    const projected = await items.select('name', 'meta.tag').get();
    expect(projected).toEqual([{ id: 'b1', name: 'Book', meta: { tag: 'paper' } }]);

    await expect(items.select('name').get({ validate: true })).rejects.toThrow(SchemaValidationError);
  });

  it('uses the last projection, including an empty projection', async () => {
    const items = models.items.collection(adapter);
    await items.create({ name: 'Book', category: 'media', price: 15 }, 'book');

    await expect(items.select('name').select('price').get()).resolves.toEqual([{ id: 'book', price: 15 }]);
    await expect(items.select('name').select().getRaw()).resolves.toEqual([{}]);
    await expect(items.select().first()).resolves.toEqual({ id: 'book' });
  });

  it('paginates tied sort keys with document IDs for collections and paths for collection groups', async () => {
    const items = models.items.collection(adapter);
    for (const id of ['a!', 'a', 'c']) {
      const parent = await items.create({ name: id, category: 'c', price: 10 }, id);
      await parent.subcollection('comments').create({ text: id, votes: 2 }, 'same');
    }

    const query = items.orderBy('price', 'desc').startAt(10).select('price');
    const first = await query.paginate({ pageSize: 1 });
    expect(first.nextCursor).toEqual([10, 'c']);
    const second = await query.paginate({ pageSize: 1, cursor: first.nextCursor });
    expect(second.nextCursor).toEqual([10, 'a!']);
    const third = await query.paginate({ pageSize: 1, cursor: second.nextCursor });
    expect([first, second, third].flatMap(page => page.items.map(item => item.id))).toEqual(['c', 'a!', 'a']);
    expect(third).toMatchObject({ hasMore: false, nextCursor: undefined });

    const group = models.comments.collectionGroup(adapter).where('votes', '>=', 2);
    const groupFirst = await group.paginate({ pageSize: 1 });
    expect(groupFirst.nextCursor).toEqual([2, `${items.path}/a/${models.comments.name}/same`]);
    const groupSecond = await group.paginate({ pageSize: 1, cursor: groupFirst.nextCursor });
    expect(groupSecond.nextCursor).toEqual([2, `${items.path}/a!/${models.comments.name}/same`]);
    const groupThird = await group.paginate({ pageSize: 1, cursor: groupSecond.nextCursor });
    expect([groupFirst, groupSecond, groupThird].flatMap(page => page.items.map(item => item.text)))
      .toEqual(['a', 'a!', 'c']);
    expect(groupThird.hasMore).toBe(false);
  });

  it.each([
    ['<', 30], ['<=', 20], ['>', 0], ['>=', 10], ['!=', 0], ['not-in', [0, 30]],
  ] as const)('paginates unordered %s filters using the filtered field before the document key', async (op, value) => {
    const items = models.items.collection(adapter);
    await items.bulkCreate([
      { id: 'a', data: { name: 'A', category: 'c', price: 20 } },
      { id: 'b', data: { name: 'B', category: 'c', price: 10 } },
      { id: 'c', data: { name: 'C', category: 'c', price: 10 } },
    ]);
    const filtered = items.where('price', op, value);
    await expect(filtered.select('name').paginate({ pageSize: 1 })).rejects.toThrow(/select.*price/);
    const query = filtered.select('price');
    const first = await query.paginate({ pageSize: 1 });
    expect(first.nextCursor).toEqual([10, 'b']);
    const second = await query.paginate({ pageSize: 1, cursor: first.nextCursor });
    expect(second.nextCursor).toEqual([10, 'c']);
    const third = await query.paginate({ pageSize: 1, cursor: second.nextCursor });
    expect([first, second, third].flatMap(page => page.items.map(item => item.id))).toEqual(['b', 'c', 'a']);
    expect(third.hasMore).toBe(false);
  });

  it('gets one snapshot from Firestore with first(), even after limit(n)', async () => {
    const items = models.items.collection(adapter);
    await items.bulkCreate(['a', 'b', 'c'].map(id => ({ id, data: { name: id, category: 'c', price: 10 } })));
    const queryCollection = vi.spyOn(adapter, 'queryCollection');
    try {
      await expect(items.limit(3).first()).resolves.toMatchObject({ id: 'a' });
      expect(queryCollection).toHaveBeenCalledTimes(1);
      expect(queryCollection.mock.calls[0]?.[1]?.at(-1)).toEqual({ type: 'limit', count: 1 });
      await expect(queryCollection.mock.results[0]?.value).resolves.toHaveLength(1);
    } finally {
      queryCollection.mockRestore();
    }
  });

  it.runIf(kind === 'web')('creates multiple documents after tx.get() and preserves create preconditions', async () => {
    const path = models.items.name;
    await adapter.runTransaction(async tx => {
      expect((await tx.get(`${path}/cached`)).exists).toBe(false);
      tx.create(`${path}/cached`, { price: 1 });
      tx.create(`${path}/uncached-a`, { price: 2 });
      tx.create(`${path}/uncached-b`, { price: 3 });
    });

    await expect(adapter.runTransaction(async tx => {
      expect((await tx.get(`${path}/cached`)).exists).toBe(true);
      tx.create(`${path}/rolled-back`, { price: 0 });
      tx.create(`${path}/cached`, { price: 99 });
    })).rejects.toThrow(/already exists/);
    const snapshots = await adapter.getDocuments(['cached', 'uncached-a', 'uncached-b', 'rolled-back'].map(id => `${path}/${id}`));
    expect(snapshots.map(snapshot => snapshot.data())).toEqual([{ price: 1 }, { price: 2 }, { price: 3 }, undefined]);
  });

  it('supports paginate and stream on Collection and CollectionGroup', async () => {
    const items = models.items.collection(adapter);
    const p1 = await items.create({ name: 'A', category: 'c', price: 30 }, 'id-1');
    const p2 = await items.create({ name: 'B', category: 'c', price: 10 }, 'id-2');
    await items.create({ name: 'C', category: 'c', price: 50 }, 'id-3');
    await items.create({ name: 'D', category: 'c', price: 20 }, 'id-4');
    await items.create({ name: 'E', category: 'c', price: 40 }, 'id-5');

    const defaultPage1 = await items.paginate({ pageSize: 2 });
    expect(defaultPage1.items.map(i => i.id)).toEqual(['id-1', 'id-2']);
    expect(defaultPage1.hasMore).toBe(true);
    const defaultPage2 = await items.paginate({ pageSize: 2, cursor: defaultPage1.nextCursor });
    expect(defaultPage2.items.map(i => i.id)).toEqual(['id-3', 'id-4']);

    const streamedPrices: number[] = [];
    for await (const item of items.orderBy('price', 'desc').stream({ pageSize: 2 })) {
      streamedPrices.push(item.price);
    }
    expect(streamedPrices).toEqual([50, 40, 30, 20, 10]);

    await p1.subcollection('comments').create({ text: 'a', votes: 1 }, 'c1');
    await p1.subcollection('comments').create({ text: 'b', votes: 2 }, 'c2');
    await p2.subcollection('comments').create({ text: 'c', votes: 3 }, 'c1');
    const groupComments: string[] = [];
    for await (const comment of models.comments.collectionGroup(adapter).stream({ pageSize: 2 })) {
      groupComments.push(comment.text);
    }
    expect(groupComments).toEqual(['a', 'b', 'c']);
  });

  function auditCollection() {
    const base = z.object({ name: z.string(), score: z.number().nullable().optional() });
    return defineModel({
      name: `audit_${randomUUID().replaceAll('-', '')}`,
      schemas: { base, get: base.extend({ id: z.string() }) },
    }).collection(adapter);
  }

  it('paginates an inequality with an explicit name order and tied names', async () => {
    const items = auditCollection();
    await items.bulkCreate([
      { id: 'a', data: { name: 'A', score: 2 } },
      { id: 'b', data: { name: 'A', score: 1 } },
      { id: 'c', data: { name: 'B', score: 1 } },
      { id: 'd', data: { name: 'A', score: 0 } },
    ]);
    const query = items.where('score', '>', 0).orderBy('name').select('name', 'score');
    const first = await query.paginate({ pageSize: 1 });
    expect(first.items.map(item => item.id)).toEqual(['b']);
    expect(first.nextCursor).toEqual(['A', 1, 'b']);
    const next = await query.paginate({ pageSize: 2, cursor: first.nextCursor });
    expect(next.items.map(item => item.id)).toEqual(['a', 'c']);
    expect(next.hasMore).toBe(false);
  });

  it('updates the server timestamp through a field mask', async () => {
    const doc = auditCollection().doc('masked');
    const old = new Date(0);
    await adapter.setDocument(doc.path, { name: 'A', score: 2, updatedAt: old });
    const mergeFields = Object.freeze(['name']);
    await doc.set({ name: 'B', score: 3 }, { mergeFields });
    const data = await doc.getRaw();
    expect(data).toMatchObject({ name: 'B', score: 2 });
    expect((data?.updatedAt as { toMillis(): number }).toMillis()).toBeGreaterThan(old.getTime());
    expect(mergeFields).toEqual(['name']);
  });

  it('excludes null and absent fields from != null', async () => {
    const items = auditCollection();
    await items.bulkCreate([
      { id: 'null', data: { name: 'Null', score: null } },
      { id: 'missing', data: { name: 'Missing' } },
      { id: 'zero', data: { name: 'Zero', score: 0 } },
      { id: 'one', data: { name: 'One', score: 1 } },
    ]);
    const matching = await items.where('score', '!=', null).get();
    expect(matching.map(item => item.id)).toEqual(['zero', 'one']);
    await expect(items.where('score', 'not-in', [null, 0]).get()).resolves.toEqual([]);
    expect((await items.where('score', 'not-in', [0]).get()).map(item => item.id)).toEqual(['one']);
  });
});
