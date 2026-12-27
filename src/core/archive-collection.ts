import type { FirestoreAdapter } from '../adapters/types';
import { joinPath } from '../types/paths';
import { TypedQuery } from './collection';
import type { Collection } from './collection';
import { assertPathSegment, readRaw } from './conversion';
import { Document, DocumentNotFoundError } from './document';
import type { AnyModel, ModelArchivedData, ModelGetData } from './model';
import { runTypedTransaction } from './transaction';

export class ArchiveCollection<TModel extends AnyModel> {
  readonly path: string;

  constructor(
    readonly model: TModel,
    readonly adapter: FirestoreAdapter,
    path: string = model.archiveCollectionName,
  ) {
    this.path = joinPath(path);
  }

  doc(id: string): Document<TModel> {
    assertPathSegment(id, 'Document ID');
    return new Document(this.model, this.adapter, joinPath(this.path, id));
  }

  async get(id: string): Promise<ModelArchivedData<TModel> | undefined> {
    return await this.getRaw(id) as ModelArchivedData<TModel> | undefined;
  }

  getRaw(id: string): Promise<Record<string, unknown> | undefined> {
    return this.doc(id).getRaw();
  }

  async getAll(): Promise<readonly ModelArchivedData<TModel>[]> {
    return await this.query().getRaw() as readonly ModelArchivedData<TModel>[];
  }

  query(): TypedQuery<TModel, ModelGetData<TModel>, ModelArchivedData<TModel>> {
    return new TypedQuery(
      this.model,
      constraints => this.adapter.queryCollection(this.path, constraints),
      (spec, constraints) => this.adapter.aggregateCollection(this.path, spec, constraints),
    );
  }

  archiveDocument(sourceDoc: Document<TModel>): Promise<void> {
    return runTypedTransaction(this.adapter, tx => tx.archive(sourceDoc, this));
  }

  async restore(id: string, targetCollection: Collection<TModel>): Promise<Document<TModel>> {
    if (targetCollection.adapter !== this.adapter) {
      throw new TypeError('Archive and target collections must use the same adapter');
    }
    const source = this.doc(id);
    const target = targetCollection.doc(id);
    if (source.path === target.path) throw new TypeError('Archive and target paths must differ');

    await this.adapter.runTransaction(async tx => {
      const data = readRaw(this.model, await tx.get(source.path));
      if (data === undefined) throw new DocumentNotFoundError(source.path, id);
      tx.create(target.path, this.model.pipeline.toFirestoreRestore(data, {
        id, path: target.path, parentId: target.parentId, mode: 'create',
      }));
      tx.delete(source.path);
    });
    return target;
  }

  purge(id: string): Promise<void> {
    return this.doc(id).delete();
  }
}
