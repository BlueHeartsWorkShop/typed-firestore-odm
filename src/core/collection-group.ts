import type { AggregateResult, FirestoreAdapter } from '../adapters/types';
import type {
  FieldPath, NumericFieldPath, PathValue, QueryField, SelectResult, WhereValue,
} from '../types/field-paths';
import type { OrderByDirection, WhereFilterOp } from '../types/firestore';
import { TypedQuery } from './collection';
import type { PageResult, PaginateOptions, StreamOptions, TypedAggregateSpec } from './collection';
import type { ReadOptions } from './conversion';
import type { AnyModel, ModelGetData } from './model';

export class CollectionGroup<TModel extends AnyModel> {
  readonly collectionId: string;

  constructor(readonly model: TModel, readonly adapter: FirestoreAdapter) {
    this.collectionId = model.name;
  }

  query(): TypedQuery<TModel> {
    return new TypedQuery(
      this.model,
      constraints => this.adapter.queryCollectionGroup(this.collectionId, constraints),
      (spec, constraints) => this.adapter.aggregateCollectionGroup(this.collectionId, spec, constraints),
      [],
      true,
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

  getAll(options?: ReadOptions): Promise<readonly ModelGetData<TModel>[]> {
    return this.query().get(options);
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
