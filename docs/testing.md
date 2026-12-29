[한국어](./testing.ko.md)

# Testing

A production verification guide covering unit testing with `createMemoryAdapter()`, dual-SDK Firestore Emulator integration testing, `vitest bench` regression tracking, and pre-release checks.

Related: [API reference](./api.md) · [Adapters](./adapters.md) · [Converters](./converters.md) · [Schemas and migrations](./schemas-and-migrations.md) · [Transactions and errors](./transactions-and-errors.md) · [Queries and performance](./queries-and-performance.md)

---

## 1. Adapter Verification Matrix (`MemoryAdapter` vs `Firestore Emulator / Production`)

`createMemoryAdapter()` (`src/adapters/memory.ts`) is a fast, deterministic test double for unit tests. It is **not** a Firestore emulator replacement. Use this matrix to verify every critical behavior at the right layer.

| Capability / Behavior | `MemoryAdapter` (`tests/unit`) | `Firestore Emulator` (`tests/emulator`) | Production Firestore |
| --- | --- | --- | --- |
| Schema validation (`create`, non-merge `set`, `get`) | **Exact** | **Exact** | **Exact** |
| Converter pipeline (6 modes + `toFirestoreRestore`) | **Exact** | **Exact** | **Exact** |
| Field protection (`id`, `immutableFields`, `ignoreAttributesAtUpdate`, nested paths) | **Exact** | **Exact** | **Exact** |
| FieldValue sentinels (`serverTimestamp`, `increment`, `arrayUnion`, `arrayRemove`, `deleteField`) | **Simulated** (`MemoryTimestamp`, array comparison) | **Exact** (real SDK encoding & server resolution) | **Exact** |
| Query filters, sorting, `limit` / `limitToLast`, cursors (`startAt`/`startAfter`/`endAt`/`endBefore`) | **Approximation** (`valueRank` ordering, auto-appends inequality fields) | **Exact** (except some multi-field index enforcement differences) | **Exact** |
| `getMany(ids)` ordering, duplicates, missing docs (`undefined`) | **Exact** (`Map` lookup) | **Exact** (`Admin getAll` & `Web in-chunk 30`) | **Exact** |
| `count()` / `sum()` / `average()` / `aggregate()` | **Simulated** (scans filtered in-memory docs, finite numbers only) | **Exact** (server-side aggregation RPCs) | **Exact** |
| `select(...fields)` projection & default `validate: false` | **Exact** (`projectFields` + `resolveReadOptions`) | **Exact** (Admin native vs Web client projection) | **Exact** |
| `paginate()` & `stream()` (`__name__` as `id` vs `path`) | **Exact** | **Exact** | **Exact** |
| `bulkCreate` / `bulkUpdate` / `bulkDelete` chunking & `RangeError` bounds | **Exact** | **Exact** (including Web `bulkCreate` transaction path) | **Exact** |
| Transaction read-before-write enforcement | **Exact** (throws `Error('Transaction reads must precede writes')`) | **Exact** (SDK error on Admin; adapter error on Web) | **Exact** |
| Transaction conflict detection & retry | **Simulated** (max **5** attempts via snapshot reference equality) | **Real** backend contention & retries | **Real** distributed contention |
| Firestore **Security Rules** | **NOT tested** | **Tested** (when non-open rules are loaded) | **Enforced** |
| **Composite index** & `COLLECTION_GROUP` index errors | **NOT tested** | **Partially tested** *(emulator auto-executes many queries without `firestore.indexes.json`!)* | **Strictly enforced** (`FAILED_PRECONDITION`) |
| `in` / `array-contains-any` limit of 30, `not-in` limit of 10 | **NOT enforced** | **Exact** | **Enforced** |
| **`Timestamp` vs `Date` return type** | `Date` stays **`Date`**; `serverTimestamp()` returns `MemoryTimestamp` | Real Admin/Web `Timestamp` | Real Admin/Web `Timestamp` |
| **`undefined` property rejection** | **NOT rejected** | **Rejected** (unless `ignoreUndefinedProperties`) | **Rejected** |
| **SDK error codes** (`5`/`6` on Admin, `'not-found'`/`'already-exists'` on Web) | Plain `Error` (no `.code`) | Real SDK error codes | Real SDK error codes |
| **1 MiB document size limit** | **NOT enforced** | **Enforced** | **Enforced** |
| **10 MiB batch / transaction payload limit** | **NOT enforced** | **Enforced** | **Enforced** |
| **500-write batch limit** (direct adapter batch) | **NOT enforced** (`Collection.bulk*` enforces `chunkSize <= 500`) | **Enforced** | **Enforced** |

> [!CAUTION]
> **Two gaps even the Emulator misses:**
> 1. The local Firestore Emulator does **not** strictly reject every missing composite index or `COLLECTION_GROUP` index override the way Production does. Always validate `firestore.indexes.json` against a staging Firebase project before shipping new query shapes.
> 2. This repository's default `firestore.rules` permits all reads and writes for demo testing only (`allow read, write: if true;`). Do **not** deploy it to production; write dedicated Security Rules tests in your own app repository.

---

## 2. Unit Testing Patterns with `createMemoryAdapter()`

Unit tests live in `tests/unit/` and run with `pnpm test` (`vitest run tests/unit`) — zero JVM, network, or emulator startup required.

### Per-Test Adapter Isolation

Create a fresh adapter per test or clear it in `beforeEach`. `adapter.dump()` returns a **deep-cloned `Map<string, DocumentData>`**, so mutating the returned map or its nested objects never leaks back into the adapter's internal store.

```ts
import { beforeEach, describe, expect, it } from 'vitest';
import { createMemoryAdapter } from '@blueheartsworkshop/typed-firestore-odm';
import type { MemoryAdapter } from '@blueheartsworkshop/typed-firestore-odm';
import { User } from './models';

describe('User service', () => {
  let adapter: MemoryAdapter;

  beforeEach(() => {
    adapter = createMemoryAdapter();
  });

  it('creates a user without leaking state between tests', async () => {
    const users = User.collection(adapter);
    const doc = await users.create({ name: 'Ada', role: 'admin' }, 'ada');
    expect(doc.id).toBe('ada');
    expect(adapter.dump().get('users/ada')).toMatchObject({ name: 'Ada', role: 'admin' });
  });
});
```

### Deterministic Time and Document IDs

`MemoryTimestamp.now()` delegates to `Date.now()`, and `generateId()` generates a 20-character alphanumeric ID via `globalThis.crypto.getRandomValues()` (`src/adapters/memory.ts`). Control both deterministically in unit tests:

```ts
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createMemoryAdapter } from '@blueheartsworkshop/typed-firestore-odm';
import { Order } from './models';

describe('deterministic timestamps and IDs', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('records predictable timestamps and sequential IDs', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-27T00:00:00.000Z'));

    const adapter = createMemoryAdapter();
    let seq = 0;
    vi.spyOn(adapter, 'generateId').mockImplementation(() => `order-${++seq}`);

    const order = await Order.collection(adapter).create({ total: 42 });
    expect(order.id).toBe('order-1');
    const raw = await order.getRaw();
    expect((raw?.createdAt as { toMillis(): number }).toMillis()).toBe(Date.parse('2026-12-27T00:00:00.000Z'));
  });
});
```

### Testing `SchemaValidationError`

Seed corrupted or legacy documents directly via `adapter.setDocument()` to bypass `ConverterPipeline` write validation, then assert `SchemaValidationError` and inspect `.issues`:

```ts
import { expect, it } from 'vitest';
import { createMemoryAdapter, SchemaValidationError } from '@blueheartsworkshop/typed-firestore-odm';
import { User } from './models';

it('throws SchemaValidationError with structured issues on corrupt stored data', async () => {
  const adapter = createMemoryAdapter();
  await adapter.setDocument('users/corrupt', { name: '', score: -5 });

  await expect(User.collection(adapter).doc('corrupt').get()).rejects.toThrow(SchemaValidationError);

  try {
    await User.collection(adapter).doc('corrupt').get();
  } catch (error) {
    expect(error).toBeInstanceOf(SchemaValidationError);
    expect((error as SchemaValidationError).issues.length).toBeGreaterThan(0);
  }
});
```

### Testing `readFilters` & Lazy Migrations

Seed the old schema shape directly through the adapter, verify `get()` returns the upgraded v2 shape, and verify `getRaw()` confirms the stored document remains untouched until explicitly written back:

```ts
import { expect, it } from 'vitest';
import { z } from 'zod/v4';
import { createMemoryAdapter, defineModel } from '@blueheartsworkshop/typed-firestore-odm';

const User = defineModel({
  name: 'users',
  schemas: {
    base: z.object({
      id: z.string(),
      fullName: z.string(),
      schemaVersion: z.literal(2),
    }),
  },
  readFilters: [
    data => {
      if (data.schemaVersion === 2) return data;
      return {
        ...data,
        fullName: `${String(data.firstName ?? '')} ${String(data.lastName ?? '')}`.trim(),
        schemaVersion: 2,
      };
    },
  ],
});

it('upgrades legacy v1 documents lazily on read without mutating storage', async () => {
  const adapter = createMemoryAdapter();
  await adapter.setDocument('users/legacy', { firstName: 'Ada', lastName: 'Lovelace' });

  await expect(User.collection(adapter).doc('legacy').get()).resolves.toEqual({
    id: 'legacy',
    fullName: 'Ada Lovelace',
    schemaVersion: 2,
  });
  await expect(User.collection(adapter).doc('legacy').getRaw()).resolves.toEqual({
    firstName: 'Ada',
    lastName: 'Lovelace',
  });
});
```

### Testing `ArchiveCollection` & Transactions

```ts
import { expect, it } from 'vitest';
import { createMemoryAdapter, DocumentNotFoundError, transaction } from '@blueheartsworkshop/typed-firestore-odm';
import { User } from './models';

it('archives, restores, and purges documents atomically', async () => {
  const adapter = createMemoryAdapter();
  const users = User.collection(adapter);
  const archive = users.archiveCollection(); // sibling collection: archived_users

  const ada = await users.create({ name: 'Ada', score: 10 }, 'ada');
  await ada.archive(archive);

  await expect(ada.get()).resolves.toBeUndefined();
  await expect(archive.get('ada')).resolves.toMatchObject({ name: 'Ada', score: 10 });

  const restored = await archive.restore('ada', users);
  expect(restored.path).toBe('users/ada');
  await expect(archive.get('ada')).resolves.toBeUndefined();

  await expect(archive.restore('missing', users)).rejects.toBeInstanceOf(DocumentNotFoundError);
});

it('enforces read-before-write inside transactions', async () => {
  const adapter = createMemoryAdapter();
  const users = User.collection(adapter);
  const a = await users.create({ name: 'A', score: 1 }, 'a');
  const b = await users.create({ name: 'B', score: 2 }, 'b');

  await expect(
    transaction.run(adapter, async tx => {
      tx.update(a, { score: 10 });
      await tx.get(b); // Forbidden after write!
    }),
  ).rejects.toThrow('Transaction reads must precede writes');
});
```

### Regression Recipe: Legacy Document + `increment()`

Firestore overwrites a non-numeric existing value with the `increment()` operand instead of failing. Seed the legacy shape and prove the difference between unvalidated and validated paths:

```ts
import { createMemoryAdapter, increment, SchemaValidationError } from '@blueheartsworkshop/typed-firestore-odm';

it('detects a silent reset of a legacy string counter', async () => {
  const resets: NonNumericIncrementInfo[] = [];
  const adapter = createMemoryAdapter({ onNonNumericIncrement: info => resets.push(info) });
  const users = User.collection(adapter);

  // Seed raw legacy data that the schema would reject.
  await adapter.setDocument('users/ada', { profile: { visits: '42' } });

  // Reads: validate:false hides the corruption, validate:true surfaces it.
  await expect(users.doc('ada').get({ validate: false })).resolves.toMatchObject({ profile: { visits: '42' } });
  await expect(users.doc('ada').get({ validate: true })).rejects.toBeInstanceOf(SchemaValidationError);

  // Without fieldSchemas this succeeds and Firestore semantics replace '42' with 1.
  await users.doc('ada').update({ 'profile.visits': increment(1) });
  expect(adapter.dump().get('users/ada')).toMatchObject({ profile: { visits: 1 } });
  expect(resets).toEqual([{ path: 'users/ada', field: 'profile.visits', previous: '42', operand: 1 }]);
});
```

- `onNonNumericIncrement` receives `{ path, field, previous, operand }`. The write still follows Firestore semantics (the operand replaces the value); the hook only surfaces it. It is not called for missing fields.
- With `fieldSchemas: { 'profile.visits': z.number() }` the same `update()` still passes (the sentinel is valid for a number field), because the stored value is not read. Keep the hook in tests to catch legacy data, and keep read-side validation on for the migration window.

### Subtleties of `MemoryAdapter` Query Semantics

Keep these implementation details (`src/adapters/memory.ts`) in mind when debugging unit tests:
- **`valueRank` cross-type ordering:** `undefined (-1) < null (0) < boolean (1) < number (2) < Date/Timestamp (3) < string (4) < Uint8Array (5) < Array (6) < Map (7)`. `NaN` sorts before all finite numbers.
- **Cursor arity check:** Passing more cursor values than `Math.max(explicitOrder.length, 1)` throws `Error('Too many cursor values')`.
- **`limitToLast` without `orderBy`:** Throws `Error('limitToLast requires orderBy')`.
- **Transaction conflict simulation:** Retries up to 5 times checking reference equality (`initial.get(path) === store.get(path)`), then throws `Error('Transaction conflicted with concurrent writes')`.

---

## 7. YAML-Based Test Seeding

YAML `seeds:` declarations can be loaded declaratively into `MemoryAdapter` or the Firestore Emulator via `seedDatabase`:

```ts
import { loadModels, seedDatabase } from '@blueheartsworkshop/typed-firestore-odm/yaml';
import { createMemoryAdapter } from '@blueheartsworkshop/typed-firestore-odm';
import { createAdminAdapter } from '@blueheartsworkshop/typed-firestore-odm/admin';

const { config } = loadModels('./models.yaml'); // or loadModelsFromFile / loadModelsFromDir

// MemoryAdapter: idempotent upsert (default)
const memAdapter = createMemoryAdapter();
await seedDatabase(config, memAdapter, { mode: 'upsert' });

// MemoryAdapter: skip existing documents
await seedDatabase(config, memAdapter, { mode: 'skip-existing' });

// MemoryAdapter: overwrite all documents
await seedDatabase(config, memAdapter, { mode: 'overwrite' });

// Firestore Emulator: run with `FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 pnpm test:emulator`
const adminAdapter = createAdminAdapter(/* emulator firestore */);
await seedDatabase(config, adminAdapter, { mode: 'set' });
```

**CLI equivalent:**

```sh
# Dry-run: list documents without writing
pnpm exec typed-firestore-odm seed --dry-run

# Specify mode: upsert | skip-existing | overwrite
pnpm exec typed-firestore-odm seed models.yaml --mode upsert
```

Generate fixtures from the same YAML as the model. For example, save this model as `models.yaml`.

```yaml
users:
  fields:
    email: string(email)
    age: { type: int, min: 0 }
```

```sh
pnpm exec typed-firestore-odm generate models.yaml \
  --out src/db/models.gen.ts --fixtures src/db/models.fixtures.ts
```

Or call the codegen entrypoint from a build script. Set `modelsImportPath` relative to the fixture file.

```ts
import { generateFixtures, parseModelsYaml } from '@blueheartsworkshop/typed-firestore-odm/codegen';
import { readFileSync, writeFileSync } from 'node:fs';

const config = parseModelsYaml(readFileSync('models.yaml', 'utf8'));
writeFileSync('src/db/models.fixtures.ts', generateFixtures(config, {
  modelsImportPath: './models.gen',
}));
```

The `users` key generates `createUsersFixture(overrides?: Partial<Users>): Users` and `createUsersCreateInputFixture(overrides?: Partial<UsersCreateInput>): UsersCreateInput`. Subcollection names include their parent model keys. Overrides are shallow. The read factory includes `id: 'fixture-id'` when ID injection is enabled. Use the create-input factory to exercise the write pipeline, including when the model has `writeOnly` fields.

```ts
import { expect, it } from 'vitest';
import { createMemoryAdapter, SchemaValidationError } from '@blueheartsworkshop/typed-firestore-odm';
import { usersModel } from './models.gen';
import { createUsersCreateInputFixture, createUsersFixture } from './models.fixtures';

it('validates generated fixtures at the read and create boundaries', async () => {
  const adapter = createMemoryAdapter();
  const users = usersModel.collection(adapter);
  const input = createUsersCreateInputFixture({ age: 30 });
  const doc = await users.create(input, 'fixture-id');

  await expect(doc.getOrThrow()).resolves.toEqual(
    expect.objectContaining(createUsersFixture({ email: input.email, age: 30 })),
  );
  await expect(users.create(createUsersCreateInputFixture({ age: -1 }), 'invalid'))
    .rejects.toThrow(SchemaValidationError);
});
```

If the version field belongs to the selected schema stage and accepts the configured version, the factory uses that version. To test a migration, seed the adapter directly with a legacy stored shape and version, then compare `get()` with `getRaw()`. Creating through the ODM stamps the current version.

---

## 4. Firestore Emulator Integration Testing

Integration tests live in `tests/emulator/` and execute every test matrix against **both** `createAdminAdapter` and `createWebAdapter` using `describe.each(['admin', 'web'] as const)`.

### Repository Configuration (`firebase.json` & `firestore.rules`)

`firebase.json`:

```json
{
  "firestore": {
    "rules": "firestore.rules"
  },
  "emulators": {
    "firestore": {
      "port": 8080,
      "host": "127.0.0.1"
    }
  }
}
```

`firestore.rules`:

```
rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    match /{document=**} {
      // These rules are for the demo emulator project only.
      allow read, write: if true;
    }
  }
}
```

The emulator suites use `projectId = 'demo-typed-firestore-odm'`. The `demo-` prefix tells the Firebase Emulator Suite to operate purely locally without requiring cloud authentication or a live Firebase project.

### Ephemeral vs Persistent Emulator Workflows

| Workflow | Command | When to Use |
| --- | --- | --- |
| **Ephemeral (CI / single run)** | `pnpm test:emulator:exec` | Runs `npx --yes firebase-tools emulators:exec --only firestore --project demo-typed-firestore-odm 'pnpm test:emulator'`. Starts the emulator, runs all emulator tests, and shuts down cleanly. |
| **Persistent (local inner loop)** | Terminal 1: `npx firebase-tools emulators:start --only firestore --project demo-typed-firestore-odm`<br>Terminal 2: `FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 pnpm test:emulator` | Avoids JVM startup overhead while iterating on emulator tests. |

### Namespace Isolation for Parallel & Repeated Runs

Because a persistent emulator retains state across runs **and `CollectionGroup` queries span the entire database**, never reuse hard-coded collection names like `'users'` or `'comments'` in emulator tests. Generate a unique prefix per test in `beforeEach` (`tests/emulator/io-optimizations.test.ts`):

```ts
import { randomUUID } from 'node:crypto';
import { beforeEach } from 'vitest';

beforeEach(() => {
  // Removing hyphens ensures clean single-segment collection IDs across both adapters.
  models = createModels(`io_${randomUUID().replaceAll('-', '')}`);
});
```

And always tear down **both** SDKs cleanly in `afterAll` so Vitest exits immediately without hanging handles:

```ts
afterAll(async () => {
  // Admin SDK:
  // await deleteAdminApp(app);
  // Web SDK:
  // try { await terminate(db); } finally { await deleteApp(app); }
  await closeApp?.();
});
```

### Dual-Adapter Assertions

Expect SDK-specific differences inside emulator tests (see `tests/emulator/firestore-emulator.test.ts`):
- **Timestamp class:** `const Timestamp = kind === 'admin' ? AdminTimestamp : WebTimestamp;`
- **Batch `not-found` error code:** `kind === 'admin' ? 5 : 'not-found'`
- **Web `create` conflict:** Throws `Error('Document already exists: <path>')` instead of numeric gRPC code `6`.

---

## 5. Benchmarking & Regression Tracking

Performance benchmarks live in `tests/bench/` and execute via Vitest's benchmark runner:

```bash
pnpm bench
# runs: vitest bench --run tests/bench
```

### Existing Suites

| Suite | Focus | Key Comparisons |
| --- | --- | --- |
| `tests/bench/pipeline.bench.ts` | Pure CPU hotpath (`ConverterPipeline`) | Flat vs nested `immutableFields`; plain vs `FieldValueSentinel` create; `fromFirestoreGet` with `validate: true` vs `false` |
| `tests/bench/io.bench.ts` | In-memory `Collection` I/O (200 seeded docs) | `getAll()` vs `getAll({ validate: false })`; `getMany(100)` vs `Promise.all(100 doc().get())`; `count()` / `aggregate()` vs `getAll()`; `bulkCreate(1_200)` (3 chunks of 500); `select('name', 'score').get()` vs `getAll()` |

### Reading Benchmark Output

| Metric | Meaning | Interpretation |
| --- | --- | --- |
| `hz` (ops/sec) | Iterations completed per second | **Higher is better** (throughput) |
| `mean` | Average duration per iteration | **Lower is better** |
| `p99` | 99th-percentile latency | **Lower is better**; spikes expose GC pauses or accidental allocations |
| `rme` | Relative Margin of Error (±%) | Lower indicates tighter confidence (`< 2%` ideal; `> 5%` signals background CPU load or GC jitter — re-run on an idle machine) |

### Separating CPU Hotpath Benchmarks from Network / Emulator Benchmarks

- **Keep `tests/bench/*.bench.ts` 100% in-memory and CPU-focused.** Mixing Firestore Emulator gRPC latency into `vitest bench` obscures micro-regressions (like breaking the zero-copy `stripUpdateFields` fast path) under millisecond network variance.
- **Measure network/RPC efficiency structurally** (RPC count, document reads billed, payload size) in emulator tests or staging telemetry rather than raw ops/sec microbenchmarks.

### Writing a New `.bench.ts` Suite

Follow the Vitest 5 syntax used in `tests/bench/pipeline.bench.ts` and `tests/bench/io.bench.ts`:

```ts
import { describe, test } from 'vitest';
import { z } from 'zod/v4';
import { Collection, createMemoryAdapter, defineModel } from '../../src';

const docSchema = z.object({ title: z.string(), count: z.number() });
const model = defineModel({
  name: 'bench_items',
  schemas: { base: docSchema, get: docSchema.extend({ id: z.string() }) },
});

const adapter = createMemoryAdapter();
const col = new Collection(model, adapter);
await col.bulkCreate(
  Array.from({ length: 200 }, (_, i) => ({
    id: `doc-${String(i).padStart(4, '0')}`,
    data: { title: `Item ${i}`, count: i },
  })),
);

describe('Pagination benchmarks', () => {
  test('stream(pageSize: 50) vs stream(pageSize: 200)', async ({ bench }) => {
    await bench.compare(
      bench('stream({ pageSize: 50 })', async () => {
        for await (const _ of col.stream({ pageSize: 50, validate: false })) {
          // consume
        }
      }),
      bench('stream({ pageSize: 200 })', async () => {
        for await (const _ of col.stream({ pageSize: 200, validate: false })) {
          // consume
        }
      }),
    );
  });
});
```

---

## 6. CI & Pre-Release Verification Checklist

Run the full release gate sequentially from the repository root before tagging a release or merging major changes:

```bash
pnpm typecheck && pnpm build && pnpm check:release && pnpm test && pnpm test:emulator:exec
```

| Step | Command | What It Verifies |
| --- | --- | --- |
| 1. Typecheck | `pnpm typecheck` | `tsc --noEmit` across `src/` and `tests/` |
| 2. Build | `pnpm build` | `tsdown` produces ESM (`.mjs`), CJS (`.cjs`), and `.d.mts`/`.d.cts` bundles under `dist/` |
| 3. Release check | `pnpm check:release` | `scripts/check-release.mjs` confirms newest `CHANGELOG.md` / `CHANGELOG.ko.md` release heading matches `package.json` version, registered bilingual doc pairs exist with exact case, and all `exports`/`main`/`module`/`types` targets exist under `dist/` |
| 4. Unit tests | `pnpm test` | All `tests/unit/*.test.ts` pass against `MemoryAdapter` |
| 5. Emulator tests | `pnpm test:emulator:exec` | All `tests/emulator/*.test.ts` pass against both `Admin` and `Web` adapters on the real Firestore Emulator |

> [!TIP]
> **Optional performance gate:** After modifying `src/converters/pipeline.ts`, `src/core/collection.ts`, or `src/adapters/`, run `pnpm bench` and confirm the zero-copy fast paths (`flat exclusions`, `plain object create`, `validate: false`) remain significantly faster than fallback paths.
