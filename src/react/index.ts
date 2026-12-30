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
    const key = optionsKey(options);
    const store = useMemo(() => {
        if (!doc) return null;
        return createDocumentStore(doc, options);
    }, [doc, key]);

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
    const key = optionsKey(options);
    const store = useMemo(() => {
        if (!query) return null;
        return createQueryStore(query, options);
    }, [query, key]);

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
