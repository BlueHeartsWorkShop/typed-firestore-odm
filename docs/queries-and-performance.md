[한국어](./queries-and-performance.ko.md)

# Queries and Performance

A production guide to Firestore read/write cost control, index compliance, cursor pagination, bulk ingestion, and converter hotpath tuning in `typed-firestore-odm`.

Related: [API reference](./api.md) · [Adapters](./adapters.md) · [Converters](./converters.md) · [Schemas and migrations](./schemas-and-migrations.md) · [Transactions and errors](./transactions-and-errors.md) · [Testing](./testing.md)

---

## 1. Firestore Billing & RPC Cost Matrix

Every ODM method maps deterministically to underlying Admin SDK, Web modular SDK, or Memory adapter calls. Use this matrix during design review to estimate **RPC count**, **network payload**, and **Firestore billed reads/writes** before shipping a query.

| ODM Operation | Admin SDK Call & RPCs | Web SDK Call & RPCs | Firestore Billed Operations | Network Payload |
| --- | --- | --- | --- | --- |
| `doc.get()` / `doc.getRaw()` / `doc.exists()` | `doc.get()` — **1 RPC** | `getDoc()` — **1 RPC** | 1 read if document exists; **0 reads** if missing *(note: Security Rules `get()`/`exists()` calls can bill extra reads on Web)* | Full document bytes (or empty if missing) |
| `collection.getMany(N)` | `db.getAll(...refs)` — **1 RPC** for all `N` IDs | Deduplicated per collection, chunked by 30 via `where(documentId(), 'in', chunk)` — **`ceil(U / 30)` parallel RPCs** (`U` = unique IDs) | **Admin:** 1 read per existing document returned. **Web:** 1 read per matched document, **minimum 1 read per query RPC** (even if 0 docs match) | Full bytes of matched documents only |
| `collection.getMany([])` | No SDK call — **0 RPCs** | No SDK call — **0 RPCs** | **0 reads** | 0 bytes |
| `query.get()` / `collection.getAll()` | `query.get()` — **1 RPC** | `getDocs(query)` — **1 RPC** | 1 read per matched document, **minimum 1 read** if 0 docs match | Full bytes of all matched documents |
| `query.first()` | Applies `limit(1)` to forward queries — **1 RPC** | Same — **1 RPC** | 1 read if matched, **minimum 1 read** if 0 docs match | Up to 1 document for forward queries |
| `count()` / `sum(f)` / `average(f)` / `aggregate(spec)` | `query.aggregate(spec).get()` — **1 RPC** | `getAggregateFromServer(query, spec)` — **1 RPC** | **1 document read per 1,000 index entries matched** (rounded up, **minimum 1 read** per query even if 0 match) | **Zero document payload** (scalar numeric result only) |
| `query.select(...fields).get()` | Native `query.select(...fields)` — **1 RPC** | `getDocs(query)` + client-side `projectFields()` — **1 RPC** | **Unchanged:** 1 read per matched document (min 1) | **Admin:** reduced to projected fields. **Web:** **full document payload** (no wire savings) |
| `query.paginate({ pageSize })` | `query.limit(pageSize + 1).get()` — **1 RPC** per page | Same — **1 RPC** per page | Up to `pageSize + 1` reads (min 1). The lookahead `+1` doc is read and billed whenever `hasMore` is `true` | Up to `pageSize + 1` documents |
| `query.stream({ pageSize })` | Loops `paginate()` with default `pageSize = 100` — **`ceil(total / pageSize)` RPCs** *(lookahead detects exact boundary on the last full page)* | Same | `total` reads + up to 1 lookahead read per non-final page (min 1 on empty collection) | Bounded to **`pageSize + 1` documents** in memory at a time |
| `collection.bulkCreate(N, { chunkSize, concurrency })` | `db.batch()` with `batch.create()` — **`ceil(N / chunkSize)` commits** | **`runTransaction()`** per chunk (because Web SDK lacks native `create`) — **`ceil(N / chunkSize)` transactions** | **Admin:** `N` writes. **Web:** `N` writes **+ `N` precondition existence reads** | `N` document payloads sent in chunks of `chunkSize` |
| `collection.bulkUpdate(N, { chunkSize, concurrency })` | `db.batch()` with `batch.update()` — **`ceil(N / chunkSize)` commits** | `writeBatch()` with `batch.update()` — **`ceil(N / chunkSize)` commits** | `N` writes (0 extra reads) | `N` partial update payloads |
| `collection.bulkDelete(N, { chunkSize, concurrency })` | `db.batch()` with `batch.delete()` — **`ceil(N / chunkSize)` commits** | `writeBatch()` with `batch.delete()` — **`ceil(N / chunkSize)` commits** | `N` deletes (billed as writes) | Document paths only |

> [!TIP]
> **Cost check before using `getMany(ids)` on Web vs Admin:**
> - **Admin (`getAll`)**: Fetching 100 IDs sends **1 RPC** and handles duplicates natively without inflating query count.
> - **Web (`in` chunks)**: `createWebAdapter` deduplicates IDs per collection path inside a `Map<string, Set<string>>` (`src/adapters/web.ts`) before slicing into groups of 30, then runs all chunks concurrently via `Promise.all`. Passing 100 unique IDs sends **4 parallel RPCs** (`ceil(100 / 30)`). Input ordering, duplicates, and `undefined` placeholders for missing documents are reconstructed on return.

### When to Choose Each Read Operation

```mermaid
flowchart TD
  Start["Need data from Firestore"] --> Q1{"Need only totals, counts, or averages?"}
  Q1 -->|Yes| Agg["Use count() / sum() / average() / aggregate()\n(1 read per 1,000 index entries, 0 doc payload)"]
  Q1 -->|No| Q2{"Know exact document IDs?"}
  Q2 -->|Yes| GM["Use collection.getMany(ids)\n(Admin: 1 RPC, Web: ceil(U/30) parallel RPCs)"]
  Q2 -->|No| Q3{"Result set can exceed memory or single screen?"}
  Q3 -->|UI page| Pag["Use query.paginate({ pageSize, cursor })\n(limit(pageSize + 1), zero extra RPCs)"]
  Q3 -->|Batch export / backfill| Str["Use query.stream({ pageSize: 200, validate: false })\n(memory bounded to 1 page)"]
  Q3 -->|Small bounded query| Q4{"Admin SDK & only need subset of fields?"}
  Q4 -->|Yes| Sel["Use query.select(...fields).get()\n(native wire reduction, auto validate: false)"]
  Q4 -->|No| Get["Use query.limit(N).get() or query.first()"]
```

### Aggregation Mechanics & Edge Cases

Both `createAdminAdapter` and `createWebAdapter` strip any `select` constraints before invoking server-side aggregation (`src/adapters/admin.ts`, `src/adapters/web.ts`), so calling `col.select('name').count()` still succeeds.

- **Empty result sets:**
  - `count()` returns `0`
  - `sum(field)` returns `0`
  - `average(field)` returns `null`
- **Combined aggregations in 1 RPC:** Always prefer a single `aggregate({ ... })` call over calling `count()`, `sum()`, and `average()` separately. Three separate calls bill three separate minimum-1-read index scans and add two extra network round-trips.
- **Nested fields:** Dot-notation paths work in `sum` and `average` (e.g., `avgWeight: { type: 'average', field: 'meta.weight' }`).
- **Missing or non-numeric fields:** Firestore ignores documents where the field is missing or non-numeric when computing `sum`/`average`. In `MemoryAdapter`, only finite numbers (`typeof value === 'number' && Number.isFinite(value)`) are accumulated (`src/adapters/memory.ts`).

```ts
// 1 RPC instead of 3 RPCs
const stats = await orders
  .where('status', '==', 'paid')
  .aggregate({
    totalOrders: { type: 'count' },
    grossRevenue: { type: 'sum', field: 'amount' },
    avgOrderValue: { type: 'average', field: 'amount' },
  });
// stats: { totalOrders: number; grossRevenue: number; avgOrderValue: number | null }
```

### `select(...fields)` Behavior & Pitfalls

1. **Admin vs Web wire cost:**
   - **Admin SDK** emits native `query.select(...fields)` — Firestore strips unrequested fields on the server before transmitting bytes.
   - **Web SDK** lacks server-side field projection; `createWebAdapter` executes `getDocs()` for full documents and runs `projectFields(raw, selectFields)` client-side (`src/adapters/shared.ts`).
2. **Automatic validation bypass:** Inside `TypedQuery.resolveReadOptions()` (`src/core/query.ts`), whenever a query contains any `select` constraint and `options?.validate` is `undefined`, the ODM automatically sets `{ validate: false }` so partial documents do not throw `SchemaValidationError`. Passing `{ validate: true }` explicitly re-enables full schema validation (and throws if required fields were omitted).
3. **Never omit `orderBy` fields from `select()` when paginating:** `paginate()` extracts cursor values from `lastSnapshot.data()`. If you run `.orderBy('price', 'desc').select('name').paginate({ pageSize: 20 })`, `getFieldByPath(data, 'price')` returns `undefined` and breaks the next page's cursor. Always include every `orderBy` field in `select(...)`.
4. **Path conflict handling:** `projectFields()` skips `undefined` values, ignores empty path segments, and silently drops a nested projection if an earlier selected path already populated that key with a non-plain-object value (e.g., selecting both `'meta'` as a primitive and `'meta.tag'`).

### Static scopes and soft-delete queries

YAML `scopes` reuse static `QuerySpec` constraints. The generator creates callbacks that call `q.apply(spec)`. Call a named scope on a collection or collection group to start a query and chain builders on its result. For model callbacks and YAML examples, see [YAML Codegen](./yaml-codegen.md#static-scopes).

When soft deletion is enabled, `active()` applies `where(marker, '==', null)` and `trashed()` applies `where(marker, '!=', null)`. The marker defaults to `deletedAt`. The built-in scopes take zero arguments.

```ts
await users.scopes.active().get();
await users.scopes.trashed().limit(20).get();
```

---

## 2. Firestore Composite Index & `CollectionGroup` Index Rules

`typed-firestore-odm` does **not** bypass Firestore's server-side index requirements, and **`createMemoryAdapter()` does NOT validate indexes**. A query that passes every unit test can fail in production or against the Emulator with `FAILED_PRECONDITION` (`code: 9` on Admin / `'failed-precondition'` on Web) until the index is deployed.

### When Single-Field Indexes Suffice vs When Composite Indexes Are Required

Firestore automatically maintains ascending and descending single-field indexes for every non-exempt field in a **collection** scope (not collection group scope).

| Query Pattern | Index Required | Notes |
| --- | --- | --- |
| Single `where('a', '==', v)` | Automatic single-field | Works out of the box on a `Collection` |
| Single range `where('a', '>', v)` (with optional `orderBy('a')`) | Automatic single-field | Direction (asc/desc) is automatically indexed |
| Multiple equality filters `where('a', '==', 1).where('b', '==', 2)` | Usually automatic (index merging) | Firestore merges single-field indexes for pure equality queries; composite index recommended if selectivity/latency degrades |
| Equality + range/inequality on **different** fields: `where('status', '==', 'open').where('createdAt', '>=', t)` | **Composite index required** | Equality field(s) first, then range/order field(s) |
| Equality + `orderBy` on **different** fields: `where('category', '==', 'books').orderBy('price', 'desc')` | **Composite index required** | Exact field order and sort direction must match |
| Multiple `orderBy` fields: `orderBy('priority', 'desc').orderBy('createdAt', 'asc')` | **Composite index required** | Adding `orderBy('__name__', 'desc')` as tie-breaker requires matching `__name__` entry in composite index (or exact direction alignment) |
| `array-contains` / `array-contains-any` + another equality or `orderBy` | **Composite index required** | Configure field as `arrayConfig: "CONTAINS"` |
| `aggregate()` with `where`/`orderBy` spanning multiple fields | **Composite index required** | Aggregations use the exact same index rules as regular queries (plus the aggregated field when applicable) |

### Operator Limits & Constraints

| Operator | Limit / Constraint | Source / Operational Impact |
| --- | --- | --- |
| `in` | Max **30** elements per query (or up to 30 disjunctions across `in` / `array-contains-any` / `not-in` combined in modern Firestore) | `WebAdapter.getMany()` automatically chunks IDs at **30** per `where(documentId(), 'in', chunk)` query |
| `array-contains-any` | Max **30** elements; cannot be combined with another `array-contains-any` or `array-contains` | Validate/cap filter arrays before constructing the query |
| `not-in` | Max **10** elements; cannot contain `null`; excludes documents missing the field | `MemoryAdapter` explicitly rejects `value.includes(null)` and requires `actual !== null` |
| `!=` | Treated as an inequality filter; excludes documents missing the field and `null` when comparing against `null` | Documents without the queried field never appear in results |
| Multiple inequality fields | Legacy Firestore allowed inequalities on only 1 field; current Firestore supports multi-field inequalities (with matching composite indexes), but avoid combining broad inequalities to prevent excessive index entry scans | Prefer equality filters first to narrow scan width |
| Missing `orderBy` field | Documents lacking any field referenced in `orderBy()` are **silently omitted** from query results | Ensure optional fields have explicit defaults if documents must remain sortable |

> [!WARNING]
> **Watch out for `!=`, `not-in`, and `orderBy` on optional fields:** Firestore indexes only fields that exist on the document (including explicit `null`). A missing field is absent from the index and will **never** match `!=`, `not-in`, or any query with `orderBy(optionalField)`.

### `CollectionGroup` Index Scope Exemptions

Firestore's automatic single-field indexes apply only to `COLLECTION` scope — **not** `COLLECTION_GROUP` scope. Any `CollectionGroup` query with `where(...)`, `orderBy(...)`, or `aggregate()` on a field **requires** an explicit `COLLECTION_GROUP` index override (for single-field queries) or composite index with `"queryScope": "COLLECTION_GROUP"`.

> [!NOTE]
> Even `CollectionGroup.orderBy('__name__')` (the default used by `CollectionGroup.paginate()` / `stream()`) works on document paths, and `CollectionGroup.count()` with no filters works without custom field overrides. As soon as you filter or sort on a custom field across a collection group (e.g., `comments.where('votes', '>=', 5).orderBy('votes', 'desc')`), deploy `firestore.indexes.json`!

```json
{
  "indexes": [
    {
      "collectionGroup": "orders",
      "queryScope": "COLLECTION",
      "fields": [
        { "fieldPath": "status", "order": "ASCENDING" },
        { "fieldPath": "createdAt", "order": "DESCENDING" },
        { "fieldPath": "__name__", "order": "DESCENDING" }
      ]
    },
    {
      "collectionGroup": "comments",
      "queryScope": "COLLECTION_GROUP",
      "fields": [
        { "fieldPath": "status", "order": "ASCENDING" },
        { "fieldPath": "votes", "order": "DESCENDING" },
        { "fieldPath": "__name__", "order": "DESCENDING" }
      ]
    }
  ],
  "fieldOverrides": [
    {
      "collectionGroup": "comments",
      "fieldPath": "votes",
      "indexes": [
        { "order": "ASCENDING", "queryScope": "COLLECTION" },
        { "order": "DESCENDING", "queryScope": "COLLECTION" },
        { "order": "ASCENDING", "queryScope": "COLLECTION_GROUP" },
        { "order": "DESCENDING", "queryScope": "COLLECTION_GROUP" }
      ]
    },
    {
      "collectionGroup": "users",
      "fieldPath": "largeRawPayload",
      "indexes": []
    }
  ]
}
```

> [!TIP]
> **Disable indexing on large unqueried blobs (`"indexes": []`):** Exempting high-churn, unqueried strings/maps (such as webhook payloads or prose bodies) reduces write latency, storage cost, and index fan-out limits (max 40,000 index entries per document in Firestore).

### `firestore.indexes.json` `fieldOverrides`

Use `index: false` to exempt a field from single-field indexing and `ttl: true` to generate a Firestore TTL policy on a `date` or `timestamp` field. A TTL-only override contains the default collection-scope ascending, descending, and array indexes. Combining the two flags emits `ttl: true` with `indexes: []`. Composite indexes are declared separately.

```json
{
  "indexes": [],
  "fieldOverrides": [
    {
      "collectionGroup": "comments",
      "fieldPath": "largeRawPayload",
      "indexes": []
    },
    {
      "collectionGroup": "sessions",
      "fieldPath": "expiresAt",
      "ttl": true,
      "indexes": []
    }
  ]
}
```

The CLI writes this configuration with `--indexes firestore.indexes.json`. See [YAML Codegen](./yaml-codegen.md#single-field-index-overrides-and-ttl) for field syntax.

---

## 3. Cursor Pagination (`paginate`) & Streaming (`stream`) Deep Dive

Avoid offset-based pagination in Firestore — offsets still read and bill every skipped document. `typed-firestore-odm` implements cursor pagination directly on `TypedQuery`, `Collection`, and `CollectionGroup` (`src/core/query.ts`, `src/core/collection-group.ts`).

### How `paginate()` Works Internally (`limit(pageSize + 1)`)

`paginate({ pageSize, cursor, validate })` executes **exactly 1 query RPC per page** without a separate `count()` call:

1. Validates that `pageSize` is a positive integer and rejects queries with `limit()` or `limitToLast()`.
2. Adds missing inequality fields in lexical order before the `__name__` tie-breaker. Appends `__name__` when it has no explicit order. Added fields use the last explicit direction, defaulting to ascending.
3. Checks that the final `select()` covers every order field except `__name__`. Selecting a parent field covers its nested fields.
4. Applies `startAfter(...cursor)` if supplied, then fetches with `limit(pageSize + 1)`.
5. If another page exists, builds `nextCursor` from the last returned document's sort values and key. Converts up to `pageSize` documents. With `select()`, validation defaults to `false`.

```ts
// First page
const page1 = await orders
  .where('status', '==', 'paid')
  .orderBy('createdAt', 'desc')
  .paginate({ pageSize: 25 });

// Subsequent page (pass nextCursor back verbatim)
if (page1.hasMore && page1.nextCursor !== undefined) {
  const page2 = await orders
    .where('status', '==', 'paid')
    .orderBy('createdAt', 'desc')
    .paginate({ pageSize: 25, cursor: page1.nextCursor });
}
```

### Default `__name__` Ordering (`id` vs `path`)

When building `nextCursor`, the ODM extracts `'__name__'` differently depending on query scope (`src/core/query.ts`):

| Query Scope | Value Extracted for `'__name__'` | Adapter Translation |
| --- | --- | --- |
| `Collection` | `lastSnapshot.id` (single document ID) | Admin: `FieldPath.documentId()` · Web: `documentId()` |
| `CollectionGroup` | `lastSnapshot.path` (full relative document path, e.g., `users/ada/posts/p1`) | Admin: `FieldPath.documentId()` · Web: `documentId()` |

Firestore requires full document paths when filtering or cursored on `documentId()` inside a `CollectionGroup` query because two different parent documents can share the same child document ID (e.g., `users/ada/posts/shared` and `users/grace/posts/shared`).

### Cursors for Documents with Equal Sort Values

If documents A, B and C all have `createdAt = 1000`, `.orderBy('createdAt', 'desc')` also orders by document key descending. With a page size of two, the first page returns C and B. The next page uses cursor `[1000, 'B']` and starts with A.

### Exact-Boundary Behavior & Serialization

- **Exact multiple (`total = 4`, `pageSize = 2`):**
  - Page 1 fetches `limit(3)` → returns 3 snapshots → `hasMore = true`, returns `[doc1, doc2]`, `nextCursor = ['doc2']`.
  - Page 2 fetches `startAfter('doc2').limit(3)` → returns 2 snapshots (`[doc3, doc4]`) → `snapshots.length (2) <= pageSize (2)` → `hasMore = false`, `nextCursor = undefined`. No empty 3rd RPC is ever issued.
- **Serializing cursors over HTTP/JSON:** `nextCursor` is a `readonly unknown[]`. If an `orderBy` field is a `Timestamp`, `JSON.stringify` loses its type and turns it into `{ seconds, nanoseconds }`, which Firestore rejects or mis-orders if passed back as a plain object. Rehydrate `Timestamp` (Admin or Web class, or ISO string → `Date`/`Timestamp`) before calling `paginate({ cursor })`.

### Memory-Bounded Export & Backfill with `stream()`

`stream({ pageSize = 100, validate })` is an `AsyncGenerator` wrapping `paginate()`. Only **one page (`pageSize + 1` snapshots)** resides in memory at any moment, and breaking out of `for await` stops further RPCs immediately.

```ts
// Memory-bounded backfill: 200 docs/page, skip Zod validation for trusted internal data
let processed = 0;
const pendingUpdates: Array<{ id: string; data: { schemaVersion: number } }> = [];

for await (const doc of users
  .where('schemaVersion', '==', 1)
  .orderBy('__name__', 'asc')
  .stream({ pageSize: 200, validate: false })) {
  pendingUpdates.push({ id: doc.id, data: { schemaVersion: 2 } });

  if (pendingUpdates.length === 500) {
    await users.bulkUpdate(pendingUpdates.splice(0, 500));
    processed += 500;
  }
}

if (pendingUpdates.length > 0) {
  await users.bulkUpdate(pendingUpdates);
  processed += pendingUpdates.length;
}
```

> [!TIP]
> **Tuning `stream({ pageSize })`:**
> - **Small documents (< 2 KiB):** `pageSize: 200`–`500` reduces round-trip overhead and keeps memory under a few MiB.
> - **Large documents (100 KiB–1 MiB):** Lower to `pageSize: 20`–`50` to prevent heap spikes or gRPC response size timeouts.
> - **Timeout safety:** In Cloud Functions or long backfills, persist `nextCursor` from `paginate()` in a checkpoint document instead of relying solely on a single unbounded `stream()` loop.

---

## 4. Bulk Write Engineering (`bulkCreate` / `bulkUpdate` / `bulkDelete`)

All three bulk helpers slice inputs into fixed chunks and commit each chunk as a single Firestore batch (`src/core/references.ts`).

### Options & Validation Rules

| Option | Default | Allowed Range | Behavior on Invalid Value |
| --- | --- | --- | --- |
| `chunkSize` | `500` | Integer `1..500` | Throws `RangeError('chunkSize must be an integer between 1 and 500')` |
| `concurrency` | `1` | Integer `>= 1` | Throws `RangeError('concurrency must be an integer >= 1')` |

- Passing an empty array (`[]`) returns immediately with **0 RPCs** (`bulkCreate([])` returns `[]`).
- `bulkCreate` pre-allocates `Document` references (generating IDs up front when `item.id` is omitted) and returns `readonly Document<TModel>[]` in the **exact input order**.

### Chunk Size & Concurrency Tuning

| Workload Profile | Recommended `chunkSize` | Recommended `concurrency` | Rationale |
| --- | --- | --- | --- |
| Small docs (< 1 KiB), low contention | `500` (default) | `1`–`4` | Minimizes commit RPC count while staying below 10 MiB payload limit |
| Medium docs (~10–25 KiB) | `200`–`400` | `1`–`2` | Prevents hitting the **10 MiB batch request payload limit** |
| Large docs (100–500 KiB) | `15`–`50` | `1` | Keeps each commit well under 10 MiB with retry headroom |
| Brand-new collection (cold partitions) | `200`–`500` | `1` (ramp up gradually) | Respects Firestore's **500/50/5 ramp-up rule** |
| `bulkCreate` on **Web SDK** | `50`–`200` | `1`–`2` | Each chunk runs as a transaction with `N` precondition reads (see warning below) |

> [!WARNING]
> **Hidden Web SDK cost on `bulkCreate`:** The Web modular SDK has no native `batch.create()`. In `src/adapters/web.ts`, `createBatch().commit()` checks `writes.some(write => write.type === 'create')`. When `true`, it executes the **entire chunk inside `runTransaction()`**, reading every document first to verify it does not exist. On Web, `bulkCreate(500)` performs **500 reads + 500 writes** per chunk and is subject to transaction timeouts and contention retries. Run large `bulkCreate` jobs from the **Admin SDK** whenever possible.

### Non-Atomicity Across Chunks & Partial Failure Recovery

Each chunk commits atomically, **but chunks are NOT atomic with respect to one another**. If a 1,200-item `bulkCreate` splits into 3 chunks (`[500, 500, 200]`) and chunk 2 fails due to a duplicate ID, transient network error, or payload overflow:

- Chunk 1 (items `0..499`) is **already committed** in Firestore.
- Chunk 2 (items `500..999`) is rolled back completely.
- With `concurrency > 1`, chunk 3 (items `1000..1199`) may **also** have already committed!

**Idempotent Recovery Patterns:**

1. **Deterministic IDs + `set` / retryable checks:** When importing from an external dataset, assign deterministic IDs (e.g., hash of source key) instead of random IDs so you can inspect or safely re-run failed chunks without creating duplicate records.
2. **Sequential checkpointing (`concurrency: 1`):** For resumable backfills, keep `concurrency: 1` and write a checkpoint cursor/index to a separate metadata doc after each batch succeeds.
3. **Splitting on `ALREADY_EXISTS`:** `bulkCreate` fails an entire chunk if even one ID already exists. Pre-filter existing IDs with `collection.getMany(ids, { validate: false })` if partial overlap is expected.
4. **No duplicate-ID mutations in one batch:** Never include the same document ID twice in a single `bulkCreate` chunk.

```ts
// Checkpointed, idempotent bulk import using deterministic IDs
const CHUNK = 250;
for (let offset = resumeFrom; offset < rows.length; offset += CHUNK) {
  const slice = rows.slice(offset, offset + CHUNK);
  await items.bulkUpdate(
    slice.map(row => ({ id: row.externalId, data: { syncedAt: new Date() } })),
    { chunkSize: CHUNK, concurrency: 1 },
  );
  await checkpointDoc.set({ lastOffset: offset + slice.length }, { merge: true });
}
```

### Firestore Write Rate Limits & The 500/50/5 Rule

Firestore distributes writes across key-range tablet splits automatically, which takes time to warm up:

- **500/50/5 rule:** Start a new collection or hot key prefix at **≤ 500 writes/sec**, then increase traffic by at most **50% every 5 minutes** until reaching target throughput.
- **Avoid sequential / monotonic document IDs:** IDs like `00001`, `00002`, `2026-12-27T00:00:01Z`, or auto-incrementing integers concentrate all writes on a single tablet split and cause contention (`ABORTED` / `DEADLINE_EXCEEDED`). Use Firestore's random auto-ID (`collection.doc()`), UUIDv4, or hash-prefixed keys.
- **Avoid indexing monotonically increasing timestamps at huge write rates** if the field is never queried (exempt via `"indexes": []` in `firestore.indexes.json`).
- **Hard platform limits to respect:**
  - **1 MiB** maximum document size
  - **10 MiB** maximum write batch / transaction payload size
  - **500** maximum writes per batch (`chunkSize <= 500` enforced by ODM)
  - **~1 write/sec** sustained on any single document (hot counter? shard it!)

---

## 5. Runtime Hotpath & Validation Trade-offs

Once network I/O is controlled, the dominant CPU cost in `typed-firestore-odm` is schema validation and recursive object copying inside `ConverterPipeline` (`src/converters/pipeline.ts`).

### Choosing `get()`, `get({ validate: false })`, `validateOnGet: false`, or `getRaw()`

| API / Option | Injects `id`? | Runs `readFilters`? | Runs Schema Validation & Transforms? | Best Used For |
| --- | --- | --- | --- | --- |
| `get()` (default) | Yes *(unless `injectId: false`)* | Yes | Yes (`get ?? base`) | External API boundaries, user-facing reads, post-migration verification |
| `get({ validate: false })` | Yes | Yes | **No** | Hot loops over trusted internal data, `paginate`/`stream` backfills, read-heavy dashboards |
| `validateOnGet: false` (on model) | Yes | Yes | **No** *(override per call with `{ validate: true }`)* | High-QPS read-mostly models where writes are strictly validated |
| `select(...fields).get()` | Yes | Yes | **No** *(auto-set; override with `{ validate: true }`)* | Partial projections (note: wire savings on Admin SDK only) |
| `getRaw()` | **No** | **No** | **No** | Archive copies, migration inspection, debugging invalid stored docs |

Resolution precedence (`src/converters/pipeline.ts`):

```ts
const shouldValidate = options?.validate ?? (this.options.validateOnGet !== false);
```

- Per-call `options.validate` **always wins** over model-level `validateOnGet`.
- Skipping validation also **skips schema transforms** (e.g., `z.string().trim()`, `.transform()`, `.default()`). If your application depends on schema output transforms or `readFilters`, verify whether `validate: false` preserves required invariants.

**When skipping validation is safe vs mandatory:**

- **Safe to skip:**
  - Read-heavy internal dashboards / analytics lists after writes already passed `validateOnWrite`
  - Trusted backfill / export streams reading documents solely to re-index or aggregate
  - `select(...)` projections where full-document schema validation would fail by design
- **Mandatory to validate (`{ validate: true }`):**
  - Untrusted/legacy collections written by external tools or older app versions
  - Immediately after a schema migration or lazy-migration `readFilter` rollout
  - Any boundary feeding payment, permission, or security-critical logic
  - Admin tools inspecting potentially drifted documents

### `ConverterPipeline` Hotpath Mechanics

`src/converters/pipeline.ts` includes three structural fast paths verified by `tests/unit/hotpath.test.ts` and `tests/bench/pipeline.bench.ts`:

#### 1. O(1) Exclusion Lookup (`excludedSet`) & `hasNestedExclusions`

At construction time, `ConverterPipeline` precomputes:
- `excludedSet: ReadonlySet<string>` containing `'id'`, `immutableFields` (default `['id', 'createdAt']`), and `ignoreAttributesAtUpdate`.
- `hasNestedExclusions: boolean` — `true` only if any entry contains a dot (`.`).
- `nestedPrefixes: ReadonlySet<string>` — every parent prefix (e.g., `'meta'` and `'meta.audit'` for `'meta.audit.createdBy'`).

On `toFirestoreUpdate()` and `toFirestoreSet()`:
- **Flat exclusions fast path (`hasNestedExclusions === false`):** Loops through `Object.keys(data)` once with O(1) `Set.has()`. If no key is excluded, **`stripUpdateFields()` returns the exact original object reference** (zero allocation, zero copy). A new `{}` is allocated lazily only when the first excluded key is encountered.
- **Nested exclusions path (`hasNestedExclusions === true`):** Recurses **only** into plain objects whose path appears in `nestedPrefixes` (never enters `FieldValueSentinel`, `TimestampLike`, arrays, or untouched sibling maps). If stripping removes every child of a previously non-empty nested map, the emptied parent key is dropped so Firestore does not overwrite the stored map with `{}` — while explicitly passed empty maps (`{ meta: {} }`) are preserved.

#### 2. Zero-Copy Write Validation Without Sentinels

Inside `validateWrite(schema, data)`:
1. Runs `containsSentinel(data)` — a short-circuiting recursive check that immediately returns `false` on `Date`, `Uint8Array`, and `TimestampLike`.
2. **Fast path (no sentinels):** Calls `safeValidateSchema(schema, data)` directly on the input object — **zero cloning, zero placeholder retries, zero sentinel restoration**.
3. **Sentinel path (contains `increment`, `serverTimestamp`, `arrayUnion`, `arrayRemove`, or `deleteField`):**
   - Deep-copies the payload via `copyForValidation()` to isolate sentinels.
   - If the schema rejects sentinel paths, retries with `placeholdersFor()` (`increment` → `[operand, 0]`, `arrayUnion`/`arrayRemove` → copied elements, `serverTimestamp` → `[timestampLike, Date]`, `deleteField` → `[OMIT]`) so sibling fields still receive schema transforms.
   - Non-sentinel validation errors still throw `SchemaValidationError`.
   - Restores original sentinel objects onto the validated output via `restoreSentinels()`.

> [!TIP]
> **Keep hot models fast:**
> - Prefer flat `immutableFields` (e.g., `['id', 'createdAt']`) over dot-notation entries unless nested stripping is genuinely needed.
> - Reserve `FieldValue` sentinels (`increment`, `arrayUnion`, `serverTimestamp`) for updates/concurrent counters where server-side atomicity matters — plain writes take the zero-copy validation path automatically.
> - Run `pnpm bench` after changing schemas or pipeline options (see [Testing](./testing.md)).

---

## 6. Production Query & Write Checklist

- [ ] Every collection query has a bounded `limit(N)` or uses `paginate()` / `stream()`.
- [ ] Totals, counts, and averages use `count()` / `sum()` / `average()` / `aggregate()` instead of `getAll()`.
- [ ] Multi-ID lookups use `collection.getMany(ids)` instead of `Promise.all(ids.map(id => doc(id).get()))`.
- [ ] Every `select(...)` combined with `paginate()` / `stream()` includes all `orderBy` fields in the selection.
- [ ] All composite indexes and `COLLECTION_GROUP` field overrides exist in `firestore.indexes.json` and were tested against the Emulator.
- [ ] Large `bulkCreate` workloads run on the Admin SDK (not Web SDK) to avoid extra precondition transaction reads.
- [ ] `bulk*` chunk size is tuned so payload stays well below **10 MiB**, and partial failure recovery is idempotent.
- [ ] Cold collections / high-throughput writes use random/UUID IDs and respect the **500/50/5** ramp-up rule.
- [ ] Read validation trade-offs (`validate: false` vs `validate: true`) are intentional and documented per boundary.
