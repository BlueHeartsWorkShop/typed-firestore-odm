import type { AggregateResult, FirestoreAdapter, SetOptions } from '../adapters/types';
import type { FieldPath, NumericFieldPath, PathValue, QueryField, SelectResult, WhereValue } from '../types/field-paths';
import type { OrderByDirection, WhereFilterOp } from '../types/firestore';
import {
  assertCollectionPath, getDocumentIdFromPath, getDocumentParentId, getParentCollectionPath, getParentDocumentId, joinPath, splitPath,
} from '../types/paths';
import { archiveDocumentInTransaction } from './archiving';
import {
  assertPathSegment, bindScopes, prepareSetWrite, readModel, readRaw, siblingCollectionPath, softDeleteUpdate, writeData,
} from './conversion';
import type { MergeSetOptions, ReadOptions } from './conversion';
import { DocumentNotFoundError } from './errors';
import type {
  AnyModel, BoundScopes, ModelArchivedData, ModelCreateInput, ModelGetData, ModelMergeSetInput, ModelSetInput,
  ModelSubcollections, ModelUpdateInput,
} from './model-types';
import { TypedQuery } from './query';
import type {
  PageResult, PaginateOptions, QuerySpec, QuerySpecRaw, QuerySpecResult, StreamOptions, TypedAggregateSpec,
} from './query';

export interface BulkWriteOptions {
  readonly chunkSize?: number | undefined;
  readonly concurrency?: number | undefined;
}

export interface BulkCreateItem<TModel extends AnyModel> {
  readonly id?: string | undefined;
  readonly data: ModelCreateInput<TModel>;
}

export interface BulkUpdateItem<TModel extends AnyModel> {
  readonly id: string;
  readonly data: ModelUpdateInput<TModel>;
}

const DEFAULT_BULK_CHUNK_SIZE = 500;
const MAX_BULK_CHUNK_SIZE = 500;

function resolveBulkOptions(options?: BulkWriteOptions): { chunkSize: number; concurrency: number } {
  const chunkSize = options?.chunkSize ?? DEFAULT_BULK_CHUNK_SIZE;
  if (!Number.isInteger(chunkSize) || chunkSize < 1 || chunkSize > MAX_BULK_CHUNK_SIZE) {
    throw new RangeError(`chunkSize must be an integer between 1 and ${MAX_BULK_CHUNK_SIZE}`);
  }
  const concurrency = options?.concurrency ?? 1;
  if (!Number.isInteger(concurrency) || concurrency < 1) {
    throw new RangeError('concurrency must be an integer >= 1');
  }
  return { chunkSize, concurrency };
}

async function runChunked<T>(
  items: readonly T[],
  chunkSize: number,
  concurrency: number,
  worker: (chunk: readonly T[]) => Promise<void>,
): Promise<void> {
  if (items.length === 0) return;
  const chunks: (readonly T[])[] = [];
  for (let i = 0; i < items.length; i += chunkSize) {
    chunks.push(items.slice(i, i + chunkSize));
  }
  if (concurrency === 1 || chunks.length === 1) {
    for (const chunk of chunks) {
      await worker(chunk);
    }
    return;
  }
  let nextIndex = 0;
  let aborted = false;
  const runners = Array.from({ length: Math.min(concurrency, chunks.length) }, async () => {
    try {
      while (!aborted && nextIndex < chunks.length) {
        await worker(chunks[nextIndex++]!);
      }
    } catch (error) {
      aborted = true;
      throw error;
    }
  });
  await Promise.all(runners);
}

export class Collection<in out TModel extends AnyModel> {
  readonly path: string;
  readonly parentId: string | undefined;

  constructor(
    readonly model: TModel,
    readonly adapter: FirestoreAdapter,
    path: string = model.name,
  ) {
    this.path = assertCollectionPath(path);
    this.parentId = getParentDocumentId(this.path);
  }

  doc(id = this.adapter.generateId(this.path)): Document<TModel> {
    assertPathSegment(id, 'Document ID');
    return new Document(this.model, this.adapter, joinPath(this.path, id));
  }

  async create(data: ModelCreateInput<TModel>, id?: string): Promise<Document<TModel>> {
    const document = this.doc(id);
    await document.create(data);
    return document;
  }

  async getMany(ids: readonly string[], options?: ReadOptions): Promise<readonly (ModelGetData<TModel> | undefined)[]> {
    if (ids.length === 0) return [];
    const paths = ids.map(id => {
      assertPathSegment(id, 'Document ID');
      return joinPath(this.path, id);
    });
    const snapshots = await this.adapter.getDocuments(paths);
    return snapshots.map(snapshot => readModel(this.model, snapshot, options, this.parentId ?? null));
  }

  getAll(options?: ReadOptions): Promise<readonly ModelGetData<TModel>[]> {
    return this.query().get(options);
  }

  /** The model's named scopes, each starting from a fresh query on this collection. */
  get scopes(): BoundScopes<NonNullable<TModel['scopes']>> {
    return bindScopes<TModel>(this.model.scopes, () => this.query());
  }

  query<const TSelect extends readonly FieldPath<ModelGetData<TModel>>[] | undefined = undefined>(
    spec: QuerySpec<ModelGetData<TModel>, TSelect> | undefined,
  ): TypedQuery<
    TModel,
    QuerySpecResult<ModelGetData<TModel>, ModelGetData<TModel>, TSelect>,
    ModelGetData<TModel>,
    QuerySpecRaw<Record<string, unknown>, ModelGetData<TModel>, TSelect>
  >;
  query(): TypedQuery<TModel>;
  query(spec?: QuerySpec<ModelGetData<TModel>, any>): TypedQuery<TModel, any, ModelGetData<TModel>, any> {
    const query = new TypedQuery(
      this.model,
      constraints => this.adapter.queryCollection(this.path, constraints),
      (aggregate, constraints) => this.adapter.aggregateCollection(this.path, aggregate, constraints),
      [],
      false,
      this.parentId ?? null,
    );
    return spec === undefined ? query : query.apply(spec);
  }

  find<const TSelect extends readonly FieldPath<ModelGetData<TModel>>[] | undefined = undefined>(
    spec?: QuerySpec<ModelGetData<TModel>, TSelect>,
    options?: ReadOptions,
  ): Promise<readonly QuerySpecResult<ModelGetData<TModel>, ModelGetData<TModel>, TSelect>[]> {
    return this.query().apply<TSelect>(spec ?? {}).get(options);
  }

  findOne<const TSelect extends readonly FieldPath<ModelGetData<TModel>>[] | undefined = undefined>(
    spec?: QuerySpec<ModelGetData<TModel>, TSelect>,
    options?: ReadOptions,
  ): Promise<QuerySpecResult<ModelGetData<TModel>, ModelGetData<TModel>, TSelect> | undefined> {
    return this.query().apply<TSelect>(spec ?? {}).first(options);
  }

  where<P extends QueryField<ModelGetData<TModel>>, Op extends WhereFilterOp>(
    field: P,
    op: Op,
    value: WhereValue<P extends '__name__' ? string : PathValue<ModelGetData<TModel>, P>, Op>,
  ): TypedQuery<TModel> {
    return this.query().where(field, op, value);
  }

  orderBy(field: QueryField<ModelGetData<TModel>>, direction?: OrderByDirection): TypedQuery<TModel> {
    return this.query().orderBy(field, direction);
  }

  select<const Fields extends readonly FieldPath<ModelGetData<TModel>>[]>(
    ...fields: Fields
  ): TypedQuery<TModel, SelectResult<ModelGetData<TModel>, Fields[number]>> {
    return this.query().select(...fields);
  }

  limit(count: number): TypedQuery<TModel> {
    return this.query().limit(count);
  }

  aggregate<TSpec extends TypedAggregateSpec<ModelGetData<TModel>>>(spec: TSpec): Promise<AggregateResult<TSpec>> {
    return this.query().aggregate(spec);
  }

  count(): Promise<number> {
    return this.query().count();
  }

  sum(field: NumericFieldPath<ModelGetData<TModel>>): Promise<number> {
    return this.query().sum(field);
  }

  average(field: NumericFieldPath<ModelGetData<TModel>>): Promise<number | null> {
    return this.query().average(field);
  }

  paginate(options: PaginateOptions): Promise<PageResult<ModelGetData<TModel>>> {
    return this.query().paginate(options);
  }

  stream(options?: StreamOptions): AsyncGenerator<ModelGetData<TModel>, void, void> {
    return this.query().stream(options);
  }

  async bulkCreate(
    items: readonly BulkCreateItem<TModel>[],
    options?: BulkWriteOptions,
  ): Promise<readonly Document<TModel>[]> {
    const { chunkSize, concurrency } = resolveBulkOptions(options);
    if (items.length === 0) return [];
    const prepared = items.map(item => ({ doc: this.doc(item.id), data: item.data }));
    await runChunked(prepared, chunkSize, concurrency, async chunk => {
      const batch = this.adapter.createBatch();
      for (const { doc, data } of chunk) {
        batch.create(doc.path, writeData(doc, 'create', data));
      }
      await batch.commit();
    });
    return prepared.map(({ doc }) => doc);
  }

  async bulkUpdate(items: readonly BulkUpdateItem<TModel>[], options?: BulkWriteOptions): Promise<void> {
    const { chunkSize, concurrency } = resolveBulkOptions(options);
    if (items.length === 0) return;
    const prepared = items.map(({ id, data }) => {
      assertPathSegment(id, 'Document ID');
      return { id, path: joinPath(this.path, id), data };
    });
    await runChunked(prepared, chunkSize, concurrency, async chunk => {
      const batch = this.adapter.createBatch();
      for (const { id, path, data } of chunk) {
        batch.update(path, writeData({ id, path, parentId: this.parentId, model: this.model }, 'update', data));
      }
      await batch.commit();
    });
  }

  async bulkDelete(ids: readonly string[], options?: BulkWriteOptions): Promise<void> {
    const { chunkSize, concurrency } = resolveBulkOptions(options);
    if (ids.length === 0) return;
    const paths = ids.map(id => {
      assertPathSegment(id, 'Document ID');
      return joinPath(this.path, id);
    });
    await runChunked(paths, chunkSize, concurrency, async chunk => {
      const batch = this.adapter.createBatch();
      for (const path of chunk) {
        batch.delete(path);
      }
      await batch.commit();
    });
  }

  archiveCollection(): ArchiveCollection<TModel> {
    return new ArchiveCollection(this.model, this.adapter, siblingCollectionPath(this.path, this.model.archiveCollectionName));
  }
}

export type DocumentSubcollections<TModel extends AnyModel> = {
  readonly [K in keyof ModelSubcollections<TModel> & string]: Collection<ModelSubcollections<TModel>[K]>;
};

export class Document<in out TModel extends AnyModel> {
  readonly id: string;
  readonly path: string;
  readonly parentId: string | undefined;

  constructor(
    readonly model: TModel,
    readonly adapter: FirestoreAdapter,
    path: string,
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
    return readModel(this.model, await this.adapter.getDocument(this.path), options, this.parentId ?? null);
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

  /** Property-style `subcollection()`: `org.sub.projects.doc('p1').sub.tasks`. */
  get sub(): DocumentSubcollections<TModel> {
    const accessors = {};
    for (const key of Object.keys(this.model.subcollections)) {
      Object.defineProperty(accessors, key, {
        enumerable: true,
        get: () => this.subcollection(key as any),
      });
    }
    return accessors as DocumentSubcollections<TModel>;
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

type ArchiveProjection<TModel extends AnyModel> =
  ModelArchivedData<TModel> & Pick<ModelGetData<TModel>, Extract<'id', keyof ModelGetData<TModel>>>;

type ArchiveQuery<TModel extends AnyModel> = TypedQuery<
  TModel,
  ModelGetData<TModel>,
  ModelArchivedData<TModel>,
  ModelArchivedData<TModel>,
  ArchiveProjection<TModel>
>;

export class ArchiveCollection<TModel extends AnyModel> {
  readonly path: string;
  readonly parentId: string | undefined;

  constructor(
    readonly model: TModel,
    readonly adapter: FirestoreAdapter,
    path: string = model.archiveCollectionName,
  ) {
    this.path = assertCollectionPath(path);
    this.parentId = getParentDocumentId(this.path);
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

  getAll(): Promise<readonly ModelArchivedData<TModel>[]> {
    return this.query().getRaw();
  }

  private baseQuery(): ArchiveQuery<TModel> {
    return new TypedQuery(
      this.model,
      constraints => this.adapter.queryCollection(this.path, constraints),
      (aggregate, constraints) => this.adapter.aggregateCollection(this.path, aggregate, constraints),
      [],
      false,
      this.parentId ?? null,
    );
  }

  query<const TSelect extends readonly FieldPath<ModelArchivedData<TModel>>[] | undefined = undefined>(
    spec: QuerySpec<ModelArchivedData<TModel>, TSelect> | undefined,
  ): TypedQuery<
    TModel,
    QuerySpecResult<ModelGetData<TModel>, ArchiveProjection<TModel>, TSelect>,
    ModelArchivedData<TModel>,
    QuerySpecRaw<ModelArchivedData<TModel>, ModelArchivedData<TModel>, TSelect>,
    ArchiveProjection<TModel>
  >;
  query(): ArchiveQuery<TModel>;
  query(
    spec?: QuerySpec<ModelArchivedData<TModel>, any>,
  ): TypedQuery<TModel, any, ModelArchivedData<TModel>, any, ArchiveProjection<TModel>> {
    const query = this.baseQuery();
    return spec === undefined ? query : query.apply(spec);
  }

  find<const TSelect extends readonly FieldPath<ModelArchivedData<TModel>>[] | undefined = undefined>(
    spec?: QuerySpec<ModelArchivedData<TModel>, TSelect>,
    options?: ReadOptions,
  ): Promise<readonly QuerySpecResult<ModelGetData<TModel>, ArchiveProjection<TModel>, TSelect>[]> {
    return this.baseQuery().apply<TSelect>(spec ?? {}).get(options);
  }

  findOne<const TSelect extends readonly FieldPath<ModelArchivedData<TModel>>[] | undefined = undefined>(
    spec?: QuerySpec<ModelArchivedData<TModel>, TSelect>,
    options?: ReadOptions,
  ): Promise<QuerySpecResult<ModelGetData<TModel>, ArchiveProjection<TModel>, TSelect> | undefined> {
    return this.baseQuery().apply<TSelect>(spec ?? {}).first(options);
  }

  where<P extends QueryField<ModelArchivedData<TModel>>, Op extends WhereFilterOp>(
    field: P,
    op: Op,
    value: WhereValue<P extends '__name__' ? string : PathValue<ModelArchivedData<TModel>, P>, Op>,
  ): ArchiveQuery<TModel> {
    return this.query().where(field, op, value);
  }

  orderBy(field: QueryField<ModelArchivedData<TModel>>, direction?: OrderByDirection): ArchiveQuery<TModel> {
    return this.query().orderBy(field, direction);
  }

  select<const Fields extends readonly FieldPath<ModelArchivedData<TModel>>[]>(
    ...fields: Fields
  ) {
    return this.query().select(...fields);
  }

  limit(count: number): ArchiveQuery<TModel> {
    return this.query().limit(count);
  }

  aggregate<TSpec extends TypedAggregateSpec<ModelArchivedData<TModel>>>(spec: TSpec): Promise<AggregateResult<TSpec>> {
    return this.query().aggregate(spec);
  }

  count(): Promise<number> {
    return this.query().count();
  }

  sum(field: NumericFieldPath<ModelArchivedData<TModel>>): Promise<number> {
    return this.query().sum(field);
  }

  average(field: NumericFieldPath<ModelArchivedData<TModel>>): Promise<number | null> {
    return this.query().average(field);
  }

  paginate(options: PaginateOptions): Promise<PageResult<ModelGetData<TModel>>> {
    return this.query().paginate(options);
  }

  stream(options?: StreamOptions): AsyncGenerator<ModelGetData<TModel>, void, void> {
    return this.query().stream(options);
  }

  archiveDocument(sourceDoc: Document<TModel>): Promise<void> {
    return this.adapter.runTransaction(tx =>
      archiveDocumentInTransaction(this.adapter, tx, sourceDoc, this.doc(sourceDoc.id).path),
    );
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
