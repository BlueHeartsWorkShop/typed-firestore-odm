import type { AggregateResult, AggregateSpec, DocumentSnapshotLike, QueryConstraintSpec } from '../adapters/types';
import type { FieldPath, NumericFieldPath, PathValue, QueryField, SelectResult, WhereValue } from '../types/field-paths';
import type { OrderByDirection, WhereFilterOp } from '../types/firestore';
import { getFieldByPath } from '../types/object-path';
import { readModel, readModelData, readRaw } from './conversion';
import type { ReadOptions } from './conversion';
import type { AnyModel, ModelGetData } from './model-types';

type QuerySource = (constraints: readonly QueryConstraintSpec[]) => Promise<readonly DocumentSnapshotLike[]>;
type AggregateSource = <TSpec extends AggregateSpec>(
  spec: TSpec,
  constraints: readonly QueryConstraintSpec[],
) => Promise<AggregateResult<TSpec>>;
type OrderConstraint = Extract<QueryConstraintSpec, { type: 'orderBy' }>;
type CursorConstraint = Extract<QueryConstraintSpec, { values: readonly unknown[] }>;
const inequalityOps: ReadonlySet<WhereFilterOp> = new Set(['<', '<=', '>', '>=', '!=', 'not-in']);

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

export type TypedAggregateFieldSpec<T> =
  | { readonly type: 'count' }
  | { readonly type: 'sum'; readonly field: NumericFieldPath<T> }
  | { readonly type: 'average'; readonly field: NumericFieldPath<T> };

export type TypedAggregateSpec<T> = Readonly<Record<string, TypedAggregateFieldSpec<T>>>;

export class TypedQuery<
  TModel extends AnyModel,
  TResult = ModelGetData<TModel>,
  TQuery = ModelGetData<TModel>,
  TRaw = Record<string, unknown>,
  TProjection = TQuery,
> {
  constructor(
    readonly model: TModel,
    private readonly source: QuerySource,
    private readonly aggregateSource: AggregateSource,
    private readonly constraints: readonly QueryConstraintSpec[] = [],
    private readonly isCollectionGroup = false,
    private readonly knownParentId?: string | null,
  ) {}

  private append<TNext = TResult, TNextRaw = TRaw>(
    constraint: QueryConstraintSpec,
  ): TypedQuery<TModel, TNext, TQuery, TNextRaw, TProjection> {
    return new TypedQuery(
      this.model,
      this.source,
      this.aggregateSource,
      [...this.constraints, constraint],
      this.isCollectionGroup,
      this.knownParentId,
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
  ): TypedQuery<TModel, TResult, TQuery, TRaw, TProjection> {
    return this.append({ type: 'where', field, op, value });
  }

  orderBy(field: QueryField<TQuery>, direction?: OrderByDirection): TypedQuery<TModel, TResult, TQuery, TRaw, TProjection> {
    return this.append({ type: 'orderBy', field, direction });
  }

  select<const Fields extends readonly FieldPath<TQuery>[]>(
    ...fields: Fields
  ): TypedQuery<
    TModel,
    SelectResult<TProjection, Fields[number]>,
    TQuery,
    string extends keyof TRaw ? TRaw : SelectResult<TQuery, Fields[number]>,
    TProjection
  > {
    return this.append({ type: 'select', fields });
  }

  limit(count: number): TypedQuery<TModel, TResult, TQuery, TRaw, TProjection> {
    return this.append({ type: 'limit', count });
  }

  limitToLast(count: number): TypedQuery<TModel, TResult, TQuery, TRaw, TProjection> {
    return this.append({ type: 'limitToLast', count });
  }

  startAt(...values: unknown[]): TypedQuery<TModel, TResult, TQuery, TRaw, TProjection> {
    return this.append({ type: 'startAt', values });
  }

  startAfter(...values: unknown[]): TypedQuery<TModel, TResult, TQuery, TRaw, TProjection> {
    return this.append({ type: 'startAfter', values });
  }

  endAt(...values: unknown[]): TypedQuery<TModel, TResult, TQuery, TRaw, TProjection> {
    return this.append({ type: 'endAt', values });
  }

  endBefore(...values: unknown[]): TypedQuery<TModel, TResult, TQuery, TRaw, TProjection> {
    return this.append({ type: 'endBefore', values });
  }

  async get(options?: ReadOptions): Promise<readonly TResult[]> {
    const readOptions = this.resolveReadOptions(options);
    const items: TResult[] = [];
    for (const snapshot of await this.source(this.constraints)) {
      const data = readModel(this.model, snapshot, readOptions, this.knownParentId);
      if (data !== undefined) items.push(data as TResult);
    }
    return items;
  }

  async getRaw(): Promise<readonly TRaw[]> {
    const items: TRaw[] = [];
    for (const snapshot of await this.source(this.constraints)) {
      const data = readRaw(this.model, snapshot);
      if (data !== undefined) items.push(data as TRaw);
    }
    return items;
  }

  async first(options?: ReadOptions): Promise<TResult | undefined> {
    for (let index = this.constraints.length - 1; index >= 0; index--) {
      const constraint = this.constraints[index]!;
      if (!('count' in constraint)) continue;
      if (constraint.type === 'limitToLast' || constraint.count === 0) {
        const [snapshot] = await this.source(this.constraints);
        return snapshot === undefined
          ? undefined
          : readModel(this.model, snapshot, this.resolveReadOptions(options), this.knownParentId) as TResult | undefined;
      }
      break;
    }
    return (await this.limit(1).get(options))[0];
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
    const orders: OrderConstraint[] = [];
    const bounds: CursorConstraint[] = [];
    const inequalityFields = new Set<string>();
    const effectiveConstraints: QueryConstraintSpec[] = [];
    let selectedFields: readonly string[] | undefined;
    for (const constraint of this.constraints) {
      switch (constraint.type) {
        case 'limit':
        case 'limitToLast':
          throw new Error(`paginate() and stream() do not support ${constraint.type}(). Use pageSize instead.`);
        case 'orderBy': orders.push(constraint); break;
        case 'startAt':
        case 'startAfter':
        case 'endAt':
        case 'endBefore': bounds.push(constraint); break;
        case 'select': selectedFields = constraint.fields; break;
        case 'where':
          if (constraint.field !== '__name__' && inequalityOps.has(constraint.op)) {
            inequalityFields.add(constraint.field);
          }
          effectiveConstraints.push(constraint);
          break;
        default: effectiveConstraints.push(constraint);
      }
    }
    const orderedFields = new Set(orders.map(({ field }) => field));
    if (!orderedFields.has('__name__')) {
      const direction = orders.at(-1)?.direction ?? 'asc';
      const implicitOrders: OrderConstraint[] = [...inequalityFields].sort()
        .filter(field => !orderedFields.has(field))
        .map(field => ({ type: 'orderBy', field, direction }));
      orders.push(...implicitOrders, { type: 'orderBy', field: '__name__', direction });
    }
    if (selectedFields !== undefined) {
      for (const { field } of orders) {
        if (field !== '__name__' && !selectedFields.some(f => f === field || field.startsWith(f + '.'))) {
          throw new Error(`paginate() requires select() to include orderBy field "${field}"`);
        }
      }
      effectiveConstraints.push({ type: 'select', fields: selectedFields });
    }
    effectiveConstraints.push(...orders, ...bounds);
    if (options.cursor !== undefined) {
      effectiveConstraints.push({ type: 'startAfter', values: options.cursor });
    }
    effectiveConstraints.push({ type: 'limit', count: options.pageSize + 1 });

    const snapshots = await this.source(effectiveConstraints);
    const hasMore = snapshots.length > options.pageSize;
    const pageLength = Math.min(snapshots.length, options.pageSize);
    const validate = options.validate ?? (selectedFields === undefined ? undefined : false);
    const readOptions = validate === undefined ? undefined : { validate };
    const lastSnapshot = hasMore ? snapshots[pageLength - 1] : undefined;
    const lastData = lastSnapshot?.exists ? lastSnapshot.data() : undefined;
    let nextCursor: unknown[] | undefined;
    if (lastSnapshot !== undefined) {
      nextCursor = [];
      for (const { field } of orders) {
        nextCursor.push(field === '__name__'
          ? (this.isCollectionGroup ? lastSnapshot.path : lastSnapshot.id)
          : (lastData === undefined ? undefined : getFieldByPath(lastData, field)));
      }
    }
    const items: TResult[] = [];
    for (let index = 0; index < pageLength; index++) {
      const snapshot = snapshots[index]!;
      const data = snapshot === lastSnapshot
        ? readModelData(this.model, snapshot, lastData, readOptions, this.knownParentId)
        : readModel(this.model, snapshot, readOptions, this.knownParentId);
      if (data !== undefined) items.push(data as TResult);
    }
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
