import type { DocumentSnapshotLike, FirestoreAdapter, SetOptions, SnapshotErrorHandler, Unsubscribe } from '../adapters/types';
import {
  getDocumentIdFromPath, getDocumentParentId, getParentCollectionPath, joinPath, splitPath,
} from '../types/paths';
import {
  assertPathSegment, prepareSetWrite, readModelData, readRaw, siblingCollectionPath, softDeleteUpdate, writeData,
} from './conversion';
import type { MergeSetOptions, ReadOptions } from './conversion';
import { DocumentNotFoundError, UnsupportedOperationError } from './errors';
import type {
  AnyModel, ModelCreateInput, ModelGetData, ModelMergeSetInput, ModelSetInput, ModelSubcollections, ModelUpdateInput,
} from './model-types';
import { ArchiveCollection } from './archive-collection';
import { Collection } from './collection';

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

  async get(options?: ReadOptions): Promise<ModelGetData<TModel> | undefined> {
    return this.readSnapshot(await this.adapter.getDocument(this.path), options);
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

  set(data: ModelMergeSetInput<TModel>, options: MergeSetOptions): Promise<void>;
  set(data: ModelSetInput<TModel>, options?: SetOptions): Promise<void>;
  async set(data: ModelSetInput<TModel> | ModelMergeSetInput<TModel>, options?: SetOptions): Promise<void> {
    const write = prepareSetWrite(this, data, options);
    await this.adapter.setDocument(this.path, write.data, write.options);
  }

  async update(data: ModelUpdateInput<TModel>): Promise<void> {
    await this.adapter.updateDocument(this.path, writeData(this, 'update', data));
  }

  async softDelete(): Promise<void> {
    await this.update(softDeleteUpdate(this.model, 'softDelete'));
  }

  async restore(): Promise<void> {
    await this.update(softDeleteUpdate(this.model, 'restore'));
  }

  /** Shorthand for `set(data, { merge: true })`. */
  merge(data: ModelMergeSetInput<TModel>): Promise<void> {
    return this.set(data, { merge: true });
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
