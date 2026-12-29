import { describe, expect, it } from 'vitest';
import * as v from 'valibot';
import { z as z3 } from 'zod/v3';
import { z } from 'zod/v4';
import { createConverterPipeline } from '../../src/converters/pipeline';
import { SchemaValidationError } from '../../src/schema/standard-schema';
import { serverTimestamp } from '../../src/types/firestore';

const readContext = { id: 'doc-1', path: 'items/doc-1', parentId: undefined };
const setContext = { id: 'doc-1', path: 'items/doc-1', parentId: undefined, mode: 'set' as const };

describe('r15 pipeline/converters fixes', () => {
  describe('P1-1: kindChanged suppression only applies when child schema matches failing path itself', () => {
    it('rejects primitive -> object transform whose nested element violates parent schema (Zod v4)', () => {
      const p = createConverterPipeline({
        timestamps: false,
        fieldSchemas: {
          profile: z.object({ a: z.object({ x: z.number() }) }),
          'profile.a': z.string().transform(s => ({ x: s })),
        },
      });
      expect(() => p.toFirestoreSet({ profile: { a: 'bad' } }, setContext, { merge: true }))
        .toThrow(SchemaValidationError);

      // Valid nested output still passes.
      const pValid = createConverterPipeline({
        timestamps: false,
        fieldSchemas: {
          profile: z.object({ a: z.object({ x: z.number() }) }),
          'profile.a': z.string().transform(s => ({ x: Number(s) })),
        },
      });
      expect(pValid.toFirestoreSet({ profile: { a: '42' } }, setContext, { merge: true }))
        .toEqual({ profile: { a: { x: 42 } } });
    });

    it('rejects primitive -> array transform whose nested element violates parent schema (Zod v4)', () => {
      const p = createConverterPipeline({
        timestamps: false,
        fieldSchemas: {
          profile: z.object({ a: z.array(z.number()) }),
          'profile.a': z.string().transform(s => [s]),
        },
      });
      expect(() => p.toFirestoreSet({ profile: { a: 'bad' } }, setContext, { merge: true }))
        .toThrow(SchemaValidationError);
    });

    it('rejects primitive -> container transforms whose nested elements violate parent schema (Valibot)', () => {
      const pObj = createConverterPipeline({
        timestamps: false,
        fieldSchemas: {
          profile: v.object({ a: v.object({ x: v.number() }) }),
          'profile.a': v.pipe(v.string(), v.transform(s => ({ x: s }))),
        },
      });
      expect(() => pObj.toFirestoreSet({ profile: { a: 'bad' } }, setContext, { merge: true }))
        .toThrow(SchemaValidationError);

      const pArr = createConverterPipeline({
        timestamps: false,
        fieldSchemas: {
          profile: v.object({ a: v.array(v.number()) }),
          'profile.a': v.pipe(v.string(), v.transform(s => [s])),
        },
      });
      expect(() => pArr.toFirestoreSet({ profile: { a: 'bad' } }, setContext, { merge: true }))
        .toThrow(SchemaValidationError);
    });

    it('rejects ancestor child schema mutating a nested field type against parent schema', () => {
      const p = createConverterPipeline({
        timestamps: false,
        fieldSchemas: {
          profile: z.object({ a: z.object({ x: z.string() }) }),
          'profile.a': z.object({ x: z.coerce.number() }),
        },
      });
      expect(() => p.toFirestoreSet({ profile: { a: { x: '42' } } }, setContext, { merge: true }))
        .toThrow(SchemaValidationError);
    });

    it('still allows leaf coercion when child schema matches the failing path itself', () => {
      const p = createConverterPipeline({
        timestamps: false,
        fieldSchemas: {
          profile: z.object({ count: z.string().min(1) }),
          'profile.count': z.coerce.number(),
        },
      });
      expect(p.toFirestoreSet({ profile: { count: '42' } }, setContext, { merge: true }))
        .toEqual({ profile: { count: 42 } });
    });
  });

  describe('P1-2: non-merge toFirestoreSet passes stripped input to deletionStamp', () => {
    it('does not re-insert excluded deletedAt injected by hooks.beforeSet or transforms', () => {
      const injectedDate = new Date('2025-05-01T00:00:00.000Z');
      const st = serverTimestamp();

      for (const option of ['ignoreAttributesAtUpdate', 'immutableFields'] as const) {
        const pHook = createConverterPipeline({
          softDelete: true,
          timestamps: false,
          [option]: ['deletedAt'],
          hooks: {
            beforeSet: d => ({ ...d, deletedAt: injectedDate }),
          },
        });
        expect(pHook.toFirestoreSet({ title: 'hi' }, setContext)).toEqual({ title: 'hi', deletedAt: null });

        const pHookSt = createConverterPipeline({
          softDelete: true,
          timestamps: false,
          [option]: ['deletedAt'],
          hooks: {
            beforeSet: d => ({ ...d, deletedAt: st }),
          },
        });
        expect(pHookSt.toFirestoreSet({ title: 'hi' }, setContext)).toEqual({ title: 'hi', deletedAt: null });

        const pTransform = createConverterPipeline({
          softDelete: true,
          timestamps: false,
          [option]: ['deletedAt'],
          transforms: {
            deletedAt: { write: () => injectedDate },
          },
        });
        expect(pTransform.toFirestoreSet({ title: 'hi', deletedAt: null }, setContext))
          .toEqual({ title: 'hi', deletedAt: null });
      }
    });

    it('still preserves non-excluded deletedAt injected by hooks.beforeSet', () => {
      const st = serverTimestamp();
      const p = createConverterPipeline({
        softDelete: true,
        timestamps: false,
        hooks: {
          beforeSet: d => ({ ...d, deletedAt: st }),
        },
      });
      expect(p.toFirestoreSet({ title: 'hi' }, setContext)).toEqual({ title: 'hi', deletedAt: st });
    });
  });

  describe('P2: isUndefinedableSchema supports void and literal(undefined)', () => {
    it('preserves own undefined property for void and literal(undefined) siblings in probeRootIssues (Zod v4)', () => {
      const seenKeys: boolean[] = [];
      const p = createConverterPipeline({
        timestamps: false,
        fieldSchemas: {
          doc: z.object({
            flag: z.boolean(),
            v: z.void(),
            lit: z.literal(undefined),
          }).refine(d => {
            seenKeys.push(Object.hasOwn(d, 'v') && Object.hasOwn(d, 'lit'));
            return d.flag === true;
          }, { message: 'flag must be true' }),
          'doc.flag': z.boolean(),
        },
      });

      expect(() => p.toFirestoreSet({ doc: { flag: false } }, setContext, { merge: true }))
        .toThrow(SchemaValidationError);
      expect(seenKeys.length).toBeGreaterThan(0);
      expect(seenKeys.every(Boolean)).toBe(true);
    });

    it('supports Zod v4 literal union containing undefined', () => {
      const p = createConverterPipeline({
        timestamps: false,
        fieldSchemas: {
          doc: z.object({
            flag: z.boolean(),
            tag: z.literal(['a', undefined]),
          }).refine(d => Object.hasOwn(d, 'tag') && d.flag === true, { message: 'fail' }),
          'doc.flag': z.boolean(),
        },
      });
      expect(() => p.toFirestoreSet({ doc: { flag: false } }, setContext, { merge: true }))
        .toThrow(SchemaValidationError);
      expect(p.toFirestoreSet({ doc: { flag: true } }, setContext, { merge: true }))
        .toEqual({ doc: { flag: true } });
    });

    it('preserves own undefined property for Valibot void', () => {
      const seenKeys: boolean[] = [];
      const p = createConverterPipeline({
        timestamps: false,
        fieldSchemas: {
          doc: v.pipe(
            v.object({
              flag: v.boolean(),
              v: v.void(),
            }),
            v.check(d => {
              seenKeys.push(Object.hasOwn(d, 'v'));
              return d.flag === true;
            }, 'flag must be true'),
          ),
          'doc.flag': v.boolean(),
        },
      });
      expect(() => p.toFirestoreSet({ doc: { flag: false } }, setContext, { merge: true }))
        .toThrow(SchemaValidationError);
      expect(seenKeys.length).toBeGreaterThan(0);
      expect(seenKeys.every(Boolean)).toBe(true);
    });

    it('preserves own undefined property for Zod v3 void and literal(undefined)', () => {
      const seenKeys: boolean[] = [];
      const p = createConverterPipeline({
        timestamps: false,
        fieldSchemas: {
          doc: z3.object({
            flag: z3.boolean(),
            v: z3.void(),
            lit: z3.literal(undefined),
          }).refine(d => {
            seenKeys.push(Object.hasOwn(d, 'v') && Object.hasOwn(d, 'lit'));
            return d.flag === true;
          }, { message: 'flag must be true' }),
          'doc.flag': z3.boolean(),
        },
      });
      expect(() => p.toFirestoreSet({ doc: { flag: false } }, setContext, { merge: true }))
        .toThrow(SchemaValidationError);
      // Initial validateWrite sees childResult without absent keys; probeRootIssues re-adds both as own undefined.
      expect(seenKeys).toContain(true);
    });
  });

  describe('P2: issueKey includes expected/format and isTypeMismatch distinguishes format: safeint', () => {
    it('keeps Zod v4 safeint constraint violation after child coerces string to float', () => {
      const p = createConverterPipeline({
        timestamps: false,
        fieldSchemas: {
          doc: z.object({ count: z.number().int() }),
          'doc.count': z.coerce.number(),
        },
      });

      let err: unknown;
      try {
        p.toFirestoreSet({ doc: { count: '1.5' } }, setContext, { merge: true });
      } catch (e) {
        err = e;
      }
      expect(err).toBeInstanceOf(SchemaValidationError);
      expect((err as SchemaValidationError).issues.some(
        issue => (issue as { readonly format?: unknown }).format === 'safeint',
      )).toBe(true);

      // Valid integer coerced from string still passes.
      expect(p.toFirestoreSet({ doc: { count: '15' } }, setContext, { merge: true }))
        .toEqual({ doc: { count: 15 } });
    });

    it('preserves raw Zod v4 safeint issue when child coerces float to string', () => {
      const p = createConverterPipeline({
        timestamps: false,
        fieldSchemas: {
          doc: z.object({ count: z.number().int() }),
          'doc.count': z.coerce.string(),
        },
      });

      let err: unknown;
      try {
        p.toFirestoreSet({ doc: { count: 1.5 } }, setContext, { merge: true });
      } catch (e) {
        err = e;
      }
      expect(err).toBeInstanceOf(SchemaValidationError);
      expect((err as SchemaValidationError).issues.some(
        issue => (issue as { readonly format?: unknown }).format === 'safeint',
      )).toBe(true);

      // Integer passes raw safeint; only invalid_type (no format) from coercion is dropped.
      expect(p.toFirestoreSet({ doc: { count: 15 } }, setContext, { merge: true }))
        .toEqual({ doc: { count: '15' } });
    });
  });

  describe('P2: stripUnknownFutureFields supports intersection/intersect schemas', () => {
    it.each(['passthrough', 'readonly'] as const)('handles Zod v4 strict & strict intersection (%s)', mode => {
      const schema = z.intersection(
        z.strictObject({ schemaVersion: z.literal(1), a: z.string() }),
        z.strictObject({ b: z.number() }),
      );
      const p = createConverterPipeline({
        schemaVersion: 1,
        onFutureVersion: mode,
        schemas: { base: schema },
        timestamps: false,
        injectId: false,
      });

      const raw = { schemaVersion: 2, a: 'hi', b: 7, future: { nested: true } };
      const got = p.fromFirestoreGet(raw, readContext);
      expect(got).toEqual(raw);
      if (mode === 'readonly') expect(Object.isFrozen(got)).toBe(true);

      const restored = p.toFirestoreRestore(raw, setContext, { migrate: true, validate: true });
      expect(restored).toEqual(raw);
      expect(Object.isFrozen(restored)).toBe(false);

      expect(() => p.fromFirestoreGet({ schemaVersion: 2, a: 123, b: 7, future: true }, readContext))
        .toThrow(SchemaValidationError);
    });

    it('handles Zod v4 strict intersection without versionField and nested strict sub-objects', () => {
      const schemaNoVersion = z.intersection(
        z.strictObject({ a: z.string() }),
        z.strictObject({ b: z.number() }),
      );
      const pNoVersion = createConverterPipeline({
        schemaVersion: 1,
        onFutureVersion: 'passthrough',
        schemas: { base: schemaNoVersion },
        timestamps: false,
        injectId: false,
      });
      const rawNoVersion = { schemaVersion: 2, a: 'ok', b: 3, extra: 'kept' };
      expect(pNoVersion.fromFirestoreGet(rawNoVersion, readContext)).toEqual(rawNoVersion);
      expect(pNoVersion.toFirestoreRestore(rawNoVersion, setContext, { migrate: true, validate: true }))
        .toEqual(rawNoVersion);

      const schemaNested = z.intersection(
        z.object({ meta: z.strictObject({ k: z.string() }) }),
        z.object({ b: z.number() }),
      );
      const pNested = createConverterPipeline({
        schemaVersion: 1,
        onFutureVersion: 'passthrough',
        schemas: { base: schemaNested },
        timestamps: false,
        injectId: false,
      });
      const rawNested = { schemaVersion: 2, meta: { k: 'x', futureMeta: true }, b: 9, future: 'yes' };
      expect(pNested.fromFirestoreGet(rawNested, readContext)).toEqual(rawNested);
      expect(() => pNested.fromFirestoreGet(
        { schemaVersion: 2, meta: { k: 123, futureMeta: true }, b: 9 },
        readContext,
      )).toThrow(SchemaValidationError);

      const schemaDeepIntersection = z.intersection(
        z.object({
          meta: z.intersection(
            z.strictObject({ k: z.string() }),
            z.strictObject({ m: z.number() }),
          ),
        }),
        z.object({ b: z.number() }),
      );
      const pDeep = createConverterPipeline({
        schemaVersion: 1,
        onFutureVersion: 'passthrough',
        schemas: { base: schemaDeepIntersection },
        timestamps: false,
        injectId: false,
      });
      const rawDeep = { schemaVersion: 2, meta: { k: 'x', m: 1, futureMeta: true }, b: 9, future: 'yes' };
      expect(pDeep.fromFirestoreGet(rawDeep, readContext)).toEqual(rawDeep);
      expect(() => pDeep.fromFirestoreGet(
        { schemaVersion: 2, meta: { k: 123, m: 1, futureMeta: true }, b: 9 },
        readContext,
      )).toThrow(SchemaValidationError);
    });

    it('preserves extra keys for Zod v4 object & record intersection', () => {
      const schema = z.intersection(
        z.object({ a: z.string() }),
        z.record(z.string(), z.unknown()),
      );
      const p = createConverterPipeline({
        schemaVersion: 1,
        onFutureVersion: 'passthrough',
        schemas: { base: schema },
        timestamps: false,
        injectId: false,
      });
      const raw = { schemaVersion: 2, a: 'ok', dyn: { v: 1 } };
      expect(p.fromFirestoreGet(raw, readContext)).toEqual(raw);
    });

    it('handles Valibot intersect with nested strictObject', () => {
      const schema = v.intersect([
        v.object({ meta: v.strictObject({ k: v.string() }) }),
        v.object({ b: v.number() }),
      ]);
      const p = createConverterPipeline({
        schemaVersion: 1,
        onFutureVersion: 'passthrough',
        schemas: { base: schema },
        timestamps: false,
        injectId: false,
      });
      const raw = { schemaVersion: 2, meta: { k: 'x', futureMeta: 1 }, b: 5, future: 'kept' };
      expect(p.fromFirestoreGet(raw, readContext)).toEqual(raw);
      expect(p.toFirestoreRestore(raw, setContext, { migrate: true, validate: true })).toEqual(raw);
      expect(() => p.fromFirestoreGet(
        { schemaVersion: 2, meta: { k: 99, futureMeta: 1 }, b: 5 },
        readContext,
      )).toThrow(SchemaValidationError);
    });

    it('handles Zod v3 intersection with nested strict object', () => {
      const schema = z3.intersection(
        z3.object({ meta: z3.object({ k: z3.string() }).strict() }),
        z3.object({ b: z3.number() }),
      );
      const p = createConverterPipeline({
        schemaVersion: 1,
        onFutureVersion: 'passthrough',
        schemas: { base: schema },
        timestamps: false,
        injectId: false,
      });
      const raw = { schemaVersion: 2, meta: { k: 'x', futureMeta: 1 }, b: 5, future: 'kept' };
      expect(p.fromFirestoreGet(raw, readContext)).toEqual(raw);
      expect(p.toFirestoreRestore(raw, setContext, { migrate: true, validate: true })).toEqual(raw);
      expect(() => p.fromFirestoreGet(
        { schemaVersion: 2, meta: { k: 99, futureMeta: 1 }, b: 5 },
        readContext,
      )).toThrow(SchemaValidationError);
    });
  });
});
