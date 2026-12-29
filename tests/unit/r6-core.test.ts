import { describe, expect, expectTypeOf, it, vi } from 'vitest';
import { arrayUnion, createMemoryAdapter, serverTimestamp } from '../../src/index';
import type { PathValue } from '../../src/index';

describe('r6 WebAdapter limit pre-validation', () => {
  it('short-circuits and never passes 0 / overridden limits to the SDK', async () => {
    vi.resetModules();
    const getDocs = vi.fn(async () => ({ docs: [] }));
    const getAggregateFromServer = vi.fn(async () => ({ data: () => ({ n: 7 }) }));
    const limit = vi.fn(() => ({}));
    const limitToLast = vi.fn(() => ({}));
    vi.doMock('firebase/firestore', async importOriginal => ({
      ...await importOriginal<object>(), getDocs, getAggregateFromServer, limit, limitToLast,
      collection: () => ({}), query: () => ({}),
    }));
    const { createWebAdapter } = await import('../../src/adapters/web');
    const adapter = createWebAdapter({} as never);
    await expect(adapter.queryCollection('items', [{ type: 'limit', count: 5 }, { type: 'limit', count: 0 }])).resolves.toEqual([]);
    await expect(adapter.aggregateCollection('items', { n: { type: 'count' }, s: { type: 'sum', field: 'a' }, a: { type: 'average', field: 'a' } },
      [{ type: 'limit', count: 0 }])).resolves.toEqual({ n: 0, s: 0, a: null });
    await expect(adapter.queryCollection('items', [{ type: 'limit', count: -1 }, { type: 'limit', count: 3 }])).rejects.toMatchObject({ code: 'query-constraint' });
    await expect(adapter.queryCollection('items', [{ type: 'limit', count: 1.5 }])).rejects.toMatchObject({ code: 'query-constraint' });
    await expect(adapter.aggregateCollection('items', { n: { type: 'count' } }, [{ type: 'limit', count: Number.NaN }, { type: 'limit', count: 2 }])).rejects.toMatchObject({ code: 'query-constraint' });
    await adapter.queryCollection('items', [{ type: 'limit', count: 0 }, { type: 'limit', count: 5 }]);
    expect(limit).toHaveBeenCalledTimes(1);
    expect(limit).toHaveBeenCalledWith(5);
    expect(limit).not.toHaveBeenCalledWith(0);
    expect(limitToLast).not.toHaveBeenCalledWith(0);
    vi.doUnmock('firebase/firestore');
  });
});

describe('r6 PathValue unions', () => {
  it('does not pollute union branches', () => {
    expectTypeOf<PathValue<{ a: { x: number } } | { a: { y: string } }, 'a.x'>>().toEqualTypeOf<number>();
    expectTypeOf<PathValue<{ a: { x: number } } | { a: null }, 'a.x'>>().toEqualTypeOf<number | null>();
    expectTypeOf<PathValue<{ a: { b: { x: number } } } | { a: { b: { y: string } } }, 'a.b.x'>>().toEqualTypeOf<number>();
    expectTypeOf<PathValue<{ a: { x: number } } | { a?: { y: string } }, 'a.x'>>().toEqualTypeOf<number | undefined>();
  });
});

describe('r6 MemoryAdapter', () => {
  it('compares __name__ in where by segments for collection groups', async () => {
    const adapter = createMemoryAdapter();
    await adapter.createDocument('users/a/items/1', { v: 1 });
    await adapter.createDocument('users/a-b/items/1', { v: 2 });
    const docs = await adapter.queryCollectionGroup('items', [{ type: 'where', field: '__name__', op: '<', value: 'users/a-b/items/1' }]);
    expect(docs).toHaveLength(1);
    expect(docs[0]?.data()).toEqual({ v: 1 });
  });

  it('rejects undefined / sentinels / cycles inside Map and Set', async () => {
    const adapter = createMemoryAdapter();
    const cyc = new Map<string, unknown>();
    cyc.set('self', cyc);
    await expect(adapter.createDocument('i/a', { m: new Map([['k', undefined]]) })).rejects.toMatchObject({ code: 'invalid-argument' });
    await expect(adapter.createDocument('i/b', { s: new Set([undefined]) })).rejects.toMatchObject({ code: 'invalid-argument' });
    await expect(adapter.createDocument('i/c', { m: new Map([['k', serverTimestamp()]]) })).rejects.toMatchObject({ code: 'invalid-argument' });
    await expect(adapter.createDocument('i/d', { m: cyc })).rejects.toThrow();
    await expect(adapter.createDocument('i/e', { l: arrayUnion(1) })).resolves.toBeUndefined();
  });

  it('validates every limit/limitToLast', async () => {
    const adapter = createMemoryAdapter();
    await adapter.createDocument('i/a', { v: 1 });
    await expect(adapter.queryCollection('i', [{ type: 'limit', count: -1 }, { type: 'limit', count: 1 }])).rejects.toMatchObject({ code: 'query-constraint' });
    await expect(adapter.queryCollection('i', [{ type: 'limit', count: 1.5 }, { type: 'limit', count: 1 }])).rejects.toBeDefined();
    await expect(adapter.queryCollection('i', [{ type: 'limit', count: Number.NaN }, { type: 'limit', count: 1 }])).rejects.toBeDefined();
  });
});
