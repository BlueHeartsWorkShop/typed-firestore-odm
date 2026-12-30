[한국어](./adapters.ko.md)

# Adapters

An adapter connects models to a Firestore implementation. 

Related: [Architecture](./architecture.md) · [API reference](./api.md)

<GuideDiagram variant="adapter-matrix" locale="en" />

## Admin SDK

For servers, Cloud Functions and scripts. Bypasses Security Rules.

```ts
import { initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { createAdminAdapter } from '@blueheartsworkshop/typed-firestore-odm/admin';

initializeApp();
const adapter = createAdminAdapter(getFirestore());
```

## Web modular SDK

For browsers and other client apps. Subject to Security Rules.

```ts
import { initializeApp } from 'firebase/app';
import { getFirestore } from 'firebase/firestore';
import { createWebAdapter } from '@blueheartsworkshop/typed-firestore-odm/web';

const app = initializeApp(firebaseConfig);
const adapter = createWebAdapter(getFirestore(app));
```

## Memory

For unit tests; no emulator or network. Import it from the `@blueheartsworkshop/typed-firestore-odm/memory` subpath. The root `@blueheartsworkshop/typed-firestore-odm` export remains available for compatibility.

```ts
import { createMemoryAdapter } from '@blueheartsworkshop/typed-firestore-odm/memory';
import { beforeEach, expect, it } from 'vitest';
import { User } from './models';

const adapter = createMemoryAdapter();
beforeEach(() => adapter.clear());

it('creates a user', async () => {
  await User.collection(adapter).create({ name: 'Ada', age: 36 }, 'ada');
  expect(adapter.dump().get('users/ada')).toMatchObject({ name: 'Ada' });
});
```

It is a test double, not an emulator:

- No Security Rules, index requirements or Firestore quotas and limits.
- A written `Date` is read back as a `Date`; the real SDKs return a `Timestamp`.
- The adapter rejects `undefined` values by default. Pass `{ ignoreUndefinedProperties: true }` to skip undefined properties.
- The adapter throws typed `OdmError` subclasses such as `DocumentAlreadyExistsError` and `DocumentNotFoundError`. Their `.code` is an `OdmErrorCode`.
- Query semantics are an approximation.

::: tip Optimistic Concurrency Control (OCC) in Memory Adapter
The memory adapter supports optimistic concurrency control in transactions, automatically retrying up to 5 times when concurrent modifications conflict. It also provides `dump()` and `clear()` helpers for test setup and teardown.
:::

Run integration tests against the emulator before relying on behavior.

## Comparison & Capabilities

Every adapter exposes its capabilities via `adapter.capabilities`:

```ts
export interface AdapterCapabilities {
  readonly supportsBatchCreate: boolean;
  readonly supportsServerProjection: boolean;
  readonly supportsBatchGet: boolean;
  readonly maxBatchWrites: number;
  readonly maxBatchCreateWrites?: number | undefined;
}
```

| Capability | Admin | Web | Memory |
| --- | --- | --- | --- |
| `kind` | `'admin'` | `'web'` | `'memory'` |
| Security Rules | Bypassed | Enforced | None |
| `createDocument` | Native `create` | Transaction: read, then `set` | Existence check |
| Batch | Native | `writeBatch`; transaction if it has a `create` | Atomic in-memory commit |
| Transaction writes | Sent through the SDK transaction | Buffered, applied after the callback | Buffered, applied after conflict check |
| Read after write in a transaction | SDK error | `Error` from the adapter | `Error` from the adapter |
| `create` conflict error | Firestore code `6` (`ALREADY_EXISTS`) | `DocumentAlreadyExistsError` (extends `OdmError`, `code: 'already-exists'`) | `DocumentAlreadyExistsError` (extends `OdmError`, `code: 'already-exists'`) |
| `getDocuments(paths)` | `db.getAll(...refs)` in chunks of 500 | `batchGetStrategy: 'getDoc'` by default (up to 20 parallel `getDoc` calls). With `{ batchGetStrategy: 'inQuery' }`, uses `where(documentId(), 'in', chunk)` (30 IDs per chunk, up to 20 concurrent queries). | Direct map lookup |
| `select(...fields)` | Native `query.select(...fields)` | Client-side projection after `getDocs` | Direct field projection |
| Aggregations (`count`/`sum`/`average`) | Native `query.aggregate(spec).get()` | Native `getAggregateFromServer(...)` | In-memory scan over filtered docs |
| Offline writes | — | Not for `create` | — |
| Timestamp class | Admin `Timestamp` | Web `Timestamp` | `MemoryTimestamp` |
| `supportsBatchCreate` | `true` | `false` | `true` |
| `supportsServerProjection` | `true` | `false` | `true` |
| `supportsBatchGet` | `true` | `false` (default) / `true` (`inQuery`) | `true` |
| `maxBatchWrites` | `500` | `500` | `500` |
| `maxBatchCreateWrites` | `undefined` | `20` (default) | `undefined` |

### Behavior shared by all adapters

- With several `select()` calls, the last one wins.
- An empty `select()` returns each matching document with `{}` as its data.

Memory also matches Firestore in two cases: `!= null` returns only documents where the field exists and is not `null`, and a later `startAt` / `startAfter` (or `endAt` / `endBefore`) replaces the earlier one.

### Web `create` behavior

<GuideDiagram variant="web-create-promotion" locale="en" />

The Web SDK has no `create` method, so `doc.create`, `collection.create` and any batch containing a `create` run as a transaction:

- The client needs **read** permission on the target path, not only `create`.
- Transactions require a server connection, so these calls fail offline.
- The whole batch becomes a transaction, including its `set`, `update` and `delete` writes.

Inside `runTransaction`, the Web adapter remembers whether each document read with `tx.get()` exists and does not read it again for the `create` check. The remaining `create` targets are read in parallel before any write is queued. A conflict throws `DocumentAlreadyExistsError` with `code: 'already-exists'`.

A batch can be committed only once on the Web and memory adapters.

## Observability (`OdmObserver`)

Adapters support optional runtime observability via `OdmObserver`:

```ts
export interface OdmOperationEvent {
  readonly adapter: 'admin' | 'web' | 'memory';
  readonly operation: string;
  readonly path?: string | undefined;
  readonly model?: string | undefined;
  readonly durationMs: number;
  readonly ok: boolean;
  readonly docCount?: number | undefined;
  readonly error?: unknown;
}

export interface OdmRetryEvent {
  readonly adapter: 'admin' | 'web' | 'memory';
  readonly operation: string;
  readonly attempt: number;
  readonly maxAttempts: number;
  readonly error: unknown;
  readonly path?: string | undefined;
  readonly model?: string | undefined;
}

export interface OdmObserver {
  onOperation?: ((event: OdmOperationEvent) => void) | undefined;
  onRetry?: ((event: OdmRetryEvent) => void) | undefined;
}
```

You can pass an observer when creating adapters or hook into database-level telemetry to monitor latency, operation success rates, and transaction contention retries across production environments.

## Custom adapters

Implement `FirestoreAdapter`:

```ts
interface FirestoreAdapter {
  readonly kind: 'admin' | 'web' | 'memory';
  readonly capabilities?: AdapterCapabilities | undefined;
  generateId(collectionPath?: string): string;
  getDocument(path: string): Promise<DocumentSnapshotLike>;
  getDocuments(paths: readonly string[]): Promise<DocumentSnapshotLike[]>;
  createDocument(path: string, data: Record<string, unknown>): Promise<void>;
  setDocument(path: string, data: Record<string, unknown>, options?: SetOptions): Promise<void>;
  updateDocument(path: string, data: Record<string, unknown>): Promise<void>;
  deleteDocument(path: string): Promise<void>;
  queryCollection(path: string, constraints?: readonly QueryConstraintSpec[]): Promise<DocumentSnapshotLike[]>;
  queryCollectionGroup(collectionId: string, constraints?: readonly QueryConstraintSpec[]): Promise<DocumentSnapshotLike[]>;
  aggregateCollection<TSpec extends AggregateSpec>(
    path: string,
    spec: TSpec,
    constraints?: readonly QueryConstraintSpec[],
  ): Promise<AggregateResult<TSpec>>;
  aggregateCollectionGroup<TSpec extends AggregateSpec>(
    collectionId: string,
    spec: TSpec,
    constraints?: readonly QueryConstraintSpec[],
  ): Promise<AggregateResult<TSpec>>;
  createBatch(): AdapterBatch;
  runTransaction<T>(callback: (transaction: AdapterTransaction) => T | Promise<T>): Promise<T>;
  encodeValue(value: unknown): unknown;
  nowTimestamp(): TimestampLike;
}
```

`kind` is a closed union, so a custom adapter must report one of the three values.

Contract checklist:

- Encode ODM sentinels, including nested ones, in every write and query value. Detect them with `isFieldValueSentinel` (they are symbol-branded; matching the `__odmFieldValue` string is not enough). The internal encoder is not exported.
- `createDocument` and batch or transaction `create` must fail if the document exists.
- `updateDocument` must fail if it does not, and must treat dotted keys as field paths.
- Snapshots must carry the full document `path`; `parentId` is derived from it.
- `__name__` in `where` / `orderBy` means the document ID.
- Batches must be atomic. Transactions must be atomic with all reads before writes.

A common case is wrapping an existing adapter:

```ts
import type { FirestoreAdapter } from '@blueheartsworkshop/typed-firestore-odm';

export function withWriteLog(inner: FirestoreAdapter): FirestoreAdapter {
  return {
    ...inner,
    async setDocument(path, data, options) {
      console.log('set', path);
      await inner.setDocument(path, data, options);
    },
  };
}
```

This logs only direct `set` calls, not batch or transaction writes. Use the wrapped object consistently: typed operations compare adapters by identity.

## Emulator integration tests

`tests/emulator/` runs the same suite against the Admin and Web adapters, each with Zod v4 and Valibot models.

Prerequisites: Node.js 20+, pnpm, and a Java runtime (recent `firebase-tools` releases require JDK 21 or newer).

```sh
pnpm install
pnpm test:emulator:exec
```

This runs `firebase-tools emulators:exec` through `npx` with project `demo-typed-firestore-odm`, starts Firestore on `127.0.0.1:8080` (see `firebase.json`, rules in `firestore.rules`), runs `pnpm test:emulator`, and shuts down. A `demo-` project ID needs no real Firebase project or credentials.

To keep an emulator running between test runs:

```sh
# terminal 1
npx firebase-tools emulators:start --only firestore --project demo-typed-firestore-odm
# terminal 2
pnpm test:emulator
```

`FIRESTORE_EMULATOR_HOST` defaults to `127.0.0.1:8080` in the test suite.

### CI

`.github/workflows/ci.yml` runs on pushes to `main` and on pull requests with Node.js 22, pnpm 12, and Temurin JDK 25.

```sh
pnpm install --frozen-lockfile
pnpm typecheck
pnpm build
pnpm check:release
pnpm test
pnpm test:emulator:exec
```
