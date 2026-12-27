[한국어](./transactions-and-errors.ko.md)

# Transactions, Error Catalog & Soft Delete Manual

Operational manual for atomic writes, Web vs Admin transaction semantics, complete error recovery playbooks, and `ArchiveCollection` soft-delete procedures in `typed-firestore-odm`.

Related: [API reference](./api.md) · [Adapters](./adapters.md) · [Converters](./converters.md) · [Schemas & migrations](./schemas-and-migrations.md) · [Queries & performance](./queries-and-performance.md) · [Testing](./testing.md)

---

## 1. Write primitive decision matrix

Choose the narrowest write mechanism that satisfies your atomicity and scale requirements.

| Primitive | Scope & atomicity | Max ops | Reads inside | Conflict retry | Schema validation |
| --- | --- | --- | --- | --- | --- |
| `doc.create / set / update / delete` | Single document (atomic) | 1 | No | No (single write) | `create` & non-merge `set` only |
| `createTypedBatch(adapter)` / `transaction.batch(adapter)` | Multi-doc, **all-or-nothing** | **500** writes | No | No (except Web batch w/ `create` runs as transaction) | `create` & non-merge `set` only |
| `collection.bulkCreate / bulkUpdate / bulkDelete` | **Atomic per chunk** (`1..500`); **non-atomic across chunks** | Unlimited | No | No | `bulkCreate` only (`bulkUpdate` / `bulkDelete` skip) |
| `runTypedTransaction(adapter, fn)` / `transaction.run(adapter, fn)` | Multi-doc read-modify-write, **all-or-nothing** | **500** writes (Firestore limit) | Yes (`tx.get`, `tx.getRaw`) | **Yes** (Admin/Web SDK automatic; Memory up to 5 attempts) | `tx.create` & non-merge `tx.set` only |

> [!NOTE]
> All `Document`s passed into a `TypedTransaction` or `TypedBatch` must share the **same adapter instance** (`reference.adapter === this.adapter`), otherwise `TypeError: Document and operation must use the same adapter` is thrown synchronously.

---

## 2. Transaction execution model

### Strict read-before-write rule

Firestore mandates that **all reads in a transaction execute before the first write**.

- **Admin adapter:** Enforced by the `firebase-admin` SDK immediately when `tx.get()` runs after a write.
- **Web adapter:** `runTransaction` buffers writes in memory and explicitly checks `if (writes.length > 0) throw new Error('Transaction reads must precede writes')` before forwarding reads to the SDK. Writes are then applied via `applyTransactionWrites()` **after** your callback resolves.
- **Memory adapter:** Enforces the same guard (`if (writes.length > 0) throw new Error('Transaction reads must precede writes')`), checks that every read path is unchanged against the snapshot taken at attempt start, and retries up to **5 attempts** before throwing `Error('Transaction conflicted with concurrent writes')`.

```ts
import { runTypedTransaction, DocumentNotFoundError, increment } from '@blueheartsworkshop/typed-firestore-odm';

// CORRECT: all reads finish before any writes are queued.
await runTypedTransaction(adapter, async tx => {
  const fromDoc = accounts.doc(fromId);
  const toDoc = accounts.doc(toId);

  const [from, to] = await Promise.all([tx.get(fromDoc), tx.get(toDoc)]);
  if (!from) throw new DocumentNotFoundError(fromDoc.path, fromId);
  if (!to) throw new DocumentNotFoundError(toDoc.path, toId);
  if (from.balance < amount) throw new Error('Insufficient balance');

  tx.update(fromDoc, { balance: increment(-amount) });
  tx.update(toDoc, { balance: increment(amount) });
});
```

```ts
// WRONG: read after write throws immediately on all adapters.
await runTypedTransaction(adapter, async tx => {
  const from = await tx.get(fromDoc);
  tx.update(fromDoc, { balance: (from?.balance ?? 0) - amount }); // first write
  const to = await tx.get(toDoc); // ❌ Transaction reads must precede writes
});
```

### Automatic retries & callback purity

On contention (another client modifies any document read inside the transaction before commit), Firestore **re-runs the entire callback** from the top.

Therefore, every transaction callback **MUST be pure, idempotent, and side-effect-free**:

- **NEVER** send emails, push notifications, webhooks, or external HTTP requests inside `runTypedTransaction`.
- **NEVER** mutate outer-scope arrays, counters, or caches (`let charged = 0; charged += ...` will double-count on retry!).
- **DO** compute and **return** an outcome value from `runTypedTransaction`, then trigger external side effects **after** the transaction promise resolves.
- **DO** note that `tx.create()` / `tx.set()` / `tx.update()` / `tx.delete()` are synchronous queueing calls in `TypedTransaction`; only `tx.get()`, `tx.getRaw()`, and `tx.archive()` are `async`.

```ts
const receipt = await runTypedTransaction(adapter, async tx => {
  const order = await tx.get(orderDoc);
  if (!order) throw new DocumentNotFoundError(orderDoc.path, orderDoc.id);
  if (order.status === 'paid') return { alreadyPaid: true, email: order.customerEmail };

  tx.update(orderDoc, { status: 'paid' });
  return { alreadyPaid: false, email: order.customerEmail };
});

// Side effects run ONLY once, after the transaction commits.
if (!receipt.alreadyPaid) {
  await sendReceiptEmail(receipt.email);
}
```

### `tx.archive()` inside a transaction

`tx.archive(doc, archiveCollection?)` reads `doc` with `getRaw()`, verifies it exists (throwing `DocumentNotFoundError` if missing), emits `tx.create(target.path, writeData(doc, 'archive', data))`, and deletes `doc`.

> [!WARNING]
> Because `tx.archive()` performs a **read** (`this.getRaw(doc)`), you must call `tx.archive()` **before** any `tx.create`, `tx.set`, `tx.update`, or `tx.delete` in the same transaction.

---

## 3. Web SDK `create` & batch-with-`create` internals

The Firebase Web modular SDK (`firebase/firestore`) has **no native `.create()` precondition**. To preserve create-if-absent semantics, `createWebAdapter` converts `create` operations into transactions (`src/adapters/web.ts`).

### Execution flow

```mermaid
flowchart LR
  A["doc.create() / collection.create()"] --> B["runTransaction(db, ...)"]
  C["batch.commit() with >= 1 create"] --> B
  D["batch.commit() with NO create"] --> E["Native writeBatch(db).commit()"]
  B --> F["applyTransactionWrites: sequential precondition reads"]
  F --> G{"exists.get(path) ?? (await tx.get(ref)).exists()"}
  G -- true --> H["Throw Error('Document already exists: <path>')"]
  G -- false --> I["Mark exists.set(path, true)"]
  I --> J["Apply all writes via transaction.set/update/delete"]
```

### Key behavioral differences: Web SDK vs Admin SDK

| Aspect | Admin SDK (`createAdminAdapter`) | Web SDK (`createWebAdapter`) |
| --- | --- | --- |
| Single `create()` | Native `ref.create(data)` (single RPC write, server-side precondition) | Wrapped in `runTransaction`: 1 `tx.get` read + 1 `tx.set` write |
| Batch with **no** `create` | Native `db.batch().commit()` | Native `writeBatch(db).commit()` |
| Batch with **any** `create` | Native `db.batch().commit()` | Entire batch promoted to `runTransaction`: **1 sequential `tx.get` per `create`** before any writes |
| Security Rules requirement | Bypassed | Caller needs **`read` AND `create`** permission on every `create` path |
| Offline persistence | N/A (server) | **Fails offline** (transactions require server round-trip) |
| Billing impact for `bulkCreate(500)` | 500 writes | **500 reads + 500 writes** (and sequential read latency!) |
| Error thrown when doc exists | Firestore SDK error (code `6`, `ALREADY_EXISTS`) | Plain `Error: Document already exists: <path>` (no `.code`!) |
| Contention & limits | Batch limit 500 writes | Transaction limit 500 writes; concurrent writes to touched docs cause retries |
| Multiple `commit()` on same batch | Handled by Admin SDK | Throws `Error: Batch has already been committed` |

### Practical consequences for Web apps

1. **Duplicate `create` inside one batch:** `applyTransactionWrites` tracks an in-memory `exists` map. Creating the same path twice, or `set`-ing then `create`-ing the same path in one batch, throws `Error: Document already exists: <path>`. Deleting then creating the same path works because `delete` sets `exists.set(ref.path, false)`.
2. **Avoid large `bulkCreate()` from browser clients:** A 500-item `bulkCreate()` executes 500 sequential `transaction.get()` calls inside one transaction, which can hit timeouts or contention under load. Use smaller `chunkSize` (e.g., `20–50`) or move bulk creation to an Admin SDK backend.
3. **Never check `err.code === 'already-exists'` blindly across adapters:** On the Web adapter, existence conflicts throw a plain `Error` with message `Document already exists: <path>`. Check both if shared code runs in both runtimes.

---

## 4. Complete error catalog & recovery playbook

### A. `typed-firestore-odm` errors

| Error class | Properties | Exact message pattern(s) | Trigger condition | Recovery / remediation |
| --- | --- | --- | --- | --- |
| `SchemaValidationError` | `.name = 'SchemaValidationError'`, `.issues: readonly StandardSchemaV1.Issue[]`, `.schemaName?: string` | `issues.map(i => i.message).join('; ') \|\| 'Schema validation failed'` | Read (`get` / `query().get` / `first` / `paginate` / `stream`) or write (`create` / non-merge `set`) fails Standard Schema validation | Inspect `err.issues` (see recovery pattern below). For corrupt legacy reads, fetch with `doc.getRaw()` or `doc.get({ validate: false })`, repair via `doc.update()`, and add a `readFilter`. |
| `DocumentNotFoundError` | `.name = 'DocumentNotFoundError'`, `.path: string`, `.id: string` | `Document not found: ${path}` | `doc.getOrThrow()`, `tx.archive(doc)`, or `archive.restore(id, target)` when the source document does not exist | Use `doc.get()` when absence is a normal branch (`undefined`). Use `doc.getOrThrow()` when absence is exceptional (map to HTTP `404`). Before `archive()`/`restore()`, confirm the doc wasn't already archived or purged. |
| `TypeError` | Standard `TypeError` | `Invalid Firestore document path: ${path}` | `new Document(model, adapter, path)` receives an empty path or odd number of path segments | Pass an even-segment path (`collection/docId`). Prefer `collection.doc(id)` instead of constructing `Document` directly. |
| `TypeError` | Standard `TypeError` | `${label} must be a single Firestore path segment` | `doc(id)`, `getMany(ids)`, `Model` `name`, or `archiveCollectionName` is `""` or contains `'/'` | Sanitize/validate IDs before passing them; disallow empty strings and slashes. |
| `TypeError` | Standard `TypeError` | `Unknown subcollection: ${key}` | `doc.subcollection(key)` called with a key not defined as an own property of `model.subcollections` | Register the subcollection model in `defineModel({ subcollections: { ... } })`. |
| `TypeError` | Standard `TypeError` | `A Firestore document schema must return an object` | Schema `validate()` returns a primitive, array, `null`, or non-plain class instance | Ensure root schema returns a plain object (`z.object(...)`, `v.object(...)`). |
| `TypeError` | Standard `TypeError` | `Document and operation must use the same adapter` | Mixing a `Document` created with Adapter A inside a `TypedTransaction`/`TypedBatch` bound to Adapter B | Keep one shared adapter instance per request/test scope. |
| `TypeError` | Standard `TypeError` | `Archive and target collections must use the same adapter` | `archive.restore(id, targetCollection)` with mismatched adapters | Use collections derived from the same adapter. |
| `TypeError` | Standard `TypeError` | `Document and archive paths must differ` / `Archive and target paths must differ` | Archiving or restoring a document onto its own path | Ensure `archiveCollectionName` differs from the collection `name`. |
| `RangeError` | Standard `RangeError` | `pageSize must be an integer >= 1` | `paginate({ pageSize })` or `stream({ pageSize })` with `0`, negative, float, or `NaN` | Clamp/validate user-supplied page sizes as integers `>= 1`. |
| `RangeError` | Standard `RangeError` | `chunkSize must be an integer between 1 and 500` | `bulkCreate` / `bulkUpdate` / `bulkDelete` with `chunkSize < 1`, `> 500`, or non-integer | Clamp `chunkSize` to `1..500` (default `500`). |
| `RangeError` | Standard `RangeError` | `concurrency must be an integer >= 1` | `bulkCreate` / `bulkUpdate` / `bulkDelete` with `concurrency < 1` or non-integer | Set `concurrency` to an integer `>= 1` (default `1`). |
| `Error` | Plain `Error` | `Schema validation is asynchronous. Use safeValidateSchemaAsync` | Model schema contains an `async` refinement/transform | Make model schemas synchronous; run async checks before entering `create`/`set`. |
| `Error` | Plain `Error` | `Document already exists: ${path}` | **Web / Memory adapter** `create` (or batch containing `create`) on an existing document | Switch to `update()` / `set(..., { merge: true })`, or handle idempotent creation cleanly. |
| `Error` | Plain `Error` | `Transaction reads must precede writes` | **Web / Memory adapter** `tx.get()` / `tx.getRaw()` / `tx.archive()` called after a write | Move all reads and `tx.archive()` calls above all writes in the callback. |
| `Error` | Plain `Error` | `Batch has already been committed` | **Web / Memory adapter** reusing a `TypedBatch` after `commit()` | Call `createTypedBatch(adapter)` to allocate a fresh batch. |
| `Error` | Plain `Error` | `Transaction conflicted with concurrent writes` | **Memory adapter** exceeded 5 retry attempts | Check test concurrency logic; verify no external loop continuously mutates the same doc. |
| `Error` | Plain `Error` | `Document does not exist: ${path}` / `Missing merge field: ${field}` / `Invalid field path: ${field}` | **Memory adapter** write preconditions or malformed field path | Match real Firestore behavior; ensure doc exists before `update` and `mergeFields` keys exist on data. |

#### Inspecting `SchemaValidationError` & repairing corrupt legacy docs

```ts
import { Document, DocumentNotFoundError, SchemaValidationError } from '@blueheartsworkshop/typed-firestore-odm';
import type { User } from './models';

function formatIssues(error: SchemaValidationError): string[] {
  return error.issues.map(issue => {
    const path = issue.path
      ?.map(segment => (typeof segment === 'object' ? String(segment.key) : String(segment)))
      .join('.') || '<root>';
    return `${path}: ${issue.message}`;
  });
}

// Quarantine / inspect corrupt document without crashing the pipeline
async function safeLoadOrRepair(doc: Document<typeof User>) {
  try {
    return await doc.getOrThrow();
  } catch (error) {
    if (error instanceof DocumentNotFoundError) {
      return undefined; // HTTP 404 or expected absence
    }
    if (error instanceof SchemaValidationError) {
      console.error('Validation failed:', formatIssues(error));
      // Escape hatch #1: raw unvalidated snapshot (no id injection, no readFilters)
      const raw = await doc.getRaw();
      // Escape hatch #2: read with id + readFilters, skipping final schema validation
      const unvalidated = await doc.get({ validate: false });
      return { corrupt: true, raw, unvalidated, issues: formatIssues(error) };
    }
    throw error;
  }
}
```

### B. Firestore SDK errors (Admin & Web)

Admin SDK surfaces numeric gRPC codes (`.code: number`); Web SDK surfaces kebab-case strings (`.code: string`).

| Condition | Admin `.code` | Web `.code` | Root cause | Retry? | Concrete remediation |
| --- | --- | --- | --- | --- | --- |
| Already exists | `6` (`ALREADY_EXISTS`) | `'already-exists'` *(Web `create` throws plain `Error` instead)* | `create()` targeted an existing document ID | No | Generate a new ID, treat as idempotent success, or use `update()`/`set(..., { merge: true })`. |
| Not found | `5` (`NOT_FOUND`) | `'not-found'` | `update()` targeted a missing document | No | Check existence first or use `set(..., { merge: true })` / transaction. |
| Aborted | `10` (`ABORTED`) | `'aborted'` | Transaction write contention exceeded SDK retries | **Yes** (jittered exponential backoff) | Reduce hot-document contention (sharded counters), keep transactions short, retry whole operation. |
| Deadline exceeded | `4` (`DEADLINE_EXCEEDED`) | `'deadline-exceeded'` | RPC timed out (large batch/query or transient network issue) | **Yes** (bounded backoff; ensure idempotency) | Lower `chunkSize` / `pageSize`; avoid large sequential Web `bulkCreate` transactions. |
| Failed precondition | `9` (`FAILED_PRECONDITION`) | `'failed-precondition'` | Missing composite index, read-after-write, or invalid query constraint | **No** | Follow the index-creation URL in the error message and deploy `firestore.indexes.json`; check read-before-write order. |
| Resource exhausted | `8` (`RESOURCE_EXHAUSTED`) | `'resource-exhausted'` | Quota exceeded, >1 write/sec sustained on a single doc, or oversized batch | **Yes** (long backoff) | Reduce `concurrency`, spread writes across documents, batch off-peak backfills, or request quota increase. |
| Permission denied | `7` (`PERMISSION_DENIED`) | `'permission-denied'` | Security Rules rejected operation (remember Web `create` also needs `read`!) or IAM role missing | **No** | Verify Firestore Security Rules (including `allow read` for Web `create`) and service account IAM roles. |

---

## 5. Soft delete (`ArchiveCollection`) operational manual

`typed-firestore-odm` provides built-in soft-delete archiving via `ArchiveCollection`.

### Sibling collection naming

By default, every model computes `archiveCollectionName = \`archived_${model.name}\`` (override via `defineModel({ archiveCollectionName: '...' })`).

`doc.archiveCollection()` and `collection.archiveCollection()` place the archive as a **sibling** of the source collection (`siblingCollectionPath`):

| Source collection path | Default archive collection path |
| --- | --- |
| `users` | `archived_users` |
| `orgs/org-1/projects` | `orgs/org-1/archived_projects` |
| `orgs/org-1/projects/p-1/tasks` | `orgs/org-1/projects/p-1/archived_tasks` |

Calling `model.archiveCollection(adapter, customPath)` lets you explicitly specify a different path (for example, a top-level archive collection). Both `name` and `archiveCollectionName` must be single path segments (no `/`).

### Archive, read, restore, purge mechanics

```ts
const users = User.collection(adapter);
const archivedUsers = users.archiveCollection();

// 1. Archive (atomic transaction: readRaw -> create in archive -> delete source)
await users.doc('ada').archive();
// Equivalent inside a transaction (call BEFORE writes!):
await runTypedTransaction(adapter, async tx => {
  await tx.archive(users.doc('ada'));
});

// 2. Read archived documents (ALWAYS raw: NO validation, NO id injection, NO readFilters)
const archived = await archivedUsers.get('ada'); // Record<string, unknown> & { archivedAt?: TimestampLike }
const allArchived = await archivedUsers.getAll();

// 3. Restore (atomic transaction: readRaw from archive -> create in target -> delete archive)
const restoredDoc = await archivedUsers.restore('ada', users);

// 4. Permanent hard delete (irreversible!)
await archivedUsers.purge('ada');
```

| Method | Atomicity | Removes | Adds | Validated? |
| --- | --- | --- | --- | --- |
| `doc.archive()` / `tx.archive()` | Atomic transaction (`create` in archive + `delete` source) | `id` | `archivedAt`, `updatedAt` (preserves `createdAt` & `parentalId`) | No |
| `archive.get(id)` / `archive.getAll()` | Single read / query | — | — | **No** (returns raw stored data; `id` is **not** injected) |
| `archive.restore(id, targetCol)` | Atomic transaction (`create` in target + `delete` archive) | `id`, `archivedAt` | `updatedAt` (preserves `createdAt`) | **No** (`parentalId` is **NOT** recomputed!) |
| `archive.purge(id)` | Single `delete()` | Entire document | — | No |

> [!CAUTION]
> **ORPHAN SUBCOLLECTION WARNING:** Firestore does **NOT** cascade-delete, move, or archive subcollections!
> When you call `users.doc('ada').archive()` (or `delete()` / `purge()`):
> - `users/ada` is moved to `archived_users/ada`.
> - **`users/ada/posts/*` remains untouched at `users/ada/posts/*`** as orphaned subcollections beneath a non-existent parent document.
> - `archive.restore('ada', users)` restores `users/ada`, which reconnects the untouched subcollections if restored to the **exact same path**, **NOT** if restored into a different parent!
> - If you call `archivedUsers.purge('ada')`, `users/ada/posts/*` stays billed and reachable in Firestore forever unless you explicitly delete subcollections recursively (e.g., `firebase-admin`'s `db.recursiveDelete(docRef)`).

### Archive & restore operational checklists

#### Pre-archive checklist
- [ ] Verify whether the model has subcollections (`model.subcollections`). Decide whether to keep them dormant for same-path restore, recursively archive them, or delete them.
- [ ] Confirm Security Rules allow **both** `read` + `delete` on source and `read` + `create` on the archive collection (required for Web SDK `tx.archive()`).
- [ ] In a multi-step `runTypedTransaction`, call `tx.archive(doc)` **before** any write calls.
- [ ] Confirm `archiveCollectionName` differs from `model.name`.

#### Pre-restore checklist
- [ ] Verify the target document ID does **not** already exist in the target collection (`restore()` uses `tx.create()` and fails if the ID is occupied).
- [ ] Confirm you are restoring into the **same parent collection** if subcollections exist or if `parentalId` matters (`toFirestoreRestore` does **not** recompute `parentalId`).
- [ ] Remember that `restore()` skips schema validation: if the model schema evolved while the doc was archived, immediately run a read with `restoredDoc.get()` (relying on `readFilters` lazy migration) or apply a migration `update()` right after restoring.
- [ ] Verify `updatedAt` and `archivedAt` expectations in downstream audit logs (`archivedAt` is stripped on restore; `createdAt` is preserved).

#### Permanent purge checklist (GDPR / retention jobs)
- [ ] Recursively delete or anonymize all subcollections under the original document path **before** purging the archive record.
- [ ] Retain minimal audit metadata (ticket ID, timestamp, operator) outside the purged collection if required by compliance.
- [ ] Prefer chunked Admin SDK scripts with `recursiveDelete` for large retention sweeps rather than client-side `purge()` loops.
