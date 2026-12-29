import * as v from 'valibot';
import { describe, expect, it } from 'vitest';
import { z } from 'zod/v4';
import {
  applyMigrations, arrayUnion, createConverterPipeline, deleteField, increment,
  SchemaValidationError, serverTimestamp,
} from '../../src/index';
import {
  getEnumValues, getSchemaObjectShape, isStrictObjectSchema, synthesizeProbe, unwrapSchema,
} from '../../src/converters/sentinels';
import { prefixIssues } from '../../src/converters/touched-validation';

const readContext = { id: 'doc-1', path: 'docs/doc-1' } as const;
const createContext = { mode: 'create' } as const;
const setContext = { mode: 'set' } as const;
const updateContext = { mode: 'update' } as const;
const only = (fieldSchemas: Record<string, unknown>, extra?: Record<string, unknown>) =>
  createConverterPipeline({ timestamps: false, fieldSchemas, ...extra } as never);
const upd = (p: ReturnType<typeof only>, data: Record<string, unknown>) =>
  p.toFirestoreUpdate(data, updateContext);
const merge = (p: ReturnType<typeof only>, data: Record<string, unknown>) =>
  p.toFirestoreSet(data, setContext, { merge: true });

describe('Round 12 converters/pipeline/migrations regressions', () => {
  describe('P1-1: preserve deleteField() on update() / set({ merge: true }) success paths', () => {
    it('preserves optional sibling and nested deleteField() in update() and merge set()', () => {
      const p = only({
        profile: z.object({
          name: z.string().trim(),
          bio: z.string().optional(),
          meta: z.object({
            city: z.string().trim(),
            note: z.string().optional(),
          }).optional(),
        }),
      });
      const bioDel = deleteField();
      const noteDel = deleteField();

      expect(upd(p, {
        profile: { name: '  Ada  ', bio: bioDel, meta: { city: '  Seoul  ', note: noteDel } },
      })).toEqual({
        profile: { name: 'Ada', bio: bioDel, meta: { city: 'Seoul', note: noteDel } },
      });

      expect(merge(p, {
        profile: { name: '  Ada  ', bio: bioDel, meta: { city: '  Seoul  ', note: noteDel } },
      })).toEqual({
        profile: { name: 'Ada', bio: bioDel, meta: { city: 'Seoul', note: noteDel } },
      });
    });

    it('preserves optional deleteField() alongside sentinel retry and array fallback', () => {
      const p = only({
        profile: z.object({
          visits: z.number().int(),
          tags: z.array(z.string()).min(2),
          updatedAt: z.date(),
          bio: z.string().optional(),
        }),
      });
      const inc = increment(1);
      const union = arrayUnion('a');
      const ts = serverTimestamp();
      const bioDel = deleteField();

      const out = upd(p, { profile: { visits: inc, tags: union, updatedAt: ts, bio: bioDel } });
      expect(out).toEqual({ profile: { visits: inc, tags: union, updatedAt: ts, bio: bioDel } });
      expect((out.profile as Record<string, unknown>).bio).toBe(bioDel);
    });

    it('preserves optional deleteField() with parent + child fieldSchemas in both update() and merge mode', () => {
      const p = only({
        profile: z.object({
          name: z.string(),
          bio: z.string().optional(),
          meta: z.object({
            tag: z.string().trim(),
            old: z.string().optional(),
          }),
        }),
        'profile.name': z.string().trim(),
        'profile.meta.tag': z.string().trim(),
      });
      const bioDel = deleteField();
      const oldDel = deleteField();

      expect(upd(p, {
        profile: { name: '  Ada  ', bio: bioDel, meta: { tag: '  v2  ', old: oldDel } },
      })).toEqual({
        profile: { name: 'Ada', bio: bioDel, meta: { tag: 'v2', old: oldDel } },
      });

      expect(merge(p, {
        profile: { name: '  Ada  ', bio: bioDel, meta: { tag: '  v2  ', old: oldDel } },
      })).toEqual({
        profile: { name: 'Ada', bio: bioDel, meta: { tag: 'v2', old: oldDel } },
      });
    });

    it('deleteField() overrides schema default on partial writes while full create/set still omit deleteField()', () => {
      const schema = z.object({
        name: z.string(),
        bio: z.string().default('default-bio'),
      });
      const partialPipe = only({ profile: schema });
      const del = deleteField();

      expect(upd(partialPipe, { profile: { name: 'Ada', bio: del } }))
        .toEqual({ profile: { name: 'Ada', bio: del } });
      expect(merge(partialPipe, { profile: { name: 'Ada', bio: del } }))
        .toEqual({ profile: { name: 'Ada', bio: del } });

      const fullPipe = createConverterPipeline({ timestamps: false, schemas: { base: schema } });
      expect(fullPipe.toFirestoreCreate({ name: 'Ada', bio: del }, createContext))
        .toEqual({ name: 'Ada', bio: 'default-bio' });
      expect(fullPipe.toFirestoreSet({ name: 'Ada', bio: del }, setContext))
        .toEqual({ name: 'Ada', bio: 'default-bio' });
    });

    it('respects unknownUpdatePath strip in merge mode while keeping known optional deleteField()', () => {
      const p = only(
        {
          profile: z.object({ name: z.string(), bio: z.string().optional() }),
          'profile.name': z.string().trim(),
        },
        { unknownUpdatePath: 'strip' },
      );
      const del = deleteField();
      expect(merge(p, { profile: { name: '  Ada  ', bio: del, rogue: del } }))
        .toEqual({ profile: { name: 'Ada', bio: del } });
    });
  });

  describe('P1-2: exclude Zod v4 numeric TS enum reverse-mapping string keys', () => {
    enum Priority {
      Low = 0,
      High = 1,
    }
    enum Mixed {
      Zero = 0,
      Label = 'label',
    }
    enum Negative {
      Down = -1,
      Reset = -2,
    }

    it('filters reverse-mapping keys while keeping non-reverse numeric-keyed string enums', () => {
      expect(getEnumValues(Priority)).toEqual([0, 1]);
      expect(getEnumValues(Mixed)).toEqual([0, 'label']);
      expect(getEnumValues(Negative)).toEqual([-1, -2]);
      expect(getEnumValues({ '0': 'zero', '1': 'one' })).toEqual(['zero', 'one']);
      expect(getEnumValues({ '0': 'foo', foo: 1 })).toEqual(['foo', 1]);
    });

    it('synthesizeProbe returns valid numeric values for Zod v4 and Valibot numeric TS enums', () => {
      const zodProbe = synthesizeProbe(z.enum(Priority));
      expect(zodProbe).toBe(0);
      expect(z.enum(Priority).safeParse(zodProbe).success).toBe(true);

      const valibotProbe = synthesizeProbe(v.enum(Priority));
      expect(valibotProbe).toBe(0);
      expect(v.safeParse(v.enum(Priority), valibotProbe).success).toBe(true);

      const arrPipe = only({ priorities: z.array(z.enum(Priority)).min(2) });
      expect(() => upd(arrPipe, { priorities: arrayUnion() })).not.toThrow();
    });

    it('probeRootIssues does not treat reverse-mapped enum string keys as valid candidates', () => {
      const numericOnly = only({
        doc: z.object({
          active: z.boolean(),
          priority: z.enum(Priority),
        }).refine(o => !o.active || typeof o.priority === 'number', 'priority must be number'),
        'doc.active': z.boolean(),
      });
      expect(merge(numericOnly, { doc: { active: true } })).toEqual({ doc: { active: true } });

      const impossible = only({
        doc: z.object({
          active: z.boolean(),
          priority: z.enum(Priority),
        }).refine(o => !o.active || (o.priority as number) === 99, 'impossible'),
        'doc.active': z.boolean(),
      });
      expect(() => merge(impossible, { doc: { active: true } })).toThrow(SchemaValidationError);
    });
  });

  describe('P1-3: Valibot undefinedable / exact_optional / variant support', () => {
    it('unwraps undefinedable and exact_optional for shape, strictness, and array minLength', () => {
      const undefObj = v.undefinedable(v.object({ a: v.string(), b: v.number() }));
      expect(Object.keys(getSchemaObjectShape(undefObj)!)).toEqual(['a', 'b']);

      const exactStrict = v.exactOptional(v.strictObject({ x: v.boolean() }));
      expect(Object.keys(getSchemaObjectShape(exactStrict)!)).toEqual(['x']);
      expect(isStrictObjectSchema(exactStrict)).toBe(true);
      expect(unwrapSchema(exactStrict)).toBeDefined();

      const undefArr = v.undefinedable(v.pipe(v.array(v.string()), v.length(4)));
      const exactArr = v.exactOptional(v.pipe(v.array(v.string()), v.length(4)));
      expect(() => upd(only({ tags: undefArr }), { tags: arrayUnion('a') })).not.toThrow();
      expect(() => upd(only({ tags: exactArr }), { tags: arrayUnion('a') })).not.toThrow();
    });

    it('synthesizes valid probes for undefinedable, exact_optional, and variant', () => {
      const objSchema = v.object({
        reqOrUndef: v.undefinedable(v.string()),
        exactOpt: v.exactOptional(v.number()),
      });
      const objProbe = synthesizeProbe(objSchema);
      expect(objProbe).toEqual({ reqOrUndef: 'a' });
      expect(v.safeParse(objSchema, objProbe).success).toBe(true);

      const variantSchema = v.variant('kind', [
        v.object({ kind: v.literal('a'), n: v.number() }),
        v.object({ kind: v.literal('b'), s: v.string() }),
      ]);
      const variantProbe = synthesizeProbe(variantSchema);
      expect(variantProbe).toEqual({ kind: 'a', n: 0 });
      expect(v.safeParse(variantSchema, variantProbe).success).toBe(true);

      const variantArrPipe = only({ events: v.pipe(v.array(variantSchema), v.minLength(2)) });
      expect(() => upd(variantArrPipe, { events: arrayUnion() })).not.toThrow();
    });

    it('finiteCandidates handles undefinedable, exact_optional, and variant in probeRootIssues', () => {
      const exactOptPipe = only({
        doc: v.pipe(
          v.object({
            active: v.boolean(),
            mode: v.exactOptional(v.picklist(['x', 'y'])),
          }),
          v.check(o => !o.active || (o.mode as string) === 'z', 'bad mode'),
        ),
        'doc.active': v.boolean(),
      });
      expect(() => merge(exactOptPipe, { doc: { active: true } })).toThrow(SchemaValidationError);

      // For undefinedable, `{ active: true, flag: undefined }` is a valid document state.
      const undefAllowedPipe = only({
        doc: v.pipe(
          v.object({
            active: v.boolean(),
            flag: v.undefinedable(v.boolean()),
          }),
          v.check(o => !o.active || o.flag === undefined, 'must be undefined when active'),
        ),
        'doc.active': v.boolean(),
      });
      expect(merge(undefAllowedPipe, { doc: { active: true } })).toEqual({ doc: { active: true } });

      // Variant with finite options (Standard Schema compatible object + variant shape).
      const finiteVariant = {
        type: 'variant',
        options: [v.literal('a'), v.literal('b')],
        '~standard': {
          version: 1,
          vendor: 'valibot',
          validate: (val: unknown) =>
            val === 'a' || val === 'b' ? { value: val } : { issues: [{ message: 'invalid variant' }] },
        },
      };
      const variantDocSchema = {
        type: 'object',
        entries: {
          active: v.boolean(),
          kind: finiteVariant,
        },
        '~standard': {
          version: 1,
          vendor: 'valibot',
          validate: (val: unknown) => {
            if (typeof val !== 'object' || val === null) return { issues: [{ message: 'expected object' }] };
            const rec = val as Record<string, unknown>;
            const issues: { message: string; path?: readonly PropertyKey[] }[] = [];
            if (typeof rec.active !== 'boolean') issues.push({ message: 'active bool', path: ['active'] });
            if (rec.kind !== 'a' && rec.kind !== 'b') issues.push({ message: 'kind variant', path: ['kind'] });
            if (issues.length > 0) return { issues };
            if (rec.active === true && rec.kind !== 'c') return { issues: [{ message: 'impossible variant' }] };
            return { value: rec };
          },
        },
      };
      const variantPipe = only({
        doc: variantDocSchema as never,
        'doc.active': v.boolean(),
      });
      expect(() => merge(variantPipe, { doc: { active: true } })).toThrow(SchemaValidationError);
    });
  });

  describe('P2-1: recursive strip and restore of nested strictObject future fields', () => {
    const schema = z.strictObject({
      name: z.string().trim(),
      meta: z.strictObject({
        count: z.number(),
      }),
      items: z.array(z.strictObject({
        label: z.string(),
      })).optional(),
    });

    it('fromFirestoreGet strips and restores future fields in nested strictObjects and arrays', () => {
      const p = createConverterPipeline({
        timestamps: false,
        schemaVersion: 1,
        onFutureVersion: 'passthrough',
        schemas: { base: schema },
      });

      const doc = p.fromFirestoreGet(
        {
          schemaVersion: 3,
          name: '  Ada  ',
          futureRoot: 'keep-root',
          meta: { count: 2, futureMeta: { nested: true } },
          items: [{ label: 'one', futureItem: 42 }],
        },
        readContext,
      );

      expect(doc).toEqual({
        id: 'doc-1',
        schemaVersion: 3,
        name: 'Ada',
        futureRoot: 'keep-root',
        meta: { count: 2, futureMeta: { nested: true } },
        items: [{ label: 'one', futureItem: 42 }],
      });

      // Current version must still reject unknown nested strictObject keys.
      expect(() => p.fromFirestoreGet(
        {
          schemaVersion: 1,
          name: 'Ada',
          meta: { count: 2, illegal: true },
        },
        readContext,
      )).toThrow(SchemaValidationError);
    });

    it('fromFirestoreGet deeply freezes restored nested future fields in readonly mode', () => {
      const p = createConverterPipeline({
        timestamps: false,
        schemaVersion: 1,
        onFutureVersion: 'readonly',
        schemas: { base: schema },
      });

      const doc = p.fromFirestoreGet(
        {
          schemaVersion: 2,
          name: 'Ada',
          meta: { count: 1, extra: { flag: true } },
        },
        readContext,
      );

      expect(Object.isFrozen(doc)).toBe(true);
      expect(Object.isFrozen(doc.meta)).toBe(true);
      expect(Object.isFrozen((doc.meta as { extra: object }).extra)).toBe(true);
    });

    it('toFirestoreRestore strips and restores nested strictObject future fields', () => {
      const p = createConverterPipeline({
        timestamps: true,
        softDelete: { enabled: true },
        schemaVersion: 1,
        onFutureVersion: 'passthrough',
        schemas: { base: schema },
      });

      const restored = p.toFirestoreRestore(
        {
          id: 'doc-1',
          schemaVersion: 5,
          name: '  Ada  ',
          deletedAt: new Date('2025-01-01T00:00:00Z'),
          updatedAt: new Date('2025-01-01T00:00:00Z'),
          futureRoot: 'kept',
          meta: { count: 3, futureMeta: 'kept-nested' },
        },
        setContext,
        { validate: true },
      );

      expect(restored).toEqual({
        schemaVersion: 5,
        name: 'Ada',
        deletedAt: null,
        updatedAt: serverTimestamp(),
        futureRoot: 'kept',
        meta: { count: 3, futureMeta: 'kept-nested' },
      });
    });

    it('handles non-strict root wrapping a strict nested object', () => {
      const mixedSchema = z.object({
        meta: z.strictObject({ count: z.number() }),
      });
      const p = createConverterPipeline({
        timestamps: false,
        schemaVersion: 1,
        onFutureVersion: 'passthrough',
        schemas: { base: mixedSchema },
      });

      expect(p.fromFirestoreGet(
        {
          schemaVersion: 2,
          futureRoot: 'r',
          meta: { count: 7, futureMeta: 'm' },
        },
        readContext,
      )).toEqual({
        id: 'doc-1',
        schemaVersion: 2,
        futureRoot: 'r',
        meta: { count: 7, futureMeta: 'm' },
      });
    });
  });

  describe('P2-2: migration copy op clones source with cloneDefault', () => {
    it('does not share references between source and copied target', () => {
      const origDate = new Date('2025-06-01T00:00:00Z');
      const origBytes = new Uint8Array([1, 2, 3]);
      const input = {
        schemaVersion: 1,
        src: {
          tags: ['a', 'b'],
          nested: { count: 1 },
          at: origDate,
          bytes: origBytes,
          map: new Map([['k', { v: 1 }]]),
          set: new Set([{ id: 1 }]),
        },
      };

      const migrated = applyMigrations(input, {
        schemaVersion: 2,
        migrations: [{ toVersion: 2, ops: [{ op: 'copy', from: 'src', to: 'dst' }] }],
      });

      const src = migrated.src as typeof input.src;
      const dst = migrated.dst as typeof input.src;

      expect(dst).toEqual(src);
      expect(dst).not.toBe(src);
      expect(dst.tags).not.toBe(src.tags);
      expect(dst.nested).not.toBe(src.nested);
      expect(dst.at).not.toBe(src.at);
      expect(dst.bytes).not.toBe(src.bytes);
      expect(dst.map).not.toBe(src.map);
      expect(dst.set).not.toBe(src.set);

      dst.tags.push('c');
      dst.nested.count = 99;
      dst.at.setUTCFullYear(2030);
      dst.bytes[0] = 9;
      dst.map.get('k')!.v = 2;

      expect(src.tags).toEqual(['a', 'b']);
      expect(src.nested.count).toBe(1);
      expect(src.at.getUTCFullYear()).toBe(2025);
      expect(src.bytes[0]).toBe(1);
      expect(src.map.get('k')!.v).toBe(1);
    });
  });

  describe('P2-3: prefixIssues path handling', () => {
    it('preserves undefined path on empty prefix and prefixes relative paths accurately', () => {
      expect(prefixIssues([{ message: 'root' }], [])).toEqual([{ message: 'root' }]);
      expect(prefixIssues([{ message: 'field', path: ['a'] }], [])).toEqual([{ message: 'field', path: ['a'] }]);
      expect(prefixIssues([{ message: 'root' }], ['meta'])).toEqual([{ message: 'root', path: ['meta'] }]);
      expect(prefixIssues([{ message: 'field', path: ['a'] }], ['meta'])).toEqual([{ message: 'field', path: ['meta', 'a'] }]);
    });

    it('prefixes errors thrown by surviving siblings inside transformSurvivingSiblings', () => {
      // Whole-object schema only reports the missing `visits` field on deleteField();
      // the child schema rejects the surviving sibling `city` / nested `meta.title`.
      const makeObjectSchema = (shape: Record<string, unknown>, onlyReportVisits = true) => ({
        shape,
        '~standard': {
          version: 1,
          vendor: 'zod',
          validate: (val: unknown) => {
            if (typeof val !== 'object' || val === null) return { issues: [{ message: 'expected object' }] };
            const rec = val as Record<string, unknown>;
            if (onlyReportVisits && !('visits' in rec)) {
              return { issues: [{ message: 'Required', path: ['visits'] }] };
            }
            return { value: rec };
          },
        },
      });
      const p = only({
        profile: makeObjectSchema({
          visits: z.number(),
          city: z.string(),
          meta: makeObjectSchema({ title: z.string() }),
        }),
      });

      let flatErr: SchemaValidationError | undefined;
      try {
        upd(p, { profile: { visits: deleteField(), city: 123 } });
      } catch (e) {
        flatErr = e as SchemaValidationError;
      }
      expect(flatErr).toBeInstanceOf(SchemaValidationError);
      expect(flatErr!.issues[0]?.path).toEqual(['profile', 'city']);

      let nestedErr: SchemaValidationError | undefined;
      try {
        upd(p, { profile: { visits: deleteField(), meta: { visits: deleteField(), title: 456 } } });
      } catch (e) {
        nestedErr = e as SchemaValidationError;
      }
      expect(nestedErr).toBeInstanceOf(SchemaValidationError);
      expect(nestedErr!.issues[0]?.path).toEqual(['profile', 'meta', 'title']);
    });
  });
});
