import type { AggregateResult, FirestoreAdapter } from '../adapters/types';
import type { FieldPath, NumericFieldPath, PathValue, QueryField, SelectResult, WhereValue } from '../types/field-paths';
import type { OrderByDirection, WhereFilterOp } from '../types/firestore';
import { assertCollectionPath, getParentDocumentId, joinPath } from '../types/paths';
import { archiveDocumentInTransaction } from './archiving';
import { assertPathSegment, readRaw } from './conversion';
import type { ReadOptions } from './conversion';
import { DocumentNotFoundError } from './errors';
import type { AnyModel, ModelArchivedData, ModelGetData } from './model-types';
import { TypedQuery } from './query';
import type {
  PageResult, PaginateOptions, QuerySpec, QuerySpecRaw, QuerySpecResult, StreamOptions, TypedAggregateSpec,
} from './query';
import type { Collection } from './collection';
import { Document } from './document';

export interface ArchiveRestoreOptions {
  readonly migrate?: boolean | undefined;
  readonly validate?: boolean | undefined;
  readonly conflict?: 'fail' | 'overwrite' | undefined;
}

type ArchiveProjection<TModel extends AnyModel> =
  TModel['injectId'] extends false
    ? ModelArchivedData<TModel>
    : ModelArchivedData<TModel> & Pick<ModelGetData<TModel>, Extract<'id', keyof ModelGetData<TModel>>>;

export type ArchiveQuery<TModel extends AnyModel> = TypedQuery<
  TModel,
  ArchiveProjection<TModel>,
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
    return new Document(this.model, this.adapter, joinPath(this.path, id), true);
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
      'include',
      true,
      this.adapter.subscribeCollection?.bind(this.adapter, this.path),
      this.adapter.findNearestCollection?.bind(this.adapter, this.path),
      undefined,
      this.path,
      this.adapter,
    );
  }

  query(): ArchiveQuery<TModel>;
  query(
    spec: (QuerySpec<ModelArchivedData<TModel>, undefined> & { readonly select?: undefined }) | undefined,
  ): ArchiveQuery<TModel>;
  query<const TSelect extends readonly FieldPath<ModelArchivedData<TModel>>[]>(
    spec: QuerySpec<ModelArchivedData<TModel>, TSelect> & { readonly select: TSelect },
  ): TypedQuery<
    TModel,
    SelectResult<ArchiveProjection<TModel>, TSelect[number], TModel['injectId']>,
    ModelArchivedData<TModel>,
    QuerySpecRaw<ModelArchivedData<TModel>, ModelArchivedData<TModel>, TSelect, TModel['injectId']>,
    ArchiveProjection<TModel>
  >;
  query<const TSelect extends readonly FieldPath<ModelArchivedData<TModel>>[] | undefined = undefined>(
    spec?: QuerySpec<ModelArchivedData<TModel>, TSelect>,
  ): TypedQuery<
    TModel,
    QuerySpecResult<ArchiveProjection<TModel>, ArchiveProjection<TModel>, TSelect, TModel['injectId']>,
    ModelArchivedData<TModel>,
    QuerySpecRaw<ModelArchivedData<TModel>, ModelArchivedData<TModel>, TSelect, TModel['injectId']>,
    ArchiveProjection<TModel>
  >;
  query(
    spec?: QuerySpec<ModelArchivedData<TModel>, any>,
  ): TypedQuery<TModel, any, ModelArchivedData<TModel>, any, ArchiveProjection<TModel>> {
    const query = this.baseQuery();
    return spec === undefined ? query : query.apply(spec);
  }

  find(
    spec?: QuerySpec<ModelArchivedData<TModel>, undefined> & { readonly select?: undefined },
    options?: ReadOptions,
  ): Promise<readonly ArchiveProjection<TModel>[]>;
  find<const TSelect extends readonly FieldPath<ModelArchivedData<TModel>>[]>(
    spec: QuerySpec<ModelArchivedData<TModel>, TSelect> & { readonly select: TSelect },
    options?: ReadOptions,
  ): Promise<readonly SelectResult<ArchiveProjection<TModel>, TSelect[number], TModel['injectId']>[]>;
  find<const TSelect extends readonly FieldPath<ModelArchivedData<TModel>>[] | undefined = undefined>(
    spec?: QuerySpec<ModelArchivedData<TModel>, TSelect>,
    options?: ReadOptions,
  ): Promise<readonly QuerySpecResult<ArchiveProjection<TModel>, ArchiveProjection<TModel>, TSelect, TModel['injectId']>[]>;
  find(
    spec?: QuerySpec<ModelArchivedData<TModel>, any>,
    options?: ReadOptions,
  ): Promise<readonly any[]> {
    return this.baseQuery().apply(spec ?? {}).get(options);
  }

  findOne(
    spec?: QuerySpec<ModelArchivedData<TModel>, undefined> & { readonly select?: undefined },
    options?: ReadOptions,
  ): Promise<ArchiveProjection<TModel> | undefined>;
  findOne<const TSelect extends readonly FieldPath<ModelArchivedData<TModel>>[]>(
    spec: QuerySpec<ModelArchivedData<TModel>, TSelect> & { readonly select: TSelect },
    options?: ReadOptions,
  ): Promise<SelectResult<ArchiveProjection<TModel>, TSelect[number], TModel['injectId']> | undefined>;
  findOne<const TSelect extends readonly FieldPath<ModelArchivedData<TModel>>[] | undefined = undefined>(
    spec?: QuerySpec<ModelArchivedData<TModel>, TSelect>,
    options?: ReadOptions,
  ): Promise<QuerySpecResult<ArchiveProjection<TModel>, ArchiveProjection<TModel>, TSelect, TModel['injectId']> | undefined>;
  findOne(
    spec?: QuerySpec<ModelArchivedData<TModel>, any>,
    options?: ReadOptions,
  ): Promise<any> {
    return this.baseQuery().apply(spec ?? {}).first(options);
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

  paginate(options: PaginateOptions): Promise<PageResult<ArchiveProjection<TModel>>> {
    return this.query().paginate(options);
  }

  stream(options?: StreamOptions): AsyncGenerator<ArchiveProjection<TModel>, void, void> {
    return this.query().stream(options);
  }

  archiveDocument(sourceDoc: Document<TModel>): Promise<void> {
    return this.adapter.runTransaction(tx =>
      archiveDocumentInTransaction(this.adapter, tx, sourceDoc, this.doc(sourceDoc.id).path),
    );
  }

  async restore(
    id: string,
    targetCollection: Collection<TModel>,
    options?: ArchiveRestoreOptions,
  ): Promise<Document<TModel>> {
    if (targetCollection.adapter !== this.adapter) {
      throw new TypeError('Archive and target collections must use the same adapter');
    }
    const source = this.doc(id);
    const target = targetCollection.doc(id);
    if (source.path === target.path) throw new TypeError('Archive and target paths must differ');

    const { migrate = true, validate = true, conflict = 'fail' } = options ?? {};

    await this.adapter.runTransaction(async tx => {
      const data = readRaw(this.model, await tx.get(source.path));
      if (data === undefined) throw new DocumentNotFoundError(source.path, id);
      const restored = this.model.pipeline.toFirestoreRestore(
        data,
        { id, path: target.path, parentId: target.parentId, mode: 'create' },
        { migrate, validate },
      );
      const { autoTimestamps, createdAtField } = this.model.pipeline;
      const finalData =
        autoTimestamps && Object.hasOwn(data, createdAtField) && data[createdAtField] !== undefined && !Object.hasOwn(restored, createdAtField)
          ? { ...restored, [createdAtField]: data[createdAtField] }
          : restored;
      if (conflict === 'overwrite') {
        tx.set(target.path, finalData);
      } else {
        tx.create(target.path, finalData);
      }
      tx.delete(source.path);
    });
    return target;
  }

  purge(id: string): Promise<void> {
    return this.doc(id).delete();
  }
}
