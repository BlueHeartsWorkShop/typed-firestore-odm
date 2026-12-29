import * as v from 'valibot';
import { describe, expect, it } from 'vitest';
import { z } from 'zod/v4';
import {
  arrayUnion, createConverterPipeline, deleteField, SchemaValidationError, serverTimestamp,
} from '../../src/index';
import { getSchemaObjectShape, synthesizeProbe } from '../../src/converters/sentinels';

const setContext = { mode: 'set' } as const;
const updateContext = { mode: 'update' } as const;
const only = (fieldSchemas: Record<string, unknown>) =>
  createConverterPipeline({ timestamps: false, fieldSchemas } as never);
const merge = (p: ReturnType<typeof only>, data: Record<string, unknown>) =>
  p.toFirestoreSet(data, setContext, { merge: true });

describe('Round 11 pipeline & converters regressions', () => {
  it('P1-1: update() with parent + child fieldSchemas does not double-prefix child issue paths', () => {
    const p = only({
      meta: z.object({ a: z.number(), b: z.string() }),
      'meta.a': z.number().min(10),
    });

    let caught: SchemaValidationError | undefined;
    try {
      p.toFirestoreUpdate({ meta: { a: 1, b: 'ok' } }, updateContext);
    } catch (error) {
      caught = error as SchemaValidationError;
    }

    expect(caught).toBeInstanceOf(SchemaValidationError);
    expect(caught!.issues[0]?.path).toEqual(['meta', 'a']);

    // Deeply nested parent + grandchild schemas.
    const deep = only({
      meta: z.object({ nested: z.object({ a: z.number() }) }),
      'meta.nested.a': z.number().positive(),
    });
    let deepCaught: SchemaValidationError | undefined;
    try {
      deep.toFirestoreUpdate({ meta: { nested: { a: -5 } } }, updateContext);
    } catch (error) {
      deepCaught = error as SchemaValidationError;
    }
    expect(deepCaught).toBeInstanceOf(SchemaValidationError);
    expect(deepCaught!.issues[0]?.path).toEqual(['meta', 'nested', 'a']);
  });

  it('P1-2: partial merge suppresses root and nested refinements when a nested optional sibling is absent or deleted', () => {
    // Root .refine() depending on a nested object's optional sibling.
    const rootRefineNestedOptional = only({
      doc: z.object({
        cfg: z.object({
          a: z.number(),
          b: z.number().optional(),
        }),
      }).refine(o => o.cfg.a > 0 || o.cfg.b === 1, 'bad root'),
      'doc.cfg.a': z.number(),
    });
    expect(merge(rootRefineNestedOptional, { doc: { cfg: { a: -5 } } }))
      .toEqual({ doc: { cfg: { a: -5 } } });
    // Still rejects when all nested siblings are present and refinement fails.
    expect(() => merge(rootRefineNestedOptional, { doc: { cfg: { a: -5, b: 2 } } }))
      .toThrow(SchemaValidationError);
    // Passes when all nested siblings are present and refinement succeeds.
    expect(merge(rootRefineNestedOptional, { doc: { cfg: { a: -5, b: 1 } } }))
      .toEqual({ doc: { cfg: { a: -5, b: 1 } } });

    // Nested object .refine() depending on its own optional sibling.
    const nestedRefine = only({
      doc: z.object({
        cfg: z.object({
          a: z.number(),
          b: z.string().optional(),
        }).refine(c => c.a > 0 || c.b === 'ok', 'bad nested'),
      }),
      'doc.cfg.a': z.number(),
    });
    expect(merge(nestedRefine, { doc: { cfg: { a: -5 } } }))
      .toEqual({ doc: { cfg: { a: -5 } } });
    expect(merge(nestedRefine, { doc: { cfg: { a: -5, b: deleteField() } } }))
      .toEqual({ doc: { cfg: { a: -5, b: deleteField() } } });
    expect(() => merge(nestedRefine, { doc: { cfg: { a: -5, b: 'nope' } } }))
      .toThrow(SchemaValidationError);
    expect(merge(nestedRefine, { doc: { cfg: { a: -5, b: 'ok' } } }))
      .toEqual({ doc: { cfg: { a: -5, b: 'ok' } } });

    // Deeper nested object inside a refined nested object.
    const deepNestedRefine = only({
      doc: z.object({
        cfg: z.object({
          inner: z.object({ x: z.number(), y: z.string().optional() }),
        }).refine(c => c.inner.x > 0 || c.inner.y === 'ok', 'bad deep'),
      }),
      'doc.cfg.inner.x': z.number(),
    });
    expect(merge(deepNestedRefine, { doc: { cfg: { inner: { x: -1 } } } }))
      .toEqual({ doc: { cfg: { inner: { x: -1 } } } });
    expect(() => merge(deepNestedRefine, { doc: { cfg: { inner: { x: -1, y: 'no' } } } }))
      .toThrow(SchemaValidationError);

    // Valibot v.check() on a nested object with an absent optional sibling.
    const valibotNested = only({
      doc: v.object({
        cfg: v.pipe(
          v.object({ a: v.number(), b: v.optional(v.string()) }),
          v.check(c => c.a > 0 || c.b === 'ok', 'bad valibot'),
        ),
      }),
      'doc.cfg.a': v.number(),
    });
    expect(merge(valibotNested, { doc: { cfg: { a: -5 } } }))
      .toEqual({ doc: { cfg: { a: -5 } } });
    expect(() => merge(valibotNested, { doc: { cfg: { a: -5, b: 'no' } } }))
      .toThrow(SchemaValidationError);

    // Root refinement with only a top-level finite sibling absent still fails when violated for all values.
    const finiteOnly = only({
      doc: z.object({
        cfg: z.object({ a: z.number(), b: z.number() }),
        mode: z.enum(['x', 'y']),
      }).refine(o => o.cfg.a <= o.cfg.b, 'a <= b'),
      'doc.cfg.a': z.number(),
    });
    expect(() => merge(finiteOnly, { doc: { cfg: { a: 5, b: 1 } } }))
      .toThrow(SchemaValidationError);
  });

  it('P1-3: unwrapSchema and peelOptionalWrappers unwrap Valibot non_nullable and non_nullish', () => {
    const nonNullableObj = v.nonNullable(v.nullable(v.object({ a: v.string(), b: v.number() })));
    expect(getSchemaObjectShape(nonNullableObj)).toBeDefined();
    expect(Object.keys(getSchemaObjectShape(nonNullableObj)!)).toEqual(['a', 'b']);

    const nonNullishObj = v.nonNullish(v.nullish(v.object({ x: v.boolean() })));
    expect(getSchemaObjectShape(nonNullishObj)).toBeDefined();
    expect(Object.keys(getSchemaObjectShape(nonNullishObj)!)).toEqual(['x']);

    // peelOptionalWrappers preserves Valibot pipe length checks inside nonNullable / nonNullish.
    const nonNullableArr = v.nonNullable(v.nullable(v.pipe(v.array(v.string()), v.length(5))));
    const nonNullishArr = v.nonNullish(v.nullish(v.pipe(v.array(v.string()), v.length(5))));
    const p1 = only({ tags: nonNullableArr });
    const p2 = only({ tags: nonNullishArr });
    expect(() => p1.toFirestoreUpdate({ tags: arrayUnion('a') } as never, updateContext)).not.toThrow();
    expect(() => p2.toFirestoreUpdate({ tags: arrayUnion('a') } as never, updateContext)).not.toThrow();
  });

  it('P1-4: extractNumberProbe detects Zod v4 z.int() with fractional bounds', () => {
    const p1 = synthesizeProbe(z.int().min(10.2));
    expect(p1).toBe(11);
    expect(Number.isInteger(p1)).toBe(true);
    expect(z.int().min(10.2).safeParse(p1).success).toBe(true);

    const p2 = synthesizeProbe(z.int().max(-10.2));
    expect(Number.isInteger(p2)).toBe(true);
    expect(z.int().max(-10.2).safeParse(p2).success).toBe(true);

    const p3 = synthesizeProbe(z.int().gt(10.2).lt(12.8));
    expect(p3).toBe(11);
    expect(z.int().gt(10.2).lt(12.8).safeParse(p3).success).toBe(true);

    const pipe = only({ scores: z.array(z.int().min(10.2)).min(2) });
    expect(() => pipe.toFirestoreUpdate({ scores: arrayUnion() } as never, updateContext)).not.toThrow();
  });

  it('P2-5: sampleFromRegex skips lookbehind assertions instead of treating them as named groups', () => {
    const posLookbehind = /pre_(?<=pre_)foo/;
    const posLookbehindWithAngle = /a>b(?<=a>b)foo/;
    const negLookbehind = /x(?<!bad_)bar/;
    const negLookbehindLeading = /(?<!bad_)bar/;
    const namedGroup = /^(?<tag>[a-z]+)_ok$/;

    expect(synthesizeProbe(z.string().regex(posLookbehind))).toBe('pre_foo');
    expect(synthesizeProbe(z.string().regex(posLookbehindWithAngle))).toBe('a>bfoo');
    expect(synthesizeProbe(z.string().regex(negLookbehind))).toBe('xbar');
    expect(synthesizeProbe(z.string().regex(negLookbehindLeading))).toBe('bar');
    expect(synthesizeProbe(z.string().regex(namedGroup))).toBe('a_ok');
    expect(z.string().regex(namedGroup).safeParse(synthesizeProbe(z.string().regex(namedGroup))).success).toBe(true);
  });

  it('P2-6: toFirestoreRestore with validate: true separates undeclared managed metadata for strictObject on non-future versions', () => {
    const createdAt = new Date('2025-01-01T00:00:00Z');
    const updatedAt = new Date('2025-01-02T00:00:00Z');
    const strictPipe = createConverterPipeline({
      timestamps: true,
      schemaVersion: 2,
      schemas: {
        base: z.strictObject({ name: z.string().trim() }),
      },
    });

    expect(strictPipe.toFirestoreRestore(
      {
        id: 'doc-1',
        name: '  Ada  ',
        createdAt,
        updatedAt,
        archivedAt: new Date('2025-01-03T00:00:00Z'),
        parentalId: 'parent-1',
        schemaVersion: 2,
      },
      setContext,
      { validate: true },
    )).toEqual({
      name: 'Ada',
      createdAt,
      parentalId: 'parent-1',
      schemaVersion: 2,
      updatedAt: serverTimestamp(),
    });

    // Undeclared non-metadata keys must still be rejected by strictObject.
    expect(() => strictPipe.toFirestoreRestore(
      {
        id: 'doc-1',
        name: 'Ada',
        createdAt,
        updatedAt,
        parentalId: 'parent-1',
        schemaVersion: 2,
        rogue: 'unexpected',
      },
      setContext,
      { validate: true },
    )).toThrow(SchemaValidationError);

    // Declared metadata fields must still be validated.
    const declaredMetaPipe = createConverterPipeline({
      timestamps: true,
      schemaVersion: 2,
      schemas: {
        base: z.strictObject({
          name: z.string(),
          createdAt: z.date(),
          schemaVersion: z.number(),
        }),
      },
    });
    expect(() => declaredMetaPipe.toFirestoreRestore(
      {
        name: 'Ada',
        createdAt: 'not-a-date',
        schemaVersion: 2,
      },
      setContext,
      { validate: true },
    )).toThrow(SchemaValidationError);
  });
});
