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

export interface SvelteReadable<T> {
    subscribe(run: (value: T) => void): () => void;
}

export function toSvelteStore<TState>(store: ReactiveStore<TState>): SvelteReadable<TState> {
    return {
        subscribe(run: (value: TState) => void): () => void {
            let emitted = false;
            let hasSyncValue = false;
            let syncValue: TState | undefined;

            const unsub = store.subscribe(() => {
                const current = store.getSnapshot();
                if (!emitted) {
                    hasSyncValue = true;
                    syncValue = current;
                } else {
                    run(current);
                }
            });

            if (!emitted) {
                emitted = true;
                if (hasSyncValue) {
                    run(syncValue as TState);
                } else {
                    run(store.getSnapshot());
                }
            }

            return () => {
                if (typeof unsub === 'function') {
                    unsub();
                }
            };
        },
    };
}

export function documentStore<TModel extends AnyModel>(
    doc: Document<TModel>,
    options?: ReadOptions
): SvelteReadable<DocumentStoreState<ModelGetData<TModel>>> {
    return toSvelteStore(createDocumentStore(doc, options));
}

export function queryStore<
    TModel extends AnyModel,
    TOut = ModelGetData<TModel>,
    TModelData = ModelGetData<TModel>,
    TRaw = Record<string, unknown>,
>(
    query: TypedQuery<TModel, TOut, TModelData, TRaw>,
    options?: ReadOptions
): SvelteReadable<QueryStoreState<TOut>> {
    return toSvelteStore(createQueryStore(query, options));
}

export type { DocumentStoreState, QueryStoreState, ReactiveStore };
