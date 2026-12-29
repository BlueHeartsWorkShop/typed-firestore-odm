import { describe, expect, expectTypeOf, it, vi } from 'vitest';
import { arrayUnion, createMemoryAdapter, deleteField, increment, serverTimestamp } from '../../src/index';
import type { PathValue, SelectResult } from '../../src/index';

describe('r7 MemoryAdapter Map/Set sentinels', () => {
  it('rejects sentinels in Map keys, nested keys and arrayUnion Maps', async () => {
    const adapter = createMemoryAdapter();
    const bad = [
      new Map([[serverTimestamp(), 'v']]),
      new Map([[{ a: deleteField() }, 'v']]),
      new Map([['k', { a: serverTimestamp() }]]),
      new Set([{ a: increment(1) }]),
    ];
    for (const [i, v] of bad.entries()) {
      await expect(adapter.createDocument(`c/${i}`, { v } as never)).rejects.toMatchObject({ code: 'invalid-argument' });
    }
    await expect(adapter.createDocument('c/u', { v: arrayUnion(new Map([[increment(1), 'v']])) } as never))
      .rejects.toMatchObject({ code: 'invalid-argument' });
  });

  it('preserves sanitized Map/Set contents (ignoreUndefinedProperties)', async () => {
    const adapter = createMemoryAdapter({ ignoreUndefinedProperties: true } as never);
    await adapter.createDocument('c/m', {
      m: new Map([['k', { a: 1, b: undefined }]]),
      s: new Set([{ a: 1, b: undefined }]),
    } as never);
    const snap = await adapter.getDocument('c/m');
    const data = snap.data() as Record<string, unknown>;
    expect([...(data.m as Map<string, object>).values()][0]).toEqual({ a: 1 });
    expect(Object.keys([...(data.m as Map<string, object>).values()][0]!)).toEqual(['a']);
    expect(Object.keys([...(data.s as Set<object>)][0]!)).toEqual(['a']);
  });
});

describe('r7 WebAdapter planLimits', () => {
  it('handles reused limit objects and limitToLast without orderBy', async () => {
    vi.resetModules();
    const getDocs = vi.fn(async () => ({ docs: [] }));
    const limit = vi.fn(() => ({}));
    vi.doMock('firebase/firestore', async importOriginal => ({
      ...await importOriginal<object>(), getDocs, limit, collection: () => ({}), query: () => ({}),
    }));
    const { createWebAdapter } = await import('../../src/adapters/web');
    const adapter = createWebAdapter({} as never);
    const same = { type: 'limit', count: 5 } as const;
    await adapter.queryCollection('items', [same, { type: 'where', field: 'a', op: '==', value: 1 } as never, same]);
    expect(limit).toHaveBeenCalledTimes(1);
    await expect(adapter.queryCollection('items', [{ type: 'limitToLast', count: 0 }])).rejects.toMatchObject({ code: 'query-constraint' });
    vi.doUnmock('firebase/firestore');
  });
});

describe('r7 types', () => {
  it('SelectResult distributes over unions', () => {
    expectTypeOf<SelectResult<{ id: string; a: number } | { id: string; b: string }, 'a'>>()
      .toEqualTypeOf<{ id: string; a: number } | { id: string }>();
  });
  it('PathValue distributes over P', () => {
    expectTypeOf<PathValue<{ a: { x: number } }, 'a.x' | 'missing'>>().toEqualTypeOf<unknown>();
    expectTypeOf<PathValue<{ a: { x: number } }, 'a.x'>>().toEqualTypeOf<number>();
  });
});
