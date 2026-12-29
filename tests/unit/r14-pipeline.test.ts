import { describe, expect, it } from 'vitest';
import * as v from 'valibot';
import { z } from 'zod/v4';
import { createMemoryAdapter } from '../../src/adapters/memory';
import { createConverterPipeline } from '../../src/converters/pipeline';
import { defineModel } from '../../src/core/model';
import { SchemaValidationError } from '../../src/schema/standard-schema';
import {
  arrayRemove,
  arrayUnion,
  deleteField,
  increment,
  serverTimestamp,
} from '../../src/types/firestore';

const readContext = { id: 'doc-1', path: 'items/doc-1', parentId: undefined };
const createContext = { id: 'doc-1', path: 'items/doc-1', parentId: undefined, mode: 'create' as const };
const setContext = { id: 'doc-1', path: 'items/doc-1', parentId: undefined, mode: 'set' as const };

describe('r14 pipeline/converters fixes', () => {
  describe('P1-1: isExcludedAncestorPath blocks non-plain-map overwrites in merge set', () => {
    it('strips all non-plain-map replacements on ignoreAttributesAtUpdate ancestors in set({ merge: true })', () => {
      const pipeline = createConverterPipeline({
        ignoreAttributesAtUpdate: ['meta.secret'],
        timestamps: false,
      });

      const nonPlainValues: unknown[] = [
        null,
        deleteField(),
        'boom',
        42,
        true,
        [],
        ['x'],
        serverTimestamp(),
        increment(1),
        arrayUnion('a'),
        arrayRemove('a'),
        new Date(0),
        new Uint8Array([1, 2]),
        { seconds: 1, nanoseconds: 0, toDate: () => new Date(1000), toMillis: () => 1000 },
      ];

      for (const value of nonPlainValues) {
        const output = pipeline.toFirestoreSet({ meta: value, title: 'ok' }, setContext, { merge: true });
        expect(output).toEqual({ title: 'ok' });
        expect(output).not.toHaveProperty('meta');
      }

      // Plain map with sibling fields is still allowed (only meta.secret is stripped).
      expect(
        pipeline.toFirestoreSet({ meta: { a: 2, secret: 'OVERWRITE' }, title: 'ok' }, setContext, { merge: true }),
      ).toEqual({ meta: { a: 2 }, title: 'ok' });

      // Deeply nested excluded ancestor is also protected.
      const deepPipeline = createConverterPipeline({
        ignoreAttributesAtUpdate: ['a.b.c'],
        timestamps: false,
      });
      expect(deepPipeline.toFirestoreSet({ a: { b: null } }, setContext, { merge: true })).toStrictEqual({});
      expect(deepPipeline.toFirestoreSet({ a: { b: increment(1) } }, setContext, { merge: true })).toStrictEqual({});
      expect(deepPipeline.toFirestoreSet({ a: { b: 'boom', keep: 1 } }, setContext, { merge: true }))
        .toStrictEqual({ a: { keep: 1 } });
    });

    it('preserves stored ignored nested fields through MemoryAdapter set({ merge: true })', async () => {
      const adapter = createMemoryAdapter();
      const model = defineModel({
        name: 'r14_secrets',
        schema: z.object({
          title: z.string().optional(),
          meta: z.object({ a: z.number(), secret: z.string().optional() }),
        }),
        ignoreAttributesAtUpdate: ['meta.secret'],
        timestamps: false,
        validateOnWrite: false,
      });
      const doc = model.collection(adapter).doc('d1');
      await doc.create({ title: 'init', meta: { a: 1, secret: 'TOP_SECRET' } });

      for (const bad of [null, deleteField(), 'boom', [], serverTimestamp(), increment(1)]) {
        await doc.set({ title: 'updated', meta: bad as never }, { merge: true });
        expect(await doc.get()).toEqual({ id: 'd1', title: 'updated', meta: { a: 1, secret: 'TOP_SECRET' } });
      }
    });
  });

  describe('P1-2: stripUnknownFutureFields handles versionField inside non-discriminated unions', () => {
    it.each(['passthrough', 'readonly'] as const)('Zod v4 root union with literal/max versionField (%s)', mode => {
      const branchA = z.strictObject({ schemaVersion: z.literal(1), kind: z.literal('a'), x: z.number() });
      const branchB = z.strictObject({ schemaVersion: z.number().max(1), kind: z.literal('b'), y: z.string() });
      const pipeline = createConverterPipeline({
        schemaVersion: 1,
        onFutureVersion: mode,
        schemas: { base: z.union([branchA, branchB]) },
        timestamps: false,
        injectId: false,
      });

      const rawA = { schemaVersion: 2, kind: 'a', x: 7, futureA: 'kept' };
      const gotA = pipeline.fromFirestoreGet(rawA, readContext);
      expect(gotA).toEqual(rawA);
      if (mode === 'readonly') expect(Object.isFrozen(gotA)).toBe(true);

      const rawB = { schemaVersion: 3, kind: 'b', y: 'hello', futureB: { nested: true } };
      const gotB = pipeline.fromFirestoreGet(rawB, readContext);
      expect(gotB).toEqual(rawB);
      if (mode === 'readonly') expect(Object.isFrozen(gotB)).toBe(true);

      const restoredA = pipeline.toFirestoreRestore(rawA, setContext, { migrate: true, validate: true });
      expect(restoredA).toEqual(rawA);
      expect(Object.isFrozen(restoredA)).toBe(false);

      const restoredB = pipeline.toFirestoreRestore(rawB, setContext, { migrate: true, validate: true });
      expect(restoredB).toEqual(rawB);
      expect(Object.isFrozen(restoredB)).toBe(false);

      // Genuinely invalid known field inside future union still throws.
      expect(() => pipeline.fromFirestoreGet({ schemaVersion: 2, kind: 'a', x: 'BAD', futureA: true }, readContext))
        .toThrow(SchemaValidationError);
    });

    it.each(['passthrough', 'readonly'] as const)('Valibot root union with v.literal versionField (%s)', mode => {
      const branchA = v.strictObject({ version: v.literal(1), kind: v.literal('a'), x: v.number() });
      const branchB = v.strictObject({ version: v.literal(1), kind: v.literal('b'), y: v.string() });
      const pipeline = createConverterPipeline({
        schemaVersion: 1,
        versionField: 'version',
        onFutureVersion: mode,
        schemas: { base: v.union([branchA, branchB]) },
        timestamps: false,
        injectId: false,
      });

      const raw = { version: 2, kind: 'b', y: 'hi', futureField: 99 };
      const got = pipeline.fromFirestoreGet(raw, readContext);
      expect(got).toEqual(raw);
      if (mode === 'readonly') expect(Object.isFrozen(got)).toBe(true);

      const restored = pipeline.toFirestoreRestore(raw, setContext, { migrate: true, validate: true });
      expect(restored).toEqual(raw);
      expect(Object.isFrozen(restored)).toBe(false);

      expect(() => pipeline.fromFirestoreGet({ version: 2, kind: 'b', y: 123, futureField: 99 }, readContext))
        .toThrow(SchemaValidationError);
    });
  });

  describe('P1-3: stripUnknownFutureFields strips rest elements in tuple/tupleWithRest', () => {
    it.each(['passthrough', 'readonly'] as const)('Zod v4 z.tuple(...).rest(...) (%s)', mode => {
      const pipeline = createConverterPipeline({
        schemaVersion: 1,
        onFutureVersion: mode,
        schemas: {
          base: z.strictObject({
            coords: z.tuple([z.strictObject({ head: z.string() })]).rest(z.strictObject({ n: z.number() })),
          }),
        },
        timestamps: false,
        injectId: false,
      });

      const raw = {
        schemaVersion: 2,
        topFuture: true,
        coords: [
          { head: 'origin', futureHead: 'kept' },
          { n: 1, futureRest1: 'kept1' },
          { n: 2, futureRest2: 'kept2' },
        ],
      };

      const got = pipeline.fromFirestoreGet(raw, readContext);
      expect(got).toEqual(raw);
      if (mode === 'readonly') {
        expect(Object.isFrozen(got)).toBe(true);
        expect(Object.isFrozen((got.coords as unknown[])[1])).toBe(true);
      }

      const restored = pipeline.toFirestoreRestore(raw, setContext, { migrate: true, validate: true });
      expect(restored).toEqual(raw);

      // Invalid rest item still throws.
      expect(() => pipeline.fromFirestoreGet({
        schemaVersion: 2,
        coords: [{ head: 'origin' }, { n: 'BAD', futureRest: true }],
      }, readContext)).toThrow(SchemaValidationError);
    });

    it.each(['passthrough', 'readonly'] as const)('Valibot v.tupleWithRest(...) (%s)', mode => {
      const pipeline = createConverterPipeline({
        schemaVersion: 1,
        onFutureVersion: mode,
        schemas: {
          base: v.strictObject({
            coords: v.tupleWithRest(
              [v.strictObject({ head: v.string() })],
              v.strictObject({ n: v.number() }),
            ),
          }),
        },
        timestamps: false,
        injectId: false,
      });

      const raw = {
        schemaVersion: 2,
        coords: [
          { head: 'origin', futureHead: 'kept' },
          { n: 10, futureRest1: true },
          { n: 20, futureRest2: false },
        ],
      };

      const got = pipeline.fromFirestoreGet(raw, readContext);
      expect(got).toEqual(raw);
      if (mode === 'readonly') {
        expect(Object.isFrozen(got)).toBe(true);
        expect(Object.isFrozen((got.coords as unknown[])[2])).toBe(true);
      }

      const restored = pipeline.toFirestoreRestore(raw, setContext, { migrate: true, validate: true });
      expect(restored).toEqual(raw);

      expect(() => pipeline.fromFirestoreGet({
        schemaVersion: 2,
        coords: [{ head: 'origin' }, { n: 'BAD', futureRest: true }],
      }, readContext)).toThrow(SchemaValidationError);
    });
  });

  describe('P2 fixes', () => {
    it('isUndefinedableSchema handles v.undefined() and non-optional unions containing undefined', () => {
      // Root check passes when a is undefined (valid because a is v.undefined()).
      const undefAllowed = createConverterPipeline({
        timestamps: false,
        fieldSchemas: {
          doc: v.pipe(
            v.object({
              a: v.undefined(),
              b: v.boolean(),
            }),
            v.check(d => !d.b || d.a === undefined, 'a must be undefined when b'),
          ),
          'doc.b': v.boolean(),
        },
      });
      expect(undefAllowed.toFirestoreSet({ doc: { b: true } }, setContext, { merge: true }))
        .toEqual({ doc: { b: true } });

      // Root check always fails when b=true even with a: undefined -> must report failure (not suppress).
      const undefAlwaysFail = createConverterPipeline({
        timestamps: false,
        fieldSchemas: {
          doc: v.pipe(
            v.object({
              a: v.undefined(),
              b: v.boolean(),
            }),
            v.check(d => !d.b, 'b must be false'),
          ),
          'doc.b': v.boolean(),
        },
      });
      expect(() => undefAlwaysFail.toFirestoreSet({ doc: { b: true } }, setContext, { merge: true }))
        .toThrow(SchemaValidationError);

      // Non-optional v.union([v.undefined(), v.boolean()]) requires the key to be present with undefined.
      const unionAlwaysFail = createConverterPipeline({
        timestamps: false,
        fieldSchemas: {
          doc: v.pipe(
            v.object({
              a: v.union([v.undefined(), v.boolean()]),
              b: v.boolean(),
            }),
            v.check(d => !d.b, 'b must be false'),
          ),
          'doc.b': v.boolean(),
        },
      });
      expect(() => unionAlwaysFail.toFirestoreSet({ doc: { b: true } }, setContext, { merge: true }))
        .toThrow(SchemaValidationError);

      // Non-optional z.union([z.undefined(), z.boolean()]) also requires the key to be present.
      const zodUnionAlwaysFail = createConverterPipeline({
        timestamps: false,
        fieldSchemas: {
          doc: z.object({
            a: z.union([z.undefined(), z.boolean()]),
            b: z.boolean(),
          }).refine(d => !d.b, 'b must be false'),
          'doc.b': z.boolean(),
        },
      });
      expect(() => zodUnionAlwaysFail.toFirestoreSet({ doc: { b: true } }, setContext, { merge: true }))
        .toThrow(SchemaValidationError);
    });

    it('validateTouched merge preserves raw non-type issues on the same path when child coercion changes value kind', () => {
      // Zod v4: raw '12' violates parent z.string().min(5) (too_small); child coerces '12' -> 12 (invalid_type).
      const pZod = createConverterPipeline({
        timestamps: false,
        fieldSchemas: {
          doc: z.object({ count: z.string().min(5) }),
          'doc.count': z.coerce.number(),
        },
      });
      let zodError: unknown;
      try {
        pZod.toFirestoreSet({ doc: { count: '12' } }, setContext, { merge: true });
      } catch (err) {
        zodError = err;
      }
      expect(zodError).toBeInstanceOf(SchemaValidationError);
      expect((zodError as SchemaValidationError).issues.some(
        issue => (issue as { readonly code?: unknown }).code === 'too_small',
      )).toBe(true);

      // Raw '12345' satisfies parent z.string().min(5); only invalid_type from coercion exists -> still passes.
      expect(pZod.toFirestoreSet({ doc: { count: '12345' } }, setContext, { merge: true }))
        .toEqual({ doc: { count: 12345 } });

      // Valibot equivalent: raw '12' violates minLength(5); child transforms '12' -> 12 (kind: 'schema').
      const pValibot = createConverterPipeline({
        timestamps: false,
        fieldSchemas: {
          doc: v.object({ count: v.pipe(v.string(), v.minLength(5)) }),
          'doc.count': v.pipe(v.string(), v.transform(Number)),
        },
      });
      let valibotError: unknown;
      try {
        pValibot.toFirestoreSet({ doc: { count: '12' } }, setContext, { merge: true });
      } catch (err) {
        valibotError = err;
      }
      expect(valibotError).toBeInstanceOf(SchemaValidationError);
      expect((valibotError as SchemaValidationError).issues.some(
        issue => (issue as { readonly type?: unknown }).type === 'min_length',
      )).toBe(true);

      expect(pValibot.toFirestoreSet({ doc: { count: '12345' } }, setContext, { merge: true }))
        .toEqual({ doc: { count: 12345 } });
    });

    it('deletionStamp normalizes non-serverTimestamp FieldValue sentinels to null when validateOnWrite is false', () => {
      const p = createConverterPipeline({
        softDelete: true,
        validateOnWrite: false,
        timestamps: false,
      });

      expect(p.toFirestoreCreate({ name: 'a', deletedAt: deleteField() }, createContext).deletedAt).toBeNull();
      expect(p.toFirestoreCreate({ name: 'a', deletedAt: increment(1) }, createContext).deletedAt).toBeNull();
      expect(p.toFirestoreCreate({ name: 'a', deletedAt: arrayUnion('x') }, createContext).deletedAt).toBeNull();
      expect(p.toFirestoreCreate({ name: 'a', deletedAt: arrayRemove('x') }, createContext).deletedAt).toBeNull();
      expect(p.toFirestoreSet({ name: 'a', deletedAt: deleteField() }, setContext).deletedAt).toBeNull();
      expect(p.toFirestoreSet({ name: 'a', deletedAt: increment(1) }, setContext).deletedAt).toBeNull();

      // serverTimestamp() is preserved.
      const st = serverTimestamp();
      expect(p.toFirestoreCreate({ name: 'a', deletedAt: st }, createContext).deletedAt).toBe(st);
      expect(p.toFirestoreSet({ name: 'a', deletedAt: st }, setContext).deletedAt).toBe(st);
    });
  });
});
