import type { DocumentSnapshotLike, FirestoreAdapter, SetOptions, SnapshotErrorHandler, Unsubscribe } from '../adapters/types';
import {
  getDocumentIdFromPath, getDocumentParentId, getParentCollectionPath, joinPath, splitPath,
} from '../types/paths';
import {
  assertPathSegment, prepareSetWrite, readModelData, readRaw, siblingCollectionPath, softDeleteUpdate, writeData,
} from './conversion';
import type { MergeSetOptions, ReadOptions } from './conversion';
import { DocumentNotFoundError, InvalidTransitionError, UnsupportedOperationError, VersionConflictError } from './errors';
import type {
  AnyModel, ModelCreateInput, ModelGetData, ModelMergeSetInput, ModelSetInput, ModelSubcollections, ModelUpdateInput,
} from './model-types';
import { ArchiveCollection } from './archive-collection';
import { Collection } from './collection';
import { resolveDocumentIncludes } from './include';
import type { IncludedResult, IncludeSpec } from './include';
import { createDocumentStore } from './realtime-store';
import type { DocumentStoreState, ReactiveStore } from './realtime-store';

export type DocumentSubcollections<TModel extends AnyModel> = {
  readonly [K in keyof ModelSubcollections<TModel> & string]: Collection<ModelSubcollections<TModel>[K]>;
};

// Firestore semantics: documents missing `deletedAtField` are active in point reads/`exists()`,
// whereas `where(deletedAtField, '==', null)` queries only match documents where the field is explicitly `null`.
function isSoftDeleted(model: AnyModel, data: Record<string, unknown> | undefined): boolean {
  const { deletedAtField } = model.pipeline;
  return deletedAtField !== undefined && data !== undefined &&
    Object.hasOwn(data, deletedAtField) && data[deletedAtField] != null;
}

export interface UpdateOptions {
  readonly expectedVersion?: number | undefined;
}

export type DocumentSetOptions = SetOptions & UpdateOptions;
export type DocumentMergeSetOptions = MergeSetOptions & UpdateOptions;

export class Document<in out TModel extends AnyModel> {
  readonly id: string;
  readonly path: string;
  readonly parentId: string | undefined;
  private _sub: DocumentSubcollections<TModel> | undefined;

  constructor(
    readonly model: TModel,
    readonly adapter: FirestoreAdapter,
    path: string,
    readonly defaultIncludeDeleted = false,
  ) {
    const segments = splitPath(path);
    for (const segment of segments) {
      assertPathSegment(segment, 'Document path segment');
    }
    this.path = segments.join('/');
    const id = getDocumentIdFromPath(this.path);
    if (!id) throw new TypeError(`Invalid Firestore document path: ${path}`);
    this.id = id;
    this.parentId = getDocumentParentId(this.path);
  }

  async getRaw(): Promise<Record<string, unknown> | undefined> {
    return readRaw(this.model, await this.adapter.getDocument(this.path));
  }

  async get<const TInclude extends IncludeSpec<TModel> | undefined = undefined>(
    options?: ReadOptions & { readonly include?: TInclude | undefined },
  ): Promise<IncludedResult<ModelGetData<TModel>, TModel, TInclude> | undefined> {
    const data = this.readSnapshot(await this.adapter.getDocument(this.path), options);
    if (data === undefined || options?.include === undefined || typeof data !== 'object' || data === null) {
      return data as IncludedResult<ModelGetData<TModel>, TModel, TInclude> | undefined;
    }
    return resolveDocumentIncludes(
      (targetModel, path) => new Collection(targetModel, this.adapter, path),
      this.model,
      this.path,
      data,
      options.include as Record<string, unknown>,
    ) as Promise<IncludedResult<ModelGetData<TModel>, TModel, TInclude> | undefined>;
  }

  private readSnapshot(snapshot: DocumentSnapshotLike, options?: ReadOptions): ModelGetData<TModel> | undefined {
    const raw = snapshot.exists ? snapshot.data() : undefined;
    if (raw === undefined) return undefined;
    const includeDeleted = options?.includeDeleted ?? this.defaultIncludeDeleted;
    if (!includeDeleted && isSoftDeleted(this.model, raw)) return undefined;
    return readModelData(this.model, snapshot, raw, options, this.parentId ?? null);
  }

  onSnapshot(
    onNext: (data: ModelGetData<TModel> | undefined) => void,
    onError?: SnapshotErrorHandler,
    options?: ReadOptions,
  ): Unsubscribe {
    if (this.adapter.subscribeDocument === undefined) {
      throw new UnsupportedOperationError('adapter does not support realtime subscriptions', { operation: 'onSnapshot' });
    }

    return this.adapter.subscribeDocument(this.path, snapshot => {
      let data: ModelGetData<TModel> | undefined;
      try {
        data = this.readSnapshot(snapshot, options);
      } catch (error) {
        if (onError === undefined) throw error;
        onError(error);
        return;
      }
      onNext(data);
    }, onError);
  }

  store(options?: ReadOptions): ReactiveStore<DocumentStoreState<ModelGetData<TModel>>> {
    return createDocumentStore(this, options);
  }

  async getOrThrow(options?: ReadOptions): Promise<ModelGetData<TModel>> {
    const data = await this.get(options);
    if (data === undefined) throw new DocumentNotFoundError(this.path, this.id);
    return data;
  }

  async exists(options?: Pick<ReadOptions, 'includeDeleted'>): Promise<boolean> {
    const snapshot = await this.adapter.getDocument(this.path);
    if (!snapshot.exists) return false;
    const includeDeleted = options?.includeDeleted ?? this.defaultIncludeDeleted;
    if (!includeDeleted && this.model.pipeline.deletedAtField !== undefined) {
      return !isSoftDeleted(this.model, snapshot.data());
    }
    return true;
  }

  async create(data: ModelCreateInput<TModel>): Promise<void> {
    await this.adapter.createDocument(this.path, writeData(this, 'create', data));
  }

  set(data: ModelMergeSetInput<TModel>, options: DocumentMergeSetOptions): Promise<void>;
  set(data: ModelSetInput<TModel>, options?: DocumentSetOptions): Promise<void>;
  async set(data: ModelSetInput<TModel> | ModelMergeSetInput<TModel>, options?: DocumentSetOptions): Promise<void> {
    if (options?.expectedVersion !== undefined) {
      const lockField = this.model.pipeline.lockField;
      if (lockField === undefined) {
        throw new Error('expectedVersion requires optimisticLock to be enabled on the model');
      }
      const { expectedVersion, ...adapterOptions } = options;
      const hasAdapterOptions = Object.keys(adapterOptions).length > 0;
      await this.adapter.runTransaction(async tx => {
        const snap = await tx.get(this.path);
        if (!snap.exists) throw new DocumentNotFoundError(this.path, this.id);
        const raw = snap.data() ?? {};
        const actual = raw[lockField];
        if (actual !== expectedVersion) {
          throw new VersionConflictError(this.path, expectedVersion, actual);
        }
        const write = prepareSetWrite(
          this,
          { ...(data as Record<string, unknown>), [lockField]: expectedVersion + 1 },
          hasAdapterOptions ? adapterOptions : undefined,
        );
        tx.set(this.path, write.data, write.options);
      });
      return;
    }
    const write = prepareSetWrite(this, data, options);
    await this.adapter.setDocument(this.path, write.data, write.options);
  }

  async update(data: ModelUpdateInput<TModel>, options?: UpdateOptions): Promise<void> {
    if (options?.expectedVersion !== undefined) {
      const lockField = this.model.pipeline.lockField;
      if (lockField === undefined) {
        throw new Error('expectedVersion requires optimisticLock to be enabled on the model');
      }
      const expected = options.expectedVersion;
      await this.adapter.runTransaction(async tx => {
        const snap = await tx.get(this.path);
        if (!snap.exists) throw new DocumentNotFoundError(this.path, this.id);
        const raw = snap.data() ?? {};
        const actual = raw[lockField];
        if (actual !== expected) {
          throw new VersionConflictError(this.path, expected, actual);
        }
        const patch = writeData(this, 'update', {
          ...(data as Record<string, unknown>),
          [lockField]: expected + 1,
        });
        tx.update(this.path, patch);
      });
      return;
    }
    await this.adapter.updateDocument(this.path, writeData(this, 'update', data));
  }

  async transition(
    field: string,
    nextValue: string,
    extraPatch?: ModelUpdateInput<TModel>,
  ): Promise<void> {
    const fieldTransitions = this.model.transitions?.[field];
    if (fieldTransitions === undefined) {
      throw new InvalidTransitionError(field, undefined, nextValue, []);
    }
    const lockField = this.model.pipeline.lockField;
    await this.adapter.runTransaction(async tx => {
      const snap = await tx.get(this.path);
      if (!snap.exists) throw new DocumentNotFoundError(this.path, this.id);
      const raw = snap.data() ?? {};
      const current = raw[field];
      const allowed = typeof current === 'string' && Object.hasOwn(fieldTransitions, current)
        ? fieldTransitions[current]!
        : [];
      if (!allowed.includes(nextValue)) {
        throw new InvalidTransitionError(field, current, nextValue, allowed);
      }
      const nextPayload: Record<string, unknown> = {
        ...(extraPatch as Record<string, unknown> | undefined),
        [field]: nextValue,
      };
      if (lockField !== undefined && typeof raw[lockField] === 'number') {
        nextPayload[lockField] = (raw[lockField] as number) + 1;
      }
      tx.update(this.path, writeData(this, 'update', nextPayload));
    });
  }

  async softDelete(): Promise<void> {
    await this.update(softDeleteUpdate(this.model, 'softDelete'));
  }

  async restore(): Promise<void> {
    await this.update(softDeleteUpdate(this.model, 'restore'));
  }

  /** Shorthand for `set(data, { merge: true })`. */
  merge(data: ModelMergeSetInput<TModel>, options?: UpdateOptions): Promise<void> {
    return this.set(data, { merge: true, ...(options?.expectedVersion === undefined ? {} : { expectedVersion: options.expectedVersion }) });
  }

  delete(): Promise<void> {
    return this.adapter.deleteDocument(this.path);
  }

  archive(archiveCollection = this.archiveCollection()): Promise<void> {
    return archiveCollection.archiveDocument(this);
  }

  /** Property-style `subcollection()`: `org.sub.projects.doc('p1').sub.tasks`. Cached per instance. */
  get sub(): DocumentSubcollections<TModel> {
    if (this._sub === undefined) {
      const accessors = {};
      const cache = new Map<string, unknown>();
      for (const key of Object.keys(this.model.subcollections)) {
        Object.defineProperty(accessors, key, {
          enumerable: true,
          get: () => {
            if (!cache.has(key)) {
              cache.set(key, this.subcollection(key as any));
            }
            return cache.get(key);
          },
        });
      }
      this._sub = accessors as DocumentSubcollections<TModel>;
    }
    return this._sub;
  }

  subcollection<K extends keyof ModelSubcollections<TModel> & string>(
    key: [ModelSubcollections<TModel>[K]] extends [never] ? never : K,
  ): Collection<ModelSubcollections<TModel>[K]> {
    const subcollections: ModelSubcollections<TModel> = this.model.subcollections;
    const model = subcollections[key];
    if (!Object.hasOwn(subcollections, key) || model === undefined) {
      throw new TypeError(`Unknown subcollection: ${key}`);
    }
    return new Collection(model as ModelSubcollections<TModel>[K], this.adapter, joinPath(this.path, model.name));
  }

  archiveCollection(): ArchiveCollection<TModel> {
    const collectionPath = getParentCollectionPath(this.path);
    return new ArchiveCollection(
      this.model,
      this.adapter,
      siblingCollectionPath(collectionPath, this.model.archiveCollectionName),
    );
  }
}
