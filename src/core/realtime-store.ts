/**
 * Minimal reactive store for real-time document/query data, designed for use with
 * React's useSyncExternalStore, Vue/Svelte/Solid/Vanilla for Firestore.
 *
 * Exports:
 * - ReactiveStore for use with external store systems
 * - createDocumentStore, createQueryStore for Firestore Document/Query
 *
 * No external dependencies. Zero framework specifics. Internal ref counting.
 *
 * @module core/realtime-store
 */
import type { Unsubscribe } from '../adapters/types';
import type { ReadOptions } from './conversion';
import type { Document } from './document';
import type { AnyModel, ModelGetData } from './model-types';
import type { QuerySnapshotMeta, TypedQuery } from './query';

// --- Store State Interfaces ---

export interface DocumentStoreState<T> {
    readonly data: T | undefined;
    readonly loading: boolean;
    readonly error: unknown;
}

export interface QueryStoreState<T> {
    readonly data: readonly T[];
    readonly meta: QuerySnapshotMeta<T>;
    readonly loading: boolean;
    readonly error: unknown;
}

export interface ReactiveStore<TState> {
    subscribe(listener: () => void): Unsubscribe;
    getSnapshot(): TState;
    getServerSnapshot(): TState;
    dispose(): void;
}

// --- Internal Minimal ReactiveStore Helper ---

/**
 * Create a ref-counted reactive store wrapper compatible with useSyncExternalStore.
 * Implementation detail for createDocumentStore/createQueryStore.
 */
function createReactiveStore<TState>(
    initialState: TState,
    serverSnapshot: TState,
    connect: (
        onNext: (value: any, meta?: any) => void,
        onError: (error: unknown, current: TState) => void
    ) => Unsubscribe | void
): ReactiveStore<TState> {
    let state = initialState;
    let listeners = new Set<() => void>();
    let unsubscribe: Unsubscribe | undefined;
    let attached = false;
    let disposed = false;
    let generation = 0;

    function notify() {
        for (const fn of [...listeners]) fn();
    }

    function setState(next: TState) {
        if (state !== next) {
            state = next;
            notify();
        }
    }

    function guard(fn: (...args: any[]) => void, myGen: number) {
        return (...args: any[]) => {
            if (!attached || disposed || myGen !== generation) return;
            fn(...args);
        };
    }

    function attach() {
        if (attached || disposed) return;
        attached = true;
        const myGen = generation;
        try {
            unsubscribe = connect(
                guard((value: any, meta: any) => setState(value), myGen),
        guard((err: unknown) => setState(Object.freeze({
          ...state,
          loading: false,
          error: err,
        }) as TState), myGen),
      ) || undefined;
    } catch (e) {
      generation++;
      attached = false;
      unsubscribe = undefined;
      setState(Object.freeze({ ...state, loading: false, error: e }) as TState);
    }
    }

    function detach() {
        generation++;
        attached = false;
        const unsub = unsubscribe;
        unsubscribe = undefined;
        if (typeof unsub === 'function') unsub();
    }

    function subscribe(listener: () => void): Unsubscribe {
        if (disposed) return () => {};
        listeners.add(listener);
        if (!attached) attach();
        let active = true;
        return () => {
            if (!active) return;
            active = false;
            listeners.delete(listener);
            if (listeners.size === 0) detach();
        };
    }

    function getSnapshot() {
        return state;
    }

    function getServerSnapshot() {
        return serverSnapshot;
    }

    function dispose() {
        if (disposed) return;
        disposed = true;
        try {
            detach();
        } finally {
            listeners.clear();
        }
    }

    return {
        subscribe,
        getSnapshot,
        getServerSnapshot,
        dispose,
    };
}

// --- Document Store ---

/**
 * Create a realtime store for a Firestore document.
 *
 * @param doc Firestore document
 * @param options Optional read options
 */
export function createDocumentStore<TModel extends AnyModel>(
    doc: Document<TModel>,
    options?: ReadOptions
): ReactiveStore<DocumentStoreState<ModelGetData<TModel>>> {
    type State = DocumentStoreState<ModelGetData<TModel>>;
    const initial: State = Object.freeze({ data: undefined, loading: true, error: undefined });
    return createReactiveStore(
        initial,
        initial,
        (onNext: (state: State) => void, onError: (error: unknown, current: State) => void) =>
            doc.onSnapshot(
                (data) => onNext(Object.freeze({ data, loading: false, error: undefined })),
                (err) => onError(err, initial),
                options
            )
    );
}

// --- Query Store ---

/**
 * Create a realtime store for a Firestore query.
 *
 * @param query Firestore query
 * @param options Optional read options
 */
export function createQueryStore<TModel extends AnyModel, TOut = ModelGetData<TModel>, TModelData = ModelGetData<TModel>, TRaw = Record<string, unknown>>(
    query: TypedQuery<TModel, TOut, TModelData, TRaw>,
    options?: ReadOptions
): ReactiveStore<QueryStoreState<TOut>> {
    type State = QueryStoreState<TOut>;
    const EMPTY_META: QuerySnapshotMeta<TOut> = Object.freeze({ size: 0, empty: true, changes: Object.freeze([]) });
    const initial: State = Object.freeze({ data: Object.freeze([]), meta: EMPTY_META, loading: true, error: undefined });
    return createReactiveStore(
        initial,
        initial,
        (onNext: (state: State) => void, onError: (error: unknown, current: State) => void) =>
            query.onSnapshot(
                (items, meta) => {
                  const frozenChanges = Object.freeze([...meta.changes]);
                  const frozenMeta = Object.freeze({ ...meta, changes: frozenChanges });
                  const frozenItems = Object.freeze([...items]);
                  onNext(Object.freeze({ data: frozenItems, meta: frozenMeta, loading: false, error: undefined }));
                },
                (err) => onError(err, initial),
                options
            )
    );
}
