import { describe, expect, it } from 'vitest';
import * as v from 'valibot';
import { z } from 'zod/v4';
import { arrayUnion, createConverterPipeline, deleteField, SchemaValidationError } from '../../src/index';
import { applyMigrations, deepFreeze } from '../../src/converters/migrations';

const setContext = { mode: 'set' } as const;
const updateContext = { mode: 'update' } as const;
const createContext = { mode: 'create', id: 'n1', parentId: 'par' } as const;
const readContext = { id: 'n1', path: 'c/n1' };

function only(fieldSchemas: Record<string, never> | Record<string, unknown>, extra: Record<string, unknown> = {}) {
  return createConverterPipeline({ timestamps: false, fieldSchemas: fieldSchemas as never, ...extra } as never);
}
const merge = (p: ReturnType<typeof only>, data: Record<string, unknown>) =>
  p.toFirestoreSet(data, setContext, { merge: true });

const timestampLike = () => ({ seconds: 1, nanoseconds: 2, toDate: () => new Date(1000), toMillis: () => 1000 });

describe('Round 5 touched-validation', () => {
  it('P1-1: root refine/check violations are not swallowed by an unrelated missing/deleted finite sibling', () => {
    const zod = only({
      range: z.object({ min: z.number(), max: z.number(), kind: z.enum(['a', 'b']) }).refine(r => r.min <= r.max, 'range'),
      'range.min': z.number(),
    });
    expect(() => merge(zod, { range: { min: 5, max: 1 } })).toThrow(SchemaValidationError);
    expect(() => merge(zod, { range: { min: 5, max: 1, kind: deleteField() } })).toThrow(SchemaValidationError);
    expect(merge(zod, { range: { min: 10 } })).toEqual({ range: { min: 10 } });
    expect(merge(zod, { range: { min: 1, max: 5 } })).toEqual({ range: { min: 1, max: 5 } });

    const valibot = only({
      range: v.pipe(
        v.object({ min: v.number(), max: v.number(), kind: v.picklist(['a', 'b']) }),
        v.check(r => r.min <= r.max, 'range'),
      ),
      'range.min': v.number(),
    });
    expect(() => merge(valibot, { range: { min: 5, max: 1 } })).toThrow(SchemaValidationError);
    expect(() => merge(valibot, { range: { min: 5, max: 1, kind: deleteField() } })).toThrow(SchemaValidationError);
    expect(merge(valibot, { range: { min: 10 } })).toEqual({ range: { min: 10 } });
  });

  it('P1-2: fallback without deleted siblings still strips unknown keys and transforms siblings', () => {
    const p = only({
      p: z.object({ name: z.string(), other: z.string().trim(), bio: z.string() }),
      'p.name': z.string(),
    });
    expect(merge(p, { p: { name: 'x', other: '  t ', junk: 1 } })).toEqual({ p: { name: 'x', other: 't' } });
  });

  it('P1-3: Valibot strictObject rejects unrecognized keys even when the value is undefined', () => {
    const p = only({
      p: v.strictObject({ name: v.string(), bio: v.string() }),
      'p.name': v.string(),
    });
    expect(() => merge(p, { p: { name: 'a', extra: undefined } })).toThrow(SchemaValidationError);
    expect(() => merge(p, { p: { name: 'a', extra: 1 } })).toThrow(SchemaValidationError);
    expect(merge(p, { p: { name: 'a' } })).toEqual({ p: { name: 'a' } });
  });

  it('P1-4: weak child schemas do not bypass stricter parent constraints', () => {
    const p = only({
      p: z.object({ name: z.string().min(10) }),
      'p.name': z.string(),
    });
    expect(() => merge(p, { p: { name: 'short' } })).toThrow(SchemaValidationError);
    expect(merge(p, { p: { name: 'long enough name' } })).toEqual({ p: { name: 'long enough name' } });

    const strict = only({
      p: z.object({ inner: z.strictObject({ a: z.string() }), bio: z.string() }),
      'p.inner.a': z.string(),
    });
    expect(() => merge(strict, { p: { inner: { a: 'x', z: 1 } } })).toThrow(SchemaValidationError);
  });

  it('P2-9: Zod v4 prefault/catch/nonoptional wrappers are unwrapped for shape and stripping', () => {
    const base = z.object({ name: z.string(), other: z.string().trim(), bio: z.string() });
    for (const wrapped of [base.prefault({} as never), base.optional().nonoptional()]) {
      const p = only({ p: wrapped, 'p.name': z.string() });
      expect(merge(p, { p: { name: 'x', other: ' t ', junk: 1 } })).toEqual({ p: { name: 'x', other: 't' } });
    }
  });

  it('P2-10: record parents honor unknownUpdatePath with child schemas in merge mode', () => {
    const schemas = { p: z.record(z.string(), z.string()), 'p.a': z.string() };
    expect(() => merge(only(schemas, { unknownUpdatePath: 'error' }), { p: { a: 'x', b: 'y' } })).toThrow(SchemaValidationError);
    expect(merge(only(schemas, { unknownUpdatePath: 'strip' }), { p: { a: 'x', b: 'y' } })).toEqual({ p: { a: 'x' } });
  });

  it('P2-14: readPath does not descend into TimestampLike objects', () => {
    const p = createConverterPipeline({
      timestamps: false,
      transforms: { 'ts.seconds': { write: (n: number) => n * 100 } },
    });
    const ts = timestampLike();
    expect(p.toFirestoreUpdate({ ts }, updateContext)).toEqual({ ts });
    expect((p.toFirestoreUpdate({ ts }, updateContext) as { ts: typeof ts }).ts.seconds).toBe(1);
  });

  it('P2-15: update transforms traverse hybrid dot-keys', () => {
    const p = createConverterPipeline({
      timestamps: false,
      transforms: { 'a.b.c': { write: (n: number) => n * 2 } },
    });
    expect(p.toFirestoreUpdate({ 'a.b': { c: 3 } }, updateContext)).toEqual({ 'a.b': { c: 6 } });
    expect(p.toFirestoreUpdate({ a: { b: { c: 3 } } }, updateContext)).toEqual({ a: { b: { c: 6 } } });
  });
});

describe('Round 5 pipeline', () => {
  it('P1-5: injectId collides with metadata fields named "id"', () => {
    expect(() => createConverterPipeline({ versionField: 'id' })).toThrow(RangeError);
    expect(() => createConverterPipeline({ timestamps: { createdAtField: 'id' } })).toThrow(RangeError);
    expect(() => createConverterPipeline({ injectId: false, versionField: 'id' })).not.toThrow();
  });

  it('P1-6: default immutableFields follows the configured createdAtField', () => {
    const p = createConverterPipeline({ timestamps: { createdAtField: 'created' } });
    expect(p.toFirestoreUpdate({ created: 1, title: 't' }, updateContext)).toMatchObject({ title: 't' });
    expect(p.toFirestoreUpdate({ created: 1, title: 't' }, updateContext)).not.toHaveProperty('created');
    // The legacy hard-coded 'createdAt' is a normal field now.
    expect(p.toFirestoreUpdate({ createdAt: 1 }, updateContext)).toMatchObject({ createdAt: 1 });
  });

  it('P1-7: restore({ validate }) strips deletedAt before validateWrite and stamps null afterwards', () => {
    const p = createConverterPipeline({
      schemas: { base: z.strictObject({ name: z.string() }) },
      softDelete: true,
      timestamps: false,
    });
    expect(p.toFirestoreRestore({ name: 'Ada', deletedAt: new Date(0) }, { mode: 'set' }, { validate: true }))
      .toEqual({ name: 'Ada', deletedAt: null });
  });

  it('P2-11: fromFirestoreGet preserves the stored version of future-version documents', () => {
    const p = createConverterPipeline({
      schemaVersion: 2,
      onFutureVersion: 'passthrough',
      timestamps: false,
      schemas: { base: z.object({ name: z.string(), schemaVersion: z.any().transform(() => 2) }) },
    });
    expect(p.fromFirestoreGet({ name: 'A', schemaVersion: 5 }, readContext)).toMatchObject({ schemaVersion: 5 });
  });

  it('P2-12: restore with timestamps disabled keeps user archivedAt/createdAt', () => {
    const p = createConverterPipeline({
      timestamps: false,
      schemas: { base: z.object({ name: z.string(), createdAt: z.string() }) },
    });
    const out = p.toFirestoreRestore({ name: 'A', archivedAt: 'mine', createdAt: 'c' }, { mode: 'set' });
    expect(out).toMatchObject({ archivedAt: 'mine' });
    const validated = createConverterPipeline({
      timestamps: false,
      schemas: { base: z.object({ name: z.string() }) },
    }).toFirestoreRestore({ name: 'A', createdAt: 'c' }, { mode: 'set' }, { validate: true });
    expect(validated).not.toHaveProperty('createdAt');
  });

  it('P2-17: transforms do not run on fields stripped as immutable/ignored in update()', () => {
    let calls = 0;
    const p = createConverterPipeline({
      ignoreAttributesAtUpdate: ['locked'],
      transforms: {
        createdAt: { write: (value: unknown) => { calls++; return value; } },
        locked: { write: (value: unknown) => { calls++; return value; } },
      },
    });
    expect(p.toFirestoreUpdate({ createdAt: 1, locked: 2, title: 't' }, updateContext)).toMatchObject({ title: 't' });
    expect(calls).toBe(0);
  });

  it('P2-18: parentalId is injected when the input value is undefined or stripped by the schema', () => {
    const loose = createConverterPipeline({ timestamps: false });
    expect(loose.toFirestoreCreate({ name: 'a', parentalId: undefined }, createContext)).toMatchObject({ parentalId: 'par' });
    const stripping = createConverterPipeline({ timestamps: false, schemas: { base: z.object({ name: z.string() }) } });
    expect(stripping.toFirestoreCreate({ name: 'a', parentalId: 'other' } as never, createContext))
      .toMatchObject({ name: 'a', parentalId: 'par' });
    expect(stripping.toFirestoreCreate({ name: 'a' }, createContext)).toMatchObject({ parentalId: 'par' });
  });
});

describe('Round 5 migrations & sentinels', () => {
  it('P1-8: deepFreeze blocks mutation of Date, Uint8Array, Buffer, Map and Set', () => {
    const source = {
      at: new Date(0), bin: new Uint8Array([1, 2]), buf: Buffer.from([1, 2]),
      map: new Map([['k', { n: 1 }]]), set: new Set([1]),
    };
    const frozen = deepFreeze(source);
    expect(() => frozen.at.setTime(5)).toThrow(TypeError);
    expect(frozen.at.getTime()).toBe(0);
    expect(() => { frozen.bin[0] = 9; }).toThrow(TypeError);
    expect(() => frozen.bin.fill(9)).toThrow(TypeError);
    expect(() => { frozen.buf[0] = 9; }).toThrow(TypeError);
    expect(() => frozen.map.set('x', { n: 2 })).toThrow(TypeError);
    expect(() => frozen.map.clear()).toThrow(TypeError);
    expect(() => frozen.set.add(2)).toThrow(TypeError);
    expect(() => { frozen.map.get('k')!.n = 5; }).toThrow(TypeError);
    // The original is untouched and the clone still reads normally.
    expect(source.bin[0]).toBe(1);
    expect(Array.from(frozen.bin)).toEqual([1, 2]);
    expect(frozen.map.get('k')).toEqual({ n: 1 });
    expect(frozen.set.has(1)).toBe(true);
  });

  it('P2-14: migrations do not read through TimestampLike objects', () => {
    const ts = timestampLike();
    const out = applyMigrations({ ts }, {
      schemaVersion: 2,
      migrations: [{ toVersion: 2, ops: [{ op: 'copy', from: 'ts.seconds', to: 'copied' }] }],
    });
    expect(out).not.toHaveProperty('copied');
  });

  it('P2-16: migration field paths reject prototype-polluting segments', () => {
    for (const field of ['__proto__.x', 'a.constructor.b', 'prototype']) {
      expect(() => applyMigrations({}, {
        schemaVersion: 2,
        migrations: [{ toVersion: 2, ops: [{ op: 'default', field, value: 1 }] }],
      })).toThrow(TypeError);
    }
  });

  it('P2-13: sentinel array probing keeps Valibot pipe length checks under optional()', () => {
    const p = createConverterPipeline({
      timestamps: false,
      fieldSchemas: { tags: v.optional(v.pipe(v.array(v.string()), v.length(5))) },
    });
    expect(p.toFirestoreUpdate({ tags: arrayUnion() }, updateContext)).toHaveProperty('tags');
  });
});
