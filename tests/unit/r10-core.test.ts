import { describe, expect, expectTypeOf, it, vi } from 'vitest';
import { z } from 'zod/v4';
import { createMemoryAdapter, defineModel } from '../../src/index';
import type { ModelGetData, SelectResult } from '../../src/index';
import { normalizeAdapterError } from '../../src/adapters/shared';

describe('r10 types', () => {
  it('InjectIdMeta distributes over unions', () => {
    const M = defineModel({
      name: 'u',
      schemas: {
        base: z.union([
          z.object({ kind: z.literal('a'), id: z.number(), x: z.string() }),
          z.object({ kind: z.literal('b'), y: z.number() }),
        ]),
      },
    });
    type A = Extract<ModelGetData<typeof M>, { kind: 'a' }>;
    type B = Extract<ModelGetData<typeof M>, { kind: 'b' }>;
    expectTypeOf<A['id']>().toEqualTypeOf<number>();
    expectTypeOf<B['id']>().toEqualTypeOf<string>();
  });
  it('InjectIdMeta narrows optional id (zod optional)', () => {
    const M = defineModel({
      name: 'm',
      schemas: { base: z.object({ id: z.string().optional(), name: z.string() }) },
    });
    expectTypeOf<ModelGetData<typeof M>['id']>().toEqualTypeOf<string>();
  });
  it('SelectResult marks index-signature nested selections optional', () => {
    type R = SelectResult<{ id: string; scores: Record<string, number> }, 'scores.math'>;
    expectTypeOf<R['scores']>().toEqualTypeOf<{ math?: number | undefined } | undefined>();
  });
  it('SelectResult deep paths do not collapse to never', () => {
    type Deep = { a: { b: { c: { d: { e: { f: { g: number } } } } } } };
    type R = SelectResult<Deep, 'a.b.c.d.e.f.g'>;
    expectTypeOf<R>().not.toBeNever();
    expectTypeOf<R['a']>().not.toBeNever();
  });
});

describe('r10 adapters', () => {
  it("memory rejects mergeFields: ['']", async () => {
    const adapter = createMemoryAdapter();
    await expect(adapter.setDocument('i/a', { v: 1 }, { mergeFields: [''] })).rejects.toMatchObject({ name: 'InvalidPathError' });
  });
  it('memory __name__ ignores DocRefLike from other collections', async () => {
    const adapter = createMemoryAdapter();
    await adapter.createDocument('users/a', { v: 1 });
    await adapter.createDocument('other/a', { v: 2 });
    const rows = await adapter.queryCollection('users', [{ type: 'where', field: '__name__', op: '==', value: { id: 'a', path: 'other/a' } }]);
    expect(rows).toEqual([]);
    const ok = await adapter.queryCollection('users', [{ type: 'where', field: '__name__', op: '==', value: { id: 'a', path: 'users/a' } }]);
    expect(ok).toHaveLength(1);
  });
  it('invalid where + limit(0) throws QueryConstraintError on memory/web/admin', async () => {
    const bad = [{ type: 'where', field: 'name', op: 'in', value: [] }, { type: 'limit', count: 0 }] as never;
    await expect(createMemoryAdapter().queryCollection('i', bad)).rejects.toMatchObject({ code: 'query-constraint' });
    const { planLimits } = await import('../../src/adapters/shared');
    expect(() => planLimits(bad)).toThrow(expect.objectContaining({ code: 'query-constraint' }));
    expect(() => planLimits([{ type: 'limit', count: -1 }])).toThrow(expect.objectContaining({ code: 'query-constraint' }));
  });
  it('admin getQuery applies planLimits', async () => {
    const get = vi.fn(async () => ({ docs: [] }));
    const limit = vi.fn();
    const q: Record<string, unknown> = { get, limit };
    limit.mockReturnValue(q);
    const { createAdminAdapter } = await import('../../src/adapters/admin');
    const adapter = createAdminAdapter({ collection: () => q } as never);
    await expect(adapter.queryCollection('i', [{ type: 'limit', count: 0 }])).resolves.toEqual([]);
    expect(get).not.toHaveBeenCalled();
    expect(limit).not.toHaveBeenCalled();
  });
  it('normalizeAdapterError preserves message without path', () => {
    const e = normalizeAdapterError({ code: 5, message: 'sdk says nope' });
    expect(e.code).toBe('not-found');
    expect(e.message).toContain('sdk says nope');
    const a = normalizeAdapterError({ code: 6, message: 'dup thing' });
    expect(a.code).toBe('already-exists');
    expect(a.message).toContain('dup thing');
    expect(normalizeAdapterError({ code: 5 }, { path: 'i/a' }).code).toBe('not-found');
  });
});
