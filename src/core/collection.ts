import { getFieldByPath } from '../adapters/shared';
import type {
  AggregateResult, AggregateSpec, DocumentSnapshotLike, FirestoreAdapter, QueryConstraintSpec,
} from '../adapters/types';
import type {
  FieldPath, NumericFieldPath, PathValue, QueryField, SelectResult, WhereValue,
} from '../types/field-paths';
import type { OrderByDirection, WhereFilterOp } from '../types/firestore';
import { getParentDocumentId, joinPath } from '../types/paths';
import { ArchiveCollection } from './archive-collection';
import { assertPathSegment, readModel, readRaw, siblingCollectionPath, writeData } from './conversion';
import type { ReadOptions } from './conversion';
import { Document } from './document';
import type { AnyModel, ModelCreateInput, ModelGetData, ModelUpdateInput } from './model';

type QuerySource = (constraints: readonly QueryConstraintSpec[]) => Promise<readonly DocumentSnapshotLike[]>;
type AggregateSource = <TSpec extends AggregateSpec>(
  spec: TSpec,
  constraints: readonly QueryConstraintSpec[],
) => Promise<AggregateResult<TSpec>>;

export interface PaginateOptions {
  readonly pageSize: number;
  readonly cursor?: readonly unknown[] | undefined;
  readonly validate?: boolean | undefined;
}

export interface PageResult<T> {
  readonly items: readonly T[];
  readonly nextCursor: readonly unknown[] | undefined;
  readonly hasMore: boolean;
}

export interface StreamOptions {
  readonly pageSize?: number | undefined;
  readonly validate?: boolean | undefined;
}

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
  const runners = Array.from({ length: Math.min(concurrency, chunks.length) }, async () => {
    while (true) {
      const index = nextIndex++;
      const chunk = chunks[index];
      if (chunk === undefined) break;
      await worker(chunk);
    }
  });
  await Promise.all(runners);
}

export type TypedAggregateFieldSpec<T> =
  | { readonly type: 'count' }
  | { readonly type: 'sum'; readonly field: NumericFieldPath<T> }
  | { readonly type: 'average'; readonly field: NumericFieldPath<T> };

export type TypedAggregateSpec<T> = Readonly<Record<string, TypedAggregateFieldSpec<T>>>;

export class TypedQuery<
  TModel extends AnyModel,
  TResult = ModelGetData<TModel>,
  TQuery = ModelGetData<TModel>,
> {
  constructor(
    readonly model: TModel,
    private readonly source: QuerySource,
    private readonly aggregateSource: AggregateSource,
    private readonly constraints: readonly QueryConstraintSpec[] = [],
    private readonly isCollectionGroup = false,
  ) {}

  private append<TNext = TResult>(constraint: QueryConstraintSpec): TypedQuery<TModel, TNext, TQuery> {
    return new TypedQuery(
      this.model,
      this.source,
      this.aggregateSource,
      [...this.constraints, constraint],
      this.isCollectionGroup,
    );
  }

  private resolveReadOptions(options?: ReadOptions): ReadOptions | undefined {
    if (options?.validate !== undefined) return options;
    return this.constraints.some(({ type }) => type === 'select') ? { ...options, validate: false } : options;
  }

  where<P extends QueryField<TQuery>, Op extends WhereFilterOp>(
    field: P,
    op: Op,
    value: WhereValue<P extends '__name__' ? string : PathValue<TQuery, P>, Op>,
  ): TypedQuery<TModel, TResult, TQuery> {
    return this.append({ type: 'where', field, op, value });
  }

  orderBy(field: QueryField<TQuery>, direction?: OrderByDirection): TypedQuery<TModel, TResult, TQuery> {
    return this.append({ type: 'orderBy', field, direction });
  }

  select<const Fields extends readonly FieldPath<TQuery>[]>(
    ...fields: Fields
  ): TypedQuery<TModel, SelectResult<TQuery, Fields[number]>, TQuery> {
    return this.append<SelectResult<TQuery, Fields[number]>>({ type: 'select', fields });
  }

  limit(count: number): TypedQuery<TModel, TResult, TQuery> {
    return this.append({ type: 'limit', count });
  }

  limitToLast(count: number): TypedQuery<TModel, TResult, TQuery> {
    return this.append({ type: 'limitToLast', count });
  }

  startAt(...values: unknown[]): TypedQuery<TModel, TResult, TQuery> {
    return this.append({ type: 'startAt', values });
  }

  startAfter(...values: unknown[]): TypedQuery<TModel, TResult, TQuery> {
    return this.append({ type: 'startAfter', values });
  }

  endAt(...values: unknown[]): TypedQuery<TModel, TResult, TQuery> {
    return this.append({ type: 'endAt', values });
  }

  endBefore(...values: unknown[]): TypedQuery<TModel, TResult, TQuery> {
    return this.append({ type: 'endBefore', values });
  }

  async get(options?: ReadOptions): Promise<readonly TResult[]> {
    const readOptions = this.resolveReadOptions(options);
    return (await this.source(this.constraints)).flatMap(snapshot => {
      const data = readModel(this.model, snapshot, readOptions);
      return data === undefined ? [] : [data as TResult];
    });
  }

  async getRaw(): Promise<readonly Record<string, unknown>[]> {
    return (await this.source(this.constraints)).flatMap(snapshot => {
      const data = readRaw(this.model, snapshot);
      return data === undefined ? [] : [data];
    });
  }

  async first(options?: ReadOptions): Promise<TResult | undefined> {
    const readOptions = this.resolveReadOptions(options);
    const hasLimit = this.constraints.some(({ type }) => type === 'limit' || type === 'limitToLast');
    const query = hasLimit ? this : this.limit(1);
    const snapshot = (await query.source(query.constraints))[0];
    return snapshot === undefined ? undefined : readModel(this.model, snapshot, readOptions) as TResult;
  }

  aggregate<TSpec extends TypedAggregateSpec<TQuery>>(spec: TSpec): Promise<AggregateResult<TSpec>> {
    return this.aggregateSource(spec, this.constraints);
  }

  async count(): Promise<number> {
    return (await this.aggregate({ value: { type: 'count' } })).value;
  }

  async sum(field: NumericFieldPath<TQuery>): Promise<number> {
    return (await this.aggregate({ value: { type: 'sum', field } })).value;
  }

  async average(field: NumericFieldPath<TQuery>): Promise<number | null> {
    return (await this.aggregate({ value: { type: 'average', field } })).value;
  }

  async paginate(options: PaginateOptions): Promise<PageResult<TResult>> {
    if (!Number.isInteger(options.pageSize) || options.pageSize < 1) {
      throw new RangeError('pageSize must be an integer >= 1');
    }
    const explicitOrders = this.constraints.filter(constraint => constraint.type === 'orderBy');
    const hasOrder = explicitOrders.length > 0;
    const orderFields = hasOrder ? explicitOrders.map(constraint => constraint.field) : ['__name__'];
    const effectiveConstraints: QueryConstraintSpec[] = [...this.constraints];
    if (!hasOrder) {
      effectiveConstraints.push({ type: 'orderBy', field: '__name__', direction: 'asc' });
    }
    if (options.cursor !== undefined) {
      effectiveConstraints.push({ type: 'startAfter', values: options.cursor });
    }
    effectiveConstraints.push({ type: 'limit', count: options.pageSize + 1 });

    const snapshots = await this.source(effectiveConstraints);
    const hasMore = snapshots.length > options.pageSize;
    const pageSnapshots = hasMore ? snapshots.slice(0, options.pageSize) : snapshots;
    const lastSnapshot = pageSnapshots.at(-1);
    const nextCursor = hasMore && lastSnapshot !== undefined
      ? orderFields.map(field =>
          field === '__name__'
            ? (this.isCollectionGroup ? lastSnapshot.path : lastSnapshot.id)
            : getFieldByPath(lastSnapshot.data() ?? {}, field),
        )
      : undefined;

    const readOptions = this.resolveReadOptions(
      options.validate === undefined ? undefined : { validate: options.validate },
    );
    const items = pageSnapshots.flatMap(snapshot => {
      const data = readModel(this.model, snapshot, readOptions);
      return data === undefined ? [] : [data as TResult];
    });
    return { items, nextCursor, hasMore };
  }

  async *stream(options?: StreamOptions): AsyncGenerator<TResult, void, void> {
    const pageSize = options?.pageSize ?? 100;
    let cursor: readonly unknown[] | undefined;
    while (true) {
      const page = await this.paginate({ pageSize, cursor, validate: options?.validate });
      for (const item of page.items) {
        yield item;
      }
      if (!page.hasMore || page.nextCursor === undefined) break;
      cursor = page.nextCursor;
    }
  }
}

export class Collection<TModel extends AnyModel> {
  readonly path: string;
  readonly parentId: string | undefined;

  constructor(
    readonly model: TModel,
    readonly adapter: FirestoreAdapter,
    path: string = model.name,
  ) {
    this.path = joinPath(path);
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
    return snapshots.map(snapshot => readModel(this.model, snapshot, options));
  }

  getAll(options?: ReadOptions): Promise<readonly ModelGetData<TModel>[]> {
    return this.query().get(options);
  }

  query(): TypedQuery<TModel> {
    return new TypedQuery(
      this.model,
      constraints => this.adapter.queryCollection(this.path, constraints),
      (spec, constraints) => this.adapter.aggregateCollection(this.path, spec, constraints),
    );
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
    const prepared = items.map(item => ({ doc: this.doc(item.id), data: item.data }));
    await runChunked(prepared, chunkSize, concurrency, async chunk => {
      const batch = this.adapter.createBatch();
      for (const { doc, data } of chunk) {
        batch.update(doc.path, writeData(doc, 'update', data));
      }
      await batch.commit();
    });
  }

  async bulkDelete(ids: readonly string[], options?: BulkWriteOptions): Promise<void> {
    const { chunkSize, concurrency } = resolveBulkOptions(options);
    if (ids.length === 0) return;
    const docs = ids.map(id => this.doc(id));
    await runChunked(docs, chunkSize, concurrency, async chunk => {
      const batch = this.adapter.createBatch();
      for (const doc of chunk) {
        batch.delete(doc.path);
      }
      await batch.commit();
    });
  }

  archiveCollection(): ArchiveCollection<TModel> {
    return new ArchiveCollection(this.model, this.adapter, siblingCollectionPath(this.path, this.model.archiveCollectionName));
  }
}
