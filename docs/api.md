[한국어](./api.ko.md)

# API reference {#api-reference}

This reference covers the public API of `@blueheartsworkshop/typed-firestore-odm` v1.1.0. The twelve import entrypoints ship ESM and CommonJS builds with matching TypeScript declarations.

<ReferenceDiagram variant="api-entrypoints" locale="en" />

| Entrypoint | Use | Runtime |
| --- | --- | --- |
| [`@blueheartsworkshop/typed-firestore-odm`](#typed-firestore-odm) | Models, references, queries, converters, errors, and Memory | SDK-independent core |
| [`@blueheartsworkshop/typed-firestore-odm/admin`](#typed-firestore-odmadmin) | `createAdminAdapter` | `firebase-admin >= 12` |
| [`@blueheartsworkshop/typed-firestore-odm/web`](#typed-firestore-odmweb) | `createWebAdapter` | `firebase >= 11` |
| [`@blueheartsworkshop/typed-firestore-odm/memory`](#typed-firestore-odmmemory) | `createMemoryAdapter`, `MemoryTimestamp` | In-process store |
| [`@blueheartsworkshop/typed-firestore-odm/zod`](#typed-firestore-odmzod) | Zod schema helpers | `zod >= 3.24.0` |
| [`@blueheartsworkshop/typed-firestore-odm/yaml`](#yaml-section) | Runtime YAML models and seeding | Node.js file loaders, bundled YAML parser |
| [`@blueheartsworkshop/typed-firestore-odm/yaml/runtime`](#yaml-runtime) | Models and databases from parsed configuration | Browser, Edge, and Node.js |
| [`@blueheartsworkshop/typed-firestore-odm/vite`](#vite-plugin) | YAML imports and declaration generation | Vite / Rollup build environment |
| [`@blueheartsworkshop/typed-firestore-odm/codegen`](#typed-firestore-odmcodegen) | YAML parsing and artifact generation | Node.js file loaders, bundled YAML parser |
| [`@blueheartsworkshop/typed-firestore-odm/react`](#framework-bindings-v110) | `useReactiveStore`, `useDocument`, `useQuery` | `react >= 18` (optional peer) |
| [`@blueheartsworkshop/typed-firestore-odm/vue`](#framework-bindings-v110) | `useReactiveStore`, `useDocument`, `useQuery` | `vue >= 3.3` (optional peer) |
| [`@blueheartsworkshop/typed-firestore-odm/svelte`](#framework-bindings-v110) | `toSvelteStore`, `documentStore`, `queryStore` | `svelte >= 4` (optional peer, zero runtime imports) |

For the `typed-firestore-odm` CLI executable, see the [YAML-First guide](./yaml-codegen.md).

Signatures omit some generic defaults and modifiers for readability. `M` represents a model and `Data` is `Record<string, unknown>`.

## `@blueheartsworkshop/typed-firestore-odm` {#typed-firestore-odm}

### `defineModel`

```ts
function defineModel(options: ModelShorthandOptions<TName, TBase, TSubcollections, TInjectId, TScopes> & { readonly softDelete?: TSoftDelete | undefined }):
  Model<TName, { readonly base: TBase }, TSubcollections, TInjectId, TScopes, TSoftDelete>;

function defineModel(options: ModelOptions<TName, TSchemas, TSubcollections, TInjectId, TScopes> & { readonly softDelete?: TSoftDelete | undefined }):
  Model<TName, TSchemas, TSubcollections, TInjectId, TScopes, TSoftDelete>;
```

#### Parameter constraints & defaults {#parameter-constraints-defaults}

| Option | Type | Default | Constraint / Notes |
| --- | --- | --- | --- |
| `name` | `string` | required | Non-empty single path segment; no `/` or `\0`, not `.` or `..`, and not matching `/^__.*__$/` |
| `schemas` | `SchemaSet` | required unless `schema` is given | `{ base, get?, set?, create? }` Standard Schema v1 objects; validation **must be synchronous** |
| `schema` | Standard Schema v1 | — | Shorthand for `schemas: { base: schema }`; cannot be combined with `schemas` |
| `archiveCollectionName` | `string` | `` `archived_${name}` `` | Non-empty single path segment; no `/` or `\0`, not `.` or `..`, and not matching `/^__.*__$/` |
| `archive` | `string` | — | Alias of `archiveCollectionName`, which takes precedence when both are given |
| `subcollections` | `Record<string, AnyModel>` | `{}` | Child models addressed by key; collection ID is child `model.name` |
| `readFilters` | `readonly ReadFilter[]` | `undefined` | Applied in order on `fromFirestoreGet` after `id` injection and before validation |
| `writeFilters` | `readonly WriteFilter[]` | `undefined` | Applied in order on `create` (after `id` strip, before validation), `set`, and `update` (before `stripUpdateFields`) |
| `immutableFields` | `readonly string[]` | Configured creation timestamp field when timestamps are enabled, otherwise `[]` | Excluded from set and update. Accepts dot paths. |
| `ignoreAttributesAtUpdate` | `readonly string[]` | `[]` | Additional fields stripped from `set` / `update` (supports dot paths) |
| `injectId` | `boolean` | `true` | Injects document ID as `id` during `fromFirestoreGet`; when `injectId !== false`, `ModelGetData<M>` automatically intersects `{ readonly id: string }` if not already present |
| `timestamps` | `boolean \| TimestampOptions` | enabled | Field defaults are `createdAt`, `updatedAt`, and `archivedAt`. |
| `parentalIdField` | `string \| false` | `'parentalId'` | On create, fills the parent ID when available and the validated output has no defined value. |
| `validateOnGet` | `boolean` | `true` | Default read validation flag (overridden per call by `{ validate }` or `select()`) |
| `validateOnWrite` | `boolean` | `true` | Validates `create` (`create ?? set ?? base`), non-merge `set` (`set ?? base`), and `fieldSchemas` validation on `update` / merge `set` (`false` disables both) |
| `transforms` | `{ [field]?: { read?, write? } }` | `undefined` | Per-field conversion of **top-level** fields. See [Transforms and hooks](#transforms-and-hooks) |
| `hooks` | `{ beforeCreate?, beforeSet?, beforeUpdate?, afterRead? }` | `undefined` | Lifecycle hooks. See [Transforms and hooks](#transforms-and-hooks) |
| `scopes` | `Record<string, (query, ...args) => TypedQuery>` | `{}` | Named query fragments exposed as `collection.scopes` / `group.scopes`. See [Scopes](#scopes) |
| `unknownUpdatePath` | `UnknownUpdatePathMode` | `'allow'` | Policy for unmatched paths when `fieldSchemas` is configured. |
| `fieldSchemas` | `Readonly<Record<string, AnyStandardSchema>>` | `undefined` | Validators for touched paths on partial writes |
| `onImmutableUpdate` | `ImmutableUpdateMode` | `'strip'` | Set to `'error'` to reject attempts to update immutable paths. |
| `schemaVersion` | `number` | `undefined` | Current version stamped on creates, full sets, and migrated reads |
| `versionField` | `string` | `'schemaVersion'` | Top-level version field |
| `migrations` | `readonly MigrationStep[]` | `undefined` | Read-time steps with `toVersion` and `ops` |
| `onFutureVersion` | `FutureVersionMode` | `'passthrough'` | Policy for documents whose stored version exceeds `schemaVersion`. |
| `softDelete` | `SoftDeleteConfig` | `undefined` | Boolean or `{ enabled?, field? }`; `true` uses `deletedAt` |

::: tip
While `injectId !== false`, `'id'` is excluded from `set` / `update` even if you override `immutableFields` to `[]`.
:::

#### Throws / Error matrix {#throws-error-matrix}

| Error | Condition |
| --- | --- |
| `TypeError` | `name` is empty, contains `/` or `\0`, is `.` or `..`, or matches `/^__.*__$/` |
| `TypeError` | `archiveCollectionName` is empty, contains `/` or `\0`, is `.` or `..`, or matches `/^__.*__$/` |
| `RangeError` | Invalid metadata field names, metadata collisions, or invalid migration configuration. |

#### I/O & cost {#i-o-cost}

Model construction makes **0 Firestore RPCs**. The examples in this section use the imports and model below.

#### Edge cases {#edge-cases}

- With Zod `z.object(...)` schemas, `createdAt`, `updatedAt`, and `parentalId` are silently stripped on read unless declared in `schemas.get` (or `schemas.base`). The injected `id` is restored after validation when the schema output does not contain it. With the `schema` shorthand, declare those fields as optional in that one schema.
- `archiveCollectionName` defaults are evaluated at model creation time; changing `name` later is not supported because `Model` fields are `readonly`.

```ts
import { z } from 'zod';
import { createDatabase, createMemoryAdapter, createTypedBatch, defineModel, defineSchema, runTypedTransaction } from '@blueheartsworkshop/typed-firestore-odm';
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

#### Transforms and hooks {#transforms-and-hooks}

```ts
interface FieldTransform<TValue = any> {
  read?(value: any, context: ReadContext): any;
  write?(value: TValue, context: WriteContext): any;
}

interface LifecycleHooks {
  readonly beforeCreate?: WriteFilter | undefined;
  readonly beforeSet?: WriteFilter | undefined;
  readonly beforeUpdate?: WriteFilter | undefined;
  readonly afterRead?: ReadFilter | undefined;
}
```

| Direction | Order |
| --- | --- |
| Read | Migrations → ID injection → `readFilters` → read transforms → `afterRead` → validation |
| Write | `writeFilters` → pre-transform field protection on set/update → write transforms → matching hook → field protection on set/update → validation |

Create strips injected IDs before filters and after validation. Transforms apply to top-level fields and skip absent or `undefined` values. Write transforms also skip ODM sentinels. Filters and hooks are synchronous and return the replacement object. Use separate schemas when read and write representations differ. Query operands use the stored representation. Raw reads, archive moves, and archive restores bypass these filters, transforms, and hooks.

#### Scopes {#scopes}

Each scope receives a fresh query as its first argument and returns a query. Extra arguments are exposed to the caller.

YAML codegen turns each static `QuerySpec` into a scope callback using `query.apply(spec)`. Enable `softDelete` for zero-argument `active()` and `trashed()` scopes on collections and collection groups. They filter the configured marker using `== null` and `!= null`, respectively. An explicit scope of the same name takes precedence.

```ts
const Member = defineModel({
  name: 'members',
  schema: z.object({ email: z.string(), age: z.number(), createdAt: timestampSchema().optional() }),
  timestamps: true,
  archive: 'members_trash',
  softDelete: true,
  transforms: { email: { write: email => email.trim().toLowerCase() } },
  hooks: { beforeCreate: data => ({ ...data, age: data.age ?? 0 }) },
  scopes: {
    adults: query => query.where('age', '>=', 18),
    olderThan: (query, age: number) => query.where('age', '>', age),
  },
});

const members = Member.collection(createMemoryAdapter());
await members.scopes.adults().orderBy('age').get();
await members.scopes.olderThan(30).count();
await members.scopes.active().get();
await members.scopes.trashed().get();
```

A scope returns an ordinary `TypedQuery`, so you can keep chaining builders and terminals. Scopes cannot be chained onto one another, and `ArchiveCollection` has no `scopes`.

### Declarative migrations {#declarative-migrations}

`applyMigrations(data: Readonly<Data>, options: MigrationOptions, compiled?: CompiledMigrations): Data` applies pending steps in version order to a copy. A missing or `undefined` version starts at 1. `onFutureVersion` accepts `'passthrough'` (default), `'error'` (reject), or `'readonly'` (freeze output).

| Export | Contract |
| --- | --- |
| `MigrationOptions` | Optional `schemaVersion: number`, `versionField: string`, `migrations: readonly MigrationStep[]`, and `onFutureVersion: FutureVersionMode` |
| `MigrationStep` / `MigrationOp` | `{ toVersion: number; ops: readonly MigrationOp[] }`. Operations are `rename`, `copy`, `default`, `coerce`, and `drop` |
| `CoerceTarget` | `'number'`, `'int'`, `'string'`, `'boolean'`, or `'date'` |
| `compileMigrations(steps?, schemaVersion?, options?)` | Builds a reusable `CompiledMigrations` plan. Options are `Pick<MigrationOptions, 'versionField' \| 'onFutureVersion'>` |
| `assertSchemaVersion(version, versionField?)` / `assertMigrations(steps)` | Validate version settings and migration steps, respectively |
| `deepFreeze<T>(value, seen?)` | Returns a deeply frozen clone of supported values of type `T`; optionally takes a `WeakMap<object, unknown>` for cycle tracking |

[Declarative migration guide](./schemas-and-migrations.md)

### `defineSchema` {#defineschema}

Declares a collection hierarchy top-down. Every node becomes a `Model`, and `subcollections` are built before their parent.

```ts
function defineSchema<const TTree extends SchemaTree>(tree: TTree): SchemaModels<TTree>;

interface SchemaTree { readonly [key: string]: SchemaNode }
type SchemaNode = AnyModel | SchemaNodeConfig;
```

- `SchemaNodeConfig` takes `schema` **or** `schemas`, plus the other `defineModel` options. `name` is optional and defaults to the node key; `subcollections` is a nested `SchemaTree`.
- An existing `Model` used as a node is taken as is.
- `SchemaModels<TTree>` maps each key to its model type, so the result can be passed to `createDatabase`.
- Inside `defineSchema`, the `transforms` values and the `query` argument of `scopes` are not contextually typed (`any`), so `scopes` calls lose result typing. When you need typed scopes or transforms, build that node with `defineModel` and put the model in the tree.
- Pure in-memory construction; **0 Firestore RPCs.** It throws the same errors as `defineModel`.

```ts
const models = defineSchema({
  orgs: {
    schema: z.object({ name: z.string() }),
    subcollections: {
      projects: {
        schema: z.object({ title: z.string() }),
        subcollections: { tasks: { schema: z.object({ title: z.string(), done: z.boolean() }) } },
      },
    },
  },
});

const orgDb = createDatabase(createMemoryAdapter(), models);
await orgDb.collections.orgs.doc('acme').sub.projects.doc('p1').sub.tasks.create({ title: 'Ship', done: false });
const open = await orgDb.groups.tasks.find({ where: { done: false } });
```

### `Model` {#model}

| Member | Type / Return | Notes |
| --- | --- | --- |
| `name` | `TName` | Read-only collection ID |
| `schemas` | `TSchemas` | Read-only `{ base, get?, set?, create? }` |
| `pipeline` | `ConverterPipeline<TSchemas>` | Read-only pipeline instance |
| `archiveCollectionName` | `string` | Read-only archive collection ID |
| `subcollections` | `TSubcollections` | Read-only child model map |
| `injectId` | `TInjectId` | Read-only flag controlling `id` injection (default `true`) |
| `scopes` | `ModelScopeSet<TSchemas, TInjectId, TScopes, TSoftDelete>` | Read-only named scope definitions (default `{}`) |
| `isBase(value)` | `value is InferSchemaInput<TSchemas['base']>` | Synchronous type guard for `base` schema input |
| `isGet(value)` | `value is InferGetInput<TSchemas>` | Synchronous type guard for `get ?? base` schema input |
| `isSet(value)` | `value is InferSetInput<TSchemas>` | Synchronous type guard for `set ?? base` schema input |
| `isCreate(value)` | `value is InferCreateInput<TSchemas>` | Synchronous type guard for `create ?? set ?? base` schema input |
| `withSubcollections(subcollections)` | `Model<TName, TSchemas, MergeSubcollections<TSubcollections, TExtra>, TInjectId, TScopes, TSoftDelete>` | Returns a new `Model` with additional/overridden subcollections |
| `extend(overrides)` | New `Model` with merged types | Accepts `ModelExtendOptions`. Appends filters and migration steps, merges subcollections, transforms, hooks, scopes, field schemas and timestamp settings, and deduplicates excluded fields. |
| `collection(adapter, path = name)` | `Collection<this>` | Normalizes `path` with `joinPath` |
| `collectionGroup(adapter)` | `CollectionGroup<this>` | Scoped to `collectionId = name` |
| `archiveCollection(adapter, path = archiveCollectionName)` | `ArchiveCollection<this>` | Points at the **top-level** archive by default |
| `bind(adapter, path = name)` | `BoundModel<this>` | Binds `adapter` (and optional `path`) once and returns a `BoundModel` helper |

#### Throws / Error matrix {#throws-error-matrix-1}

| Error | Condition |
| --- | --- |
| `Error` | Calling `isBase` / `isGet` / `isSet` / `isCreate` when the target schema returns a Promise / thenable |

#### I/O & cost {#i-o-cost-1}

All `Model` members and factory methods are synchronous and execute **0 Firestore RPCs**.

#### Edge cases {#edge-cases-1}

- `model.archiveCollection(adapter)` points at the **top-level** archive collection (`archived_<name>`). For subcollection documents, use `collection.archiveCollection()` or `document.archiveCollection()` so the archive stays a sibling under the same parent.
- `isBase`, `isGet`, `isSet`, and `isCreate` validate synchronously and return `false` on validation failure rather than throwing `SchemaValidationError`.
- `extend()` accepts `schemas` for replacement schema sets. A non-empty `immutableFields` override adds to the base protections, including the effective creation-timestamp field when the base left the list unset. An empty override clears that list.

### `BoundModel` {#boundmodel}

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

### `createDatabase` {#createdatabase}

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
  batch(callback: (batch: TypedBatch) => void | Promise<void>): Promise<void>;
  batch(): TypedBatch;
  transaction<T>(callback: (tx: TypedTransaction) => T | Promise<T>): Promise<T>;
}
```

| Member | Type | Notes |
| --- | --- | --- |
| `adapter` | `FirestoreAdapter` | Shared adapter instance |
| `models` | `TModels` | Original model map passed to `createDatabase` |
| `collections` | `{ readonly [K in keyof TModels]: Collection<TModels[K]> }` | Pre-instantiated `Collection` for each model key |
| `groups` | `DatabaseGroups<TModels>` | `CollectionGroup` for each model key **and every nested subcollection key** (`CollectAllModels<TModels>`) |
| `archives` | `{ readonly [K in keyof TModels]: ArchiveCollection<TModels[K]> }` | Pre-instantiated top-level `ArchiveCollection` for each model key |
| `batch()` | `TypedBatch` | Shortcut for `createTypedBatch(adapter)`; you call `commit()` |
| `batch(callback)` | `Promise<void>` | Runs the (sync or async) callback, then commits. If the callback throws or rejects, nothing is committed |
| `transaction(callback)` | `Promise<T>` | Shortcut for `runTypedTransaction(adapter, callback)` |

Pure in-memory construction; **0 Firestore RPCs.**

`collections` and `archives` contain only the keys you pass. `groups` also collects nested `subcollections`:

- Construction rejects group keys or collection IDs shared by different model instances, and rejects colliding live and archive collection names under the same parent.
- `CollectAllModels` types at most 8 levels of subcollections; at runtime every level is registered.
- A model whose subcollections are typed only as `Record<string, AnyModel>` contributes no typed keys.

```ts
const Post = defineModel({ name: 'posts', schema: z.object({ title: z.string() }) });
const db = createDatabase(createMemoryAdapter(), { users: User, posts: Post });
await db.collections.users.create({ name: 'Ada', age: 36 }, 'ada');
const allPosts = await db.groups.posts.getAll();
await db.batch(batch => batch.delete(db.collections.posts.doc('old')));
await db.transaction(async tx => {
  const user = await tx.get(db.collections.users.doc('ada'));
  if (user) tx.update(db.collections.users.doc('ada'), { age: user.age + 1 });
});
```

### `Collection` {#collection}

Properties: `path` (normalized via `joinPath`), `parentId` (`string | undefined`), `model`, `adapter`.

| Method | Returns | I/O & Cost |
| --- | --- | --- |
| `doc(id?)` | `Document<M>` | **0 RPCs.** Generates a client-side ID when omitted |
| `create(data, id?)` | `Promise<Document<M>>` | Admin: 1 write · Web: 1 transaction (1 read + 1 write) |
| `getMany(ids, options?)` | `Promise<readonly (ModelGetData<M> \| undefined)[]>` | Admin uses `getAll` in chunks of 500. Web defaults to individual `getDoc` calls and offers an opt-in `inQuery` strategy. |
| `getAll(options?)` | `Promise<readonly ModelGetData<M>[]>` | 1 query RPC; bills 1 read per document (min 1 on empty collection in Firestore) |
| `query(spec?)` | `TypedQuery<M>` | **0 RPCs** until terminal method; `spec` is a [`QuerySpec`](#queryspec) |
| `includeDeleted()` / `onlyDeleted()` | `TypedQuery<M>` | Same soft-delete modes as on `TypedQuery`. |
| `find(spec?, options?)` | `Promise<readonly T[]>` | `query(spec).get(options)`; 1 query RPC |
| `findOne(spec?, options?)` | `Promise<T \| undefined>` | `query(spec).first(options)`; 1 query RPC |
| `scopes` | `BoundScopes<M['scopes']>` | **0 RPCs.** Each call starts from a fresh query on this collection. See [Scopes](#scopes) |
| `where<P, Op>(field, op, value)` | `TypedQuery<M>` | **0 RPCs** until terminal method; `field` typed as `QueryField<ModelGetData<M>>`, `value` as `WhereValue<..., Op>` |
| `orderBy(field, direction?)` | `TypedQuery<M>` | **0 RPCs** until terminal method; `field` typed as `QueryField<ModelGetData<M>>` |
| `select<const Fields>(...fields)` | `TypedQuery<M, SelectResult<ModelGetData<M>, Fields[number]>>` | **0 RPCs** until terminal method; narrows result type and defaults `validate` to `false` |
| `limit(count)` | `TypedQuery<M>` | **0 RPCs** until terminal method |
| `aggregate<TSpec>(spec)` / `count()` / `sum(field)` / `average(field)` | Server aggregation promise | 1 aggregation RPC (`spec`: `TypedAggregateSpec<ModelGetData<M>>`; `sum`/`average` `field`: `NumericFieldPath<ModelGetData<M>>`) |
| `paginate(options)` | `Promise<PageResult<ModelGetData<M>>>` | 1 query RPC with `limit(pageSize + 1)` |
| `stream(options?)` | `AsyncGenerator<ModelGetData<M>, void, void>` | 1 `paginate` RPC per yielded page (default `pageSize = 100`) |
| `onSnapshot(onNext, onError?, options?)` | `Unsubscribe` | Realtime listener over the active query; the initial result and each change are billed as reads on Firestore. See [Realtime subscriptions](#realtime) |
| `findNearest(field, queryVector, options)` | `Promise<readonly ModelGetData<M>[]>` | 1 vector query RPC. See [Vector search](#vector-search) |
| `bulkCreate(items, options?)` | `Promise<readonly Document<M>[]>` | `[]` → **0 RPCs**. `ceil(items.length / chunkSize)` batch commits (Web upgrades each chunk to a transaction) |
| `bulkUpdate(items, options?)` | `Promise<void>` | `[]` → **0 RPCs**. `ceil(items.length / chunkSize)` batch commits |
| `bulkDelete(ids, options?)` | `Promise<void>` | `[]` → **0 RPCs**. `ceil(ids.length / chunkSize)` batch commits |
| `archiveCollection()` | `ArchiveCollection<M>` | **0 RPCs.** Sibling collection under the same parent |

#### Parameter constraints & defaults {#parameter-constraints-defaults-1}

| Type / Option | Field | Type | Default | Constraint |
| --- | --- | --- | --- | --- |
| `ReadOptions` | `validate` | `boolean \| undefined` | `validateOnGet` (default `true`) | An explicit value overrides the model or projection default. |
| `ReadOptions` | `includeDeleted` | `boolean \| undefined` | `false` for active reads | Includes soft-deleted records. Archive document references default to including them. |
| `BulkWriteOptions` | `chunkSize` | `number \| undefined` | Adapter limit, capped at 500 | Positive integer up to the adapter limit. Web creates default to 20. |
| `BulkWriteOptions` | `concurrency` | `number \| undefined` | `1` | Integer `>= 1` |
| `BulkCreateItem<M>` | `id` | `string \| undefined` | generated | Must pass `assertPathSegment` when provided. |
| `BulkCreateItem<M>` | `data` | `ModelCreateInput<M>` | required | Validated with `create ?? set ?? base` if `validateOnWrite !== false` |
| `BulkUpdateItem<M>` | `id` | `string` | required | Must pass `assertPathSegment`. |
| `BulkUpdateItem<M>` | `data` | `ModelUpdateInput<M>` | required | Uses the same field protection and touched-path validation as `update()`. |

#### Throws / Error matrix {#throws-error-matrix-2}

| Error | Condition |
| --- | --- |
| `TypeError` | An ID fails `assertPathSegment` or a schema produces a non-plain object. |
| `RangeError` | Bulk options are outside the allowed range. Options are checked even for empty input. |
| `SchemaValidationError` | `create` or `bulkCreate` fails `create ?? set ?? base`, `bulkUpdate` fails configured touched-path validation, or a converted read fails `get ?? base`. |
| `DocumentAlreadyExistsError` | A direct `create` targets an existing document. |
| `PartialBulkWriteError` | One or more chunks failed. Inspect `failedChunks` for underlying validation or adapter errors. |

#### Edge cases {#edge-cases-2}

- **Empty input no-ops:** `getMany([])` returns `[]`; `bulkCreate([])` returns `[]`; `bulkUpdate([])` and `bulkDelete([])` resolve immediately with **0 RPCs**. However, `bulk*` still validates `chunkSize` and `concurrency` first.
- **`getMany` ordering & duplicates:** Preserves input order, repeats snapshots if an ID appears twice, and returns `undefined` at missing indices. Web deduplicates paths before reading.
- Input conversion runs before any chunk commits. Each chunk commits independently. After a failure, queued chunks are skipped while in-flight chunks can still commit.
- **`bulkCreate` return order:** Returns `Document<M>[]` matching input order even when IDs are auto-generated or `concurrency > 1`.
- **Web `bulkCreate` read cost:** Because the Web SDK has no native `create`, each chunk commits inside `runTransaction`, performing existence checks for every item before writing. See [Queries & Performance](./queries-and-performance.md).

### `TypedQuery` {#typedquery}

```ts
class TypedQuery<
  TModel extends AnyModel,
  TResult = ModelGetData<TModel>,
  TQuery = ModelGetData<TModel>,
  TRaw = Record<string, unknown>,
  TProjection = TQuery,
>
```

Immutable: every builder returns a new `TypedQuery` with the appended constraint. `TQuery` tracks the full model query schema (`ModelGetData<M>`), while `TResult` tracks the output shape (narrowed to `SelectResult<TQuery, Fields[number]>` after `select()`).

#### Builders {#builders}

| Builder | Signature / Values | Constraint / Notes |
| --- | --- | --- |
| `apply(spec)` | `spec: QuerySpec<TQuery, TSelect>` | Appends every clause of a [`QuerySpec`](#queryspec); narrows the result when `spec.select` is given |
| `includeDeleted()` / `onlyDeleted()` | `SoftDeleteMode` is `'active'`, `'include'`, or `'only'` | Active queries default to a marker filter of `== null`. Include skips that implicit filter. Only selects deleted records and rejects a conflicting null-only filter. |
| `where<P extends QueryField<TQuery>, Op extends WhereFilterOp>(field, op, value)` | `op`: `< <= == != >= > array-contains in array-contains-any not-in` | Strict field-path typing against `TQuery`; `value` is `WhereValue<P extends '__name__' ? string : PathValue<TQuery, P>, Op>` |
| `orderBy(field, direction?)` | `field: QueryField<TQuery>`, `direction?: 'asc' \| 'desc'` (SDK default `'asc'`) | Firestore requires an index for multi-field or filtered ordering |
| `select<const Fields extends readonly FieldPath<TQuery>[]>(...fields)` | Returns `TypedQuery<TModel, SelectResult<TQuery, Fields[number]>, TQuery>` | Auto-sets `validate` to `false` unless caller explicitly passes `{ validate }` |
| `limit(count)` | `count: number` | Non-negative integer (Memory throws `QueryConstraintError` otherwise) |
| `limitToLast(count)` | `count: number` | Requires at least one `orderBy` |
| `startAt(...values)` / `startAfter(...values)` | Cursor **values** (not snapshots) | Must match `orderBy` count/order; Memory throws `QueryConstraintError` if exceeded |
| `endAt(...values)` / `endBefore(...values)` | Cursor **values** (not snapshots) | Same rules as `startAt` / `startAfter` |

#### `QuerySpec`

The declarative form of the builders, accepted by `query(spec)`, `find`, `findOne`, and `apply`.

```ts
interface QuerySpec<T, TSelect extends readonly FieldPath<T>[] | undefined = undefined> {
  readonly where?: WhereSpec<T> | undefined;
  readonly orderBy?: OrderBySpec<T> | undefined;
  readonly select?: TSelect | undefined;
  readonly limit?: number | undefined;
  readonly limitToLast?: number | undefined;
  readonly startAt?: readonly unknown[] | undefined;
  readonly startAfter?: readonly unknown[] | undefined;
  readonly endAt?: readonly unknown[] | undefined;
  readonly endBefore?: readonly unknown[] | undefined;
}
```

```ts
await users.find({
  where: { name: { in: ['Ada', 'Grace'] }, age: { gte: 18, lt: 65 } },
  orderBy: { age: 'desc' },
  select: ['name', 'age'],
  limit: 10,
});
const match = await users.findOne({ where: { name: 'Ada' } });
```

- A plain `where` value means `==`. A plain object whose keys are **all** operators is an operator map: the Firestore operators (`'=='`, `'>='`, `'in'`, …) or the aliases `eq`, `ne`, `lt`, `lte`, `gt`, `gte`, `notIn`, `arrayContains`, `arrayContainsAny`. To compare a map field whose keys all look like operators, write `{ '==': value }`.
- A field or operator whose value is `undefined` is **skipped**, not compared. This is convenient for optional filters, but an `undefined` ID or tenant value widens the query.
- In the object form of `orderBy`, sort priority follows key order, and a key with `undefined` direction is skipped. The array form uses the SDK default when `direction` is omitted.
- Clauses are appended as the equivalent chained calls would be, so the same Firestore constraints and index requirements apply.

#### Terminals {#terminals}

| Terminal | Returns | Default / Behavior | I/O & Cost |
| --- | --- | --- | --- |
| `get(options?)` | `Promise<readonly TResult[]>` | Converts & validates (auto-disabled if `select()` was called and `options.validate` is `undefined`) | 1 query RPC |
| `getRaw()` | `Promise<readonly TRaw[]>` | Runs `pipeline.fromFirestoreRaw(data)`; no `id`, no `readFilters`, no validation | 1 query RPC |
| `first(options?)` | `Promise<TResult \| undefined>` | Applies `limit(1)` to forward queries | 1 query RPC |
| `aggregate<TSpec extends TypedAggregateSpec<TQuery>>(spec)` | `Promise<AggregateResult<TSpec>>` | Adapters skip `select` for aggregation; `sum`/`average` restricted to `NumericFieldPath<TQuery>` | 1 aggregation RPC |
| `count()` | `Promise<number>` | Returns `0` on empty result set | 1 aggregation RPC |
| `sum(field)` | `Promise<number>` | `field: NumericFieldPath<TQuery>`; returns `0` on empty result set or no numeric values | 1 aggregation RPC |
| `average(field)` | `Promise<number \| null>` | `field: NumericFieldPath<TQuery>`; returns `null` on empty result set or no numeric values | 1 aggregation RPC |
| `paginate(options)` | `Promise<PageResult<TResult>>` | Appends `__name__` ordering when needed | 1 query RPC with `limit(pageSize + 1)` |
| `stream(options?)` | `AsyncGenerator<TResult, void, void>` | Iterates `paginate` with default `pageSize = 100` | 1 RPC per page; stops on `break` |
| `onSnapshot(onNext, onError?, options?)` | `Unsubscribe` | `onNext(items, meta)` with converted `TResult` items. See [Realtime subscriptions](#realtime) | Realtime listener; reads are billed for the initial result and changes |
| `findNearest(field, queryVector, options)` | `Promise<readonly TResult[]>` | Applies the query's filters, then ranks by vector distance. See [Vector search](#vector-search) | 1 vector query RPC |

#### Parameter constraints & defaults {#parameter-constraints-defaults-2}

| Type / Option | Field | Type | Default | Constraint |
| --- | --- | --- | --- | --- |
| `PaginateOptions` | `pageSize` | `number` | required | Integer `>= 1` |
| `PaginateOptions` | `cursor` | `readonly unknown[] \| undefined` | `undefined` | Pass the previous `nextCursor` from the same query |
| `PaginateOptions` | `validate` | `boolean \| undefined` | `false` with `select()`, else `model.validateOnGet` | Explicit override wins |
| `StreamOptions` | `pageSize` | `number \| undefined` | `100` | Integer `>= 1` (validated lazily when first page is requested) |
| `StreamOptions` | `validate` | `boolean \| undefined` | Same as `paginate` | Explicit override wins |
| `StreamOptions` | `signal` | `AbortSignal` | — | Checks cancellation before and after page reads and before yields. |
| `StreamOptions` | `maxPages` / `maxItems` | `number` | Unbounded | Non-negative integers. Zero exits before fetching a page. |
| `TypedAggregateSpec<T>` | `[key]` | `{ type: 'count' } \| { type: 'sum'; field: NumericFieldPath<T> } \| { type: 'average'; field: NumericFieldPath<T> }` | required | Result keys match spec keys |

`PageResult<T>` contains `items: readonly T[]`, `nextCursor: readonly unknown[] | undefined`, and `hasMore: boolean`. For pagination and streaming with deleted records, choose `includeDeleted()` or `onlyDeleted()` on the query before calling the terminal.

#### Throws / Error matrix {#throws-error-matrix-3}

| Error | Condition |
| --- | --- |
| `RangeError` | `paginate` or `stream` receives `pageSize` that is not an integer `>= 1` (`pageSize must be an integer >= 1`) |
| `Error` | `paginate()` or `stream()` has a `limit()` or `limitToLast()` constraint, or the final `select()` omits an order field other than `__name__` |
| `SchemaValidationError` | Any matched document fails `get ?? base` validation on `get()`, `first()`, `paginate()`, or `stream()` |
| `TypeError` | Schema returns a non-plain object |
| `Error` | Asynchronous schema during read validation |
| `QueryConstraintError` | Invalid limits, missing order for `limitToLast`, excess cursor values, or conflicting soft-delete filters. |
| `OdmError` | SDK failures such as a missing Firestore index. Use the normalized `code` and underlying `cause`. |

#### Edge cases {#edge-cases-3}

- **`select()` auto-disable:** Passing `select('name')` without `{ validate }` sets `validate: false` automatically so partial projections do not trip required-field checks. Passing `select('name').get({ validate: true })` re-enables validation (and will fail unless omitted fields are optional in `get ?? base`).
- **Web `select()` cost:** The Web SDK has no server-side projection; `createWebAdapter` downloads full documents and projects fields client-side with `projectFields`. Billing is still 1 read per document on both Admin and Web.
- `.limit(5).first()` runs with `limit(1)`. `.limitToLast(3).first()` returns the first in sort order among the last three matching documents.
- **Whole-query failure on validation:** If 1 out of 50 documents fails validation, `get()` rejects the entire call with `SchemaValidationError`.
- **Empty aggregations:** `count()` returns `0`, `sum(field)` returns `0`, and `average(field)` returns `null`. On Memory, non-number values are ignored by `sum` and `average`, while non-finite numbers (`NaN` / `Infinity`) are still included in the sum and count.
- `paginate()` adds missing inequality fields in lexical order before the `__name__` tie-breaker. Automatically added fields use the final sort direction and must appear in `select()` when a projection is applied. The cursor includes their values.
- **`Collection` vs `CollectionGroup` cursor on `'__name__'`:** `Collection` emits `lastSnapshot.id`; `CollectionGroup` emits `lastSnapshot.path`.

### Realtime subscriptions (`onSnapshot`) {#realtime}

```ts
type Unsubscribe = () => void;
type SnapshotErrorHandler = (error: unknown) => void;

// Document
onSnapshot(
  onNext: (data: ModelGetData<M> | undefined) => void,
  onError?: SnapshotErrorHandler,
  options?: ReadOptions,
): Unsubscribe;

// Collection, CollectionGroup, TypedQuery (TResult is the query's result type)
onSnapshot(
  onNext: (items: readonly TResult[], meta: QuerySnapshotMeta<TResult>) => void,
  onError?: SnapshotErrorHandler,
  options?: ReadOptions,
): Unsubscribe;

type SnapshotChangeType = 'added' | 'modified' | 'removed';

interface SnapshotChange<T> {
  readonly type: SnapshotChangeType;
  readonly doc: T;
  readonly id: string;
  readonly oldIndex: number; // -1 for 'added'
  readonly newIndex: number; // -1 for 'removed'
}

interface QuerySnapshotMeta<T> {
  readonly size: number;
  readonly empty: boolean;
  readonly changes: readonly SnapshotChange<T>[];
}
```

`ArchiveCollection` has no `onSnapshot` method of its own. Subscribe through its query: `archive.query().onSnapshot(...)`.

- **Initial result:** A listener receives the current state first. In the first query result every item is `added`.
- **Changes:** The ODM compares successive results by document path. `removed` entries come first and carry the previous data. `modified` means the stored data changed; a position change alone is not reported.
- **Read behavior:** Results go through the same conversion, migrations, and soft-delete visibility as reads. A document listener receives `undefined` for a missing or soft-deleted document. A document that is soft-deleted leaves an active query as `removed`.
- **Errors:** Conversion or validation errors go to `onError`, and that emission is skipped. Always pass `onError`: without it the error is thrown inside the adapter callback, and the Memory adapter discards it.
- **`select()`:** Admin and Web listeners receive whole documents and project them locally, so a change outside the selected fields can call `onNext` with empty `changes`.
- **Support:** Calling `onSnapshot` on an adapter without the matching `subscribe*` method throws `UnsupportedOperationError`.

```ts
const stopList = users.where('age', '>=', 18).onSnapshot(
  (items, meta) => console.log(meta.size, meta.changes.map(change => change.type)),
  error => console.error(error),
);
const stopDoc = users.doc('ada').onSnapshot(user => console.log(user?.name), error => console.error(error));

stopList();
stopDoc();
```

### Vector search (`findNearest`) {#vector-search}

```ts
type VectorDistanceMeasure = 'EUCLIDEAN' | 'COSINE' | 'DOT_PRODUCT';

interface VectorValueLike {
  toArray(): number[];
  isEqual?(other: VectorValueLike): boolean;
}

interface FindNearestOptions extends ReadOptions {
  readonly limit: number;
  readonly distanceMeasure: VectorDistanceMeasure;
  readonly distanceResultField?: string | undefined;
  readonly distanceThreshold?: number | undefined;
}

// TypedQuery, Collection, CollectionGroup
findNearest(
  field: FieldPath<ModelGetData<M>> | string,
  queryVector: readonly number[] | VectorValueLike,
  options: FindNearestOptions,
): Promise<readonly TResult[]>;
```

Store embeddings with `vectorValue(numbers)`, then search them with `findNearest`. `field` is the stored vector field, and `queryVector` is a number array or a vector value. `isVectorValueLike(value)` recognizes stored vectors (`MemoryVectorValue` or an SDK vector value).

| Option | Constraint / Behavior |
| --- | --- |
| `limit` | Required integer from 1 to 1000 |
| `distanceMeasure` | `EUCLIDEAN` and `COSINE` return smaller distances first; `DOT_PRODUCT` returns larger values first |
| `distanceThreshold` | Finite number. An upper bound for `EUCLIDEAN` / `COSINE`, a lower bound for `DOT_PRODUCT` |
| `distanceResultField` | Adds the computed distance to each result under this name, even when the schema does not declare it (the static result type does not include it) |
| `validate`, `includeDeleted` | Same as other reads (`ReadOptions`) |

- **Schema:** A vector field reads back as a vector value, not as `number[]`. Declare it with a schema that accepts `VectorValueLike`, such as `z.custom<VectorValueLike>(isVectorValueLike)`.
- **Pre-filters:** Chain `where()` before `findNearest`: `posts.where('category', '==', 'news').findNearest(...)`. The soft-delete filter of an active query applies too.
- **Support:** Admin and Memory adapters (`capabilities.supportsVectorSearch`). The Web adapter can write vector values, but its `findNearest` rejects with `UnsupportedOperationError`.
- **Errors:** `vectorValue()` throws `RangeError` for an empty or non-finite array. `findNearest` rejects with `QueryConstraintError` for an invalid field, query vector, limit, measure, or threshold.
- **Firestore requirements:** Real Firestore needs a vector index, and a composite vector index when filters are combined. The Memory adapter needs none. It computes exact distances, skips documents whose field is not a vector of the same dimension, and breaks ties by document path. `COSINE` with a zero vector yields a distance of `1` in Memory.

### Reactive snapshot stores {#reactive-stores}

```ts
function createDocumentStore<M extends AnyModel>(
  doc: Document<M>,
  options?: ReadOptions,
): ReactiveStore<DocumentStoreState<ModelGetData<M>>>;

function createQueryStore(
  query: TypedQuery<M, TResult>,
  options?: ReadOptions,
): ReactiveStore<QueryStoreState<TResult>>;

interface ReactiveStore<TState> {
  subscribe(listener: () => void): Unsubscribe;
  getSnapshot(): TState;
  getServerSnapshot(): TState;
  dispose(): void;
}

interface DocumentStoreState<T> {
  readonly data: T | undefined;
  readonly loading: boolean;
  readonly error: unknown;
}

interface QueryStoreState<T> {
  readonly data: readonly T[];
  readonly meta: QuerySnapshotMeta<T>;
  readonly loading: boolean;
  readonly error: unknown;
}
```

Stores wrap `onSnapshot` in the shape expected by `useSyncExternalStore` and similar APIs, with no framework dependency. `createQueryStore` takes a `TypedQuery` (for a whole collection, `collection.query()`).

- **Initial state:** `loading: true`, with `data: undefined` (document) or `[]` (query). `getServerSnapshot()` always returns this state.
- **Ref-counting:** The first `subscribe` attaches one listener, shared by all subscribers. Removing the last one detaches it. A later `subscribe` attaches again and keeps the last state until new data arrives.
- **Stable snapshots:** `getSnapshot()` returns the same frozen object until the next emission.
- **Errors:** A listener error, including an adapter without realtime support, sets `error` and `loading: false` and keeps the previous data. The next successful emission clears `error`.
- **`dispose()`:** Detaches the listener and removes all subscribers permanently. Later `subscribe` calls do nothing.

See [Recipe 14](./recipes.md#reactive-stores) for React, Vue, and vanilla TypeScript usage.

### `CollectionGroup` {#collectiongroup}

Properties: `collectionId` (equals `model.name`), `model`, `adapter`.

Methods: `query(spec?)`, `find(spec?, options?)`, `findOne(spec?, options?)`, `includeDeleted()`, `onlyDeleted()`, `scopes`, `where<P, Op>(field, op, value)`, `orderBy(field, direction?)`, `select<const Fields>(...fields)`, `limit(count)`, `getAll(options?)`, `aggregate<TSpec>(spec)`, `count()`, `sum(field)`, `average(field)`, `paginate(options)`, `stream(options?)`, [`onSnapshot(onNext, onError?, options?)`](#realtime), [`findNearest(field, queryVector, options)`](#vector-search).

Uses the same strict field-path typing (`QueryField`, `WhereValue`, `SelectResult`, `TypedAggregateSpec`, `NumericFieldPath`) as `Collection` and `TypedQuery`.

- To reach `limitToLast`, `startAt`, `startAfter`, `endAt`, `endBefore`, `first`, or `getRaw`, call `.query()` first.
- Single-document and write methods (`doc`, `create`, `getMany`, `bulk*`, `archiveCollection`) are intentionally absent.

#### I/O & cost {#i-o-cost-2}

Same per-method RPC profile as `Collection` / `TypedQuery`, scanning all collections whose last segment matches `collectionId` across every parent path.

#### Edge cases {#edge-cases-4}

- **Default cursor format:** `CollectionGroup.query()` sets `isCollectionGroup = true`, so when no explicit `orderBy` is given, `paginate()` / `stream()` encode `nextCursor` using the **full document `path`** (e.g. `['authors/ada/posts/p1']`) rather than `id` (`['p1']`).
- **Firestore index scope:** Filtered or ordered `CollectionGroup` queries require a **collection-group-scope** index, separate from single-collection composite indexes.
- **Memory matching:** Matches any document whose penultimate path segment equals `collectionId` (`parts.at(-2) === scope`).

### `Document` {#document}

Properties include `id`, normalized `path`, `parentId`, `model`, `adapter`, and `defaultIncludeDeleted` (default `false`).

| Method | Behavior | I/O & Cost |
| --- | --- | --- |
| `get(options?)` | Converted data or `undefined` | 1 read RPC |
| `getRaw()` | Stored data via `fromFirestoreRaw` or `undefined` | 1 read RPC |
| `getOrThrow(options?)` | Converted data; throws `DocumentNotFoundError` if missing | 1 read RPC |
| `exists(options?)` | Checks existence with the same soft-delete visibility as `get()`. Accepts `Pick<ReadOptions, 'includeDeleted'>`. | 1 read RPC (full document read billed in Firestore) |
| `onSnapshot(onNext, onError?, options?)` | `onNext(data \| undefined)` on each change; returns `Unsubscribe`. See [Realtime subscriptions](#realtime) | Realtime listener |
| `create(data)` | Validates with `create ?? set ?? base`, adds timestamps & `parentalId`; fails if document exists | Admin: 1 write · Web: 1 transaction (1 read + 1 write) |
| `set(data)` | Overwrites entire document; validates with `set ?? base`; double-strips excluded fields; sets `updatedAt` | 1 write RPC |
| `set(data, { merge: true })` | Partial merge; validated when `fieldSchemas` is configured; strips excluded fields; sets `updatedAt` | 1 write RPC |
| `set(data, { mergeFields })` | Field-scoped merge; validated when `fieldSchemas` is configured; strips excluded fields; sets `updatedAt` | 1 write RPC |
| `merge(data)` | Shorthand for `set(data, { merge: true })` | 1 write RPC |
| `update(data)` | Partial update; validated when `fieldSchemas` is configured; strips excluded fields; sets `updatedAt`; fails if missing | 1 write RPC |
| `softDelete()` / `restore()` | Update the configured soft-delete field to a server timestamp or `null`, respectively. Rejects when soft deletion is disabled | 1 write RPC |
| `delete()` | Removes document (idempotent if missing) | 1 write RPC |
| `archive(archiveCollection?)` | Delegates to `archiveCollection.archiveDocument(this)` | 1 transaction (1 read + 1 create + 1 delete) |
| `subcollection(key)` | Child `Collection<ModelSubcollections<M>[K]>` | **0 RPCs** |
| `sub` | `DocumentSubcollections<M>`: property-style access, e.g. `doc.sub.tasks` is `doc.subcollection('tasks')` | **0 RPCs** |
| `archiveCollection()` | Sibling `ArchiveCollection<M>` under the same parent | **0 RPCs** |

#### Parameter constraints & defaults {#parameter-constraints-defaults-3}

- Constructor `path`: normalized with `joinPath(path)`; must have an even segment count (`>= 2`) so `getDocumentIdFromPath(path)` is non-empty.
- `set(data, options)`: passing either `merge: true` or a defined `mergeFields` array puts `ConverterPipeline.toFirestoreSet` into merge mode (validates touched paths when enabled). When both are passed, `mergeFields` takes precedence. The merge payload type is `ModelMergeSetInput<M>`, which has no dot-path keys: use nested objects in the payload and dotted paths only in the `mergeFields` mask. When automatic timestamps are enabled, the ODM adds the configured update timestamp field (`updatedAt` by default) to the mask, including on transaction and batch writes. With `injectId: false`, `id` is an ordinary field and is kept on writes.
- `archive(archiveCollection)`: defaults to `this.archiveCollection()`.

#### Throws / Error matrix {#throws-error-matrix-4}

| Method | Error | Condition |
| --- | --- | --- |
| Constructor | `TypeError` | `path` is empty or has an odd number of segments (`Invalid Firestore document path: ...`) |
| `getOrThrow` | `DocumentNotFoundError` | Document does not exist |
| `get`, `getOrThrow` | `SchemaValidationError` | Stored data fails `get ?? base` validation |
| `create`, non-merge `set` | `SchemaValidationError` | Create uses `create ?? set ?? base` and full set uses `set ?? base`. |
| `create`, non-merge `set`, `get`, `getOrThrow` | `TypeError` | Schema returns a non-plain object |
| `create`, non-merge `set`, `get`, `getOrThrow` | `Error` | Schema is asynchronous |
| `create` | `DocumentAlreadyExistsError` | Document already exists |
| `update` | `DocumentNotFoundError` | Document does not exist |
| `archive` | `DocumentNotFoundError` / `TypeError` | Source doc missing, adapter mismatch, or archive path equals doc path |
| `subcollection` | `TypeError` | `key` is not an own property of `model.subcollections` (`Unknown subcollection: ...`) |

#### Edge cases {#edge-cases-5}

- **Non-merge `set()` drops `createdAt`:** Because it replaces the whole document and only stamps `updatedAt`, use `update()` or `set(data, { merge: true })` to preserve `createdAt`.
- **`sub` with an unknown key:** `doc.sub.unknown` is `undefined` (and a type error), whereas `subcollection('unknown')` throws `TypeError`.
- **Memory `mergeFields` check:** If a field listed in `mergeFields` resolves to `undefined` in `data`, `MemoryAdapter` rejects the write.
- **`exists()` cost:** Firestore does not expose a free existence check in client/admin SDKs; `exists()` reads the whole document.

### Errors {#errors}

#### ODM error classes {#documentnotfounderror}

`OdmError(code: OdmErrorCode, message: string, options?: OdmErrorOptions)` extends `Error`. Its options carry `operation?: string`, `path?: string`, `model?: string`, `retryable?: boolean`, and `cause?: unknown`. The default `retryable` value is `false`. The following classes extend `OdmError`.

| Class | Code | Constructor parameters | Meaning |
| --- | --- | --- | --- |
| `DocumentNotFoundError` | `not-found` | `path: string, id?: string, options?: OdmErrorOptions` | Missing document or a soft-deleted document hidden by a converted read. |
| `DocumentAlreadyExistsError` | `already-exists` | `path: string, id?: string, options?: OdmErrorOptions` | A create precondition failed. |
| `TransactionConflictError` | `transaction-conflict` | `message?: string, options?: OdmErrorOptions` | Transaction conflict. Retryable by default. |
| `QueryConstraintError` | `query-constraint` | `message: string, options?: OdmErrorOptions` | Invalid query constraints or exceeded batch limits. |
| `InvalidPathError` | `invalid-path` | `message: string, options?: OdmErrorOptions` | An adapter reports an invalid path. |
| `PartialBulkWriteError` | `partial-bulk-write` | `message: string, succeededIds: readonly string[], failedChunks: readonly FailedBulkWriteChunk[], errors: readonly unknown[], options?: PartialBulkWriteErrorOptions` | A bulk operation failed in one or more chunks. |
| `PermissionDeniedError` | `permission-denied` | `message?: string, options?: OdmErrorOptions` | Permission or authentication failure. |
| `QuotaExceededError` | `quota-exceeded` | `message?: string, options?: OdmErrorOptions` | Resource exhaustion. Retryable by default. |
| `UnsupportedOperationError` | `unsupported-operation` | `message: string, options?: OdmErrorOptions` | Operation unavailable on the adapter. |
| `MigrationError` | `migration-error` | `message: string, options?: OdmErrorOptions` | Public error class for migration failures. The migration helper itself can throw `RangeError` or `Error`. |

The document error classes expose `path` and `id`. When `id` is omitted, it is derived from the resolved path. `OdmErrorCode` also permits `unavailable`, `deadline-exceeded`, `invalid-argument`, and `internal`.

`FailedBulkWriteChunk` and `FailedChunk` both contain `chunkIndex`, `ids`, and `error`. `PartialBulkWriteErrorOptions` extends `OdmErrorOptions` with `skippedIds?: readonly string[]`. The error exposes `succeededIds`, `failedChunks`, `skippedIds`, and `errors`; successful chunks remain committed.

`SchemaValidationError(issues, schemaName?)` separately extends `Error`. For validation and SDK normalization details, see [Transactions & Errors](./transactions-and-errors.md).

### `ArchiveCollection` {#archivecollection}

Properties: `path` (normalized via `joinPath`), `parentId` (`string | undefined`), `model`, `adapter`.

| Method | Behavior | I/O & Cost |
| --- | --- | --- |
| `doc(id)` | `Document<M>` inside the archive | **0 RPCs** |
| `get(id)` / `getRaw(id)` | **Raw** stored data or `undefined` | 1 read RPC |
| `getAll()` | All archived records, **raw** | 1 query RPC |
| `query(spec?)` | Queries archive fields such as `archivedAt`. `get()`, `first()` and `paginate()` apply model conversion. `getRaw()` returns typed stored fields and respects projections. | **0 RPCs** until terminal |
| `find(spec?, options?)` / `findOne(spec?, options?)` | `query(spec).get(options)` / `.first(options)`, with model conversion. `spec` is typed on `ModelArchivedData<M>` | 1 query RPC |
| `where`, `orderBy`, `select`, `limit` | Shortcuts for the same builder on `query()` | **0 RPCs** until terminal |
| `aggregate`, `count`, `sum`, `average`, `paginate`, `stream` | Same behavior as on `TypedQuery` | As `TypedQuery` |
| `archiveDocument(sourceDoc)` | Moves the stored document into the archive atomically. | 1 transaction with 1 read and 2 writes. |
| `restore(id, targetCollection, options?)` | Returns the restored `Document<M>`. Uses `ArchiveRestoreOptions`. | 1 transaction with 1 read and 2 writes. |
| `purge(id)` | Permanently deletes archived record (idempotent) | 1 write RPC |

#### Throws / Error matrix {#throws-error-matrix-5}

| Method | Error | Condition |
| --- | --- | --- |
| `doc`, `get`, `getRaw`, `restore`, `purge` | `TypeError` | `id` is empty or contains `/` |
| `archiveDocument` | `TypeError` | `sourceDoc.adapter !== this.adapter` or archive path equals `sourceDoc.path` |
| `archiveDocument` | `DocumentNotFoundError` | Source document does not exist |
| `restore` | `TypeError` | `targetCollection.adapter !== this.adapter` or `source.path === target.path` |
| `restore` | `DocumentNotFoundError` | Archived document does not exist |
| `restore` | `DocumentAlreadyExistsError` | The target exists and `conflict` is `'fail'`. |

#### Edge cases {#edge-cases-6}

- **`get()` / `getAll()` skip conversion:** Even though they are typed as `ModelArchivedData<M>`, they call `getRaw()` and do **not** validate, run `readFilters`, or inject `id`.
- **Converted archive queries:** `archive.query().get()` applies read conversion with validation disabled by default. Pass `{ validate: true }` to validate against `get ?? base`.
- **`select` in a spec:** `query(spec)`, `find`, and `findOne` narrow the result type to the selected fields (keeping `id` when present) and auto-disable validation, the same as `.select()`.
- **Restore defaults:** `ArchiveRestoreOptions` has optional `migrate` and `validate` booleans (both default to `true`) and `conflict: 'fail' | 'overwrite'` (default `'fail'`). Restore runs migrations and validates against `set ?? base`, clears the soft-delete marker, and updates timestamps when enabled. With `'overwrite'` the target is fully replaced.

### Transactions and batches {#transactions-and-batches}

```ts
function runTypedTransaction<T>(
  adapter: FirestoreAdapter,
  fn: (tx: TypedTransaction) => T | Promise<T>,
): Promise<T>;

function createTypedBatch(adapter: FirestoreAdapter): TypedBatch;

class TypedTransaction {
  constructor(adapter: FirestoreAdapter, tx: AdapterTransaction);
}

class TypedBatch {
  constructor(adapter: FirestoreAdapter, batch?: AdapterBatch);
}

const transaction: { readonly run: typeof runTypedTransaction; readonly batch: typeof createTypedBatch };
```

| Method | `TypedTransaction` | `TypedBatch` | Sync / Async |
| --- | :---: | :---: | --- |
| `create(doc, data)` | ✓ | ✓ | Sync (queued) |
| `set(doc, data, options?)` | ✓ | ✓ | Sync (queued) |
| `update(doc, data)` | ✓ | ✓ | Sync (queued) |
| `softDelete(doc)` / `restore(doc)` | ✓ | ✓ | Sync (queued) |
| `delete(doc)` | ✓ | ✓ | Sync (queued) |
| `get(doc, options?)` / `getRaw(doc)` | ✓ | | Async (Promise) |
| `getOrThrow(doc, options?)` | ✓ | | Async (Promise; rejects with `DocumentNotFoundError`) |
| `getMany(docs, options?)` | ✓ | | Async (Promise; one transaction read per document, input order, `undefined` when missing) |
| `archive(doc, archiveCollection?)` | ✓ | | Async (Promise: reads then queues writes) |
| `commit()` | | ✓ | Async (Promise) |

#### Parameter constraints & defaults {#parameter-constraints-defaults-4}

- Every document / archive collection passed to a transaction or batch must share the exact same `adapter` instance (`===`).
- Firestore enforces a maximum of **500 writes** per `TypedBatch` commit; `TypedBatch` does **not** auto-chunk (use `Collection.bulk*` for > 500 writes).
- `MemoryAdapter.runTransaction` attempts the transaction at most **5 times** on concurrent write conflicts.

#### Throws / Error matrix {#throws-error-matrix-6}

| Error | Condition |
| --- | --- |
| `TypeError` | `doc.adapter !== txAdapter` or `archiveCollection.adapter !== txAdapter` |
| `TypeError` | `tx.archive(doc, archive)` where `archive.doc(doc.id).path === doc.path` |
| `DocumentNotFoundError` | `tx.archive(doc)` or `tx.getOrThrow(doc)` when `doc` does not exist |
| `SchemaValidationError` | `create` / non-merge `set` fails its write schema, or `tx.get` fails `get ?? base` |
| `OdmError` (`invalid-argument`) | Calling `tx.get` / `tx.getOrThrow` / `tx.getMany` / `tx.getRaw` / `tx.archive` after any write was queued (`Transaction reads must precede writes`) |
| `OdmError` (`invalid-argument`) | Calling write methods or `commit()` on an already-committed `TypedBatch` (`Batch has already been committed`) |
| `TransactionConflictError` | Memory transaction still conflicts after five attempts. |

#### Edge cases {#edge-cases-7}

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

### Converter pipeline {#converter-pipeline}

```ts
class ConverterPipeline<TSchemas extends SchemaSet = SchemaSet> {
  constructor(options?: ConverterPipelineOptions<TSchemas>);
  readonly autoTimestamps: boolean;
  readonly createdAtField: string;
  readonly updatedAtField: string;
  readonly archivedAtField: string;
  readonly deletedAtField: string | undefined;
  fromFirestoreRaw(data: Data): Data;
  fromFirestoreGet(data: Data, context: ReadContext, options?: { readonly validate?: boolean | undefined }): Data;
  toFirestoreCreate(data: Data, context: WriteContext): Data;
  toFirestoreSet(data: Data, context: WriteContext, options?: SetOptions): Data;
  toFirestoreUpdate(data: Data, context: WriteContext): Data;
  toFirestoreArchive(data: Data, context: WriteContext): Data;
  toFirestoreRestore(data: Data, context: WriteContext, options?: RestoreOptions): Data;
  isExcludedPath(path: string): boolean;
  isExcludedAncestorPath(path: string): boolean;
  isImmutableAncestorPath(path: string): boolean;
}

function createConverterPipeline<TSchemas extends SchemaSet = SchemaSet>(
  options?: ConverterPipelineOptions<TSchemas>,
): ConverterPipeline<TSchemas>;
const pipeline: ConverterPipeline; // default options, no schemas
```

| Method | Strips excluded fields | Adds timestamps | Validates | Notes |
| --- | :---: | :---: | :---: | --- |
| `fromFirestoreRaw` | — | — | — | Returns `data` unchanged |
| `fromFirestoreGet` | — | — | `get ?? base` (if enabled) | Injects `id` (`injectId !== false`), runs `readFilters` |
| `toFirestoreCreate` | `id` only (`injectId !== false`) | `createdAt`, `updatedAt` | `create ?? set ?? base` (if enabled) | Runs `writeFilters` after `id` strip and before validation; adds `parentalId` if nested & absent |
| `toFirestoreSet` (`merge: false`) | Before & after validate | `updatedAt` | `set ?? base` (if enabled) | Runs `writeFilters` before `stripUpdateFields`; does **not** add `createdAt` |
| `toFirestoreSet` (merge) | Yes | `updatedAt` | `fieldSchemas` (if enabled) | `merge: true` or a defined `mergeFields` mask activates partial writes. |
| `toFirestoreUpdate` | Yes | `updatedAt` | `fieldSchemas` (if enabled) | Enforces `onImmutableUpdate` and checks for conflicting paths. |
| `toFirestoreArchive` | `id` only (`injectId !== false`) | `archivedAt`, `updatedAt` | — | Preserves remaining fields verbatim |
| `toFirestoreRestore` | Injected ID, managed archive and soft-delete markers | `updatedAt` | Optional `set ?? base` | Direct pipeline calls opt in with `RestoreOptions` (`migrate?: boolean`, `validate?: boolean`). |

#### Throws / Error matrix {#throws-error-matrix-7}

| Error | Condition |
| --- | --- |
| `SchemaValidationError` | Schema validation fails on write (including when no sentinel placeholder satisfies the schema) or on read |
| `TypeError` | Schema returns a non-plain object (`A Firestore document schema must return an object`) |
| `Error` | Asynchronous schema |

#### Edge cases {#edge-cases-8}

- **Sentinel placeholder retry on write:** When `data` contains `FieldValueSentinel` values and the schema rejects them, the pipeline retries with placeholders (`increment` → `[operand, 0]`, `arrayUnion`/`arrayRemove` → `[elements]`, `serverTimestamp` → `[TimestampLike, Date]`, and `deleteField` keys are left out of the validated copy). On success, sentinels are restored only at paths present in the schema output, so keys the schema stripped are never brought back. If no placeholder satisfies the schema, the pipeline throws `SchemaValidationError`; the unvalidated input is never written. Placeholders do not enforce constraints on the value Firestore will store. For strict constraints, use `timestampSchema()` for timestamp fields or `withFieldValueSchema()` to accept sentinels explicitly.
- **Nested exclusion cleanup:** When dot-path exclusions remove every key inside a nested map, the emptied parent map is dropped so an update does not overwrite the stored map with `{}`. Sentinels and `TimestampLike` objects are treated as atomic leaf values, never traversed as maps.
- **I/O & cost:** Pure CPU; **0 Firestore RPCs**.

`ConverterPipelineOptions` shares the conversion options listed under [`defineModel`](#definemodel). `ReadContext` provides the document `id`, `path`, and optional `parentId`. `WriteContext` has optional `id`, `path`, and `parentId`, and a required `mode` of `create`, `set`, `update`, or `archive`. `ReadFilter` and `WriteFilter` receive `(data, context)` and return `Data`. See [Transforms and hooks](#transforms-and-hooks).

Types: `ConverterMode`, `ReadContext`, `WriteContext`, `ReadFilter`, `WriteFilter`, `ConverterPipelineOptions`, `FieldTransform`, `LifecycleHooks`, `TimestampOptions`. See [Converters](./converters.md).

#### Partial update validation options {#partial-update-validation-options}

```ts
type UnknownUpdatePathMode = 'allow' | 'strip' | 'error';
type ImmutableUpdateMode = 'strip' | 'error';

interface ConverterPipelineOptions {
  readonly fieldSchemas?: Readonly<Record<string, AnyStandardSchema>> | undefined;
  readonly unknownUpdatePath?: UnknownUpdatePathMode | undefined;
  readonly onImmutableUpdate?: ImmutableUpdateMode | undefined;
}
```

- `fieldSchemas` validates only the touched paths on update and merge set. Paths accept dot notation and `*` for a single record key. Validation preserves compatible sentinels.
- `unknownUpdatePath` allows, strips, or rejects unmatched touched paths. `onImmutableUpdate: 'error'` rejects writes to immutable paths in `update()`; the default `'strip'` removes excluded fields.
- `validateOnWrite: false` disables it. See [Schemas & Migrations](./schemas-and-migrations.md).

### Standard Schema helpers {#standard-schema-helpers}

| Export | Behavior | Throws |
| --- | --- | --- |
| `validateSchema(schema, value, { schemaName? })` | Returns output | `SchemaValidationError` on issues; plain `Error` on async schema |
| `safeValidateSchema(schema, value)` | `{ success: true, value }` or `{ success: false, issues }` | Plain `Error` on async schema |
| `validateSchemaAsync(schema, value, { schemaName? })` | Promise version of `validateSchema` | `SchemaValidationError` on issues |
| `safeValidateSchemaAsync(schema, value)` | Promise version of `safeValidateSchema` | Never throws for validation issues |
| `createTypeGuard(schema)` | `(value: unknown) => value is InferSchemaInput<S>` | Plain `Error` on async schema |
| `isStandardSchema(value)` | Checks `~standard.version === 1` and a callable `~standard.validate` | — |
| `isBaseSchema` | Alias of `isStandardSchema` | Never |
| `SchemaValidationError` | `Error` with `readonly issues` and `readonly schemaName` | — |
| `ValidationResult<T>` | Discriminated union result type | — |

`SchemaValidationError.message` joins issue messages with `'; '` (falling back to `'Schema validation failed'` when empty). Models and `ConverterPipeline` use synchronous validation exclusively.

### FieldValue sentinels {#fieldvalue-sentinels}

| Function | Effect | Edge cases |
| --- | --- | --- |
| `serverTimestamp()` | Server write timestamp | Replaced with `MemoryTimestamp.now()` in Memory adapter |
| `increment(n)` | Atomic numeric addition | In Memory, missing / non-number previous value behaves as `0` (stores `n`) |
| `arrayUnion(...elements)` | Appends elements not already present | Structural deep comparison in Memory |
| `arrayRemove(...elements)` | Removes all matching elements | Structural deep comparison in Memory |
| `deleteField()` | Removes field | Valid only in `update()` or merge `set()` (Firestore rejects it in `create()` / non-merge `set()`) |
| `vectorValue(values)` | Stores an embedding vector for [vector search](#vector-search) | Throws `RangeError` for an empty or non-finite array. A schema expecting `number[]` rejects it |

Helpers: `fieldValues` (object containing all six), `isFieldValueSentinel(value)`, `isTimestampLike(value)` (checks numeric `seconds`/`nanoseconds`, functions `toDate`/`toMillis`, and optional function `isEqual`), `isVectorValueLike(value)`.

Types: `FieldValueSentinel`, `FieldValueKind`, `ServerTimestampSentinel`, `IncrementSentinel`, `ArrayUnionSentinel<T>`, `ArrayRemoveSentinel<T>`, `DeleteFieldSentinel`, `VectorValueSentinel`, `TimestampLike`, `DateLike`, `VectorValueLike`, `VectorDistanceMeasure`.

The factories return frozen objects branded with `Symbol.for('typed-firestore-odm.fieldValue')`, and `isFieldValueSentinel` requires that brand. A plain object or parsed JSON with a matching `__odmFieldValue` string is ordinary data.

Use these sentinels instead of SDK-specific `FieldValue` objects so model code runs identically on Admin, Web, and Memory adapters.

### Type utilities {#type-utilities}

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
| `DocumentSubcollections<M>` | Type of `document.sub` |
| `CollectAllModels<TModels>` | Given models plus nested subcollection models (up to 8 levels), keyed as declared |
| `SchemaModels<TTree>` / `SchemaNodeModel<TNode, TKey>` | Model types produced by `defineSchema` |
| `QuerySpec<T, TSelect>` / `WhereSpec<T>` / `OrderBySpec<T>` | Declarative query types |
| `BoundScopes<TScopes>` | Scope functions with the leading query argument applied |

Other exported types: `AnyModel`, `ModelOptions`, `ModelShorthandOptions`, `ModelExtendOptions`, `ModelFieldTransforms`, `ModelScope`, `ModelScopes`, `ScopeDefinitions`, `ScopeQuery`, `SchemaTree`, `SchemaNode`, `SchemaNodeConfig`, `WhereFieldValue`, `WhereOperatorMap`, `QuerySpecResult`, `QuerySpecRaw`, `BoundModel`, `Database`, `DatabaseCollections`, `DatabaseGroups`, `DatabaseArchives`, `AnyStandardSchema`, `BaseSchema`, `GetSchema`, `SetSchema`, `CreateSchema`, `StandardSchemaV1`, `WhereFilterOp`, `OrderByDirection`, `DocumentIdMeta`, `TimestampsMeta`, `ParentalMeta`, `ArchiveMeta`, `JoinPath<A, B>`, `IsLeafValue<T>`.

`GeoPointLike` and `DocumentReferenceLike` describe SDK-shaped values. `ArchiveQuery<M>` specializes `TypedQuery` for archive fields. `softDeleteField(config: SoftDeleteConfig | undefined)` resolves the marker name or returns `undefined` when disabled.

### Path utilities {#path-utilities}

| Function | Example → result | Edge case |
| --- | --- | --- |
| `splitPath(path)` | `'a//b/'` → `['a', 'b']` | Strips empty segments |
| `joinPath(...segments)` | `('users/', '/ada')` → `'users/ada'` | Normalizes slashes |
| `isValidPathSegment(segment)` | `'ada'` → `true` | Applies Firestore segment restrictions. |
| `assertPathSegment(value, label)` | `('..', 'Document ID')` → throws | Throws `TypeError` on an invalid segment. |
| `assertCollectionPath(path)` | `'/orgs/acme/tasks/'` → `'orgs/acme/tasks'` | Requires an odd number of valid segments. |
| `getDocumentParentId(documentPath)` | `'orgs/acme/tasks/t1'` → `'acme'` | Returns `undefined` for top-level documents. |
| `getDocumentIdFromPath(path)` | `'users/ada'` → `'ada'` | Returns `''` for odd segment counts (collection paths) |
| `getCollectionNameFromPath(path)` | `'users/ada/posts/p1'` → `'posts'` | Returns `''` for empty path |
| `getParentDocumentId(collectionPath)` | `'users/ada/posts'` → `'ada'` | Expects a **collection** path; returns `undefined` for top-level collections |
| `getParentCollectionPath(docPath)` | `'users/ada/posts/p1'` → `'users/ada/posts'` | Returns `''` if fewer than 2 segments |

### Adapter types {#adapter-types}

| Type | Contract |
| --- | --- |
| `FirestoreAdapter` / `Adapter` | Shared adapter interface and its alias. Includes document reads and writes, collection and group queries and aggregations, batches, transactions, value encoding, and timestamps. |
| `AdapterCapabilities` | `supportsBatchCreate`, `supportsServerProjection`, `supportsBatchGet`, `maxBatchWrites`, and optional `maxBatchCreateWrites`, `supportsRealtime` (`true` on Admin, Web, and Memory), and `supportsVectorSearch` (`true` on Admin and Memory, `false` on Web). |
| `DocumentSnapshotListener` / `QuerySnapshotListener` | `(snapshot: DocumentSnapshotLike) => void` / `(snapshots: readonly DocumentSnapshotLike[]) => void`. Used by the optional `FirestoreAdapter` methods `subscribeDocument`, `subscribeCollection`, and `subscribeCollectionGroup`. |
| `Unsubscribe` / `SnapshotErrorHandler` | `() => void` / `(error: unknown) => void`. See [Realtime subscriptions](#realtime). |
| `AdapterTransaction` / `AdapterBatch` | Transaction has `get` and queued writes. Batch exposes queued writes and `commit(): Promise<void>`. |
| `DocumentSnapshotLike<T>` | `id`, `path`, `exists`, and `data(): T \| undefined`. |
| `QueryConstraintSpec` | Discriminated union for `where`, `orderBy`, `limit`, `limitToLast`, four cursor constraints, and `select`. |
| `VectorQuerySpec` | `vectorField`, `queryVector`, `limit`, `distanceMeasure`, and optional `distanceResultField`, `distanceThreshold`. Used by the optional `FirestoreAdapter` methods `findNearestCollection` and `findNearestCollectionGroup`. |
| `AggregateFieldSpec` / `AggregateSpec` / `AggregateResult` | Count, sum, and average descriptors, keyed spec, and keyed results. Averages can be `null`. |
| `SetOptions` | Optional `merge: boolean` and `mergeFields: readonly string[]`. |
| `OdmObserver` | Optional `onOperation(event: OdmOperationEvent): void` and `onRetry(event: OdmRetryEvent): void` callbacks. Observer exceptions are ignored. |
| `OdmOperationEvent` | `adapter`, `operation`, `durationMs`, `ok`, and optional `path`, `model`, `docCount`, `error`. |
| `OdmRetryEvent` | `adapter`, `operation`, `attempt`, `maxAttempts`, `error`, and optional `path`, `model`. |

[Custom adapters](./adapters.md)

## `@blueheartsworkshop/typed-firestore-odm/admin` {#typed-firestore-odmadmin}

```ts
function createAdminAdapter(db: Firestore, options?: AdminAdapterOptions): FirestoreAdapter;

interface AdminAdapterOptions {
  readonly observer?: OdmObserver | undefined;
}
```

The `Firestore` argument comes from `firebase-admin/firestore`. Admin uses native creates, server-side projections, and `getAll` batches of up to 500 paths.

## `@blueheartsworkshop/typed-firestore-odm/web` {#typed-firestore-odmweb}

```ts
function createWebAdapter(db: Firestore, options?: WebAdapterOptions): FirestoreAdapter;

interface WebAdapterOptions {
  readonly batchGetStrategy?: 'getDoc' | 'inQuery' | undefined;
  readonly maxBatchCreateWrites?: number | undefined;
  readonly observer?: OdmObserver | undefined;
}
```

The `Firestore` argument comes from `firebase/firestore`.

| Option | Default | Behavior |
| --- | --- | --- |
| `batchGetStrategy` | `'getDoc'` | Reads unique paths individually. `'inQuery'` groups IDs by collection and uses up to 30 IDs per query. Both strategies run at most 20 requests concurrently and rebuild results in input order. |
| `maxBatchCreateWrites` | `20` | Positive integer. For batches containing creates, caps both create writes and distinct existence precondition reads. |
| `observer` | — | Receives adapter operation and retry events where emitted. |

A direct create uses a transaction. A batch containing creates also uses a transaction, while other batches use the SDK write batch. Web projections run locally after full documents are downloaded.

## `@blueheartsworkshop/typed-firestore-odm/memory` {#typed-firestore-odmmemory}

### Memory adapter {#memory-adapter}

The same six exports are available from the root entrypoint. `clear()` empties the store, and `dump()` returns a cloned snapshot keyed by document path.

```ts
function createMemoryAdapter(options?: MemoryAdapterOptions): MemoryAdapter;

interface MemoryAdapter extends FirestoreAdapter {
  readonly kind: 'memory';
  clear(): void;
  dump(): Map<string, Record<string, unknown>>;
}

class MemoryTimestamp implements TimestampLike {
  constructor(readonly seconds: number, readonly nanoseconds: number);
  static now(): MemoryTimestamp;
  toDate(): Date;
  toMillis(): number;
  isEqual(other: TimestampLike): boolean;
}

class MemoryVectorValue implements VectorValueLike {
  constructor(values: readonly number[]);
  toArray(): number[];
  isEqual(other: VectorValueLike): boolean;
}
```

#### `MemoryAdapterOptions` & `NonNumericIncrementInfo` {#memoryadapteroptions-nonnumericincrementinfo}

```ts
interface MemoryAdapterOptions {
  readonly onNonNumericIncrement?: ((info: NonNumericIncrementInfo) => void) | undefined;
  readonly observer?: OdmObserver | undefined;
  readonly ignoreUndefinedProperties?: boolean | undefined;
}

interface NonNumericIncrementInfo {
  readonly path: string;
  readonly field: string;
  readonly previous: unknown;
  readonly operand: number;
}
```

`onNonNumericIncrement` observes an existing non-numeric value that the operand replaces. Missing values do not trigger it. With `ignoreUndefinedProperties: true`, undefined object properties are omitted. The default rejects them, and undefined array elements are rejected in either mode.

#### Behavioral parity notes {#behavioral-parity-notes}

| Aspect | Memory adapter | Real Firestore (Admin / Web) |
| --- | --- | --- |
| Composite & collection-group indexes | **Not enforced** | Required (`FAILED_PRECONDITION`) |
| `getDocuments` / `getMany` | Instant Map lookup | Admin: `db.getAll` · Web: `getDoc` by default or opt-in `inQuery` |
| `select()` | Client-side `projectFields` | Admin: server-side · Web: client-side `projectFields` |
| `create` / `bulkCreate` | Atomic Map check | Admin: native `create` · Web: wrapped in `runTransaction` |
| Transaction retry limit | 5 attempts, then `TransactionConflictError` | SDK-managed backoff & retries |
| Null-sensitive query predicates | `!= null` matches present, non-null fields. A `not-in` operand containing `null` matches nothing | Evaluated by the Firestore backend |
| Missing `orderBy` field | Excludes document | Excludes document |
| Non-finite numbers in `sum` / `average` | Included (`typeof === 'number'`, non-numbers ignored) | Server aggregation rules |

## `@blueheartsworkshop/typed-firestore-odm/zod` {#typed-firestore-odmzod}

Requires peer dependency `zod >= 3.24.0`.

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

`ConverterPipeline` accepts ODM sentinels during write validation, including through a placeholder fallback. Use `withFieldValueSchema` when the schema itself needs to accept a sentinel directly.

## `@blueheartsworkshop/typed-firestore-odm/yaml` {#yaml-section}

Build live models from YAML using Standard Schema v1 validators. The published entrypoint bundles the YAML parser. Runtime model compilation needs neither Zod nor Valibot.

### Runtime model and database functions {#runtime-model-and-database-functions}

```ts
function buildModelsFromYaml<M extends Record<string, AnyModel> = RegisteredModels>(
  source: string | ModelsConfig,
  options?: RuntimeYamlOptions,
): M;

function defineDatabaseFromYaml<M extends Record<string, AnyModel> = RegisteredModels>(
  source: string | ModelsConfig,
  adapter: FirestoreAdapter,
  options?: RuntimeYamlOptions,
): Database<M>;

function loadDatabaseFromFile<M extends Record<string, AnyModel> = RegisteredModels>(
  pathOrDir: string,
  adapter: FirestoreAdapter,
  options?: RuntimeYamlOptions,
): Database<M>;

function seedDatabase(
  source: string | ModelsConfig,
  adapter: FirestoreAdapter,
  options?: SeedOptions,
): Promise<SeedResult>;

function compileFieldSchema(spec: FieldSpec): StandardSchemaV1<unknown, unknown>;
function compileModelSchemas(model: ModelSpec): CompiledModelSchemas;
```

| Export | Runtime behavior |
| --- | --- |
| `buildModelsFromYaml` | Returns models keyed by YAML model key. A string input is YAML text. |
| `defineDatabaseFromYaml` | Binds those models to a shared adapter. |
| `loadDatabaseFromFile` | Loads a file with includes or a directory before binding models. |
| `seedDatabase` | Writes root-level and model-level seed entries, recursing into nested seed subcollections. Writes are sequential. |
| `compileFieldSchema` / `compileModelSchemas` | Compile a single Standard Schema validator or the four model-stage validators plus `fieldSchemas` and `unknownUpdatePath`. |

### Options and shared types {#options-and-shared-types}

```ts
type HookRegistry = Readonly<Record<string, (...args: any[]) => any>>;
type TransformRegistry = Readonly<Record<string, (...args: any[]) => any>>;

interface RuntimeYamlOptions {
  readonly hooks?: HookRegistry;
  readonly transforms?: TransformRegistry;
}

interface SeedOptions extends RuntimeYamlOptions {
  readonly mode?: 'set' | 'create';
}

interface SeedResult {
  readonly seeded: number;
  readonly collections: Readonly<Record<string, number>>;
}
```

Registries resolve handler names declared in YAML. Seed mode defaults to `'set'` (full replacement). `'create'` requires each document to be absent. `SeedResult.collections` counts writes by model key or dotted subcollection key, such as `users.posts`.

Also exports `CompiledModelSchemas` and re-exports `loadModels`, `loadModelsFromFile`, `loadModelsFromDir`, `loadOdmConfig`, `parseModelsYaml`, `YamlModelError`, `LoadedModels`, `OdmConfig`, `FieldSpec`, `ModelSpec`, `ModelsConfig`, `SeedEntry`, `YamlScopeSpec`, and `SchemaLibrary`. See the [loader and parser signatures](#yaml-loaders).

## `@blueheartsworkshop/typed-firestore-odm/yaml/runtime` {#yaml-runtime}

Builds models and databases from a parsed `ModelsConfig` without a YAML parser or `node:fs`.

- `buildModelsFromConfig(config, options?)` returns the model map.
- `defineDatabaseFromConfig(config, adapter, options?)` binds the models to an adapter.
- `Register` is the interface that declarations augment to register a model map. `RegisteredModels` resolves to that map, or to `Record<string, AnyModel>` when no model map is registered.

## `@blueheartsworkshop/typed-firestore-odm/vite` {#vite-plugin}

`typedFirestoreYaml(options?)` is the Vite / Rollup plugin for typed YAML imports and virtual modules. It generates and updates declaration files. See the [YAML-First guide](./yaml-codegen.md#vite-rollup-yaml).

## `@blueheartsworkshop/typed-firestore-odm/codegen` {#typed-firestore-odmcodegen}

Generate TypeScript, Firestore indexes and rules, and TypeScript fixtures from YAML.

### Loaders and parsers {#yaml-loaders}

```ts
function loadModels(pathOrDir: string): LoadedModels;
function loadModelsFromFile(entryPath: string): LoadedModels;
function loadModelsFromDir(dirPath: string): LoadedModels;
function loadOdmConfig(configPathOrDir?: string): { config: OdmConfig; configPath: string } | undefined;
function parseModelsYaml(yamlText: string): ModelsConfig;
function parseModelsObject(document: unknown, forceWrapped?: boolean): ModelsConfig;

class YamlModelError extends Error {
  constructor(message: string, path?: string);
  readonly path?: string;
}

interface LoadedModels {
  readonly config: ModelsConfig;
  readonly files: readonly string[];
}

interface OdmConfig {
  readonly schema: string;
  readonly out?: string;
  readonly schemaLibrary?: SchemaLibrary;
  readonly indexes?: string;
  readonly rules?: string;
  readonly fixtures?: string;
  readonly importExtension?: '' | '.js' | '.ts';
}
```

`loadModels` detects files and directories. File loads follow includes. `loadOdmConfig()` searches the current working directory for `odm.config.yaml` or `odm.config.yml`; config paths resolve relative to the file. `parseModelsObject` accepts parsed data and defaults `forceWrapped` to `false`. An explicit path on `YamlModelError` prefixes the message.

### Generators and options {#generators-and-options}

```ts
function generateTypeScript(config: ModelsConfig, options?: GenerateOptions): string;
function generateFromYaml(yamlText: string, options?: GenerateOptions): string;
function generateTypeDeclarations(config: ModelsConfig, options?: GenerateTypesOptions): string;
function generateTypesFromYaml(yamlText: string, options?: GenerateTypesOptions): string;
function generateFirestoreIndexes(config: ModelsConfig): FirestoreIndexesConfig;
function generateIndexesFromYaml(yamlText: string): string;
function generateFirestoreRules(config: ModelsConfig, options?: GenerateRulesOptions): string;
function generateRulesFromYaml(yaml: string, options?: GenerateRulesOptions): string;
function validateRuleExpr(expr: string, path: string): void;
function generateFixtures(config: ModelsConfig, options?: GenerateFixturesOptions): string;
function generateFixturesFromYaml(yaml: string, options?: GenerateFixturesOptions): string;

interface GenerateOptions {
  readonly schema?: SchemaLibrary;
  readonly packageName?: string;
  readonly sourceFile?: string;
}

interface GenerateRulesOptions {
  readonly sourceFile?: string;
}

interface GenerateFixturesOptions {
  readonly sourceFile?: string;
  readonly modelsImportPath?: string;
}
```

The `FromYaml` functions parse text before generating their artifact. `generateIndexesFromYaml` returns formatted JSON text. `validateRuleExpr` throws `YamlModelError` for invalid rule expressions. `GenerateOptions` overrides the schema library or generated package imports, and `sourceFile` labels the input in generated output. Fixture imports default to `./models`.

| Type group | Exports |
| --- | --- |
| Schema and config | `SchemaLibrary`, `StringFormat`, `FieldSpec`, `TimestampsSpec`, `ModelSpec`, `ModelsConfig`, `SeedEntry` |
| Model behavior | `ModelRulesSpec`, `YamlScopeSpec`, `ModelHookName`, `ModelHooksSpec`, `ModelTransformStage`, `ModelTransformsSpec` |
| Index declarations | `IndexQueryScope`, `IndexFieldSpec`, `IndexSpec` |
| Generated index JSON | `FirestoreIndexField`, `FirestoreIndex`, `FirestoreFieldOverride`, `FirestoreFieldOverrideIndex`, `FirestoreIndexesConfig` |

`SchemaLibrary` is `'zod' | 'valibot'`. In `ModelSpec`, `validateOnUpdate: true` emits validators for eligible paths and `'strict'` also emits `unknownUpdatePath: 'error'`. A field-level `false` opts that field out. See [YAML Codegen](./yaml-codegen.md).

### Schema diff {#schema-diff}

```ts
function diffModelsConfig(before: ModelsConfig, after: ModelsConfig): SchemaDiffReport;
function diffModelsYaml(beforeYaml: string, afterYaml: string): SchemaDiffReport;
function formatSchemaDiff(report: SchemaDiffReport, options?: { readonly format?: 'text' | 'markdown' }): string;

type SchemaChangeSeverity = 'breaking' | 'non-breaking';

type SchemaChangeKind =
  | 'model_added' | 'model_removed' | 'subcollection_added' | 'subcollection_removed'
  | 'field_added' | 'field_removed' | 'field_type_changed'
  | 'field_nullability_changed' | 'field_optionality_changed'
  | 'enum_values_added' | 'enum_values_removed' | 'ref_target_changed'
  | 'immutable_changed' | 'index_added' | 'index_removed'
  | 'rules_changed' | 'soft_delete_changed' | 'schema_version_changed';

interface SchemaChange {
  readonly kind: SchemaChangeKind;
  readonly severity: SchemaChangeSeverity;
  readonly path: string;
  readonly message: string;
  readonly before?: unknown;
  readonly after?: unknown;
}

interface SchemaDiffReport {
  readonly changes: readonly SchemaChange[];
  readonly breakingCount: number;
  readonly nonBreakingCount: number;
  readonly hasBreaking: boolean;
  readonly suggestedMigrations: Readonly<Record<string, readonly MigrationStep[]>>;
  readonly suggestedMigrationsYaml: string;
}
```

`diffModelsYaml` takes YAML text and throws `YamlModelError` for invalid input. `formatSchemaDiff` defaults to `'text'`. See [Schema Diff & Migration Planner](./yaml-codegen.md#schema-diff) for classification rules and limits.

## Declarative suite (v0.9.0) {#declarative-suite-v090}

| API | Description |
| --- | --- |
| `ModelOptions.relations` | Map of relation definitions (`{ field, target: () => Model, multiple? }`). Auto-wired for YAML `ref(target)` and `ref(target)[]`. |
| `Document.get({ include })` / `Collection.find({ ...spec, include })` | Batched `getMany`-based relation resolution (with optional `select` projection) and subcollection query loading. |
| `ModelOptions.optimisticLock` | `boolean \| { enabled?: boolean; field?: string }` (default field `_rev`). Automatically stamped to `1` on `create` and incremented on writes. |
| `Document.update/set/merge(data, { expectedVersion })` | Transaction-backed version check; throws `VersionConflictError` on mismatch or `DocumentNotFoundError` if missing. |
| `ModelOptions.transitions` / `Document.transition(field, nextValue, extraPatch?)` | Enforces allowed enum state transitions atomically inside a transaction; throws `InvalidTransitionError` on disallowed transitions. |
| `ModelOptions.derive` / `applyDerive(data, derive, partial)` | Write-time derived fields (`lowercase`, `uppercase`, `trim`, `slug`, `tokens`, `prefixes`, `concat`). Supports dot-notation sources and chaining. |
| `ModelOptions.computed` / `applyComputed` / `compileTemplate` | Read-only virtual fields evaluated after validation and ID injection. |
| `ModelOptions.key` / `Collection.docByKey(parts)` | Deterministic composite document IDs on `create()` and direct lookup via `docByKey()`. |
| `QuerySpec.nearest` | Vector similarity search specification inside `Collection.find()` and parameterized YAML `scopes`. |
| `.store(options?)` | Shorthand on `Document`, `Collection`, `TypedQuery`, and `CollectionGroup` returning a `ReactiveStore`. |
| `defineSchema(definitions)` | Defines a typed model map with contextual inference for `transforms` and `scopes`. |
| `generateRulesTests` / `generateRulesTestsFromYaml` | Generates `@firebase/rules-unit-testing` Vitest scaffolds (`--rules-test`). |
| `generateJsonSchema` / `generateJsonSchemaFromYaml` | Generates JSON Schema Draft 2020-12 documents (`--json-schema`). |
| `generateOpenApi` / `generateOpenApiFromYaml` | Generates OpenAPI 3.1.0 documents (`--openapi`). |
| `introspectDocuments(samples)` | Infers a starter `models.yaml` from sample JSON documents (`typed-firestore-odm introspect <file>`). |

## Framework bindings & CLI doctor (v1.1.0) {#framework-bindings-v110}

| Entrypoint / API | Description |
| --- | --- |
| `@blueheartsworkshop/typed-firestore-odm/react` | `useReactiveStore(store)`, `useDocument(doc, options?)`, `useQuery(query, options?)`, `documentKey(doc)`, `queryKey(query)`, `optionsKey(options?)`. Built on `useSyncExternalStore` with stable-key memoization; StrictMode safe. |
| `@blueheartsworkshop/typed-firestore-odm/vue` | `useReactiveStore(storeSource, options?)` returns `ReactiveStoreRef<T>` (`ShallowRef<T \| undefined>` + `stop()`); `useDocument(docSource, options?)` and `useQuery(querySource, options?)` return `shallowRef` state + `stop()`. Supports `{ ssr?: boolean }` (auto-detects Vue `isInSSRComponentSetup`) to use `getServerSnapshot()` without subscribing. |
| `@blueheartsworkshop/typed-firestore-odm/svelte` | `toSvelteStore(store, options?)`, `documentStore(doc, options?)`, `queryStore(query, options?)`. Zero runtime framework imports; synchronous initial emit and `{ ssr?: boolean }` guard using `getServerSnapshot()`. |
| `diagnoseModelsConfig(config, options?)` (`./codegen`) | Runs 8 recursive model/subcollection diagnostic rules (`missing-security-rules`, strict `missing-composite-index`, `missing-vector-index`, `invalid-vector-config`, `unknown-ref-target`, `transitions-without-optimistic-lock`, `invalid-transition-field`, `derive-unknown-source`) and returns `DoctorReport` (preserving `options.sourceFile`). |
| `diagnoseModelsYaml(yamlText, options?)` (`./codegen`) | Parses YAML and returns `DoctorReport` (preserving `options.sourceFile`). |
| `formatDoctorReport(report, { format?: 'text' \| 'json' })` (`./codegen`) | Formats a `DoctorReport` (including `sourceFile` when present) for terminal or JSON output (`typed-firestore-odm doctor`). |

## Related manuals {#related-manuals}

- [Architecture](./architecture.md)
- [Converters](./converters.md)
- [Adapters](./adapters.md)
- [Schemas & Migrations](./schemas-and-migrations.md)
- [Queries & Performance](./queries-and-performance.md)
- [Transactions & Errors](./transactions-and-errors.md)
- [Testing & Benchmarks](./testing.md)
- [Releasing](./releasing.md)
