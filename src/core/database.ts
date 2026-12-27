import type { FirestoreAdapter } from '../adapters/types';
import { ArchiveCollection } from './archive-collection';
import { Collection } from './collection';
import { CollectionGroup } from './collection-group';
import type { AnyModel } from './model';
import { createTypedBatch, runTypedTransaction } from './transaction';
import type { TypedBatch, TypedTransaction } from './transaction';

export type DatabaseCollections<TModels extends Record<string, AnyModel>> = {
  readonly [K in keyof TModels]: Collection<TModels[K]>;
};

export type DatabaseGroups<TModels extends Record<string, AnyModel>> = {
  readonly [K in keyof TModels]: CollectionGroup<TModels[K]>;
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
    collections[key] = new Collection(model, adapter);
    groups[key] = new CollectionGroup(model, adapter);
    archives[key] = new ArchiveCollection(model, adapter);
  }

  return {
    adapter,
    models,
    collections: collections as DatabaseCollections<TModels>,
    groups: groups as DatabaseGroups<TModels>,
    archives: archives as DatabaseArchives<TModels>,
    batch: () => createTypedBatch(adapter),
    transaction: callback => runTypedTransaction(adapter, callback),
  };
}
