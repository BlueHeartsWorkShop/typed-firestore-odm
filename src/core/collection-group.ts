import type { AggregateResult, FirestoreAdapter, SnapshotErrorHandler, Unsubscribe } from '../adapters/types';
import type {
  FieldPath, NumericFieldPath, PathValue, QueryField, SelectResult, WhereValue,
} from '../types/field-paths';
import type { OrderByDirection, VectorValueLike, WhereFilterOp } from '../types/firestore';
import { TypedQuery } from './query';
import type {
  FindNearestOptions, PageResult, PaginateOptions, QuerySnapshotMeta, QuerySpec, QuerySpecRaw, QuerySpecResult, StreamOptions,
  TypedAggregateSpec,
} from './query';
import { bindScopes } from './conversion';
import type { ReadOptions } from './conversion';
import type { QueryStoreState, ReactiveStore } from './realtime-store';
import type { AnyModel, BoundScopes, ModelGetData } from './model-types';

export class CollectionGroup<TModel extends AnyModel> {
  readonly collectionId: string;

  constructor(readonly model: TModel, readonly adapter: FirestoreAdapter) {
    this.collectionId = model.name;
  }

  /** The model's named scopes, each starting from a fresh query on this collection group. */
  get scopes(): BoundScopes<NonNullable<TModel['scopes']>> {
    return bindScopes<TModel>(this.model.scopes, () => this.query());
  }

  query<const TSelect extends readonly FieldPath<ModelGetData<TModel>>[] | undefined = undefined>(
    spec: QuerySpec<ModelGetData<TModel>, TSelect> | undefined,
  ): TypedQuery<
    TModel,
    QuerySpecResult<ModelGetData<TModel>, ModelGetData<TModel>, TSelect, TModel['injectId']>,
    ModelGetData<TModel>,
    QuerySpecRaw<Record<string, unknown>, ModelGetData<TModel>, TSelect, TModel['injectId']>
  >;
  query(): TypedQuery<TModel>;
  query(spec?: QuerySpec<ModelGetData<TModel>, any>): TypedQuery<TModel, any, ModelGetData<TModel>, any> {
    const query = new TypedQuery(
      this.model,
      constraints => this.adapter.queryCollectionGroup(this.collectionId, constraints),
      (aggregate, constraints) => this.adapter.aggregateCollectionGroup(this.collectionId, aggregate, constraints),
      [],
      true,
      undefined,
      'active',
      false,
      this.adapter.subscribeCollectionGroup?.bind(this.adapter, this.collectionId),
      this.adapter.findNearestCollectionGroup?.bind(this.adapter, this.collectionId),
      undefined,
      this.collectionId,
      this.adapter,
    );
    return spec === undefined ? query : query.apply(spec);
  }

  includeDeleted(): TypedQuery<TModel> {
    return this.query().includeDeleted();
  }

  onlyDeleted(): TypedQuery<TModel> {
    return this.query().onlyDeleted();
  }

  find<const TSelect extends readonly FieldPath<ModelGetData<TModel>>[] | undefined = undefined>(
    spec?: QuerySpec<ModelGetData<TModel>, TSelect>,
    options?: ReadOptions,
  ): Promise<readonly QuerySpecResult<ModelGetData<TModel>, ModelGetData<TModel>, TSelect, TModel['injectId']>[]> {
    return this.query().apply<TSelect>(spec ?? {}).get(options);
  }

  findOne<const TSelect extends readonly FieldPath<ModelGetData<TModel>>[] | undefined = undefined>(
    spec?: QuerySpec<ModelGetData<TModel>, TSelect>,
    options?: ReadOptions,
  ): Promise<QuerySpecResult<ModelGetData<TModel>, ModelGetData<TModel>, TSelect, TModel['injectId']> | undefined> {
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
  ): TypedQuery<TModel, SelectResult<ModelGetData<TModel>, Fields[number], TModel['injectId']>> {
    return this.query().select(...fields);
  }

  limit(count: number): TypedQuery<TModel> {
    return this.query().limit(count);
  }

  getAll(options?: ReadOptions): Promise<readonly ModelGetData<TModel>[]> {
    return this.query().get(options);
  }

  onSnapshot(
    onNext: (items: readonly ModelGetData<TModel>[], meta: QuerySnapshotMeta<ModelGetData<TModel>>) => void,
    onError?: SnapshotErrorHandler,
    options?: ReadOptions,
  ): Unsubscribe {
    return this.query().onSnapshot(onNext, onError, options);
  }

  store(options?: ReadOptions): ReactiveStore<QueryStoreState<ModelGetData<TModel>>> {
    return this.query().store(options);
  }

  findNearest(
    field: FieldPath<ModelGetData<TModel>> | string,
    queryVector: readonly number[] | VectorValueLike,
    options: FindNearestOptions,
  ): Promise<readonly ModelGetData<TModel>[]> {
    return this.query().findNearest(field, queryVector, options);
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
}
