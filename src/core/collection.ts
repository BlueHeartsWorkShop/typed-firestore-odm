import type { DocumentSnapshotLike, FirestoreAdapter, QueryConstraintSpec } from '../adapters/types';
import type { OrderByDirection, WhereFilterOp } from '../types/firestore';
import { getParentDocumentId, joinPath } from '../types/paths';
import { ArchiveCollection } from './archive-collection';
import { assertPathSegment, readModel, readRaw, siblingCollectionPath } from './conversion';
import { Document } from './document';
import type { AnyModel, ModelCreateInput, ModelGetData } from './model';

type QuerySource = (constraints: readonly QueryConstraintSpec[]) => Promise<readonly DocumentSnapshotLike[]>;

export class TypedQuery<TModel extends AnyModel> {
  constructor(
    readonly model: TModel,
    private readonly source: QuerySource,
    private readonly constraints: readonly QueryConstraintSpec[] = [],
  ) {}

  private append(constraint: QueryConstraintSpec): TypedQuery<TModel> {
    return new TypedQuery(this.model, this.source, [...this.constraints, constraint]);
  }

  where(field: string, op: WhereFilterOp, value: unknown): TypedQuery<TModel> {
    return this.append({ type: 'where', field, op, value });
  }

  orderBy(field: string, direction?: OrderByDirection): TypedQuery<TModel> {
    return this.append({ type: 'orderBy', field, direction });
  }

  limit(count: number): TypedQuery<TModel> {
    return this.append({ type: 'limit', count });
  }

  limitToLast(count: number): TypedQuery<TModel> {
    return this.append({ type: 'limitToLast', count });
  }

  startAt(...values: unknown[]): TypedQuery<TModel> {
    return this.append({ type: 'startAt', values });
  }

  startAfter(...values: unknown[]): TypedQuery<TModel> {
    return this.append({ type: 'startAfter', values });
  }

  endAt(...values: unknown[]): TypedQuery<TModel> {
    return this.append({ type: 'endAt', values });
  }

  endBefore(...values: unknown[]): TypedQuery<TModel> {
    return this.append({ type: 'endBefore', values });
  }

  async get(): Promise<readonly ModelGetData<TModel>[]> {
    return (await this.source(this.constraints)).flatMap(snapshot => {
      const data = readModel(this.model, snapshot);
      return data === undefined ? [] : [data];
    });
  }

  async getRaw(): Promise<readonly Record<string, unknown>[]> {
    return (await this.source(this.constraints)).flatMap(snapshot => {
      const data = readRaw(this.model, snapshot);
      return data === undefined ? [] : [data];
    });
  }

  async first(): Promise<ModelGetData<TModel> | undefined> {
    const hasLimit = this.constraints.some(({ type }) => type === 'limit' || type === 'limitToLast');
    const query = hasLimit ? this : this.limit(1);
    const snapshot = (await query.source(query.constraints))[0];
    return snapshot === undefined ? undefined : readModel(this.model, snapshot);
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

  getAll(): Promise<readonly ModelGetData<TModel>[]> {
    return this.query().get();
  }

  query(): TypedQuery<TModel> {
    return new TypedQuery(this.model, constraints => this.adapter.queryCollection(this.path, constraints));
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

  archiveCollection(): ArchiveCollection<TModel> {
    return new ArchiveCollection(this.model, this.adapter, siblingCollectionPath(this.path, this.model.archiveCollectionName));
  }
}
