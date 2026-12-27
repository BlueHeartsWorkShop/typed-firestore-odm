import type { FirestoreAdapter, SetOptions } from '../adapters/types';
import { getDocumentIdFromPath, getParentCollectionPath, getParentDocumentId, joinPath } from '../types/paths';
import { ArchiveCollection } from './archive-collection';
import { Collection } from './collection';
import { readModel, readRaw, siblingCollectionPath, writeData } from './conversion';
import type { ReadOptions } from './conversion';
import type { AnyModel, ModelCreateInput, ModelGetData, ModelSetInput, ModelSubcollections, ModelUpdateInput } from './model';

export class DocumentNotFoundError extends Error {
  constructor(readonly path: string, readonly id: string = getDocumentIdFromPath(path) ?? '') {
    super(`Document not found: ${path}`);
    this.name = 'DocumentNotFoundError';
  }
}

export class Document<TModel extends AnyModel> {
  readonly id: string;
  readonly path: string;
  readonly parentId: string | undefined;

  constructor(
    readonly model: TModel,
    readonly adapter: FirestoreAdapter,
    path: string,
  ) {
    this.path = joinPath(path);
    const id = getDocumentIdFromPath(this.path);
    if (!id) throw new TypeError(`Invalid Firestore document path: ${path}`);
    this.id = id;
    this.parentId = getParentDocumentId(getParentCollectionPath(this.path));
  }

  async getRaw(): Promise<Record<string, unknown> | undefined> {
    return readRaw(this.model, await this.adapter.getDocument(this.path));
  }

  async get(options?: ReadOptions): Promise<ModelGetData<TModel> | undefined> {
    return readModel(this.model, await this.adapter.getDocument(this.path), options);
  }

  async getOrThrow(options?: ReadOptions): Promise<ModelGetData<TModel>> {
    const data = await this.get(options);
    if (data === undefined) throw new DocumentNotFoundError(this.path, this.id);
    return data;
  }

  async exists(): Promise<boolean> {
    return (await this.adapter.getDocument(this.path)).exists;
  }

  async create(data: ModelCreateInput<TModel>): Promise<void> {
    await this.adapter.createDocument(this.path, writeData(this, 'create', data));
  }

  set(data: ModelSetInput<TModel>): Promise<void>;
  set(data: ModelUpdateInput<TModel>, options: SetOptions & { merge: true }): Promise<void>;
  set(data: ModelSetInput<TModel> | ModelUpdateInput<TModel>, options?: SetOptions): Promise<void>;
  async set(data: ModelSetInput<TModel> | ModelUpdateInput<TModel>, options?: SetOptions): Promise<void> {
    await this.adapter.setDocument(this.path, writeData(this, 'set', data, options), options);
  }

  async update(data: ModelUpdateInput<TModel>): Promise<void> {
    await this.adapter.updateDocument(this.path, writeData(this, 'update', data));
  }

  delete(): Promise<void> {
    return this.adapter.deleteDocument(this.path);
  }

  archive(archiveCollection = this.archiveCollection()): Promise<void> {
    return archiveCollection.archiveDocument(this);
  }

  subcollection<K extends keyof ModelSubcollections<TModel> & string>(
    key: [ModelSubcollections<TModel>[K]] extends [never] ? never : K,
  ): Collection<ModelSubcollections<TModel>[K]> {
    const subcollections: ModelSubcollections<TModel> = this.model.subcollections;
    const model = subcollections[key];
    if (!Object.hasOwn(subcollections, key) || model === undefined) {
      throw new TypeError(`Unknown subcollection: ${key}`);
    }
    return new Collection(model, this.adapter, joinPath(this.path, model.name));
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
