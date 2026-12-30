import { beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod/v4';
import { FieldValue } from 'firebase-admin/firestore';
import type { Firestore as AdminFirestore } from 'firebase-admin/firestore';
import { vector as webVector } from 'firebase/firestore';
import type { Firestore as WebFirestore } from 'firebase/firestore';
import { createAdminAdapter } from '../../src/adapters/admin';
import { createWebAdapter } from '../../src/adapters/web';
import {
  createMemoryAdapter, defineModel, fieldValues, isFieldValueSentinel, isVectorValueLike, MemoryVectorValue,
  QueryConstraintError, UnsupportedOperationError, vectorValue,
} from '../../src/index';
import type { FirestoreAdapter, VectorQuerySpec, VectorValueLike } from '../../src/index';

const web = vi.hoisted(() => ({
  doc: vi.fn(),
  collection: vi.fn(),
  setDoc: vi.fn(),
}));

vi.mock('firebase/firestore', async importOriginal => ({
  ...(await importOriginal<typeof import('firebase/firestore')>()),
  ...web,
}));

const Item = defineModel({
  name: 'items',
  schema: z.object({
    label: z.string(),
    category: z.string(),
    embedding: z.custom<VectorValueLike>(isVectorValueLike),
    deletedAt: z.any().optional(),
  }),
  softDelete: true,
});

const spec = (overrides: Partial<VectorQuerySpec> = {}): VectorQuerySpec => ({
  vectorField: 'embedding',
  queryVector: [1, 0],
  limit: 10,
  distanceMeasure: 'EUCLIDEAN',
  ...overrides,
});

const ids = (rows: readonly unknown[]) => rows.map(row => (row as { id: string }).id);

async function seed(vectors: Record<string, readonly number[]>, category: (id: string) => string = () => 'x') {
  const adapter = createMemoryAdapter();
  for (const [id, values] of Object.entries(vectors)) {
    await adapter.createDocument(`items/${id}`, {
      label: id.toUpperCase(), category: category(id), embedding: vectorValue(values), deletedAt: null,
    });
  }
  return { adapter, items: Item.collection(adapter) };
}

describe('vectorValue()', () => {
  it.each([
    ['an empty array', []],
    ['a sparse array', [1, , 3]],
    ['a preallocated sparse array', new Array(2)],
    ['NaN', [1, NaN]],
    ['Infinity', [Infinity]],
    ['-Infinity', [0, -Infinity]],
    ['a string element', [1, '2']],
    ['a non-array', 'abc'],
  ])('rejects %s', (_name, input) => {
    expect(() => vectorValue(input as unknown as number[])).toThrow(RangeError);
  });

  it('copies and freezes its input', () => {
    const source = [1, 2, 3];
    const sentinel = vectorValue(source);
    source[0] = 99;

    expect(sentinel.values).toEqual([1, 2, 3]);
    expect(Object.isFrozen(sentinel)).toBe(true);
    expect(Object.isFrozen(sentinel.values)).toBe(true);
    expect(() => (sentinel.values as number[]).push(4)).toThrow(TypeError);
  });

  it('is a branded FieldValue sentinel, also exposed on fieldValues', () => {
    expect(isFieldValueSentinel(vectorValue([1]))).toBe(true);
    expect(fieldValues.vectorValue).toBe(vectorValue);
    expect(fieldValues.vectorValue([1])).toMatchObject({ __odmFieldValue: 'vector', values: [1] });
    expect(isFieldValueSentinel({ __odmFieldValue: 'vector', values: [1] })).toBe(false);
  });
});

describe('isVectorValueLike and MemoryVectorValue', () => {
  it('recognizes objects exposing toArray()', () => {
    expect(isVectorValueLike(new MemoryVectorValue([1]))).toBe(true);
    expect(isVectorValueLike({ toArray: () => [1] })).toBe(true);
    expect(isVectorValueLike(FieldValue.vector([1]))).toBe(true);
    expect(isVectorValueLike(webVector([1]))).toBe(true);
  });

  it.each([
    ['null', null],
    ['a plain array', [1, 2]],
    ['a Date', new Date()],
    ['a plain object', { values: [1] }],
    ['a non-function toArray', { toArray: [1] }],
    ['a non-function isEqual', { toArray: () => [1], isEqual: true }],
    ['a timestamp', { seconds: 1, nanoseconds: 0, toDate: () => new Date(), toMillis: () => 1000, toArray: () => [] }],
    ['a sentinel', vectorValue([1])],
  ])('rejects %s', (_name, value) => {
    expect(isVectorValueLike(value)).toBe(false);
  });

  it('returns defensive copies from toArray()', () => {
    const source = [1, 2];
    const value = new MemoryVectorValue(source);
    source[0] = 9;
    value.toArray()[1] = 9;
    expect(value.toArray()).toEqual([1, 2]);
  });

  it('compares element by element with isEqual()', () => {
    const value = new MemoryVectorValue([1, 2]);
    expect(value.isEqual(new MemoryVectorValue([1, 2]))).toBe(true);
    expect(value.isEqual(new MemoryVectorValue([2, 1]))).toBe(false);
    expect(value.isEqual(new MemoryVectorValue([1, 2, 3]))).toBe(false);
    expect(value.isEqual(null as unknown as VectorValueLike)).toBe(false);
    expect(value.isEqual({} as VectorValueLike)).toBe(false);
  });

  it('is what the memory adapter stores for the sentinel', async () => {
    const { adapter } = await seed({ a: [1, 2] });
    const stored = (await adapter.getDocument('items/a')).data()?.embedding;
    expect(stored).toBeInstanceOf(MemoryVectorValue);
    expect((stored as MemoryVectorValue).toArray()).toEqual([1, 2]);
    expect(adapter.encodeValue!(vectorValue([3]))).toEqual(new MemoryVectorValue([3]));
    expect(adapter.capabilities?.supportsVectorSearch).toBe(true);
  });
});

describe('MemoryAdapter findNearest', () => {
  it('sorts EUCLIDEAN by ascending distance and applies the limit', async () => {
    const { items } = await seed({ far: [3, 4], near: [1, 0], mid: [0, 2] });
    const options = { distanceMeasure: 'EUCLIDEAN', distanceResultField: 'distance' } as const;

    const all = await items.findNearest('embedding', [0, 0], { ...options, limit: 10 });
    expect(ids(all)).toEqual(['near', 'mid', 'far']);
    expect(all.map(row => (row as unknown as { distance: number }).distance)).toEqual([1, 2, 5]);
    expect(ids(await items.findNearest('embedding', [0, 0], { ...options, limit: 2 }))).toEqual(['near', 'mid']);
  });

  it('sorts COSINE by ascending distance, treating a zero vector as distance 1', async () => {
    const { items } = await seed({ opposite: [-1, 0], orthogonal: [0, 1], same: [5, 0], diagonal: [1, 1], zero: [0, 0] });
    const rows = await items.findNearest('embedding', [1, 0], {
      limit: 10, distanceMeasure: 'COSINE', distanceResultField: 'distance',
    }) as unknown as { id: string; distance: number }[];

    expect(ids(rows)).toEqual(['same', 'diagonal', 'orthogonal', 'zero', 'opposite']);
    const expected = [0, 1 - Math.SQRT1_2, 1, 1, 2];
    rows.forEach((row, i) => expect(row.distance).toBeCloseTo(expected[i]!, 10));
  });

  it('sorts DOT_PRODUCT by descending similarity', async () => {
    const { items } = await seed({ low: [-2, 0], high: [3, 0], mid: [1, 5] });
    const rows = await items.findNearest('embedding', [1, 0], {
      limit: 10, distanceMeasure: 'DOT_PRODUCT', distanceResultField: 'score',
    }) as unknown as { score: number }[];

    expect(ids(rows)).toEqual(['high', 'mid', 'low']);
    expect(rows.map(row => row.score)).toEqual([3, 1, -2]);
  });

  it.each([
    ['EUCLIDEAN', 2, ['a', 'b']],
    ['COSINE', 0, ['a', 'b', 'c']],
    ['DOT_PRODUCT', 2, ['c', 'b']],
  ] as const)('applies an inclusive %s distanceThreshold', async (distanceMeasure, distanceThreshold, expected) => {
    const { items } = await seed({ a: [1, 0], b: [2, 0], c: [4, 0] });
    const rows = await items.findNearest('embedding', [0 + (distanceMeasure === 'EUCLIDEAN' ? 0 : 1), 0], {
      limit: 10, distanceMeasure, distanceThreshold,
    });
    expect(ids(rows)).toEqual(expected);
  });

  it('accepts a VectorValueLike query vector', async () => {
    const { items } = await seed({ a: [1, 0], b: [0, 1] });
    const rows = await items.findNearest('embedding', new MemoryVectorValue([0, 1]), {
      limit: 1, distanceMeasure: 'EUCLIDEAN',
    });
    expect(ids(rows)).toEqual(['b']);
  });

  it('restores a dot-path distanceResultField that schema validation strips', async () => {
    const Nested = defineModel({
      name: 'items',
      schema: z.object({
        embedding: z.custom<VectorValueLike>(isVectorValueLike),
        meta: z.object({ source: z.string() }),
      }),
    });
    const adapter = createMemoryAdapter();
    await adapter.createDocument('items/a', { embedding: vectorValue([4, 0]), meta: { source: 's' } });

    const [row] = await Nested.collection(adapter).findNearest('embedding', [1, 0], {
      limit: 1, distanceMeasure: 'EUCLIDEAN', distanceResultField: 'meta.distance', validate: true,
    });

    expect((row as unknown as { meta: unknown }).meta).toEqual({ source: 's', distance: 3 });
  });

  it('writes the distance to a dot-path at the adapter level without mutating stored data', async () => {
    const { adapter } = await seed({ a: [4, 0] });
    await adapter.updateDocument('items/a', { meta: { source: 's' } });
    const [result] = await adapter.findNearestCollection!('items', spec({ distanceResultField: 'meta.distance' }));

    expect(result!.data()?.meta).toEqual({ source: 's', distance: 3 });
    expect((await adapter.getDocument('items/a')).data()?.meta).toEqual({ source: 's' });
  });

  it('creates missing parents for a dot-path distanceResultField', async () => {
    const { adapter } = await seed({ a: [4, 0] });
    const [result] = await adapter.findNearestCollection!('items', spec({ distanceResultField: 'search.score.value' }));
    expect(result!.data()?.search).toEqual({ score: { value: 3 } });
  });

  it('ranks before projecting, so select() may omit the vector field', async () => {
    const { adapter } = await seed({ far: [9, 0], near: [1, 0] });
    const rows = await adapter.findNearestCollection!('items', spec({ distanceResultField: 'distance' }), [
      { type: 'select', fields: ['label'] },
    ]);
    expect(rows.map(row => row.data())).toEqual([
      { label: 'NEAR', distance: 0 },
      { label: 'FAR', distance: 8 },
    ]);
  });

  it('pre-filters with where() before ranking and limiting', async () => {
    const { items } = await seed(
      { a: [1, 0], b: [2, 0], c: [3, 0] },
      id => (id === 'a' ? 'skip' : 'keep'),
    );
    const rows = await items.where('category', '==', 'keep')
      .findNearest('embedding', [1, 0], { limit: 1, distanceMeasure: 'EUCLIDEAN' });
    expect(ids(rows)).toEqual(['b']);
  });

  it('honors active, includeDeleted and onlyDeleted modes', async () => {
    const { items } = await seed({ a: [1, 0], b: [2, 0], c: [3, 0] });
    await items.doc('a').softDelete();
    const options = { limit: 10, distanceMeasure: 'EUCLIDEAN' } as const;

    expect(ids(await items.findNearest('embedding', [1, 0], options))).toEqual(['b', 'c']);
    expect(ids(await items.includeDeleted().findNearest('embedding', [1, 0], options))).toEqual(['a', 'b', 'c']);
    expect(ids(await items.onlyDeleted().findNearest('embedding', [1, 0], options))).toEqual(['a']);
    // A soft-deleted nearest neighbor must not consume the limit.
    expect(ids(await items.findNearest('embedding', [1, 0], { ...options, limit: 1 }))).toEqual(['b']);
  });

  it('skips dimension mismatches and non-vector or missing fields', async () => {
    const { adapter } = await seed({ ok: [1, 0], longer: [1, 0, 0], shorter: [1] });
    await adapter.createDocument('items/plain', { embedding: [1, 0] });
    await adapter.createDocument('items/text', { embedding: 'nope' });
    await adapter.createDocument('items/nil', { embedding: null });
    await adapter.createDocument('items/missing', { label: 'no vector' });

    const rows = await adapter.findNearestCollection!('items', spec());
    expect(rows.map(row => row.id)).toEqual(['ok']);
  });

  it('breaks distance ties deterministically by document path', async () => {
    const { adapter } = await seed({ c: [1, 0], a: [1, 0], b: [1, 0] });
    for (const distanceMeasure of ['EUCLIDEAN', 'COSINE', 'DOT_PRODUCT'] as const) {
      const rows = await adapter.findNearestCollection!('items', spec({ distanceMeasure }));
      expect(rows.map(row => row.id)).toEqual(['a', 'b', 'c']);
    }
  });

  it('returns an empty list for an empty collection', async () => {
    const items = Item.collection(createMemoryAdapter());
    await expect(items.findNearest('embedding', [1], { limit: 1, distanceMeasure: 'COSINE' })).resolves.toEqual([]);
  });

  it('searches a collection group across parents and tie-breaks by path', async () => {
    const adapter = createMemoryAdapter();
    const write = (path: string, values: number[]) => adapter.createDocument(path, {
      label: path, category: 'x', embedding: vectorValue(values), deletedAt: null,
    });
    await write('users/u2/items/same', [1, 0]);
    await write('users/u1/items/same', [1, 0]);
    await write('users/u3/items/far', [5, 0]);
    await write('users/u1/other/nope', [1, 0]);

    const rows = await Item.collectionGroup(adapter)
      .findNearest('embedding', [1, 0], { limit: 3, distanceMeasure: 'EUCLIDEAN' });
    expect(rows.map(row => (row as unknown as { label: string }).label)).toEqual([
      'users/u1/items/same', 'users/u2/items/same', 'users/u3/items/far',
    ]);
  });
});

describe('VectorQuerySpec validation', () => {
  let adapter: FirestoreAdapter;

  beforeEach(async () => {
    adapter = (await seed({ a: [1, 0] })).adapter;
  });

  it.each([
    ['an empty vectorField', { vectorField: '' }],
    ['a blank vectorField', { vectorField: '   ' }],
    ['an empty queryVector', { queryVector: [] }],
    ['a sparse queryVector', { queryVector: new Array(2) }],
    ['a NaN component', { queryVector: [NaN, 0] }],
    ['an infinite component', { queryVector: [1, Infinity] }],
    ['limit 0', { limit: 0 }],
    ['a negative limit', { limit: -1 }],
    ['limit 1001', { limit: 1001 }],
    ['a fractional limit', { limit: 1.5 }],
    ['a NaN limit', { limit: NaN }],
    ['an unknown distanceMeasure', { distanceMeasure: 'MANHATTAN' }],
    ['a NaN distanceThreshold', { distanceThreshold: NaN }],
    ['an infinite distanceThreshold', { distanceThreshold: Infinity }],
  ])('rejects %s', async (_name, overrides) => {
    const invalid = spec(overrides as Partial<VectorQuerySpec>);
    await expect(adapter.findNearestCollection!('items', invalid)).rejects.toBeInstanceOf(QueryConstraintError);
    await expect(adapter.findNearestCollectionGroup!('items', invalid)).rejects.toBeInstanceOf(QueryConstraintError);
    const { vectorField, queryVector, ...options } = invalid;
    await expect(Item.collection(adapter).findNearest(vectorField, queryVector, options))
      .rejects.toBeInstanceOf(QueryConstraintError);
  });

  it.each([1, 1000])('accepts the boundary limit %i', async limit => {
    await expect(adapter.findNearestCollection!('items', spec({ limit }))).resolves.toHaveLength(1);
  });
});

describe('AdminAdapter vector support', () => {
  const snapshot = {
    id: 'a', ref: { path: 'items/a' }, exists: true,
    data: () => ({ label: 'A', secret: 'x', distance: 0.5 }),
  };

  function fakeDb() {
    const nearest = { get: vi.fn(async () => ({ docs: [snapshot] })) };
    const query = {
      where: vi.fn(() => query),
      select: vi.fn(() => query),
      findNearest: vi.fn((_options: Record<string, unknown>) => nearest),
    };
    const ref = { set: vi.fn(async (_data: Record<string, unknown>) => {}) };
    const db = {
      doc: vi.fn(() => ref),
      collection: vi.fn(() => query),
      collectionGroup: vi.fn(() => query),
    };
    return { db, query, ref, adapter: createAdminAdapter(db as unknown as AdminFirestore) };
  }

  it('declares vector search support', () => {
    expect(fakeDb().adapter.capabilities?.supportsVectorSearch).toBe(true);
  });

  it('encodes the sentinel with FieldValue.vector', async () => {
    const { adapter, ref } = fakeDb();
    await adapter.setDocument('items/a', { embedding: vectorValue([1, 2]) });
    expect(ref.set.mock.calls[0]![0].embedding).toEqual(FieldValue.vector([1, 2]));
  });

  it.each([
    ['findNearestCollection', 'collection'],
    ['findNearestCollectionGroup', 'collectionGroup'],
  ] as const)('%s forwards every option to query.findNearest', async (method, factory) => {
    const { adapter, db, query } = fakeDb();
    const rows = await adapter[method]!('items', spec({
      limit: 3, distanceMeasure: 'COSINE', distanceResultField: 'distance', distanceThreshold: 0.7,
    }), [{ type: 'where', field: 'category', op: '==', value: 'x' }]);

    expect(db[factory]).toHaveBeenCalledWith('items');
    expect(query.where).toHaveBeenCalledWith('category', '==', 'x');
    expect(query.findNearest).toHaveBeenCalledExactlyOnceWith({
      vectorField: 'embedding',
      queryVector: FieldValue.vector([1, 0]),
      limit: 3,
      distanceMeasure: 'COSINE',
      distanceResultField: 'distance',
      distanceThreshold: 0.7,
    });
    expect(rows.map(row => [row.id, row.path])).toEqual([['a', 'items/a']]);
  });

  it('omits unset optional options and forwards a zero threshold', async () => {
    const { adapter, query } = fakeDb();
    await adapter.findNearestCollection!('items', spec());
    expect(query.findNearest.mock.calls[0]![0]).not.toHaveProperty('distanceResultField');
    expect(query.findNearest.mock.calls[0]![0]).not.toHaveProperty('distanceThreshold');
    await adapter.findNearestCollection!('items', spec({ distanceThreshold: 0 }));
    expect(query.findNearest.mock.calls[1]![0]).toHaveProperty('distanceThreshold', 0);
  });

  it('keeps the distance field when projecting selected fields', async () => {
    const { adapter } = fakeDb();
    const [row] = await adapter.findNearestCollection!('items', spec({ distanceResultField: 'distance' }), [
      { type: 'select', fields: ['label'] },
    ]);
    expect(row!.data()).toEqual({ label: 'A', distance: 0.5 });
  });

  it('does not query for limit(0) or an invalid spec', async () => {
    const { adapter, query } = fakeDb();
    await expect(adapter.findNearestCollection!('items', spec(), [{ type: 'limit', count: 0 }])).resolves.toEqual([]);
    await expect(adapter.findNearestCollection!('items', spec({ limit: 0 }))).rejects.toThrow(QueryConstraintError);
    expect(query.findNearest).not.toHaveBeenCalled();
  });
});

describe('WebAdapter vector support', () => {
  const db = {} as WebFirestore;

  beforeEach(() => {
    vi.resetAllMocks();
    web.doc.mockImplementation((_db: unknown, path: string) => ({ path }));
    web.collection.mockImplementation((_db: unknown, path: string) => ({ collection: path }));
    web.setDoc.mockResolvedValue(undefined);
  });

  it('encodes writes with vector()', async () => {
    await createWebAdapter(db).setDocument('items/a', { embedding: vectorValue([1, 2]) });
    const written = web.setDoc.mock.calls[0]![1] as { embedding: ReturnType<typeof webVector> };
    expect(written.embedding).toEqual(webVector([1, 2]));
    expect(written.embedding.toArray()).toEqual([1, 2]);
  });

  it('reports that vector search is unsupported', async () => {
    const adapter = createWebAdapter(db);
    expect(adapter.capabilities?.supportsVectorSearch).toBe(false);
    expect(adapter.findNearestCollection).toBeUndefined();
    expect(adapter.findNearestCollectionGroup).toBeUndefined();

    const options = { limit: 1, distanceMeasure: 'EUCLIDEAN' } as const;
    await expect(Item.collection(adapter).findNearest('embedding', [1], options))
      .rejects.toBeInstanceOf(UnsupportedOperationError);
    await expect(Item.collectionGroup(adapter).findNearest('embedding', [1], options))
      .rejects.toBeInstanceOf(UnsupportedOperationError);
  });
});
