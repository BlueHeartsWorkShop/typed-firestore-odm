import * as v from 'valibot';
import { describe, expect, it } from 'vitest';
import { z } from 'zod/v4';
import {
  arrayUnion, createConverterPipeline, deleteField, isStandardSchema, MemoryTimestamp, SchemaValidationError,
} from '../../src/index';
import { applyMigrations, compileMigrations, deepFreeze } from '../../src/converters/migrations';
import { synthesizeProbe } from '../../src/converters/sentinels';

const setContext = { mode: 'set' } as const;
const updateContext = { mode: 'update' } as const;
const only = (fieldSchemas: Record<string, unknown>) =>
  createConverterPipeline({ timestamps: false, fieldSchemas } as never);
const merge = (p: ReturnType<typeof only>, data: Record<string, unknown>) =>
  p.toFirestoreSet(data, setContext, { merge: true });

describe('Round 9 pipeline & migrations regressions', () => {
  it('P1-1: non-Uint8Array TypedArray default migrations return independent mutable clones', () => {
    const compiled = compileMigrations([
      {
        toVersion: 2,
        ops: [
          { op: 'default', field: 'i32', value: new Int32Array([1, 2, 3]) },
          { op: 'default', field: 'f64', value: new Float64Array([1.5, 2.5]) },
          { op: 'default', field: 'u8c', value: new Uint8ClampedArray([10, 20]) },
          { op: 'default', field: 'nested', value: { vec: new Int32Array([7, 8]), bytes: new Uint8Array([9]) } },
        ],
      },
    ], 2);

    const d1 = applyMigrations({}, { schemaVersion: 2 }, compiled) as {
      i32: Int32Array; f64: Float64Array; u8c: Uint8ClampedArray; nested: { vec: Int32Array; bytes: Uint8Array };
    };
    const d2 = applyMigrations({}, { schemaVersion: 2 }, compiled) as typeof d1;

    expect(ArrayBuffer.isView(d1.i32)).toBe(true);
    expect(ArrayBuffer.isView(d1.f64)).toBe(true);
    expect(ArrayBuffer.isView(d1.u8c)).toBe(true);
    expect(ArrayBuffer.isView(d1.nested.vec)).toBe(true);
    expect(ArrayBuffer.isView(d1.nested.bytes)).toBe(true);

    expect(d1.i32).not.toBe(d2.i32);
    expect(d1.f64).not.toBe(d2.f64);
    expect(d1.u8c).not.toBe(d2.u8c);
    expect(d1.nested.vec).not.toBe(d2.nested.vec);
    expect(d1.nested.bytes).not.toBe(d2.nested.bytes);

    d1.i32[0] = 99;
    d1.f64[0] = 9.5;
    d1.u8c[0] = 255;
    d1.nested.vec[0] = 42;
    d1.nested.bytes[0] = 77;

    expect(Array.from(d2.i32)).toEqual([1, 2, 3]);
    expect(Array.from(d2.f64)).toEqual([1.5, 2.5]);
    expect(Array.from(d2.u8c)).toEqual([10, 20]);
    expect(Array.from(d2.nested.vec)).toEqual([7, 8]);
    expect(Array.from(d2.nested.bytes)).toEqual([9]);
  });

  it('P1-2: root refine/check suppresses false positives when any absent sibling has an infinite domain', () => {
    const zodSecret = only({
      doc: z.object({ enabled: z.boolean(), secret: z.string() })
        .refine(o => !o.enabled || o.secret.startsWith('sk_'), 'secret required'),
      'doc.enabled': z.boolean(),
    });
    expect(merge(zodSecret, { doc: { enabled: true } })).toEqual({ doc: { enabled: true } });

    const valibotSecret = only({
      doc: v.pipe(
        v.object({ enabled: v.boolean(), secret: v.string() }),
        v.check(o => !o.enabled || o.secret.startsWith('sk_'), 'secret required'),
      ),
      'doc.enabled': v.boolean(),
    });
    expect(merge(valibotSecret, { doc: { enabled: true } })).toEqual({ doc: { enabled: true } });

    const numCode = only({
      doc: z.object({ a: z.number(), code: z.number() }).refine(o => o.a > 0 || o.code === 42, 'bad'),
      'doc.a': z.number(),
    });
    expect(merge(numCode, { doc: { a: -5 } })).toEqual({ doc: { a: -5 } });

    const strLen = only({
      doc: z.object({ a: z.string(), b: z.string() }).refine(o => o.a.length > 0 || o.b.length > 5, 'bad'),
      'doc.a': z.string(),
    });
    expect(merge(strLen, { doc: { a: '' } })).toEqual({ doc: { a: '' } });

    const range = only({
      doc: z.object({ start: z.number(), end: z.number() }).refine(o => o.end - o.start >= 10, 'range'),
      'doc.start': z.number(),
    });
    expect(merge(range, { doc: { start: 1e9 } })).toEqual({ doc: { start: 1e9 } });

    const mixedUnion = only({
      doc: z.object({ a: z.number(), tag: z.union([z.literal('x'), z.string()]) })
        .refine(o => o.a > 0 || o.tag === 'special', 'bad'),
      'doc.a': z.number(),
    });
    expect(merge(mixedUnion, { doc: { a: -5 } })).toEqual({ doc: { a: -5 } });
  });

  it('P1-2 & P1-3(b): finite literal union (including nested) is exhaustively enumerated', () => {
    const unionRefine = only({
      doc: z.object({
        a: z.number(),
        kind: z.union([z.literal('x'), z.union([z.literal('y'), z.literal('z')])]),
      }).refine(o => o.a > 0 || o.kind === 'y', 'bad'),
      'doc.a': z.number(),
    });
    expect(merge(unionRefine, { doc: { a: -5 } })).toEqual({ doc: { a: -5 } });

    const alwaysFails = only({
      doc: z.object({
        a: z.number(),
        kind: z.union([z.literal('x'), z.literal('y')]),
      }).refine(o => o.a > 0, 'a must be positive'),
      'doc.a': z.number(),
    });
    expect(() => merge(alwaysFails, { doc: { a: -5 } })).toThrow(SchemaValidationError);

    const optEnum = only({
      doc: z.object({
        a: z.number(),
        mode: z.enum(['x', 'y']).optional(),
      }).refine(o => o.a > 0 || o.mode === undefined, 'bad'),
      'doc.a': z.number(),
    });
    expect(merge(optEnum, { doc: { a: -5 } })).toEqual({ doc: { a: -5 } });

    const nullishPicklist = only({
      doc: v.pipe(
        v.object({
          a: v.number(),
          mode: v.nullish(v.picklist(['x', 'y'])),
        }),
        v.check(o => o.a > 0 || o.mode === null, 'bad'),
      ),
      'doc.a': v.number(),
    });
    expect(merge(nullishPicklist, { doc: { a: -5 } })).toEqual({ doc: { a: -5 } });
  });

  it('P1-3(a): synthesizeProbe reads Zod v4 def.defaultValue exactly once', () => {
    const p = only({ tags: z.array(z.string().refine(s => s === 'MAGIC').default('MAGIC')).min(2) });
    expect(() => p.toFirestoreUpdate({ tags: arrayUnion() } as never, updateContext)).not.toThrow();

    let factoryCalls = 0;
    const schema = z.string().default(() => `val-${++factoryCalls}`);
    expect(synthesizeProbe(schema)).toBe('val-1');
    expect(factoryCalls).toBe(1);
  });

  it('P1-4: Zod v3 _def introspection supports stripping, shape fn, effects, default thunk, nativeEnum', () => {
    const makeZodV3Obj = () => {
      const shape = {
        a: { _def: { typeName: 'ZodString', checks: [] }, '~standard': { version: 1 as const, vendor: 'zod3', validate: (v: unknown) => ({ value: v }) } },
        b: { _def: { typeName: 'ZodString', checks: [] }, '~standard': { version: 1 as const, vendor: 'zod3', validate: (v: unknown) => ({ value: v }) } },
      };
      return {
        _def: {
          typeName: 'ZodObject',
          shape: () => shape,
          unknownKeys: 'strip',
          catchall: { _def: { typeName: 'ZodNever' } },
        },
        '~standard': {
          version: 1 as const,
          vendor: 'zod3',
          validate: (val: unknown) => {
            if (typeof val !== 'object' || val === null || !('b' in val)) {
              return { issues: [{ message: 'missing b', path: ['b'] }] };
            }
            return { value: val };
          },
        },
      };
    };

    const p = only({
      profile: { _def: { typeName: 'ZodEffects', schema: makeZodV3Obj() }, '~standard': makeZodV3Obj()['~standard'] },
      'profile.a': z.string(),
    });
    expect(merge(p, { profile: { a: 'hi', extra: 'SHOULD_BE_STRIPPED', b: deleteField() } }))
      .toEqual({ profile: { a: 'hi', b: deleteField() } });

    let thunkCalls = 0;
    const v3Default = { _def: { typeName: 'ZodDefault', defaultValue: () => `d-${++thunkCalls}`, innerType: { _def: { typeName: 'ZodString' } } } };
    expect(synthesizeProbe(v3Default)).toBe('d-1');
    expect(thunkCalls).toBe(1);

    const v3Literal = { _def: { typeName: 'ZodLiteral', value: 'ok' } };
    expect(synthesizeProbe(v3Literal)).toBe('ok');

    const v3NativeEnum = { _def: { typeName: 'ZodNativeEnum', values: { A: 'alpha', B: 'beta' } } };
    expect(synthesizeProbe(v3NativeEnum)).toBe('alpha');
  });

  it('P2-1: sampleFromRegex does not mutate lastIndex on g/y RegExp', () => {
    const reG = /^[a-z]+$/g;
    reG.lastIndex = 5;
    expect(synthesizeProbe(z.string().regex(reG))).toBe('a');
    expect(reG.lastIndex).toBe(5);

    reG.lastIndex = 0;
    expect(synthesizeProbe(z.string().regex(reG))).toBe('a');
    expect(reG.lastIndex).toBe(0);
    expect(reG.test('abc')).toBe(true);

    const reY = /^[a-z]+$/y;
    reY.lastIndex = 5;
    expect(synthesizeProbe(z.string().regex(reY))).toBe('a');
    expect(reY.lastIndex).toBe(5);

    reY.lastIndex = 0;
    expect(synthesizeProbe(z.string().regex(reY))).toBe('a');
    expect(reY.lastIndex).toBe(0);
    expect(reY.test('abc')).toBe(true);
  });

  it('P2-2: formatValue formats NaN, Infinity, and -Infinity accurately in migration errors', () => {
    for (const bad of [NaN, Infinity, -Infinity]) {
      expect(() => applyMigrations({ schemaVersion: bad }, { schemaVersion: 2 }))
        .toThrow(new RegExp(`got ${String(bad).replace('-', '\\-')}`));
    }
  });

  it('P2-3(a): deepFreeze freezes plain-object TimestampLike mocks while keeping class instances working', () => {
    const plainTs = {
      seconds: 100,
      nanoseconds: 500,
      toDate() { return new Date(this.seconds * 1000); },
      toMillis() { return this.seconds * 1000; },
    };
    const frozenPlain = deepFreeze(plainTs);
    expect(Object.isFrozen(frozenPlain)).toBe(true);
    expect(frozenPlain.toMillis()).toBe(100_000);
    expect(frozenPlain.toDate().getTime()).toBe(100_000);
    plainTs.seconds = 999;
    expect(frozenPlain.seconds).toBe(100);
    expect(() => { (frozenPlain as { seconds: number }).seconds = 1; }).toThrow(TypeError);

    const memTs = new MemoryTimestamp(42, 0);
    const frozenMem = deepFreeze(memTs);
    expect(frozenMem).toBe(memTs);
    expect(frozenMem.toMillis()).toBe(42_000);
  });

  it('P2-3(b): isStandardSchema requires ~standard.version === 1', () => {
    expect(isStandardSchema(z.string())).toBe(true);
    expect(isStandardSchema({ '~standard': { version: 1, vendor: 't', validate: (x: unknown) => ({ value: x }) } })).toBe(true);
    expect(isStandardSchema({ '~standard': { version: 2, vendor: 't', validate: (x: unknown) => ({ value: x }) } })).toBe(false);
    expect(isStandardSchema({ '~standard': { vendor: 't', validate: (x: unknown) => ({ value: x }) } })).toBe(false);
  });
});
