import type { FirestoreAdapter } from '../adapters/types';
import { setOwnProperty } from '../types/plain-object';
import { CollectionGroup } from './collection-group';
import { ArchiveCollection, Collection } from './references';
import type { AnyModel } from './model-types';
import { createTypedBatch, runTypedTransaction } from './transaction';
import type { TypedBatch, TypedTransaction } from './transaction';

export type DatabaseCollections<TModels extends Record<string, AnyModel>> = {
  readonly [K in keyof TModels]: Collection<TModels[K]>;
};

/** The statically known subcollections of a model. Open-ended maps (`Record<string, …>`) contribute nothing. */
type KnownSubcollections<M> = M extends AnyModel
  ? string extends keyof M['subcollections'] ? never : M['subcollections']
  : never;

type KeysOfUnion<U> = U extends unknown ? keyof U : never;
type ValueOfUnion<U, K> = U extends unknown ? (K extends keyof U ? U[K] : never) : never;

/** Merges the subcollection maps of every model on one level into the next level. */
type NextModelLevel<TLevel> = {
  [K in KeysOfUnion<{ [P in keyof TLevel]: KnownSubcollections<TLevel[P]> }[keyof TLevel]>]:
    ValueOfUnion<{ [P in keyof TLevel]: KnownSubcollections<TLevel[P]> }[keyof TLevel], K>;
};

/** Walks through subcollection levels. Terminates when no more subcollection keys remain. */
type CollectModelLevels<TLevel, TFound> =
  [keyof TLevel] extends [never]
    ? TFound
    : CollectModelLevels<NextModelLevel<TLevel>, TFound & Omit<NextModelLevel<TLevel>, keyof TFound>>;

type FlattenModels<T> = { [K in keyof T]: T[K] } & {};

/** The given models plus all of their nested subcollection models, keyed as declared. */
export type CollectAllModels<TModels extends Record<string, AnyModel>> =
  FlattenModels<CollectModelLevels<TModels, TModels>>;

export type DatabaseGroups<TModels extends Record<string, AnyModel>> = {
  readonly [K in keyof CollectAllModels<TModels>]: CollectAllModels<TModels>[K] extends AnyModel
    ? CollectionGroup<CollectAllModels<TModels>[K]>
    : never;
};

export type DatabaseArchives<TModels extends Record<string, AnyModel>> = {
  readonly [K in keyof TModels]: ArchiveCollection<TModels[K]>;
};

export interface Database<TModels extends Record<string, AnyModel>> {
  readonly adapter: FirestoreAdapter;
  readonly models: TModels;
  readonly collections: DatabaseCollections<TModels>;
  readonly groups: DatabaseGroups<TModels>;
  readonly archives: DatabaseArchives<TModels>;
  /** Runs the callback, then commits. Nothing is committed when the callback throws. */
  batch(callback: (batch: TypedBatch) => void | Promise<void>): Promise<void>;
  batch(): TypedBatch;
  transaction<T>(callback: (tx: TypedTransaction) => T | Promise<T>): Promise<T>;
}

export function createDatabase<const TModels extends Record<string, AnyModel>>(
  adapter: FirestoreAdapter,
  models: TModels,
): Database<TModels> {
  const collections: Record<string, Collection<AnyModel>> = {};
  const groups: Record<string, CollectionGroup<AnyModel>> = {};
  const archives: Record<string, ArchiveCollection<AnyModel>> = {};

  for (const [key, model] of Object.entries(models)) {
    setOwnProperty(collections, key, new Collection(model, adapter));
    setOwnProperty(archives, key, new ArchiveCollection(model, adapter));
  }

  // Breadth-first, so that top-level and shallower keys win on collision.
  const pending: [string, AnyModel][] = Object.entries(models);
  const expanded = new Set<AnyModel>();
  for (const [key, model] of pending) {
    if (!Object.hasOwn(groups, key)) setOwnProperty(groups, key, new CollectionGroup(model, adapter));
    if (expanded.has(model)) continue;
    expanded.add(model);
    pending.push(...Object.entries(model.subcollections));
  }

  function batch(callback: (batch: TypedBatch) => void | Promise<void>): Promise<void>;
  function batch(): TypedBatch;
  function batch(callback?: (batch: TypedBatch) => void | Promise<void>): TypedBatch | Promise<void> {
    const typedBatch = createTypedBatch(adapter);
    if (callback === undefined) return typedBatch;
    return (async () => {
      await callback(typedBatch);
      await typedBatch.commit();
    })();
  }

  return {
    adapter,
    models,
    collections: collections as unknown as DatabaseCollections<TModels>,
    groups: groups as unknown as DatabaseGroups<TModels>,
    archives: archives as unknown as DatabaseArchives<TModels>,
    batch,
    transaction: callback => runTypedTransaction(adapter, callback),
  };
}
