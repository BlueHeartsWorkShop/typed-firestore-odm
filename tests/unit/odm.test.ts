import * as v from 'valibot';
import { afterEach, describe, expect, expectTypeOf, it, vi } from 'vitest';
import { z } from 'zod/v4';
import {
  arrayRemove, arrayUnion, createMemoryAdapter, defineModel, deleteField, DocumentNotFoundError, increment,
  MemoryTimestamp, SchemaValidationError, serverTimestamp, transaction,
} from '../../src/index';
import type {
  ArrayRemoveSentinel, ArrayUnionSentinel, Collection, DeleteFieldSentinel, Document, IncrementSentinel,
  ModelCreateInput, ModelGetData, ModelUpdateInput, PartialWithFieldValue, ServerTimestampSentinel, WithFieldValue,
} from '../../src/index';

const zodUser = z.object({
  name: z.string().trim().min(1),
  score: z.number(),
  tags: z.array(z.string()),
  profile: z.object({ city: z.string(), visits: z.number() }),
  note: z.string().optional(),
});
const valibotUser = v.object({
  name: v.pipe(v.string(), v.trim(), v.nonEmpty()),
  score: v.number(),
  tags: v.array(v.string()),
  profile: v.object({ city: v.string(), visits: v.number() }),
  note: v.optional(v.string()),
});
const zodPost = z.object({ title: z.string(), rank: z.number() });
const valibotPost = v.object({ title: v.string(), rank: v.number() });
const userInput = { name: ' Ada ', score: 2, tags: ['keep', 'old'], profile: { city: 'Seoul', visits: 1 } };

function setup(vendor: 'Zod v4' | 'Valibot') {
  const useZod = vendor === 'Zod v4';
  const adapter = createMemoryAdapter();
  const comments = defineModel({
    name: 'comments',
    schemas: useZod ? { base: z.object({ text: z.string() }) } : { base: v.object({ text: v.string() }) },
  });
  const posts = defineModel({
    name: 'posts',
    schemas: useZod
      ? { base: zodPost, get: zodPost.extend({ id: z.string(), parent: z.string() }) }
      : { base: valibotPost, get: v.object({ ...valibotPost.entries, id: v.string(), parent: v.string() }) },
    readFilters: [(data, { parentId }) => ({ ...data, parent: parentId })],
    subcollections: { comments },
  });
  const users = defineModel({
    name: 'users',
    schemas: useZod
      ? {
          base: zodUser,
          set: zodUser,
          get: zodUser.extend({ id: z.string(), name: z.string().transform(name => name.length) }),
        }
      : {
          base: valibotUser,
          set: valibotUser,
          get: v.object({
            ...valibotUser.entries,
            id: v.string(),
            name: v.pipe(v.string(), v.transform(name => name.length)),
          }),
        },
    subcollections: { posts },
  });

  return { adapter, users, posts, comments, collection: users.collection(adapter) };
}

afterEach(() => vi.useRealTimers());

describe.each(['Zod v4', 'Valibot'] as const)('ODM lifecycle with %s', vendor => {
  it('creates and reads documents with schema conversion and reports missing documents', async () => {
    const { collection } = setup(vendor);
    const doc = collection.doc('ada');

    expect(doc.path).toBe('users/ada');
    expect(doc.parentId).toBeUndefined();
    expect(await doc.exists()).toBe(false);
    expect(await doc.get()).toBeUndefined();
    expect(await doc.getRaw()).toBeUndefined();
    const missing = doc.getOrThrow();
    await expect(missing).rejects.toBeInstanceOf(DocumentNotFoundError);
    await expect(missing).rejects.toMatchObject({
      name: 'DocumentNotFoundError', id: 'ada', path: 'users/ada', message: 'Document not found: users/ada',
    });

    await expect(doc.create({ ...userInput, name: ' ' })).rejects.toBeInstanceOf(SchemaValidationError);
    expect(await doc.exists()).toBe(false);
    await doc.create(userInput);
    await expect(doc.create({ ...userInput, score: 99 })).rejects.toThrow('Document already exists: users/ada');

    expect(await doc.exists()).toBe(true);
    expect(await doc.getRaw()).toEqual({
      ...userInput, name: 'Ada', createdAt: expect.any(MemoryTimestamp), updatedAt: expect.any(MemoryTimestamp),
    });
    const expected = { ...userInput, id: 'ada', name: 3 };
    expect(await doc.get()).toEqual(expected);
    expect(await doc.getOrThrow()).toEqual(expected);
    expect(await collection.getAll()).toEqual([expected]);
  });

  it('exposes legacy documents through raw reads and rejects them through typed reads', async () => {
    const { adapter, collection } = setup(vendor);
    const doc = collection.doc('legacy');
    const legacy = { ...userInput, score: 'unknown' };
    await adapter.createDocument(doc.path, legacy);

    expect(await doc.exists()).toBe(true);
    expect(await doc.getRaw()).toEqual(legacy);
    await expect(doc.get()).rejects.toBeInstanceOf(SchemaValidationError);
    await expect(collection.getAll()).rejects.toBeInstanceOf(SchemaValidationError);
  });

  it('overwrites, merges and updates a document, resolving transforms in storage', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const { collection } = setup(vendor);
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    const doc = await collection.create({ ...userInput, note: 'discard on overwrite' }, 'ada');
    await doc.set({ ...userInput, name: ' Grace ', score: 10 });
    expect(await doc.getRaw()).toEqual({
      ...userInput, name: 'Grace', score: 10, updatedAt: MemoryTimestamp.now(),
    });

    await doc.set({ profile: { visits: increment(2) }, note: 'temporary' }, { merge: true });
    expect(await doc.get()).toEqual({
      ...userInput, id: 'ada', name: 5, score: 10, profile: { city: 'Seoul', visits: 3 }, note: 'temporary',
    });

    vi.setSystemTime(new Date('2026-01-02T00:00:00Z'));
    await doc.update({
      score: increment(4),
      tags: arrayUnion('keep', 'new', 'new'),
      note: deleteField(),
      'profile.visits': increment(1),
      // lastVisit is outside the user schema to verify runtime pass-through of serverTimestamp() dot-paths.
      'profile.lastVisit': serverTimestamp(),
    } as Parameters<typeof doc.update>[0]);
    expect(await doc.getRaw()).toEqual({
      name: 'Grace', score: 14, tags: ['keep', 'old', 'new'],
      profile: { city: 'Seoul', visits: 4, lastVisit: MemoryTimestamp.now() },
      updatedAt: MemoryTimestamp.now(),
    });

    await doc.update({ tags: arrayRemove('old', 'missing') });
    expect(await doc.getOrThrow()).toMatchObject({ tags: ['keep', 'new'] });
    await doc.delete();
    expect(await doc.exists()).toBe(false);
    await expect(doc.update({ score: 1 })).rejects.toThrow('Document does not exist: users/ada');
    expect(await collection.getAll()).toEqual([]);
  });

  it('builds typed nested collection paths and injects the immediate parent at each level', async () => {
    const { collection } = setup(vendor);
    const user = await collection.create(userInput, 'ada');
    const posts = user.subcollection('posts');
    const post = await posts.create({ title: 'First', rank: 1 });
    const comments = post.subcollection('comments');
    const comment = await comments.create({ text: 'Hello' }, 'greeting');

    expect(posts.path).toBe('users/ada/posts');
    expect(posts.parentId).toBe(user.id);
    expect(post.id).toMatch(/^[A-Za-z0-9]{20}$/);
    expect(post.path).toBe(`users/ada/posts/${post.id}`);
    expect(post.parentId).toBe(user.id);
    expect(await post.getRaw()).toMatchObject({ parentalId: 'ada' });
    expect(await post.getOrThrow()).toEqual({ id: post.id, parent: 'ada', title: 'First', rank: 1 });

    expect(comments.path).toBe(`users/ada/posts/${post.id}/comments`);
    expect(comments.parentId).toBe(post.id);
    expect(comment.path).toBe(`users/ada/posts/${post.id}/comments/greeting`);
    expect(comment.parentId).toBe(post.id);
    expect(await comment.getRaw()).toMatchObject({ parentalId: post.id });
    expect(await comments.getAll()).toEqual([{ id: 'greeting', text: 'Hello' }]);
  });

  it('queries a collection group across parents with ordering, limits and inclusive and exclusive cursors', async () => {
    const { adapter, collection, posts } = setup(vendor);
    const ada = (await collection.create(userInput, 'ada')).subcollection('posts');
    const grace = (await collection.create(userInput, 'grace')).subcollection('posts');
    await ada.create({ title: 'A1', rank: 1 }, 'shared');
    const second = await grace.create({ title: 'G2', rank: 2 }, 'shared');
    await ada.create({ title: 'A3', rank: 3 }, 'third');
    await grace.create({ title: 'G4', rank: 4 }, 'fourth');
    // Read context must come from each snapshot path even when persisted metadata is stale.
    await adapter.updateDocument(second.path, { parentalId: 'stale' });

    const group = posts.collectionGroup(adapter);
    const low = { id: 'shared', parent: 'ada', title: 'A1', rank: 1 };
    const middle = { id: 'shared', parent: 'grace', title: 'G2', rank: 2 };
    const high = { id: 'third', parent: 'ada', title: 'A3', rank: 3 };
    const last = { id: 'fourth', parent: 'grace', title: 'G4', rank: 4 };
    expect(await group.getAll()).toHaveLength(4);
    const ordered = group.orderBy('rank');
    expect(await ordered.startAt(2).endBefore(4).get()).toEqual([middle, high]);
    expect(await ordered.startAfter(1).endAt(3).get()).toEqual([middle, high]);
    expect(await ordered.startAfter(4).first()).toBeUndefined();
    expect(await ordered.limitToLast(1).first()).toEqual(last);
    expect(await group.where('rank', '>=', 2).orderBy('rank', 'desc').limit(2).get()).toEqual([last, high]);
    expect(await ordered.get()).toEqual([low, middle, high, last]);
    const raw = await ordered.startAt(2).limit(1).getRaw();
    expect(raw).toEqual([expect.objectContaining({ parentalId: 'stale', rank: 2 })]);
    expect(raw[0]).not.toHaveProperty('parent');
    expect(await ada.where('rank', '>', 1).get()).toEqual([high]);
  });

  it('archives, queries, restores and purges documents while preserving creation metadata', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    const { adapter, collection, users } = setup(vendor);
    const first = await collection.create({ ...userInput, note: 'keep' }, 'ada');
    const second = await collection.create({ ...userInput, score: 7 }, 'grace');
    const createdAt = MemoryTimestamp.now();

    vi.setSystemTime(new Date('2026-01-02T00:00:00Z'));
    const archive = users.archiveCollection(adapter);
    expect(first.archiveCollection().path).toBe('archived_users');
    expect(archive.path).toBe(collection.archiveCollection().path);
    await first.archive();
    await archive.archiveDocument(second);
    const archivedAt = MemoryTimestamp.now();
    expect(await collection.getAll()).toEqual([]);
    const archivedFirst = { ...userInput, name: 'Ada', note: 'keep', createdAt, archivedAt, updatedAt: archivedAt };
    expect(await archive.get(first.id)).toEqual(archivedFirst);
    expect(await archive.getAll()).toHaveLength(2);
    expect(await archive.query().where('archivedAt', '==', archivedAt).orderBy('score', 'desc').limit(1).getRaw())
      .toEqual([{ ...userInput, name: 'Ada', score: 7, createdAt, archivedAt, updatedAt: archivedAt }]);

    vi.setSystemTime(new Date('2026-01-03T00:00:00Z'));
    const restored = await archive.restore(first.id, collection);
    expect(restored.path).toBe(first.path);
    expect(await restored.getRaw()).toStrictEqual({
      ...userInput, name: 'Ada', note: 'keep', createdAt, updatedAt: MemoryTimestamp.now(),
    });
    expect(await restored.getOrThrow()).toEqual({ ...userInput, name: 3, id: 'ada', note: 'keep' });
    expect(await archive.get(first.id)).toBeUndefined();
    await expect(archive.restore(first.id, collection)).rejects.toBeInstanceOf(DocumentNotFoundError);

    await archive.purge(second.id);
    expect(await second.exists()).toBe(false);
    expect(await archive.getAll()).toEqual([]);
  });

  it('uses typed and raw transactional reads for a read-modify-write', async () => {
    const { adapter, collection } = setup(vendor);
    const doc = await collection.create(userInput, 'ada');

    const previousScore = await transaction.run(adapter, async tx => {
      const data = await tx.get(doc);
      expect(data).toMatchObject({ id: 'ada', name: 3 });
      expect(await tx.getRaw(doc)).toMatchObject({ name: 'Ada' });
      expect(await tx.get(collection.doc('missing'))).toBeUndefined();
      if (data === undefined) throw new Error('Expected the seeded document');
      tx.update(doc, { score: data.score * 2 });
      return data.score;
    });

    expect(previousScore).toBe(2);
    expect(await doc.getOrThrow()).toMatchObject({ score: 4 });
  });

  it('rolls back a transaction callback that throws after queuing writes', async () => {
    const { adapter, collection } = setup(vendor);
    const doc = await collection.create(userInput, 'ada');
    const other = collection.doc('grace');
    const failure = new Error('cancel transaction');
    const before = adapter.dump();

    await expect(transaction.run(adapter, tx => {
      tx.update(doc, { score: 99 });
      tx.create(other, userInput);
      throw failure;
    })).rejects.toBe(failure);
    expect(adapter.dump()).toEqual(before);
  });

  it('moves a document atomically inside a transaction and keeps both sides on archive conflicts', async () => {
    const { adapter, collection } = setup(vendor);
    const doc = await collection.create(userInput, 'ada');
    const archive = doc.archiveCollection();

    await transaction.run(adapter, async tx => {
      await tx.archive(doc, archive);
      expect(await doc.exists()).toBe(true);
      expect(await archive.get(doc.id)).toBeUndefined();
    });
    expect(await doc.exists()).toBe(false);
    expect(await archive.get(doc.id)).toMatchObject({ score: 2, archivedAt: expect.any(MemoryTimestamp) });

    await doc.create({ ...userInput, score: 10 });
    const before = adapter.dump();
    await expect(transaction.run(adapter, tx => tx.archive(doc))).rejects.toThrow('Document already exists: archived_users/ada');
    expect(adapter.dump()).toEqual(before);
  });

  it('commits a multi-document batch with create, overwrite, update and delete', async () => {
    const { adapter, collection } = setup(vendor);
    const created = collection.doc('new');
    const replaced = await collection.create({ ...userInput, note: 'old' }, 'replace');
    const updated = await collection.create(userInput, 'update');
    const deleted = await collection.create(userInput, 'delete');
    const before = adapter.dump();

    const batch = transaction.batch(adapter);
    batch.create(created, userInput);
    batch.set(replaced, { ...userInput, name: ' Grace ', score: 10 });
    batch.update(updated, { score: increment(4) });
    batch.delete(deleted);
    expect(adapter.dump()).toEqual(before);

    await batch.commit();
    expect(await created.getOrThrow()).toMatchObject({ name: 3, score: 2 });
    expect(await replaced.getRaw()).toMatchObject({ name: 'Grace', score: 10 });
    expect(await replaced.getRaw()).not.toHaveProperty('note');
    expect(await updated.getOrThrow()).toMatchObject({ score: 6 });
    expect(await deleted.exists()).toBe(false);
    await expect(batch.commit()).rejects.toThrow('Batch has already been committed');
  });

  it('rolls back every queued batch operation if the last write fails', async () => {
    const { adapter, collection } = setup(vendor);
    const existing = await collection.create(userInput, 'ada');
    const before = adapter.dump();
    const batch = transaction.batch(adapter);

    batch.create(collection.doc('grace'), userInput);
    batch.delete(existing);
    batch.update(collection.doc('missing'), { score: 10 });
    await expect(batch.commit()).rejects.toThrow('Document does not exist: users/missing');
    expect(adapter.dump()).toEqual(before);
  });
});

describe('ODM compile-time contracts', () => {
  it('allows field-compatible transforms and recursive partial writes', () => {
    type Data = { count: number; created: Date; tags: string[]; nested: { label: string; count: number } };

    expectTypeOf<WithFieldValue<Data>>().toEqualTypeOf<{
      count: number | IncrementSentinel;
      created: Date | ServerTimestampSentinel;
      tags: string[] | ArrayUnionSentinel<string> | ArrayRemoveSentinel<string>;
      nested: { label: string; count: number | IncrementSentinel };
    }>();
    expectTypeOf<PartialWithFieldValue<Data>>().toEqualTypeOf<{
      count?: number | IncrementSentinel | DeleteFieldSentinel;
      created?: Date | ServerTimestampSentinel | DeleteFieldSentinel;
      tags?: string[] | ArrayUnionSentinel<string> | ArrayRemoveSentinel<string> | DeleteFieldSentinel;
      nested?: { label?: string | DeleteFieldSentinel; count?: number | IncrementSentinel | DeleteFieldSentinel }
        | DeleteFieldSentinel;
    }>();
    expectTypeOf<{ count: ServerTimestampSentinel }>().not.toExtend<PartialWithFieldValue<Data>>();
    expectTypeOf<{ tags: ArrayUnionSentinel<number> }>().not.toExtend<PartialWithFieldValue<Data>>();
  });

  it('infers read output, create and update input, and each subcollection model', () => {
    const { collection, users, posts, comments } = setup('Valibot');
    const user = collection.doc('ada');
    const post = user.subcollection('posts').doc('first');

    expectTypeOf<ModelGetData<typeof users>>().toEqualTypeOf<{
      id: string; name: number; score: number; tags: string[];
      profile: { city: string; visits: number }; note?: string | undefined;
    }>();
    expectTypeOf<ModelCreateInput<typeof users>>().toEqualTypeOf<{
      name: string; score: number | IncrementSentinel;
      tags: string[] | ArrayUnionSentinel<string> | ArrayRemoveSentinel<string>;
      profile: { city: string; visits: number | IncrementSentinel }; note?: string | undefined;
    }>();
    expectTypeOf<ModelUpdateInput<typeof users>['score']>()
      .toEqualTypeOf<number | IncrementSentinel | DeleteFieldSentinel | undefined>();
    expectTypeOf<{ 'profile.visits': IncrementSentinel; note: DeleteFieldSentinel }>()
      .toExtend<ModelUpdateInput<typeof users>>();
    expectTypeOf<{ score: string }>().not.toExtend<ModelUpdateInput<typeof users>>();
    expectTypeOf(user.get).returns.toEqualTypeOf<Promise<ModelGetData<typeof users> | undefined>>();
    expectTypeOf(user.create).parameter(0).toEqualTypeOf<ModelCreateInput<typeof users>>();
    expectTypeOf(user.update).parameter(0).toEqualTypeOf<ModelUpdateInput<typeof users>>();

    expectTypeOf(user.subcollection).parameter(0).toEqualTypeOf<'posts'>();
    expectTypeOf(user.subcollection('posts')).toEqualTypeOf<Collection<typeof posts>>();
    expectTypeOf(post).toEqualTypeOf<Document<typeof posts>>();
    expectTypeOf(post.subcollection).parameter(0).toEqualTypeOf<'comments'>();
    expectTypeOf(post.subcollection('comments')).toEqualTypeOf<Collection<typeof comments>>();
    expectTypeOf(post.subcollection('comments').doc('leaf').subcollection).parameter(0).toBeNever();
  });
});
