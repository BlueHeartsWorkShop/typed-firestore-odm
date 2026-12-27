import { describe, expect, expectTypeOf, it, vi } from 'vitest';
import { z } from 'zod';
import {
  Collection,
  CollectionGroup,
  createMemoryAdapter,
  defineModel,
  SchemaValidationError,
} from '../../src';
import type { AggregateResult, PageResult } from '../../src';

describe('Phase 2 Firestore I/O optimizations', () => {
  const itemSchema = z.object({
    id: z.string(),
    name: z.string(),
    category: z.string(),
    price: z.number(),
    meta: z.object({
      weight: z.number().optional(),
      tag: z.string().optional(),
    }).optional(),
  });

  const itemCreateSchema = itemSchema.omit({ id: true });

  const Item = defineModel({
    name: 'items',
    schemas: {
      base: itemCreateSchema,
      get: itemSchema,
    },
    timestamps: { enabled: false },
  });

  const commentSchema = z.object({
    id: z.string(),
    text: z.string(),
    votes: z.number(),
    stats: z.object({
      score: z.number(),
    }).optional(),
  });

  const Comment = defineModel({
    name: 'comments',
    schemas: {
      base: commentSchema.omit({ id: true }),
      get: commentSchema,
    },
    timestamps: { enabled: false },
  });

  const Post = defineModel({
    name: 'posts',
    schemas: { base: z.object({ title: z.string() }) },
    timestamps: { enabled: false },
    subcollections: { comments: Comment },
  });

  describe('Collection.getMany', () => {
    it('preserves input order, maps missing docs to undefined, handles duplicates and empty arrays', async () => {
      const adapter = createMemoryAdapter();
      const items = new Collection(Item, adapter);

      await items.create({ name: 'Alpha', category: 'a', price: 10 }, 'a1');
      await items.create({ name: 'Beta', category: 'b', price: 20 }, 'b1');
      await items.create({ name: 'Gamma', category: 'a', price: 30 }, 'g1');

      await expect(items.getMany([])).resolves.toEqual([]);

      const results = await items.getMany(['g1', 'missing', 'a1', 'g1', 'b1', 'missing']);
      expect(results).toEqual([
        { id: 'g1', name: 'Gamma', category: 'a', price: 30 },
        undefined,
        { id: 'a1', name: 'Alpha', category: 'a', price: 10 },
        { id: 'g1', name: 'Gamma', category: 'a', price: 30 },
        { id: 'b1', name: 'Beta', category: 'b', price: 20 },
        undefined,
      ]);
    });

    it('supports { validate: false } and validates ID segments', async () => {
      const adapter = createMemoryAdapter();
      const items = new Collection(Item, adapter);
      await adapter.setDocument('items/bad', { name: 'Bad', price: 'not-a-number' });

      await expect(items.getMany(['bad'])).rejects.toThrow(SchemaValidationError);
      await expect(items.getMany(['bad'], { validate: false })).resolves.toEqual([
        { id: 'bad', name: 'Bad', price: 'not-a-number' },
      ]);
      await expect(items.getMany(['a/b'])).rejects.toThrow(TypeError);
    });
  });

  describe('Aggregations (count, sum, average, aggregate)', () => {
    it('returns count=0, sum=0, average=null on empty collections', async () => {
      const adapter = createMemoryAdapter();
      const items = new Collection(Item, adapter);

      await expect(items.count()).resolves.toBe(0);
      await expect(items.sum('price')).resolves.toBe(0);
      await expect(items.average('price')).resolves.toBeNull();
      await expect(items.aggregate({
        total: { type: 'count' },
        revenue: { type: 'sum', field: 'price' },
        avgPrice: { type: 'average', field: 'price' },
      })).resolves.toEqual({ total: 0, revenue: 0, avgPrice: null });
    });

    it('computes filtered aggregations and nested dot-path fields on Collection', async () => {
      const adapter = createMemoryAdapter();
      const items = new Collection(Item, adapter);

      await items.create({ name: 'A', category: 'books', price: 10, meta: { weight: 1.5, tag: 'x' } }, '1');
      await items.create({ name: 'B', category: 'books', price: 20, meta: { weight: 2.5, tag: 'y' } }, '2');
      await items.create({ name: 'C', category: 'books', price: 30 }, '3');
      await items.create({ name: 'D', category: 'games', price: 100, meta: { weight: 5 } }, '4');

      const books = items.where('category', '==', 'books');
      await expect(books.count()).resolves.toBe(3);
      await expect(books.sum('price')).resolves.toBe(60);
      await expect(books.average('price')).resolves.toBe(20);
      await expect(books.sum('meta.weight')).resolves.toBe(4);
      await expect(books.average('meta.weight')).resolves.toBe(2);

      // select() constraints are ignored during aggregation
      const result = await books.select('name').aggregate({
        total: { type: 'count' },
        sumPrice: { type: 'sum', field: 'price' },
        avgWeight: { type: 'average', field: 'meta.weight' },
      });
      expectTypeOf(result).toEqualTypeOf<AggregateResult<{
        total: { type: 'count' };
        sumPrice: { type: 'sum'; field: 'price' };
        avgWeight: { type: 'average'; field: 'meta.weight' };
      }>>();
      expect(result).toEqual({ total: 3, sumPrice: 60, avgWeight: 2 });
    });

    it('computes aggregations on CollectionGroup across multiple parents', async () => {
      const adapter = createMemoryAdapter();
      const posts = new Collection(Post, adapter);
      const group = new CollectionGroup(Comment, adapter);

      const p1 = await posts.create({ title: 'P1' }, 'p1');
      const p2 = await posts.create({ title: 'P2' }, 'p2');
      await p1.subcollection('comments').create({ text: 'c1', votes: 2, stats: { score: 10 } }, 'c1');
      await p1.subcollection('comments').create({ text: 'c2', votes: 4, stats: { score: 20 } }, 'c2');
      await p2.subcollection('comments').create({ text: 'c3', votes: 6, stats: { score: 30 } }, 'c3');

      await expect(group.count()).resolves.toBe(3);
      await expect(group.sum('votes')).resolves.toBe(12);
      await expect(group.average('votes')).resolves.toBe(4);
      await expect(group.where('votes', '>=', 4).aggregate({
        n: { type: 'count' },
        totalScore: { type: 'sum', field: 'stats.score' },
        avgScore: { type: 'average', field: 'stats.score' },
      })).resolves.toEqual({ n: 2, totalScore: 50, avgScore: 25 });
    });
  });

  describe('bulkCreate, bulkUpdate, bulkDelete', () => {
    it('chunks 1,200 documents into 3 commits with default chunkSize 500', async () => {
      const adapter = createMemoryAdapter();
      const createBatchSpy = vi.spyOn(adapter, 'createBatch');
      const items = new Collection(Item, adapter);

      const inputs = Array.from({ length: 1200 }, (_, i) => ({
        id: `item-${String(i).padStart(4, '0')}`,
        data: { name: `Item ${i}`, category: i % 2 === 0 ? 'even' : 'odd', price: i },
      }));

      const createdDocs = await items.bulkCreate(inputs);
      expect(createdDocs).toHaveLength(1200);
      expect(createdDocs[0]?.id).toBe('item-0000');
      expect(createdDocs[1199]?.id).toBe('item-1199');
      expect(createBatchSpy).toHaveBeenCalledTimes(3);
      await expect(items.count()).resolves.toBe(1200);

      createBatchSpy.mockClear();
      await items.bulkUpdate(
        inputs.map(({ id }, i) => ({ id, data: { price: i + 1000 } })),
      );
      expect(createBatchSpy).toHaveBeenCalledTimes(3);
      await expect(items.doc('item-0000').get()).resolves.toMatchObject({ price: 1000 });
      await expect(items.doc('item-1199').get()).resolves.toMatchObject({ price: 2199 });

      createBatchSpy.mockClear();
      await items.bulkDelete(inputs.map(({ id }) => id));
      expect(createBatchSpy).toHaveBeenCalledTimes(3);
      await expect(items.count()).resolves.toBe(0);
    });

    it('supports custom chunkSize and concurrency, and preserves return order', async () => {
      const adapter = createMemoryAdapter();
      const createBatchSpy = vi.spyOn(adapter, 'createBatch');
      const items = new Collection(Item, adapter);

      const inputs = Array.from({ length: 10 }, (_, i) => ({
        data: { name: `Item ${i}`, category: 'bulk', price: i },
      }));

      const docs = await items.bulkCreate(inputs, { chunkSize: 3, concurrency: 2 });
      expect(docs).toHaveLength(10);
      expect(createBatchSpy).toHaveBeenCalledTimes(4); // 3 + 3 + 3 + 1

      const fetched = await items.getMany(docs.map(d => d.id));
      expect(fetched.map(item => item?.name)).toEqual(inputs.map(input => input.data.name));
    });

    it('handles empty arrays as no-op and rejects invalid chunkSize/concurrency', async () => {
      const adapter = createMemoryAdapter();
      const createBatchSpy = vi.spyOn(adapter, 'createBatch');
      const items = new Collection(Item, adapter);

      await expect(items.bulkCreate([])).resolves.toEqual([]);
      await expect(items.bulkUpdate([])).resolves.toBeUndefined();
      await expect(items.bulkDelete([])).resolves.toBeUndefined();
      expect(createBatchSpy).not.toHaveBeenCalled();

      await expect(items.bulkCreate([], { chunkSize: 0 })).rejects.toThrow(RangeError);
      await expect(items.bulkCreate([], { chunkSize: 501 })).rejects.toThrow(RangeError);
      await expect(items.bulkCreate([], { chunkSize: 1.5 })).rejects.toThrow(RangeError);
      await expect(items.bulkUpdate([], { concurrency: 0 })).rejects.toThrow(RangeError);
      await expect(items.bulkDelete([], { chunkSize: -1 })).rejects.toThrow(RangeError);
    });
  });

  describe('select field projection', () => {
    it('projects top-level and dot-path fields and skips full-schema validation by default', async () => {
      const adapter = createMemoryAdapter();
      const items = new Collection(Item, adapter);

      await items.create({
        name: 'Book',
        category: 'media',
        price: 15,
        meta: { weight: 0.8, tag: 'hardcover' },
      }, 'book-1');

      const projected = await items.select('name', 'meta.tag').get();
      expect(projected).toEqual([{ id: 'book-1', name: 'Book', meta: { tag: 'hardcover' } }]);

      const first = await items.select('name').first();
      expect(first).toEqual({ id: 'book-1', name: 'Book' });

      // Explicit validate: true runs full schema validation and fails on partial doc
      await expect(items.select('name').get({ validate: true })).rejects.toThrow(SchemaValidationError);
      await expect(items.select('name').first({ validate: true })).rejects.toThrow(SchemaValidationError);
    });

    it('projects fields on CollectionGroup', async () => {
      const adapter = createMemoryAdapter();
      const posts = new Collection(Post, adapter);
      const group = new CollectionGroup(Comment, adapter);

      const post = await posts.create({ title: 'P' }, 'p1');
      await post.subcollection('comments').create({ text: 'hi', votes: 5, stats: { score: 42 } }, 'c1');

      const result = await group.select('text', 'stats.score').get();
      expect(result).toEqual([{ id: 'c1', text: 'hi', stats: { score: 42 } }]);
    });
  });

  describe('paginate and stream', () => {
    it('paginates with default __name__ ordering and exact boundary', async () => {
      const adapter = createMemoryAdapter();
      const items = new Collection(Item, adapter);

      const emptyPage = await items.paginate({ pageSize: 2 });
      expect(emptyPage).toEqual({ items: [], nextCursor: undefined, hasMore: false });

      await expect(items.paginate({ pageSize: 0 })).rejects.toThrow(RangeError);
      await expect(items.paginate({ pageSize: 1.5 })).rejects.toThrow(RangeError);

      await items.create({ name: 'B', category: 'c', price: 2 }, 'id-2');
      await items.create({ name: 'A', category: 'c', price: 1 }, 'id-1');
      await items.create({ name: 'C', category: 'c', price: 3 }, 'id-3');

      const exact = await items.paginate({ pageSize: 3 });
      expect(exact.items.map(i => i.id)).toEqual(['id-1', 'id-2', 'id-3']);
      expect(exact.hasMore).toBe(false);
      expect(exact.nextCursor).toBeUndefined();

      const page1 = await items.paginate({ pageSize: 2 });
      expectTypeOf(page1).toEqualTypeOf<PageResult<z.infer<typeof itemSchema>>>();
      expect(page1.items.map(i => i.id)).toEqual(['id-1', 'id-2']);
      expect(page1.hasMore).toBe(true);
      expect(page1.nextCursor).toEqual(['id-2']);

      const page2 = await items.paginate({ pageSize: 2, cursor: page1.nextCursor });
      expect(page2.items.map(i => i.id)).toEqual(['id-3']);
      expect(page2.hasMore).toBe(false);
      expect(page2.nextCursor).toBeUndefined();
    });

    it('paginates with explicit orderBy and streams all items', async () => {
      const adapter = createMemoryAdapter();
      const items = new Collection(Item, adapter);

      for (const [id, price] of [['a', 30], ['b', 10], ['c', 50], ['d', 20], ['e', 40]] as const) {
        await items.create({ name: id.toUpperCase(), category: 'c', price }, id);
      }

      const ordered = items.orderBy('price', 'desc');
      const p1 = await ordered.paginate({ pageSize: 2 });
      expect(p1.items.map(i => i.price)).toEqual([50, 40]);
      expect(p1.hasMore).toBe(true);
      expect(p1.nextCursor).toEqual([40, 'e']);

      const p2 = await ordered.paginate({ pageSize: 2, cursor: p1.nextCursor });
      expect(p2.items.map(i => i.price)).toEqual([30, 20]);
      expect(p2.hasMore).toBe(true);
      expect(p2.nextCursor).toEqual([20, 'd']);

      const p3 = await ordered.paginate({ pageSize: 2, cursor: p2.nextCursor });
      expect(p3.items.map(i => i.price)).toEqual([10]);
      expect(p3.hasMore).toBe(false);
      expect(p3.nextCursor).toBeUndefined();

      const streamed: z.infer<typeof itemSchema>[] = [];
      for await (const item of ordered.stream({ pageSize: 2 })) {
        streamed.push(item);
      }
      expect(streamed.map(i => i.price)).toEqual([50, 40, 30, 20, 10]);
    });

    it('paginates and streams a CollectionGroup with default __name__ ordering', async () => {
      const adapter = createMemoryAdapter();
      const posts = new Collection(Post, adapter);
      const group = new CollectionGroup(Comment, adapter);

      const p1 = await posts.create({ title: 'P1' }, 'p1');
      const p2 = await posts.create({ title: 'P2' }, 'p2');
      await p1.subcollection('comments').create({ text: 'a', votes: 1 }, 'c1');
      await p1.subcollection('comments').create({ text: 'b', votes: 2 }, 'c2');
      await p2.subcollection('comments').create({ text: 'c', votes: 3 }, 'c1');

      const streamed: z.infer<typeof commentSchema>[] = [];
      for await (const comment of group.stream({ pageSize: 2 })) {
        streamed.push(comment);
      }
      expect(streamed).toEqual([
        { id: 'c1', text: 'a', votes: 1 },
        { id: 'c2', text: 'b', votes: 2 },
        { id: 'c1', text: 'c', votes: 3 },
      ]);
    });
  });
});
