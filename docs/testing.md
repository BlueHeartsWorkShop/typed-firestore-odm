[한국어](./testing.ko.md)

# Testing

Test `@blueheartsworkshop/typed-firestore-odm` v0.5.0 at the boundary where a failure would occur. Use Memory to check typed model behavior and write invariants, the Firestore Emulator to exercise the Admin and Web SDK paths, and Vitest benchmarks to measure local cost.

Related · [API reference](./api.md) · [Adapters](./adapters.md) · [Converters](./converters.md) · [Schemas and migrations](./schemas-and-migrations.md) · [Transactions and errors](./transactions-and-errors.md) · [Queries and performance](./queries-and-performance.md)

## 1. Choose the verification layer

<ManualDiagram variant="testing-pyramid" locale="en" />

| Verify | Run | Assert |
| --- | --- | --- |
| Schemas, converters, migrations, soft delete and archive behavior | `pnpm test` | Assert both the model-facing result and the stored payload where the distinction matters. |
| Batch rollback, document preconditions and typed failures | `pnpm test` | Assert the error class or code and the final store contents. |
| SDK serialization, timestamps, transaction promotion and query behavior | `pnpm test:emulator:exec` | Run the relevant cases against both Admin and Web. Include duplicate IDs, absent documents and order preservation for `getMany`. |
| Security Rules for an application | Application-specific Web tests in the Emulator | Load the application's rules and test allowed and denied requests. Include the read needed by Web `create`. |
| Converter hot paths and in-memory collection operations | `pnpm bench` | Compare equivalent workloads using the same data, dependencies and Node version. |

> [!IMPORTANT]
> Memory exercises local query and transaction semantics without running a Firestore server. Use SDK integration tests for backend-sensitive behavior. Validate required indexes on a deployed test project before relying on a new production query, even when the same query passes locally.

## 2. Unit tests with the Memory adapter

`pnpm test` runs `tests/unit/` without launching the Emulator. Create a fresh adapter per test, or call `adapter.clear()` before reusing one. `adapter.dump()` returns a cloned map keyed by document path. Use explicit IDs for reproducible fixtures. For time assertions, Vitest can freeze `Date.now()`, which supplies the clock for `MemoryTimestamp.now()`.

| Memory contract | What to assert |
| --- | --- |
| `createMemoryAdapter(options?)` returns a `MemoryAdapter` with `capabilities.maxBatchWrites` set to 500 through `MAX_BATCH_WRITES`. | A direct batch over 500 writes rejects with `QueryConstraintError` and commits no writes. |
| Writes reject `undefined` by default with `OdmError` code `invalid-argument`. | `ignoreUndefinedProperties: true` omits undefined object properties. Undefined array elements still reject. |
| Document preconditions throw typed `OdmError` subclasses. | Duplicate create rejects with `DocumentAlreadyExistsError` (`already-exists`), and update of a missing document rejects with `DocumentNotFoundError` (`not-found`). |
| Reads in a transaction precede writes. On contention, Memory retries up to five total attempts. | A read after a write rejects with `invalid-argument`. Exhausted retry attempts reject with `TransactionConflictError`. |

### Assert the outcome of a failed batch

This test uses one adapter for the database and document references. The duplicate is the second queued write, so inspecting the first target also checks rollback.

```ts
import {
  createDatabase,
  defineModel,
  DocumentAlreadyExistsError,
} from '@blueheartsworkshop/typed-firestore-odm';
import { createMemoryAdapter } from '@blueheartsworkshop/typed-firestore-odm/memory';
import { expect, it } from 'vitest';
import { z } from 'zod';

it('rolls back a batch when a create conflicts', async () => {
  const adapter = createMemoryAdapter();
  const users = defineModel({
    name: 'users',
    schemas: { base: z.object({ name: z.string().min(1) }) },
  });
  const db = createDatabase(adapter, { users });
  const ada = await db.collections.users.create({ name: 'Ada' }, 'ada');
  const grace = db.collections.users.doc('grace');

  await expect(db.batch(batch => {
    batch.create(grace, { name: 'Grace' });
    batch.create(ada, { name: 'Duplicate' });
  })).rejects.toBeInstanceOf(DocumentAlreadyExistsError);

  expect(adapter.dump().has(grace.path)).toBe(false);
  expect(await ada.getOrThrow()).toMatchObject({ name: 'Ada' });
});
```

### Exercise validation and legacy data

For write validation, assert `SchemaValidationError` and inspect its `issues` when the rejected field matters. For read filters and lazy migrations, seed the old **stored** shape with `adapter.setDocument(path, data)` to bypass the model's write pipeline. Then read through `doc.get()` and inspect `doc.getRaw()` separately. This checks whether the converter produces the expected model shape and whether the stored record stayed unchanged.

A useful regression case is a counter stored as the string `'42'`. An `increment(1)` against that existing value stores the operand `1`. The Memory callback `onNonNumericIncrement` reports the document path, field, previous value and operand. Missing fields do not trigger the callback. Assert both the diagnostic and the stored value so a reset stays visible even if the resulting number passes read validation.

```ts
import {
  defineModel,
  increment,
} from '@blueheartsworkshop/typed-firestore-odm';
import { createMemoryAdapter } from '@blueheartsworkshop/typed-firestore-odm/memory';
import { expect, it, vi } from 'vitest';
import { z } from 'zod';

it('surfaces a legacy counter reset', async () => {
  const onNonNumericIncrement = vi.fn();
  const adapter = createMemoryAdapter({ onNonNumericIncrement });
  const pages = defineModel({
    name: 'pages',
    schemas: { base: z.object({ visits: z.number() }) },
    timestamps: false,
  }).collection(adapter);
  const page = pages.doc('guide');

  await adapter.setDocument(page.path, { visits: '42' });
  await page.update({ visits: increment(1) });

  expect(onNonNumericIncrement).toHaveBeenCalledExactlyOnceWith({
    path: page.path,
    field: 'visits',
    previous: '42',
    operand: 1,
  });
  expect(await page.getRaw()).toEqual({ visits: 1 });
});
```

## 3. YAML seeds and generated fixtures

Use a seed when the test needs persisted documents. Declare entries under each model's `seeds`, or in root-level `seeds` keyed by model. Entries can include an optional `id`, a `data` map and nested `subcollections`. Use fixed IDs when later assertions refer to specific documents.

```yaml
models:
  users:
    fields: { name: string }
    seeds:
      - id: ada
        data: { name: Ada }
```

### Validate seeds from the CLI

```sh
pnpm exec typed-firestore-odm seed models.yaml
pnpm exec typed-firestore-odm seed models.yaml --dry-run --mode create
```

> [!IMPORTANT]
> The CLI `seed` command always runs the writes against a fresh `createMemoryAdapter()` for in-memory validation. It never writes to live Firestore or the Emulator. With `--dry-run` it still runs the seed in memory and prints the result counts, omitting the usual note about the in-memory target.

### Seed an adapter from code

`seedDatabase(source, adapter, options?)` accepts YAML text or a parsed config and returns `{ seeded, collections }` with per-collection counts. `mode: 'set'` is the default and sets the document at the given ID. `mode: 'create'` requires that the document be absent. Writes are sequential. If an entry fails, earlier writes can already have completed.

```ts
import { createMemoryAdapter } from '@blueheartsworkshop/typed-firestore-odm/memory';
import { createAdminAdapter } from '@blueheartsworkshop/typed-firestore-odm/admin';
import { loadModels, seedDatabase } from '@blueheartsworkshop/typed-firestore-odm/yaml';
import type { Firestore } from 'firebase-admin/firestore';

const { config } = loadModels('models.yaml');
const memory = createMemoryAdapter();
const result = await seedDatabase(config, memory, { mode: 'create' });

async function seedFirestore(db: Firestore) {
  return seedDatabase(config, createAdminAdapter(db));
}
```

Call `seedDatabase(config, createAdminAdapter(db))` with an Admin Firestore instance connected to the intended Emulator or live project. The function uses the adapter supplied by the caller.

### Generate fixture factories

```sh
pnpm exec typed-firestore-odm generate models.yaml --out models.gen.ts --fixtures fixtures.gen.ts
```

For the `users` model key, `--fixtures` emits `createUsersFixture(overrides?)` for the get stage and `createUsersCreateInputFixture(overrides?)` for the create stage. The overrides are shallow. Use the create factory when exercising a typed write, and the get factory when a test only needs model output. See [YAML codegen](./yaml-codegen.md) for generation options.

## 4. Firestore Emulator integration tests

The repository uses `demo-typed-firestore-odm`, with the Firestore Emulator bound to `127.0.0.1:8080` in `firebase.json`. The two suites under `tests/emulator/` run against both SDK adapters. The main suite also exercises Zod v4 and Valibot models.

| Workflow | Command | Lifecycle |
| --- | --- | --- |
| One-shot run, as in CI | `pnpm test:emulator:exec` | Runs the Firestore-only Emulator, executes the suite, then stops the Emulator. |
| Repeat tests against an already-running Emulator | `FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 pnpm test:emulator` | Runs the tests against that endpoint. The suite uses the same address as its default. |

The suites configure Admin through `FIRESTORE_EMULATOR_HOST` and connect Web explicitly with the SDK's `connectFirestoreEmulator`. Use a unique collection prefix per test, as the suites do, so repeat runs can share the Emulator without reusing fixture paths. Delete the SDK apps at teardown and terminate the Web Firestore instance first.

> [!CAUTION]
> The repository's `firestore.rules` allows all reads and writes for the demo Emulator project. Use a separate rules suite with your application's rules to verify authorization.

## 5. Benchmarks and regression tracking

```sh
pnpm bench
```

| Suite | Measures |
| --- | --- |
| `tests/bench/pipeline.bench.ts` | Flat and nested field exclusions, plain and sentinel-bearing create inputs, and validated versus unvalidated reads. |
| `tests/bench/io.bench.ts` | In-memory reads, `getMany` versus per-document reads, aggregation, projection and chunked `bulkCreate`. |

Seed equivalent inputs before timed read workloads. For write benchmarks, start from equivalent state on each iteration and be explicit about whether setup contributes to the measurement. Compare throughput alongside timing variability. In-memory benchmarks measure local pipeline and adapter work. Measure SDK request latency with a separate workload against the chosen backend.

## 6. CI and release verification

`.github/workflows/ci.yml` runs on Ubuntu with Node.js 22, pnpm 12 and Temurin JDK 25. Use the same sequence locally to reproduce the CI checks.

```sh
pnpm install --frozen-lockfile
pnpm typecheck && pnpm build && pnpm check:release && pnpm test && pnpm test:emulator:exec
```

| Step | Verifies |
| --- | --- |
| `pnpm typecheck` | TypeScript checks the source, tests and included build configuration. |
| `pnpm build` | `tsdown` builds the ESM and CJS entrypoints and their declaration files. |
| `pnpm check:release` | The newest bilingual changelog headings agree with the package version, registered document pairs exist with exact-case paths, and package entrypoint targets exist in the built `dist/`. |
| `pnpm test` | The unit suite passes. |
| `pnpm test:emulator:exec` | Both SDK adapters pass the Firestore Emulator suites. |
