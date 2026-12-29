import { describe, expect, it } from 'vitest';
import { z } from 'zod/v4';
import {
  arrayRemove, arrayUnion, createConverterPipeline, createMemoryAdapter, defineModel, deleteField, increment,
  MemoryTimestamp, SchemaValidationError, serverTimestamp, transaction,
} from '../../src/index';

const updateContext = { mode: 'update' } as const;
const setContext = { mode: 'set' } as const;

const fieldSchemas = {
  name: z.string().trim().min(1),
  tags: z.array(z.string()),
  'profile.visits': z.number().int().min(1),
  'profile.city': z.string(),
  'scores.*': z.number(),
  seenAt: z.union([z.date(), z.custom<{ toDate(): Date }>(v => typeof v === 'object' && v !== null && 'toDate' in v)]),
  profile: z.object({ visits: z.number(), city: z.string(), extra: z.string() }),
};

function make(options: Parameters<typeof createConverterPipeline>[0] = {}) {
  return createConverterPipeline({
    schemas: { base: z.object({ name: z.string() }) },
    timestamps: false,
    fieldSchemas,
    ...options,
  });
}

describe('touched-path update validation', () => {
  it('validates dot-path updates', () => {
    const pipeline = make();
    expect(pipeline.toFirestoreUpdate({ 'profile.visits': 42 }, updateContext)).toEqual({ 'profile.visits': 42 });
    expect(() => pipeline.toFirestoreUpdate({ 'profile.visits': '42' }, updateContext)).toThrow(SchemaValidationError);
    try {
      pipeline.toFirestoreUpdate({ 'profile.visits': '42' }, updateContext);
    } catch (error) {
      expect((error as SchemaValidationError).issues[0]?.path).toEqual(['profile', 'visits']);
    }
  });

  it('validates nested objects and recurses into registered child paths on merge set()', () => {
    const pipeline = make({ fieldSchemas: { 'profile.visits': fieldSchemas['profile.visits'] } });
    expect(pipeline.toFirestoreUpdate({ profile: { visits: 3 } }, updateContext)).toEqual({ profile: { visits: 3 } });
    expect(() => pipeline.toFirestoreUpdate({ profile: { visits: 0 } }, updateContext)).toThrow(SchemaValidationError);
    expect(pipeline.toFirestoreSet({ profile: { visits: 3 } }, setContext, { merge: true })).toEqual({ profile: { visits: 3 } });
    expect(() => pipeline.toFirestoreSet({ profile: { visits: 'x' } }, setContext, { merge: true })).toThrow(SchemaValidationError);
    expect(pipeline.toFirestoreSet({ profile: { visits: 3 } }, setContext, { mergeFields: ['profile.visits'] }))
      .toEqual({ profile: { visits: 3 } });
  });

  it('does not require sibling fields of the parent object schema on merge set()', () => {
    const pipeline = make();
    expect(pipeline.toFirestoreSet({ profile: { city: 'Seoul' } }, setContext, { merge: true })).toEqual({ profile: { city: 'Seoul' } });
    expect(() => pipeline.toFirestoreSet({ profile: { city: 1 } }, setContext, { merge: true })).toThrow(SchemaValidationError);
  });

  it('validates a whole object against an exact schema on update()', () => {
    const pipeline = make();
    expect(() => pipeline.toFirestoreUpdate({ profile: { city: 'Seoul' } }, updateContext)).toThrow(SchemaValidationError);
    expect(pipeline.toFirestoreUpdate({ profile: { city: 'S', visits: 1, extra: 'x' } }, updateContext))
      .toEqual({ profile: { city: 'S', visits: 1, extra: 'x' } });
  });

  it('matches wildcard record paths', () => {
    const pipeline = make();
    expect(pipeline.toFirestoreUpdate({ 'scores.math': 90 }, updateContext)).toEqual({ 'scores.math': 90 });
    expect(() => pipeline.toFirestoreUpdate({ 'scores.math': 'A' }, updateContext)).toThrow(SchemaValidationError);
    expect(() => pipeline.toFirestoreUpdate({ scores: { math: 'A' } }, updateContext)).toThrow(SchemaValidationError);
    expect(pipeline.toFirestoreUpdate({ scores: { math: 1, art: 2 } }, updateContext)).toEqual({ scores: { math: 1, art: 2 } });
    expect(() => pipeline.toFirestoreSet({ scores: { math: 'A' } }, setContext, { merge: true })).toThrow(SchemaValidationError);
  });

  describe('field value sentinels', () => {
    it('increment() requires a numeric schema and preserves the sentinel', () => {
      const pipeline = make();
      const op = increment(2);
      expect(pipeline.toFirestoreUpdate({ 'profile.visits': op }, updateContext)['profile.visits']).toBe(op);
      expect(pipeline.toFirestoreUpdate({ 'scores.math': increment(-5) }, updateContext)).toEqual({ 'scores.math': increment(-5) });
      expect(() => pipeline.toFirestoreUpdate({ name: increment(1) }, updateContext)).toThrow(SchemaValidationError);
      expect(() => pipeline.toFirestoreSet({ name: increment(1) }, setContext, { merge: true })).toThrow(SchemaValidationError);
    });

    it('increment() preserves integrality: rejects float on int() while allowing integer fallbacks', () => {
      const pipeline = make();
      expect(pipeline.toFirestoreUpdate({ 'profile.visits': increment(-1) }, updateContext)).toBeDefined();
      expect(pipeline.toFirestoreUpdate({ 'profile.visits': increment(2) }, updateContext)).toBeDefined();
      expect(() => pipeline.toFirestoreUpdate({ 'profile.visits': increment(0.5) }, updateContext)).toThrow(SchemaValidationError);
    });

    it('serverTimestamp() passes timestamp/date schemas and fails others', () => {
      const pipeline = make();
      const sentinel = serverTimestamp();
      expect(pipeline.toFirestoreUpdate({ seenAt: sentinel }, updateContext).seenAt).toBe(sentinel);
      expect(() => pipeline.toFirestoreUpdate({ 'scores.math': serverTimestamp() }, updateContext)).toThrow(SchemaValidationError);
      expect(() => pipeline.toFirestoreUpdate({ name: serverTimestamp() }, updateContext)).toThrow(SchemaValidationError);
    });

    it('arrayUnion()/arrayRemove() validate element types', () => {
      const pipeline = make();
      expect(pipeline.toFirestoreUpdate({ tags: arrayUnion('a') }, updateContext)).toEqual({ tags: arrayUnion('a') });
      expect(pipeline.toFirestoreUpdate({ tags: arrayRemove('a', 'b') }, updateContext)).toBeDefined();
      expect(pipeline.toFirestoreUpdate({ tags: arrayUnion() }, updateContext)).toBeDefined();
      expect(() => pipeline.toFirestoreUpdate({ tags: arrayUnion(123) }, updateContext)).toThrow(SchemaValidationError);
      expect(() => pipeline.toFirestoreUpdate({ tags: arrayRemove(123) }, updateContext)).toThrow(SchemaValidationError);
      expect(() => pipeline.toFirestoreUpdate({ name: arrayUnion('a') }, updateContext)).toThrow(SchemaValidationError);
    });

    it('arrayUnion() is not rejected by array-level minimum length', () => {
      const pipeline = createConverterPipeline({ timestamps: false, fieldSchemas: { tags: z.array(z.string()).min(3) } });
      expect(() => pipeline.toFirestoreUpdate({ tags: arrayUnion('a') }, updateContext)).not.toThrow();
      expect(() => pipeline.toFirestoreUpdate({ tags: arrayUnion(1 as never) }, updateContext)).toThrow(SchemaValidationError);
    });

    it('allows deleteField()', () => {
      const pipeline = make();
      const del = deleteField();
      expect(pipeline.toFirestoreUpdate({ name: del }, updateContext).name).toBe(del);
      expect(pipeline.toFirestoreSet({ 'scores': { math: del } }, setContext, { merge: true })).toEqual({ scores: { math: del } });
    });
  });

  describe('unknownUpdatePath', () => {
    it("'allow' keeps unmatched paths (default)", () => {
      expect(make().toFirestoreUpdate({ other: 1, 'profile.visits': 2 }, updateContext)).toEqual({ other: 1, 'profile.visits': 2 });
    });

    it("'strip' omits unmatched paths", () => {
      const pipeline = make({ unknownUpdatePath: 'strip' });
      expect(pipeline.toFirestoreUpdate({ other: 1, 'profile.visits': 2 }, updateContext)).toEqual({ 'profile.visits': 2 });
      expect(pipeline.toFirestoreSet({ other: 1, scores: { a: 1 } }, setContext, { merge: true })).toEqual({ scores: { a: 1 } });
    });

    it("'error' throws for unmatched paths but not for auto updatedAt", () => {
      const pipeline = make({ unknownUpdatePath: 'error', timestamps: true });
      expect(() => pipeline.toFirestoreUpdate({ other: 1, more: 2 }, updateContext)).toThrow(/Unknown update path: other/);
      expect(() => pipeline.toFirestoreSet({ other: 1 }, setContext, { merge: true })).toThrow(SchemaValidationError);
      const output = pipeline.toFirestoreUpdate({ name: 'a' }, updateContext);
      expect(output).toMatchObject({ name: 'a', updatedAt: expect.anything() });
    });

    it('does not flag fields stripped as immutable', () => {
      const pipeline = make({ unknownUpdatePath: 'error', immutableFields: ['createdAt'] });
      expect(pipeline.toFirestoreUpdate({ createdAt: 1, name: 'a' }, updateContext)).toEqual({ name: 'a' });
    });
  });

  it('uses transformed values on update()', () => {
    const pipeline = make();
    expect(pipeline.toFirestoreUpdate({ name: '  Ada  ' }, updateContext)).toEqual({ name: 'Ada' });
    expect(() => pipeline.toFirestoreUpdate({ name: '   ' }, updateContext)).toThrow(SchemaValidationError);
  });

  it('skips fieldSchemas when validateOnWrite is false', () => {
    const pipeline = make({ validateOnWrite: false, unknownUpdatePath: 'error' });
    expect(pipeline.toFirestoreUpdate({ 'profile.visits': '42', other: 1 }, updateContext)).toEqual({ 'profile.visits': '42', other: 1 });
  });

  it('is active in tx.update(), batch.update() and bulkUpdate()', async () => {
    const adapter = createMemoryAdapter();
    const model = defineModel({
      name: 'items',
      schema: z.object({ name: z.string(), count: z.number() }),
      timestamps: false,
      fieldSchemas: { name: z.string().trim(), count: z.number() },
      unknownUpdatePath: 'strip',
    });
    const items = model.bind(adapter).collection;
    const doc = await items.create({ name: 'a', count: 1 }, 'a');

    await transaction.run(adapter, async tx => {
      await tx.get(doc);
      tx.update(doc, { name: '  b  ', bogus: 1 } as never);
    });
    expect(await doc.getOrThrow()).toMatchObject({ name: 'b', count: 1 });
    await expect(transaction.run(adapter, async tx => { tx.update(doc, { count: 'x' } as never); })).rejects.toThrow(SchemaValidationError);

    const batch = transaction.batch(adapter);
    batch.update(doc, { name: ' c ' });
    await batch.commit();
    expect(await doc.getOrThrow()).toMatchObject({ name: 'c' });
    expect(() => transaction.batch(adapter).update(doc, { count: 'x' } as never)).toThrow(SchemaValidationError);

    await items.bulkUpdate([{ id: 'a', data: { name: ' d ' } }]);
    expect(await doc.getOrThrow()).toMatchObject({ name: 'd' });
    await expect(items.bulkUpdate([{ id: 'a', data: { count: 'x' } as never }])).rejects.toThrow(SchemaValidationError);
  });
});

describe('redteam audit regressions', () => {
  const upd = (p: ReturnType<typeof make>, data: Record<string, unknown>) => p.toFirestoreUpdate(data, updateContext);
  const only = (schemas: Record<string, any>, extra: Record<string, unknown> = {}) =>
    createConverterPipeline({ timestamps: false, fieldSchemas: schemas, ...extra });

  it('#1 explicit empty fieldSchemas keeps unknownUpdatePath active', () => {
    const error = only({}, { unknownUpdatePath: 'error' });
    expect(() => upd(error, { anything: 1 })).toThrow(/Unknown update path: anything/);
    expect(upd(only({}, { unknownUpdatePath: 'strip' }), { anything: 1, other: 2 })).toEqual({});
    expect(upd(only({}), { anything: 1 })).toEqual({ anything: 1 });
    expect(createConverterPipeline({ timestamps: false, unknownUpdatePath: 'error' })
      .toFirestoreUpdate({ anything: 1 }, updateContext)).toEqual({ anything: 1 });
  });

  it('#2 rejects non-finite increment operands', () => {
    const p = only({ n: z.number(), 'p.n': z.number() });
    for (const bad of [NaN, Infinity, -Infinity]) {
      expect(() => upd(p, { n: increment(bad) })).toThrow(SchemaValidationError);
      expect(() => upd(p, { p: { n: increment(bad) } })).toThrow(SchemaValidationError);
      expect(() => upd(p, { 'p.n': increment(bad) })).toThrow(SchemaValidationError);
    }
    expect(upd(p, { n: increment(2) })).toEqual({ n: increment(2) });
    const full = createConverterPipeline({ timestamps: false, schemas: { base: z.object({ n: z.number() }) } });
    expect(() => full.toFirestoreSet({ n: increment(NaN) }, setContext)).toThrow(SchemaValidationError);
  });

  it('#3 nested object sentinels behave like their dot-path equivalents', () => {
    const p = only({
      profile: z.object({ visits: z.number().min(1), city: z.string(), tags: z.array(z.string()).min(2) }),
      'profile.visits': z.number().min(1),
      'profile.tags': z.array(z.string()).min(2),
    });
    const full = { city: 'Seoul', tags: ['x', 'y'], visits: 1 };
    expect(upd(p, { profile: { ...full, visits: increment(-1) } })).toEqual({ profile: { ...full, visits: increment(-1) } });
    expect(upd(p, { 'profile.visits': increment(-1) })).toEqual({ 'profile.visits': increment(-1) });
    expect(upd(p, { profile: { ...full, tags: arrayUnion('a') } })).toEqual({ profile: { ...full, tags: arrayUnion('a') } });
    expect(upd(p, { profile: { ...full, visits: deleteField() } })).toEqual({ profile: { ...full, visits: deleteField() } });
    expect(() => upd(p, { profile: { ...full, visits: increment(NaN) } })).toThrow(SchemaValidationError);
    expect(() => upd(p, { profile: { ...full, tags: arrayUnion(1 as never) } })).toThrow(SchemaValidationError);
  });

  it('update({ profile: { visits: increment(1) } }) rejects when required sibling city is missing', () => {
    const p = only({
      profile: z.object({ visits: z.number(), city: z.string() }),
      'profile.visits': z.number(),
    });
    expect(() => upd(p, { profile: { visits: increment(1) } })).toThrow(SchemaValidationError);
    expect(upd(p, { 'profile.visits': increment(1) })).toEqual({ 'profile.visits': increment(1) });
    expect(upd(p, { profile: { visits: increment(1), city: 'Seoul' } })).toEqual({ profile: { visits: increment(1), city: 'Seoul' } });
  });

  it('deduplicates and skips covered mergeFields so transforms run once', () => {
    let calls = 0;
    const counted = z.string().transform(v => { calls++; return v.trim(); });
    const p = only({ name: counted, profile: z.object({ n: z.string() }), 'profile.n': z.string().trim() });
    expect(p.toFirestoreSet({ name: ' a ' }, setContext, { mergeFields: ['name', 'name'] })).toEqual({ name: 'a' });
    expect(calls).toBe(1);
    expect(p.toFirestoreSet({ profile: { n: ' x ' } }, setContext, { mergeFields: ['profile', 'profile.n'] }))
      .toEqual({ profile: { n: 'x' } });
  });

  it('applies sibling transforms alongside deleteField()', () => {
    const p = only({
      profile: z.object({ visits: z.number(), city: z.string().trim() }),
      'profile.city': z.string().trim(),
    });
    expect(upd(p, { profile: { visits: deleteField(), city: '  Seoul  ' } }))
      .toEqual({ profile: { visits: deleteField(), city: 'Seoul' } });
  });

  it('does not reject surviving siblings of deleteField() when only a subset of child schemas exist', () => {
    const p = only({
      profile: z.object({ visits: z.number(), city: z.string() }),
      'profile.visits': z.number(),
    }, { unknownUpdatePath: 'error' });
    expect(upd(p, { profile: { visits: deleteField(), city: 'Seoul' } }))
      .toEqual({ profile: { visits: deleteField(), city: 'Seoul' } });
    const strip = only({
      profile: z.object({ visits: z.number(), city: z.string() }),
      'profile.visits': z.number(),
    }, { unknownUpdatePath: 'strip' });
    expect(upd(strip, { profile: { visits: deleteField(), city: 'Seoul' } }))
      .toEqual({ profile: { visits: deleteField(), city: 'Seoul' } });
  });

  it('#3 deleteField inside a nested object does not fail required checks without child schemas', () => {
    const p = only({ profile: z.object({ visits: z.number(), city: z.string() }) });
    expect(upd(p, { profile: { visits: deleteField(), city: 'Seoul' } }))
      .toEqual({ profile: { visits: deleteField(), city: 'Seoul' } });
    expect(() => upd(p, { profile: { visits: deleteField(), city: 1 } })).toThrow(SchemaValidationError);
  });

  it('#5 writeData forwards mergeFields and validates only masked paths', async () => {
    const p = only({ a: z.number(), b: z.number(), 'o.x': z.number() }, { unknownUpdatePath: 'error' });
    expect(p.toFirestoreSet({ a: 1, b: 'bad', zzz: 1 }, setContext, { mergeFields: ['a'] })).toEqual({ a: 1, b: 'bad', zzz: 1 });
    expect(() => p.toFirestoreSet({ a: 'bad' }, setContext, { mergeFields: ['a'] })).toThrow(SchemaValidationError);
    expect(() => p.toFirestoreSet({ zzz: 1 }, setContext, { mergeFields: ['zzz'] })).toThrow(/Unknown update path: zzz/);
    expect(() => p.toFirestoreSet({ o: { x: 'bad' } }, setContext, { mergeFields: ['o.x'] })).toThrow(SchemaValidationError);
    expect(p.toFirestoreSet({ a: 'bad' }, setContext, { mergeFields: [] })).toEqual({ a: 'bad' });
    const strip = only({ a: z.number() }, { unknownUpdatePath: 'strip' });
    expect(strip.toFirestoreSet({ zzz: 1 }, setContext, { mergeFields: ['zzz'] })).toEqual({ zzz: 1 });

    const model = defineModel({
      name: 'docs', schemas: { base: z.object({ a: z.number(), b: z.number() }) }, timestamps: false,
      fieldSchemas: { a: z.number() },
    });
    const adapter = createMemoryAdapter();
    const doc = model.bind(adapter).collection.doc('d');
    await adapter.setDocument('docs/d', { a: 1, b: 1 });
    await expect(doc.set({ a: 'bad' } as never, { mergeFields: ['a'] })).rejects.toThrow(SchemaValidationError);
    await doc.set({ a: 5 } as never, { mergeFields: ['a'] });
    expect((await adapter.getDocument('docs/d')).data()).toEqual({ a: 5, b: 1 });
  });

  it('#6 merge set() treats top-level dotted keys as literal names', () => {
    const p = only({ 'a.b': z.number() }, { unknownUpdatePath: 'error' });
    expect(() => p.toFirestoreSet({ 'a.b': 'x' }, setContext, { merge: true })).toThrow(/Unknown update path/);
    expect(upd(p, { 'a.b': 1 })).toEqual({ 'a.b': 1 });
    expect(() => upd(p, { 'a.b': 'x' })).toThrow(SchemaValidationError);
  });

  it('#7 arrayUnion/arrayRemove edge cases', () => {
    const arr = only({ t: z.array(z.string()).min(3).max(10), s: z.string(), n: z.number(), m: z.array(z.string()).max(2) });
    expect(upd(arr, { t: arrayUnion('a') })).toEqual({ t: arrayUnion('a') });
    expect(() => upd(arr, { t: arrayUnion(1 as never) })).toThrow(SchemaValidationError);
    expect(upd(arr, { t: arrayUnion() })).toEqual({ t: arrayUnion() });
    expect(() => upd(arr, { s: arrayUnion() })).toThrow(SchemaValidationError);
    expect(() => upd(arr, { n: arrayRemove() })).toThrow(SchemaValidationError);
    expect(upd(arr, { m: arrayRemove('a', 'b', 'c') })).toEqual({ m: arrayRemove('a', 'b', 'c') });
    expect(() => upd(arr, { m: arrayRemove('a', 1 as never) })).toThrow(SchemaValidationError);
  });

  it('#10 stripUpdateFields keeps __proto__ as an own key', () => {
    const p = createConverterPipeline({ timestamps: false, ignoreAttributesAtUpdate: ['drop'] });
    const input = JSON.parse('{"drop":1,"__proto__":{"polluted":true},"keep":2}');
    const out = p.toFirestoreUpdate(input, updateContext);
    expect(Object.getPrototypeOf(out)).toBe(Object.prototype);
    expect(Object.hasOwn(out, '__proto__')).toBe(true);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(out.keep).toBe(2);
    expect(Object.hasOwn(out, 'drop')).toBe(false);
    const nested = createConverterPipeline({ timestamps: false, ignoreAttributesAtUpdate: ['a.drop'] });
    const out2 = nested.toFirestoreSet(JSON.parse('{"a":{"drop":1,"__proto__":{"x":1}}}'), setContext, { merge: true });
    expect(Object.getPrototypeOf(out2.a)).toBe(Object.prototype);
    expect(Object.hasOwn(out2.a as object, '__proto__')).toBe(true);
  });

  it('#12 wildcards reject empty segments and rank by specificity', () => {
    const p = only({ 'scores.*': z.number() }, { unknownUpdatePath: 'error' });
    expect(() => upd(p, { 'scores.': 1 })).toThrow(/Unknown update path/);
    expect(() => upd(p, { 'scores..math': 1 })).toThrow(/Unknown update path/);
    expect(upd(p, { 'scores.math': 1 })).toEqual({ 'scores.math': 1 });
    for (const schemas of [
      { '*.x': z.string(), 'a.x': z.number() },
      { 'a.x': z.number(), '*.x': z.string() },
      { '*.*': z.string(), 'a.*': z.number() },
      { 'a.*': z.number(), '*.*': z.string() },
    ]) {
      const q = only(schemas);
      expect(upd(q, { 'a.x': 1 })).toEqual({ 'a.x': 1 });
      expect(() => upd(q, { 'a.x': 's' })).toThrow(SchemaValidationError);
    }
  });

  it('arrayUnion()/arrayRemove() with empty args use structural check for non-English custom messages', () => {
    const pipeline = createConverterPipeline({
      timestamps: false,
      fieldSchemas: {
        tags: z.array(z.string()).min(1, '최소 1개 이상'),
        label: z.string().min(1, '최소 1개 이상'),
      },
    });
    expect(() => pipeline.toFirestoreUpdate({ tags: arrayUnion() }, updateContext)).not.toThrow();
    expect(() => pipeline.toFirestoreUpdate({ tags: arrayRemove() }, updateContext)).not.toThrow();
    expect(() => pipeline.toFirestoreUpdate({ label: arrayUnion() }, updateContext)).toThrow(SchemaValidationError);
    expect(() => pipeline.toFirestoreUpdate({ label: arrayRemove() }, updateContext)).toThrow(SchemaValidationError);
  });

  it('throws TypeError on ancestor-descendant path conflicts in update()', () => {
    const pipeline = make();
    expect(() => pipeline.toFirestoreUpdate({ a: { b: 1 }, 'a.b': 2 }, updateContext)).toThrow(TypeError);
    expect(() => pipeline.toFirestoreUpdate({ a: 1, 'a.b': deleteField() }, updateContext)).toThrow(TypeError);
    expect(() => pipeline.toFirestoreUpdate({ 'a.b': 1, 'a.b.c': 2 }, updateContext)).toThrow(TypeError);
  });

  it('validates child field schemas in update() even when parent schema also exists', () => {
    const pipeline = make();
    // Parent profile schema allows visits: 0, but child profile.visits requires int().min(1).
    expect(() => pipeline.toFirestoreUpdate(
      { profile: { visits: 0, city: 'Seoul', extra: 'x' } },
      updateContext,
    )).toThrow(SchemaValidationError);
    expect(pipeline.toFirestoreUpdate(
      { profile: { visits: 2, city: 'Seoul', extra: 'x' } },
      updateContext,
    )).toEqual({ profile: { visits: 2, city: 'Seoul', extra: 'x' } });
  });

  it('preserves sibling field transform/default when deletedPaths omits a deleted field', () => {
    const pipeline = only({
      profile: z.object({ visits: z.number(), city: z.string().trim(), role: z.string().default('member') }),
      'profile.city': z.string().trim(),
      'profile.role': z.string().default('member'),
    });
    expect(upd(pipeline, { profile: { visits: deleteField(), city: '  Busan  ', role: undefined } }))
      .toEqual({ profile: { visits: deleteField(), city: 'Busan', role: 'member' } });
  });

  it('supports onImmutableUpdate: "error" to reject updates touching immutable fields', () => {
    const pipeline = createConverterPipeline({
      timestamps: false,
      immutableFields: ['createdAt', 'profile.email'],
      onImmutableUpdate: 'error',
    });
    expect(() => pipeline.toFirestoreUpdate({ createdAt: new Date(0) }, updateContext)).toThrow(TypeError);
    expect(() => pipeline.toFirestoreUpdate({ 'profile.email': 'a@b.com' }, updateContext)).toThrow(TypeError);
    expect(() => pipeline.toFirestoreUpdate({ profile: { email: 'a@b.com' } }, updateContext)).toThrow(TypeError);
    expect(() => pipeline.toFirestoreUpdate({ profile: { name: 'Ada' } }, updateContext)).toThrow(TypeError);
    expect(() => pipeline.toFirestoreUpdate({ profile: deleteField() }, updateContext)).toThrow(TypeError);
    expect(() => pipeline.toFirestoreUpdate({ profile: {} }, updateContext)).toThrow(TypeError);
    expect(pipeline.toFirestoreUpdate({ 'profile.name': 'Ada' }, updateContext)).toEqual({ 'profile.name': 'Ada' });
  });

  it('supports dot-notation keys in applyWriteTransforms', () => {
    const pipeline = createConverterPipeline({
      timestamps: false,
      transforms: {
        'profile.email': { write: (v: string) => v.trim().toLowerCase() },
      },
    });
    expect(pipeline.toFirestoreUpdate({ profile: { email: '  ADA@Example.COM  ' } }, updateContext))
      .toEqual({ profile: { email: 'ada@example.com' } });
    expect(pipeline.toFirestoreUpdate({ 'profile.email': '  ADA@Example.COM  ' }, updateContext))
      .toEqual({ 'profile.email': 'ada@example.com' });
  });

  it('#13 empty nested map follows unknownUpdatePath', () => {
    const child = { 'profile.visits': z.number() };
    expect(() => upd(only(child, { unknownUpdatePath: 'error' }), { profile: {} })).toThrow(/Unknown update path: profile/);
    expect(upd(only(child, { unknownUpdatePath: 'strip' }), { profile: {}, other: 1 })).toEqual({});
    expect(upd(only(child), { profile: {} })).toEqual({ profile: {} });
  });

  it('Round 2: prepareSetWrite filters immutable ancestor paths out of mergeFields', async () => {
    const adapter = createMemoryAdapter();
    const model = defineModel({
      name: 'docs',
      schema: z.object({ title: z.string(), meta: z.object({ createdBy: z.string(), tag: z.string() }) }),
      immutableFields: ['meta.createdBy'],
      timestamps: false,
    });
    const doc = model.collection(adapter).doc('d1');
    await adapter.setDocument('docs/d1', { title: 'old', meta: { createdBy: 'alice', tag: 'v1' } });
    await doc.set({ title: 'new', meta: { tag: 'v2' } } as never, { mergeFields: ['title', 'meta'] });
    expect((await adapter.getDocument('docs/d1')).data()).toEqual({
      title: 'new',
      meta: { createdBy: 'alice', tag: 'v1' },
    });
    await doc.set({ meta: { tag: 'v3' } } as never, { mergeFields: ['meta.tag'] });
    expect((await adapter.getDocument('docs/d1')).data()).toEqual({
      title: 'new',
      meta: { createdBy: 'alice', tag: 'v3' },
    });
  });

  it('Round 2: rejects invalid nested sentinels inside arrayUnion()/arrayRemove() on update()', () => {
    const p = only({ tags: z.array(z.string()) });
    expect(() => upd(p, { tags: arrayUnion(deleteField() as never) })).toThrow(SchemaValidationError);
    expect(() => upd(p, { tags: arrayUnion(increment(NaN) as never) })).toThrow(SchemaValidationError);
    expect(() => upd(p, { tags: arrayRemove(serverTimestamp() as never) })).toThrow(SchemaValidationError);
    expect(() => upd(p, { tags: arrayUnion(arrayUnion('a') as never) })).toThrow(SchemaValidationError);
  });

  it('Round 2: merge mode validates present sibling fields against parent schema when child schemas exist', () => {
    const p = only({
      profile: z.object({ bio: z.string(), age: z.number().min(18), city: z.string() }),
      'profile.bio': z.string().trim(),
    });
    expect(() => p.toFirestoreSet({ profile: { bio: '  hi  ', age: 10 } }, setContext, { merge: true }))
      .toThrow(SchemaValidationError);
    expect(p.toFirestoreSet({ profile: { bio: '  hi  ', age: 25 } }, setContext, { merge: true }))
      .toEqual({ profile: { bio: 'hi', age: 25 } });

    const strictUnknown = only({
      profile: z.object({ bio: z.string(), age: z.number().min(18), city: z.string() }),
      'profile.bio': z.string().trim(),
    }, { unknownUpdatePath: 'error' });
    expect(() => strictUnknown.toFirestoreSet({ profile: { bio: '  hi  ', age: 10 } }, setContext, { merge: true }))
      .toThrow(SchemaValidationError);
    expect(strictUnknown.toFirestoreSet({ profile: { bio: '  hi  ', age: 25 } }, setContext, { merge: true }))
      .toEqual({ profile: { bio: 'hi', age: 25 } });
  });

  it('Round 2: deleteField() preserves sibling transforms and defaults even without child schemas', () => {
    const p = only({
      profile: z.object({
        name: z.string().trim(),
        bio: z.string(),
        role: z.string().default('member'),
        meta: z.object({ title: z.string().trim(), secret: z.string() }),
      }),
    });
    expect(upd(p, {
      profile: {
        name: '  Alice  ',
        bio: deleteField(),
        meta: { title: '  Eng  ', secret: deleteField() },
      },
    })).toEqual({
      profile: {
        name: 'Alice',
        bio: deleteField(),
        role: 'member',
        meta: { title: 'Eng', secret: deleteField() },
      },
    });
  });

  it('Round 2: unknownUpdatePath error preserves literal dotted key path in merge mode', () => {
    const p = only({ 'a.b': z.number() }, { unknownUpdatePath: 'error' });
    try {
      p.toFirestoreSet({ 'a.b': 1 }, setContext, { merge: true });
      expect.unreachable('Expected SchemaValidationError');
    } catch (error) {
      expect(error).toBeInstanceOf(SchemaValidationError);
      expect((error as SchemaValidationError).issues[0]?.path).toEqual(['a.b']);
    }
  });

  it('Round 2: applyWriteTransforms skips inherited intermediate properties via Object.hasOwn in writePath', () => {
    const p = createConverterPipeline({
      timestamps: false,
      transforms: { 'toString.sub': { write: (v: string) => v } },
    });
    expect(p.toFirestoreUpdate({ name: 'Ada' }, updateContext)).toEqual({ name: 'Ada' });
  });

  it('Round 3 P1: transformSurvivingSiblings handles direct sentinel siblings of deleteField()', () => {
    const p = only({
      profile: z.object({
        visits: z.number().int().min(0),
        bio: z.string(),
        updatedAt: z.date(),
        tags: z.array(z.string()),
      }),
    });
    const inc = increment(1);
    const ts = serverTimestamp();
    const union = arrayUnion('a');
    const out = upd(p, {
      profile: { bio: deleteField(), visits: inc, updatedAt: ts, tags: union },
    });
    const profile = out.profile as Record<string, unknown>;
    expect(profile.visits).toBe(inc);
    expect(profile.updatedAt).toBe(ts);
    expect(profile.tags).toBe(union);

    expect(() => upd(p, { profile: { bio: deleteField(), visits: increment(0.5) } })).toThrow(SchemaValidationError);
    try {
      upd(p, { profile: { bio: deleteField(), visits: increment(NaN) } });
      expect.unreachable('Expected SchemaValidationError');
    } catch (error) {
      expect(error).toBeInstanceOf(SchemaValidationError);
      expect((error as SchemaValidationError).issues[0]?.path).toEqual(['profile', 'visits']);
    }
  });

  it('Round 3 P1: merge mode with parent + child schema enforces unknownUpdatePath error and strip', () => {
    const parent = z.object({ bio: z.string(), age: z.number().min(18) });
    const errPipeline = only({ profile: parent, 'profile.bio': z.string().trim() }, { unknownUpdatePath: 'error' });
    expect(() => errPipeline.toFirestoreSet({ profile: { bio: '  hi  ', hacker: 123 } }, setContext, { merge: true }))
      .toThrow(/Unknown update path: profile\.hacker/);
    expect(errPipeline.toFirestoreSet({ profile: { bio: '  hi  ', age: 25 } }, setContext, { merge: true }))
      .toEqual({ profile: { bio: 'hi', age: 25 } });

    const stripPipeline = only({ profile: parent, 'profile.bio': z.string().trim() }, { unknownUpdatePath: 'strip' });
    expect(stripPipeline.toFirestoreSet({ profile: { bio: '  hi  ', hacker: 123 } }, setContext, { merge: true }))
      .toEqual({ profile: { bio: 'hi' } });
    expect(stripPipeline.toFirestoreSet({ profile: { hacker: 123 } }, setContext, { merge: true }))
      .toEqual({});
  });

  it('Round 3 P1: prepareSetWrite handles empty remaining mergeFields cleanly', async () => {
    const adapter = createMemoryAdapter();
    const model = defineModel({
      name: 'docs',
      schema: z.object({ title: z.string(), meta: z.object({ createdBy: z.string(), tag: z.string() }) }),
      immutableFields: ['meta.createdBy'],
      timestamps: false,
    });
    const doc = model.collection(adapter).doc('d1');
    await adapter.setDocument('docs/d1', { title: 'keep', meta: { createdBy: 'alice', tag: 'v1' } });
    await doc.set({ title: 'unmasked', meta: { tag: 'v2' } } as never, { mergeFields: ['meta'] });
    expect((await adapter.getDocument('docs/d1')).data()).toEqual({
      title: 'keep',
      meta: { createdBy: 'alice', tag: 'v1' },
    });
  });

  it('Round 3 P2: transformSurvivingSiblings strips unknown keys for stripping schemas and keeps strict rejection', () => {
    const stripping = only({ profile: z.object({ bio: z.string(), city: z.string().trim() }) });
    expect(upd(stripping, { profile: { bio: deleteField(), city: '  Seoul  ', extra: 'drop' } }))
      .toEqual({ profile: { bio: deleteField(), city: 'Seoul' } });

    const loose = only({ profile: z.looseObject({ bio: z.string(), city: z.string().trim() }) });
    expect(upd(loose, { profile: { bio: deleteField(), city: '  Seoul  ', extra: 'keep' } }))
      .toEqual({ profile: { bio: deleteField(), city: 'Seoul', extra: 'keep' } });

    const strict = only({ profile: z.strictObject({ bio: z.string(), city: z.string().trim() }) });
    expect(() => upd(strict, { profile: { bio: deleteField(), city: '  Seoul  ', extra: 'bad' } }))
      .toThrow(SchemaValidationError);
  });

  it('Round 4 P0: preserves Zod strictObject/unrecognized_keys and object-level .refine() in merge mode with parent+child', () => {
    const strictPipeline = only({
      profile: z.strictObject({ name: z.string(), bio: z.string() }),
      'profile.name': z.string().trim(),
    });
    expect(() => strictPipeline.toFirestoreSet(
      { profile: { name: '  Ada  ', extra: 'ILLEGAL' } },
      setContext,
      { merge: true },
    )).toThrow(SchemaValidationError);
    expect(() => strictPipeline.toFirestoreSet(
      { profile: { name: '  Ada  ', bio: deleteField(), extra: 'ILLEGAL' } },
      setContext,
      { merge: true },
    )).toThrow(SchemaValidationError);
    expect(strictPipeline.toFirestoreSet(
      { profile: { name: '  Ada  ' } },
      setContext,
      { merge: true },
    )).toEqual({ profile: { name: 'Ada' } });

    const refinedPipeline = only({
      range: z.object({ min: z.number(), max: z.number() }).refine(r => r.min <= r.max, 'min must be <= max'),
      'range.min': z.number(),
    });
    expect(() => refinedPipeline.toFirestoreSet(
      { range: { min: 10, max: 5 } },
      setContext,
      { merge: true },
    )).toThrow(SchemaValidationError);
    expect(refinedPipeline.toFirestoreSet(
      { range: { min: 1, max: 5 } },
      setContext,
      { merge: true },
    )).toEqual({ range: { min: 1, max: 5 } });
    // Partial merge missing sibling still allowed when refine cannot run due to missing required sibling.
    expect(refinedPipeline.toFirestoreSet(
      { range: { min: 10 } },
      setContext,
      { merge: true },
    )).toEqual({ range: { min: 10 } });
  });

  it('Round 4 P0: preserves grandchild fieldSchema outputs under parent schema in merge mode', () => {
    const p = only({
      meta: z.object({ nested: z.object({ y: z.string().trim() }) }),
      'meta.nested.x': z.string().trim(),
    });
    expect(p.toFirestoreSet(
      { meta: { nested: { x: '  keep-me  ', y: '  ok  ', stripped: 'drop' } } },
      setContext,
      { merge: true },
    )).toEqual({
      meta: { nested: { x: 'keep-me', y: 'ok' } },
    });
  });

  it('Round 4 P1: honors parent schema stripping in merge mode when unknownUpdatePath is allow', () => {
    const p = only({
      profile: z.object({ bio: z.string(), age: z.number() }),
      'profile.bio': z.string().trim(),
    });
    expect(p.toFirestoreSet(
      { profile: { bio: '  hi  ', age: 30, extra: 'SHOULD_BE_STRIPPED' } },
      setContext,
      { merge: true },
    )).toEqual({ profile: { bio: 'hi', age: 30 } });
  });

  it('Round 4 P1: avoids double-transforming child/grandchild outputs on deleteField() fallback in merge mode', () => {
    const p = only({
      profile: z.object({
        bio: z.string(),
        name: z.string().transform(s => `${s}!`),
        meta: z.object({ tag: z.string().transform(s => `${s}#`) }),
      }),
      'profile.name': z.string().transform(s => `${s}!`),
      'profile.meta.tag': z.string().transform(s => `${s}#`),
    });
    expect(p.toFirestoreSet(
      { profile: { bio: deleteField(), name: 'hi', meta: { tag: 'v1' } } },
      setContext,
      { merge: true },
    )).toEqual({ profile: { bio: deleteField(), name: 'hi!', meta: { tag: 'v1#' } } });
  });

  it('Round 4 P1: applyWriteTransforms preserves nested dotted transforms when parent key runs later', () => {
    const p = createConverterPipeline({
      timestamps: false,
      transforms: {
        'a.b': { write: (v: number) => v * 10 },
        a: { write: (v: { b: number }) => ({ ...v, seen: v.b }) },
      },
    });
    expect(p.toFirestoreUpdate({ a: { b: 2 } }, updateContext)).toEqual({ a: { b: 20, seen: 20 } });
  });

  it('Round 5 P2: prepareSetWrite stamps the server updatedAt like update() even when updatedAt is immutable', async () => {
    const adapter = createMemoryAdapter();
    const model = defineModel({
      name: 'immutableUpdated',
      schema: z.object({ title: z.string(), updatedAt: z.any().optional() }),
      immutableFields: ['updatedAt'],
      timestamps: true,
    });
    const doc = model.collection(adapter).doc('d1');
    await adapter.setDocument('immutableUpdated/d1', { title: 'old', updatedAt: 'original' });
    await doc.set({ title: 'new', updatedAt: 'attempt' } as never, { mergeFields: ['title', 'updatedAt'] });
    expect((await adapter.getDocument('immutableUpdated/d1')).data()).toEqual({
      title: 'new',
      updatedAt: expect.any(MemoryTimestamp),
    });
  });
});
