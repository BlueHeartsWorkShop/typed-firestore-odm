import type { AggregateResult, FirestoreAdapter, SnapshotErrorHandler, Unsubscribe } from '../adapters/types';
import type { FieldPath, NumericFieldPath, PathValue, QueryField, SelectResult, WhereValue } from '../types/field-paths';
import type { OrderByDirection, VectorValueLike, WhereFilterOp } from '../types/firestore';
import { assertCollectionPath, getParentDocumentId, joinPath } from '../types/paths';
import { getFieldByPath } from '../types/object-path';
import { applyDerive } from '../converters/derive';
import { bulkCreate, bulkDelete, bulkUpdate } from './bulk';
import type { BulkCreateItem, BulkUpdateItem, BulkWriteOptions } from './bulk';
import { assertPathSegment, bindScopes, readModelData, siblingCollectionPath } from './conversion';
import type { ReadOptions } from './conversion';
import type { AnyModel, BoundScopes, ModelCreateInput, ModelGetData } from './model-types';
import { TypedQuery } from './query';
import type {
  FindNearestOptions, PageResult, PaginateOptions, QuerySnapshotMeta, QuerySpec, QuerySpecRaw, QuerySpecResult, StreamOptions,
  TypedAggregateSpec,
} from './query';
import { ArchiveCollection } from './archive-collection';
import { Document } from './document';
import { resolveCollectionIncludes } from './include';
import type { IncludedResult, IncludeSpec } from './include';
import type { QueryStoreState, ReactiveStore } from './realtime-store';

// Firestore semantics: documents missing `deletedAtField` are active in point reads/`getMany()`,
// whereas `where(deletedAtField, '==', null)` queries only match documents where the field is explicitly `null`.
function isSoftDeleted(model: AnyModel, data: Record<string, unknown> | undefined): boolean {
  const { deletedAtField } = model.pipeline;
  return deletedAtField !== undefined && data !== undefined &&
    Object.hasOwn(data, deletedAtField) && data[deletedAtField] != null;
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

  private computeKey(parts: Readonly<Record<string, unknown>>): string {
    const keySpec = this.model.key;
    if (keySpec === undefined) {
      throw new Error(`Model "${this.model.name}" does not declare a composite key`);
    }
    let id: string;
    if (Array.isArray(keySpec)) {
      if (keySpec.length === 0) {
        throw new RangeError(`Composite key for model "${this.model.name}" must specify at least one field`);
      }
      const values = keySpec.map(field => {
        const value = getFieldByPath(parts, field);
        if (typeof value !== 'string' && typeof value !== 'number') {
          throw new TypeError(`Composite key field "${field}" must be a non-empty string or finite number for model "${this.model.name}"`);
        }
        if (typeof value === 'number' && !Number.isFinite(value)) {
          throw new TypeError(`Composite key field "${field}" must be finite for model "${this.model.name}"`);
        }
        const text = String(value);
        if (text === '') {
          throw new TypeError(`Missing composite key field "${field}" for model "${this.model.name}"`);
        }
        if (keySpec.length > 1 && text.includes(':')) {
          throw new TypeError(`Composite key field "${field}" must not contain ":" delimiter`);
        }
        return text;
      });
      id = values.join(':');
    } else {
      id = String(keySpec).replace(/\$\{([A-Za-z_][A-Za-z0-9_.]*)\}/g, (_, field: string) => {
        const value = getFieldByPath(parts, field);
        if (typeof value !== 'string' && typeof value !== 'number') {
          throw new TypeError(`Composite key field "${field}" must be a non-empty string or finite number for model "${this.model.name}"`);
        }
        if (typeof value === 'number' && !Number.isFinite(value)) {
          throw new TypeError(`Composite key field "${field}" must be finite for model "${this.model.name}"`);
        }
        const text = String(value);
        if (text === '') {
          throw new TypeError(`Missing composite key field "${field}" for model "${this.model.name}"`);
        }
        return text;
      });
    }
    assertPathSegment(id, 'Document ID');
    return id;
  }

  docByKey(parts: Readonly<Record<string, string | number>>): Document<TModel> {
    return this.doc(this.computeKey(parts));
  }

  async create(data: ModelCreateInput<TModel>, id?: string): Promise<Document<TModel>> {
    const resolvedId = id ?? (this.model.key !== undefined
      ? this.computeKey(applyDerive(data as Record<string, unknown>, this.model.pipeline.deriveMap, false))
      : undefined);
    const document = this.doc(resolvedId);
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
    return snapshots.map(snapshot => {
      const raw = snapshot.exists ? snapshot.data() : undefined;
      if (raw === undefined) return undefined;
      if (!options?.includeDeleted && isSoftDeleted(this.model, raw)) return undefined;
      return readModelData(this.model, snapshot, raw, options, this.parentId ?? null);
    });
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

  /** The model's named scopes, each starting from a fresh query on this collection. */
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
      constraints => this.adapter.queryCollection(this.path, constraints),
      (aggregate, constraints) => this.adapter.aggregateCollection(this.path, aggregate, constraints),
      [],
      false,
      this.parentId ?? null,
      'active',
      false,
      this.adapter.subscribeCollection?.bind(this.adapter, this.path),
      this.adapter.findNearestCollection?.bind(this.adapter, this.path),
      undefined,
      this.path,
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

  find<
    const TSelect extends readonly FieldPath<ModelGetData<TModel>>[] | undefined = undefined,
    const TInclude extends IncludeSpec<TModel> = IncludeSpec<TModel>,
  >(
    spec: QuerySpec<ModelGetData<TModel>, TSelect> & { readonly include: TInclude },
    options?: ReadOptions,
  ): Promise<readonly IncludedResult<
    QuerySpecResult<ModelGetData<TModel>, ModelGetData<TModel>, TSelect, TModel['injectId']>,
    TModel,
    TInclude
  >[]>;
  find<const TSelect extends readonly FieldPath<ModelGetData<TModel>>[] | undefined = undefined>(
    spec?: QuerySpec<ModelGetData<TModel>, TSelect>,
    options?: ReadOptions,
  ): Promise<readonly QuerySpecResult<ModelGetData<TModel>, ModelGetData<TModel>, TSelect, TModel['injectId']>[]>;
  async find(
    spec?: QuerySpec<ModelGetData<TModel>, any> & { readonly include?: IncludeSpec<TModel> | undefined },
    options?: ReadOptions,
  ): Promise<readonly any[]> {
    const { include, ...querySpec } = spec ?? {};
    const docs = await this.query().apply(querySpec).get(options);
    if (include === undefined) return docs;
    return resolveCollectionIncludes(
      (targetModel, path) => new Collection(targetModel, this.adapter, path),
      this.model,
      this.path,
      docs as readonly object[],
      include as Record<string, unknown>,
      options,
    );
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

  bulkCreate(
    items: readonly BulkCreateItem<TModel>[],
    options?: BulkWriteOptions,
  ): Promise<readonly Document<TModel>[]> {
    return bulkCreate(this.adapter, id => this.doc(id), items, options);
  }

  bulkUpdate(items: readonly BulkUpdateItem<TModel>[], options?: BulkWriteOptions): Promise<void> {
    return bulkUpdate(this.adapter, this.model, this.path, this.parentId, items, options);
  }

  bulkDelete(ids: readonly string[], options?: BulkWriteOptions): Promise<void> {
    return bulkDelete(this.adapter, this.path, ids, options);
  }

  archiveCollection(): ArchiveCollection<TModel> {
    return new ArchiveCollection(this.model, this.adapter, siblingCollectionPath(this.path, this.model.archiveCollectionName));
  }
}
