import { useMemo, useSyncExternalStore } from 'react';
import type { ReadOptions } from '../core/conversion';
import type { Document } from '../core/document';
import type { AnyModel, ModelGetData } from '../core/model-types';
import type { TypedQuery } from '../core/query';
import {
    createDocumentStore,
    createQueryStore,
    type DocumentStoreState,
    type QueryStoreState,
    type ReactiveStore,
} from '../core/realtime-store';

const EMPTY_ARRAY = Object.freeze([]);
const EMPTY_META = Object.freeze({ size: 0, empty: true, changes: EMPTY_ARRAY });
const IDLE_DOC_STATE = Object.freeze({ data: undefined, loading: false, error: undefined });
const IDLE_QUERY_STATE = Object.freeze({ data: EMPTY_ARRAY, meta: EMPTY_META, loading: false, error: undefined });
const noopSubscribe = () => () => {};

let nextObjectId = 1;
const objectIdMap = new WeakMap<object, number>();

function objectId(obj: object): number {
    let id = objectIdMap.get(obj);
    if (id === undefined) {
        id = nextObjectId++;
        objectIdMap.set(obj, id);
    }
    return id;
}

export function documentKey(doc: Document<any> | null | undefined): string {
    if (!doc) return '';
    return JSON.stringify([objectId(doc.adapter), objectId(doc.model), doc.defaultIncludeDeleted ? 1 : 0, doc.path]);
}

export function queryKey(query: TypedQuery<any, any, any, any> | null | undefined): string {
    if (!query) return '';
    return typeof query.toKey === 'function' ? query.toKey() : String(objectId(query));
}

export function optionsKey(options?: ReadOptions): string {
    if (!options) return '';
    return JSON.stringify({
        validate: options.validate,
        includeDeleted: options.includeDeleted,
    });
}

export function useReactiveStore<TState>(store: ReactiveStore<TState>): TState {
    return useSyncExternalStore(store.subscribe, store.getSnapshot, store.getServerSnapshot);
}

export function useDocument<TModel extends AnyModel>(
    doc: Document<TModel> | null | undefined,
    options?: ReadOptions
): DocumentStoreState<ModelGetData<TModel>> {
    type State = DocumentStoreState<ModelGetData<TModel>>;
    const docKey = documentKey(doc);
    const key = optionsKey(options);
    const store = useMemo(() => (doc ? createDocumentStore(doc, options) : null), [docKey, key]);

    const idleStore: ReactiveStore<State> = useMemo(
        () => ({
            subscribe: noopSubscribe,
            getSnapshot: () => IDLE_DOC_STATE as State,
            getServerSnapshot: () => IDLE_DOC_STATE as State,
            dispose: () => {},
        }),
        []
    );

    return useReactiveStore(store || idleStore);
}

export function useQuery<
    TModel extends AnyModel,
    TOut = ModelGetData<TModel>,
    TModelData = ModelGetData<TModel>,
    TRaw = Record<string, unknown>,
>(
    query: TypedQuery<TModel, TOut, TModelData, TRaw> | null | undefined,
    options?: ReadOptions
): QueryStoreState<TOut> {
    type State = QueryStoreState<TOut>;
    const qKey = queryKey(query);
    const key = optionsKey(options);
    const store = useMemo(() => (query ? createQueryStore(query, options) : null), [qKey, key]);

    const idleStore: ReactiveStore<State> = useMemo(
        () => ({
            subscribe: noopSubscribe,
            getSnapshot: () => IDLE_QUERY_STATE as State,
            getServerSnapshot: () => IDLE_QUERY_STATE as State,
            dispose: () => {},
        }),
        []
    );

    return useReactiveStore(store || idleStore);
}

export type { DocumentStoreState, QueryStoreState, ReactiveStore };
