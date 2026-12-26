import { randomUUID } from 'node:crypto';
import { deleteApp as deleteAdminApp, initializeApp as initializeAdminApp } from 'firebase-admin/app';
import { getFirestore as getAdminFirestore, Timestamp as AdminTimestamp } from 'firebase-admin/firestore';
import { deleteApp, initializeApp } from 'firebase/app';
import { connectFirestoreEmulator, getFirestore, terminate, Timestamp as WebTimestamp } from 'firebase/firestore';
import * as v from 'valibot';
import { afterAll, beforeAll, beforeEach, describe, expect, expectTypeOf, it } from 'vitest';
import { z } from 'zod/v4';
import { createAdminAdapter } from '../../src/adapters/admin';
import { createWebAdapter } from '../../src/adapters/web';
import {
  arrayRemove, arrayUnion, defineModel, deleteField, increment, SchemaValidationError, serverTimestamp, transaction,
} from '../../src/index';
import type { Collection, FirestoreAdapter } from '../../src/index';

const projectId = 'demo-typed-firestore-odm';
const userInput = { name: ' Ada ', score: 2, tags: ['keep', 'old'], source: 'signup', note: 'temporary' };

const zodUser = z.object({
  name: z.string().trim().min(1),
  score: z.number(),
  tags: z.array(z.string()),
  source: z.string().optional(),
  note: z.string().optional(),
  createdAt: z.date().optional(),
  lastSeenAt: z.date().optional(),
});
const valibotUser = v.object({
  name: v.pipe(v.string(), v.trim(), v.nonEmpty()),
  score: v.number(),
  tags: v.array(v.string()),
  source: v.optional(v.string()),
  note: v.optional(v.string()),
  createdAt: v.optional(v.date()),
  lastSeenAt: v.optional(v.date()),
});

function createModels(prefix: string, vendor: 'Zod v4' | 'Valibot') {
  const useZod = vendor === 'Zod v4';
  const comments = defineModel({
    name: 'comments',
    schemas: { base: useZod ? z.object({ text: z.string() }) : v.object({ text: v.string() }) },
  });
  const zodPost = z.object({ title: z.string(), rank: z.number() });
  const valibotPost = v.object({ title: v.string(), rank: v.number() });
  const posts = defineModel({
    name: `${prefix}_posts`,
    schemas: useZod
      ? { base: zodPost, get: zodPost.extend({ id: z.string(), parent: z.string() }) }
      : { base: valibotPost, get: v.object({ ...valibotPost.entries, id: v.string(), parent: v.string() }) },
    readFilters: [(data, { parentId }) => ({ ...data, parent: parentId })],
    subcollections: { comments },
  });
  const users = defineModel({
    name: `${prefix}_users`,
    schemas: useZod
      ? {
          base: zodUser,
          get: z.object({ id: z.string(), label: z.string(), score: z.number().nonnegative() }),
        }
      : {
          base: valibotUser,
          get: v.object({ id: v.string(), label: v.string(), score: v.pipe(v.number(), v.minValue(0)) }),
        },
    readFilters: [data => ({ ...data, label: String(data.name).toUpperCase() })],
    immutableFields: ['createdAt'],
    ignoreAttributesAtUpdate: ['source'],
    subcollections: { posts },
  });

  return { users, posts, comments };
}

describe.each(['admin', 'web'] as const)('Firestore Emulator (%s adapter)', kind => {
  let adapter: FirestoreAdapter;
  let closeApp: (() => Promise<void>) | undefined;
  const Timestamp = kind === 'admin' ? AdminTimestamp : WebTimestamp;

  beforeAll(() => {
    const host = process.env.FIRESTORE_EMULATOR_HOST ??= '127.0.0.1:8080';
    const name = `emulator-${kind}-${randomUUID()}`;
    if (kind === 'admin') {
      const app = initializeAdminApp({ projectId }, name);
      closeApp = () => deleteAdminApp(app);
      adapter = createAdminAdapter(getAdminFirestore(app));
    } else {
      const app = initializeApp({ projectId }, name);
      const db = getFirestore(app);
      closeApp = async () => {
        try {
          await terminate(db);
        } finally {
          await deleteApp(app);
        }
      };
      const endpoint = new URL(`http://${host}`);
      connectFirestoreEmulator(db, endpoint.hostname, Number(endpoint.port || 80));
      adapter = createWebAdapter(db);
    }
  });

  afterAll(async () => {
    await closeApp?.();
  });

  describe.each(['Zod v4', 'Valibot'] as const)('%s models', vendor => {
    let models: ReturnType<typeof createModels>;

    beforeEach(() => {
      // Collection groups are database-wide, so isolate their collection IDs too.
      models = createModels(`test_${randomUUID()}`, vendor);
    });

    it('runs the converter pipeline for create, get, update and merge, then deletes the document', async () => {
      const doc = models.users.collection(adapter).doc('ada');
      await doc.create(userInput);
      const created = await doc.getRaw();
      expect(created).toEqual({
        ...userInput,
        name: 'Ada',
        createdAt: expect.any(Timestamp),
        updatedAt: expect.any(Timestamp),
      });
      expect(created?.createdAt).toEqual(created?.updatedAt);
      await expect(doc.getOrThrow()).resolves.toEqual({ id: 'ada', label: 'ADA', score: 2 });

      await doc.update({ name: 'Grace', createdAt: new Date(0), source: 'changed' });
      const updated = await doc.getRaw();
      expect(updated).toEqual({ ...created, name: 'Grace', updatedAt: expect.any(Timestamp) });
      expect(updated?.updatedAt).not.toEqual(created?.updatedAt);

      await doc.set({ score: 7, source: 'ignored on merge' }, { merge: true });
      expect(await doc.getRaw()).toEqual({ ...updated, score: 7, updatedAt: expect.any(Timestamp) });
      await expect(doc.getOrThrow()).resolves.toEqual({ id: 'ada', label: 'GRACE', score: 7 });

      await doc.update({ score: -1 });
      expect(await doc.getRaw()).toMatchObject({ score: -1 });
      await expect(doc.get()).rejects.toBeInstanceOf(SchemaValidationError);

      await doc.delete();
      await expect(doc.get()).resolves.toBeUndefined();
    });

    it('applies FieldValue transforms on the server', async () => {
      const doc = await models.users.collection(adapter).create(userInput);
      await doc.update({
        score: increment(3),
        tags: arrayUnion('keep', 'new', 'new'),
        note: deleteField(),
        lastSeenAt: serverTimestamp(),
      });
      const transformed = await doc.getRaw();
      expect(transformed).toMatchObject({ score: 5, tags: ['keep', 'old', 'new'], lastSeenAt: expect.any(Timestamp) });
      expect(transformed).not.toHaveProperty('note');
      expect(transformed?.lastSeenAt).toEqual(transformed?.updatedAt);

      await doc.update({ tags: arrayRemove('old', 'missing') });
      expect(await doc.getRaw()).toMatchObject({ tags: ['keep', 'new'] });
    });

    it('creates typed users, posts and comments with the immediate parentalId', async () => {
      const user = await models.users.collection(adapter).create(userInput, 'ada');
      const posts = user.subcollection('posts');
      const post = await posts.create({ title: 'First post', rank: 1 }, 'first');
      const comments = post.subcollection('comments');
      const comment = await comments.create({ text: 'Hello' }, 'greeting');

      expectTypeOf(user.subcollection).parameter(0).toEqualTypeOf<'posts'>();
      expectTypeOf(posts).toEqualTypeOf<Collection<typeof models.posts>>();
      expectTypeOf(post.subcollection).parameter(0).toEqualTypeOf<'comments'>();
      expectTypeOf(comments).toEqualTypeOf<Collection<typeof models.comments>>();
      expect(post.path).toBe(`${user.path}/${models.posts.name}/first`);
      expect(comment.path).toBe(`${post.path}/comments/greeting`);
      expect(await post.getRaw()).toMatchObject({ parentalId: user.id });
      expect(await comment.getRaw()).toMatchObject({ text: 'Hello', parentalId: post.id });
    });

    it('filters, orders and limits a collection group across multiple parents', async () => {
      const users = models.users.collection(adapter);
      const ada = (await users.create(userInput, 'ada')).subcollection('posts');
      const grace = (await users.create(userInput, 'grace')).subcollection('posts');
      await ada.create({ title: 'Below threshold', rank: 1 }, 'low');
      await grace.create({ title: 'Outside limit', rank: 2 }, 'extra');
      await ada.create({ title: 'Ada post', rank: 3 }, 'shared');
      const highest = await grace.create({ title: 'Grace post', rank: 4 }, 'shared');
      await adapter.updateDocument(highest.path, { parentalId: 'stale' });

      const group = models.posts.collectionGroup(adapter);
      const filtered = group.where('rank', '>=', 2).orderBy('rank', 'desc');
      expect(await filtered.get()).toHaveLength(3);
      expect(await filtered.limit(2).get()).toEqual([
        { id: 'shared', parent: 'grace', title: 'Grace post', rank: 4 },
        { id: 'shared', parent: 'ada', title: 'Ada post', rank: 3 },
      ]);
    });

    it('archives and restores a document', async () => {
      const users = models.users.collection(adapter);
      const doc = await users.create(userInput, 'ada');
      const original = await doc.getRaw();
      const archive = models.users.archiveCollection(adapter);

      await archive.archiveDocument(doc);
      await expect(doc.get()).resolves.toBeUndefined();
      const archived = await archive.getRaw(doc.id);
      expect(archived).toEqual({ ...original, archivedAt: expect.any(Timestamp), updatedAt: expect.any(Timestamp) });
      expect(archived?.archivedAt).toEqual(archived?.updatedAt);

      const restored = await archive.restore(doc.id, users);
      expect(restored.path).toBe(doc.path);
      expect(await restored.getRaw()).toEqual({ ...original, updatedAt: expect.any(Timestamp) });
      await expect(restored.getOrThrow()).resolves.toEqual({ id: 'ada', label: 'ADA', score: 2 });
      await expect(archive.get(doc.id)).resolves.toBeUndefined();
    });

    it('commits transaction read-modify-write operations and rolls back when the callback throws', async () => {
      const users = models.users.collection(adapter);
      const source = await users.create({ ...userInput, score: 10 }, 'source');
      const target = await users.create({ ...userInput, score: 1 }, 'target');
      const transfer = (fail = false) => transaction.run(adapter, async tx => {
        const from = await tx.get(source);
        const to = await tx.get(target);
        if (!from || !to) throw new Error('Missing account');
        tx.update(source, { score: from.score - 3 });
        tx.update(target, { score: to.score + 3 });
        if (fail) throw new Error('Cancel transfer');
      });

      await transfer();
      await expect(source.get()).resolves.toMatchObject({ score: 7 });
      await expect(target.get()).resolves.toMatchObject({ score: 4 });

      await expect(transfer(true)).rejects.toThrow('Cancel transfer');
      await expect(source.get()).resolves.toMatchObject({ score: 7 });
      await expect(target.get()).resolves.toMatchObject({ score: 4 });
    });

    it('commits batch create, set, update and delete atomically', async () => {
      const users = models.users.collection(adapter);
      const created = users.doc('created');
      const set = users.doc('set');
      const updated = await users.create(userInput, 'updated');
      const deleted = await users.create(userInput, 'deleted');

      const batch = transaction.batch(adapter);
      batch.create(created, userInput);
      batch.set(set, { ...userInput, score: 8 });
      batch.update(updated, { score: 9 });
      batch.delete(deleted);
      await batch.commit();

      await expect(created.get()).resolves.toMatchObject({ score: 2 });
      await expect(set.get()).resolves.toMatchObject({ score: 8 });
      await expect(updated.get()).resolves.toMatchObject({ score: 9 });
      await expect(deleted.get()).resolves.toBeUndefined();

      const uncommitted = users.doc('uncommitted');
      const failingBatch = transaction.batch(adapter);
      failingBatch.create(uncommitted, userInput);
      failingBatch.delete(created);
      failingBatch.update(deleted, { score: 10 });
      await expect(failingBatch.commit()).rejects.toMatchObject({ code: kind === 'admin' ? 5 : 'not-found' });
      await expect(uncommitted.get()).resolves.toBeUndefined();
      await expect(created.get()).resolves.toMatchObject({ score: 2 });
    });
  });
});
