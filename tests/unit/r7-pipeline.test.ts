import { describe, expect, it } from 'vitest';
import { z } from 'zod/v4';
import * as v from 'valibot';
import { createConverterPipeline } from '../../src/index';
import { deepFreeze } from '../../src/converters/migrations';

const setContext = { mode: 'set' } as const;
const only = (fieldSchemas: Record<string, unknown>) =>
  createConverterPipeline({ timestamps: false, fieldSchemas } as never);

describe('Round 7 deepFreeze', () => {
  it('blocks Buffer *Write variants', () => {
    const fb = deepFreeze(Buffer.from('abc')) as unknown as Record<string, (...a: unknown[]) => unknown>;
    for (const m of ['asciiWrite', 'base64Write', 'base64urlWrite', 'latin1Write', 'hexWrite', 'ucs2Write', 'utf8Write']) {
      expect(() => fb[m]!('X', 0)).toThrow(TypeError);
    }
  });
  it('Buffer.parent/buffer are independent copies', () => {
    const src = Buffer.from('abc');
    const fb = deepFreeze(src) as unknown as { parent: ArrayBuffer; buffer: ArrayBuffer };
    new Uint8Array(fb.parent)[0] = 0x58;
    expect(new Uint8Array(fb.buffer)[0]).toBe(0x61);
    expect(deepFreeze(Buffer.from('abc')).toString()).toBe('abc');
  });
  it('Map getOrInsert* are blocked', () => {
    const fm = deepFreeze(new Map([['a', 1]])) as unknown as Record<string, (...a: unknown[]) => unknown>;
    expect(() => fm.getOrInsert!('b', 2)).toThrow(TypeError);
    expect(() => fm.getOrInsertComputed!('b', () => 2)).toThrow(TypeError);
  });
  it('callbacks receive the proxy, not the raw target', () => {
    const fm = deepFreeze(new Map([['a', 1]]));
    fm.forEach((_v, _k, m) => { expect(m).toBe(fm); expect(() => m.set('b', 2)).toThrow(TypeError); });
    const fu = deepFreeze(new Uint8Array([1, 2]));
    fu.forEach((_v, _i, a) => { expect(() => a.fill(9)).toThrow(TypeError); });
    fu.reduce((acc, _x, _i, a) => { expect(() => a.fill(9)).toThrow(TypeError); return acc; }, 0);
  });
  it('Date valueOf is primitive', () => {
    const fd = deepFreeze(new Date(1000));
    expect(typeof fd.valueOf()).toBe('number');
    expect(fd.valueOf()).toBe(1000);
  });
});

describe('Round 7 validation', () => {
  it('z.array(z.string()).length(5).transform extracts length', () => {
    const p = only({ tags: z.array(z.string()).length(5).transform(x => x) });
    expect(() => p.toFirestoreSet({ tags: ['a', 'b', 'c', 'd', 'e'] }, setContext)).not.toThrow();
  });
  it('enum root refine not falsely reported', () => {
    const schema = z.object({ mode: z.enum(['write', 'read']), n: z.number() })
      .refine(o => o.mode === 'write' || o.n === 0);
    const p = createConverterPipeline({ timestamps: false, schemas: { base: schema } } as never);
    expect(() => p.toFirestoreSet({ mode: 'write', n: 1 }, setContext)).not.toThrow();
  });
  it('picklist schema builds', () => {
    const s = v.object({ a: v.picklist(['x', 'y']), b: v.number() });
    expect(() => createConverterPipeline({ timestamps: false, schemas: { base: s } } as never)).not.toThrow();
  });
});
