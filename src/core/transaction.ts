import type { AdapterBatch, AdapterTransaction, FirestoreAdapter, SetOptions } from '../adapters/types';
import { archiveDocumentInTransaction } from './archiving';
import { prepareSetWrite, readModelData, readRaw, softDeleteUpdate, writeData } from './conversion';
import type { MergeSetOptions, ReadOptions } from './conversion';
import { DocumentNotFoundError } from './errors';
import type { ArchiveCollection, Document } from './references';
import type { AnyModel, ModelCreateInput, ModelGetData, ModelMergeSetInput, ModelSetInput, ModelUpdateInput } from './model-types';

class TypedWrites {
  constructor(
    protected readonly adapter: FirestoreAdapter,
    protected readonly writes: Omit<AdapterTransaction, 'get'>,
  ) {}

  protected requireSameAdapter(reference: { readonly adapter: FirestoreAdapter }): void {
    if (reference.adapter !== this.adapter) {
      throw new TypeError('Document and operation must use the same adapter');
    }
  }

  create<M extends AnyModel>(doc: Document<M>, data: ModelCreateInput<M>): void {
    this.requireSameAdapter(doc);
    this.writes.create(doc.path, writeData(doc, 'create', data));
  }

  set<M extends AnyModel>(doc: Document<M>, data: ModelMergeSetInput<NoInfer<M>>, options: MergeSetOptions): void;
  set<M extends AnyModel>(doc: Document<M>, data: ModelSetInput<NoInfer<M>>, options?: SetOptions): void;
  set<M extends AnyModel>(doc: Document<M>, data: ModelSetInput<M> | ModelMergeSetInput<M>, options?: SetOptions): void {
    this.requireSameAdapter(doc);
    const write = prepareSetWrite(doc, data, options);
    this.writes.set(doc.path, write.data, write.options);
  }

  update<M extends AnyModel>(doc: Document<M>, data: ModelUpdateInput<M>): void {
    this.requireSameAdapter(doc);
    this.writes.update(doc.path, writeData(doc, 'update', data));
  }

  softDelete<M extends AnyModel>(doc: Document<M>): void {
    this.update(doc, softDeleteUpdate(doc.model, 'softDelete'));
  }

  restore<M extends AnyModel>(doc: Document<M>): void {
    this.update(doc, softDeleteUpdate(doc.model, 'restore'));
  }

  delete<M extends AnyModel>(doc: Document<M>): void {
    this.requireSameAdapter(doc);
    this.writes.delete(doc.path);
  }
}

export class TypedTransaction extends TypedWrites {
  constructor(adapter: FirestoreAdapter, private readonly tx: AdapterTransaction) {
    super(adapter, tx);
  }

  async get<M extends AnyModel>(doc: Document<M>, options?: ReadOptions): Promise<ModelGetData<M> | undefined> {
    this.requireSameAdapter(doc);
    const snapshot = await this.tx.get(doc.path);
    const raw = snapshot.exists ? snapshot.data() : undefined;
    if (raw === undefined) return undefined;
    const includeDeleted = options?.includeDeleted ?? doc.defaultIncludeDeleted;
    const { deletedAtField } = doc.model.pipeline;
    if (!includeDeleted && deletedAtField !== undefined &&
      Object.hasOwn(raw, deletedAtField) && raw[deletedAtField] != null) {
      return undefined;
    }
    return readModelData(doc.model, snapshot, raw, options, doc.parentId ?? null);
  }

  async getOrThrow<M extends AnyModel>(doc: Document<M>, options?: ReadOptions): Promise<ModelGetData<M>> {
    const data = await this.get(doc, options);
    if (data === undefined) throw new DocumentNotFoundError(doc.path, doc.id);
    return data;
  }

  /** Reads every document; results keep the order of `docs`. */
  async getMany<M extends AnyModel>(
    docs: readonly Document<M>[],
    options?: ReadOptions,
  ): Promise<readonly (ModelGetData<M> | undefined)[]> {
    return Promise.all(docs.map(doc => this.get(doc, options)));
  }

  async getRaw<M extends AnyModel>(doc: Document<M>): Promise<Record<string, unknown> | undefined> {
    this.requireSameAdapter(doc);
    return readRaw(doc.model, await this.tx.get(doc.path));
  }

  async archive<M extends AnyModel>(doc: Document<M>, archiveCollection: ArchiveCollection<M> = doc.archiveCollection()): Promise<void> {
    this.requireSameAdapter(archiveCollection);
    await archiveDocumentInTransaction(this.adapter, this.tx, doc, archiveCollection.doc(doc.id).path);
  }
}

export class TypedBatch extends TypedWrites {
  constructor(adapter: FirestoreAdapter, private readonly batch: AdapterBatch = adapter.createBatch()) {
    super(adapter, batch);
  }

  commit(): Promise<void> {
    return this.batch.commit();
  }
}

export function runTypedTransaction<T>(
  adapter: FirestoreAdapter,
  fn: (tx: TypedTransaction) => T | Promise<T>,
): Promise<T> {
  return adapter.runTransaction(tx => fn(new TypedTransaction(adapter, tx)));
}

export function createTypedBatch(adapter: FirestoreAdapter): TypedBatch {
  return new TypedBatch(adapter);
}

export const transaction = { run: runTypedTransaction, batch: createTypedBatch } as const;
