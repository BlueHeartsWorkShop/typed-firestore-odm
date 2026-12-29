import { describe, expect, it } from 'vitest';
import { z } from 'zod/v4';
import { arrayUnion, createConverterPipeline } from '../../src/index';
import { deepFreeze } from '../../src/converters/migrations';

const setContext = { mode: 'set' } as const;
const only = (fieldSchemas: Record<string, unknown>) =>
  createConverterPipeline({ timestamps: false, fieldSchemas } as never);
const merge = (p: ReturnType<typeof only>, data: Record<string, unknown>) =>
  p.toFirestoreSet(data, setContext, { merge: true });

describe('Round 8 pipeline', () => {
  it('P1-1: frozen Map/Set/DataView do not expose nonexistent callback methods', () => {
    const fm = deepFreeze(new Map([['a', 1]])) as unknown as Record<string, unknown>;
    for (const m of ['map', 'filter', 'reduce', 'some', 'every', 'find']) expect(typeof fm[m]).toBe('undefined');
    const fs = deepFreeze(new Set([1])) as unknown as Record<string, unknown>;
    for (const m of ['map', 'filter', 'reduce']) expect(typeof fs[m]).toBe('undefined');
    const fd = deepFreeze(new DataView(new ArrayBuffer(4))) as unknown as Record<string, unknown>;
    for (const m of ['forEach', 'map', 'filter']) expect(typeof fd[m]).toBe('undefined');
    expect(typeof (fm as unknown as Map<string, number>).forEach).toBe('function');
  });

  it('P1-2: enum members are extracted through pipe', () => {
    const schema = z.object({ role: z.enum(['guest', 'member', 'admin']).pipe(z.string() as never), n: z.number() })
      .refine(o => o.role !== 'admin' || o.n === 0);
    const p = createConverterPipeline({ timestamps: false, schemas: { base: schema } } as never);
    expect(() => merge(p as never, { n: 0 })).not.toThrow();
  });

  it('P1-3: string equality refine allows valid partial merge', () => {
    const schema = z.object({ password: z.string(), confirmPassword: z.string() })
      .refine(o => o.password === o.confirmPassword, 'mismatch');
    const p = only({ cfg: schema, 'cfg.password': z.string() });
    expect(merge(p, { cfg: { password: 'secret' } })).toEqual({ cfg: { password: 'secret' } });
  });

  it('P2-4: extractMinLength reads pipe out', () => {
    const p = only({ tags: z.array(z.string()).pipe(z.array(z.string()).length(5)) });
    expect(() => p.toFirestoreUpdate({ tags: arrayUnion('a') } as never, { mode: 'update' })).not.toThrow();
  });

  it('P2-5: restore with readonly future version returns mutable data', () => {
    const p = createConverterPipeline({
      timestamps: false, injectId: false, schemaVersion: 2, versionField: 'v', onFutureVersion: 'readonly',
    } as never);
    const out = p.toFirestoreRestore({ v: 5, createdAt: new Date(1000), nested: { a: 1 } }, { mode: 'set' } as never,
      { migrate: true } as never) as { createdAt: Date; nested: { a: number } };
    expect(Date.prototype.getTime.call(out.createdAt)).toBe(1000);
    expect(() => { out.nested.a = 2; }).not.toThrow();
    expect(Object.isFrozen(out)).toBe(false);
  });

  it('P2-6: arrayUnion honours fixed lengths outside the pad sizes', () => {
    const p = only({ tags: z.array(z.string()).length(5) });
    expect(() => p.toFirestoreUpdate({ tags: arrayUnion('a') } as never, { mode: 'update' })).not.toThrow();
  });

  it('P2-7: conditional optional-sibling refine allows valid partial merge', () => {
    const schema = z.object({ mode: z.enum(['a', 'b']), extra: z.string().optional(), other: z.string() })
      .refine(o => o.mode === 'a' || o.extra !== undefined, 'extra required');
    const p = only({ cfg: schema, 'cfg.mode': z.enum(['a', 'b']) });
    expect(merge(p, { cfg: { mode: 'b' } })).toEqual({ cfg: { mode: 'b' } });
  });
});
