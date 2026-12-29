import { describe, expect, it } from 'vitest';
import * as v from 'valibot';
import { z } from 'zod/v4';
import { arrayRemove, createConverterPipeline, increment, SchemaValidationError } from '../../src/index';
import { deepFreeze } from '../../src/converters/migrations';
import { readPath } from '../../src/converters/touched-validation';

const setContext = { mode: 'set' } as const;
const readContext = { id: 'n1', path: 'c/n1' };
const only = (fieldSchemas: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
  createConverterPipeline({ timestamps: false, fieldSchemas, ...extra } as never);
const merge = (p: ReturnType<typeof only>, data: Record<string, unknown>) =>
  p.toFirestoreSet(data, setContext, { merge: true });

describe('Round 6 deepFreeze', () => {
  it('Date/Map/Set resist prototype .call mutation but still read', () => {
    const fd = deepFreeze(new Date(1000));
    expect(() => Date.prototype.setUTCFullYear.call(fd, 1999)).toThrow(TypeError);
    expect(() => fd.setTime(5)).toThrow(TypeError);
    expect(fd instanceof Date && fd.getTime()).toBe(1000);
    const fm = deepFreeze(new Map([['a', 1]]));
    expect(() => Map.prototype.set.call(fm, 'b', 2)).toThrow(TypeError);
    expect(() => fm.set('b', 2)).toThrow(TypeError);
    expect(fm instanceof Map && fm.get('a')).toBe(1);
    expect(fm.size).toBe(1);
    expect([...fm]).toEqual([['a', 1]]);
    const fs = deepFreeze(new Set([1]));
    expect(() => Set.prototype.add.call(fs, 2)).toThrow(TypeError);
    expect(() => fs.add(2)).toThrow(TypeError);
    expect(fs.has(1) && fs.size === 1 && fs instanceof Set).toBe(true);
    expect([...fs]).toEqual([1]);
  });

  it('typed arrays, Buffer and DataView cannot be mutated through any route', () => {
    const src = new Uint8Array([1, 2, 3]);
    const f = deepFreeze(src);
    expect(f.valueOf()).toBe(f);
    new Uint8Array(f.buffer)[0] = 88;
    expect(f[0]).toBe(1);
    expect(() => { f[0] = 9; }).toThrow(TypeError);
    expect(() => Object.setPrototypeOf(f, null)).toThrow(TypeError);
    const sub = f.subarray(0, 2);
    expect(() => { sub[0] = 7; }).toThrow(TypeError);
    expect(() => { f.slice()[0] = 7; }).toThrow(TypeError);
    expect(src[0]).toBe(1);

    const b = deepFreeze(Buffer.from([1, 2, 3, 4]));
    for (const name of ['writeUInt8', 'fill', 'swap16', 'reverse', 'sort', 'set', 'write']) {
      expect(() => (b as unknown as Record<string, (...a: unknown[]) => unknown>)[name]!(1, 0)).toThrow(TypeError);
    }
    expect(() => b.copy(Buffer.alloc(4))).toThrow(TypeError);
    expect(b.readUInt8(0)).toBe(1);

    const raw = new DataView(new ArrayBuffer(4));
    const dv = deepFreeze(raw);
    expect(() => dv.setUint8(0, 5)).toThrow(TypeError);
    new Uint8Array(dv.buffer)[0] = 9;
    expect(dv.getUint8(0)).toBe(0);
    raw.setUint8(0, 7);
    expect(dv.getUint8(0)).toBe(0);
  });
});

describe('Round 6 touched-validation', () => {
  it('P1: valid partial merges are not rejected by root refinements', () => {
    const p1 = only({
      cfg: z.object({ min: z.number(), max: z.number() }).refine(r => r.min <= r.max && r.max < 1000, 'range'),
      'cfg.min': z.number(),
    });
    expect(merge(p1, { cfg: { min: 10 } })).toEqual({ cfg: { min: 10 } });
    const p2 = only({
      cfg: z.object({ enabled: z.boolean(), disabled: z.boolean() }).refine(r => r.enabled !== r.disabled, 'x'),
      'cfg.enabled': z.boolean(),
    });
    expect(merge(p2, { cfg: { enabled: true } })).toEqual({ cfg: { enabled: true } });
    const p3 = only({
      cfg: z.object({ a: z.string(), b: z.string() }).refine(r => r.a !== r.b, 'x'),
      'cfg.a': z.string(),
    });
    expect(merge(p3, { cfg: { a: 'a' } })).toEqual({ cfg: { a: 'a' } });
  });

  it('P1: conditional root refine is evaluated despite unrelated absent finite sibling', () => {
    const p = only({
      cfg: z.object({ code: z.string(), variant: z.boolean() })
        .check(ctx => {
          if (ctx.value.code === 'BAD') ctx.issues.push({ code: 'custom', message: 'bad', input: ctx.value });
        }),
      'cfg.code': z.string(),
    });
    expect(() => merge(p, { cfg: { code: 'BAD' } })).toThrow(SchemaValidationError);
    expect(merge(p, { cfg: { code: 'ok' } })).toEqual({ cfg: { code: 'ok' } });
  });

  it('P2: readPath stops at sentinels', () => {
    expect(readPath({ a: increment(5) }, ['a', 'operand'])).toEqual({ exists: false });
  });

  it('P2: Valibot non_optional is unwrapped for shapes', () => {
    const p = only({
      p: v.nonOptional(v.optional(v.object({ name: v.string(), bio: v.string() }))),
      'p.name': v.string(),
    });
    expect(merge(p, { p: { name: 'a', junk: 1 } })).toEqual({ p: { name: 'a' } });
  });
});

describe('Round 6 pipeline', () => {
  it('P2: merge set does not run write transforms on immutable / ignored fields', () => {
    const seen: string[] = [];
    const p = createConverterPipeline({
      timestamps: false,
      immutableFields: ['locked'],
      ignoreAttributesAtUpdate: ['skip'],
      transforms: {
        locked: { write: (x: unknown) => { seen.push('locked'); return x; } },
        skip: { write: (x: unknown) => { seen.push('skip'); return x; } },
        name: { write: (x: unknown) => { seen.push('name'); return x; } },
      },
    } as never);
    p.toFirestoreSet({ locked: 1, skip: 2, name: 'n' }, setContext, { merge: true });
    expect(seen).toEqual(['name']);
  });

  it('P2: future-version docs validate with current version and keep the original', () => {
    const schema = z.object({ v: z.number().max(2), name: z.string() });
    for (const onFutureVersion of ['readonly', 'passthrough']) {
      const p = createConverterPipeline({
        timestamps: false, injectId: false, schemaVersion: 2, versionField: 'v', onFutureVersion,
        schemas: { base: schema },
      } as never);
      const out = p.fromFirestoreGet({ v: 5, name: 'x' }, readContext);
      expect(out).toEqual({ v: 5, name: 'x' });
    }
  });
});

describe('Round 6 sentinels', () => {
  it('P2: nested valibot pipe length is honoured by array sentinels', () => {
    const schema = v.pipe(v.pipe(v.array(v.string()), v.minLength(5), v.maxLength(5)), v.transform(x => x));
    const p = only({ tags: schema });
    expect(() => p.toFirestoreUpdate({ tags: arrayRemove('a') } as never, { mode: 'update' })).not.toThrow();
  });

  it('P2: arrayRemove works with exact-length array schemas', () => {
    const p = only({ tags: z.array(z.string()).length(5) });
    expect(() => p.toFirestoreUpdate({ tags: arrayRemove('a', 'b', 'c', 'd', 'e', 'f') } as never, { mode: 'update' })).not.toThrow();
  });
});
