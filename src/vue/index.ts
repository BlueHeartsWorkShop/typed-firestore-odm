import { getCurrentInstance, shallowRef, toValue, watchEffect, type MaybeRefOrGetter, type ShallowRef } from 'vue';
import type { ReadOptions } from '../core/conversion';
import type { Document } from '../core/document';
import type { AnyModel, ModelGetData } from '../core/model-types';
import type { QuerySnapshotMeta, TypedQuery } from '../core/query';
import {
  createDocumentStore,
  createQueryStore,
  type DocumentStoreState,
  type QueryStoreState,
  type ReactiveStore,
} from '../core/realtime-store';

export interface VueStoreOptions {
  readonly ssr?: boolean | undefined;
}

export type VueReadOptions = ReadOptions & VueStoreOptions;

export type ReactiveStoreRef<TState> = ShallowRef<TState | undefined> & { readonly stop: () => void };

const EMPTY_ARRAY: readonly never[] = Object.freeze([]);
const EMPTY_META: QuerySnapshotMeta<never> = Object.freeze({
  size: 0,
  empty: true,
  changes: EMPTY_ARRAY,
});

export function isVueSsr(explicit?: boolean): boolean {
  if (explicit !== undefined) return explicit;
  return Boolean(
    (getCurrentInstance() as { isInSSRComponentSetup?: boolean } | null)?.isInSSRComponentSetup,
  );
}

export function useReactiveStore<TState>(
  storeSource: MaybeRefOrGetter<ReactiveStore<TState> | null | undefined>,
  options?: MaybeRefOrGetter<VueStoreOptions | undefined>,
): ReactiveStoreRef<TState> {
  const state = shallowRef<TState | undefined>(undefined);
  const stop = watchEffect((onCleanup) => {
    const store = toValue(storeSource);
    if (!store) {
      state.value = undefined;
      return;
    }
    const opts = toValue(options);
    if (isVueSsr(opts?.ssr)) {
      state.value = store.getServerSnapshot();
      return;
    }
    const unsub = store.subscribe(() => {
      state.value = store.getSnapshot();
    });
    state.value = store.getSnapshot();
    onCleanup(unsub);
  });

  return Object.assign(state, { stop }) as ReactiveStoreRef<TState>;
}

export function useDocument<TModel extends AnyModel>(
  docSource: MaybeRefOrGetter<Document<TModel> | null | undefined>,
  options?: MaybeRefOrGetter<VueReadOptions | undefined>,
): {
  data: ShallowRef<ModelGetData<TModel> | undefined>;
  loading: ShallowRef<boolean>;
  error: ShallowRef<unknown>;
  stop: () => void;
} {
  const data = shallowRef<ModelGetData<TModel> | undefined>(undefined);
  const loading = shallowRef<boolean>(false);
  const error = shallowRef<unknown>(undefined);

  const stop = watchEffect((onCleanup) => {
    const doc = toValue(docSource);
    if (!doc) {
      data.value = undefined;
      loading.value = false;
      error.value = undefined;
      return;
    }
    const optionsVal = toValue(options);
    const { ssr, ...readOptions } = optionsVal ?? {};
    const store = createDocumentStore(doc, readOptions);
    if (isVueSsr(ssr)) {
      const s = store.getServerSnapshot();
      data.value = s.data;
      loading.value = s.loading;
      error.value = s.error;
      return;
    }
    const apply = () => {
      const s = store.getSnapshot();
      data.value = s.data;
      loading.value = s.loading;
      error.value = s.error;
    };
    const unsub = store.subscribe(apply);
    apply();
    onCleanup(unsub);
  });

  return { data, loading, error, stop };
}

export function useQuery<
  TModel extends AnyModel,
  TOut = ModelGetData<TModel>,
  TModelData = ModelGetData<TModel>,
  TRaw = Record<string, unknown>,
>(
  querySource: MaybeRefOrGetter<TypedQuery<TModel, TOut, TModelData, TRaw> | null | undefined>,
  options?: MaybeRefOrGetter<VueReadOptions | undefined>,
): {
  data: ShallowRef<readonly TOut[]>;
  meta: ShallowRef<QuerySnapshotMeta<TOut>>;
  loading: ShallowRef<boolean>;
  error: ShallowRef<unknown>;
  stop: () => void;
} {
  const data = shallowRef<readonly TOut[]>(EMPTY_ARRAY);
  const meta = shallowRef<QuerySnapshotMeta<TOut>>(EMPTY_META as QuerySnapshotMeta<TOut>);
  const loading = shallowRef<boolean>(false);
  const error = shallowRef<unknown>(undefined);

  const stop = watchEffect((onCleanup) => {
    const query = toValue(querySource);
    if (!query) {
      data.value = EMPTY_ARRAY;
      meta.value = EMPTY_META as QuerySnapshotMeta<TOut>;
      loading.value = false;
      error.value = undefined;
      return;
    }
    const optionsVal = toValue(options);
    const { ssr, ...readOptions } = optionsVal ?? {};
    const store = createQueryStore(query, readOptions);
    if (isVueSsr(ssr)) {
      const s = store.getServerSnapshot();
      data.value = s.data;
      meta.value = s.meta;
      loading.value = s.loading;
      error.value = s.error;
      return;
    }
    const apply = () => {
      const s = store.getSnapshot();
      data.value = s.data;
      meta.value = s.meta;
      loading.value = s.loading;
      error.value = s.error;
    };
    const unsub = store.subscribe(apply);
    apply();
    onCleanup(unsub);
  });

  return { data, meta, loading, error, stop };
}

export type { DocumentStoreState, QueryStoreState, ReactiveStore };
