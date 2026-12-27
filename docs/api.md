[한국어](./api.ko.md)

# API reference

Organized by entrypoint. Related: [Architecture](./architecture.md) · [Converters](./converters.md) · [Adapters](./adapters.md)

- [`typed-firestore-odm`](#typed-firestore-odm)
- [`typed-firestore-odm/admin`](#typed-firestore-odmadmin)
- [`typed-firestore-odm/web`](#typed-firestore-odmweb)
- [`typed-firestore-odm/zod`](#typed-firestore-odmzod)

Signatures are abbreviated for readability. In them, `M` is a model type and `Data` is `Record<string, unknown>`.

## `typed-firestore-odm`

### `defineModel`

```ts
function defineModel(options: ModelOptions): Model<TName, TSchemas, TSubcollections>;
```

| Option | Type | Default | Description |
| --- | --- | --- | --- |
| `name` | `string` | required | Collection ID; a single path segment |
| `schemas` | `SchemaSet` | required | `{ base, get?, set? }` Standard Schema v1 schemas |
| `archiveCollectionName` | `string` | `` `archived_${name}` `` | Archive collection ID; a single path segment |
| `subcollections` | `Record<string, AnyModel>` | `{}` | Child models, addressed by key |
| `readFilters` | `readonly ReadFilter[]` | none | Transforms applied on read |
| `immutableFields` | `readonly string[]` | `['id', 'createdAt']` | Removed from `set` / `update` |
| `ignoreAttributesAtUpdate` | `readonly string[]` | `[]` | Also removed from `set` / `update` |
| `injectId` | `boolean` | `true` | Add the document ID as `id` on read |
| `timestamps` | `{ enabled?, createdAtField?, updatedAtField?, archivedAtField? }` | enabled | See [Converters](./converters.md#timestamps) |
| `parentalIdField` | `string \| false` | `'parentalId'` | Parent ID field written on `create` |
| `validateOnGet` | `boolean` | `true` | Validate reads |
| `validateOnWrite` | `boolean` | `true` | Validate `create` and non-merge `set` |

Throws `TypeError` if `name` or `archiveCollectionName` is empty or contains `/`.

```ts
import { z } from 'zod';
import { createMemoryAdapter, defineModel } from 'typed-firestore-odm';
import { timestampSchema } from 'typed-firestore-odm/zod';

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

### `Model`

| Member | Description |
| --- | --- |
| `name`, `schemas`, `pipeline`, `archiveCollectionName`, `subcollections` | Read-only configuration |
| `isBase(value)` | Type guard for the `base` schema input |
| `isGet(value)` | Type guard for the `get ?? base` schema input |
| `isSet(value)` | Type guard for the `set ?? base` schema input |
| `collection(adapter, path = name)` | `Collection` |
| `collectionGroup(adapter)` | `CollectionGroup` |
| `archiveCollection(adapter, path = archiveCollectionName)` | `ArchiveCollection` |

The type guards run synchronous validation and throw an `Error` if the schema is asynchronous.

`model.archiveCollection(adapter)` points at the **top-level** archive collection. For nested data use `collection.archiveCollection()` or `document.archiveCollection()`.

### `Collection`

`path`, `parentId`, `model`, `adapter`.

| Method | Returns |
| --- | --- |
| `doc(id?)` | `Document`; generates an ID when omitted |
| `create(data, id?)` | `Promise<Document>`; fails if the document exists |
| `getMany(ids, options?)` | `Promise<readonly (ModelGetData \| undefined)[]>`; preserves input order |
| `getAll(options?)` | `Promise<readonly ModelGetData[]>` |
| `query()` | `TypedQuery` |
| `where(field, op, value)` | `TypedQuery` |
| `orderBy(field, direction?)` | `TypedQuery` |
| `select(...fields)` | `TypedQuery` with field projection |
| `limit(count)` | `TypedQuery` |
| `aggregate(spec)` / `count()` / `sum(field)` / `average(field)` | Server-side aggregation results |
| `paginate(options)` | `Promise<PageResult<ModelGetData>>` |
| `stream(options?)` | `AsyncGenerator<ModelGetData>` |
| `bulkCreate(items, options?)` | `Promise<readonly Document[]>`; auto-chunked batches |
| `bulkUpdate(items, options?)` | `Promise<void>`; auto-chunked batches |
| `bulkDelete(ids, options?)` | `Promise<void>`; auto-chunked batches |
| `archiveCollection()` | Sibling `ArchiveCollection` |

`ReadOptions`: `{ validate?: boolean }`.
`BulkWriteOptions`: `{ chunkSize?: number; concurrency?: number }` (`chunkSize` defaults to `500`, max `500`; `concurrency` defaults to `1`).
`BulkCreateItem`: `{ id?: string; data: ModelCreateInput }`. `BulkUpdateItem`: `{ id: string; data: ModelUpdateInput }`.

### `TypedQuery`

Immutable: each builder returns a new query.

| Builder | Notes |
| --- | --- |
| `where(field, op, value)` | `op`: `< <= == != >= > array-contains in array-contains-any not-in` |
| `orderBy(field, direction?)` | `'asc'` or `'desc'` |
| `select(...fields)` | Field projection; defaults `validate` to `false` unless explicitly passed |
| `limit(count)` / `limitToLast(count)` | `limitToLast` requires `orderBy` |
| `startAt(...values)` / `startAfter(...values)` | Cursor values, not snapshots |
| `endAt(...values)` / `endBefore(...values)` | Cursor values, not snapshots |

| Terminal | Returns |
| --- | --- |
| `get(options?)` | Converted and validated results |
| `getRaw()` | Stored data; no `id` |
| `first(options?)` | First converted result or `undefined`; adds `limit(1)` if no limit is set |
| `aggregate(spec)` | `Promise<AggregateResult<TSpec>>` |
| `count()` | `Promise<number>` |
| `sum(field)` | `Promise<number>` |
| `average(field)` | `Promise<number \| null>` |
| `paginate(options)` | `{ items, nextCursor, hasMore }` |
| `stream(options?)` | `AsyncGenerator<ModelGetData>` iterating pages of `pageSize` (default `100`) |

`PaginateOptions`: `{ pageSize: number; cursor?: readonly unknown[]; validate?: boolean }`.
`StreamOptions`: `{ pageSize?: number; validate?: boolean }`.
`AggregateSpec`: record mapping result keys to `{ type: 'count' } | { type: 'sum'; field: string } | { type: 'average'; field: string }`.

`field` is a plain string and is not type-checked. `'__name__'` means the document ID. If any document fails validation, `get()` throws for the whole query.

### `CollectionGroup`

`collectionId` (equals `model.name`), `model`, `adapter`; methods `query()`, `where()`, `orderBy()`, `select()`, `limit()`, `getAll(options?)`, `aggregate(spec)`, `count()`, `sum(field)`, `average(field)`, `paginate(options)`, `stream(options?)`. Use `query()` to reach `limitToLast` and cursors.

### `Document`

`id`, `path`, `parentId`, `model`, `adapter`.

| Method | Behavior |
| --- | --- |
| `get(options?)` | Converted data or `undefined` |
| `getRaw()` | Stored data or `undefined` |
| `getOrThrow(options?)` | Converted data; throws `DocumentNotFoundError` |
| `exists()` | `boolean` |
| `create(data)` | Create; fails if the document exists |
| `set(data)` | Overwrite |
| `set(data, { merge: true })` | Partial merge; `mergeFields` is also accepted |
| `update(data)` | Partial update; fails if the document is missing |
| `delete()` | Delete |
| `archive(archiveCollection?)` | Move to the archive in a transaction |
| `subcollection(key)` | Child `Collection`; `TypeError` for an unknown key |
| `archiveCollection()` | Sibling `ArchiveCollection` |

The constructor throws `TypeError` for a path that is not a document path.

### `DocumentNotFoundError`

```ts
class DocumentNotFoundError extends Error {
  constructor(path: string, id?: string);
  readonly path: string;
  readonly id: string;
}
```

### `ArchiveCollection`

`path`, `model`, `adapter`.

| Method | Behavior |
| --- | --- |
| `doc(id)` | `Document` inside the archive |
| `get(id)` / `getRaw(id)` | **Raw** stored data or `undefined` |
| `getAll()` | All records, raw |
| `query()` | `TypedQuery`; its `get()` *does* apply filters and validation |
| `archiveDocument(document)` | Move a document into this archive |
| `restore(id, targetCollection)` | Move it back; returns the restored `Document` |
| `purge(id)` | Permanently delete the archived record |

`get()` and `getAll()` are typed as `ModelArchivedData` but do not validate, filter or inject `id`.

`restore` throws `TypeError` if the adapters differ or the paths are equal, and `DocumentNotFoundError` if the record is missing.

### Transactions and batches

```ts
function runTypedTransaction<T>(
  adapter: FirestoreAdapter,
  fn: (tx: TypedTransaction) => T | Promise<T>,
): Promise<T>;

function createTypedBatch(adapter: FirestoreAdapter): TypedBatch;

const transaction: { run: typeof runTypedTransaction; batch: typeof createTypedBatch };
```

| Method | `TypedTransaction` | `TypedBatch` |
| --- | :---: | :---: |
| `create(doc, data)` | ✓ | ✓ |
| `set(doc, data, options?)` | ✓ | ✓ |
| `update(doc, data)` | ✓ | ✓ |
| `delete(doc)` | ✓ | ✓ |
| `get(doc, options?)` / `getRaw(doc)` | ✓ | |
| `archive(doc, archiveCollection?)` | ✓ | |
| `commit()` | | ✓ |

Write methods are synchronous and only queue the write. `get`, `getRaw` and `archive` return promises.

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

### Converter pipeline

```ts
class ConverterPipeline<TSchemas> {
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

Types: `ConverterMode`, `ReadContext`, `WriteContext`, `ReadFilter`, `ConverterPipelineOptions`. See [Converters](./converters.md).

### Standard Schema helpers

| Export | Behavior |
| --- | --- |
| `validateSchema(schema, value, { schemaName? })` | Returns the output or throws `SchemaValidationError` |
| `safeValidateSchema(schema, value)` | `{ success: true, value }` or `{ success: false, issues }` |
| `validateSchemaAsync(...)` | Promise version of `validateSchema` |
| `safeValidateSchemaAsync(...)` | Promise version of `safeValidateSchema` |
| `createTypeGuard(schema)` | `(value: unknown) => value is Input` |
| `isStandardSchema(value)` | Whether it has `~standard.validate` |
| `isBaseSchema` | Alias of `isStandardSchema` |
| `SchemaValidationError` | `Error` with `issues` and optional `schemaName` |
| `ValidationResult<T>` | Result type |

The synchronous helpers throw a plain `Error` for asynchronous schemas. Models and the pipeline use synchronous validation only.

### FieldValue sentinels

| Function | Effect |
| --- | --- |
| `serverTimestamp()` | Server write time |
| `increment(n)` | Atomic add |
| `arrayUnion(...elements)` | Add missing elements |
| `arrayRemove(...elements)` | Remove elements |
| `deleteField()` | Remove a field (with `update` or a merge `set`) |

Also: `fieldValues` (all five as one object), `isFieldValueSentinel(value)`, and `isTimestampLike(value)`, which checks for numeric `seconds` / `nanoseconds` plus `toDate()` / `toMillis()`.

Types: `FieldValueSentinel`, `FieldValueKind`, `ServerTimestampSentinel`, `IncrementSentinel`, `ArrayUnionSentinel<T>`, `ArrayRemoveSentinel<T>`, `DeleteFieldSentinel`, `TimestampLike`, `DateLike`.

Use these helpers instead of the SDK's `FieldValue` objects, so that the same model code runs on every adapter.

### Type utilities

| Type | Meaning |
| --- | --- |
| `WithFieldValue<T>` | `T` with sentinels allowed on matching field types |
| `PartialWithFieldValue<T>` | Deep partial; also allows `deleteField()` |
| `UpdateData<T>` | `PartialWithFieldValue<T> & Record<string, unknown>`, so dot-path keys are allowed (untyped) |
| `SchemaSet<TBase, TGet, TSet>` | `{ base, get?, set? }` |
| `InferSchemaInput<S>` / `InferSchemaOutput<S>` | Schema input / output |
| `InferBaseData<TSchemas>` | `base` output |
| `InferGetInput<TSchemas>` / `InferGetData<TSchemas>` | `get ?? base` input / output |
| `InferSetInput<TSchemas>` / `InferSetOutput<TSchemas>` | `set ?? base` input / output |
| `ModelGetData<M>` | Result of `get()` |
| `ModelSetInput<M>` / `ModelCreateInput<M>` | Input of `set` / `create` |
| `ModelUpdateInput<M>` | Input of `update` and merge `set` |
| `ModelArchivedData<M>` | `base` output without `id`, plus `archivedAt?` |
| `ModelSubcollections<M>` | Declared child models |

Other exported types: `AnyModel`, `ModelOptions`, `AnyStandardSchema`, `BaseSchema`, `GetSchema`, `SetSchema`, `StandardSchemaV1`, `WhereFilterOp`, `OrderByDirection`, `DocumentIdMeta`, `TimestampsMeta`, `ParentalMeta`, `ArchiveMeta`, `JoinPath<A, B>`.

### Path utilities

| Function | Example → result |
| --- | --- |
| `splitPath(path)` | `'a//b/'` → `['a', 'b']` |
| `joinPath(...segments)` | `('users/', '/ada')` → `'users/ada'` |
| `getDocumentIdFromPath(path)` | `'users/ada'` → `'ada'`; `'users'` → `''` |
| `getCollectionNameFromPath(path)` | `'users/ada/posts/p1'` → `'posts'` |
| `getParentDocumentId(collectionPath)` | `'users/ada/posts'` → `'ada'`; `'users'` → `undefined` |
| `getParentCollectionPath(docPath)` | `'users/ada/posts/p1'` → `'users/ada/posts'` |

`getParentDocumentId` expects a collection path, not a document path.

### Memory adapter

```ts
function createMemoryAdapter(): MemoryAdapter;

interface MemoryAdapter extends FirestoreAdapter {
  readonly kind: 'memory';
  clear(): void;
  dump(): Map<string, Record<string, unknown>>; // copy, keyed by document path
}

class MemoryTimestamp implements TimestampLike {
  constructor(seconds: number, nanoseconds: number);
  static now(): MemoryTimestamp;
  toDate(): Date;
  toMillis(): number;
  isEqual(other: TimestampLike): boolean;
}
```

### Adapter types

Type-only exports: `FirestoreAdapter` (alias `Adapter`), `AdapterTransaction`, `AdapterBatch`, `DocumentSnapshotLike`, `QueryConstraintSpec`, `SetOptions`. See [Adapters](./adapters.md#custom-adapters).

## `typed-firestore-odm/admin`

```ts
import { getFirestore } from 'firebase-admin/firestore';
import { createAdminAdapter } from 'typed-firestore-odm/admin';

const adapter = createAdminAdapter(getFirestore());
```

`createAdminAdapter(db: Firestore): FirestoreAdapter`. Requires `firebase-admin`.

## `typed-firestore-odm/web`

```ts
import { getFirestore } from 'firebase/firestore';
import { createWebAdapter } from 'typed-firestore-odm/web';

const adapter = createWebAdapter(getFirestore(app));
```

`createWebAdapter(db: Firestore): FirestoreAdapter`. Requires `firebase`.

## `typed-firestore-odm/zod`

Requires `zod`.

| Export | Accepts |
| --- | --- |
| `timestampSchema()` | Any `TimestampLike` (Admin, Web or `MemoryTimestamp`) |
| `dateOrTimestampSchema()` | `Date` or `TimestampLike` |
| `fieldValueSchema()` | Any ODM sentinel |
| `withFieldValueSchema(schema)` | `schema` or any ODM sentinel |
| `createModelSchemas({ base, get?, set? })` | Returns a typed `SchemaSet`, omitting undefined stages |

```ts
import { z } from 'zod';
import { createModelSchemas, dateOrTimestampSchema, timestampSchema } from 'typed-firestore-odm/zod';

const base = z.object({ title: z.string(), publishedAt: dateOrTimestampSchema().optional() });

const schemas = createModelSchemas({
  base,
  get: base.extend({ id: z.string(), createdAt: timestampSchema() }),
});
```

Sentinels are already handled by the pipeline, so `withFieldValueSchema` is not needed just to write them through a model. It widens the schema's output type to include sentinels.
