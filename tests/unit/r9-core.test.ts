import { describe, expect, expectTypeOf, it } from 'vitest';
import { z } from 'zod/v4';
import { createMemoryAdapter, defineModel } from '../../src/index';
import type { ModelArchivedData, ModelGetData, SelectResult } from '../../src/index';
import { normalizeAdapterError, planLimits } from '../../src/adapters/shared';

describe('r9 SelectResult optionality', () => {
  it('makes parent optional when selected leaf is optional', () => {
    type R = SelectResult<{ id: string; meta: { subtitle?: string; x: number } }, 'meta.subtitle'>;
    expectTypeOf<R>().toEqualTypeOf<{ id: string; meta?: { subtitle?: string | undefined } | undefined }>();
  });
  it('makes parent optional with nullable middle path', () => {
    type R = SelectResult<{ id: string; a: { b: { c: string } | null } }, 'a.b.c'>;
    expectTypeOf<R>().toEqualTypeOf<{ id: string; a?: { b?: { c: string } } }>();
  });
  it('handles discriminated union branches lacking the path', () => {
    type R = SelectResult<
      { id: string; payload: { x: { y: number } } | { z: string } },
      'payload.x.y'
    >;
    expectTypeOf<R>().toEqualTypeOf<{ id: string; payload?: { x: { y: number } } }>();
  });
  it('handles string | object unions', () => {
    type R = SelectResult<{ id: string; a: string | { b: number } }, 'a.b'>;
    expectTypeOf<R['a']>().toEqualTypeOf<{ b: number } | undefined>();
  });
  it('keeps required parents required', () => {
    type R = SelectResult<{ id: string; a: { b: number } }, 'a.b'>;
    expectTypeOf<R>().toEqualTypeOf<{ id: string; a: { b: number } }>();
  });
});

describe('r9 model types', () => {
  const Union = defineModel({
    name: 'u',
    schemas: {
      base: z.discriminatedUnion('kind', [
        z.object({ kind: z.literal('a'), a: z.string() }),
        z.object({ kind: z.literal('b'), b: z.number() }),
      ]),
    },
  });
  it('ModelArchivedData distributes over unions', () => {
    type A = Extract<ModelArchivedData<typeof Union>, { kind: 'a' }>;
    expectTypeOf<A['a']>().toEqualTypeOf<string>();
  });
  it('InjectIdMeta narrows optional id', () => {
    const M = defineModel({
      name: 'm',
      schemas: { base: z.object({ id: z.string().optional(), n: z.number() }) },
    });
    expectTypeOf<ModelGetData<typeof M>['id']>().toEqualTypeOf<string>();
  });
});

describe('r9 adapters', () => {
  it('planLimits validates all limits and limitToLast ordering', () => {
    expect(() => planLimits([{ type: 'limit', count: -1 }, { type: 'limit', count: 5 }])).toThrow();
    expect(() => planLimits([{ type: 'limitToLast', count: 2 }])).toThrow(/orderBy/);
    const plan = planLimits([{ type: 'limit', count: 3 }, { type: 'limit', count: 0 }]);
    expect(plan.empty).toBe(true);
  });

  it('normalizes more grpc codes', () => {
    expect(normalizeAdapterError({ code: 'unauthenticated' }).code).toBe('permission-denied');
    expect(normalizeAdapterError({ code: 9 }).code).toBe('invalid-argument');
    expect(normalizeAdapterError({ code: 'out-of-range' }).code).toBe('invalid-argument');
  });

  it('empty merge set stores a copy so transactions detect conflicts', async () => {
    const adapter = createMemoryAdapter();
    await adapter.createDocument('c/1', { v: 1 });
    let first = true;
    const result = await adapter.runTransaction(async tx => {
      await tx.get('c/1');
      if (first) {
        first = false;
        await adapter.setDocument('c/1', {}, { merge: true });
      }
      return 'ok';
    });
    expect(result).toBe('ok');
    expect(first).toBe(false);
  });

  it('__name__ accepts doc ref like values', async () => {
    const adapter = createMemoryAdapter();
    await adapter.createDocument('c/a', { v: 1 });
    await adapter.createDocument('c/b', { v: 2 });
    const ref = { id: 'b', path: 'c/b' };
    const eq = await adapter.queryCollection('c', [{ type: 'where', field: '__name__', op: '==', value: ref }]);
    expect(eq.map(s => s.id)).toEqual(['b']);
    const after = await adapter.queryCollection('c', [
      { type: 'orderBy', field: '__name__' },
      { type: 'startAfter', values: [{ id: 'a', path: 'c/a' }] },
    ]);
    expect(after.map(s => s.id)).toEqual(['b']);
  });

  it('sum/average propagate NaN and Infinity', async () => {
    const adapter = createMemoryAdapter();
    await adapter.createDocument('c/a', { n: 1 });
    await adapter.createDocument('c/b', { n: Number.POSITIVE_INFINITY });
    const r = await adapter.aggregateCollection('c', { s: { type: 'sum', field: 'n' }, a: { type: 'average', field: 'n' } }, []);
    expect(r.s).toBe(Number.POSITIVE_INFINITY);
    expect(r.a).toBe(Number.POSITIVE_INFINITY);
  });
});
