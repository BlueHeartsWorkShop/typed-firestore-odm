[한국어](./transactions-and-errors.ko.md)

# Transactions, errors, and document recovery

In `@blueheartsworkshop/typed-firestore-odm` v0.6.0, choose the write API by what must commit together and whether the writes depend on a current read. Use the error catalog below to decide what to inspect before retrying or recovering a write.

Related · [API reference](./api.md) · [Adapters](./adapters.md) · [Converters](./converters.md) · [Schemas and migrations](./schemas-and-migrations.md) · [Queries and performance](./queries-and-performance.md) · [Testing](./testing.md)

## 1. Choose a write primitive

<ManualDiagram variant="tx-lifecycle" locale="en" />

| Requirement | API | Commit boundary |
| --- | --- | --- |
| Write one document | `doc.create(data)`, `doc.set(data, options?)`, `doc.update(data)`, `doc.delete()` | One document. `create` requires absence, `update` requires existence, and `set` can write either way. |
| Commit a group of writes with no read dependency | `db.batch(fn)`, or queue writes on `db.batch()` and call `commit()` | One commit, up to 500 writes on the built-in adapters. Web applies additional limits to batches containing `create`. |
| Process a larger list | `collection.bulkCreate(items, options?)`, `bulkUpdate(items, options?)`, `bulkDelete(ids, options?)` | One atomic commit per chunk. Earlier or in-flight chunks can succeed when another chunk fails. |
| Decide writes from current document values | `db.transaction(fn)` or `runTypedTransaction(adapter, fn)` | One atomic transaction. Contention can rerun the callback. |

`db` is a `Database` returned by `createDatabase(adapter, models)`. `db.batch(fn)` awaits the callback and commits if it succeeds. With no callback, `db.batch()` returns a `TypedBatch` for explicit commit. The standalone equivalents are `createTypedBatch(adapter)` and its alias `transaction.batch(adapter)`. All three built-in adapters reject a batch over 500 writes with `QueryConstraintError`.

> [!NOTE]
> The typed write pipeline applies in batches and transactions too. Create and replacement set use whole-payload validation when a schema is configured and write validation is enabled. Update and merge set can validate touched fields through `fieldSchemas`. See [Converters](./converters.md) for stage selection.

### Bulk writes and partial failure

Bulk options are `chunkSize` and `concurrency`. Chunk size defaults to the applicable adapter limit, capped at 500. `bulkCreate` also observes `maxBatchCreateWrites` when present (20 by default on Web). Concurrency defaults to 1. The methods prepare all IDs and applicable write payloads before starting commits, so a preparation error can surface directly before any chunk runs.

A chunk failure produces `PartialBulkWriteError`, even when no chunk succeeded. New chunks stop launching once a failure is observed, and in-flight chunks settle. Use `succeededIds` for confirmed successes, `failedChunks` for chunk indices, IDs and individual errors, and `skippedIds` for work that never started. Check the failure cause and reconcile ambiguous outcomes before retrying. A replay of a successful `create` can hit an existing document.

## 2. Transaction execution model

### Complete reads before writes

Admin, Web and Memory all enforce read-before-write in their adapter wrappers. A read after a queued write rejects with `OdmError` and `code: 'invalid-argument'`. Documents must share the exact adapter instance used by the transaction or batch. A mismatch throws `TypeError`.

| Typed transaction method | Result |
| --- | --- |
| `tx.get(doc, options?)` | Converted model data, or `undefined` if missing or hidden by soft delete. |
| `tx.getOrThrow(doc, options?)` | Converted model data, or `DocumentNotFoundError` for the same missing or hidden cases. |
| `tx.getMany(docs, options?)` | Parallel typed reads in input order, with `undefined` in missing or hidden positions. |
| `tx.getRaw(doc)` | Stored data as returned by the adapter, or `undefined` for a missing snapshot. |
| `tx.create(doc, data)`, `tx.set(doc, data, options?)`, `tx.update(doc, data)`, `tx.delete(doc)` | Synchronous typed write calls. The transaction commits after the callback succeeds. |
| `tx.softDelete(doc)`, `tx.restore(doc)` | Update the configured soft-delete marker. |
| `tx.archive(doc, archiveCollection?)` | Asynchronously reads the source, then queues archive creation and source deletion. |

The following transfer returns the committed balance. Its reads, including the balance check, run again if the adapter retries the transaction.

```ts
import {
  createDatabase,
  createMemoryAdapter,
  defineModel,
} from '@blueheartsworkshop/typed-firestore-odm';
import { z } from 'zod';

const accounts = defineModel({
  name: 'accounts',
  schemas: { base: z.object({ balance: z.number() }) },
});
const db = createDatabase(createMemoryAdapter(), { accounts });
const from = await db.collections.accounts.create({ balance: 25 }, 'from');
const to = await db.collections.accounts.create({ balance: 10 }, 'to');
const amount = 5;

const remaining = await db.transaction(async tx => {
  const [source, destination] = await tx.getMany([from, to]);
  if (!source || !destination) throw new Error('Transfer account is missing');
  if (source.balance < amount) throw new Error('Insufficient balance');

  const nextBalance = source.balance - amount;
  tx.update(from, { balance: nextBalance });
  tx.update(to, { balance: destination.balance + amount });
  return nextBalance;
});
```

### Retry and callback lifetime

`db.transaction(fn)` and `transaction.run(adapter, fn)` resolve to the callback value after a successful commit. Admin and Web delegate transaction retry policy to their SDKs. Memory compares the documents read against its current store and allows up to five attempts before throwing `TransactionConflictError`. Its `observer.onRetry` reports detected conflicts. Keep emails, payments and other external side effects outside the callback and run them after the transaction resolves.

> [!IMPORTANT]
> `await tx.archive(doc)` performs its own source read before queuing two writes. Complete every other read first, then call it before the first explicit write. A second `tx.archive()` call that runs after the first has queued writes will fail the read-before-write check. Keep transaction handles inside the callback.

## 3. Web `create` and batch promotion

The Web SDK adapter runs a standalone `create` through a transaction with one existence check. A batch containing any `create` promotes the **entire batch** to a transaction. A Web batch with no `create` uses the SDK's `writeBatch`.

For both promoted entry points, the shared transaction helper gathers the distinct document paths that still need existence checks and reads them in parallel with `Promise.all` before submitting any SDK writes. This includes first-touch `update` paths whose existence is unknown. In explicit typed transactions the helper reuses existence results from earlier `tx.get()` calls. It then checks queued operations in order, so a preceding write on the same path can affect the precondition of the next write.

| Check | Outcome |
| --- | --- |
| Create would target an existing document | `DocumentAlreadyExistsError` extends `OdmError`, with `code: 'already-exists'` and `operation: 'transaction.create'`. |
| Update would target a missing document in the transaction helper | `DocumentNotFoundError` with `code: 'not-found'` and `operation: 'transaction.update'`. |
| Promoted batch exceeds the number of allowed creates or distinct precondition reads | `UnsupportedOperationError`. Both counts are capped by Web's `maxBatchCreateWrites` option, a positive integer that defaults to 20. The 500-write batch ceiling also applies. |

> [!IMPORTANT]
> Web promotion needs a server connection and read access to the documents checked for existence, in addition to the permissions for the requested writes. Admin uses native create preconditions for single writes and batches. Test Web paths with the rules used by your app. See [Adapters](./adapters.md) and [Testing](./testing.md).

## 4. Error catalog and recovery

`OdmError` extends `Error`. Its constructor takes `(code, message, options?)`. Instances expose `code` and `retryable`, plus optional `operation`, `path`, `model` and `cause`. All classes in the first table are **direct** subclasses of `OdmError` and are exported from the root package.

| Direct subclass | Fixed `code` | Default `retryable` | What to inspect |
| --- | --- | --- | --- |
| `DocumentNotFoundError` | `not-found` | `false` | `path` and `id`. For typed reads, check whether a soft-deleted document was filtered. |
| `DocumentAlreadyExistsError` | `already-exists` | `false` | `path` and `id`. Check whether the existing document represents the same request. |
| `TransactionConflictError` | `transaction-conflict` | `true` | Contention on read documents. Reevaluate the whole transaction if retrying. |
| `QueryConstraintError` | `query-constraint` | `false` | Query constraints or the batch write count. |
| `InvalidPathError` | `invalid-path` | `false` | Document IDs, collection paths or field paths. |
| `PartialBulkWriteError` | `partial-bulk-write` | `false` | `succeededIds`, `failedChunks`, `errors` and `skippedIds`. |
| `PermissionDeniedError` | `permission-denied` | `false` | SDK cause, credentials and rules. |
| `QuotaExceededError` | `quota-exceeded` | `true` | SDK cause, available quota and write concurrency. |
| `UnsupportedOperationError` | `unsupported-operation` | `false` | Adapter capabilities and operation limits. |
| `MigrationError` | `migration-error` | `false` | The stored version and the configured migration steps. |
| `InvalidTransitionError` | `invalid-transition` | `false` | `field`, `from`, `to` and `allowed`. Check the model's `transitions` map. |
| `VersionConflictError` | `version-conflict` | `true` | `path`, `expected` and `actual`. Reread the document before retrying. |

### SDK normalization

At the adapter boundary, SDK failures retain their original error in `cause`. Existing ODM errors pass through. The normalizer recognizes the numeric status, lowercase SDK string and uppercase equivalent for the mappings below.

| SDK status | ODM class and code |
| --- | --- |
| `5 not-found` / `6 already-exists` | `DocumentNotFoundError` / `DocumentAlreadyExistsError`, respectively |
| `10 aborted` | `TransactionConflictError`, `transaction-conflict` |
| `7 permission-denied` / `16 unauthenticated` | `PermissionDeniedError`, `permission-denied` |
| `8 resource-exhausted` | `QuotaExceededError`, `quota-exceeded` |
| `12 unimplemented` | `UnsupportedOperationError`, `unsupported-operation` |
| `3 invalid-argument` / `9 failed-precondition` / `11 out-of-range` | Base `OdmError`, `invalid-argument`. Check `cause` for details such as an SDK index message. |
| `4 deadline-exceeded` / `14 unavailable` | Base `OdmError`, `deadline-exceeded` / `unavailable`, both marked retryable. |
| Other errors passed to the normalizer | Base `OdmError`, `internal`. |

A retryable flag classifies the failure. Before replaying a write after a timeout or connection failure, check whether it may already have committed.

### Validation and application errors

`SchemaValidationError` extends `Error` directly and exposes `issues` and `schemaName`. Core validation and argument checks can fail before an adapter call, and transaction callback errors propagate separately from SDK failures. For a corrupt legacy document, examine the validation issue paths, inspect `doc.getRaw()`, and exercise the proposed repair with normal validation enabled.

```ts
import {
  DocumentAlreadyExistsError,
  OdmError,
  SchemaValidationError,
} from '@blueheartsworkshop/typed-firestore-odm';

async function createOrReport(create: () => Promise<unknown>): Promise<void> {
  try {
    await create();
  } catch (error) {
    if (error instanceof SchemaValidationError) {
      console.error(error.schemaName, error.issues);
    } else if (error instanceof DocumentAlreadyExistsError) {
      console.error(error.code, error.path, error.id);
    } else if (error instanceof OdmError) {
      console.error(error.code, error.operation, error.cause);
    }
    throw error;
  }
}
```

## 5. Soft delete, archive, and restore

| Operation | Effect |
| --- | --- |
| `doc.softDelete()` | With `softDelete: true` or an enabled config, sets the marker to a server timestamp. The default field is `deletedAt`. |
| `doc.get({ includeDeleted: true })` / `doc.restore()` | Read a marked document with normal conversion, or clear its marker by setting it to `null`. |
| `doc.archive(archiveCollection?)` | Transactionally creates a sibling archive document with the same ID and deletes the source. An existing archive document causes a conflict. |
| `archive.get(id)`, `archive.getRaw(id)`, `archive.getAll()` | Read archive data through the raw pipeline. Use these to inspect stored data before a restore. |
| `archive.restore(id, targetCollection, options?)` | Reads the archive, writes the live target, and deletes the archive in one transaction. Resolves to the restored document reference. |
| `archive.purge(id)` | Physically deletes the archive document at that ID. |

The default archive collection name is `archived_<model.name>`. Set `archiveCollectionName` or its alias `archive` to customize it. The explicit `archiveCollectionName` takes precedence. For subcollections, the default archive is a sibling under the same parent document. Archive and restore move only the selected document. Handle descendant documents separately.

```ts
import {
  createDatabase,
  createMemoryAdapter,
  defineModel,
} from '@blueheartsworkshop/typed-firestore-odm';
import { z } from 'zod';

const users = defineModel({
  name: 'users',
  schemas: { base: z.object({ name: z.string() }) },
  softDelete: true,
});
const db = createDatabase(createMemoryAdapter(), { users });
const live = db.collections.users;
const archive = db.archives.users;
const ada = await live.create({ name: 'Ada' }, 'ada');

await ada.softDelete();
const hiddenUser = await ada.get({ includeDeleted: true });
await ada.restore();

await ada.archive();
const storedArchive = await archive.getRaw(ada.id);
const restored = await archive.restore(ada.id, live);
```

> [!WARNING]
> Archive restore defaults to `{ migrate: true, validate: true, conflict: 'fail' }`. A live document with the same ID causes `DocumentAlreadyExistsError` and leaves the archive available. Choosing `conflict: 'overwrite'` replaces the live document and consumes the archive on successful commit. Use the same adapter instance for source and target, and inspect the archived data before selecting overwrite.
