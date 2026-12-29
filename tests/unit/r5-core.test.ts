import { describe, expect, expectTypeOf, it, vi } from 'vitest';
import { z } from 'zod/v4';
import {
  arrayRemove, arrayUnion, createMemoryAdapter, defineModel, increment, OdmError, serverTimestamp,
} from '../../src/index';
import type { DotUpdateData, NumericFieldPath, PathValue, FieldPath } from '../../src/index';

const invalid = { code: 'invalid-argument' };

describe('r5 MemoryAdapter undefined handling', () => {
  it('rejects undefined values at every level by default', async () => {
    const adapter = createMemoryAdapter();
    await expect(adapter.createDocument('i/a', { x: undefined })).rejects.toMatchObject(invalid);
    await expect(adapter.createDocument('i/a', { m: { y: undefined } })).rejects.toMatchObject(invalid);
    await expect(adapter.createDocument('i/a', { l: [1, undefined] })).rejects.toMatchObject(invalid);
    await expect(adapter.setDocument('i/a', { x: undefined })).rejects.toMatchObject(invalid);
    await adapter.createDocument('i/a', { x: 1 });
    await expect(adapter.updateDocument('i/a', { x: undefined })).rejects.toMatchObject(invalid);
    await expect(adapter.updateDocument('i/a', { 'm.z': { q: undefined } })).rejects.toMatchObject(invalid);
    expect((await adapter.getDocument('i/a')).data()).toEqual({ x: 1 });
    const batch = adapter.createBatch();
    batch.create('i/b', { x: undefined });
    await expect(batch.commit()).rejects.toMatchObject(invalid);
  });

  it('omits undefined properties only with ignoreUndefinedProperties', async () => {
    const adapter = createMemoryAdapter({ ignoreUndefinedProperties: true });
    await adapter.createDocument('i/a', { x: undefined, m: { y: undefined, z: 1 } });
    expect((await adapter.getDocument('i/a')).data()).toEqual({ m: { z: 1 } });
    await expect(adapter.createDocument('i/b', { l: [undefined] })).rejects.toMatchObject(invalid);
  });
});

describe('r5 MemoryAdapter direct-call validation', () => {
  it('maps dotted mergeFields to nested paths', async () => {
    const adapter = createMemoryAdapter();
    await adapter.createDocument('i/a', { a: { b: 1, c: 2 } });
    await adapter.setDocument('i/a', { a: { b: 9 } }, { mergeFields: ['a.b'] });
    expect((await adapter.getDocument('i/a')).data()).toEqual({ a: { b: 9, c: 2 } });
    await expect(adapter.setDocument('i/a', { 'a.b': 5 }, { mergeFields: ['a.b'] })).rejects.toBeInstanceOf(OdmError);
  });

  it('rejects conflicting update paths', async () => {
    const adapter = createMemoryAdapter();
    await adapter.createDocument('i/a', {});
    await expect(adapter.updateDocument('i/a', { a: { c: 1 }, 'a.b': 2 })).rejects.toMatchObject(invalid);
  });

  it('rejects circular and nested-sentinel array transform arguments', async () => {
    const adapter = createMemoryAdapter();
    await adapter.createDocument('i/a', { l: [] });
    const circular: unknown[] = [];
    circular.push(circular);
    await expect(adapter.updateDocument('i/a', { l: arrayRemove(circular) })).rejects.toThrow();
    await expect(adapter.updateDocument('i/a', { l: arrayUnion(circular) })).rejects.toThrow();
    await expect(adapter.updateDocument('i/a', { l: arrayUnion({ t: serverTimestamp() }) })).rejects.toMatchObject(invalid);
    await expect(adapter.updateDocument('i/a', { l: arrayRemove([increment(1)]) })).rejects.toMatchObject(invalid);
    await adapter.updateDocument('i/a', { l: arrayUnion(1) });
    expect((await adapter.getDocument('i/a')).data()).toEqual({ l: [1] });
  });
});

describe('r5 model options', () => {
  const schemas = { base: z.object({ name: z.string() }) };

  it('uses the custom createdAtField as the default immutable field in extend', async () => {
    const base = defineModel({ name: 'm', schemas, timestamps: { createdAtField: 'born' } });
    const ext = base.extend({ immutableFields: ['name'] });
    const adapter = createMemoryAdapter();
    const col = ext.collection(adapter);
    await col.doc('1').create({ name: 'a' });
    const before = (await adapter.getDocument('m/1')).data()?.born;
    await col.doc('1').update({ born: serverTimestamp() } as never);
    expect((await adapter.getDocument('m/1')).data()?.born).toEqual(before);
    const off = defineModel({ name: 'n', schemas, timestamps: false }).extend({ immutableFields: ['name'] });
    expect(off.options.immutableFields).toEqual(['name']);
  });

  it('keeps custom timestamp field names when extend disables timestamps', () => {
    const base = defineModel({ name: 'm', schemas, timestamps: { createdAtField: 'born', updatedAtField: 'mod' } });
    const ext = base.extend({ timestamps: { enabled: false } });
    expect(ext.options.timestamps).toMatchObject({ createdAtField: 'born', updatedAtField: 'mod', enabled: false });
  });

  it('archive restore tolerates undefined createdAt in archived data', async () => {
    const adapter = createMemoryAdapter();
    const M = defineModel({ name: 'm', schemas, archive: 'm_archive' });
    const col = M.collection(adapter);
    await col.doc('1').create({ name: 'a' });
    await col.doc('1').archive();
    const archive = M.archiveCollection(adapter);
    await expect(archive.restore('1', col)).resolves.toBeDefined();
  });
});

describe('r5 set(mergeFields) vs update() updatedAt', () => {
  it('stamps updatedAt in both even when it is immutable', async () => {
    const M = defineModel({
      name: 'm', schemas: { base: z.object({ name: z.string() }) }, immutableFields: ['updatedAt'],
    });
    const adapter = createMemoryAdapter();
    const col = M.collection(adapter);
    await col.doc('1').create({ name: 'a' });
    const t0 = (await adapter.getDocument('m/1')).data()?.updatedAt;
    await new Promise(resolve => setTimeout(resolve, 5));
    await col.doc('1').update({ name: 'b' });
    const t1 = (await adapter.getDocument('m/1')).data()?.updatedAt;
    await new Promise(resolve => setTimeout(resolve, 5));
    await col.doc('1').set({ name: 'c' }, { mergeFields: ['name'] });
    const t2 = (await adapter.getDocument('m/1')).data()?.updatedAt;
    expect(t1).not.toEqual(t0);
    expect(t2).not.toEqual(t1);
  });
});

describe('r5 WebAdapter limit(0)', () => {
  it('returns [] without calling the SDK limit', async () => {
    vi.resetModules();
    const getDocs = vi.fn(async () => ({ docs: [] }));
    const limit = vi.fn();
    vi.doMock('firebase/firestore', async importOriginal => ({
      ...await importOriginal<object>(), getDocs, limit, limitToLast: limit,
      collection: () => ({}), query: () => ({}),
    }));
    const { createWebAdapter } = await import('../../src/adapters/web');
    const adapter = createWebAdapter({} as never);
    await expect(adapter.queryCollection('items', [{ type: 'limit', count: 0 }])).resolves.toEqual([]);
    await expect(adapter.queryCollection('items', [{ type: 'orderBy', field: 'a', direction: 'asc' }, { type: 'limitToLast', count: 0 }])).resolves.toEqual([]);
    expect(getDocs).not.toHaveBeenCalled();
    vi.doUnmock('firebase/firestore');
  });
});

describe('r5 field path types', () => {
  type RecObj = { meta: Record<string, { score: number; label: string }>; n: number };
  type UnionObj = { unionObj: { kind: 'a'; x: string } | { kind: 'b'; y: number } };

  it('handles index-signature maps', () => {
    expectTypeOf<'meta.k.score'>().toExtend<FieldPath<RecObj>>();
    expectTypeOf<PathValue<RecObj, 'meta.k.score'>>().toEqualTypeOf<number>();
    expectTypeOf<PathValue<RecObj, 'meta.k.label'>>().toEqualTypeOf<string>();
    expectTypeOf<'meta.k.score'>().toExtend<NumericFieldPath<RecObj>>();
    expectTypeOf<'n'>().toExtend<NumericFieldPath<RecObj>>();
    expectTypeOf<'meta.k.label'>().not.toExtend<NumericFieldPath<RecObj>>();
    const ok: DotUpdateData<RecObj> = { 'meta.k.score': increment(1) };
    void ok;
    // @ts-expect-error label is not numeric
    const bad: DotUpdateData<RecObj> = { 'meta.k.label': increment(1) };
    void bad;
  });

  it('narrows union branches', () => {
    expectTypeOf<PathValue<UnionObj, 'unionObj.x'>>().toEqualTypeOf<string>();
    expectTypeOf<PathValue<UnionObj, 'unionObj.y'>>().toEqualTypeOf<number>();
    expectTypeOf<PathValue<UnionObj, 'unionObj.kind'>>().toEqualTypeOf<'a' | 'b'>();
    expectTypeOf<PathValue<UnionObj, 'unionObj.nope'>>().toEqualTypeOf<unknown>();
  });

  it('keeps optional property typing intact for field values', () => {
    type Doc = { a: string; b?: number; c: { d?: string } };
    const update: DotUpdateData<Doc> = { 'c.d': 'x', b: increment(1) };
    void update;
    // @ts-expect-error undefined is not a valid value
    const bad: DotUpdateData<Doc> = { a: undefined };
    void bad;
  });
});
