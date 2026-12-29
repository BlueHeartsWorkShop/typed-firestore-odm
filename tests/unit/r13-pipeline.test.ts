import { describe, expect, it } from 'vitest';
import * as z from 'zod';
import * as v from 'valibot';
import { createConverterPipeline } from '../../src/converters/pipeline';
import { deepFreeze } from '../../src/converters/migrations';
import { createMemoryAdapter } from '../../src/adapters/memory';
import { defineModel } from '../../src/core/model';
import { arrayRemove, arrayUnion, deleteField, increment } from '../../src/types/firestore';
import { SchemaValidationError } from '../../src/schema/standard-schema';

const readContext = { id: 'doc-1', path: 'items/doc-1', parentId: undefined };
const setContext = { id: 'doc-1', path: 'items/doc-1', parentId: undefined, mode: 'set' as const };
const updateContext = { id: 'doc-1', path: 'items/doc-1', parentId: undefined, mode: 'update' as const };

describe('r13 pipeline/converters fixes', () => {
  describe('P1-0: nested ignoreAttributesAtUpdate ancestor protection', () => {
    it('protects ignored nested fields from whole-map replacement in mergeFields and update', async () => {
      const adapter = createMemoryAdapter();
      const model = defineModel({
        name: 'secrets',
        schema: z.object({
          title: z.string().optional(),
          meta: z.object({ a: z.number(), secret: z.string().optional() }),
        }),
        ignoreAttributesAtUpdate: ['meta.secret'],
        timestamps: false,
      });
      const col = model.collection(adapter);
      const doc = col.doc('d1');
      await doc.create({ title: 'init', meta: { a: 1, secret: 'TOP_SECRET' } });

      // mergeFields on ancestor map must not overwrite meta.secret.
      await doc.set({ meta: { a: 2, secret: 'OVERWRITE' } }, { mergeFields: ['meta'] });
      expect(await doc.get()).toEqual({ id: 'd1', title: 'init', meta: { a: 1, secret: 'TOP_SECRET' } });

      // update with whole-map replacement must not overwrite meta.secret.
      await doc.update({ meta: { a: 2, secret: 'OVERWRITE' } });
      expect(await doc.get()).toEqual({ id: 'd1', title: 'init', meta: { a: 1, secret: 'TOP_SECRET' } });

      // merge: true still updates siblings while preserving meta.secret.
      await doc.set({ meta: { a: 2, secret: 'OVERWRITE' } }, { merge: true });
      expect(await doc.get()).toEqual({ id: 'd1', title: 'init', meta: { a: 2, secret: 'TOP_SECRET' } });

      // mergeFields on sibling leaf updates only meta.a and preserves meta.secret.
      await doc.set({ meta: { a: 3, secret: 'OVERWRITE' } }, { mergeFields: ['meta.a'] });
      expect(await doc.get()).toEqual({ id: 'd1', title: 'init', meta: { a: 3, secret: 'TOP_SECRET' } });

      // Dot-notation update on sibling leaf updates only meta.a and preserves meta.secret.
      await doc.update({ 'meta.a': 4, 'meta.secret': 'OVERWRITE' });
      expect(await doc.get()).toEqual({ id: 'd1', title: 'init', meta: { a: 4, secret: 'TOP_SECRET' } });

      // mergeFields mixing a safe top-level field and an ignored ancestor keeps the safe field only.
      await doc.set({ title: 'changed', meta: { a: 9, secret: 'X' } }, { mergeFields: ['title', 'meta'] });
      expect(await doc.get()).toEqual({ id: 'd1', title: 'changed', meta: { a: 4, secret: 'TOP_SECRET' } });

      // mergeFields listing both ancestor and child keeps the child path only and updates meta.a safely.
      await doc.set({ meta: { a: 5, secret: 'X' } }, { mergeFields: ['meta', 'meta.a'] });
      expect(await doc.get()).toEqual({ id: 'd1', title: 'changed', meta: { a: 5, secret: 'TOP_SECRET' } });
    });

    it('keeps onImmutableUpdate error strictly for immutableFields and preserves merge: true non-map behavior', () => {
      const pIgnored = createConverterPipeline({
        ignoreAttributesAtUpdate: ['meta.secret'],
        onImmutableUpdate: 'error',
        timestamps: false,
      });
      expect(pIgnored.toFirestoreUpdate({ meta: { a: 2 } }, updateContext)).toEqual({
        });
      const inc = increment(1);
      expect(pIgnored.toFirestoreSet({ meta: { secret: inc } }, setContext, { merge: true })).toEqual({});
      expect(pIgnored.toFirestoreSet({ meta: { inner: inc } }, setContext, { merge: true })).toEqual({
        meta: { inner: inc },
      });

      const pImmutable = createConverterPipeline({
        immutableFields: ['meta.secret'],
        onImmutableUpdate: 'error',
        timestamps: false,
      });
      expect(() => pImmutable.toFirestoreUpdate({ meta: { a: 2 } }, updateContext)).toThrow(TypeError);
    });
  });

  describe('P1-1: paddedArray must never truncate elements', () => {
    it('rejects arrayUnion() exceeding min/max or exact length with invalid trailing elements', () => {
      const pMinMax = createConverterPipeline({
        timestamps: false,
        fieldSchemas: { tags: z.array(z.string()).min(1).max(2) },
      });
      expect(() => pMinMax.toFirestoreUpdate({ tags: arrayUnion('a', 'b', 999 as never) }, updateContext))
        .toThrow(SchemaValidationError);

      const pExact = createConverterPipeline({
        timestamps: false,
        fieldSchemas: { tags: z.array(z.string()).length(5) },
      });
      expect(() => pExact.toFirestoreUpdate({ tags: arrayUnion('a', 'b', 'c', 'd', 'e', 12345 as never) }, updateContext))
        .toThrow(SchemaValidationError);
      // Shorter valid arrays still pad up to satisfy exact length.
      expect(pExact.toFirestoreUpdate({ tags: arrayUnion('a', 'b') }, updateContext))
        .toEqual({ tags: arrayUnion('a', 'b') });

      const pSetZod = createConverterPipeline({
        timestamps: false,
        schemas: { base: z.object({ tags: z.array(z.string()).length(5) }) },
      });
      expect(() => pSetZod.toFirestoreSet({ tags: arrayUnion('a', 'b', 'c', 'd', 'e', 12345 as never) }, setContext))
        .toThrow(SchemaValidationError);
      expect(pSetZod.toFirestoreSet({ tags: arrayUnion('a', 'b') }, setContext))
        .toEqual({ tags: arrayUnion('a', 'b') });

      const pSetValibot = createConverterPipeline({
        timestamps: false,
        schemas: {
          base: v.object({
            tags: v.pipe(v.array(v.string()), v.minLength(2), v.maxLength(2)),
          }),
        },
      });
      expect(() => pSetValibot.toFirestoreSet({ tags: arrayUnion('a', 'b', 999 as never) }, setContext))
        .toThrow(SchemaValidationError);

      const pObjects = createConverterPipeline({
        timestamps: false,
        fieldSchemas: { items: z.array(z.object({ n: z.number() })).length(2) },
      });
      expect(() => pObjects.toFirestoreUpdate(
        { items: arrayUnion({ n: 1 }, { n: 2 }, { n: 'BAD' }) },
        updateContext,
      )).toThrow(SchemaValidationError);
    });

    it('rejects arrayRemove() with invalid trailing elements on exact-length schemas', () => {
      const pZod = createConverterPipeline({
        timestamps: false,
        fieldSchemas: { tags: z.array(z.string()).length(5) },
      });
      expect(() => pZod.toFirestoreUpdate({ tags: arrayRemove('a', 'b', 'c', 'd', 'e', 12345 as never) }, updateContext))
        .toThrow(SchemaValidationError);
      expect(pZod.toFirestoreUpdate({ tags: arrayRemove('a', 'b', 'c', 'd', 'e', 'f') }, updateContext))
        .toEqual({ tags: arrayRemove('a', 'b', 'c', 'd', 'e', 'f') });

      const pValibot = createConverterPipeline({
        timestamps: false,
        fieldSchemas: { tags: v.pipe(v.array(v.string()), v.length(5)) },
      });
      expect(() => pValibot.toFirestoreUpdate({ tags: arrayRemove('a', 'b', 'c', 'd', 'e', 12345 as never) }, updateContext))
        .toThrow(SchemaValidationError);
      expect(pValibot.toFirestoreUpdate({ tags: arrayRemove('a', 'b', 'c', 'd', 'e', 'f') }, updateContext))
        .toEqual({ tags: arrayRemove('a', 'b', 'c', 'd', 'e', 'f') });
    });
  });

  describe('P1-2: future-version stripUnknownFutureFields handles record/union/discriminatedUnion/variant', () => {
    it.each(['passthrough', 'readonly'] as const)('Zod v4 with onFutureVersion: %s', mode => {
      const branchA = z.strictObject({ kind: z.literal('a'), x: z.number() });
      const branchB = z.strictObject({ kind: z.literal('b'), y: z.string() });
      const schema = z.strictObject({
        u: z.union([branchA, branchB]),
        du: z.discriminatedUnion('kind', [branchA, branchB]),
        map: z.record(z.string(), z.strictObject({ x: z.number() })),
        items: z.array(z.union([branchA, branchB])),
      });
      const pipeline = createConverterPipeline({
        schemaVersion: 1,
        onFutureVersion: mode,
        schemas: { base: schema },
        timestamps: false,
        injectId: false,
      });
      const raw = {
        schemaVersion: 2,
        topFuture: true,
        u: { kind: 'a', x: 1, futureU: 'kept' },
        du: { kind: 'b', y: 'hi', futureDU: 42 },
        map: { k1: { x: 10, futureM: 'yes' } },
        items: [{ kind: 'a', x: 2, futureI: 'ok' }],
      };

      const got = pipeline.fromFirestoreGet(raw, readContext);
      expect(got).toEqual(raw);
      if (mode === 'readonly') {
        expect(Object.isFrozen(got)).toBe(true);
        expect(Object.isFrozen(got.u)).toBe(true);
        expect(Object.isFrozen((got.map as Record<string, unknown>).k1)).toBe(true);
      }

      const restored = pipeline.toFirestoreRestore(raw, setContext, { migrate: true, validate: true });
      expect(restored).toEqual(raw);
      expect(Object.isFrozen(restored)).toBe(false);
    });

    it.each(['passthrough', 'readonly'] as const)('Valibot with onFutureVersion: %s', mode => {
      const branchA = v.strictObject({ kind: v.literal('a'), x: v.number() });
      const branchB = v.strictObject({ kind: v.literal('b'), y: v.string() });
      const schema = v.strictObject({
        u: v.union([branchA, branchB]),
        va: v.variant('kind', [branchA, branchB]),
        map: v.record(v.string(), v.strictObject({ x: v.number() })),
        items: v.array(v.variant('kind', [branchA, branchB])),
      });
      const pipeline = createConverterPipeline({
        schemaVersion: 1,
        onFutureVersion: mode,
        schemas: { base: schema },
        timestamps: false,
        injectId: false,
      });
      const raw = {
        schemaVersion: 2,
        topFuture: true,
        u: { kind: 'a', x: 1, futureU: 'kept' },
        va: { kind: 'b', y: 'hi', futureVA: 42 },
        map: { k1: { x: 10, futureM: 'yes' } },
        items: [{ kind: 'a', x: 2, futureI: 'ok' }],
      };

      const got = pipeline.fromFirestoreGet(raw, readContext);
      expect(got).toEqual(raw);
      if (mode === 'readonly') {
        expect(Object.isFrozen(got)).toBe(true);
        expect(Object.isFrozen(got.va)).toBe(true);
        expect(Object.isFrozen((got.map as Record<string, unknown>).k1)).toBe(true);
      }

      const restored = pipeline.toFirestoreRestore(raw, setContext, { migrate: true, validate: true });
      expect(restored).toEqual(raw);
    });

    it('still rejects genuinely invalid known fields inside future-version union/record', () => {
      const pipeline = createConverterPipeline({
        schemaVersion: 1,
        onFutureVersion: 'passthrough',
        schemas: {
          base: z.object({
            du: z.discriminatedUnion('kind', [
              z.strictObject({ kind: z.literal('a'), x: z.number() }),
              z.strictObject({ kind: z.literal('b'), y: z.string() }),
            ]),
            map: z.record(z.string(), z.strictObject({ x: z.number() })),
          }),
        },
        timestamps: false,
      });
      expect(() => pipeline.fromFirestoreGet({
        schemaVersion: 2,
        du: { kind: 'a', x: 'NOT_A_NUMBER', future: true },
        map: {},
      }, readContext)).toThrow(SchemaValidationError);
      expect(() => pipeline.fromFirestoreGet({
        schemaVersion: 2,
        du: { kind: 'a', x: 1 },
        map: { k1: { x: 'BAD', future: true } },
      }, readContext)).toThrow(SchemaValidationError);
    });
  });

  describe('P2 fixes', () => {
    it('P2-1: nonOptional filters undefined in finiteCandidates', () => {
      const schema = v.pipe(
        v.object({
          a: v.nonOptional(v.optional(v.boolean())),
          b: v.boolean(),
        }),
        v.check(d => !d.b || (d.a as unknown) === undefined, 'a must be undefined'),
      );
      const pipeline = createConverterPipeline({
        timestamps: false,
        fieldSchemas: {
          doc: schema,
          'doc.b': v.boolean(),
        },
      });
      // Since nonOptional removes undefined from finiteCandidates, a is strictly {true, false}.
      // Both combinations fail the check when b=true, so partial merge must throw.
      expect(() => pipeline.toFirestoreSet({ doc: { b: true } }, setContext, { merge: true }))
        .toThrow(SchemaValidationError);
    });

    it('P2-2: isUndefinedableSchema unwraps non_nullable and non_nullish', () => {
      const nonNullableSchema = v.pipe(
        v.object({
          a: v.nonNullable(v.undefinedable(v.boolean())),
          b: v.boolean(),
        }),
        v.check(d => !d.b || d.a === undefined, 'must be undefined when b'),
      );
      const pipeline = createConverterPipeline({
        timestamps: false,
        fieldSchemas: {
          doc: nonNullableSchema,
          'doc.b': v.boolean(),
        },
      });
      // `{ a: undefined, b: true }` is valid because nonNullable preserves undefinedable.
      expect(pipeline.toFirestoreSet({ doc: { b: true } }, setContext, { merge: true }))
        .toEqual({ doc: { b: true } });

      // When the root check fails for every state including `a: undefined`, it must be reported
      // (without being suppressed by a missing-key error caused by omitting `a`).
      const alwaysFail = createConverterPipeline({
        timestamps: false,
        fieldSchemas: {
          doc: v.pipe(
            v.object({
              a: v.nonNullable(v.undefinedable(v.boolean())),
              b: v.boolean(),
            }),
            v.check(d => !d.b, 'b must be false'),
          ),
          'doc.b': v.boolean(),
        },
      });
      expect(() => alwaysFail.toFirestoreSet({ doc: { b: true } }, setContext, { merge: true }))
        .toThrow(SchemaValidationError);

      const nonNullishSchema = v.pipe(
        v.object({
          a: v.nonNullish(v.undefinedable(v.boolean())),
          b: v.boolean(),
        }),
        v.check(d => !d.b || d.a === undefined, 'must be undefined when b'),
      );
      const nonNullishPipeline = createConverterPipeline({
        timestamps: false,
        fieldSchemas: {
          doc: nonNullishSchema,
          'doc.b': v.boolean(),
        },
      });
      // nonNullish rejects undefined, so all remaining combinations {true, false} fail the check.
      expect(() => nonNullishPipeline.toFirestoreSet({ doc: { b: true, a: deleteField() } }, setContext, { merge: true }))
        .toThrow(SchemaValidationError);
    });

    it('P2-3: deepFreeze preserves thisArg on Map/Set/TypedArray collection callbacks', () => {
      const frozenMap = deepFreeze(new Map<string, number>([['a', 1]]));
      const thisArg = { tag: 42 };
      const mapSeen: unknown[] = [];
      frozenMap.forEach(function (this: typeof thisArg, val, key, self) {
        mapSeen.push([this.tag, val, key, self === frozenMap]);
      }, thisArg);
      expect(mapSeen).toEqual([[42, 1, 'a', true]]);

      const frozenSet = deepFreeze(new Set<number>([7]));
      const setSeen: unknown[] = [];
      frozenSet.forEach(function (this: typeof thisArg, val, _val2, self) {
        setSeen.push([this.tag, val, self === frozenSet]);
      }, thisArg);
      expect(setSeen).toEqual([[42, 7, true]]);

      const frozenBytes = deepFreeze(new Uint8Array([9]));
      const byteSeen: unknown[] = [];
      frozenBytes.forEach(function (this: typeof thisArg, val, idx, self) {
        byteSeen.push([this.tag, val, idx, self === frozenBytes]);
      }, thisArg);
      expect(byteSeen).toEqual([[42, 9, 0, true]]);
    });
  });
});
