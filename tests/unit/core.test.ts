import { describe, expect, expectTypeOf, it } from 'vitest';
import { z } from 'zod';
import { createMemoryAdapter, defineModel, DocumentNotFoundError, increment, MemoryTimestamp, transaction } from '../../src/index';
import {
  createModelSchemas, dateOrTimestampSchema, fieldValueSchema, timestampSchema, withFieldValueSchema,
} from '../../src/zod/index';

const base = z.object({ score: z.number() });
const entries = defineModel({
  name: 'entries',
  schemas: createModelSchemas({
    base,
    get: base.extend({ id: z.string(), parent: z.string().optional() }),
    set: z.object({ score: z.coerce.number<string>() }),
  }),
  readFilters: [(data, { parentId }) => ({ ...data, parent: parentId })],
  timestamps: { archivedAtField: 'removedAt' },
});
const parents = defineModel({ name: 'parents', schemas: { base }, subcollections: { items: entries } });

describe('ODM core', () => {
  it('derives read context for each collection group snapshot and keeps query branches independent', async () => {
    const adapter = createMemoryAdapter();
    const first = parents.collection(adapter).doc('p1').subcollection('items');
    const second = parents.collection(adapter).doc('p2').subcollection('items');
    expectTypeOf(first.model).toEqualTypeOf(entries);
    expectTypeOf(first.create).parameter(0).toEqualTypeOf<{ score: string }>();
    expect(first.path).toBe('parents/p1/entries');

    const created = await first.create({ score: '2' });
    expect(created.id).toHaveLength(20);
    expect(created.parentId).toBe('p1');
    expect(await created.getRaw()).toMatchObject({ score: 2, parentalId: 'p1' });
    expect(await created.getOrThrow()).toEqual({ score: 2, id: created.id, parent: 'p1' });
    await second.create({ score: '3' }, 'other');

    const query = entries.collectionGroup(adapter).orderBy('score');
    expect(await query.startAfter(2).endAt(3).first()).toEqual({ score: 3, id: 'other', parent: 'p2' });
    expect(await query.limitToLast(1).get()).toHaveLength(1);
    expect(await query.get()).toHaveLength(2);
    expect(await query.getRaw()).toEqual([
      expect.objectContaining({ parentalId: 'p1' }),
      expect.objectContaining({ parentalId: 'p2' }),
    ]);
    expect(entries.isBase({ score: 2 })).toBe(true);
    expect(entries.isGet({ score: 2 })).toBe(false);
    expect(entries.isSet({ score: '2' })).toBe(true);
  });

  it('preserves both documents when restore encounters an existing target', async () => {
    const adapter = createMemoryAdapter();
    const collection = parents.collection(adapter).doc('p1').subcollection('items');
    const doc = await collection.create({ score: '2' }, 'id');
    const archive = doc.archiveCollection();
    expect(archive.path).toBe(collection.archiveCollection().path);
    expect(archive.path).toBe('parents/p1/archived_entries');

    await doc.archive();
    expect(await doc.exists()).toBe(false);
    expect(await archive.get('id')).toMatchObject({ score: 2, removedAt: expect.any(MemoryTimestamp) });
    expect(await archive.getAll()).toEqual([await archive.getRaw('id')]);
    await expect(doc.archive()).rejects.toMatchObject({ name: 'DocumentNotFoundError', path: doc.path, id: doc.id });

    await doc.create({ score: '3' });
    await expect(archive.restore('id', collection)).rejects.toThrow();
    expect(await archive.get('id')).toBeDefined();
    expect(await doc.get()).toMatchObject({ score: 3 });

    await doc.delete();
    const restored = await archive.restore('id', collection);
    expect(await restored.get()).toMatchObject({ score: 2, parent: 'p1' });
    expect(await restored.getRaw()).not.toHaveProperty('removedAt');
    await expect(archive.restore('id', collection)).rejects.toBeInstanceOf(DocumentNotFoundError);
  });

  it('uses model converters for typed transactions and batches', async () => {
    const adapter = createMemoryAdapter();
    const collection = defineModel({ name: 'scores', schemas: { base } }).collection(adapter);
    const doc = collection.doc('id');
    const missing = collection.doc('missing');

    const batch = transaction.batch(adapter);
    batch.create(doc, { score: 1 });
    batch.set(doc, { score: increment(2) }, { merge: true });
    await batch.commit();
    await expect(missing.getOrThrow()).rejects.toBeInstanceOf(DocumentNotFoundError);

    const score = await transaction.run(adapter, async tx => {
      expect(await tx.getRaw(missing)).toBeUndefined();
      const data = await tx.get(doc);
      tx.update(doc, { score: increment(4) });
      return data?.score;
    });
    expect(score).toBe(3);
    expect(await doc.get()).toEqual({ id: 'id', score: 7 });

    await transaction.run(adapter, tx => tx.archive(doc));
    expect(await doc.exists()).toBe(false);
    expect(await collection.archiveCollection().get('id')).toMatchObject({ score: 7 });
  });
});

describe('Zod helpers', () => {
  it('validates dates, timestamp-like values, and ODM sentinels', () => {
    const timestamp = MemoryTimestamp.now();
    const sentinel = increment(2);
    expect(timestampSchema().parse(timestamp)).toBe(timestamp);
    expect(timestampSchema().safeParse({ seconds: 1, nanoseconds: 0 }).success).toBe(false);
    expect(dateOrTimestampSchema().parse(timestamp.toDate())).toEqual(timestamp.toDate());
    expect(fieldValueSchema().parse(sentinel)).toBe(sentinel);
    expect(fieldValueSchema().safeParse({ __odmFieldValue: 'increment' }).success).toBe(false);
    expect(withFieldValueSchema(z.number()).parse(2)).toBe(2);
    expect(withFieldValueSchema(z.number()).parse(sentinel)).toBe(sentinel);
  });
});
