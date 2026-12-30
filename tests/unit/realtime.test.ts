import { beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod/v4';
import type { Firestore as AdminFirestore } from 'firebase-admin/firestore';
import type { Firestore as WebFirestore } from 'firebase/firestore';
import { createAdminAdapter } from '../../src/adapters/admin';
import { createWebAdapter } from '../../src/adapters/web';
import type { QuerySnapshotMeta } from '../../src/core/query';
import {
  createMemoryAdapter, defineModel, SchemaValidationError, UnsupportedOperationError,
} from '../../src/index';
import type { DocumentSnapshotLike, FirestoreAdapter } from '../../src/index';

const web = vi.hoisted(() => ({
  collection: vi.fn(),
  collectionGroup: vi.fn(),
  doc: vi.fn(),
  query: vi.fn(),
  where: vi.fn(),
  onSnapshot: vi.fn(),
}));

vi.mock('firebase/firestore', async importOriginal => ({
  ...(await importOriginal<typeof import('firebase/firestore')>()),
  ...web,
}));

const flush = () => new Promise<void>(resolve => setTimeout(resolve, 0));

const Post = defineModel({
  name: 'posts',
  schema: z.object({
    title: z.string(),
    rank: z.number(),
    note: z.string().optional(),
    deletedAt: z.any().optional(),
  }),
  softDelete: true,
});

const Comment = defineModel({
  name: 'comments',
  schema: z.object({ body: z.string() }),
});

function setup() {
  const adapter = createMemoryAdapter();
  return { adapter, posts: Post.collection(adapter) };
}

/** Records every query emission as ids plus compact `[type, id, oldIndex, newIndex]` changes. */
function recorder() {
  const events: { ids: string[]; changes: [string, string, number, number][] }[] = [];
  const onNext = <T>(items: readonly T[], meta: QuerySnapshotMeta<T>): void => {
    expect(meta.size).toBe(items.length);
    expect(meta.empty).toBe(items.length === 0);
    events.push({
      ids: items.map(item => (item as { id: string }).id),
      changes: meta.changes.map(change => [change.type, change.id, change.oldIndex, change.newIndex]),
    });
  };
  return { events, onNext };
}

const raw = (title: string, rank: number) => ({ title, rank, deletedAt: null });

describe('Document.onSnapshot', () => {
  it('follows the whole document lifecycle in active and includeDeleted modes', async () => {
    const { posts } = setup();
    const doc = posts.doc('a');
    const active: (string | undefined)[] = [];
    const all: (string | undefined)[] = [];
    doc.onSnapshot(data => active.push(data?.title));
    doc.onSnapshot(data => all.push(data?.title), undefined, { includeDeleted: true });
    await flush();

    await doc.create({ title: 'v1', rank: 1 });
    await doc.update({ title: 'v2' });
    await doc.softDelete();
    await doc.restore();
    await doc.delete();

    expect(active).toEqual([undefined, 'v1', 'v2', undefined, 'v2', undefined]);
    expect(all).toEqual([undefined, 'v1', 'v2', 'v2', 'v2', undefined]);
  });

  it('stops notifying after unsubscribe, which is idempotent', async () => {
    const { posts } = setup();
    const doc = posts.doc('a');
    const onNext = vi.fn();
    const unsubscribe = doc.onSnapshot(onNext);
    await flush();
    unsubscribe();
    expect(() => unsubscribe()).not.toThrow();
    await doc.create({ title: 'v1', rank: 1 });
    expect(onNext).toHaveBeenCalledTimes(1);
  });

  it('skips the initial emission when unsubscribed synchronously', async () => {
    const { posts } = setup();
    const onNext = vi.fn();
    posts.doc('a').onSnapshot(onNext)();
    await flush();
    expect(onNext).not.toHaveBeenCalled();
  });

  it('routes validation errors to onError and recovers', async () => {
    const { adapter, posts } = setup();
    const onNext = vi.fn();
    const onError = vi.fn();
    posts.doc('a').onSnapshot(onNext, onError);
    await flush();
    await adapter.createDocument('posts/a', { title: 123, rank: 1 });
    expect(onError).toHaveBeenCalledWith(expect.any(SchemaValidationError));
    expect(onNext).toHaveBeenCalledTimes(1);
    await adapter.setDocument('posts/a', raw('ok', 1));
    expect(onNext).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'a', title: 'ok' }));
  });
});

describe('Collection and TypedQuery onSnapshot', () => {
  it('reports added, modified and removed changes with accurate indexes', async () => {
    const { posts } = setup();
    await posts.create({ title: 'A', rank: 1 }, 'a');
    await posts.create({ title: 'B', rank: 2 }, 'b');
    const { events, onNext } = recorder();
    posts.orderBy('rank').onSnapshot(onNext);
    await flush();

    await posts.create({ title: 'C', rank: 0 }, 'c');
    await posts.doc('a').update({ rank: 5 });
    await posts.doc('b').delete();

    expect(events).toEqual([
      { ids: ['a', 'b'], changes: [['added', 'a', -1, 0], ['added', 'b', -1, 1]] },
      { ids: ['c', 'a', 'b'], changes: [['added', 'c', -1, 0]] },
      { ids: ['c', 'b', 'a'], changes: [['modified', 'a', 1, 2]] },
      { ids: ['c', 'a'], changes: [['removed', 'b', 1, -1]] },
    ]);
  });

  it('subscribes from the collection itself', async () => {
    const { posts } = setup();
    const { events, onNext } = recorder();
    const unsubscribe = posts.onSnapshot(onNext);
    await flush();
    await posts.create({ title: 'A', rank: 1 }, 'a');
    unsubscribe();
    unsubscribe();
    await posts.create({ title: 'B', rank: 2 }, 'b');
    expect(events.map(event => event.ids)).toEqual([[], ['a']]);
  });

  it('keeps a where + orderBy + limit window up to date', async () => {
    const { posts } = setup();
    await posts.create({ title: 'A', rank: 1 }, 'a');
    await posts.create({ title: 'B', rank: 2 }, 'b');
    await posts.create({ title: 'C', rank: 3 }, 'c');
    const { events, onNext } = recorder();
    posts.where('rank', '>', 0).orderBy('rank', 'desc').limit(2).onSnapshot(onNext);
    await flush();

    await posts.create({ title: 'D', rank: 4 }, 'd');
    await posts.doc('c').update({ title: 'C2' });
    // Outside the filter: the result set is unchanged, so nothing is emitted.
    await posts.create({ title: 'E', rank: 0 }, 'e');

    expect(events).toEqual([
      { ids: ['c', 'b'], changes: [['added', 'c', -1, 0], ['added', 'b', -1, 1]] },
      { ids: ['d', 'c'], changes: [['removed', 'b', 1, -1], ['added', 'd', -1, 0]] },
      { ids: ['d', 'c'], changes: [['modified', 'c', 1, 1]] },
    ]);
  });

  it('projects selected fields and ignores changes outside the projection', async () => {
    const { posts } = setup();
    await posts.create({ title: 'A', rank: 1 }, 'a');
    await posts.create({ title: 'B', rank: 2 }, 'b');
    const onNext = vi.fn();
    posts.query().orderBy('rank').select('title').limit(1).onSnapshot(onNext);
    await flush();

    await posts.doc('a').update({ note: 'not selected' });
    expect(onNext).toHaveBeenCalledTimes(1);
    await posts.doc('a').update({ title: 'A2' });

    expect(onNext.mock.calls.map(call => call[0])).toEqual([
      [{ id: 'a', title: 'A' }],
      [{ id: 'a', title: 'A2' }],
    ]);
  });

  it('honors active, includeDeleted and onlyDeleted modes', async () => {
    const { posts } = setup();
    await posts.create({ title: 'A', rank: 1 }, 'a');
    await posts.create({ title: 'B', rank: 2 }, 'b');
    const active = recorder();
    const included = recorder();
    const only = recorder();
    posts.onSnapshot(active.onNext);
    posts.includeDeleted().onSnapshot(included.onNext);
    posts.onlyDeleted().onSnapshot(only.onNext);
    await flush();

    await posts.doc('a').softDelete();
    await posts.doc('a').restore();

    expect(active.events.map(event => event.ids)).toEqual([['a', 'b'], ['b'], ['a', 'b']]);
    expect(included.events.map(event => event.ids)).toEqual([['a', 'b'], ['a', 'b'], ['a', 'b']]);
    expect(included.events[1]!.changes).toEqual([['modified', 'a', 0, 0]]);
    expect(only.events.map(event => event.ids)).toEqual([[], ['a'], []]);
    expect(only.events[2]!.changes).toEqual([['removed', 'a', 0, -1]]);
  });

  it('applies schemaVersion migrations to every emission', async () => {
    const Legacy = defineModel({
      name: 'legacy',
      schema: z.object({ title: z.string() }),
      timestamps: false,
      schemaVersion: 2,
      migrations: [{ toVersion: 2, ops: [{ op: 'rename', from: 'name', to: 'title' }] }],
    });
    const adapter = createMemoryAdapter();
    await adapter.createDocument('legacy/a', { name: 'old' });
    const onNext = vi.fn();
    Legacy.collection(adapter).onSnapshot(onNext);
    await flush();
    await adapter.updateDocument('legacy/a', { name: 'newer' });

    expect(onNext).toHaveBeenCalledTimes(2);
    expect(onNext.mock.calls[0]![0]).toEqual([expect.objectContaining({ id: 'a', title: 'old' })]);
    expect(onNext.mock.calls[1]![0]).toEqual([expect.objectContaining({ id: 'a', title: 'newer' })]);
    expect(onNext.mock.calls[1]![1].changes.map((change: { type: string }) => change.type)).toEqual(['modified']);
  });

  it('emits once per batch commit and once per transaction', async () => {
    const { adapter, posts } = setup();
    const { events, onNext } = recorder();
    posts.onSnapshot(onNext);
    await flush();

    const batch = adapter.createBatch();
    batch.create('posts/a', raw('A', 1));
    batch.create('posts/b', raw('B', 2));
    await batch.commit();
    expect(events).toHaveLength(2);
    expect(events[1]!.ids).toEqual(['a', 'b']);

    await adapter.runTransaction(async transaction => {
      await transaction.get('posts/a');
      transaction.update('posts/a', { title: 'A2' });
      transaction.delete('posts/b');
      transaction.create('posts/c', raw('C', 3));
    });
    expect(events).toHaveLength(3);
    expect(events[2]).toEqual({
      ids: ['a', 'c'],
      changes: [['removed', 'b', 1, -1], ['modified', 'a', 0, 0], ['added', 'c', -1, 1]],
    });
  });

  it('notifies query and document listeners on clear()', async () => {
    const { adapter, posts } = setup();
    await posts.create({ title: 'A', rank: 1 }, 'a');
    const { events, onNext } = recorder();
    const onDocument = vi.fn();
    posts.onSnapshot(onNext);
    posts.doc('a').onSnapshot(onDocument);
    await flush();

    adapter.clear();

    expect(events[1]).toEqual({ ids: [], changes: [['removed', 'a', 0, -1]] });
    expect(onDocument).toHaveBeenLastCalledWith(undefined);
  });

  it('passes validation errors to onError without emitting', async () => {
    const { adapter, posts } = setup();
    const onNext = vi.fn();
    const onError = vi.fn();
    posts.onSnapshot(onNext, onError);
    await flush();

    await adapter.createDocument('posts/a', { title: 123, rank: 1, deletedAt: null });
    expect(onError).toHaveBeenCalledWith(expect.any(SchemaValidationError));
    expect(onNext).toHaveBeenCalledTimes(1);

    await adapter.setDocument('posts/a', raw('fixed', 1));
    expect(onNext).toHaveBeenCalledTimes(2);
    expect(onNext.mock.calls[1]![1].changes.map((change: { type: string }) => change.type)).toEqual(['added']);
  });

  it('passes conversion errors to onError', async () => {
    const failure = new Error('conversion failed');
    const Broken = defineModel({
      name: 'broken',
      schema: z.object({ title: z.string() }),
      readFilters: [() => { throw failure; }],
    });
    const adapter = createMemoryAdapter();
    await adapter.createDocument('broken/a', { title: 'A' });
    const onNext = vi.fn();
    const onError = vi.fn();
    Broken.collection(adapter).onSnapshot(onNext, onError);
    await flush();

    expect(onError).toHaveBeenCalledWith(failure);
    expect(onNext).not.toHaveBeenCalled();
  });
});

describe('CollectionGroup.onSnapshot', () => {
  it('tracks matching document ids under different parents separately', async () => {
    const adapter = createMemoryAdapter();
    await adapter.createDocument('posts/p1/comments/c', { body: 'one' });
    await adapter.createDocument('posts/p2/comments/c', { body: 'two' });
    const onNext = vi.fn();
    Comment.collectionGroup(adapter).onSnapshot(onNext);
    await flush();
    await adapter.updateDocument('posts/p2/comments/c', { body: 'two!' });
    await adapter.deleteDocument('posts/p1/comments/c');

    const changes = onNext.mock.calls.map(call => call[1].changes);
    expect(changes).toMatchObject([
      [
        { type: 'added', id: 'c', oldIndex: -1, newIndex: 0, doc: { body: 'one' } },
        { type: 'added', id: 'c', oldIndex: -1, newIndex: 1, doc: { body: 'two' } },
      ],
      [{ type: 'modified', id: 'c', oldIndex: 1, newIndex: 1, doc: { body: 'two!' } }],
      [{ type: 'removed', id: 'c', oldIndex: 0, newIndex: -1, doc: { body: 'one' } }],
    ]);
    expect(changes.map(list => list.length)).toEqual([2, 1, 1]);
  });
});

describe('adapters without realtime support', () => {
  it('throws UnsupportedOperationError from every onSnapshot entry point', () => {
    const {
      subscribeDocument: _document, subscribeCollection: _collection, subscribeCollectionGroup: _group, ...rest
    } = createMemoryAdapter();
    const adapter: FirestoreAdapter = rest;
    const posts = Post.collection(adapter);
    const noop = () => {};

    expect(() => posts.doc('a').onSnapshot(noop)).toThrow(UnsupportedOperationError);
    expect(() => posts.onSnapshot(noop)).toThrow(UnsupportedOperationError);
    expect(() => posts.query().onSnapshot(noop)).toThrow(UnsupportedOperationError);
    expect(() => Post.collectionGroup(adapter).onSnapshot(noop)).toThrow(UnsupportedOperationError);
  });
});

/** A minimal SDK listener: captures the callbacks and hands back a spy unsubscribe. */
function fakeListener() {
  const unsubscribe = vi.fn();
  const callbacks: { next?: (value: unknown) => void; error?: (error: unknown) => void } = {};
  const listen = vi.fn((next: (value: unknown) => void, error: (error: unknown) => void) => {
    callbacks.next = next;
    callbacks.error = error;
    return unsubscribe;
  });
  return { listen, unsubscribe, callbacks };
}

const rows = (snapshots: readonly DocumentSnapshotLike[]) =>
  snapshots.map(({ id, path, exists, data }) => ({ id, path, exists, data: data() }));

describe('AdminAdapter subscriptions', () => {
  const snapshot = {
    id: 'a', ref: { path: 'posts/a' }, exists: true, data: () => ({ title: 'A', secret: 'x' }),
  };

  function fakeDb() {
    const listener = fakeListener();
    const query = {
      where: vi.fn(() => query),
      orderBy: vi.fn(() => query),
      limit: vi.fn(() => query),
      select: vi.fn(() => query),
      onSnapshot: listener.listen,
    };
    const db = {
      doc: vi.fn(() => ({ onSnapshot: listener.listen })),
      collection: vi.fn(() => query),
      collectionGroup: vi.fn(() => query),
    };
    return { db, query, ...listener, adapter: createAdminAdapter(db as unknown as AdminFirestore) };
  }

  it('maps document snapshots, forwards errors and returns the SDK unsubscribe', () => {
    const { adapter, db, callbacks, unsubscribe } = fakeDb();
    const onNext = vi.fn();
    const onError = vi.fn();
    const stop = adapter.subscribeDocument!('posts/a', onNext, onError);
    callbacks.next!(snapshot);
    const error = new Error('denied');
    callbacks.error!(error);

    expect(db.doc).toHaveBeenCalledWith('posts/a');
    expect(rows([onNext.mock.calls[0]![0]])).toEqual([
      { id: 'a', path: 'posts/a', exists: true, data: { title: 'A', secret: 'x' } },
    ]);
    expect(onError).toHaveBeenCalledWith(error);
    stop();
    expect(unsubscribe).toHaveBeenCalledOnce();
  });

  it.each([
    ['subscribeCollection', 'collection', 'posts'],
    ['subscribeCollectionGroup', 'collectionGroup', 'comments'],
  ] as const)('%s applies constraints and projects on the client', (method, factory, target) => {
    const { adapter, db, query, callbacks, unsubscribe } = fakeDb();
    const onNext = vi.fn();
    const onError = vi.fn();
    const stop = adapter[method]!(target, [
      { type: 'where', field: 'title', op: '==', value: 'A' },
      { type: 'limit', count: 2 },
      { type: 'select', fields: ['title'] },
    ], onNext, onError);
    callbacks.next!({ docs: [snapshot] });
    callbacks.error!('boom');

    expect(db[factory]).toHaveBeenCalledWith(target);
    expect(query.where).toHaveBeenCalledWith('title', '==', 'A');
    expect(query.limit).toHaveBeenCalledWith(2);
    expect(query.select).not.toHaveBeenCalled();
    expect(rows(onNext.mock.calls[0]![0])).toEqual([
      { id: 'a', path: 'posts/a', exists: true, data: { title: 'A' } },
    ]);
    expect(onError).toHaveBeenCalledWith('boom');
    stop();
    expect(unsubscribe).toHaveBeenCalledOnce();
  });

  it('short-circuits limit(0) without opening a listener', async () => {
    const { adapter, db, listen } = fakeDb();
    const onNext = vi.fn();
    const cancelled = vi.fn();
    adapter.subscribeCollection!('posts', [{ type: 'limit', count: 0 }], onNext);
    adapter.subscribeCollectionGroup!('posts', [{ type: 'limit', count: 0 }], cancelled)();
    await flush();

    expect(onNext).toHaveBeenCalledExactlyOnceWith([]);
    expect(cancelled).not.toHaveBeenCalled();
    expect(listen).not.toHaveBeenCalled();
    expect(db.collection).not.toHaveBeenCalled();
    expect(db.collectionGroup).not.toHaveBeenCalled();
  });
});

describe('WebAdapter subscriptions', () => {
  const db = {} as WebFirestore;
  const snapshot = {
    id: 'a', ref: { path: 'posts/a' }, exists: () => true, data: () => ({ title: 'A', secret: 'x' }),
  };
  let listener: ReturnType<typeof fakeListener>;

  beforeEach(() => {
    vi.resetAllMocks();
    listener = fakeListener();
    web.doc.mockImplementation((_db: unknown, path: string) => ({ path }));
    web.collection.mockImplementation((_db: unknown, path: string) => ({ collection: path }));
    web.collectionGroup.mockImplementation((_db: unknown, id: string) => ({ group: id }));
    web.where.mockImplementation((...args: unknown[]) => ({ where: args }));
    web.query.mockImplementation((base: object, ...constraints: unknown[]) => ({ base, constraints }));
    web.onSnapshot.mockImplementation(
      (_target: unknown, next: (value: unknown) => void, error: (error: unknown) => void) =>
        listener.listen(next, error),
    );
  });

  it('maps document snapshots, forwards errors and returns the SDK unsubscribe', () => {
    const onNext = vi.fn();
    const onError = vi.fn();
    const stop = createWebAdapter(db).subscribeDocument!('posts/a', onNext, onError);
    listener.callbacks.next!(snapshot);
    listener.callbacks.error!('denied');

    expect(web.onSnapshot.mock.calls[0]![0]).toEqual({ path: 'posts/a' });
    expect(rows([onNext.mock.calls[0]![0]])).toEqual([
      { id: 'a', path: 'posts/a', exists: true, data: { title: 'A', secret: 'x' } },
    ]);
    expect(onError).toHaveBeenCalledWith('denied');
    stop();
    expect(listener.unsubscribe).toHaveBeenCalledOnce();
  });

  it.each([
    ['subscribeCollection', 'posts', { collection: 'posts' }],
    ['subscribeCollectionGroup', 'comments', { group: 'comments' }],
  ] as const)('%s builds the query and projects selected fields', (method, target, base) => {
    const onNext = vi.fn();
    const stop = createWebAdapter(db)[method]!(target, [
      { type: 'where', field: 'title', op: '==', value: 'A' },
      { type: 'select', fields: ['title'] },
    ], onNext);
    listener.callbacks.next!({ docs: [snapshot] });

    expect(web.onSnapshot.mock.calls[0]![0]).toEqual({ base, constraints: [{ where: ['title', '==', 'A'] }] });
    expect(rows(onNext.mock.calls[0]![0])).toEqual([
      { id: 'a', path: 'posts/a', exists: true, data: { title: 'A' } },
    ]);
    expect(() => listener.callbacks.error!('ignored without onError')).not.toThrow();
    stop();
    expect(listener.unsubscribe).toHaveBeenCalledOnce();
  });

  it('returns empty data for an empty projection', () => {
    const onNext = vi.fn();
    createWebAdapter(db).subscribeCollection!('posts', [{ type: 'select', fields: [] }], onNext);
    listener.callbacks.next!({ docs: [snapshot] });
    expect(rows(onNext.mock.calls[0]![0])[0]!.data).toEqual({});
  });

  it('short-circuits limit(0) without opening a listener', async () => {
    const adapter = createWebAdapter(db);
    const onNext = vi.fn();
    const cancelled = vi.fn();
    adapter.subscribeCollection!('posts', [{ type: 'limit', count: 0 }], onNext);
    adapter.subscribeCollectionGroup!('posts', [{ type: 'limit', count: 0 }], cancelled)();
    await flush();

    expect(onNext).toHaveBeenCalledExactlyOnceWith([]);
    expect(cancelled).not.toHaveBeenCalled();
    expect(web.onSnapshot).not.toHaveBeenCalled();
    expect(web.collection).not.toHaveBeenCalled();
    expect(web.collectionGroup).not.toHaveBeenCalled();
  });
});
