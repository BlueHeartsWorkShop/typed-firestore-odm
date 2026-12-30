import { randomUUID } from 'node:crypto';
import { deleteApp as deleteAdminApp, initializeApp as initializeAdminApp } from 'firebase-admin/app';
import { getFirestore as getAdminFirestore } from 'firebase-admin/firestore';
import { deleteApp, initializeApp } from 'firebase/app';
import { connectFirestoreEmulator, getFirestore, terminate } from 'firebase/firestore';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod/v4';
import { createAdminAdapter } from '../../src/adapters/admin';
import { createWebAdapter } from '../../src/adapters/web';
import { defineModel } from '../../src/index';
import type { FirestoreAdapter, QuerySnapshotMeta } from '../../src/index';

const projectId = 'demo-typed-firestore-odm';
const waitFor = (assertion: () => void) => vi.waitFor(assertion, { timeout: 5_000, interval: 20 });

function createModels(prefix: string) {
  // No automatic timestamps: pending server timestamps would add extra local emissions on the web SDK.
  const comments = defineModel({
    name: `${prefix}_comments`,
    schema: z.object({ text: z.string() }),
    timestamps: false,
  });
  const posts = defineModel({
    name: `${prefix}_posts`,
    schema: z.object({ title: z.string(), rank: z.number() }),
    timestamps: false,
    subcollections: { comments },
  });
  return { posts, comments };
}

function recorder<T>() {
  const events: { items: readonly T[]; meta: QuerySnapshotMeta<T> }[] = [];
  return {
    events,
    onNext: (items: readonly T[], meta: QuerySnapshotMeta<T>) => { events.push({ items, meta }); },
    ids: () => events.at(-1)?.items.map(item => (item as { id: string }).id),
    changes: (from = 0) => events.slice(from)
      .flatMap(event => event.meta.changes.map(change => `${change.type}:${change.id}`)),
  };
}

describe.each(['admin', 'web'] as const)('Firestore Emulator realtime (%s adapter)', kind => {
  let adapter: FirestoreAdapter;
  let closeApp: (() => Promise<void>) | undefined;
  let models: ReturnType<typeof createModels>;
  let unsubscribes: (() => void)[] = [];
  const createdPaths = new Set<string>();
  const onError = vi.fn();

  /** Registers a listener for teardown, even when the test fails midway. */
  const track = (unsubscribe: () => void) => {
    unsubscribes.push(unsubscribe);
    return unsubscribe;
  };
  const create = async (path: string, data: Record<string, unknown>) => {
    createdPaths.add(path);
    await adapter.createDocument(path, data);
  };

  beforeAll(() => {
    const host = process.env.FIRESTORE_EMULATOR_HOST ??= '127.0.0.1:8080';
    const name = `realtime-${kind}-${randomUUID()}`;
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

  beforeEach(() => {
    // Collection groups are database-wide, so every test gets its own collection IDs.
    models = createModels(`realtime_${randomUUID()}`);
    onError.mockReset();
  });

  afterAll(async () => {
    try {
      for (const unsubscribe of unsubscribes) unsubscribe();
      unsubscribes = [];
      await Promise.allSettled([...createdPaths].map(path => adapter.deleteDocument(path)));
    } finally {
      await closeApp?.();
    }
  });

  it('follows a document through create, update and delete', async () => {
    const doc = models.posts.collection(adapter).doc('a');
    createdPaths.add(doc.path);
    const onNext = vi.fn();
    const unsubscribe = track(doc.onSnapshot(onNext, onError));

    await waitFor(() => expect(onNext).toHaveBeenLastCalledWith(undefined));
    await doc.create({ title: 'v1', rank: 1 });
    await waitFor(() => expect(onNext).toHaveBeenLastCalledWith({ id: 'a', title: 'v1', rank: 1 }));
    await doc.update({ title: 'v2' });
    await waitFor(() => expect(onNext).toHaveBeenLastCalledWith({ id: 'a', title: 'v2', rank: 1 }));
    await doc.delete();
    await waitFor(() => expect(onNext).toHaveBeenLastCalledWith(undefined));

    unsubscribe();
    expect(() => unsubscribe()).not.toThrow();
    const calls = onNext.mock.calls.length;
    // A second, live listener proves the write was delivered before checking the detached one.
    const witness = vi.fn();
    track(doc.onSnapshot(witness, onError));
    await doc.create({ title: 'after', rank: 1 });
    await waitFor(() => expect(witness).toHaveBeenLastCalledWith({ id: 'a', title: 'after', rank: 1 }));
    expect(onNext).toHaveBeenCalledTimes(calls);
    expect(onError).not.toHaveBeenCalled();
  });

  it('reports added, modified and removed changes on a collection', async () => {
    const posts = models.posts.collection(adapter);
    const seen = recorder<unknown>();
    track(posts.onSnapshot(seen.onNext, onError));
    await waitFor(() => expect(seen.ids()).toEqual([]));
    expect(seen.events.at(-1)!.meta).toMatchObject({ size: 0, empty: true, changes: [] });

    await create(`${posts.path}/a`, { title: 'A', rank: 1 });
    await waitFor(() => expect(seen.ids()).toEqual(['a']));
    expect(seen.events.at(-1)!.meta).toMatchObject({
      size: 1, empty: false, changes: [{ type: 'added', id: 'a', oldIndex: -1, newIndex: 0 }],
    });

    await posts.doc('a').update({ title: 'A2' });
    await waitFor(() => expect(seen.events.at(-1)!.meta.changes).toMatchObject([
      { type: 'modified', id: 'a', oldIndex: 0, newIndex: 0, doc: { title: 'A2' } },
    ]));

    await posts.doc('a').delete();
    await waitFor(() => expect(seen.ids()).toEqual([]));
    expect(seen.events.at(-1)!.meta.changes).toMatchObject([
      { type: 'removed', id: 'a', oldIndex: 0, newIndex: -1 },
    ]);
    expect(onError).not.toHaveBeenCalled();
  });

  it('keeps a filtered and ordered query up to date', async () => {
    const posts = models.posts.collection(adapter);
    await create(`${posts.path}/a`, { title: 'A', rank: 1 });
    await create(`${posts.path}/b`, { title: 'B', rank: 2 });
    await create(`${posts.path}/low`, { title: 'Low', rank: 0 });
    const seen = recorder<unknown>();
    track(posts.where('rank', '>', 0).orderBy('rank', 'desc').onSnapshot(seen.onNext, onError));
    await waitFor(() => expect(seen.ids()).toEqual(['b', 'a']));

    let mark = seen.events.length;
    await create(`${posts.path}/c`, { title: 'C', rank: 3 });
    await waitFor(() => expect(seen.ids()).toEqual(['c', 'b', 'a']));
    expect(seen.changes(mark)).toContain('added:c');

    mark = seen.events.length;
    await posts.doc('a').update({ rank: 5 });
    await waitFor(() => expect(seen.ids()).toEqual(['a', 'c', 'b']));
    expect(seen.changes(mark)).toContain('modified:a');

    mark = seen.events.length;
    await posts.doc('b').update({ rank: -1 });
    await waitFor(() => expect(seen.ids()).toEqual(['a', 'c']));
    expect(seen.changes(mark)).toContain('removed:b');
    expect(seen.events.at(-1)!.meta).toMatchObject({ size: 2, empty: false });
    expect(onError).not.toHaveBeenCalled();
  });

  it('emits only selected fields from a projected query', async () => {
    const posts = models.posts.collection(adapter);
    await create(`${posts.path}/a`, { title: 'A', rank: 1 });
    const seen = recorder<unknown>();
    track(posts.query().select('title').onSnapshot(seen.onNext, onError));
    await waitFor(() => expect(seen.events.at(-1)?.items).toEqual([{ id: 'a', title: 'A' }]));

    await posts.doc('a').update({ title: 'A2' });
    await waitFor(() => expect(seen.events.at(-1)?.items).toEqual([{ id: 'a', title: 'A2' }]));
    expect(seen.events.every(event => event.items.every(item => !Object.hasOwn(item as object, 'rank')))).toBe(true);
    expect(onError).not.toHaveBeenCalled();
  });

  it('delivers live collection group changes across parents', async () => {
    const root = models.posts.name;
    const group = models.comments.collectionGroup(adapter);
    const seen = recorder<unknown>();
    track(group.onSnapshot(seen.onNext, onError));
    await waitFor(() => expect(seen.events.at(-1)?.items).toEqual([]));

    const first = `${root}/p1/${models.comments.name}/same`;
    const second = `${root}/p2/${models.comments.name}/same`;
    const texts = () => seen.events.at(-1)?.items.map(item => (item as { text: string }).text);

    await create(first, { text: 'one' });
    await waitFor(() => expect(texts()).toEqual(['one']));
    await create(second, { text: 'two' });
    await waitFor(() => expect(texts()).toEqual(['one', 'two']));

    await adapter.updateDocument(second, { text: 'two!' });
    await waitFor(() => expect(texts()).toEqual(['one', 'two!']));
    expect(seen.events.at(-1)!.meta.changes).toMatchObject([
      { type: 'modified', id: 'same', oldIndex: 1, newIndex: 1 },
    ]);

    await adapter.deleteDocument(first);
    await waitFor(() => expect(texts()).toEqual(['two!']));
    expect(seen.events.at(-1)!.meta.changes).toMatchObject([
      { type: 'removed', id: 'same', oldIndex: 0, newIndex: -1, doc: { text: 'one' } },
    ]);
    expect(onError).not.toHaveBeenCalled();
  });
});
