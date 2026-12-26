import type { FirestoreAdapter } from '../adapters/types';
import type { OrderByDirection, WhereFilterOp } from '../types/firestore';
import { TypedQuery } from './collection';
import type { AnyModel, ModelGetData } from './model';

export class CollectionGroup<TModel extends AnyModel> {
  readonly collectionId: string;

  constructor(readonly model: TModel, readonly adapter: FirestoreAdapter) {
    this.collectionId = model.name;
  }

  query(): TypedQuery<TModel> {
    return new TypedQuery(this.model, constraints => this.adapter.queryCollectionGroup(this.collectionId, constraints));
  }

  where(field: string, op: WhereFilterOp, value: unknown): TypedQuery<TModel> {
    return this.query().where(field, op, value);
  }

  orderBy(field: string, direction?: OrderByDirection): TypedQuery<TModel> {
    return this.query().orderBy(field, direction);
  }

  limit(count: number): TypedQuery<TModel> {
    return this.query().limit(count);
  }

  getAll(): Promise<readonly ModelGetData<TModel>[]> {
    return this.query().get();
  }
}
