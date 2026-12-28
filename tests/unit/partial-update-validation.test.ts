import { describe, expect, it } from 'vitest';
import { z } from 'zod/v4';
import {
  arrayRemove, arrayUnion, createConverterPipeline, createMemoryAdapter, defineModel, deleteField, increment,
  SchemaValidationError, serverTimestamp, transaction,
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

    it('increment() passes against int and min(1) via fallback operands', () => {
      const pipeline = make();
      expect(pipeline.toFirestoreUpdate({ 'profile.visits': increment(-1) }, updateContext)).toBeDefined();
      expect(() => pipeline.toFirestoreUpdate({ 'profile.visits': increment(0.5) }, updateContext)).not.toThrow();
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
    const out2 = nested.toFirestoreUpdate(JSON.parse('{"a":{"drop":1,"__proto__":{"x":1}}}'), updateContext);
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

  it('#13 empty nested map follows unknownUpdatePath', () => {
    const child = { 'profile.visits': z.number() };
    expect(() => upd(only(child, { unknownUpdatePath: 'error' }), { profile: {} })).toThrow(/Unknown update path: profile/);
    expect(upd(only(child, { unknownUpdatePath: 'strip' }), { profile: {}, other: 1 })).toEqual({});
    expect(upd(only(child), { profile: {} })).toEqual({ profile: {} });
  });
});
