import { describe, expect, expectTypeOf, it, vi } from 'vitest';
import { z } from 'zod';
import {
  createDatabase,
  createMemoryAdapter,
  defineModel,
  DocumentNotFoundError,
  increment,
  MemoryTimestamp,
  PartialBulkWriteError,
  SchemaValidationError,
  transaction,
} from '../../src/index';
import {
  createModelSchemas, dateOrTimestampSchema, fieldValueSchema, timestampSchema, withFieldValueSchema,
} from '../../src/zod/index';

const base = z.object({ score: z.number() });
const entries = defineModel({
  name: 'entries',
  schemas: createModelSchemas({
    base,
    get: base.extend({ id: z.string(), parent: z.string().optional() }),
    set: z.object({ score: z.coerce.number<string>() }),
  }),
  readFilters: [(data, { parentId }) => ({ ...data, parent: parentId })],
  timestamps: { archivedAtField: 'removedAt' },
});
const parents = defineModel({ name: 'parents', schemas: { base }, subcollections: { items: entries } });

describe('ODM core', () => {
  it('derives read context for each collection group snapshot and keeps query branches independent', async () => {
    const adapter = createMemoryAdapter();
    const first = parents.collection(adapter).doc('p1').subcollection('items');
    const second = parents.collection(adapter).doc('p2').subcollection('items');
    expectTypeOf(first.model).toEqualTypeOf(entries);
    expectTypeOf(first.create).parameter(0).toEqualTypeOf<{ score: string }>();
    expect(first.path).toBe('parents/p1/entries');

    const created = await first.create({ score: '2' });
    expect(created.id).toHaveLength(20);
    expect(created.parentId).toBe('p1');
    expect(await created.getRaw()).toMatchObject({ score: 2, parentalId: 'p1' });
    expect(await created.getOrThrow()).toEqual({ score: 2, id: created.id, parent: 'p1' });
    await second.create({ score: '3' }, 'other');

    const query = entries.collectionGroup(adapter).orderBy('score');
    expect(await query.startAfter(2).endAt(3).first()).toEqual({ score: 3, id: 'other', parent: 'p2' });
    expect(await query.limitToLast(1).get()).toHaveLength(1);
    expect(await query.get()).toHaveLength(2);
    expect(await query.getRaw()).toEqual([
      expect.objectContaining({ parentalId: 'p1' }),
      expect.objectContaining({ parentalId: 'p2' }),
    ]);
    expect(entries.isBase({ score: 2 })).toBe(true);
    expect(entries.isGet({ score: 2 })).toBe(false);
    expect(entries.isSet({ score: '2' })).toBe(true);
  });

  it('preserves both documents when restore encounters an existing target', async () => {
    const adapter = createMemoryAdapter();
    const collection = parents.collection(adapter).doc('p1').subcollection('items');
    const doc = await collection.create({ score: '2' }, 'id');
    const archive = doc.archiveCollection();
    expect(archive.path).toBe(collection.archiveCollection().path);
    expect(archive.path).toBe('parents/p1/archived_entries');

    await doc.archive();
    expect(await doc.exists()).toBe(false);
    expect(await archive.get('id')).toMatchObject({ score: 2, removedAt: expect.any(MemoryTimestamp) });
    expect(await archive.getAll()).toEqual([await archive.getRaw('id')]);
    await expect(doc.archive()).rejects.toMatchObject({ name: 'DocumentNotFoundError', path: doc.path, id: doc.id });

    await doc.create({ score: '3' });
    await expect(archive.restore('id', collection)).rejects.toThrow();
    expect(await archive.get('id')).toBeDefined();
    expect(await doc.get()).toMatchObject({ score: 3 });

    await doc.delete();
    const restored = await archive.restore('id', collection);
    expect(await restored.get()).toMatchObject({ score: 2, parent: 'p1' });
    expect(await restored.getRaw()).not.toHaveProperty('removedAt');
    await expect(archive.restore('id', collection)).rejects.toBeInstanceOf(DocumentNotFoundError);
  });

  it('uses model converters for typed transactions and batches', async () => {
    const adapter = createMemoryAdapter();
    const collection = defineModel({ name: 'scores', schemas: { base } }).collection(adapter);
    const doc = collection.doc('id');
    const missing = collection.doc('missing');

    const batch = transaction.batch(adapter);
    batch.create(doc, { score: 1 });
    batch.set(doc, { score: increment(2) }, { merge: true });
    await batch.commit();
    await expect(missing.getOrThrow()).rejects.toBeInstanceOf(DocumentNotFoundError);

    const score = await transaction.run(adapter, async tx => {
      expect(await tx.getRaw(missing)).toBeUndefined();
      const data = await tx.get(doc);
      tx.update(doc, { score: increment(4) });
      return data?.score;
    });
    expect(score).toBe(3);
    expect(await doc.get()).toEqual({ id: 'id', score: 7 });

    await transaction.run(adapter, tx => tx.archive(doc));
    expect(await doc.exists()).toBe(false);
    expect(await collection.archiveCollection().get('id')).toMatchObject({ score: 7 });
  });
});

describe('core hardening invariants', () => {
  const softSchema = z.object({ title: z.string(), order: z.number().optional() });
  const SoftDoc = defineModel({
    name: 'soft_docs',
    schemas: { base: softSchema, get: softSchema.extend({ id: z.string() }) },
    softDelete: true,
    timestamps: false,
  });

  it('enforces softDelete invariant across doc, getMany, query, count, and transaction reads', async () => {
    const adapter = createMemoryAdapter();
    const col = SoftDoc.collection(adapter);
    const alive = await col.create({ title: 'Alive' }, 'a1');
    const trashed = await col.create({ title: 'Trashed' }, 't1');
    await trashed.softDelete();

    expect(await alive.get()).toMatchObject({ id: 'a1', title: 'Alive' });
    expect(await trashed.get()).toBeUndefined();
    await expect(trashed.getOrThrow()).rejects.toBeInstanceOf(DocumentNotFoundError);
    expect(await trashed.get({ includeDeleted: true })).toMatchObject({ id: 't1', title: 'Trashed' });

    const many = await col.getMany(['a1', 't1']);
    expect(many.map(d => d?.id)).toEqual(['a1', undefined]);
    const manyAll = await col.getMany(['a1', 't1'], { includeDeleted: true });
    expect(manyAll.map(d => d?.id)).toEqual(['a1', 't1']);

    expect((await col.query().get()).map(d => d.id)).toEqual(['a1']);
    expect((await col.query().includeDeleted().get()).map(d => d.id).sort()).toEqual(['a1', 't1']);
    expect((await col.query().onlyDeleted().get()).map(d => d.id)).toEqual(['t1']);
    expect(await col.count()).toBe(1);
    expect(await col.includeDeleted().count()).toBe(2);
    expect(await col.onlyDeleted().count()).toBe(1);

    await transaction.run(adapter, async tx => {
      expect(await tx.get(trashed)).toBeUndefined();
      expect(await tx.get(trashed, { includeDeleted: true })).toMatchObject({ id: 't1' });
      const txMany = await tx.getMany([alive, trashed]);
      expect(txMany.map(d => d?.id)).toEqual(['a1', undefined]);
    });
  });

  it('pre-validates all bulkCreate items before committing any chunk', async () => {
    const adapter = createMemoryAdapter();
    const col = SoftDoc.collection(adapter);
    await expect(col.bulkCreate([
      { id: 'c1', data: { title: 'Valid' } },
      { id: 'c2', data: { title: 123 as unknown as string } },
    ], { chunkSize: 1 })).rejects.toBeInstanceOf(SchemaValidationError);
    expect(await col.doc('c1').exists()).toBe(false);
    expect(await col.count()).toBe(0);
  });

  it('reports PartialBulkWriteError with succeededIds and failedChunks on commit failure', async () => {
    const adapter = createMemoryAdapter();
    const col = SoftDoc.collection(adapter);
    await col.create({ title: 'Existing' }, 'd2');

    await expect(col.bulkCreate([
      { id: 'd1', data: { title: 'First' } },
      { id: 'd2', data: { title: 'Conflict' } },
      { id: 'd3', data: { title: 'Third' } },
    ], { chunkSize: 1 })).rejects.toMatchObject({
      name: 'PartialBulkWriteError',
      code: 'partial-bulk-write',
      succeededIds: ['d1'],
      failedChunks: [expect.objectContaining({ chunkIndex: 1, ids: ['d2'] })],
    });
    expect(await col.doc('d1').exists()).toBe(true);
    expect(await col.doc('d3').exists()).toBe(false);
  });

  it('caches Document.sub per instance', () => {
    const adapter = createMemoryAdapter();
    const doc = parents.collection(adapter).doc('p1');
    expect(doc.sub).toBe(doc.sub);
  });

  it('throws in paginate() when a cursor field is undefined', async () => {
    const adapter = createMemoryAdapter();
    const col = SoftDoc.collection(adapter);
    await col.create({ title: 'MissingOrder' }, 'm1');
    await col.create({ title: 'HasOrder', order: 1 }, 'h1');
    const m1 = await adapter.getDocument('soft_docs/m1');
    const h1 = await adapter.getDocument('soft_docs/h1');
    adapter.queryCollection = async () => [m1, h1];
    await expect(
      col.orderBy('order').paginate({ pageSize: 1 }),
    ).rejects.toThrow(/cursor.*undefined/i);
  });

  it('supports signal, maxPages, maxItems, and non-advancing cursor guard in stream()', async () => {
    const adapter = createMemoryAdapter();
    const col = SoftDoc.collection(adapter);
    for (let i = 0; i < 5; i++) {
      await col.create({ title: `D${i}`, order: i }, `d${i}`);
    }

    const byItems: string[] = [];
    for await (const item of col.orderBy('order').stream({ pageSize: 2, maxItems: 3 })) {
      byItems.push(item.id);
    }
    expect(byItems).toEqual(['d0', 'd1', 'd2']);

    const byPages: string[] = [];
    for await (const item of col.orderBy('order').stream({ pageSize: 2, maxPages: 1 })) {
      byPages.push(item.id);
    }
    expect(byPages).toEqual(['d0', 'd1']);

    const controller = new AbortController();
    controller.abort(new Error('stopped'));
    await expect(col.orderBy('order').stream({ pageSize: 2, signal: controller.signal }).next())
      .rejects.toThrow('stopped');
  });

  it('supports conflict: overwrite and validate in ArchiveCollection.restore()', async () => {
    const adapter = createMemoryAdapter();
    const col = SoftDoc.collection(adapter);
    const doc = await col.create({ title: 'Original' }, 'r1');
    const archive = doc.archiveCollection();
    await doc.archive();
    await col.create({ title: 'Current' }, 'r1');

    await archive.restore('r1', col, { conflict: 'overwrite', migrate: true, validate: true });
    expect(await col.doc('r1').get()).toMatchObject({ title: 'Original' });
    expect(await archive.get('r1')).toBeUndefined();
  });

  it('rejects duplicate group keys for different models in createDatabase()', () => {
    const adapter = createMemoryAdapter();
    const childA = defineModel({ name: 'items', schema: z.object({ a: z.string() }) });
    const childB = defineModel({ name: 'items', schema: z.object({ b: z.number() }) });
    const rootA = defineModel({ name: 'roots_a', schema: z.object({ name: z.string() }), subcollections: { shared: childA } });
    const rootB = defineModel({ name: 'roots_b', schema: z.object({ name: z.string() }), subcollections: { shared: childB } });
    expect(() => createDatabase(adapter, { rootA, rootB })).toThrow(/Duplicate collection group key "shared"/);
  });

  it('enforces softDelete in Document.exists() with includeDeleted option', async () => {
    const adapter = createMemoryAdapter();
    const col = SoftDoc.collection(adapter);
    const doc = await col.create({ title: 'Temp' }, 's1');
    expect(await doc.exists()).toBe(true);
    await doc.softDelete();
    expect(await doc.exists()).toBe(false);
    expect(await doc.exists({ includeDeleted: true })).toBe(true);
    await doc.restore();
    expect(await doc.exists()).toBe(true);
  });

  it('caps bulkCreate default chunkSize to adapter.capabilities.maxBatchCreateWrites', async () => {
    const base = createMemoryAdapter();
    const batchSizes: number[] = [];
    const adapter = {
      ...base,
      capabilities: { ...base.capabilities!, maxBatchCreateWrites: 3 },
      createBatch: () => {
        const b = base.createBatch();
        let count = 0;
        return {
          create: (p: string, d: Record<string, unknown>) => { count++; b.create(p, d); },
          set: b.set.bind(b),
          update: b.update.bind(b),
          delete: b.delete.bind(b),
          commit: async () => { batchSizes.push(count); await b.commit(); },
        };
      },
    };
    const col = SoftDoc.collection(adapter);
    const items = Array.from({ length: 7 }, (_, i) => ({ id: `i${i}`, data: { title: `T${i}` } }));
    await col.bulkCreate(items);
    expect(batchSizes).toEqual([3, 3, 1]);
  });

  it('aligns errors with sorted failedChunks and reports skippedIds in runChunked', async () => {
    const { runChunked } = await import('../../src/core/bulk');
    const err0 = new Error('chunk 0 failed');
    const err1 = new Error('chunk 1 failed');
    let release0!: () => void;
    const wait0 = new Promise<void>(resolve => { release0 = resolve; });

    const promise = runChunked(
      ['a', 'b', 'c', 'd'],
      1,
      2,
      id => id,
      async (_chunk, index) => {
        if (index === 1) throw err1; // fails BEFORE chunk 0
        if (index === 0) {
          await wait0;
          throw err0;
        }
      },
    );
    await new Promise(resolve => setTimeout(resolve, 10));
    release0();

    try {
      await promise;
      throw new Error('expected PartialBulkWriteError');
    } catch (error) {
      expect(error).toBeInstanceOf(PartialBulkWriteError);
      const bulkErr = error as PartialBulkWriteError;
      expect(bulkErr.failedChunks.map(c => c.chunkIndex)).toEqual([0, 1]);
      expect(bulkErr.errors).toEqual([err0, err1]);
      expect(bulkErr.skippedIds).toEqual(['c', 'd']);
      expect(bulkErr.message).toContain('2 skipped');
    }
  });

  it('rejects colliding model.name across distinct group keys in createDatabase()', () => {
    const adapter = createMemoryAdapter();
    const modelA = defineModel({ name: 'shared_items', schema: z.object({ a: z.string() }) });
    const modelB = defineModel({ name: 'shared_items', schema: z.object({ b: z.number() }) });
    expect(() => createDatabase(adapter, { groupA: modelA, groupB: modelB })).toThrow(/Duplicate collection group name "shared_items"/);
  });

  it('checks AbortSignal before yielding each item in stream() and detects non-primitive repeated cursors', async () => {
    const adapter = createMemoryAdapter();
    const col = SoftDoc.collection(adapter);
    await col.create({ title: 'A', order: 1 }, 'a');
    await col.create({ title: 'B', order: 2 }, 'b');

    const controller = new AbortController();
    const seen: string[] = [];
    await expect((async () => {
      for await (const item of col.orderBy('order').stream({ pageSize: 2, signal: controller.signal })) {
        seen.push(item.id);
        controller.abort(new Error('mid-page abort'));
      }
    })()).rejects.toThrow('mid-page abort');
    expect(seen).toEqual(['a']);

    const cursorPairs: [unknown[], unknown[]][] = [
      [[new Date(1000)], [{ seconds: 1, nanoseconds: 0, toDate: () => new Date(1000), toMillis: () => 1000 }]],
      [
        [{ seconds: 1, nanoseconds: 0, toDate: () => new Date(1000), toMillis: () => 1000 }],
        [{ seconds: 1, nanoseconds: 0, toDate: () => new Date(1000), toMillis: () => 1000 }],
      ],
      [[new Uint8Array([1, 2, 3])], [new Uint8Array([1, 2, 3])]],
      [[{ latitude: 37.5, longitude: 127.0 }], [{ latitude: 37.5, longitude: 127.0 }]],
      [[{ id: 'r1', path: 'refs/r1' }], [{ id: 'r1', path: 'refs/r1' }]],
      [[{ nested: { ok: true } }], [{ nested: { ok: true } }]],
    ];
    for (const [firstCursor, secondCursor] of cursorPairs) {
      let page = 0;
      const q = SoftDoc.collection(createMemoryAdapter()).query();
      vi.spyOn(q, 'paginate').mockImplementation(async () => ({
        items: [{ id: `d${page}`, title: 'T', order: 1 }],
        nextCursor: page++ === 0 ? firstCursor : secondCursor,
        hasMore: true,
      }));
      await expect((async () => {
        for await (const _ of q.stream({ pageSize: 1, maxPages: 5 })) {
          // drain
        }
      })()).rejects.toThrow(/did not advance/);
    }
  });

  it('types ArchiveCollection query().get() to include id', async () => {
    const adapter = createMemoryAdapter();
    const col = SoftDoc.collection(adapter);
    const doc = await col.create({ title: 'Saved' }, 'x1');
    await doc.archive();
    const archive = col.archiveCollection();
    const items = await archive.query().get();
    expectTypeOf(items[0]!.id).toEqualTypeOf<string>();
    expect(items).toEqual([expect.objectContaining({ id: 'x1', title: 'Saved' })]);
  });
});

describe('Round 3 core regressions', () => {
  const softSchema = z.object({ title: z.string(), order: z.number().optional() });
  const SoftDoc = defineModel({
    name: 'r3_soft',
    schemas: { base: softSchema, get: softSchema.extend({ id: z.string() }) },
    softDelete: true,
    timestamps: false,
  });

  it('does not treat prototype properties like toString as soft-deleted', async () => {
    const ProtoSoft = defineModel({
      name: 'proto_soft',
      schema: z.object({ title: z.string() }),
      softDelete: { field: 'toString' },
      timestamps: false,
    });
    const adapter = createMemoryAdapter();
    const col = ProtoSoft.collection(adapter);
    const doc = await col.create({ title: 'Visible' }, 'v1');
    expect(await doc.exists()).toBe(true);
    expect(await doc.get()).toMatchObject({ id: 'v1', title: 'Visible' });
    expect((await col.getMany(['v1'])).map(d => d?.id)).toEqual(['v1']);
    await transaction.run(adapter, async tx => {
      expect(await tx.get(doc)).toMatchObject({ id: 'v1', title: 'Visible' });
    });
  });

  it('honors includeDeleted on getAll/get and prevents contradicting filters from neutralizing onlyDeleted()', async () => {
    const adapter = createMemoryAdapter();
    const col = SoftDoc.collection(adapter);
    await col.create({ title: 'Alive' }, 'a1');
    const trashed = await col.create({ title: 'Trashed' }, 't1');
    await trashed.softDelete();

    expect((await col.getAll()).map(d => d.id)).toEqual(['a1']);
    expect((await col.getAll({ includeDeleted: true })).map(d => d.id).sort()).toEqual(['a1', 't1']);
    expect((await col.query().get({ includeDeleted: true })).map(d => d.id).sort()).toEqual(['a1', 't1']);
    // onlyDeleted() takes precedence over includeDeleted: true
    expect((await col.onlyDeleted().get({ includeDeleted: true })).map(d => d.id)).toEqual(['t1']);

    await expect(
      col.where('deletedAt' as never, '==', null as never).onlyDeleted().get(),
    ).rejects.toThrow(/onlyDeleted/);
  });

  it('preserves archivedAt and works with strict schemas in archive find()/findOne() and doc(id)', async () => {
    const StrictDoc = defineModel({
      name: 'strict_docs',
      schema: z.strictObject({ title: z.string() }),
      softDelete: true,
    });
    const adapter = createMemoryAdapter();
    const col = StrictDoc.collection(adapter);
    const doc = await col.create({ title: 'Secret' }, 's1');
    await doc.softDelete();
    const archive = col.archiveCollection();
    await doc.archive();

    const found = await archive.find();
    expect(found).toHaveLength(1);
    expect(found[0]!.id).toBe('s1');
    expect(found[0]!.archivedAt).toBeInstanceOf(MemoryTimestamp);
    const one = await archive.findOne();
    expect(one?.id).toBe('s1');
    expect(one?.archivedAt).toBeInstanceOf(MemoryTimestamp);

    // archive.doc(id) defaults to includeDeleted: true so soft-deleted archived docs remain visible.
    expect(await archive.doc('s1').exists()).toBe(true);
    expect(await archive.doc('s1').get({ validate: false })).toMatchObject({ id: 's1', title: 'Secret' });
    expect(await archive.doc('s1').getOrThrow({ validate: false })).toMatchObject({ id: 's1', title: 'Secret' });
    expect(await archive.doc('s1').exists({ includeDeleted: false })).toBe(false);

    // Also verify default (no options) get() / getOrThrow() on a standard soft-delete model.
    const col2 = SoftDoc.collection(adapter);
    const d2 = await col2.create({ title: 'Soft' }, 's2');
    await d2.softDelete();
    await d2.archive();
    const arch2 = col2.archiveCollection();
    expect(await arch2.doc('s2').exists()).toBe(true);
    expect(await arch2.doc('s2').get()).toMatchObject({ id: 's2', title: 'Soft' });
    expect(await arch2.doc('s2').getOrThrow()).toMatchObject({ id: 's2', title: 'Soft' });
    expect(await arch2.doc('s2').get({ includeDeleted: false })).toBeUndefined();
  });

  it('rejects explicit chunkSize exceeding adapter maxBatchCreateWrites/maxBatchWrites upfront and attaches cause to PartialBulkWriteError', async () => {
    const base = createMemoryAdapter();
    const adapter = {
      ...base,
      capabilities: { ...base.capabilities!, maxBatchCreateWrites: 2, maxBatchWrites: 5 },
    };
    const col = SoftDoc.collection(adapter);
    await expect(col.bulkCreate([
      { id: '1', data: { title: 'A' } },
      { id: '2', data: { title: 'B' } },
      { id: '3', data: { title: 'C' } },
    ], { chunkSize: 3 })).rejects.toThrow(RangeError);
    expect(await col.count()).toBe(0);

    await expect(col.bulkDelete(['1', '2', '3', '4', '5', '6'], { chunkSize: 6 })).rejects.toThrow(RangeError);

    const { runChunked } = await import('../../src/core/bulk');
    const rootErr = new Error('boom');
    await expect(runChunked(['a'], 1, 1, x => x, async () => { throw rootErr; }))
      .rejects.toMatchObject({ name: 'PartialBulkWriteError', cause: rootErr });
  });

  it('does not falsely abort stream() when plain-object cursor has matching seconds/nanoseconds but different extra fields', async () => {
    let page = 0;
    const q = SoftDoc.collection(createMemoryAdapter()).query();
    vi.spyOn(q, 'paginate').mockImplementation(async () => {
      if (page === 0) {
        page++;
        return { items: [{ id: 'd0', title: 'A' }], nextCursor: [{ seconds: 5, nanoseconds: 0, label: 'a' }], hasMore: true };
      }
      if (page === 1) {
        page++;
        return { items: [{ id: 'd1', title: 'B' }], nextCursor: [{ seconds: 5, nanoseconds: 0, label: 'b' }], hasMore: true };
      }
      return { items: [{ id: 'd2', title: 'C' }], nextCursor: undefined, hasMore: false };
    });
    const out: string[] = [];
    for await (const item of q.stream({ pageSize: 1, maxPages: 5 })) out.push(item.id);
    expect(out).toEqual(['d0', 'd1', 'd2']);
  });

  it('rejects colliding archiveCollectionName across distinct models in createDatabase()', () => {
    const adapter = createMemoryAdapter();
    const m1 = defineModel({ name: 'm1', schema: z.object({ a: z.string() }), archiveCollectionName: 'shared_arch' });
    const m2 = defineModel({ name: 'm2', schema: z.object({ b: z.string() }), archiveCollectionName: 'shared_arch' });
    expect(() => createDatabase(adapter, { m1, m2 })).toThrow(/Duplicate archive collection name "shared_arch"/);
  });
});

describe('Round 4 core regressions', () => {
  it('honors Document.defaultIncludeDeleted in TypedTransaction.get/getOrThrow/getMany', async () => {
    const Soft = defineModel({
      name: 'r4_tx_soft',
      schema: z.object({ title: z.string() }),
      softDelete: true,
      timestamps: false,
    });
    const adapter = createMemoryAdapter();
    const col = Soft.collection(adapter);
    const live = await col.create({ title: 'Soft' }, 's1');
    await live.softDelete();
    await live.archive();
    const archDoc = col.archiveCollection().doc('s1');

    await transaction.run(adapter, async tx => {
      // Live doc is hidden by default
      expect(await tx.get(live)).toBeUndefined();
      // Archive doc defaults to includeDeleted: true
      expect(await tx.get(archDoc)).toMatchObject({ id: 's1', title: 'Soft' });
      expect(await tx.getOrThrow(archDoc)).toMatchObject({ id: 's1', title: 'Soft' });
      const many = await tx.getMany([live, archDoc]);
      expect(many[0]).toBeUndefined();
      expect(many[1]).toMatchObject({ id: 's1', title: 'Soft' });
      // Explicit includeDeleted: false overrides defaultIncludeDeleted
      expect(await tx.get(archDoc, { includeDeleted: false })).toBeUndefined();
    });
  });

  it('detects archiveCollectionName vs live name collisions and recursive sibling subcollection collisions in createDatabase()', () => {
    const adapter = createMemoryAdapter();
    // Self-collision
    const self = defineModel({ name: 'self_col', schema: z.object({ a: z.string() }), archiveCollectionName: 'self_col' });
    expect(() => createDatabase(adapter, { self })).toThrow(/collides with live collection/);

    // Cross-model archive vs live name collision
    const users = defineModel({ name: 'users', schema: z.object({ a: z.string() }) });
    const archivedUsers = defineModel({ name: 'archived_users', schema: z.object({ a: z.string() }) });
    expect(() => createDatabase(adapter, { users, archivedUsers })).toThrow(/collides with live collection/);

    // Sibling subcollections sharing archiveCollectionName
    const subA = defineModel({ name: 'sub_a', schema: z.object({ a: z.string() }), archiveCollectionName: 'sub_arch' });
    const subB = defineModel({ name: 'sub_b', schema: z.object({ b: z.string() }), archiveCollectionName: 'sub_arch' });
    const parent1 = defineModel({ name: 'p1', schema: z.object({ x: z.string() }), subcollections: { subA, subB } });
    expect(() => createDatabase(adapter, { parent1 })).toThrow(/Duplicate archive collection name "sub_arch".*under "parent1"/);

    // Sibling subcollection archive colliding with another sibling live name
    const subC = defineModel({ name: 'sub_c', schema: z.object({ a: z.string() }), archiveCollectionName: 'sub_d' });
    const subD = defineModel({ name: 'sub_d', schema: z.object({ b: z.string() }) });
    const parent2 = defineModel({ name: 'p2', schema: z.object({ x: z.string() }), subcollections: { subC, subD } });
    expect(() => createDatabase(adapter, { parent2 })).toThrow(/under "parent2".*collides with live collection/);

    // Cyclic subcollection graphs terminate cleanly without stack overflow
    const child = defineModel({ name: 'cyc_child', schema: z.object({ c: z.string() }) });
    const parent = defineModel({ name: 'cyc_parent', schema: z.object({ p: z.string() }), subcollections: { child } });
    expect(() => createDatabase(adapter, { parent })).not.toThrow();
  });

  it('preserves archivedAtField for readFilters/transforms/afterRead and re-freezes readonly docs in ArchiveCollection.find({ validate: true })', async () => {
    const seenInFilter: unknown[] = [];
    const seenInTransform: unknown[] = [];
    const seenInAfterRead: unknown[] = [];
    const M = defineModel({
      name: 'r4_arch_hooks',
      schema: z.object({ title: z.string() }),
      schemaVersion: 1,
      onFutureVersion: 'readonly',
      readFilters: [data => {
        seenInFilter.push(data.archivedAt);
        return data;
      }],
      transforms: {
        archivedAt: {
          read: (value: unknown) => {
            seenInTransform.push(value);
            return value;
          },
        },
      } as Record<string, any>,
      hooks: {
        afterRead: data => {
          seenInAfterRead.push(data.archivedAt);
          return data;
        },
      },
    });
    const adapter = createMemoryAdapter();
    const col = M.collection(adapter);
    const ts = MemoryTimestamp.now();
    await adapter.createDocument(col.archiveCollection().doc('f1').path, {
      title: 'Future',
      schemaVersion: 2,
      archivedAt: ts,
    });
    const found = await col.archiveCollection().find({}, { validate: true });
    expect(found).toHaveLength(1);
    expect(seenInFilter[0]).toEqual(ts);
    expect(seenInTransform[0]).toEqual(ts);
    expect(seenInAfterRead[0]).toEqual(ts);
    expect(found[0]!.archivedAt).toEqual(ts);
    expect(Object.isFrozen(found[0])).toBe(true);

    // Strict schema retries without archivedAtField when schema rejects unknown keys,
    // while still exposing archivedAtField during the initial read pipeline pass.
    const strictSeen: unknown[] = [];
    const Strict = defineModel({
      name: 'r4_arch_strict',
      schema: z.strictObject({ title: z.string() }),
      injectId: false,
      readFilters: [data => {
        strictSeen.push(data.archivedAt);
        return data;
      }],
    });
    const strictCol = Strict.collection(adapter);
    await adapter.createDocument(strictCol.archiveCollection().doc('s1').path, {
      title: 'Strict',
      archivedAt: ts,
    });
    const strictFound = await strictCol.archiveCollection().find({}, { validate: true });
    expect(strictFound).toHaveLength(1);
    expect(strictSeen[0]).toEqual(ts);
    expect(strictFound[0]!.archivedAt).toEqual(ts);
  });

  it('handles cursorValuesEqual for plain {seconds,nanoseconds}, +0/-0, Map, Set, and RegExp', async () => {
    const M = defineModel({ name: 'r4_cursor', schema: z.object({ title: z.string() }), timestamps: false });

    const runStreamPair = async (first: unknown[], second: unknown[]) => {
      let page = 0;
      const q = M.collection(createMemoryAdapter()).query();
      vi.spyOn(q, 'paginate').mockImplementation(async () => ({
        items: [{ id: `d${page}`, title: 'T' }],
        nextCursor: page++ === 0 ? first : second,
        hasMore: true,
      }));
      const out: string[] = [];
      for await (const item of q.stream({ pageSize: 1, maxPages: 3 })) out.push(item.id);
      return out;
    };

    // Plain { seconds, nanoseconds } without toDate must NOT equal Date or Timestamp
    const ts = { seconds: 1, nanoseconds: 0, toDate: () => new Date(1000), toMillis: () => 1000 };
    await expect(runStreamPair([{ seconds: 1, nanoseconds: 0 }], [new Date(1000)])).resolves.toEqual(['d0', 'd1', 'd2']);
    await expect(runStreamPair([{ seconds: 1, nanoseconds: 0 }], [ts])).resolves.toEqual(['d0', 'd1', 'd2']);

    // +0 and -0, Map, Set, RegExp must be detected as equal (aborting infinite loop)
    const equalPairs: [unknown[], unknown[]][] = [
      [[0], [-0]],
      [[new Map<string, unknown>([['a', { x: 1 }], ['b', 2]])], [new Map<string, unknown>([['b', 2], ['a', { x: 1 }]])]],
      [[new Set([1, { k: 'v' }])], [new Set([{ k: 'v' }, 1])]],
      [[/abc/gi], [/abc/gi]],
    ];
    for (const [first, second] of equalPairs) {
      await expect(runStreamPair(first, second)).rejects.toThrow(/did not advance/);
    }

    // Distinct RegExp/Map/Set must advance normally
    await expect(runStreamPair([/abc/g], [/abc/gi])).resolves.toEqual(['d0', 'd1', 'd2']);
    await expect(runStreamPair([new Map([['a', 1]])], [new Map([['a', 2]])])).resolves.toEqual(['d0', 'd1', 'd2']);
    await expect(runStreamPair([new Set([1, 2])], [new Set([1, 3])])).resolves.toEqual(['d0', 'd1', 'd2']);
  });

  it('validates signal and pageSize before maxPages === 0 || maxItems === 0 early return in stream()', async () => {
    const M = defineModel({ name: 'r4_stream', schema: z.object({ title: z.string() }), timestamps: false });
    const q = M.collection(createMemoryAdapter()).query();
    const aborted = new AbortController();
    aborted.abort(new Error('already aborted'));

    await expect((async () => {
      for await (const _ of q.stream({ signal: aborted.signal, maxPages: 0 })) {
        // noop
      }
    })()).rejects.toThrow('already aborted');

    await expect((async () => {
      for await (const _ of q.stream({ pageSize: 0, maxItems: 0 })) {
        // noop
      }
    })()).rejects.toThrow(RangeError);
  });

  it('sorts succeededIds in original chunk order when concurrency > 1 in runChunked()', async () => {
    const { runChunked } = await import('../../src/core/bulk');
    const err = await runChunked(
      ['a', 'b', 'c', 'd'],
      1,
      2,
      id => id,
      async (_chunk, index) => {
        if (index === 0) await new Promise(resolve => setTimeout(resolve, 25));
        if (index === 1) await new Promise(resolve => setTimeout(resolve, 1));
        if (index === 2) throw new Error('chunk 2 failed');
      },
    ).catch(e => e);
    expect(err).toMatchObject({
      name: 'PartialBulkWriteError',
      succeededIds: ['a', 'b'],
      skippedIds: ['d'],
    });
  });
});

describe('Zod helpers', () => {
  it('validates dates, timestamp-like values, and ODM sentinels', () => {
    const timestamp = MemoryTimestamp.now();
    const sentinel = increment(2);
    expect(timestampSchema().parse(timestamp)).toBe(timestamp);
    expect(timestampSchema().safeParse({ seconds: 1, nanoseconds: 0 }).success).toBe(false);
    expect(dateOrTimestampSchema().parse(timestamp.toDate())).toEqual(timestamp.toDate());
    expect(fieldValueSchema().parse(sentinel)).toBe(sentinel);
    expect(fieldValueSchema().safeParse({ __odmFieldValue: 'increment' }).success).toBe(false);
    expect(withFieldValueSchema(z.number()).parse(2)).toBe(2);
    expect(withFieldValueSchema(z.number()).parse(sentinel)).toBe(sentinel);
  });
});
