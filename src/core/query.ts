import { SchemaValidationError } from '../schema/standard-schema';
import { deepFreeze } from '../converters/migrations';
import { validateVectorQuerySpec } from './vector-query';
import type {
  AggregateResult, AggregateSpec, DocumentSnapshotLike, QueryConstraintSpec, QuerySnapshotListener,
  SnapshotErrorHandler, Unsubscribe, VectorQuerySpec,
} from '../adapters/types';
import type { FieldPath, NumericFieldPath, PathValue, QueryField, SelectResult, WhereValue } from '../types/field-paths';
import { isTimestampLike, isVectorValueLike } from '../types/firestore';
import type { OrderByDirection, VectorDistanceMeasure, VectorValueLike, WhereFilterOp } from '../types/firestore';
import { getFieldByPath } from '../types/object-path';
import { isPlainObject, setOwnProperty } from '../types/plain-object';
import { readModelData, readRaw } from './conversion';
import type { ReadOptions } from './conversion';
import { QueryConstraintError, UnsupportedOperationError } from './errors';
import type { AnyModel, ModelGetData } from './model-types';
import { createQueryStore } from './realtime-store';
import type { QueryStoreState, ReactiveStore } from './realtime-store';

type QuerySource = (constraints: readonly QueryConstraintSpec[]) => Promise<readonly DocumentSnapshotLike[]>;
export type QuerySubscribeSource = (
  constraints: readonly QueryConstraintSpec[],
  onNext: QuerySnapshotListener,
  onError?: SnapshotErrorHandler,
) => Unsubscribe;
export type VectorSearchSource = (
  vector: VectorQuerySpec,
  constraints: readonly QueryConstraintSpec[],
) => Promise<readonly DocumentSnapshotLike[]>;
type AggregateSource = <TSpec extends AggregateSpec>(
  spec: TSpec,
  constraints: readonly QueryConstraintSpec[],
) => Promise<AggregateResult<TSpec>>;
type OrderConstraint = Extract<QueryConstraintSpec, { type: 'orderBy' }>;
type CursorConstraint = Extract<QueryConstraintSpec, { values: readonly unknown[] }>;
const inequalityOps: ReadonlySet<WhereFilterOp> = new Set(['<', '<=', '>', '>=', '!=', 'not-in']);

const objectKeyMap = new WeakMap<object, number>();
let nextObjectKeyId = 0;

function getObjectKeyId(obj: object): number {
  if (!objectKeyMap.has(obj)) {
    objectKeyMap.set(obj, nextObjectKeyId++);
  }
  return objectKeyMap.get(obj)!;
}

export type SnapshotChangeType = 'added' | 'modified' | 'removed';

export interface SnapshotChange<T> {
  readonly type: SnapshotChangeType;
  readonly doc: T;
  readonly id: string;
  readonly oldIndex: number;
  readonly newIndex: number;
}

export interface QuerySnapshotMeta<T> {
  readonly size: number;
  readonly empty: boolean;
  readonly changes: readonly SnapshotChange<T>[];
}

function snapshotRawKey(value: unknown, ancestors: object[] = []): string {
  if (value === null) return 'null';
  if (typeof value === 'string') return JSON.stringify(value);
  if (typeof value !== 'object') {
    return `${typeof value}:${Object.is(value, -0) ? '-0' : JSON.stringify(String(value))}`;
  }
  if (value instanceof Date) return `date:${value.getTime()}`;
  if (isTimestampLike(value)) {
    return `timestamp:[${snapshotRawKey(value.seconds)},${snapshotRawKey(value.nanoseconds)}]`;
  }
  if (isVectorValueLike(value)) {
    return `vector:${snapshotRawKey(value.toArray(), ancestors)}`;
  }
  if (value instanceof Uint8Array) return `bytes:[${value.join(',')}]`;
  if (value instanceof RegExp) return `regexp:[${JSON.stringify(value.source)},${value.flags}]`;

  const ancestorIndex = ancestors.lastIndexOf(value);
  if (ancestorIndex !== -1) return `circular:${ancestorIndex}`;
  ancestors.push(value);
  try {
    if (value instanceof Map) {
      const entries = Array.from(value, ([key, entry]) =>
        `[${snapshotRawKey(key, ancestors)},${snapshotRawKey(entry, ancestors)}]`);
      return `map:[${entries.sort().join(',')}]`;
    }
    if (value instanceof Set) {
      const entries = Array.from(value, entry => snapshotRawKey(entry, ancestors));
      return `set:[${entries.sort().join(',')}]`;
    }
    if (Array.isArray(value)) {
      const entries = Array.from(value, (entry, index) =>
        Object.hasOwn(value, index) ? snapshotRawKey(entry, ancestors) : 'hole');
      return `[${entries.join(',')}]`;
    }
    const record = value as Record<string, unknown>;
    const fields = Object.keys(record).sort().map(key =>
      `${JSON.stringify(key)}:${snapshotRawKey(record[key], ancestors)}`);
    return `{${fields.join(',')}}`;
  } finally {
    ancestors.pop();
  }
}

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

export interface FindNearestOptions extends ReadOptions {
  readonly limit: number;
  readonly distanceMeasure: VectorDistanceMeasure;
  readonly distanceResultField?: string | undefined;
  readonly distanceThreshold?: number | undefined;
}

export type SoftDeleteMode = 'active' | 'include' | 'only';

export interface StreamOptions {
  readonly pageSize?: number | undefined;
  readonly validate?: boolean | undefined;
  readonly signal?: AbortSignal | undefined;
  readonly maxPages?: number | undefined;
  readonly maxItems?: number | undefined;
}

function throwIfAborted(signal: AbortSignal | undefined): void {
  if (!signal?.aborted) return;
  if (signal.reason !== undefined) throw signal.reason;
  const err = new Error('The operation was aborted.');
  err.name = 'AbortError';
  throw err;
}

function hasExactKeys(value: object, k1: string, k2: string): boolean {
  const keys = Object.keys(value);
  return keys.length === 2 && Object.hasOwn(value, k1) && Object.hasOwn(value, k2);
}

function cursorTimestampParts(value: object): readonly [number, number] | undefined {
  if (value instanceof Date) {
    const millis = value.getTime();
    if (Number.isNaN(millis)) return [NaN, NaN];
    const seconds = Math.floor(millis / 1000);
    return [seconds, (millis - seconds * 1000) * 1_000_000];
  }
  if (isTimestampLike(value)) return [value.seconds, value.nanoseconds];
  return undefined;
}

function sameValueZero(a: unknown, b: unknown): boolean {
  return a === b || (Number.isNaN(a) && Number.isNaN(b));
}

function isGeoPointLike(value: object): value is { readonly latitude: number; readonly longitude: number } {
  if (value instanceof Date || Array.isArray(value) || value instanceof Map || value instanceof Set ||
    value instanceof RegExp || value instanceof Uint8Array ||
    !('latitude' in value) || typeof value.latitude !== 'number' ||
    !('longitude' in value) || typeof value.longitude !== 'number') {
    return false;
  }
  if (isPlainObject(value)) {
    return Number.isFinite(value.latitude) && Number.isFinite(value.longitude) &&
      hasExactKeys(value, 'latitude', 'longitude');
  }
  const obj: object = value;
  return !('isEqual' in obj) || typeof (obj as { isEqual: unknown }).isEqual === 'function';
}

function isDocRefLike(value: object): value is { readonly id: string; readonly path: string } {
  if (!('path' in value && typeof value.path === 'string' &&
    'id' in value && typeof value.id === 'string' &&
    !('exists' in value))) {
    return false;
  }
  if (isPlainObject(value)) {
    return hasExactKeys(value, 'id', 'path');
  }
  return 'firestore' in value || 'parent' in value;
}

function cursorValuesEqual(a: unknown, b: unknown, depth = 0): boolean {
  if (sameValueZero(a, b)) return true;
  if (depth > 32) return false;
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false;
  const tsA = cursorTimestampParts(a);
  const tsB = cursorTimestampParts(b);
  if (tsA !== undefined || tsB !== undefined) {
    return tsA !== undefined && tsB !== undefined && sameValueZero(tsA[0], tsB[0]) && sameValueZero(tsA[1], tsB[1]);
  }
  if (a instanceof Uint8Array || b instanceof Uint8Array) {
    return a instanceof Uint8Array && b instanceof Uint8Array &&
      a.length === b.length && a.every((byte, i) => byte === b[i]);
  }
  if (a instanceof RegExp || b instanceof RegExp) {
    return a instanceof RegExp && b instanceof RegExp && a.source === b.source && a.flags === b.flags;
  }
  if (a instanceof Map || b instanceof Map) {
    if (!(a instanceof Map) || !(b instanceof Map) || a.size !== b.size) return false;
    const entriesB = [...b.entries()];
    const matched = new Set<number>();
    for (const [keyA, valA] of a.entries()) {
      const index = entriesB.findIndex(
        ([keyB, valB], i) => !matched.has(i) &&
          cursorValuesEqual(keyA, keyB, depth + 1) &&
          cursorValuesEqual(valA, valB, depth + 1),
      );
      if (index === -1) return false;
      matched.add(index);
    }
    return true;
  }
  if (a instanceof Set || b instanceof Set) {
    if (!(a instanceof Set) || !(b instanceof Set) || a.size !== b.size) return false;
    const valuesB = [...b.values()];
    const matched = new Set<number>();
    for (const valA of a.values()) {
      const index = valuesB.findIndex((valB, i) => !matched.has(i) && cursorValuesEqual(valA, valB, depth + 1));
      if (index === -1) return false;
      matched.add(index);
    }
    return true;
  }
  if (isGeoPointLike(a) && isGeoPointLike(b)) {
    return sameValueZero(a.latitude, b.latitude) && sameValueZero(a.longitude, b.longitude);
  }
  if (isDocRefLike(a) && isDocRefLike(b)) {
    return a.path === b.path && a.id === b.id;
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) &&
      a.length === b.length && a.every((item, i) => cursorValuesEqual(item, b[i], depth + 1));
  }
  if (isPlainObject(a) && isPlainObject(b)) {
    const keysA = Object.keys(a);
    const keysB = Object.keys(b);
    return keysA.length === keysB.length &&
      keysA.every(key => Object.hasOwn(b, key) && cursorValuesEqual(a[key], b[key], depth + 1));
  }
  return false;
}

function cursorsEqual(a: readonly unknown[], b: readonly unknown[]): boolean {
  return a.length === b.length && a.every((item, i) => cursorValuesEqual(item, b[i]));
}

export type TypedAggregateFieldSpec<T> =
  | { readonly type: 'count' }
  | { readonly type: 'sum'; readonly field: NumericFieldPath<T> }
  | { readonly type: 'average'; readonly field: NumericFieldPath<T> };

export type TypedAggregateSpec<T> = Readonly<Record<string, TypedAggregateFieldSpec<T>>>;

const OPERATORS: ReadonlyMap<string, WhereFilterOp> = new Map<string, WhereFilterOp>([
  ['==', '=='], ['!=', '!='], ['<', '<'], ['<=', '<='], ['>', '>'], ['>=', '>='],
  ['in', 'in'], ['not-in', 'not-in'], ['array-contains', 'array-contains'], ['array-contains-any', 'array-contains-any'],
  ['eq', '=='], ['ne', '!='], ['lt', '<'], ['lte', '<='], ['gt', '>'], ['gte', '>='],
  ['notIn', 'not-in'], ['arrayContains', 'array-contains'], ['arrayContainsAny', 'array-contains-any'],
]);

interface OperatorAliases {
  readonly eq: '==';
  readonly ne: '!=';
  readonly lt: '<';
  readonly lte: '<=';
  readonly gt: '>';
  readonly gte: '>=';
  readonly notIn: 'not-in';
  readonly arrayContains: 'array-contains';
  readonly arrayContainsAny: 'array-contains-any';
}

export type WhereOperatorMap<V> = {
  readonly [Op in WhereFilterOp]?: WhereValue<V, Op> | undefined;
} & {
  readonly [Alias in keyof OperatorAliases]?: WhereValue<V, OperatorAliases[Alias]> | undefined;
};

/** A plain value means equality; an object made only of operator keys is an operator map. */
export type WhereFieldValue<V> = V | WhereOperatorMap<V> | undefined;

export type WhereSpec<T> = {
  readonly [P in QueryField<T>]?: WhereFieldValue<P extends '__name__' ? string : PathValue<T, P>> | undefined;
};

export type OrderBySpec<T> =
  | readonly { readonly field: QueryField<T>; readonly direction?: OrderByDirection | undefined }[]
  | { readonly [P in QueryField<T>]?: OrderByDirection | undefined };

export interface QueryNearestSpec<TData = any> {
  readonly field: FieldPath<TData> | (string & {});
  readonly queryVector: readonly number[] | VectorValueLike;
  readonly limit: number;
  readonly distanceMeasure: VectorDistanceMeasure;
  readonly distanceResultField?: string | undefined;
  readonly distanceThreshold?: number | undefined;
}

export interface QuerySpec<T, TSelect extends readonly FieldPath<T>[] | undefined = undefined> {
  readonly where?: WhereSpec<T> | undefined;
  readonly orderBy?: OrderBySpec<T> | undefined;
  readonly select?: TSelect | undefined;
  readonly limit?: number | undefined;
  readonly limitToLast?: number | undefined;
  readonly startAt?: readonly unknown[] | undefined;
  readonly startAfter?: readonly unknown[] | undefined;
  readonly endAt?: readonly unknown[] | undefined;
  readonly endBefore?: readonly unknown[] | undefined;
  readonly nearest?: QueryNearestSpec<T> | undefined;
}

/** Result type of a query built from a spec: narrowed only when the spec selects fields. */
export type QuerySpecResult<
  TResult,
  TProjection,
  TSelect,
  TInjectId extends boolean | undefined = true,
> =
  TSelect extends readonly (infer F extends string)[] ? SelectResult<TProjection, F, TInjectId> : TResult;

export type QuerySpecRaw<
  TRaw,
  TQuery,
  TSelect,
  TInjectId extends boolean | undefined = true,
> =
  TSelect extends readonly (infer F extends string)[]
    ? string extends keyof TRaw ? TRaw : SelectResult<TQuery, F, TInjectId>
    : TRaw;

function isOperatorMap(value: unknown): value is Record<string, unknown> {
  if (!isPlainObject(value)) return false;
  const keys = Object.keys(value);
  return keys.length > 0 && keys.every(key => OPERATORS.has(key));
}

/**
 * Copies `raw`'s value at a dot-path into `data`, cloning only the nodes along the path.
 * Returns `data` unchanged when there is nothing to restore or a parent is not a plain object.
 */
function restoreDotPath<T>(data: T, raw: Record<string, unknown>, field: string): T {
  const value = getFieldByPath(raw, field);
  if (value === undefined || typeof data !== 'object' || data === null ||
    getFieldByPath(data as Record<string, unknown>, field) !== undefined) {
    return data;
  }
  const keys = field.split('.');
  const write = (node: Record<string, unknown>, depth: number, frozen: boolean): Record<string, unknown> | undefined => {
    const key = keys[depth]!;
    let next = value;
    if (depth < keys.length - 1) {
      const child = Object.hasOwn(node, key) ? node[key] : undefined;
      if (child !== undefined && !isPlainObject(child)) return undefined;
      // Parents created here inherit the frozen state of the node that holds them.
      const written = write(child ?? {}, depth + 1, child === undefined ? frozen : Object.isFrozen(child));
      if (written === undefined) return undefined;
      next = written;
    }
    const copy = { ...node };
    setOwnProperty(copy, key, next);
    return frozen ? Object.freeze(copy) : copy;
  };
  return (write(data as Record<string, unknown>, 0, Object.isFrozen(data)) ?? data) as T;
}

/** A `QuerySpec` with its model-specific typing erased. */
interface ErasedQuerySpec {
  readonly where?: object | undefined;
  readonly orderBy?: object | undefined;
  readonly select?: readonly string[] | undefined;
  readonly limit?: number | undefined;
  readonly limitToLast?: number | undefined;
  readonly startAt?: readonly unknown[] | undefined;
  readonly startAfter?: readonly unknown[] | undefined;
  readonly endAt?: readonly unknown[] | undefined;
  readonly endBefore?: readonly unknown[] | undefined;
}

function toConstraints(input: object): QueryConstraintSpec[] {
  const spec = input as ErasedQuerySpec;
  const constraints: QueryConstraintSpec[] = [];
  for (const [field, condition] of Object.entries(spec.where ?? {})) {
    if (condition === undefined) continue;
    if (!isOperatorMap(condition)) {
      constraints.push({ type: 'where', field, op: '==', value: condition });
      continue;
    }
    for (const [key, value] of Object.entries(condition)) {
      if (value !== undefined) constraints.push({ type: 'where', field, op: OPERATORS.get(key)!, value });
    }
  }
  const { orderBy } = spec;
  if (Array.isArray(orderBy)) {
    for (const { field, direction } of orderBy as readonly { field: string; direction?: OrderByDirection }[]) {
      constraints.push({ type: 'orderBy', field, direction });
    }
  } else if (orderBy !== undefined) {
    for (const [field, direction] of Object.entries(orderBy as Record<string, OrderByDirection | undefined>)) {
      if (direction !== undefined) constraints.push({ type: 'orderBy', field, direction });
    }
  }
  if (spec.select !== undefined) constraints.push({ type: 'select', fields: spec.select });
  if (spec.limit !== undefined) constraints.push({ type: 'limit', count: spec.limit });
  if (spec.limitToLast !== undefined) constraints.push({ type: 'limitToLast', count: spec.limitToLast });
  if (spec.startAt !== undefined) constraints.push({ type: 'startAt', values: spec.startAt });
  if (spec.startAfter !== undefined) constraints.push({ type: 'startAfter', values: spec.startAfter });
  if (spec.endAt !== undefined) constraints.push({ type: 'endAt', values: spec.endAt });
  if (spec.endBefore !== undefined) constraints.push({ type: 'endBefore', values: spec.endBefore });
  return constraints;
}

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
    private readonly softDeleteMode: SoftDeleteMode = 'active',
    private readonly archiveMode = false,
    private readonly subscribeSource?: QuerySubscribeSource,
    private readonly vectorSource?: VectorSearchSource | undefined,
    private readonly nearestSpec?: QueryNearestSpec<any> | undefined,
    private readonly queryTarget?: string | undefined,
    private readonly queryIdentity?: object | undefined,
  ) {}

  private clone(
    constraints: readonly QueryConstraintSpec[],
    softDeleteMode: SoftDeleteMode = this.softDeleteMode,
    nearestSpec: QueryNearestSpec<any> | undefined = this.nearestSpec,
  ): TypedQuery<TModel, any, TQuery, any, TProjection> {
    return new TypedQuery(
      this.model,
      this.source,
      this.aggregateSource,
      constraints,
      this.isCollectionGroup,
      this.knownParentId,
      softDeleteMode,
      this.archiveMode,
      this.subscribeSource,
      this.vectorSource,
      nearestSpec,
      this.queryTarget,
      this.queryIdentity,
    );
  }

  private append<TNext = TResult, TNextRaw = TRaw>(
    constraint: QueryConstraintSpec,
  ): TypedQuery<TModel, TNext, TQuery, TNextRaw, TProjection> {
    return this.clone([...this.constraints, constraint]);
  }

  toKey(): string {
    return JSON.stringify([
      getObjectKeyId(this.queryIdentity ?? this.source),
      getObjectKeyId(this.model),
      this.queryTarget ?? '',
      this.isCollectionGroup ? 1 : 0,
      this.knownParentId ?? '',
      this.softDeleteMode,
      this.archiveMode ? 1 : 0,
      snapshotRawKey(this.constraints),
      this.nearestSpec === undefined ? '' : snapshotRawKey(this.nearestSpec),
    ]);
  }

  // Firestore semantics: `where(deletedAtField, '==', null)` only matches docs where the field is explicitly `null`.
  private resolveConstraints(
    options?: ReadOptions,
    constraints: readonly QueryConstraintSpec[] = this.constraints,
  ): readonly QueryConstraintSpec[] {
    const { deletedAtField } = this.model.pipeline;
    if (deletedAtField === undefined) return constraints;
    if (this.softDeleteMode === 'only') {
      const deletedFilters = constraints.filter(
        (c): c is Extract<QueryConstraintSpec, { type: 'where' }> => c.type === 'where' && c.field === deletedAtField,
      );
      for (const filter of deletedFilters) {
        if ((filter.op === '==' && filter.value === null) ||
          (filter.op === 'in' && Array.isArray(filter.value) && filter.value.length > 0 && filter.value.every(v => v === null))) {
          throw new QueryConstraintError(
            `Cannot combine onlyDeleted() with a filter requiring "${deletedAtField}" to be null`,
            { operation: 'query' },
          );
        }
      }
      const impliesDeleted = (filter: (typeof deletedFilters)[number]): boolean =>
        (filter.op === '!=' && filter.value === null) ||
        (filter.op === '==' && filter.value !== null && filter.value !== undefined) ||
        ((filter.op === '<' || filter.op === '<=' || filter.op === '>' || filter.op === '>=') &&
          filter.value !== null && filter.value !== undefined) ||
        filter.op === 'not-in' ||
        (filter.op === 'in' && Array.isArray(filter.value) && filter.value.length > 0 &&
          filter.value.every(v => v !== null && v !== undefined));
      if (deletedFilters.some(impliesDeleted)) {
        return constraints;
      }
      return [{ type: 'where', field: deletedAtField, op: '!=', value: null }, ...constraints];
    }
    if (this.softDeleteMode === 'include' || options?.includeDeleted === true) return constraints;
    if (constraints.some(c => c.type === 'where' && c.field === deletedAtField)) return constraints;
    return [{ type: 'where', field: deletedAtField, op: '==', value: null }, ...constraints];
  }

  private readSnapshotData(
    snapshot: DocumentSnapshotLike,
    raw: Record<string, unknown> | undefined,
    options?: ReadOptions,
  ): TResult | undefined {
    if (!this.archiveMode) {
      return readModelData(this.model, snapshot, raw, options, this.knownParentId) as TResult | undefined;
    }
    if (raw === undefined) return undefined;
    if (options?.validate !== true) {
      return readModelData(
        this.model,
        snapshot,
        raw,
        { ...options, validate: false, includeDeleted: true },
        this.knownParentId,
      ) as TResult | undefined;
    }
    const { archivedAtField } = this.model.pipeline;
    const hasArchivedAt = Object.hasOwn(raw, archivedAtField);
    const archivedAtValue = hasArchivedAt ? raw[archivedAtField] : undefined;
    if (!this.model.pipeline.autoTimestamps || !hasArchivedAt) {
      return readModelData(
        this.model,
        snapshot,
        raw,
        { ...options, includeDeleted: true },
        this.knownParentId,
      ) as TResult | undefined;
    }
    let result: unknown;
    try {
      result = readModelData(
        this.model,
        snapshot,
        raw,
        { ...options, includeDeleted: true },
        this.knownParentId,
      );
    } catch (err) {
      if (!(err instanceof SchemaValidationError)) throw err;
      const touchesArchivedAt = err.issues.some(issue => {
        const first = issue.path?.[0];
        const key = typeof first === 'object' && first !== null ? first.key : first;
        return first === undefined || key === archivedAtField;
      });
      if (!touchesArchivedAt) throw err;
      const input = { ...raw };
      delete input[archivedAtField];
      result = readModelData(
        this.model,
        snapshot,
        input,
        { ...options, includeDeleted: true },
        this.knownParentId,
      );
    }
    if (result === undefined) return undefined;
    if (typeof result !== 'object' || result === null || Object.hasOwn(result, archivedAtField)) {
      return result as TResult;
    }
    const wasFrozen = Object.isFrozen(result);
    const output = { ...(result as Record<string, unknown>) };
    setOwnProperty(output, archivedAtField, wasFrozen ? deepFreeze(archivedAtValue) : archivedAtValue);
    return (wasFrozen ? Object.freeze(output) : output) as TResult;
  }

  private readSnapshot(snapshot: DocumentSnapshotLike, options?: ReadOptions): TResult | undefined {
    return this.readSnapshotData(snapshot, snapshot.exists ? snapshot.data() : undefined, options);
  }

  private resolveReadOptions(options?: ReadOptions): ReadOptions | undefined {
    const base = options?.validate !== undefined
      ? options
      : (this.constraints.some(({ type }) => type === 'select') ? { ...options, validate: false } : options);
    if (this.softDeleteMode !== 'active' && base?.includeDeleted === undefined) {
      return { ...base, includeDeleted: true };
    }
    return base;
  }

  includeDeleted(): TypedQuery<TModel, TResult, TQuery, TRaw, TProjection> {
    return this.clone(this.constraints, 'include');
  }

  onlyDeleted(): TypedQuery<TModel, TResult, TQuery, TRaw, TProjection> {
    return this.clone(this.constraints, 'only');
  }

  /** Appends every clause of a declarative spec, as the equivalent chained calls would. */
  apply<const TSelect extends readonly FieldPath<TQuery>[] | undefined = undefined>(
    spec: QuerySpec<TQuery, TSelect>,
  ): TypedQuery<
    TModel,
    QuerySpecResult<TResult, TProjection, TSelect, TModel['injectId']>,
    TQuery,
    QuerySpecRaw<TRaw, TQuery, TSelect, TModel['injectId']>,
    TProjection
  > {
    return this.clone(
      [...this.constraints, ...toConstraints(spec)],
      this.softDeleteMode,
      spec.nearest !== undefined ? spec.nearest : this.nearestSpec,
    );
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
    SelectResult<TProjection, Fields[number], TModel['injectId']>,
    TQuery,
    string extends keyof TRaw ? TRaw : SelectResult<TQuery, Fields[number], TModel['injectId']>,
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
    if (this.nearestSpec !== undefined) {
      return this.findNearest(
        this.nearestSpec.field as FieldPath<TQuery> | string,
        this.nearestSpec.queryVector,
        {
          limit: this.nearestSpec.limit,
          distanceMeasure: this.nearestSpec.distanceMeasure,
          ...(this.nearestSpec.distanceResultField !== undefined
            ? { distanceResultField: this.nearestSpec.distanceResultField }
            : {}),
          ...(this.nearestSpec.distanceThreshold !== undefined
            ? { distanceThreshold: this.nearestSpec.distanceThreshold }
            : {}),
          ...(options?.validate !== undefined ? { validate: options.validate } : {}),
          ...(options?.includeDeleted !== undefined ? { includeDeleted: options.includeDeleted } : {}),
        },
      );
    }
    const readOptions = this.resolveReadOptions(options);
    const items: TResult[] = [];
    for (const snapshot of await this.source(this.resolveConstraints(options))) {
      const data = this.readSnapshot(snapshot, readOptions);
      if (data !== undefined) items.push(data);
    }
    return items;
  }

  async findNearest(
    field: FieldPath<TQuery> | string,
    queryVector: readonly number[] | VectorValueLike,
    options: FindNearestOptions,
  ): Promise<readonly TResult[]> {
    if (this.vectorSource === undefined) {
      throw new UnsupportedOperationError('adapter does not support vector search', { operation: 'findNearest' });
    }
    const { limit, distanceMeasure, distanceResultField, distanceThreshold } = options;
    const vectorSpec: VectorQuerySpec = {
      vectorField: String(field),
      // Non-arrays are passed through so that validation rejects them with QueryConstraintError.
      queryVector: isVectorValueLike(queryVector) ? queryVector.toArray()
        : Array.isArray(queryVector) ? [...queryVector] : queryVector as readonly number[],
      limit,
      distanceMeasure,
      ...(distanceResultField !== undefined ? { distanceResultField } : {}),
      ...(distanceThreshold !== undefined ? { distanceThreshold } : {}),
    };
    validateVectorQuerySpec(vectorSpec);

    const readOptions = this.resolveReadOptions(options);
    const items: TResult[] = [];
    for (const snapshot of await this.vectorSource(vectorSpec, this.resolveConstraints(options))) {
      const raw = snapshot.exists ? snapshot.data() : undefined;
      const data = this.readSnapshotData(snapshot, raw, readOptions);
      if (data === undefined) continue;
      if (distanceResultField?.includes('.')) {
        items.push(raw === undefined ? data : restoreDotPath(data, raw, distanceResultField));
        continue;
      }
      if (distanceResultField === undefined || raw === undefined || !Object.hasOwn(raw, distanceResultField) ||
        typeof data !== 'object' || data === null || Object.hasOwn(data, distanceResultField)) {
        items.push(data);
        continue;
      }
      // Validation may strip the computed distance, which is not part of the model schema.
      const copy = { ...(data as Record<string, unknown>) };
      setOwnProperty(copy, distanceResultField, raw[distanceResultField]);
      items.push((Object.isFrozen(data) ? Object.freeze(copy) : copy) as TResult);
    }
    return items;
  }

  onSnapshot(
    onNext: (items: readonly TResult[], meta: QuerySnapshotMeta<TResult>) => void,
    onError?: SnapshotErrorHandler,
    options?: ReadOptions,
  ): Unsubscribe {
    if (this.nearestSpec !== undefined) {
      throw new QueryConstraintError('onSnapshot() cannot be used with nearest vector search', { operation: 'onSnapshot' });
    }
    if (this.subscribeSource === undefined) {
      throw new UnsupportedOperationError('adapter does not support realtime subscriptions', { operation: 'onSnapshot' });
    }

    const readOptions = this.resolveReadOptions(options);
    type Entry = { readonly index: number; readonly doc: TResult; readonly rawKey: string; readonly id: string };
    let previous = new Map<string, Entry>();
    return this.subscribeSource(this.resolveConstraints(options), snapshots => {
      const current = new Map<string, Entry>();
      const items: TResult[] = [];
      try {
        for (const snapshot of snapshots) {
          const raw = snapshot.exists ? snapshot.data() : undefined;
          if (raw === undefined) continue;
          const rawKey = snapshotRawKey(raw);
          const doc = this.readSnapshotData(snapshot, raw, readOptions);
          if (doc === undefined) continue;
          // A collection group can contain matching document IDs under different parents.
          current.set(snapshot.path, { index: items.length, doc, rawKey, id: snapshot.id });
          items.push(doc);
        }
      } catch (error) {
        if (onError === undefined) throw error;
        onError(error);
        return;
      }

      const changes: SnapshotChange<TResult>[] = [];
      for (const [path, { doc, id, index }] of previous) {
        if (!current.has(path)) changes.push({ type: 'removed', doc, id, oldIndex: index, newIndex: -1 });
      }
      for (const [path, { doc, id, index, rawKey }] of current) {
        const prior = previous.get(path);
        if (prior === undefined) {
          changes.push({ type: 'added', doc, id, oldIndex: -1, newIndex: index });
        } else if (rawKey !== prior.rawKey) {
          changes.push({ type: 'modified', doc, id, oldIndex: prior.index, newIndex: index });
        }
      }
      previous = current;
      onNext(items, { size: items.length, empty: items.length === 0, changes });
    }, onError);
  }

  store(options?: ReadOptions): ReactiveStore<QueryStoreState<TResult>> {
    return createQueryStore(this, options);
  }

  async getRaw(): Promise<readonly TRaw[]> {
    if (this.nearestSpec !== undefined) {
      throw new QueryConstraintError('getRaw() cannot be used with nearest vector search', { operation: 'getRaw' });
    }
    const items: TRaw[] = [];
    for (const snapshot of await this.source(this.resolveConstraints())) {
      const data = readRaw(this.model, snapshot);
      if (data !== undefined) items.push(data as TRaw);
    }
    return items;
  }

  async first(options?: ReadOptions): Promise<TResult | undefined> {
    if (this.nearestSpec !== undefined) {
      const results = await this.findNearest(
        this.nearestSpec.field as FieldPath<TQuery> | string,
        this.nearestSpec.queryVector,
        {
          limit: 1,
          distanceMeasure: this.nearestSpec.distanceMeasure,
          ...(this.nearestSpec.distanceResultField !== undefined
            ? { distanceResultField: this.nearestSpec.distanceResultField }
            : {}),
          ...(this.nearestSpec.distanceThreshold !== undefined
            ? { distanceThreshold: this.nearestSpec.distanceThreshold }
            : {}),
          ...(options?.validate !== undefined ? { validate: options.validate } : {}),
          ...(options?.includeDeleted !== undefined ? { includeDeleted: options.includeDeleted } : {}),
        },
      );
      return results[0];
    }
    for (let index = this.constraints.length - 1; index >= 0; index--) {
      const constraint = this.constraints[index]!;
      if (!('count' in constraint)) continue;
      if (constraint.type === 'limitToLast' || constraint.count === 0) {
        const [snapshot] = await this.source(this.resolveConstraints(options));
        return snapshot === undefined
          ? undefined
          : this.readSnapshot(snapshot, this.resolveReadOptions(options));
      }
      break;
    }
    return (await this.limit(1).get(options))[0];
  }

  aggregate<TSpec extends TypedAggregateSpec<TQuery>>(spec: TSpec): Promise<AggregateResult<TSpec>> {
    if (this.nearestSpec !== undefined) {
      throw new QueryConstraintError('aggregate() cannot be used with nearest vector search', { operation: 'aggregate' });
    }
    return this.aggregateSource(spec, this.resolveConstraints());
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
    if (this.nearestSpec !== undefined) {
      throw new QueryConstraintError('paginate() and stream() cannot be used with nearest vector search', { operation: 'paginate' });
    }
    if (!Number.isInteger(options.pageSize) || options.pageSize < 1) {
      throw new RangeError('pageSize must be an integer >= 1');
    }
    const orders: OrderConstraint[] = [];
    const bounds: CursorConstraint[] = [];
    const inequalityFields = new Set<string>();
    const effectiveConstraints: QueryConstraintSpec[] = [];
    let selectedFields: readonly string[] | undefined;
    const sourceConstraints = this.resolveConstraints();
    for (const constraint of sourceConstraints) {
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
    const effectiveBounds = options.cursor !== undefined
      ? bounds.filter(bound => bound.type !== 'startAt' && bound.type !== 'startAfter')
      : bounds;
    effectiveConstraints.push(...orders, ...effectiveBounds);
    if (options.cursor !== undefined) {
      effectiveConstraints.push({ type: 'startAfter', values: options.cursor });
    }
    effectiveConstraints.push({ type: 'limit', count: options.pageSize + 1 });

    const snapshots = await this.source(effectiveConstraints);
    const hasMore = snapshots.length > options.pageSize;
    const pageLength = Math.min(snapshots.length, options.pageSize);
    const validate = options.validate ?? (selectedFields === undefined ? undefined : false);
    const readOptions = this.resolveReadOptions(validate === undefined ? undefined : { validate });
    const lastSnapshot = hasMore ? snapshots[pageLength - 1] : undefined;
    const lastData = lastSnapshot?.exists ? lastSnapshot.data() : undefined;
    let nextCursor: unknown[] | undefined;
    if (lastSnapshot !== undefined) {
      nextCursor = [];
      for (const { field } of orders) {
        const value = field === '__name__'
          ? (this.isCollectionGroup ? lastSnapshot.path : lastSnapshot.id)
          : (lastData === undefined ? undefined : getFieldByPath(lastData, field));
        if (value === undefined) {
          throw new Error(
            `Cannot compute pagination cursor: field "${field}" is undefined on document "${lastSnapshot.path}"`,
          );
        }
        nextCursor.push(value);
      }
    }
    const items: TResult[] = [];
    for (let index = 0; index < pageLength; index++) {
      const snapshot = snapshots[index]!;
      const data = snapshot === lastSnapshot
        ? this.readSnapshotData(snapshot, lastData, readOptions)
        : this.readSnapshot(snapshot, readOptions);
      if (data !== undefined) items.push(data);
    }
    return { items, nextCursor, hasMore };
  }

  async *stream(options?: StreamOptions): AsyncGenerator<TResult, void, void> {
    const pageSize = options?.pageSize ?? 100;
    const signal = options?.signal;
    const maxPages = options?.maxPages;
    const maxItems = options?.maxItems;
    throwIfAborted(signal);
    if (!Number.isInteger(pageSize) || pageSize < 1) {
      throw new RangeError('pageSize must be an integer >= 1');
    }
    if (maxPages !== undefined && (!Number.isInteger(maxPages) || maxPages < 0)) {
      throw new RangeError('maxPages must be a non-negative integer');
    }
    if (maxItems !== undefined && (!Number.isInteger(maxItems) || maxItems < 0)) {
      throw new RangeError('maxItems must be a non-negative integer');
    }
    if (maxPages === 0 || maxItems === 0) return;

    let cursor: readonly unknown[] | undefined;
    let pagesFetched = 0;
    let itemsYielded = 0;
    while (true) {
      throwIfAborted(signal);
      const page = await this.paginate({ pageSize, cursor, validate: options?.validate });
      throwIfAborted(signal);
      pagesFetched++;
      for (const item of page.items) {
        throwIfAborted(signal);
        yield item;
        itemsYielded++;
        if (maxItems !== undefined && itemsYielded >= maxItems) return;
      }
      if (!page.hasMore || page.nextCursor === undefined) break;
      if (maxPages !== undefined && pagesFetched >= maxPages) break;
      if (cursor !== undefined && cursorsEqual(cursor, page.nextCursor)) {
        throw new Error('Pagination cursor did not advance; aborting stream to prevent an infinite loop.');
      }
      cursor = page.nextCursor;
    }
  }
}
