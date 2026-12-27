import type { AdapterBatch, AdapterTransaction, FirestoreAdapter, SetOptions } from '../adapters/types';
import type { ArchiveCollection } from './archive-collection';
import { readModel, readRaw, writeData } from './conversion';
import type { ReadOptions } from './conversion';
import { DocumentNotFoundError } from './document';
import type { Document } from './document';
import type { AnyModel, ModelCreateInput, ModelGetData, ModelSetInput, ModelUpdateInput } from './model';

class TypedWrites {
  constructor(
    private readonly adapter: FirestoreAdapter,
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

  set<M extends AnyModel>(doc: Document<M>, data: ModelSetInput<M>): void;
  set<M extends AnyModel>(doc: Document<M>, data: ModelUpdateInput<M>, options: SetOptions & { merge: true }): void;
  set<M extends AnyModel>(doc: Document<M>, data: ModelSetInput<M> | ModelUpdateInput<M>, options?: SetOptions): void;
  set<M extends AnyModel>(doc: Document<M>, data: ModelSetInput<M> | ModelUpdateInput<M>, options?: SetOptions): void {
    this.requireSameAdapter(doc);
    this.writes.set(doc.path, writeData(doc, 'set', data, options), options);
  }

  update<M extends AnyModel>(doc: Document<M>, data: ModelUpdateInput<M>): void {
    this.requireSameAdapter(doc);
    this.writes.update(doc.path, writeData(doc, 'update', data));
  }

  delete(doc: Document<AnyModel>): void {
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
    return readModel(doc.model, await this.tx.get(doc.path), options);
  }

  async getRaw(doc: Document<AnyModel>): Promise<Record<string, unknown> | undefined> {
    this.requireSameAdapter(doc);
    return readRaw(doc.model, await this.tx.get(doc.path));
  }

  async archive<M extends AnyModel>(doc: Document<M>, archiveCollection: ArchiveCollection<M> = doc.archiveCollection()): Promise<void> {
    this.requireSameAdapter(archiveCollection);
    const target = archiveCollection.doc(doc.id);
    if (target.path === doc.path) throw new TypeError('Document and archive paths must differ');

    const data = await this.getRaw(doc);
    if (data === undefined) throw new DocumentNotFoundError(doc.path, doc.id);
    this.tx.create(target.path, writeData(doc, 'archive', data));
    this.delete(doc);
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
