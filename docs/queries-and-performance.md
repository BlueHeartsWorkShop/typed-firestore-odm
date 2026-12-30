[한국어](./queries-and-performance.ko.md)

# Queries and Performance

Choose Firestore reads by the shape of the result you need, then budget separately for SDK calls, documents and index entries read, payload size, and converter work. This manual covers v0.6.0 and uses Firestore Standard edition for billing and index examples.

[API reference](./api.md) · [Adapters](./adapters.md) · [Converters](./converters.md) · [Schemas and migrations](./schemas-and-migrations.md) · [Transactions and errors](./transactions-and-errors.md)

## 1. Firestore Billing & RPC Cost Matrix

The table counts SDK operations initiated by the adapter. On the wire, SDK caching and retries can change the number of requests. Use Firestore's billing rules for document reads, index-entry reads, and any dependent Security Rules reads.

| Operation | Admin SDK | Web SDK | Cost and payload |
| --- | --- | --- | --- |
| `doc.get()`, `doc.getRaw()`, `doc.exists()` | `doc.get()` | `getDoc()` | Point lookup. A returned snapshot can contain the full document even when the caller only checks existence. |
| `collection.getMany(ids)` | Sequential `db.getAll(...refs)` calls, up to 500 references per call. | Default `'getDoc'` makes one `getDoc()` per unique path, up to 20 concurrently. Opt-in `'inQuery'` queries groups of up to 30 IDs per collection, up to 20 queries concurrently. | Full snapshots for existing documents. Under `'inQuery'`, each backend query has its own minimum read charge. |
| `query.get()`, `collection.getAll()` | `query.get()` | `getDocs()` | Matching documents, any applicable index-entry reads, and a minimum charge for a backend query. |
| `query.first()` | Uses `limit(1)` on the forward path. An effective `limitToLast()` keeps its existing window. | Same ODM behavior. | An effective `limit(0)` returns empty without requesting snapshots from the backend. |
| `count()`, `sum(field)`, `average(field)`, `aggregate(spec)` | `query.aggregate(spec).get()` | `getAggregateFromServer()` | Numeric results without document payloads. When index-entry reads are billed, one read covers up to 1,000 entries. Aggregations that scan zero entries have a one-read minimum. |
| `query.select(...fields).get()` | Server-side projection. | Full snapshots followed by client-side projection. | Admin can shrink response bytes. Projection alone does not reduce the count of matched documents. |
| `query.paginate({ pageSize })` | One query per page with `limit(pageSize + 1)`. | Same ODM behavior. | The lookahead document is fetched and may be fetched again on the next page. |
| `query.stream(options)` | Repeated pagination. | Same ODM behavior. | Query cost per fetched page, including lookahead. Limits on yielded items can leave fetched items unused. |

::: tip Known IDs on Web
With 100 unique IDs from one collection, `'getDoc'` schedules 100 point reads and `'inQuery'` schedules four queries. Both rebuild the result in input order, with duplicates repeated and missing documents represented by `undefined` at the `getMany()` boundary. By default `getMany()` also returns `undefined` for soft-deleted documents. An empty ID array makes no adapter call. Check that Security Rules permit the query shape before opting into `'inQuery'`.
:::

[Firestore billing](https://firebase.google.com/docs/firestore/pricing) · [Firestore Security Rules and queries](https://firebase.google.com/docs/firestore/security/rules-query)

### When to Choose Each Read Operation

Read a single known document with `doc(id).get()`, fetch known IDs with `getMany(ids)`, or use an aggregation when only summary values are needed. Use `paginate()` for an API or UI page and `stream()` for a scan whose consumer can process data incrementally.

<ManualDiagram variant="read-decision" locale="en" />

### Aggregation Mechanics & Edge Cases

Admin and Web remove `select` before executing an aggregation. An empty result yields `0` for count and sum and `null` for average. A combined aggregation shares one SDK query, but Firestore can restrict a combined aggregation over different fields to documents containing all those fields. Memory computes each result from the matched in-memory snapshots and treats JavaScript values with `typeof value === 'number'` as numeric. Verify sparse-field aggregates against the target service. [Firestore aggregation queries](https://firebase.google.com/docs/firestore/query-data/aggregation-queries)

```ts
import { defineModel } from '@blueheartsworkshop/typed-firestore-odm';
import { createMemoryAdapter } from '@blueheartsworkshop/typed-firestore-odm/memory';
import { z } from 'zod';

const Order = defineModel({
  name: 'orders',
  schema: z.object({ status: z.enum(['open', 'paid']), amount: z.number() }),
});
const orders = Order.collection(createMemoryAdapter());

const paid = orders.where('status', '==', 'paid');
const totals = await paid.aggregate({
  orderCount: { type: 'count' },
  gross: { type: 'sum', field: 'amount' },
  mean: { type: 'average', field: 'amount' },
});
```

### `select(...fields)` Behavior & Pitfalls

- Use `select(...fields)` to constrain the returned shape. Admin projects on the server; Web and Memory project locally.
- A projected converted read defaults to `validate: false`. Passing `{ validate: true }` applies the document schema and can throw `SchemaValidationError` when required fields are missing. Migrations and read callbacks still run under either setting.
- Include every effective order field in a paginated projection, including implicitly ordered inequality fields. Selecting a parent map covers its child paths. The document key is handled separately.

### Static scopes and soft-delete queries

With soft deletion enabled, ordinary collection queries add `where(marker, '==', null)` unless the caller already filters on the marker or includes deleted documents. The marker defaults to `deletedAt`. `includeDeleted()` suppresses the implicit filter. `onlyDeleted()` supplies a non-null filter unless an existing filter implies deletion; a conflicting null-only filter throws `QueryConstraintError`. The built-in `active()` and `trashed()` scopes are zero-argument helpers for active and deleted records. A missing marker fails the implicit active query.

YAML static scopes generate callbacks that apply reusable `QuerySpec` constraints. Chain further query builders on the returned query. [YAML codegen](./yaml-codegen.md)

```ts
const User = defineModel({
  name: 'users',
  schema: z.object({ displayName: z.string() }),
  softDelete: true,
});
const users = User.collection(createMemoryAdapter());

await users.scopes.active().get();
await users.scopes.trashed().limit(20).get();
```

## 2. Firestore Composite Index & `CollectionGroup` Index Rules

Firestore enforces deployed indexes. Memory evaluates queries without consulting Firestore index configuration. Use the effective filters and ordering, including the soft-delete marker and pagination order, when reviewing a missing-index error. Admin and Web map SDK failed-precondition errors to `OdmError` with code `'invalid-argument'`. Inspect the message and underlying cause for the Firestore index diagnostic.

### When Single-Field Indexes Suffice vs When Composite Indexes Are Required

| Query shape | Standard edition index planning |
| --- | --- |
| Equality or range on one field | The default collection-scope single-field index generally covers it unless exempted. |
| Multiple equality filters | Firestore can merge indexes for eligible query shapes. |
| Equality plus inequality on another field, or several ordered fields | Plan a composite index. Use the backend index diagnostic to confirm field order, direction and scope. |
| Array membership with additional constraints | A composite index can avoid index merging. Use array indexing for the membership field. |

[Firestore index overview](https://firebase.google.com/docs/firestore/query-data/index-overview)

### Operator Limits & Constraints

| Constraint | v0.6.0 behavior or server requirement |
| --- | --- |
| `in`, `array-contains-any` | The adapter validates a nonempty array of at most 30 values. Firestore's separate limit is 30 disjunctions after expansion. |
| `not-in` | The adapter validates a nonempty array of at most 10 values. Firestore applies its own restrictions on combinations such as `not-in` with `!=`. |
| Array membership filters | Shared adapter validation allows at most one `array-contains` or `array-contains-any` filter in a query. |
| Missing order field | Documents missing an ordered field are excluded from Firestore results. |

Shared validation rejects invalid filter values such as `undefined` with `QueryConstraintError`. [Firestore query limitations](https://firebase.google.com/docs/firestore/query-data/queries#query_limitations)

### `CollectionGroup` Index Scope Exemptions

Single-field indexes created for collection scope do not cover filtered or ordered queries across a collection group. Use a group-scope single-field index for a simple query on a custom field, or a group-scope composite for a compound query that requires one. The configuration below pairs `status == 'visible'` with descending `votes` for the `comments` collection group.

```json
{
  "indexes": [
    {
      "collectionGroup": "comments",
      "queryScope": "COLLECTION_GROUP",
      "fields": [
        { "fieldPath": "status", "order": "ASCENDING" },
        { "fieldPath": "votes", "order": "DESCENDING" }
      ]
    }
  ],
  "fieldOverrides": []
}
```

### `firestore.indexes.json` `fieldOverrides`

In YAML codegen, `index: false` emits a single-field exemption and `ttl: true` enables TTL on a `date` or `timestamp` field. Together they emit `ttl: true` with `indexes: []`. Use the CLI's `--indexes` flag with an output path. Keep composite indexes explicit and exempt only single-field indexes your queries can do without. [YAML codegen](./yaml-codegen.md)

## 3. Cursor Pagination (`paginate`) & Streaming (`stream`) Deep Dive

Use a cursor to resume after the last snapshot in the previous page. Query shape and sort directions must remain consistent across requests. Each page is a separate read, so concurrent writes can shift the result set.

### How `paginate()` Works Internally (`limit(pageSize + 1)`)

`paginate({ pageSize, cursor?, validate? })` returns `Promise<PageResult<TResult>>`. The result has `items`, `nextCursor` and `hasMore`.

1. A nonpositive or noninteger `pageSize` throws `RangeError`. A query containing `limit()` or `limitToLast()` throws `Error`.
2. Unless `__name__` is explicitly ordered, append missing inequality fields in lexical order, then `__name__`. Added fields use the last explicit direction or `'asc'` when none is set.
3. Check the effective projection. An omitted order field other than `__name__` throws `Error`.
4. If a cursor is present, replace existing start bounds with `startAfter(...cursor)` and preserve end bounds. Fetch at most `pageSize + 1` snapshots.
5. Compute `hasMore` from the snapshot count and build `nextCursor` from the last snapshot within the page when there is a lookahead. A missing cursor value throws `Error`. Convert up to `pageSize` snapshots afterward. Projection defaults to skipping schema validation unless explicitly overridden.

```ts
const query = orders.where('status', '==', 'paid').orderBy('amount', 'desc');
const firstPage = await query.paginate({ pageSize: 25 });
if (firstPage.nextCursor !== undefined) {
  const secondPage = await query.paginate({ pageSize: 25, cursor: firstPage.nextCursor });
}
```

### Default `__name__` Ordering (`id` vs `path`)

| Scope | Cursor component for `__name__` |
| --- | --- |
| Collection | Snapshot ID, for example `p1`. |
| Collection group | Relative document path, for example `users/ada/posts/p1`. |

Admin translates the field to `FieldPath.documentId()`, and Web translates it to `documentId()`. The full relative path disambiguates the same child ID under different parents.

### Cursors for Documents with Equal Sort Values

If A, B and C all have the same numeric `rank` of 100, `orderBy('rank', 'desc')` adds document-key descending order. A page of two yields C and B, and the cursor `[100, 'B']` resumes at A. Cursor values come from snapshot data before model transforms.

### Exact-Boundary Behavior & Serialization

With four snapshots and `pageSize: 2`, the first query fetches three, and the second fetches the final two, including the previous lookahead. The second page has `hasMore: false` and `nextCursor: undefined`. A complete scan stops without an extra empty page at that exact boundary.

::: info HTTP cursor encoding
`nextCursor` is `readonly unknown[] | undefined`. Preserve value order and types across HTTP. For an SDK timestamp, serialize seconds and nanoseconds explicitly and reconstruct the matching SDK timestamp before passing the cursor back. Millisecond-only encoding can collapse distinct timestamp sort values.
:::

### Memory-Bounded Export & Backfill with `stream()`

`stream(options?: StreamOptions): AsyncGenerator<TResult, void, void>` yields one item at a time and fetches each page as the consumer advances.

| Option | Default | Behavior |
| --- | --- | --- |
| `pageSize?: number` | `100` | Positive integer. Each page can fetch one extra snapshot. |
| `validate?: boolean` | Query/model read behavior | Passed through to pagination. Projection skips schema validation by default. |
| `signal?: AbortSignal` | None | Checked before fetching, after each page fetch, and before yielding. An in-flight SDK call is allowed to settle. |
| `maxPages?: number` | Unlimited | Nonnegative integer limit on fetched pages. |
| `maxItems?: number` | Unlimited | Nonnegative integer limit on yielded items. A page is fetched and converted before the limit can stop yielding partway through it. |

Invalid numeric options throw `RangeError`. Zero for either bound exits without fetching. Aborting throws `signal.reason` when defined, or an `Error` named `AbortError`. A repeated cursor while advancing pages throws `Error`.

```ts
import type { StreamOptions } from '@blueheartsworkshop/typed-firestore-odm';

type OrderRow = Awaited<ReturnType<typeof orders.getAll>>[number];

async function exportPaidOrders(
  signal: AbortSignal,
  write: (order: OrderRow) => Promise<void>,
) {
  const options: StreamOptions = { pageSize: 200, maxItems: 5_000, signal };
  for await (const order of orders.where('status', '==', 'paid').stream(options)) {
    await write(order);
  }
}
```

## 4. Bulk Write Engineering (`bulkCreate` / `bulkUpdate` / `bulkDelete`)

Buffer a bounded set of writes from a scan, commit the buffer, then continue. Streaming bounds the read working set, while each bulk call prepares its full input before sending chunks.

<ManualDiagram variant="paginate-bulk" locale="en" />

### Options & Validation Rules

| Collection method | Items | Return type |
| --- | --- | --- |
| `bulkCreate(items, options?)` | `readonly BulkCreateItem<TModel>[]` with optional `id` and create `data`. | `Promise<readonly Document<TModel>[]>` |
| `bulkUpdate(items, options?)` | `readonly BulkUpdateItem<TModel>[]` with required `id` and update `data`. | `Promise<void>` |
| `bulkDelete(ids, options?)` | `readonly string[]` of IDs. | `Promise<void>` |

`BulkWriteOptions` has optional `chunkSize` and `concurrency`. The chunk size defaults to its effective maximum, which is 500 reduced by the adapter's `maxBatchWrites` and, for create, `maxBatchCreateWrites` when present. Web create defaults to 20 through `maxBatchCreateWrites`. Chunk sizes outside 1 through the maximum and concurrency values below 1 throw `RangeError`, as do noninteger values. Default concurrency is 1.

### Chunk Size & Concurrency Tuning

| Workload | Adapter path | What to measure |
| --- | --- | --- |
| Admin create, update, delete | One batch commit per chunk. | Commit latency, payload size, and contention as chunk size and concurrency change. |
| Web create | One transaction per chunk with existence checks and possible transaction retries. | Precondition reads, Security Rules limits, and retries. |
| Web update or delete | One write batch per chunk. | Commit latency and rejected writes. |
| Memory | Local batch commits. | Behavior and error recovery in tests. |

One call's concurrency limits its own in-flight chunks. Coordinate multiple callers separately. Keep repeated writes to the same ID ordered when their effects depend on one another.

### Non-Atomicity Across Chunks & Partial Failure Recovery

All items are prepared before the first commit. A preparation failure, such as a converter validation error, surfaces directly. When a chunk fails, the scheduler stops assigning further chunks after observing the failure and waits for any already running chunks. Earlier successful chunks remain committed.

| `PartialBulkWriteError` field | Recovery information |
| --- | --- |
| `succeededIds` | IDs reported as committed, in input chunk order. |
| `failedChunks` | Failed chunks with `chunkIndex`, `ids`, and `error`. |
| `skippedIds` | IDs from chunks never started. |
| `errors` | Underlying failures in chunk order. |

::: warning Retry boundaries
Persist outcomes before resuming. Reconcile uncertain commits and use idempotent patches where possible. Blindly replaying `increment()` can apply a side effect twice. For create jobs, caller-assigned IDs make it possible to reconcile already-existing documents after a retry.
:::

### Firestore Write Rate Limits & The 500/50/5 Rule

When ramping up traffic to a new collection or key range, Firestore recommends starting at up to 500 operations per second and increasing by 50% every five minutes, with traffic distributed across the key range. This guidance is a traffic ramp, while `chunkSize` limits operations per chunk. [Firestore best practices](https://firebase.google.com/docs/firestore/best-practices#ramping_up_traffic)

## 5. Runtime Hotpath & Validation Trade-offs

Measure SDK latency and converter CPU separately. Validation settings change converter work; the query and its projection determine the data fetched from Firestore.

### Choosing `get()`, `get({ validate: false })`, `validateOnGet: false`, or `getRaw()`

| Read choice | Converter behavior | Typical use |
| --- | --- | --- |
| `get()` | Runs migrations if configured, ID injection, filters, field transforms, `afterRead` and validation by default. | Normal application reads. |
| `get({ validate: false })` | Runs conversion and skips the final schema, including parsing, defaults and transforms implemented there. | A caller with a separate validation boundary. |
| `validateOnGet: false` | Disables that schema by default for converted reads of the model. Explicit `validate: true` overrides it. | Models with a deliberate default policy. |
| `getRaw()` | Returns adapter snapshot data before converter migration, ID injection and validation. Query variants still apply query constraints, including projection and soft-delete filtering. | Stored-data diagnostics and version checks. |

[Converter stages](./converters.md) · [Schema evolution](./schemas-and-migrations.md)

### `ConverterPipeline` Hotpath Mechanics

Profile representative document shapes before changing validation policy. Nested maps, callback work, and validators can contribute different amounts of CPU time depending on the input.

#### 1. O(1) Exclusion Lookup (`excludedSet`) & `hasNestedExclusions`

The pipeline builds exclusion sets once. The exact-path lookup uses a `Set`, and dotted keys can require additional prefix lookups. `hasNestedExclusions` and tracked prefixes restrict recursive map traversal to relevant branches. Stripping returns the original object when no value is removed or modified.

#### 2. Zero-Copy Write Validation Without Sentinels

The whole-document write validator scans for sentinels. If none are present, it passes the data directly to the schema without creating a validation copy. The validator itself can still allocate parsed output, and other pipeline stages can allocate their own objects.

## 6. Production Query & Write Checklist

- [ ] Pick a point lookup, query, or aggregate according to the caller's required result.
- [ ] Verify Web batch strategy, projection behavior, and Security Rules with the actual query shape.
- [ ] Check deployed indexes and test pages with duplicate sort values, exact page boundaries, and missing optional fields.
- [ ] Bound scan duration and buffered writes, then exercise partial failures and checkpoint recovery.
