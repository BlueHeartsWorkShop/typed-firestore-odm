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

/** Walks through subcollection levels with a depth limit of 8 to prevent TS2589. */
type CollectModelLevels<TLevel, TFound, TDepth extends readonly unknown[] = []> =
  TDepth['length'] extends 8
    ? TFound
    : [keyof TLevel] extends [never]
      ? TFound
      : CollectModelLevels<
          NextModelLevel<TLevel>,
          TFound & Omit<NextModelLevel<TLevel>, keyof TFound>,
          [...TDepth, unknown]
        >;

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

  // Breadth-first, so that top-level and shallower keys win for identical models.
  // Reject colliding keys or collection names that refer to different Model instances.
  const pending: [string, AnyModel][] = Object.entries(models);
  const expanded = new Set<AnyModel>();
  const groupByCollectionName = new Map<string, { key: string; model: AnyModel }>();
  for (const [key, model] of pending) {
    if (Object.hasOwn(groups, key)) {
      if (groups[key]!.model !== model) {
        throw new Error(
          `Duplicate collection group key "${key}" registered for different models ("${groups[key]!.model.name}" and "${model.name}")`,
        );
      }
    } else {
      const existingByName = groupByCollectionName.get(model.name);
      if (existingByName !== undefined && existingByName.model !== model) {
        throw new Error(
          `Duplicate collection group name "${model.name}" registered under keys "${existingByName.key}" and "${key}" for different models`,
        );
      }
      groupByCollectionName.set(model.name, { key, model });
      setOwnProperty(groups, key, new CollectionGroup(model, adapter));
    }
    if (expanded.has(model)) continue;
    expanded.add(model);
    pending.push(...Object.entries(model.subcollections));
  }

  const checkedParents = new Set<AnyModel>();
  function checkSiblings(siblings: Record<string, AnyModel>, parentPath: string): void {
    const entries = Object.entries(siblings);
    const liveByName = new Map<string, { key: string; model: AnyModel }>();
    const archiveByName = new Map<string, { key: string; model: AnyModel }>();
    const scopeSuffix = parentPath === '' ? '' : ` under "${parentPath}"`;
    for (const [key, model] of entries) {
      const existingLive = liveByName.get(model.name);
      if (existingLive !== undefined && existingLive.model !== model) {
        throw new Error(
          `Duplicate collection name "${model.name}" registered under keys "${existingLive.key}" and "${key}"${scopeSuffix} for different models`,
        );
      }
      liveByName.set(model.name, { key, model });
    }
    for (const [key, model] of entries) {
      const collidingLive = liveByName.get(model.archiveCollectionName);
      if (collidingLive !== undefined) {
        throw new Error(
          `Archive collection name "${model.archiveCollectionName}" for key "${key}"${scopeSuffix} collides with live collection "${collidingLive.key}" ("${collidingLive.model.name}")`,
        );
      }
      const existingArchive = archiveByName.get(model.archiveCollectionName);
      if (existingArchive !== undefined && existingArchive.model !== model) {
        throw new Error(
          `Duplicate archive collection name "${model.archiveCollectionName}" registered under keys "${existingArchive.key}" and "${key}"${scopeSuffix} for different models`,
        );
      }
      archiveByName.set(model.archiveCollectionName, { key, model });
    }
    for (const [key, model] of entries) {
      if (checkedParents.has(model)) continue;
      checkedParents.add(model);
      checkSiblings(model.subcollections, parentPath === '' ? key : `${parentPath}.${key}`);
    }
  }
  checkSiblings(models, '');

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
