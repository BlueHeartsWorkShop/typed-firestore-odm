import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  createMemoryAdapter,
  defineModel,
  InvalidTransitionError,
  vectorValue,
} from '../../src';

describe('core mutation hardening: collection.ts & document.ts', () => {
  it('validates computeKey edge cases for array and template composite keys', async () => {
    const adapter = createMemoryAdapter();

    const NoKey = defineModel({
      name: 'no_key',
      schema: z.object({ title: z.string() }),
    });
    expect(() => NoKey.collection(adapter).docByKey({ a: '1' }))
      .toThrow('Model "no_key" does not declare a composite key');

    const EmptyKey = defineModel({
      name: 'empty_key',
      key: [],
      schema: z.object({ a: z.string() }),
    });
    expect(() => EmptyKey.collection(adapter).docByKey({ a: '1' }))
      .toThrow(RangeError);

    const ArrayKey = defineModel({
      name: 'array_key',
      key: ['tenantId', 'seq'],
      schema: z.object({ tenantId: z.string(), seq: z.number() }),
    });
    const arrayCol = ArrayKey.collection(adapter);
    expect(arrayCol.docByKey({ tenantId: 't1', seq: 7 }).id).toBe('t1:7');
    expect(() => arrayCol.docByKey({ tenantId: null as unknown as string, seq: 1 })).toThrow(TypeError);
    expect(() => arrayCol.docByKey({ tenantId: 't1', seq: Number.POSITIVE_INFINITY })).toThrow(TypeError);
    expect(() => arrayCol.docByKey({ tenantId: 't1', seq: Number.NaN })).toThrow(TypeError);
    expect(() => arrayCol.docByKey({ tenantId: '', seq: 1 })).toThrow(TypeError);
    expect(() => arrayCol.docByKey({ tenantId: 'a:b', seq: 1 })).toThrow('":" delimiter');

    const SingleArrayKey = defineModel({
      name: 'single_array_key',
      key: ['slug'],
      schema: z.object({ slug: z.string() }),
    });
    expect(SingleArrayKey.collection(adapter).docByKey({ slug: 'a:b' }).id).toBe('a:b');

    const TemplateKey = defineModel({
      name: 'template_key',
      key: '${org}_${code}',
      schema: z.object({ org: z.string(), code: z.number() }),
    });
    const tplCol = TemplateKey.collection(adapter);
    expect(tplCol.docByKey({ org: 'acme', code: 42 }).id).toBe('acme_42');
    expect(() => tplCol.docByKey({ org: undefined as unknown as string, code: 1 })).toThrow(TypeError);
    expect(() => tplCol.docByKey({ org: 'acme', code: Number.NaN })).toThrow(TypeError);
    expect(() => tplCol.docByKey({ org: '', code: 1 })).toThrow(TypeError);
  });

  it('covers collection query delegators, getMany empty/softDelete, and vector search', async () => {
    const adapter = createMemoryAdapter();
    const Item = defineModel({
      name: 'items',
      softDelete: true,
      schema: z.object({
        name: z.string(),
        price: z.number(),
        embedding: z.any().optional(),
      }),
    });
    const col = Item.collection(adapter);
    expect(await col.getMany([])).toEqual([]);

    const d1 = await col.create({ name: 'A', price: 10, embedding: vectorValue([1, 0]) as unknown as number[] }, 'i1');
    const d2 = await col.create({ name: 'B', price: 20, embedding: vectorValue([0, 1]) as unknown as number[] }, 'i2');
    await d2.softDelete();

    const active = await col.getMany(['i1', 'i2', 'missing']);
    expect(active.map(x => x?.id)).toEqual(['i1', undefined, undefined]);
    const withDeleted = await col.getMany(['i1', 'i2'], { includeDeleted: true });
    expect(withDeleted.map(x => x?.id)).toEqual(['i1', 'i2']);

    await d2.restore();
    expect((await d2.get())?.name).toBe('B');

    expect(await col.count()).toBe(2);
    expect(await col.sum('price')).toBe(30);
    expect(await col.average('price')).toBe(15);
    const agg = await col.aggregate({ total: { type: 'sum', field: 'price' }, n: { type: 'count' } });
    expect(agg).toEqual({ total: 30, n: 2 });

    const page = await col.paginate({ pageSize: 1 });
    expect(page.items).toHaveLength(1);

    const streamed: string[] = [];
    for await (const row of col.stream({ pageSize: 1 })) {
      streamed.push(row.id);
    }
    expect(streamed.sort()).toEqual(['i1', 'i2']);

    const nearest = await col.findNearest('embedding', [1, 0], {
      limit: 1,
      distanceMeasure: 'COSINE',
    });
    expect(nearest).toHaveLength(1);
    expect(nearest[0]?.id).toBe(d1.id);
  });

  it('covers document.ts transition edge cases, merge expectedVersion, sub caching, and unknown subcollection', async () => {
    const adapter = createMemoryAdapter();
    const Note = defineModel({
      name: 'notes',
      schema: z.object({ text: z.string() }),
    });
    const Ticket = defineModel({
      name: 'tickets',
      optimisticLock: true,
      transitions: {
        status: {
          open: ['closed'],
          closed: [],
        },
      },
      subcollections: {
        notes: Note,
      },
      schema: z.object({
        status: z.string(),
        title: z.string(),
        _rev: z.number().optional(),
      }),
    });
    const col = Ticket.collection(adapter);
    const doc = await col.create({ status: 'open', title: 'Bug' }, 't1');

    // sub accessor caches per instance
    const notes1 = doc.sub.notes;
    const notes2 = doc.sub.notes;
    expect(notes1).toBe(notes2);

    // Unknown or inherited prototype key throws TypeError
    expect(() => doc.subcollection('__proto__' as never)).toThrow(TypeError);
    expect(() => doc.subcollection('missing' as never)).toThrow(TypeError);

    // merge() without expectedVersion and with expectedVersion
    await doc.merge({ title: 'Bug v2' });
    const afterMerge = await doc.get();
    expect(afterMerge?.title).toBe('Bug v2');
    expect(afterMerge?._rev).toBe(2);

    await doc.merge({ title: 'Bug v3' }, { expectedVersion: 2 });
    expect((await doc.get())?._rev).toBe(3);

    // transition() with valid lockField increments _rev
    await doc.transition('status', 'closed', { title: 'Resolved' });
    const closed = await doc.get();
    expect(closed?.status).toBe('closed');
    expect(closed?.title).toBe('Resolved');
    expect(closed?._rev).toBe(4);

    // transition() from terminal state throws InvalidTransitionError
    await expect(doc.transition('status', 'open')).rejects.toBeInstanceOf(InvalidTransitionError);

    // transition() when current value in raw storage is non-string or unknown
    await adapter.setDocument(doc.path, { status: 123, title: 'Corrupt', _rev: 'bad' });
    await expect(doc.transition('status', 'closed')).rejects.toBeInstanceOf(InvalidTransitionError);
  });
});
