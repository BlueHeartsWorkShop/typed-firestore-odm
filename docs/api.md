[한국어](./api.ko.md)

# API reference

Organized by entrypoint. Every section documents signatures, parameter constraints & defaults, thrown errors, I/O / RPC cost, and edge cases.

Related manuals: [Architecture](./architecture.md) · [Converters](./converters.md) · [Adapters](./adapters.md) · [Schemas & Migrations](./schemas-and-migrations.md) · [Queries & Performance](./queries-and-performance.md) · [Transactions & Errors](./transactions-and-errors.md) · [Testing](./testing.md) · [Releasing](./releasing.md)

## Quick navigation

- [`typed-firestore-odm`](#typed-firestore-odm)
  - [`defineModel`](#definemodel) · [`Model`](#model) · [`BoundModel`](#boundmodel) · [`createDatabase`](#createdatabase) · [`Collection`](#collection) · [`TypedQuery`](#typedquery) · [`CollectionGroup`](#collectiongroup) · [`Document`](#document) · [`DocumentNotFoundError`](#documentnotfounderror) · [`ArchiveCollection`](#archivecollection)
  - [Transactions and batches](#transactions-and-batches) · [Converter pipeline](#converter-pipeline) · [Standard Schema helpers](#standard-schema-helpers) · [FieldValue sentinels](#fieldvalue-sentinels) · [Type utilities](#type-utilities) · [Path utilities](#path-utilities) · [Memory adapter](#memory-adapter) · [Adapter types](#adapter-types)
- [`@blueheartsworkshop/typed-firestore-odm/admin`](#typed-firestore-odmadmin)
- [`@blueheartsworkshop/typed-firestore-odm/web`](#typed-firestore-odmweb)
- [`@blueheartsworkshop/typed-firestore-odm/zod`](#typed-firestore-odmzod)
- [Troubleshooting FAQ](#troubleshooting-faq)

Signatures are abbreviated for readability. In them, `M` is a model type and `Data` is `Record<string, unknown>`.

---

## `typed-firestore-odm`

### `defineModel`

```ts
function defineModel<
  const TName extends string,
  TSchemas extends SchemaSet,
  const TSubcollections extends Record<string, AnyModel> = Record<string, never>,
  TInjectId extends boolean = true,
>(
  options: ModelOptions<TName, TSchemas, TSubcollections, TInjectId>,
): Model<TName, TSchemas, TSubcollections, TInjectId>;
```

#### Parameter constraints & defaults

| Option | Type | Default | Constraint / Notes |
| --- | --- | --- | --- |
| `name` | `string` | required | Non-empty single path segment; must not contain `/` |
| `schemas` | `SchemaSet` | required | `{ base, get?, set?, create? }` Standard Schema v1 objects; validation **must be synchronous** |
| `archiveCollectionName` | `string` | `` `archived_${name}` `` | Non-empty single path segment; must not contain `/` |
| `subcollections` | `Record<string, AnyModel>` | `{}` | Child models addressed by key; collection ID is child `model.name` |
| `readFilters` | `readonly ReadFilter[]` | `undefined` | Applied in order on `fromFirestoreGet` after `id` injection and before validation |
| `writeFilters` | `readonly WriteFilter[]` | `undefined` | Applied in order on `create` (after `id` strip, before validation), `set`, and `update` (before `stripUpdateFields`) |
| `immutableFields` | `readonly string[]` | `['id', 'createdAt']` | Stripped from `set` / `update` (supports dot paths for nested stripping) |
| `ignoreAttributesAtUpdate` | `readonly string[]` | `[]` | Additional fields stripped from `set` / `update` (supports dot paths) |
| `injectId` | `boolean` | `true` | Injects document ID as `id` during `fromFirestoreGet`; when `injectId !== false`, `ModelGetData<M>` automatically intersects `{ readonly id: string }` if not already present |
| `timestamps` | `{ enabled?, createdAtField?, updatedAtField?, archivedAtField? }` | enabled | Field defaults: `'createdAt'`, `'updatedAt'`, `'archivedAt'`. See [Converters](./converters.md#timestamps) |
| `parentalIdField` | `string \| false` | `'parentalId'` | Written on `create` only when `parentId !== undefined` and absent from both input & validated output |
| `validateOnGet` | `boolean` | `true` | Default read validation flag (overridden per call by `{ validate }` or `select()`) |
| `validateOnWrite` | `boolean` | `true` | Validates `create` (`create ?? set ?? base`) and non-merge `set` (`set ?? base`); never validates `update` or merge `set` |

> **Note:** `'id'` is always excluded from `set` / `update` even if you override `immutableFields` to `[]`.

#### Throws / Error matrix

| Error | Condition |
| --- | --- |
| `TypeError` | `name` is empty or contains `/` (`Collection name must be a single Firestore path segment`) |
| `TypeError` | `archiveCollectionName` is empty or contains `/` (`Archive collection name must be a single Firestore path segment`) |

#### I/O & cost

Pure in-memory construction. **0 Firestore RPCs.**

#### Edge cases

- With Zod `z.object(...)` schemas, any injected `id`, `createdAt`, `updatedAt`, or `parentalId` field not declared in `schemas.get` (or `schemas.base`) is silently stripped on read.
- `archiveCollectionName` defaults are evaluated at model creation time; changing `name` later is not supported because `Model` fields are `readonly`.

```ts
import { z } from 'zod';
import { createMemoryAdapter, defineModel } from '@blueheartsworkshop/typed-firestore-odm';
import { timestampSchema } from '@blueheartsworkshop/typed-firestore-odm/zod';

const userFields = z.object({ name: z.string().min(1), age: z.number() });

const User = defineModel({
  name: 'users',
  schemas: {
    base: userFields,
    get: userFields.extend({
      id: z.string(),
      createdAt: timestampSchema(),
      updatedAt: timestampSchema(),
    }),
  },
});

const users = User.collection(createMemoryAdapter());
await users.create({ name: 'Ada', age: 36 }, 'ada');
const ada = await users.doc('ada').get();
```

---

### `Model`

| Member | Type / Return | Notes |
| --- | --- | --- |
| `name` | `TName` | Read-only collection ID |
| `schemas` | `TSchemas` | Read-only `{ base, get?, set?, create? }` |
| `pipeline` | `ConverterPipeline<TSchemas>` | Read-only pipeline instance |
| `archiveCollectionName` | `string` | Read-only archive collection ID |
| `subcollections` | `TSubcollections` | Read-only child model map |
| `injectId` | `TInjectId` | Read-only flag controlling `id` injection (default `true`) |
| `isBase(value)` | `value is InferSchemaInput<TSchemas['base']>` | Synchronous type guard for `base` schema input |
| `isGet(value)` | `value is InferGetInput<TSchemas>` | Synchronous type guard for `get ?? base` schema input |
| `isSet(value)` | `value is InferSetInput<TSchemas>` | Synchronous type guard for `set ?? base` schema input |
| `isCreate(value)` | `value is InferCreateInput<TSchemas>` | Synchronous type guard for `create ?? set ?? base` schema input |
| `withSubcollections(subcollections)` | `Model<TName, TSchemas, MergeSubcollections<TSubcollections, TExtra>, TInjectId>` | Returns a new `Model` with additional/overridden subcollections |
| `extend(overrides)` | `Model<TNextName, TNextSchemas, MergeSubcollections<TSubcollections, TExtraSub>, TNextInjectId>` | Returns a new `Model` merging `readFilters`/`writeFilters` (appended), `immutableFields` (deduplicated; preserves `['id', 'createdAt']` default when base omits it), `ignoreAttributesAtUpdate` (deduplicated), and `subcollections` |
| `collection(adapter, path = name)` | `Collection<this>` | Normalizes `path` with `joinPath` |
| `collectionGroup(adapter)` | `CollectionGroup<this>` | Scoped to `collectionId = name` |
| `archiveCollection(adapter, path = archiveCollectionName)` | `ArchiveCollection<this>` | Points at the **top-level** archive by default |
| `bind(adapter, path = name)` | `BoundModel<this>` | Binds `adapter` (and optional `path`) once and returns a `BoundModel` helper |

#### Throws / Error matrix

| Error | Condition |
| --- | --- |
| `Error` | Calling `isBase` / `isGet` / `isSet` / `isCreate` when the target schema returns a Promise / thenable |

#### I/O & cost

All `Model` members and factory methods are synchronous and execute **0 Firestore RPCs**.

#### Edge cases

- `model.archiveCollection(adapter)` points at the **top-level** archive collection (`archived_<name>`). For subcollection documents, use `collection.archiveCollection()` or `document.archiveCollection()` so the archive stays a sibling under the same parent.
- `isBase`, `isGet`, `isSet`, and `isCreate` validate synchronously and return `false` on validation failure rather than throwing `SchemaValidationError`.
- `model.extend(overrides)` never mutates the original model; it constructs a new `Model` instance with merged options. Passing `overrides.immutableFields` merges with the base model's `immutableFields` (or `['id', 'createdAt']` if the base model left it unset) rather than discarding existing protections.

---

### `BoundModel`

Returned by `model.bind(adapter, path?)` to avoid repeating `adapter` at every call site.

```ts
interface BoundModel<TModel extends AnyModel> {
  readonly model: TModel;
  readonly adapter: FirestoreAdapter;
  readonly collection: Collection<TModel>;
  doc(id?: string): Document<TModel>;
  collectionGroup(): CollectionGroup<TModel>;
  archiveCollection(path?: string): ArchiveCollection<TModel>;
}
```

- `archiveCollection()` with no argument delegates to `collection.archiveCollection()` (sibling archive under the same parent). Passing an explicit `path` delegates to `model.archiveCollection(adapter, path)`.
- Pure in-memory wrapper; **0 Firestore RPCs.**

---

### `createDatabase`

Groups multiple models behind a single `FirestoreAdapter` instance so collections, collection groups, archives, batches, and transactions share one typed facade.

```ts
function createDatabase<const TModels extends Record<string, AnyModel>>(
  adapter: FirestoreAdapter,
  models: TModels,
): Database<TModels>;

interface Database<TModels extends Record<string, AnyModel>> {
  readonly adapter: FirestoreAdapter;
  readonly models: TModels;
  readonly collections: DatabaseCollections<TModels>;
  readonly groups: DatabaseGroups<TModels>;
  readonly archives: DatabaseArchives<TModels>;
  batch(): TypedBatch;
  transaction<T>(callback: (tx: TypedTransaction) => T | Promise<T>): Promise<T>;
}
```

| Member | Type | Notes |
| --- | --- | --- |
| `adapter` | `FirestoreAdapter` | Shared adapter instance |
| `models` | `TModels` | Original model map passed to `createDatabase` |
| `collections` | `{ readonly [K in keyof TModels]: Collection<TModels[K]> }` | Pre-instantiated `Collection` for each model key |
| `groups` | `{ readonly [K in keyof TModels]: CollectionGroup<TModels[K]> }` | Pre-instantiated `CollectionGroup` for each model key |
| `archives` | `{ readonly [K in keyof TModels]: ArchiveCollection<TModels[K]> }` | Pre-instantiated top-level `ArchiveCollection` for each model key |
| `batch()` | `TypedBatch` | Shortcut for `createTypedBatch(adapter)` |
| `transaction(callback)` | `Promise<T>` | Shortcut for `runTypedTransaction(adapter, callback)` |

Pure in-memory construction. **0 Firestore RPCs.**

```ts
import { createDatabase, createMemoryAdapter } from '@blueheartsworkshop/typed-firestore-odm';

const db = createDatabase(createMemoryAdapter(), { users: User, posts: Post });
await db.collections.users.create({ name: 'Ada', age: 36 }, 'ada');
const allPosts = await db.groups.posts.getAll();
await db.transaction(async tx => {
  const user = await tx.get(db.collections.users.doc('ada'));
  if (user) tx.update(db.collections.users.doc('ada'), { age: user.age + 1 });
});
```

---

### `Collection`

Properties: `path` (normalized via `joinPath`), `parentId` (`string | undefined`), `model`, `adapter`.

| Method | Returns | I/O & Cost |
| --- | --- | --- |
| `doc(id?)` | `Document<M>` | **0 RPCs.** Generates a client-side ID when omitted |
| `create(data, id?)` | `Promise<Document<M>>` | Admin: 1 write · Web: 1 transaction (1 read + 1 write) |
| `getMany(ids, options?)` | `Promise<readonly (ModelGetData<M> \| undefined)[]>` | `[]` → **0 RPCs**. Admin: 1 `db.getAll` RPC · Web: `ceil(uniqueIds / 30)` `in` queries |
| `getAll(options?)` | `Promise<readonly ModelGetData<M>[]>` | 1 query RPC; bills 1 read per document (min 1 on empty collection in Firestore) |
| `query()` | `TypedQuery<M>` | **0 RPCs** until terminal method |
| `where<P, Op>(field, op, value)` | `TypedQuery<M>` | **0 RPCs** until terminal method; `field` typed as `QueryField<ModelGetData<M>>`, `value` as `WhereValue<..., Op>` |
| `orderBy(field, direction?)` | `TypedQuery<M>` | **0 RPCs** until terminal method; `field` typed as `QueryField<ModelGetData<M>>` |
| `select<const Fields>(...fields)` | `TypedQuery<M, SelectResult<ModelGetData<M>, Fields[number]>>` | **0 RPCs** until terminal method; narrows result type and defaults `validate` to `false` |
| `limit(count)` | `TypedQuery<M>` | **0 RPCs** until terminal method |
| `aggregate<TSpec>(spec)` / `count()` / `sum(field)` / `average(field)` | Server aggregation promise | 1 aggregation RPC (`spec`: `TypedAggregateSpec<ModelGetData<M>>`; `sum`/`average` `field`: `NumericFieldPath<ModelGetData<M>>`) |
| `paginate(options)` | `Promise<PageResult<ModelGetData<M>>>` | 1 query RPC with `limit(pageSize + 1)` |
| `stream(options?)` | `AsyncGenerator<ModelGetData<M>>` | 1 `paginate` RPC per yielded page (default `pageSize = 100`) |
| `bulkCreate(items, options?)` | `Promise<readonly Document<M>[]>` | `[]` → **0 RPCs**. `ceil(items.length / chunkSize)` batch commits (Web upgrades each chunk to a transaction) |
| `bulkUpdate(items, options?)` | `Promise<void>` | `[]` → **0 RPCs**. `ceil(items.length / chunkSize)` batch commits |
| `bulkDelete(ids, options?)` | `Promise<void>` | `[]` → **0 RPCs**. `ceil(ids.length / chunkSize)` batch commits |
| `archiveCollection()` | `ArchiveCollection<M>` | **0 RPCs.** Sibling collection under the same parent |

#### Parameter constraints & defaults

| Type / Option | Field | Type | Default | Constraint |
| --- | --- | --- | --- | --- |
| `ReadOptions` | `validate` | `boolean \| undefined` | `model.validateOnGet` (`true`) | Explicit `true` / `false` overrides model default |
| `BulkWriteOptions` | `chunkSize` | `number \| undefined` | `500` | Integer `1..500` |
| `BulkWriteOptions` | `concurrency` | `number \| undefined` | `1` | Integer `>= 1` |
| `BulkCreateItem<M>` | `id` | `string \| undefined` | generated | If provided, non-empty & no `/` |
| `BulkCreateItem<M>` | `data` | `ModelCreateInput<M>` | required | Validated with `create ?? set ?? base` if `validateOnWrite !== false` |
| `BulkUpdateItem<M>` | `id` | `string` | required | Non-empty & no `/` |
| `BulkUpdateItem<M>` | `data` | `ModelUpdateInput<M>` | required | Not schema-validated; excluded fields stripped |

#### Throws / Error matrix

| Method | Error | Condition |
| --- | --- | --- |
| `doc`, `create`, `getMany`, `bulk*` | `TypeError` | Any provided document ID is empty or contains `/` (`assertPathSegment`) |
| `bulkCreate`, `bulkUpdate`, `bulkDelete` | `RangeError` | `chunkSize` is not an integer in `1..500`, or `concurrency` is not an integer `>= 1` (checked **even on empty input**) |
| `create`, `bulkCreate` | `SchemaValidationError` | Payload fails `set ?? base` schema validation |
| `create`, `bulkCreate` | `TypeError` | Schema returns a non-plain object |
| `create`, `bulkCreate` | `Error` | Schema is asynchronous, or document already exists (adapter-specific error on Admin/Web; `Error` on Memory/Web) |
| `getMany`, `getAll` | `SchemaValidationError` | Any returned document fails `get ?? base` validation (fails the entire call) |
| `bulkUpdate` | Adapter / Firestore error | Any target document does not exist (`NOT_FOUND` on Firestore, `Error` on Memory) |

#### Edge cases

- **Empty input no-ops:** `getMany([])` returns `[]`; `bulkCreate([])` returns `[]`; `bulkUpdate([])` and `bulkDelete([])` resolve immediately with **0 RPCs**. However, `bulk*` still validates `chunkSize` and `concurrency` first.
- **`getMany` ordering & duplicates:** Preserves input order, repeats snapshots if an ID appears twice, and returns `undefined` at missing indices. On Web, duplicate IDs are deduplicated before issuing `in` queries.
- **Cross-chunk partial commits:** `bulkCreate`, `bulkUpdate`, and `bulkDelete` commit each chunk independently. If chunk `N` fails (including a `SchemaValidationError` inside chunk `N`'s `bulkCreate` worker), chunks `1..N-1` remain committed.
- **`bulkCreate` return order:** Returns `Document<M>[]` matching input order even when IDs are auto-generated or `concurrency > 1`.
- **Web `bulkCreate` read cost:** Because the Web SDK has no native `create`, each chunk commits inside `runTransaction`, performing existence checks for every item before writing. See [Queries & Performance](./queries-and-performance.md).

---

### `TypedQuery`

```ts
class TypedQuery<
  TModel extends AnyModel,
  TResult = ModelGetData<TModel>,
  TQuery = ModelGetData<TModel>,
>
```

Immutable: every builder returns a new `TypedQuery` with the appended constraint. `TQuery` tracks the full model query schema (`ModelGetData<M>`), while `TResult` tracks the output shape (narrowed to `SelectResult<TQuery, Fields[number]>` after `select()`).

#### Builders

| Builder | Signature / Values | Constraint / Notes |
| --- | --- | --- |
| `where<P extends QueryField<TQuery>, Op extends WhereFilterOp>(field, op, value)` | `op`: `< <= == != >= > array-contains in array-contains-any not-in` | Strict field-path typing against `TQuery`; `value` is `WhereValue<P extends '__name__' ? string : PathValue<TQuery, P>, Op>` |
| `orderBy(field, direction?)` | `field: QueryField<TQuery>`, `direction?: 'asc' \| 'desc'` (SDK default `'asc'`) | Firestore requires an index for multi-field or filtered ordering |
| `select<const Fields extends readonly FieldPath<TQuery>[]>(...fields)` | Returns `TypedQuery<TModel, SelectResult<TQuery, Fields[number]>, TQuery>` | Auto-sets `validate` to `false` unless caller explicitly passes `{ validate }` |
| `limit(count)` | `count: number` | Non-negative integer (Memory throws `Error('Invalid query limit')` otherwise) |
| `limitToLast(count)` | `count: number` | Requires at least one `orderBy` |
| `startAt(...values)` / `startAfter(...values)` | Cursor **values** (not snapshots) | Must match `orderBy` count/order; Memory throws `Error('Too many cursor values')` if exceeded |
| `endAt(...values)` / `endBefore(...values)` | Cursor **values** (not snapshots) | Same rules as `startAt` / `startAfter` |

#### Terminals

| Terminal | Returns | Default / Behavior | I/O & Cost |
| --- | --- | --- | --- |
| `get(options?)` | `Promise<readonly TResult[]>` | Converts & validates (auto-disabled if `select()` was called and `options.validate` is `undefined`) | 1 query RPC |
| `getRaw()` | `Promise<readonly Record<string, unknown>[]>` | Runs `pipeline.fromFirestoreRaw(data)`; no `id`, no `readFilters`, no validation | 1 query RPC |
| `first(options?)` | `Promise<TResult \| undefined>` | Applies `limit(1)` to forward queries | 1 query RPC |
| `aggregate<TSpec extends TypedAggregateSpec<TQuery>>(spec)` | `Promise<AggregateResult<TSpec>>` | Strips `select` constraints before running; `sum`/`average` restricted to `NumericFieldPath<TQuery>` | 1 aggregation RPC |
| `count()` | `Promise<number>` | Returns `0` on empty result set | 1 aggregation RPC |
| `sum(field)` | `Promise<number>` | `field: NumericFieldPath<TQuery>`; returns `0` on empty result set or no numeric values | 1 aggregation RPC |
| `average(field)` | `Promise<number \| null>` | `field: NumericFieldPath<TQuery>`; returns `null` on empty result set or no numeric values | 1 aggregation RPC |
| `paginate(options)` | `Promise<PageResult<TResult>>` | Appends `__name__` ordering when needed | 1 query RPC with `limit(pageSize + 1)` |
| `stream(options?)` | `AsyncGenerator<TResult>` | Iterates `paginate` with default `pageSize = 100` | 1 RPC per page; stops on `break` |

#### Parameter constraints & defaults

| Type / Option | Field | Type | Default | Constraint |
| --- | --- | --- | --- | --- |
| `PaginateOptions` | `pageSize` | `number` | required | Integer `>= 1` |
| `PaginateOptions` | `cursor` | `readonly unknown[] \| undefined` | `undefined` | Pass the previous `nextCursor` from the same query |
| `PaginateOptions` | `validate` | `boolean \| undefined` | `false` with `select()`, else `model.validateOnGet` | Explicit override wins |
| `StreamOptions` | `pageSize` | `number \| undefined` | `100` | Integer `>= 1` (validated lazily when first page is requested) |
| `StreamOptions` | `validate` | `boolean \| undefined` | Same as `paginate` | Explicit override wins |
| `TypedAggregateSpec<T>` | `[key]` | `{ type: 'count' } \| { type: 'sum'; field: NumericFieldPath<T> } \| { type: 'average'; field: NumericFieldPath<T> }` | required | Result keys match spec keys |

#### Throws / Error matrix

| Error | Condition |
| --- | --- |
| `RangeError` | `paginate` or `stream` receives `pageSize` that is not an integer `>= 1` (`pageSize must be an integer >= 1`) |
| `Error` | `paginate()` or `stream()` has a `limit()` or `limitToLast()` constraint, or the final `select()` omits an order field other than `__name__` |
| `SchemaValidationError` | Any matched document fails `get ?? base` validation on `get()`, `first()`, `paginate()`, or `stream()` |
| `TypeError` | Schema returns a non-plain object |
| `Error` | Asynchronous schema during read validation |
| `Error` | Memory adapter: `limitToLast` without `orderBy`, invalid limit (`< 0` or non-integer), or too many cursor values |
| Adapter / Firestore error | Missing composite/collection-group index (`FAILED_PRECONDITION`), invalid inequality + `orderBy` combination, or `limitToLast` without `orderBy` |

#### Edge cases

- **`select()` auto-disable:** Passing `select('name')` without `{ validate }` sets `validate: false` automatically so partial projections do not trip required-field checks. Passing `select('name').get({ validate: true })` re-enables validation (and will fail unless omitted fields are optional in `get ?? base`).
- **Web `select()` cost:** The Web SDK has no server-side projection; `createWebAdapter` downloads full documents and projects fields client-side with `projectFields`. Billing is still 1 read per document on both Admin and Web.
- `.limit(5).first()` runs with `limit(1)`. `.limitToLast(3).first()` returns the first in sort order among the last three matching documents.
- **Whole-query failure on validation:** If 1 out of 50 documents fails validation, `get()` rejects the entire call with `SchemaValidationError`.
- **Empty aggregations:** `count()` returns `0`, `sum(field)` returns `0`, and `average(field)` returns `null`. On Memory, non-number and non-finite (`NaN` / `Infinity`) values are ignored by `sum` and `average`.
- `paginate()` adds missing inequality fields in lexical order before the `__name__` tie-breaker. Automatically added fields use the final sort direction and must appear in `select()` when a projection is applied. The cursor includes their values.
- **`Collection` vs `CollectionGroup` cursor on `'__name__'`:** `Collection` emits `lastSnapshot.id`; `CollectionGroup` emits `lastSnapshot.path`.

---

### `CollectionGroup`

Properties: `collectionId` (equals `model.name`), `model`, `adapter`.

Methods: `query()`, `where<P, Op>(field, op, value)`, `orderBy(field, direction?)`, `select<const Fields>(...fields)`, `limit(count)`, `getAll(options?)`, `aggregate<TSpec>(spec)`, `count()`, `sum(field)`, `average(field)`, `paginate(options)`, `stream(options?)`.

Uses the same strict field-path typing (`QueryField`, `WhereValue`, `SelectResult`, `TypedAggregateSpec`, `NumericFieldPath`) as `Collection` and `TypedQuery`.

- To reach `limitToLast`, `startAt`, `startAfter`, `endAt`, `endBefore`, `first`, or `getRaw`, call `.query()` first.
- Single-document and write methods (`doc`, `create`, `getMany`, `bulk*`, `archiveCollection`) are intentionally absent.

#### I/O & cost

Same per-method RPC profile as `Collection` / `TypedQuery`, scanning all collections whose last segment matches `collectionId` across every parent path.

#### Edge cases

- **Default cursor format:** `CollectionGroup.query()` sets `isCollectionGroup = true`, so when no explicit `orderBy` is given, `paginate()` / `stream()` encode `nextCursor` using the **full document `path`** (e.g. `['authors/ada/posts/p1']`) rather than `id` (`['p1']`).
- **Firestore index scope:** Filtered or ordered `CollectionGroup` queries require a **collection-group-scope** index, separate from single-collection composite indexes.
- **Memory matching:** Matches any document whose penultimate path segment equals `collectionId` (`parts.at(-2) === scope`).

---

### `Document`

Properties: `id`, `path` (normalized via `joinPath`), `parentId` (`string | undefined`), `model`, `adapter`.

| Method | Behavior | I/O & Cost |
| --- | --- | --- |
| `get(options?)` | Converted data or `undefined` | 1 read RPC |
| `getRaw()` | Stored data via `fromFirestoreRaw` or `undefined` | 1 read RPC |
| `getOrThrow(options?)` | Converted data; throws `DocumentNotFoundError` if missing | 1 read RPC |
| `exists()` | Returns `snapshot.exists` (`boolean`) | 1 read RPC (full document read billed in Firestore) |
| `create(data)` | Validates with `create ?? set ?? base`, adds timestamps & `parentalId`; fails if document exists | Admin: 1 write · Web: 1 transaction (1 read + 1 write) |
| `set(data)` | Overwrites entire document; validates with `set ?? base`; double-strips excluded fields; sets `updatedAt` | 1 write RPC |
| `set(data, { merge: true })` | Partial merge; **not** schema-validated; strips excluded fields; sets `updatedAt` | 1 write RPC |
| `set(data, { mergeFields })` | Field-scoped merge; **not** schema-validated; strips excluded fields; sets `updatedAt` | 1 write RPC |
| `update(data)` | Partial update; **not** schema-validated; strips excluded fields; sets `updatedAt`; fails if missing | 1 write RPC |
| `delete()` | Removes document (idempotent if missing) | 1 write RPC |
| `archive(archiveCollection?)` | Delegates to `archiveCollection.archiveDocument(this)` | 1 transaction (1 read + 1 create + 1 delete) |
| `subcollection(key)` | Child `Collection<ModelSubcollections<M>[K]>` | **0 RPCs** |
| `archiveCollection()` | Sibling `ArchiveCollection<M>` under the same parent | **0 RPCs** |

#### Parameter constraints & defaults

- Constructor `path`: normalized with `joinPath(path)`; must have an even segment count (`>= 2`) so `getDocumentIdFromPath(path)` is non-empty.
- `set(data, options)`: passing either `merge: true` or a defined `mergeFields` array puts `ConverterPipeline.toFirestoreSet` into merge mode (skips schema validation). When both are passed, `mergeFields` takes precedence. The merge payload type is `ModelMergeSetInput<M>`, which has no dot-path keys: use nested objects in the payload and dotted paths only in the `mergeFields` mask. When automatic timestamps are enabled, the ODM adds the configured update timestamp field (`updatedAt` by default) to the mask, including on transaction and batch writes. With `injectId: false`, `id` is an ordinary field and is kept on writes.
- `archive(archiveCollection)`: defaults to `this.archiveCollection()`.

#### Throws / Error matrix

| Method | Error | Condition |
| --- | --- | --- |
| Constructor | `TypeError` | `path` is empty or has an odd number of segments (`Invalid Firestore document path: ...`) |
| `getOrThrow` | `DocumentNotFoundError` | Document does not exist |
| `get`, `getOrThrow` | `SchemaValidationError` | Stored data fails `get ?? base` validation |
| `create`, non-merge `set` | `SchemaValidationError` | Input fails `set ?? base` validation |
| `create`, non-merge `set`, `get`, `getOrThrow` | `TypeError` | Schema returns a non-plain object |
| `create`, non-merge `set`, `get`, `getOrThrow` | `Error` | Schema is asynchronous |
| `create` | Adapter error | Document already exists |
| `update` | Adapter error | Document does not exist |
| `archive` | `DocumentNotFoundError` / `TypeError` | Source doc missing, adapter mismatch, or archive path equals doc path |
| `subcollection` | `TypeError` | `key` is not an own property of `model.subcollections` (`Unknown subcollection: ...`) |

#### Edge cases

- **Non-merge `set()` drops `createdAt`:** Because it replaces the whole document and only stamps `updatedAt`, use `update()` or `set(data, { merge: true })` to preserve `createdAt`.
- **Memory `mergeFields` check:** If a field listed in `mergeFields` resolves to `undefined` in `data`, `MemoryAdapter` throws `Error('Missing merge field: ...')`.
- **`exists()` cost:** Firestore does not expose a free existence check in client/admin SDKs; `exists()` reads the whole document.

---

### `DocumentNotFoundError`

```ts
class DocumentNotFoundError extends Error {
  constructor(readonly path: string, readonly id: string = getDocumentIdFromPath(path) ?? '');
  readonly path: string;
  readonly id: string;
}
```

- `name` is `'DocumentNotFoundError'`.
- Message is `` `Document not found: ${path}` ``.
- Thrown by `Document.getOrThrow()`, `ArchiveCollection.restore()`, and `TypedTransaction.archive()` (used by `Document.archive()` and `ArchiveCollection.archiveDocument()`).

---

### `ArchiveCollection`

Properties: `path` (normalized via `joinPath`), `model`, `adapter`.

| Method | Behavior | I/O & Cost |
| --- | --- | --- |
| `doc(id)` | `Document<M>` inside the archive | **0 RPCs** |
| `get(id)` / `getRaw(id)` | **Raw** stored data or `undefined` | 1 read RPC |
| `getAll()` | All archived records, **raw** | 1 query RPC |
| `query()` | Queries archive fields such as `archivedAt`. `get()`, `first()` and `paginate()` apply model conversion. `getRaw()` returns typed stored fields and respects projections. | **0 RPCs** until terminal |
| `archiveDocument(sourceDoc)` | Runs `runTypedTransaction(this.adapter, tx => tx.archive(sourceDoc, this))` | 1 transaction (1 read + 1 create + 1 delete) |
| `restore(id, targetCollection)` | Moves back via transaction; returns restored `Document<M>` | 1 transaction (1 read + 1 create + 1 delete) |
| `purge(id)` | Permanently deletes archived record (idempotent) | 1 write RPC |

#### Throws / Error matrix

| Method | Error | Condition |
| --- | --- | --- |
| `doc`, `get`, `getRaw`, `restore`, `purge` | `TypeError` | `id` is empty or contains `/` |
| `archiveDocument` | `TypeError` | `sourceDoc.adapter !== this.adapter` or archive path equals `sourceDoc.path` |
| `archiveDocument` | `DocumentNotFoundError` | Source document does not exist |
| `restore` | `TypeError` | `targetCollection.adapter !== this.adapter` or `source.path === target.path` |
| `restore` | `DocumentNotFoundError` | Archived document does not exist |
| `restore` | Adapter error | Target document already exists (uses `tx.create`) |

#### Edge cases

- **`get()` / `getAll()` skip conversion:** Even though they are typed as `ModelArchivedData<M>`, they call `getRaw()` and do **not** validate, run `readFilters`, or inject `id`.
- **`query().get()` does convert:** Unlike `archive.get(id)`, `archive.query().get()` runs `fromFirestoreGet` and validates against `get ?? base`. Pass `{ validate: false }` if archived docs omit required fields or add `archivedAt` not present in your schema.
- **`restore()` skips `set` validation:** Uses `pipeline.toFirestoreRestore`, which strips `archivedAtField` (and `id`, unless `injectId: false`) and stamps `updatedAt` while preserving the original `createdAt` and stored fields.

---

### Transactions and batches

```ts
function runTypedTransaction<T>(
  adapter: FirestoreAdapter,
  fn: (tx: TypedTransaction) => T | Promise<T>,
): Promise<T>;

function createTypedBatch(adapter: FirestoreAdapter): TypedBatch;

const transaction: { run: typeof runTypedTransaction; batch: typeof createTypedBatch };
```

| Method | `TypedTransaction` | `TypedBatch` | Sync / Async |
| --- | :---: | :---: | --- |
| `create(doc, data)` | ✓ | ✓ | Sync (queued) |
| `set(doc, data, options?)` | ✓ | ✓ | Sync (queued) |
| `update(doc, data)` | ✓ | ✓ | Sync (queued) |
| `delete(doc)` | ✓ | ✓ | Sync (queued) |
| `get(doc, options?)` / `getRaw(doc)` | ✓ | | Async (Promise) |
| `archive(doc, archiveCollection?)` | ✓ | | Async (Promise: reads then queues writes) |
| `commit()` | | ✓ | Async (Promise) |

#### Parameter constraints & defaults

- Every document / archive collection passed to a transaction or batch must share the exact same `adapter` instance (`===`).
- Firestore enforces a maximum of **500 writes** per `TypedBatch` commit; `TypedBatch` does **not** auto-chunk (use `Collection.bulk*` for > 500 writes).
- `MemoryAdapter.runTransaction` retries up to **5 attempts** on concurrent write conflicts.

#### Throws / Error matrix

| Error | Condition |
| --- | --- |
| `TypeError` | `doc.adapter !== txAdapter` or `archiveCollection.adapter !== txAdapter` |
| `TypeError` | `tx.archive(doc, archive)` where `archive.doc(doc.id).path === doc.path` |
| `DocumentNotFoundError` | `tx.archive(doc)` when `doc` does not exist |
| `SchemaValidationError` | `create` / non-merge `set` fails `set ?? base`, or `tx.get` fails `get ?? base` |
| `Error` | Calling `tx.get` / `tx.getRaw` / `tx.archive` after any write was queued (`Transaction reads must precede writes`) |
| `Error` | Calling write methods or `commit()` on an already-committed `TypedBatch` (`Batch has already been committed`) |
| `Error` | `MemoryAdapter`: transaction exceeded 5 conflict retries (`Transaction conflicted with concurrent writes`) |

#### Edge cases

- **Web `TypedBatch` with `create()`:** If a batch queues even one `create()`, `createWebAdapter` executes the entire batch inside `runTransaction` to check existence preconditions first (extra reads and possible contention retries).
- **Transaction callback purity:** Firestore may re-run the `fn` callback multiple times on contention. Avoid mutating external state inside `fn`. See [Transactions & Errors](./transactions-and-errors.md).

```ts
const doc = users.doc('ada');

await runTypedTransaction(users.adapter, async tx => {
  const user = await tx.get(doc);
  if (user) tx.update(doc, { age: user.age + 1 });
});

const batch = createTypedBatch(users.adapter);
batch.create(users.doc('grace'), { name: 'Grace', age: 40 });
batch.delete(doc);
await batch.commit();
```

---

### Converter pipeline

```ts
class ConverterPipeline<TSchemas extends SchemaSet = SchemaSet> {
  constructor(options?: ConverterPipelineOptions<TSchemas>);
  fromFirestoreRaw(data: Data): Data;
  fromFirestoreGet(data: Data, context: ReadContext, options?: { validate?: boolean }): Data;
  toFirestoreCreate(data: Data, context: WriteContext): Data;
  toFirestoreSet(data: Data, context: WriteContext, options?: { merge?: boolean }): Data;
  toFirestoreUpdate(data: Data, context: WriteContext): Data;
  toFirestoreArchive(data: Data, context: WriteContext): Data;
  toFirestoreRestore(data: Data, context: WriteContext): Data;
}

function createConverterPipeline(options?: ConverterPipelineOptions): ConverterPipeline;
const pipeline: ConverterPipeline; // default options, no schemas
```

| Method | Strips excluded fields | Adds timestamps | Validates | Notes |
| --- | :---: | :---: | :---: | --- |
| `fromFirestoreRaw` | — | — | — | Returns `data` unchanged |
| `fromFirestoreGet` | — | — | `get ?? base` (if enabled) | Injects `id` (`injectId !== false`), runs `readFilters` |
| `toFirestoreCreate` | `id` only (`injectId !== false`) | `createdAt`, `updatedAt` | `create ?? set ?? base` (if enabled) | Runs `writeFilters` after `id` strip and before validation; adds `parentalId` if nested & absent |
| `toFirestoreSet` (`merge: false`) | Before & after validate | `updatedAt` | `set ?? base` (if enabled) | Runs `writeFilters` before `stripUpdateFields`; does **not** add `createdAt` |
| `toFirestoreSet` (`merge: true`) | Yes | `updatedAt` | — | Runs `writeFilters` before `stripUpdateFields`; skips schema validation |
| `toFirestoreUpdate` | Yes | `updatedAt` | — | Runs `writeFilters` before `stripUpdateFields`; zero-copy fast path when no nested exclusions |
| `toFirestoreArchive` | `id` only (`injectId !== false`) | `archivedAt`, `updatedAt` | — | Preserves remaining fields verbatim |
| `toFirestoreRestore` | `id` (`injectId !== false`), `archivedAtField` | `updatedAt` | — | Preserves remaining fields (incl. `createdAt`) |

#### Throws / Error matrix

| Error | Condition |
| --- | --- |
| `SchemaValidationError` | Schema validation fails on write (including when no sentinel placeholder satisfies the schema) or on read |
| `TypeError` | Schema returns a non-plain object (`A Firestore document schema must return an object`) |
| `Error` | Asynchronous schema |

#### Edge cases

- **Sentinel placeholder retry on write:** When `data` contains `FieldValueSentinel` values and the schema rejects them, the pipeline retries with placeholders (`increment` → `[operand, 0]`, `arrayUnion`/`arrayRemove` → `[elements]`, `serverTimestamp` → `[TimestampLike, Date]`, and `deleteField` keys are left out of the validated copy). On success, sentinels are restored only at paths present in the schema output, so keys the schema stripped are never brought back. If no placeholder satisfies the schema, the pipeline throws `SchemaValidationError`; the unvalidated input is never written. Placeholders do not enforce constraints on the value Firestore will store. For strict constraints, use `timestampSchema()` for timestamp fields or `withFieldValueSchema()` to accept sentinels explicitly.
- **Nested exclusion cleanup:** When dot-path exclusions remove every key inside a nested map, the emptied parent map is dropped so an update does not overwrite the stored map with `{}`. Sentinels and `TimestampLike` objects are treated as atomic leaf values, never traversed as maps.
- **I/O & cost:** Pure CPU; **0 Firestore RPCs**.

Types: `ConverterMode`, `ReadContext`, `WriteContext`, `ReadFilter`, `WriteFilter`, `ConverterPipelineOptions`. See [Converters](./converters.md).

---

### Standard Schema helpers

| Export | Behavior | Throws |
| --- | --- | --- |
| `validateSchema(schema, value, { schemaName? })` | Returns output | `SchemaValidationError` on issues; plain `Error` on async schema |
| `safeValidateSchema(schema, value)` | `{ success: true, value }` or `{ success: false, issues }` | Plain `Error` on async schema |
| `validateSchemaAsync(schema, value, { schemaName? })` | Promise version of `validateSchema` | `SchemaValidationError` on issues |
| `safeValidateSchemaAsync(schema, value)` | Promise version of `safeValidateSchema` | Never throws for validation issues |
| `createTypeGuard(schema)` | `(value: unknown) => value is InferSchemaInput<S>` | Plain `Error` on async schema |
| `isStandardSchema(value)` | `true` if `value['~standard'].validate` is a function | Never |
| `isBaseSchema` | Alias of `isStandardSchema` | Never |
| `SchemaValidationError` | `Error` with `readonly issues` and `readonly schemaName` | — |
| `ValidationResult<T>` | Discriminated union result type | — |

`SchemaValidationError.message` joins issue messages with `'; '` (falling back to `'Schema validation failed'` when empty). Models and `ConverterPipeline` use synchronous validation exclusively.

---

### FieldValue sentinels

| Function | Effect | Edge cases |
| --- | --- | --- |
| `serverTimestamp()` | Server write timestamp | Replaced with `MemoryTimestamp.now()` in Memory adapter |
| `increment(n)` | Atomic numeric addition | In Memory, missing / non-number previous value behaves as `0` (stores `n`) |
| `arrayUnion(...elements)` | Appends elements not already present | Structural deep comparison in Memory |
| `arrayRemove(...elements)` | Removes all matching elements | Structural deep comparison in Memory |
| `deleteField()` | Removes field | Valid only in `update()` or merge `set()` (Firestore rejects it in `create()` / non-merge `set()`) |

Helpers: `fieldValues` (object containing all five), `isFieldValueSentinel(value)`, `isTimestampLike(value)` (checks numeric `seconds`/`nanoseconds`, functions `toDate`/`toMillis`, and optional function `isEqual`).

Types: `FieldValueSentinel`, `FieldValueKind`, `ServerTimestampSentinel`, `IncrementSentinel`, `ArrayUnionSentinel<T>`, `ArrayRemoveSentinel<T>`, `DeleteFieldSentinel`, `TimestampLike`, `DateLike`.

The factories return frozen objects branded with `Symbol.for('typed-firestore-odm.fieldValue')`, and `isFieldValueSentinel` requires that brand. A plain object or parsed JSON with a matching `__odmFieldValue` string is ordinary data.

Use these sentinels instead of SDK-specific `FieldValue` objects so model code runs identically on Admin, Web, and Memory adapters.

---

### Type utilities

| Type | Meaning |
| --- | --- |
| `WithFieldValue<T>` | `T` with matching sentinels allowed on `Date`, `TimestampLike`, `number`, arrays, and nested objects |
| `PartialWithFieldValue<T>` | Deep partial; also allows `deleteField()` |
| `DotUpdateData<T>` | `PartialWithFieldValue<T>` plus optional strictly typed nested dot-path keys (`Exclude<FieldPath<T>, keyof T>`) accepting `PartialWithFieldValue<PathValue<T, P>> \| DeleteFieldSentinel` |
| `UpdateData<T>` | Alias of `DotUpdateData<T>` |
| `FieldPath<T, D = 5>` | Union of dot-separated field paths for `T` up to depth `D` (treats `Date`, `TimestampLike`, `Uint8Array`, arrays, functions, and sentinels as leaves) |
| `PathValue<T, P>` | Value type at dot-path `P` in `T`, propagating `undefined` / `null` along optional/nullable ancestors |
| `NumericFieldPath<T>` | Subset of `FieldPath<T>` whose non-nullish value type is assignable to `number` |
| `QueryField<T>` | `FieldPath<T> \| '__name__'` |
| `WhereValue<V, Op>` | Operator-aware `where()` value type (`in`/`not-in` → array, `array-contains` → element, `array-contains-any` → element array) |
| `SelectResult<T, F>` | Narrowed projection type for selected field paths `F`, preserving `id` when present on `T` |
| `TypedAggregateFieldSpec<T>` / `TypedAggregateSpec<T>` | Typed `count` / `sum` / `average` aggregate spec restricting numeric aggregations to `NumericFieldPath<T>` |
| `SchemaSet<TBase, TGet, TSet, TCreate>` | `{ base, get?, set?, create? }` |
| `InferSchemaInput<S>` / `InferSchemaOutput<S>` | Schema input / output |
| `InferBaseData<TSchemas>` | `base` output |
| `InferGetInput<TSchemas>` / `InferGetData<TSchemas>` | `get ?? base` input / output |
| `InferSetInput<TSchemas>` / `InferSetOutput<TSchemas>` | `set ?? base` input / output |
| `InferCreateInput<TSchemas>` / `InferCreateOutput<TSchemas>` | `create ?? set ?? base` input / output |
| `ModelGetData<M>` | Result of `get()`; automatically intersects `{ readonly id: string }` when `injectId !== false` and `id` is not already in the schema output |
| `ModelSetInput<M>` | `WithFieldValue<InferSetInput<M['schemas']>>` |
| `ModelCreateInput<M>` | `WithFieldValue<InferCreateInput<M['schemas']>>` |
| `ModelMergeSetInput<M>` | Input of merge `set`: `PartialWithFieldValue<InferSetInput<M['schemas']>>` (nested objects, no dot-path keys) |
| `ModelUpdateInput<M>` | Input of `update` (`UpdateData<InferSetInput<M['schemas']>>`, dot paths allowed) |
| `ModelArchivedData<M>` | `InferBaseData<M['schemas']> & { archivedAt?: TimestampLike }`; `id` is omitted unless `injectId: false` |
| `ModelSubcollections<M>` | Declared child models |

Other exported types: `AnyModel`, `ModelOptions`, `ModelExtendOptions`, `BoundModel`, `Database`, `DatabaseCollections`, `DatabaseGroups`, `DatabaseArchives`, `AnyStandardSchema`, `BaseSchema`, `GetSchema`, `SetSchema`, `CreateSchema`, `StandardSchemaV1`, `WhereFilterOp`, `OrderByDirection`, `DocumentIdMeta`, `TimestampsMeta`, `ParentalMeta`, `ArchiveMeta`, `JoinPath<A, B>`, `IsLeafValue<T>`.

---

### Path utilities

| Function | Example → result | Edge case |
| --- | --- | --- |
| `splitPath(path)` | `'a//b/'` → `['a', 'b']` | Strips empty segments |
| `joinPath(...segments)` | `('users/', '/ada')` → `'users/ada'` | Normalizes slashes |
| `getDocumentIdFromPath(path)` | `'users/ada'` → `'ada'` | Returns `''` for odd segment counts (collection paths) |
| `getCollectionNameFromPath(path)` | `'users/ada/posts/p1'` → `'posts'` | Returns `''` for empty path |
| `getParentDocumentId(collectionPath)` | `'users/ada/posts'` → `'ada'` | Expects a **collection** path; returns `undefined` for top-level collections |
| `getParentCollectionPath(docPath)` | `'users/ada/posts/p1'` → `'users/ada/posts'` | Returns `''` if fewer than 2 segments |

---

### Memory adapter

```ts
// import { createMemoryAdapter } from '@blueheartsworkshop/typed-firestore-odm/memory';  // or from '@blueheartsworkshop/typed-firestore-odm'
function createMemoryAdapter(): MemoryAdapter;

interface MemoryAdapter extends FirestoreAdapter {
  readonly kind: 'memory';
  clear(): void;
  dump(): Map<string, Record<string, unknown>>; // deep-cloned snapshot keyed by document path
}

class MemoryTimestamp implements TimestampLike {
  constructor(seconds: number, nanoseconds: number);
  static now(): MemoryTimestamp;
  toDate(): Date;
  toMillis(): number;
  isEqual(other: TimestampLike): boolean;
}
```

#### Behavioral parity notes

| Aspect | Memory adapter | Real Firestore (Admin / Web) |
| --- | --- | --- |
| Composite & collection-group indexes | **Not enforced** | Required (`FAILED_PRECONDITION`) |
| `getDocuments` / `getMany` | Instant Map lookup | Admin: `db.getAll` · Web: 30-ID `in` query chunks |
| `select()` | Client-side `projectFields` | Admin: server-side · Web: client-side `projectFields` |
| `create` / `bulkCreate` | Atomic Map check | Admin: native `create` · Web: wrapped in `runTransaction` |
| Transaction retry limit | 5 attempts, then throws `Error` | SDK-managed backoff & retries |
| `!=` / `not-in` with `null` | Excludes `null` target / value array containing `null` | Matches Firestore semantics |
| Missing `orderBy` field | Excludes document | Excludes document |
| Non-finite numbers in `sum` / `average` | Ignored | Server aggregation rules |

---

### Adapter types

Type-only exports: `FirestoreAdapter` (alias `Adapter`), `AdapterTransaction`, `AdapterBatch`, `DocumentSnapshotLike`, `QueryConstraintSpec`, `AggregateFieldSpec`, `AggregateSpec`, `AggregateResult`, `SetOptions`. See [Adapters](./adapters.md#custom-adapters).

---

## `@blueheartsworkshop/typed-firestore-odm/admin`

```ts
import { getFirestore } from 'firebase-admin/firestore';
import { createAdminAdapter } from '@blueheartsworkshop/typed-firestore-odm/admin';

const adapter = createAdminAdapter(getFirestore());
```

- Signature: `createAdminAdapter(db: Firestore): FirestoreAdapter`.
- Requires peer dependency `firebase-admin >= 12`.
- `kind`: `'admin'`. Uses native `db.getAll()` (in chunks of 500 paths), native `doc.create()`, server-side `.select()`, `AggregateField`, and `Timestamp.now()`.

---

## `@blueheartsworkshop/typed-firestore-odm/web`

```ts
import { getFirestore } from 'firebase/firestore';
import { createWebAdapter } from '@blueheartsworkshop/typed-firestore-odm/web';

const adapter = createWebAdapter(getFirestore(app));
```

- Signature: `createWebAdapter(db: Firestore): FirestoreAdapter`.
- Requires peer dependency `firebase >= 11`.
- `kind`: `'web'`. Key differences:
  - `getDocuments` normalizes paths, groups them by collection, deduplicates IDs, and runs `where(documentId(), 'in', chunk)` queries of up to **30 IDs** each, at most **20** at a time.
  - `createDocument` and any `createBatch()` containing a `create` run inside `runTransaction` to enforce existence preconditions.
  - `select()` downloads full documents and projects fields client-side via `projectFields`.

---

## `@blueheartsworkshop/typed-firestore-odm/zod`

Requires peer dependency `zod >= 3.24.0 || >= 4.0.0`.

| Export | Accepts / Returns | Notes |
| --- | --- | --- |
| `timestampSchema()` | Any `TimestampLike` (Admin, Web, or `MemoryTimestamp`) | Custom Zod schema using `isTimestampLike` |
| `dateOrTimestampSchema()` | `Date` or `TimestampLike` | `z.union([z.date(), timestampSchema()])` |
| `fieldValueSchema()` | Any ODM `FieldValueSentinel` | Custom Zod schema using `isFieldValueSentinel` |
| `withFieldValueSchema(schema)` | `schema` or any ODM sentinel | Widens output type to include sentinels |
| `createModelSchemas({ base, get?, set?, create? })` | Typed `SchemaSet<TBase, TGet, TSet, TCreate>` | Omits `get` / `set` / `create` keys when `undefined` |

```ts
import { z } from 'zod';
import { createModelSchemas, dateOrTimestampSchema, timestampSchema } from '@blueheartsworkshop/typed-firestore-odm/zod';

const base = z.object({ title: z.string(), publishedAt: dateOrTimestampSchema().optional() });

const schemas = createModelSchemas({
  base,
  get: base.extend({ id: z.string(), createdAt: timestampSchema() }),
});
```

Sentinels are already handled by `ConverterPipeline` during write validation, so `withFieldValueSchema` is usually **not** required just to write sentinels through a model. It is required when no placeholder can satisfy a constraint (for example `.min()` on a number or array), otherwise the write throws `SchemaValidationError`.

---

## Troubleshooting FAQ

### 1. `SchemaValidationError` on legacy documents during reads

- **Symptom:** `getAll()`, `getMany()`, or `query.get()` throws `SchemaValidationError` even though only one old document is missing a newly added field.
- **Cause:** Read validation runs on every returned snapshot; a single invalid document fails the entire call.
- **Fix:** Make new fields optional/defaulted in `schemas.get` during rollout, pass `{ validate: false }` for read-only inspection or backfill scripts, or run a zero-downtime migration. See [Schemas & Migrations](./schemas-and-migrations.md).

### 2. `select()` returns partial data or fails with `SchemaValidationError`

- **Symptom:** Fields you did not select are missing; or calling `.select('name').get({ validate: true })` throws `SchemaValidationError`.
- **Cause:** `select()` intentionally auto-disables validation when `options.validate` is omitted. Passing `{ validate: true }` forces `get ?? base` validation against a partial object.
- **Fix:** Leave `validate` omitted (or `false`) for projections, or validate the projected shape manually with `safeValidateSchema`. Remember that on the Web adapter, `select()` still downloads the full document before projecting client-side. See [Queries & Performance](./queries-and-performance.md).

### 3. Web `create()` / `bulkCreate()` contention or `Document already exists`

- **Symptom:** High-concurrency writes on the Web adapter retry repeatedly, hit `ABORTED`, or fail with `Error: Document already exists: <path>`.
- **Cause:** The Web SDK lacks native `create()`, so `createWebAdapter` wraps `createDocument()` and any `TypedBatch` containing a `create` inside `runTransaction` to read and check existence first.
- **Fix:** Reduce `concurrency` on `bulkCreate`, use `set(data)` when idempotent overwrite is acceptable, or perform bulk inserts on the server with the Admin adapter. See [Adapters](./adapters.md) and [Transactions & Errors](./transactions-and-errors.md).

### 4. Query works in `MemoryAdapter` but fails in Firestore (`FAILED_PRECONDITION`)

- **Symptom:** Tests pass on `createMemoryAdapter()`, but production/emulator throws `The query requires an index`.
- **Cause:** `MemoryAdapter` evaluates constraints in-memory and never checks Firestore composite or collection-group index definitions.
- **Fix:** Run integration tests against the Firestore Emulator and declare required indexes in `firestore.indexes.json` (remember collection-group indexes use a separate scope from collection indexes). See [Queries & Performance](./queries-and-performance.md) and [Testing](./testing.md).

### 5. `undefined` fields rejected or missing fields in `mergeFields`

- **Symptom:** Firestore SDK throws on `undefined` property values, or `MemoryAdapter` throws `Error: Missing merge field: <field>`.
- **Cause:** Firestore forbids `undefined` values unless `ignoreUndefinedProperties` is enabled on the SDK instance; `MemoryAdapter` rejects `mergeFields` entries whose value is `undefined` in `data`.
- **Fix:** Omit optional keys or use `deleteField()` (only in `update()` / merge `set()`). Ensure every key listed in `mergeFields` is explicitly present in the payload. See [Schemas & Migrations](./schemas-and-migrations.md).

### 6. `paginate()` / `stream()` cursor format changed

`nextCursor` includes the sort values and document key. Pass it back unchanged to the same query. If the new ordering adds a cursor field, restart from the first page to replace a saved cursor from an older version.

### 7. `Transaction reads must precede writes` or cross-adapter `TypeError`

- **Symptom:** Transaction throws `Error: Transaction reads must precede writes`, or throws `TypeError: Document and operation must use the same adapter`.
- **Cause:** Calling `tx.get()`, `tx.getRaw()`, or `tx.archive()` (which reads internally) after queuing a write violates Firestore's read-before-write rule; passing a `Document` created from a different `create*Adapter()` instance fails the strict `===` identity check.
- **Fix:** Complete all `tx.get()` / `tx.getRaw()` calls before any write, and pass a single shared adapter instance to related collections/models. See [Transactions & Errors](./transactions-and-errors.md).

### 8. `createdAt` disappears after `set()`, or `ArchiveCollection.query().get()` fails validation

- **Symptom:** `createdAt` is gone after calling `doc.set(data)`, or `archive.query().get()` throws `SchemaValidationError` when `archive.get(id)` succeeds.
- **Cause:** Non-merge `set()` replaces the entire document and only writes `updatedAt`. `archive.get(id)` / `archive.getAll()` return raw data without validation, whereas `archive.query().get()` runs `fromFirestoreGet` and validates against `get ?? base`.
- **Fix:** Use `doc.update()` or `doc.set(data, { merge: true })` to preserve `createdAt`. On `archive.query().get()`, pass `{ validate: false }` or use `getRaw()` if archived documents differ from the active `get` schema. See [Converters](./converters.md) and [Transactions & Errors](./transactions-and-errors.md).
