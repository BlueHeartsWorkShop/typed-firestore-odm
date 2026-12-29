import * as v from 'valibot';
import { describe, expect, it } from 'vitest';
import { z } from 'zod/v4';
import {
  arrayUnion, createConverterPipeline, deleteField, SchemaValidationError,
} from '../../src/index';
import { deepFreeze } from '../../src/converters/migrations';
import { copyForValidation, synthesizeProbe } from '../../src/converters/sentinels';

const setContext = { mode: 'set' } as const;
const updateContext = { mode: 'update' } as const;
const getContext = { id: 'doc-1', path: 'items/doc-1' } as const;
const only = (fieldSchemas: Record<string, unknown>) =>
  createConverterPipeline({ timestamps: false, fieldSchemas } as never);
const merge = (p: ReturnType<typeof only>, data: Record<string, unknown>) =>
  p.toFirestoreSet(data, setContext, { merge: true });

describe('Round 10 pipeline & converters regressions', () => {
  it('P1-1: probeRootIssues treats explicit deleteField() as guaranteed absent rather than enumerating candidates', () => {
    // Infinite domain field deleted explicitly must still trigger root refinement failure.
    const infiniteSibling = only({
      doc: z.object({ active: z.boolean(), note: z.string().optional() })
        .refine(o => !o.active || o.note !== undefined, 'note required when active'),
      'doc.active': z.boolean(),
    });
    expect(() => merge(infiniteSibling, { doc: { active: true, note: deleteField() } }))
      .toThrow(SchemaValidationError);

    // Finite domain field deleted explicitly must NOT try non-undefined candidates.
    const finiteSibling = only({
      doc: z.object({ active: z.boolean(), mode: z.enum(['a', 'b']).optional() })
        .refine(o => !o.active || o.mode === 'a', 'mode must be a when active'),
      'doc.active': z.boolean(),
    });
    expect(() => merge(finiteSibling, { doc: { active: true, mode: deleteField() } }))
      .toThrow(SchemaValidationError);

    // Deleting the field when the refinement still passes with undefined succeeds.
    const allowedDelete = only({
      doc: z.object({ active: z.boolean(), note: z.string().optional() })
        .refine(o => !o.active || o.note !== undefined, 'note required when active'),
      'doc.active': z.boolean(),
      'doc.note': z.string().optional(),
    });
    expect(merge(allowedDelete, { doc: { active: false, note: deleteField() } }))
      .toEqual({ doc: { active: false, note: deleteField() } });

    // Mixed: one deleted field (guaranteed absent) + one absent finite sibling.
    const mixed = only({
      doc: z.object({
        active: z.boolean(),
        mode: z.enum(['a', 'b']).optional(),
        kind: z.enum(['x', 'y']),
      }).refine(o => !o.active || o.mode === 'a' || o.kind === 'z' as never, 'bad'),
      'doc.active': z.boolean(),
    });
    expect(() => merge(mixed, { doc: { active: true, mode: deleteField() } }))
      .toThrow(SchemaValidationError);
  });

  it('P1-2: synthesizeArrayCandidates recognizes Zod v3 ZodArray and ZodTuple', () => {
    const v3String = {
      _def: { typeName: 'ZodString', checks: [] },
      '~standard': {
        version: 1 as const,
        vendor: 'zod3',
        validate: (val: unknown) => typeof val === 'string' ? { value: val } : { issues: [{ message: 'expected string' }] },
      },
    };
    const v3Array = {
      _def: { typeName: 'ZodArray', type: v3String, minLength: { value: 2 }, maxLength: null, exactLength: null },
      '~standard': {
        version: 1 as const,
        vendor: 'zod3',
        validate: (val: unknown) => {
          if (!Array.isArray(val)) return { issues: [{ message: 'expected array' }] };
          if (val.length < 2) return { issues: [{ message: 'min 2' }] };
          if (!val.every(item => typeof item === 'string')) return { issues: [{ message: 'bad item' }] };
          return { value: val };
        },
      },
    };
    const pArr = only({ tags: v3Array });
    expect(() => pArr.toFirestoreUpdate({ tags: arrayUnion() } as never, updateContext)).not.toThrow();

    const v3Number = {
      _def: { typeName: 'ZodNumber', checks: [] },
      '~standard': {
        version: 1 as const,
        vendor: 'zod3',
        validate: (val: unknown) => typeof val === 'number' ? { value: val } : { issues: [{ message: 'expected number' }] },
      },
    };
    const v3Tuple = {
      _def: { typeName: 'ZodTuple', items: [v3String, v3Number] },
      '~standard': {
        version: 1 as const,
        vendor: 'zod3',
        validate: (val: unknown) => {
          if (!Array.isArray(val) || val.length !== 2 || typeof val[0] !== 'string' || typeof val[1] !== 'number') {
            return { issues: [{ message: 'expected tuple' }] };
          }
          return { value: val };
        },
      },
    };
    const pTuple = only({ pair: v3Tuple });
    expect(() => pTuple.toFirestoreUpdate({ pair: arrayUnion() } as never, updateContext)).not.toThrow();
  });

  it('P1-3: extractNumberProbe produces integer probes for integer schemas with fractional bounds', () => {
    const p1 = synthesizeProbe(z.number().int().min(10.2));
    expect(p1).toBe(11);
    expect(Number.isInteger(p1)).toBe(true);

    const p2 = synthesizeProbe(z.number().int().max(-10.2));
    expect(Number.isInteger(p2)).toBe(true);
    expect(z.number().int().max(-10.2).safeParse(p2).success).toBe(true);

    const p3 = synthesizeProbe(z.number().int().gt(10.2));
    expect(p3).toBe(11);

    const p4 = synthesizeProbe(z.number().int().lt(-10.2));
    expect(Number.isInteger(p4)).toBe(true);
    expect(z.number().int().lt(-10.2).safeParse(p4).success).toBe(true);

    const p5 = synthesizeProbe(z.number().int().min(10.2).max(11.8));
    expect(p5).toBe(11);

    const p6 = synthesizeProbe(z.number().int().min(-0.5));
    expect(Object.is(p6, 0)).toBe(true);

    const pv1 = synthesizeProbe(v.pipe(v.number(), v.integer(), v.minValue(5.3)));
    expect(pv1).toBe(6);

    const pv2 = synthesizeProbe(v.pipe(v.number(), v.integer(), v.maxValue(-10.2)));
    expect(pv2).toBe(-11);

    // End-to-end with arrayUnion on a constrained integer element array.
    const pipe = only({ scores: z.array(z.number().int().min(10.2)).min(2) });
    expect(() => pipe.toFirestoreUpdate({ scores: arrayUnion() } as never, updateContext)).not.toThrow();
  });

  it('P1-4: extractStringProbe respects minLength (and maxLength) for email, url, uuid, and regex', () => {
    const email20 = synthesizeProbe(z.string().email().min(20)) as string;
    expect(email20.length).toBe(20);
    expect(z.string().email().min(20).safeParse(email20).success).toBe(true);

    const email80 = synthesizeProbe(z.string().email().min(80)) as string;
    expect(email80.length).toBe(80);
    expect(z.string().email().min(80).safeParse(email80).success).toBe(true);

    const emailMinFirst = synthesizeProbe(z.string().min(25).email()) as string;
    expect(emailMinFirst.length).toBe(25);
    expect(z.string().min(25).email().safeParse(emailMinFirst).success).toBe(true);

    const emailStandalone = synthesizeProbe(z.email().min(20)) as string;
    expect(emailStandalone.length).toBe(20);
    expect(z.email().min(20).safeParse(emailStandalone).success).toBe(true);

    const emailValibot = synthesizeProbe(v.pipe(v.string(), v.email(), v.minLength(20))) as string;
    expect(emailValibot.length).toBe(20);
    expect(v.safeParse(v.pipe(v.string(), v.email(), v.minLength(20)), emailValibot).success).toBe(true);

    const url24 = synthesizeProbe(z.string().url().min(24)) as string;
    expect(url24.length).toBe(24);
    expect(z.string().url().min(24).safeParse(url24).success).toBe(true);

    const url13 = synthesizeProbe(z.string().url().min(13)) as string;
    expect(url13.length).toBe(13);
    expect(z.string().url().min(13).safeParse(url13).success).toBe(true);

    const uuidProbe = synthesizeProbe(z.string().uuid()) as string;
    expect(z.string().uuid().safeParse(uuidProbe).success).toBe(true);

    const regex10 = synthesizeProbe(z.string().regex(/^[a-z]+$/).min(10)) as string;
    expect(regex10.length).toBe(10);
    expect(z.string().regex(/^[a-z]+$/).min(10).safeParse(regex10).success).toBe(true);

    const regexBounded = synthesizeProbe(z.string().regex(/^code_[0-9]{2,8}$/).min(10).max(11)) as string;
    expect(regexBounded.length).toBeGreaterThanOrEqual(10);
    expect(regexBounded.length).toBeLessThanOrEqual(11);
    expect(z.string().regex(/^code_[0-9]{2,8}$/).min(10).max(11).safeParse(regexBounded).success).toBe(true);

    // End-to-end: arrayUnion works with z.array(z.string().email().min(20)).min(2).
    const pipe = only({ emails: z.array(z.string().email().min(20)).min(2) });
    expect(() => pipe.toFirestoreUpdate({ emails: arrayUnion() } as never, updateContext)).not.toThrow();
  });

  it('P1-5: copyForValidation rejects deleteField() nested inside objects within arrays', () => {
    expect(() => copyForValidation({ items: [{ name: deleteField() }] }, []))
      .toThrow(TypeError);
    expect(() => copyForValidation({ items: [{ nested: { deep: deleteField() } }] }, []))
      .toThrow(TypeError);
    expect(() => copyForValidation({ items: [[deleteField()]] }, []))
      .toThrow(TypeError);
    expect(() => copyForValidation({ items: [deleteField()] }, []))
      .toThrow(TypeError);

    // deleteField() outside arrays is still omitted normally.
    expect(copyForValidation({ a: 1, b: deleteField() }, [])).toEqual({ a: 1 });
  });

  it('P1-6: onFutureVersion passthrough and readonly work with strictObject schemas', () => {
    const strictSchema = z.strictObject({
      name: z.string(),
      _v: z.number(),
    });
    const strictNoVersion = z.strictObject({
      name: z.string(),
    });

    const passthroughPipe = createConverterPipeline({
      timestamps: false,
      schemaVersion: 1,
      versionField: '_v',
      onFutureVersion: 'passthrough',
      schemas: { base: strictSchema },
    });
    const doc = { name: 'Alice', _v: 2, futureField: 'v2-only' };
    expect(passthroughPipe.fromFirestoreGet(doc, getContext)).toEqual({
      id: 'doc-1',
      name: 'Alice',
      _v: 2,
      futureField: 'v2-only',
    });
    expect(passthroughPipe.toFirestoreRestore({ ...doc, id: 'doc-1' }, setContext, { migrate: true, validate: true })).toEqual({
      name: 'Alice',
      _v: 2,
      futureField: 'v2-only',
    });

    const readonlyPipe = createConverterPipeline({
      timestamps: false,
      schemaVersion: 1,
      versionField: '_v',
      onFutureVersion: 'readonly',
      schemas: { base: strictSchema },
    });
    const ro = readonlyPipe.fromFirestoreGet(doc, getContext);
    expect(ro).toEqual({
      id: 'doc-1',
      name: 'Alice',
      _v: 2,
      futureField: 'v2-only',
    });
    expect(Object.isFrozen(ro)).toBe(true);

    // Still rejects invalid known fields on future docs.
    expect(() => passthroughPipe.fromFirestoreGet({ name: 123, _v: 2, futureField: 'x' }, getContext))
      .toThrow(SchemaValidationError);

    // Works even when strictObject does not declare versionField or id.
    const noVerPipe = createConverterPipeline({
      timestamps: false,
      schemaVersion: 1,
      versionField: '_v',
      onFutureVersion: 'passthrough',
      schemas: { base: strictNoVersion },
    });
    expect(noVerPipe.fromFirestoreGet(doc, getContext)).toEqual({
      id: 'doc-1',
      name: 'Alice',
      _v: 2,
      futureField: 'v2-only',
    });
  });

  it('P1-7: validateTouched keeps parent value constraint issues after child coercion changes value kind', () => {
    const p = only({
      doc: z.object({ count: z.number().min(10) }),
      'doc.count': z.coerce.number(),
    });
    // Coerced value 5 fails parent min(10) — must throw.
    expect(() => merge(p, { doc: { count: '5' } })).toThrow(SchemaValidationError);
    // Coerced value 15 passes parent min(10).
    expect(merge(p, { doc: { count: '15' } })).toEqual({ doc: { count: 15 } });

    // Valibot equivalent.
    const pv = only({
      doc: v.object({ count: v.pipe(v.number(), v.minValue(10)) }),
      'doc.count': v.pipe(v.string(), v.transform(Number)),
    });
    expect(() => merge(pv, { doc: { count: '5' } })).toThrow(SchemaValidationError);
    expect(merge(pv, { doc: { count: '15' } })).toEqual({ doc: { count: 15 } });

    // Pure type mismatch introduced by child coercion is still dropped.
    const typeMismatch = only({
      doc: z.object({ count: z.string().min(1) }),
      'doc.count': z.coerce.number(),
    });
    expect(merge(typeMismatch, { doc: { count: '123' } })).toEqual({ doc: { count: 123 } });
  });

  it('P2-8: toFirestoreRestore validates required nullable deletedAt as null without breaking strict schemas without deletedAt', () => {
    const nullablePipe = createConverterPipeline({
      timestamps: false,
      softDelete: true,
      schemas: {
        base: z.strictObject({
          name: z.string(),
          deletedAt: z.date().nullable(),
        }),
      },
    });
    expect(nullablePipe.toFirestoreRestore({ name: 'Alice', deletedAt: new Date(1000) }, setContext, { validate: true }))
      .toEqual({ name: 'Alice', deletedAt: null });

    const noDeletedFieldPipe = createConverterPipeline({
      timestamps: false,
      softDelete: true,
      schemas: {
        base: z.strictObject({
          name: z.string(),
        }),
      },
    });
    expect(noDeletedFieldPipe.toFirestoreRestore({ name: 'Alice', deletedAt: new Date(1000) }, setContext, { validate: true }))
      .toEqual({ name: 'Alice', deletedAt: null });

    const optionalOnlyPipe = createConverterPipeline({
      timestamps: false,
      softDelete: true,
      schemas: {
        base: z.strictObject({
          name: z.string(),
          deletedAt: z.date().optional(),
        }),
      },
    });
    expect(optionalOnlyPipe.toFirestoreRestore({ name: 'Alice', deletedAt: new Date(1000) }, setContext, { validate: true }))
      .toEqual({ name: 'Alice', deletedAt: null });
  });

  it('P2-9: deepFreeze(new DataView(...)) returns undefined for .slice and .subarray', () => {
    const dv = new DataView(new ArrayBuffer(8));
    dv.setUint8(0, 42);
    const frozen = deepFreeze(dv) as DataView & { slice?: unknown; subarray?: unknown };
    expect(frozen.getUint8(0)).toBe(42);
    expect(frozen.slice).toBeUndefined();
    expect(frozen.subarray).toBeUndefined();
    expect(() => frozen.setUint8(0, 99)).toThrow(TypeError);
  });
});
