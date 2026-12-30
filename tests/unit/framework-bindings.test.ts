import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { effectScope, nextTick, ref, shallowRef } from 'vue';
import { z } from 'zod';
import { createMemoryAdapter, defineModel } from '../../src';
import { createDocumentStore, type ReactiveStore } from '../../src/core/realtime-store';
import { parseModelsYaml } from '../../src/codegen';
import { generateFixturesFromYaml } from '../../src/codegen/fixtures';
import { generateTypesFromYaml } from '../../src/codegen/dts';
import { generateFromYaml, generateIndexesFromYaml } from '../../src/codegen/generator';
import { generateJsonSchemaFromYaml, generateOpenApiFromYaml } from '../../src/codegen/json-schema';
import { generateRulesFromYaml } from '../../src/codegen/rules';
import { generateRulesTestsFromYaml } from '../../src/codegen/rules-test';
import { documentStore, queryStore, toSvelteStore } from '../../src/svelte';
import { isVueSsr, useDocument as useVueDocument, useQuery as useVueQuery, useReactiveStore as useVueReactiveStore } from '../../src/vue';

const flush = () => new Promise<void>(resolve => setTimeout(resolve, 0));

const Task = defineModel({
  name: 'tasks',
  schema: z.object({
    title: z.string(),
    done: z.boolean(),
  }),
});

describe('Svelte readable bindings (./svelte)', () => {
  it('emits synchronously on subscribe and guards against duplicate sync emissions', () => {
    let value = 1;
    const listeners = new Set<() => void>();
    const syncStore: ReactiveStore<number> = {
      subscribe(listener) {
        listeners.add(listener);
        listener(); // Fires synchronously inside subscribe
        return () => {
          listeners.delete(listener);
        };
      },
      getSnapshot: () => value,
      getServerSnapshot: () => 0,
      dispose: () => listeners.clear(),
    };

    const readable = toSvelteStore(syncStore);
    const seen: number[] = [];
    const unsub = readable.subscribe(v => seen.push(v));
    expect(seen).toEqual([1]);

    value = 2;
    for (const fn of listeners) fn();
    expect(seen).toEqual([1, 2]);

    unsub();
    expect(listeners.size).toBe(0);
  });

  it('tracks live documentStore and queryStore updates and detaches on unsubscribe', async () => {
    const adapter = createMemoryAdapter();
    const col = Task.collection(adapter);
    const doc = await col.create({ title: 'Initial', done: false }, 't1');

    const docReadable = documentStore(doc);
    const docStates: Array<{ title?: string | undefined; loading: boolean }> = [];
    const unsubDoc = docReadable.subscribe(s => {
      docStates.push({ title: s.data?.title, loading: s.loading });
    });

    expect(docStates[0]).toEqual({ title: undefined, loading: true });
    await flush();
    expect(docStates.at(-1)).toEqual({ title: 'Initial', loading: false });

    await doc.update({ title: 'Updated' });
    await flush();
    expect(docStates.at(-1)).toEqual({ title: 'Updated', loading: false });
    unsubDoc();

    const queryReadable = queryStore(col.where('done', '==', false));
    const counts: number[] = [];
    const unsubQuery = queryReadable.subscribe(s => counts.push(s.data.length));
    await flush();
    expect(counts.at(-1)).toBe(1);

    await col.create({ title: 'Second', done: false }, 't2');
    await flush();
    expect(counts.at(-1)).toBe(2);

    unsubQuery();
    const countBefore = counts.length;
    await col.create({ title: 'Third', done: false }, 't3');
    await flush();
    expect(counts.length).toBe(countBefore);
  });
});

describe('Vue composable bindings (./vue)', () => {
  it('supports useReactiveStore with reactive source switching and cleanup', () => {
    let valA = 'a1';
    const listenersA = new Set<() => void>();
    const storeA: ReactiveStore<string> = {
      subscribe(fn) {
        listenersA.add(fn);
        return () => listenersA.delete(fn);
      },
      getSnapshot: () => valA,
      getServerSnapshot: () => '',
      dispose: () => listenersA.clear(),
    };
    const storeB: ReactiveStore<string> = {
      subscribe() {
        return () => {};
      },
      getSnapshot: () => 'b1',
      getServerSnapshot: () => '',
      dispose: () => {},
    };

    const source = ref<ReactiveStore<string> | null>(storeA);
    const scope = effectScope();
    const state = scope.run(() => useVueReactiveStore(source))!;
    expect(state.value).toBe('a1');
    expect(listenersA.size).toBe(1);

    valA = 'a2';
    for (const fn of listenersA) fn();
    expect(state.value).toBe('a2');

    source.value = storeB;
    return nextTick().then(() => {
      expect(listenersA.size).toBe(0);
      expect(state.value).toBe('b1');

      source.value = null;
      return nextTick();
    }).then(() => {
      expect(state.value).toBeUndefined();
      scope.stop();
    });
  });

  it('tracks useDocument and useQuery reactively and unsubscribes on stop/scope disposal', async () => {
    const adapter = createMemoryAdapter();
    const col = Task.collection(adapter);
    const doc1 = await col.create({ title: 'One', done: false }, 't1');
    const doc2 = await col.create({ title: 'Two', done: true }, 't2');

    const docRef = shallowRef<typeof doc1 | null>(doc1);
    const queryRef = shallowRef<ReturnType<typeof col.where> | null>(col.where('done', '==', false));

    const scope = effectScope();
    const docState = scope.run(() => useVueDocument(docRef))!;
    const queryState = scope.run(() => useVueQuery(queryRef))!;

    await flush();
    expect(docState.data.value?.title).toBe('One');
    expect(docState.loading.value).toBe(false);
    expect(queryState.data.value).toHaveLength(1);

    docRef.value = doc2;
    await nextTick();
    await flush();
    expect(docState.data.value?.title).toBe('Two');

    docRef.value = null;
    await nextTick();
    expect(docState.data.value).toBeUndefined();
    expect(docState.loading.value).toBe(false);

    queryRef.value = null;
    await nextTick();
    expect(queryState.data.value).toHaveLength(0);

    scope.stop();
  });
});

describe('React hook bindings (./react)', () => {
  it('exposes useReactiveStore, useDocument, useQuery and deterministic optionsKey', async () => {
    const reactModule = await import('../../src/react');
    expect(reactModule.optionsKey(undefined)).toBe('');
    expect(reactModule.optionsKey({ validate: false, includeDeleted: true }))
      .toBe(reactModule.optionsKey({ includeDeleted: true, validate: false }));

    // Minimal dispatcher test to verify React hooks call useMemo / useSyncExternalStore cleanly
    const adapter = createMemoryAdapter();
    const col = Task.collection(adapter);
    const doc = await col.create({ title: 'ReactTask', done: false }, 'r1');

    const internals = (await import('react')).default as unknown as {
      __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE?: { H: unknown };
      __SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED?: { ReactCurrentDispatcher: { current: unknown } };
    };
    const slot = internals.__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE
      ? {
          get: () => internals.__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE!.H,
          set: (v: unknown) => { internals.__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE!.H = v; },
        }
      : {
          get: () => internals.__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED!.ReactCurrentDispatcher.current,
          set: (v: unknown) => { internals.__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED!.ReactCurrentDispatcher.current = v; },
        };

    const prev = slot.get();
    const subscribeSpy = vi.fn();
    slot.set({
      useMemo: (fn: () => unknown) => fn(),
      useSyncExternalStore: (sub: (l: () => void) => () => void, getSnap: () => unknown, getServer: () => unknown) => {
        subscribeSpy(sub, getServer());
        return getSnap();
      },
    });
    try {
      const idleDoc = reactModule.useDocument(null);
      expect(idleDoc).toEqual({ data: undefined, loading: false, error: undefined });

      const activeDoc = reactModule.useDocument(doc);
      expect(activeDoc.loading).toBe(true);

      const idleQuery = reactModule.useQuery(undefined);
      expect(idleQuery.data).toEqual([]);
      expect(idleQuery.loading).toBe(false);

      const activeQuery = reactModule.useQuery(col.where('done', '==', false));
      expect(activeQuery.loading).toBe(true);

      const store = createDocumentStore(doc);
      expect(reactModule.useReactiveStore(store).loading).toBe(true);
      expect(subscribeSpy).toHaveBeenCalledTimes(5);
      store.dispose();
    } finally {
      slot.set(prev);
    }
  });

  it('produces deterministic documentKey/queryKey and reuses memoized stores for inline instances', async () => {
    const reactModule = await import('../../src/react');
    const adapterA = createMemoryAdapter();
    const adapterB = createMemoryAdapter();
    const colA = Task.collection(adapterA);
    const colB = Task.collection(adapterB);

    expect(reactModule.documentKey(null)).toBe('');
    expect(reactModule.documentKey(undefined)).toBe('');
    expect(reactModule.documentKey(colA.doc('r1'))).toBe(reactModule.documentKey(colA.doc('r1')));
    expect(reactModule.documentKey(colA.doc('r1'))).not.toBe(reactModule.documentKey(colA.doc('r2')));
    expect(reactModule.documentKey(colA.doc('r1'))).not.toBe(reactModule.documentKey(colB.doc('r1')));

    expect(reactModule.queryKey(null)).toBe('');
    expect(reactModule.queryKey(undefined)).toBe('');
    expect(reactModule.queryKey(colA.where('done', '==', false)))
      .toBe(reactModule.queryKey(colA.where('done', '==', false)));
    expect(reactModule.queryKey(colA.where('done', '==', false)))
      .not.toBe(reactModule.queryKey(colA.where('done', '==', true)));
    expect(reactModule.queryKey(colA.where('done', '==', false)))
      .not.toBe(reactModule.queryKey(colA.where('done', '==', false).orderBy('title', 'desc')));
    expect(reactModule.queryKey(colA.where('done', '==', false)))
      .not.toBe(reactModule.queryKey(colB.where('done', '==', false)));
    expect(reactModule.queryKey(colA.where('done', '==', false)))
      .not.toBe(reactModule.queryKey(colA.where('done', '==', false).includeDeleted()));
    expect(reactModule.queryKey(colA.where('done', '==', false).includeDeleted()))
      .not.toBe(reactModule.queryKey(colA.where('done', '==', false).onlyDeleted()));

    // Non-enumerable VectorValueLike instances in nearestSpec must not collide
    const makeVec = (values: number[]) => ({
      toArray: () => [...values],
    });
    expect(
      reactModule.queryKey(colA.query({ nearest: { field: 'done', queryVector: makeVec([1, 0]), limit: 2, distanceMeasure: 'COSINE' } })),
    ).not.toBe(
      reactModule.queryKey(colA.query({ nearest: { field: 'done', queryVector: makeVec([0, 1]), limit: 2, distanceMeasure: 'COSINE' } })),
    );

    // Minimal stateful useMemo dispatcher to verify store reuse across renders
    const internals = (await import('react')).default as unknown as {
      __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE?: { H: unknown };
      __SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED?: { ReactCurrentDispatcher: { current: unknown } };
    };
    const slot = internals.__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE
      ? {
          get: () => internals.__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE!.H,
          set: (v: unknown) => { internals.__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE!.H = v; },
        }
      : {
          get: () => internals.__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED!.ReactCurrentDispatcher.current,
          set: (v: unknown) => { internals.__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED!.ReactCurrentDispatcher.current = v; },
        };

    const memos: Array<{ deps: unknown[]; value: unknown }> = [];
    let memoIdx = 0;
    const seenSubscribes: unknown[] = [];
    const prev = slot.get();
    slot.set({
      useMemo: (fn: () => unknown, deps: unknown[]) => {
        const idx = memoIdx++;
        const existing = memos[idx];
        if (existing && existing.deps.length === deps.length && existing.deps.every((d, i) => Object.is(d, deps[i]))) {
          return existing.value;
        }
        const value = fn();
        memos[idx] = { deps, value };
        return value;
      },
      useSyncExternalStore: (sub: unknown, getSnap: () => unknown) => {
        seenSubscribes.push(sub);
        return getSnap();
      },
    });
    try {
      // Render 1
      memoIdx = 0;
      reactModule.useDocument(colA.doc('r1'));
      reactModule.useQuery(colA.where('done', '==', false));

      // Render 2 with fresh inline doc/query objects (same logical key)
      memoIdx = 0;
      reactModule.useDocument(colA.doc('r1'));
      reactModule.useQuery(colA.where('done', '==', false));

      expect(seenSubscribes[0]).toBe(seenSubscribes[2]);
      expect(seenSubscribes[1]).toBe(seenSubscribes[3]);

      // Render 3 with changed path/filter -> must create new stores
      memoIdx = 0;
      reactModule.useDocument(colA.doc('r2'));
      reactModule.useQuery(colA.where('done', '==', true));

      expect(seenSubscribes[0]).not.toBe(seenSubscribes[4]);
      expect(seenSubscribes[1]).not.toBe(seenSubscribes[5]);
    } finally {
      slot.set(prev);
    }
  });
});

describe('SSR guards and Vue stop() handle', () => {
  it('supports useReactiveStore.stop() and SSR mode in Vue without subscribing', async () => {
    let val = 'v1';
    const listeners = new Set<() => void>();
    const subscribeSpy = vi.fn((fn: () => void) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    });
    const store: ReactiveStore<string> = {
      subscribe: subscribeSpy,
      getSnapshot: () => val,
      getServerSnapshot: () => 'server-initial',
      dispose: () => listeners.clear(),
    };

    const state = useVueReactiveStore(store);
    expect(state.value).toBe('v1');
    expect(listeners.size).toBe(1);
    state.stop();
    expect(listeners.size).toBe(0);
    val = 'v2';
    for (const fn of listeners) fn();
    expect(state.value).toBe('v1');

    subscribeSpy.mockClear();
    const ssrState = useVueReactiveStore(store, { ssr: true });
    expect(ssrState.value).toBe('server-initial');
    expect(subscribeSpy).not.toHaveBeenCalled();
    ssrState.stop();

    const adapter = createMemoryAdapter();
    const docSubSpy = vi.spyOn(adapter, 'subscribeDocument');
    const colSubSpy = vi.spyOn(adapter, 'subscribeCollection');
    const col = Task.collection(adapter);
    const doc = await col.create({ title: 'SSR Task', done: false }, 's1');

    const ssrDoc = useVueDocument(doc, { ssr: true });
    expect(ssrDoc.loading.value).toBe(true);
    expect(ssrDoc.data.value).toBeUndefined();
    expect(docSubSpy).not.toHaveBeenCalled();
    ssrDoc.stop();

    const ssrQuery = useVueQuery(col.where('done', '==', false), { ssr: true });
    expect(ssrQuery.loading.value).toBe(true);
    expect(ssrQuery.data.value).toEqual([]);
    expect(colSubSpy).not.toHaveBeenCalled();
    ssrQuery.stop();

    expect(isVueSsr(true)).toBe(true);
    expect(isVueSsr(false)).toBe(false);
    expect(isVueSsr(undefined)).toBe(false);
  });

  it('supports SSR mode in Svelte stores without subscribing', async () => {
    const subscribeSpy = vi.fn(() => () => {});
    const store: ReactiveStore<string> = {
      subscribe: subscribeSpy,
      getSnapshot: () => 'client',
      getServerSnapshot: () => 'server',
      dispose: () => {},
    };
    const seen: string[] = [];
    const unsub = toSvelteStore(store, { ssr: true }).subscribe(v => seen.push(v));
    expect(seen).toEqual(['server']);
    expect(subscribeSpy).not.toHaveBeenCalled();
    unsub();

    const adapter = createMemoryAdapter();
    const docSubSpy = vi.spyOn(adapter, 'subscribeDocument');
    const colSubSpy = vi.spyOn(adapter, 'subscribeCollection');
    const col = Task.collection(adapter);
    const doc = await col.create({ title: 'Svelte SSR', done: false }, 'sv1');

    const docSeen: boolean[] = [];
    documentStore(doc, { ssr: true }).subscribe(s => docSeen.push(s.loading))();
    expect(docSeen).toEqual([true]);
    expect(docSubSpy).not.toHaveBeenCalled();

    const qSeen: boolean[] = [];
    queryStore(col.where('done', '==', false), { ssr: true }).subscribe(s => qSeen.push(s.loading))();
    expect(qSeen).toEqual([true]);
    expect(colSubSpy).not.toHaveBeenCalled();
  });
});

describe('Live Playground Declarative Suite preset', () => {
  it('parses cleanly and compiles all 8 artifacts without errors', () => {
    const vuePath = join(process.cwd(), 'docs/.vitepress/theme/YamlPlayground.vue');
    const source = readFileSync(vuePath, 'utf8');
    const match = source.match(/id:\s*'declarative'[\s\S]*?yaml:\s*`([\s\S]*?)`,/);
    expect(match).not.toBeNull();
    const yaml = match![1]!;

    const config = parseModelsYaml(yaml);
    expect(Object.keys(config.models)).toEqual(['authors', 'articles']);
    expect(generateFromYaml(yaml, { schema: 'zod' })).toContain('articles');
    expect(generateTypesFromYaml(yaml, { register: true })).toContain('interface Register');
    expect(generateRulesFromYaml(yaml)).toContain('isRole_admin()');
    expect(generateRulesTestsFromYaml(yaml)).toContain('describe(');
    expect(generateIndexesFromYaml(yaml, { autoIndexes: true })).toContain('vectorConfig');
    expect(generateJsonSchemaFromYaml(yaml)).toContain('"$defs"');
    expect(generateOpenApiFromYaml(yaml)).toContain('"openapi": "3.1.0"');
    expect(generateFixturesFromYaml(yaml)).toContain('createArticlesFixture');
  });
});
