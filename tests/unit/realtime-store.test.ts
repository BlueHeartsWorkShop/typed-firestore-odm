import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod/v4';
import {
  createDocumentStore, createMemoryAdapter, createQueryStore, defineModel, SchemaValidationError,
  UnsupportedOperationError,
} from '../../src/index';
import type { FirestoreAdapter, ReactiveStore } from '../../src/index';

const flush = () => new Promise<void>(resolve => setTimeout(resolve, 0));

const Post = defineModel({
  name: 'posts',
  schema: z.object({ title: z.string() }),
  timestamps: false,
});

/** A memory adapter whose subscribe calls, callbacks and unsubscribes are observable. */
function spiedAdapter() {
  const memory = createMemoryAdapter();
  const unsubscribes: ReturnType<typeof vi.fn>[] = [];
  const emitters: { next: (value: any) => void; error: (error: unknown) => void }[] = [];
  const track = (stop: () => void) => {
    const spy = vi.fn(stop);
    unsubscribes.push(spy);
    return spy;
  };
  const subscribeDocument = vi.fn<NonNullable<FirestoreAdapter['subscribeDocument']>>((path, onNext, onError) => {
    emitters.push({ next: onNext, error: onError! });
    return track(memory.subscribeDocument!(path, onNext, onError));
  });
  const subscribeCollection = vi.fn<NonNullable<FirestoreAdapter['subscribeCollection']>>(
    (path, constraints, onNext, onError) => {
      emitters.push({ next: onNext, error: onError! });
      return track(memory.subscribeCollection!(path, constraints, onNext, onError));
    },
  );
  const adapter: FirestoreAdapter = { ...memory, subscribeDocument, subscribeCollection };
  return { memory, adapter, subscribeDocument, subscribeCollection, unsubscribes, emitters };
}

type State = { readonly data: unknown; readonly loading: boolean; readonly error: unknown };

interface Harness {
  readonly name: string;
  readonly create: (adapter: FirestoreAdapter) => ReactiveStore<State>;
  readonly subscribeSpy: 'subscribeDocument' | 'subscribeCollection';
  readonly emptyData: unknown;
  /** Expected `data` when posts/a holds `title`, or does not exist. */
  readonly dataFor: (title: string | undefined) => unknown;
}

const harnesses: Harness[] = [
  {
    name: 'createDocumentStore',
    create: adapter => createDocumentStore(Post.collection(adapter).doc('a')),
    subscribeSpy: 'subscribeDocument',
    emptyData: undefined,
    dataFor: title => (title === undefined ? undefined : { id: 'a', title }),
  },
  {
    name: 'createQueryStore',
    create: adapter => createQueryStore(Post.collection(adapter).query()),
    subscribeSpy: 'subscribeCollection',
    emptyData: [],
    dataFor: title => (title === undefined ? [] : [{ id: 'a', title }]),
  },
];

describe.each(harnesses)('$name', harness => {
  function setup() {
    const spied = spiedAdapter();
    const store = harness.create(spied.adapter);
    return { ...spied, store, attach: spied[harness.subscribeSpy] };
  }

  it('starts loading with empty data', () => {
    const { store } = setup();
    expect(store.getSnapshot()).toMatchObject({ loading: true, error: undefined });
    expect(store.getSnapshot().data).toEqual(harness.emptyData);
    expect(Object.isFrozen(store.getSnapshot())).toBe(true);
  });

  it('attaches lazily on the first subscribe', () => {
    const { store, attach } = setup();
    store.getSnapshot();
    expect(attach).not.toHaveBeenCalled();
    store.subscribe(() => {});
    expect(attach).toHaveBeenCalledOnce();
  });

  it('follows live changes and notifies subscribers', async () => {
    const { store, memory } = setup();
    const listener = vi.fn();
    store.subscribe(listener);
    await flush();
    expect(store.getSnapshot()).toMatchObject({ loading: false, error: undefined });
    expect(store.getSnapshot().data).toEqual(harness.dataFor(undefined));

    await memory.createDocument('posts/a', { title: 'one' });
    expect(store.getSnapshot().data).toEqual(harness.dataFor('one'));
    await memory.updateDocument('posts/a', { title: 'two' });
    expect(store.getSnapshot().data).toEqual(harness.dataFor('two'));
    await memory.deleteDocument('posts/a');
    expect(store.getSnapshot().data).toEqual(harness.dataFor(undefined));
    expect(listener).toHaveBeenCalledTimes(4);
  });

  it('keeps getSnapshot referentially stable while nothing changes', async () => {
    const { store, memory } = setup();
    const initial = store.getSnapshot();
    expect(store.getSnapshot()).toBe(initial);
    const listener = vi.fn();
    store.subscribe(listener);
    await flush();
    const loaded = store.getSnapshot();
    expect(loaded).not.toBe(initial);
    expect(store.getSnapshot()).toBe(loaded);

    await memory.createDocument('other/x', { title: 'unrelated' });
    expect(store.getSnapshot()).toBe(loaded);
    expect(listener).toHaveBeenCalledOnce();
  });

  it('getServerSnapshot never attaches and always returns the loading snapshot', async () => {
    const { store, memory, attach } = setup();
    const server = store.getServerSnapshot();
    expect(server).toMatchObject({ loading: true, error: undefined });
    expect(server.data).toEqual(harness.emptyData);
    expect(store.getServerSnapshot()).toBe(server);
    expect(attach).not.toHaveBeenCalled();

    await memory.createDocument('posts/a', { title: 'one' });
    store.subscribe(() => {});
    await flush();
    expect(store.getSnapshot().data).toEqual(harness.dataFor('one'));
    expect(store.getServerSnapshot()).toBe(server);
  });

  it('shares one listener between subscribers and detaches after the last leaves', async () => {
    const { store, memory, attach, unsubscribes } = setup();
    const first = vi.fn();
    const second = vi.fn();
    const stopFirst = store.subscribe(first);
    const stopSecond = store.subscribe(second);
    await flush();
    expect(attach).toHaveBeenCalledOnce();

    stopFirst();
    stopFirst();
    expect(unsubscribes[0]).not.toHaveBeenCalled();
    await memory.createDocument('posts/a', { title: 'one' });
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).toHaveBeenCalledTimes(2);

    stopSecond();
    stopSecond();
    expect(unsubscribes[0]).toHaveBeenCalledOnce();
    const detached = store.getSnapshot();
    await memory.updateDocument('posts/a', { title: 'two' });
    expect(store.getSnapshot()).toBe(detached);
    expect(second).toHaveBeenCalledTimes(2);
  });

  it('re-attaches after every subscriber has left', async () => {
    const { store, memory, attach, emitters } = setup();
    store.subscribe(() => {})();
    await memory.createDocument('posts/a', { title: 'one' });

    const listener = vi.fn();
    store.subscribe(listener);
    await flush();
    expect(attach).toHaveBeenCalledTimes(2);
    expect(store.getSnapshot().data).toEqual(harness.dataFor('one'));

    // A late callback from the detached generation must be ignored.
    const current = store.getSnapshot();
    emitters[0]!.error(new Error('stale'));
    expect(store.getSnapshot()).toBe(current);

    await memory.updateDocument('posts/a', { title: 'two' });
    expect(store.getSnapshot().data).toEqual(harness.dataFor('two'));
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it('dispose() is idempotent and ignores later emissions and subscribes', async () => {
    const { store, memory, attach, unsubscribes, emitters } = setup();
    const listener = vi.fn();
    const stop = store.subscribe(listener);
    await flush();
    const last = store.getSnapshot();

    store.dispose();
    expect(() => store.dispose()).not.toThrow();
    expect(unsubscribes[0]).toHaveBeenCalledOnce();
    expect(() => stop()).not.toThrow();
    expect(unsubscribes[0]).toHaveBeenCalledOnce();

    await memory.createDocument('posts/a', { title: 'one' });
    emitters[0]!.error(new Error('late'));
    const late = vi.fn();
    expect(() => store.subscribe(late)()).not.toThrow();
    await flush();

    expect(store.getSnapshot()).toBe(last);
    expect(attach).toHaveBeenCalledOnce();
    expect(listener).toHaveBeenCalledOnce();
    expect(late).not.toHaveBeenCalled();
  });

  it('can be disposed before anyone subscribes', () => {
    const { store, attach } = setup();
    store.dispose();
    store.subscribe(() => {});
    expect(attach).not.toHaveBeenCalled();
  });

  it('exposes listener errors while retaining previous data, then recovers', async () => {
    const { store, memory } = setup();
    await memory.createDocument('posts/a', { title: 'good' });
    const listener = vi.fn();
    store.subscribe(listener);
    await flush();
    const previous = store.getSnapshot().data;

    await memory.setDocument('posts/a', { title: 123 });
    expect(store.getSnapshot()).toMatchObject({ loading: false });
    expect(store.getSnapshot().error).toBeInstanceOf(SchemaValidationError);
    expect(store.getSnapshot().data).toBe(previous);
    expect(listener).toHaveBeenCalledTimes(2);

    await memory.setDocument('posts/a', { title: 'fixed' });
    expect(store.getSnapshot()).toMatchObject({ loading: false, error: undefined });
    expect(store.getSnapshot().data).toEqual(harness.dataFor('fixed'));
  });

  it('leaves loading state when the first emission is an error', async () => {
    const { store, emitters } = setup();
    store.subscribe(() => {});
    const failure = new Error('permission-denied');
    emitters[0]!.error(failure);

    expect(store.getSnapshot()).toMatchObject({ loading: false, error: failure });
    expect(store.getSnapshot().data).toEqual(harness.emptyData);
    expect(store.getServerSnapshot()).toMatchObject({ loading: true, error: undefined });
  });

  it('turns a synchronous UnsupportedOperationError into state instead of throwing', () => {
    const { subscribeDocument: _document, subscribeCollection: _collection, ...rest } = createMemoryAdapter();
    const store = harness.create(rest);
    const listener = vi.fn();
    let stop: (() => void) | undefined;

    expect(() => { stop = store.subscribe(listener); }).not.toThrow();
    expect(store.getSnapshot().loading).toBe(false);
    expect(store.getSnapshot().error).toBeInstanceOf(UnsupportedOperationError);
    expect(store.getSnapshot().data).toEqual(harness.emptyData);
    expect(listener).toHaveBeenCalledOnce();
    expect(() => { stop!(); store.dispose(); }).not.toThrow();
  });
});

describe('createQueryStore metadata', () => {
  it('starts with empty meta and tracks changes', async () => {
    const adapter = createMemoryAdapter();
    const store = createQueryStore(Post.collection(adapter).query());
    expect(store.getSnapshot().meta).toEqual({ size: 0, empty: true, changes: [] });

    store.subscribe(() => {});
    await flush();
    await adapter.createDocument('posts/a', { title: 'one' });

    expect(store.getSnapshot().meta).toMatchObject({
      size: 1, empty: false, changes: [{ type: 'added', id: 'a', oldIndex: -1, newIndex: 0 }],
    });
  });
});
