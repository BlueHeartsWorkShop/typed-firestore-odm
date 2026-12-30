[한국어](./architecture.ko.md)

# Architecture

<ArchitectureDiagram variant="overview" locale="en" />

`typed-firestore-odm` layers schema validation, 6-mode data conversion, declarative YAML modeling, and type-safe Firestore operations over a minimal `FirestoreAdapter` contract. The core **never imports a Firebase SDK, Zod, Valibot, or `yaml`** — every runtime dependency is isolated behind dedicated subpath entrypoints.

Related: [Converters](./converters.md) · [Adapters](./adapters.md) · [YAML-First Guide](./yaml-codegen.md) · [Transactions & Errors](./transactions-and-errors.md) · [API Reference](./api.md)

::: tip Architectural Invariants
1. **Zero-SDK Core**: `src/index.ts` (`dist/index.*`) depends solely on `@standard-schema/spec` (types-only spec). Importing the root package in a browser bundle can never pull in `firebase-admin`, `zod`, or `yaml`.
2. **Boundary-Only Validation**: Data is validated at explicit read/write boundaries using Standard Schema v1 (`Zod v4`, `Valibot`, `ArkType`, or compiled YAML schemas) while hot internal paths avoid redundant copies.
3. **SDK-Agnostic Sentinels**: Core emits plain-object ODM sentinels (`serverTimestamp()`, `increment()`, `arrayUnion()`, `arrayRemove()`, `deleteField()`). Each adapter translates them into native SDK values at the I/O boundary.
4. **Cross-Adapter Parity**: Models, queries, transactions, batches, soft deletes, and bulk chunking behave identically across Admin SDK, Web SDK, and `MemoryAdapter`.
:::

<ArchitectureExplorer locale="en" />

## 1. Layered architecture & dependency graph

Every module in `src/` flows strictly downward with **zero circular imports**. `src/core/` holds only TypeScript type imports from `src/adapters/types.ts` — never a runtime import of any adapter implementation.

<ArchitectureDiagram variant="layers" locale="en" />

| Layer | Directory | Responsibility | Runtime Dependencies |
| --- | --- | --- | --- |
| Authoring (TS) | `src/core/model.ts`, `src/zod/` | `defineModel()`, `createDatabase()`, optional Zod `timestampSchema()` | None (`zod` only in `./zod`) |
| Authoring (YAML) | `src/yaml/`, `src/vite/`, `src/codegen/`, `src/cli/` | Node & browser/edge YAML→Schema v1 runtimes, zero-dep Vite plugin, static 5-artifact codegen (incl. pure `.d.ts`), CLI (`init`, `generate`, `validate`, `seed`) | `yaml` (isolated in `./yaml`, `./vite`, `./codegen`, CLI; **zero** in `./yaml/runtime`) |
| Core | `src/core/` | Models, references, queries, cursor pagination, streaming, archives, transactions, batches, chunked bulk writes | None |
| Converter pipeline | `src/converters/` | 6-mode conversion, read migrations, soft delete, touched-path validation, protected-field stripping, sentinels | None |
| Schema helpers | `src/schema/` | Synchronous and asynchronous Standard Schema v1 validation & `SchemaValidationError` | `@standard-schema/spec` |
| Adapter layer | `src/adapters/` | CRUD, query execution, `getMany`, `count`/`aggregate`, transactions, batches, sentinel encoding | `firebase-admin` (`./admin`) or `firebase` (`./web`) |
| Shared types | `src/types/` | Strict dot-path types, `FieldPath`, `TimestampLike`, safe own-property helpers, path normalization | None |

## 2. Entrypoint isolation & tree-shaking

The package exposes **9 isolated subpath entrypoints** (dual ESM + CJS with `.d.mts`/`.d.cts` declarations) plus the `typed-firestore-odm` CLI binary. `package.json` marks `"sideEffects": ["./dist/cli.mjs"]` so bundlers aggressively tree-shake unused exports.

| Entrypoint | Exported Surface | Runtime Imports | Intended Environment |
| --- | --- | --- | --- |
| `@blueheartsworkshop/typed-firestore-odm` | Core, types, schema helpers, `ConverterPipeline`, adapter **types**, `createMemoryAdapter`, `MemoryTimestamp`, sentinels | `@standard-schema/spec` only (zero Firebase, zero Zod, zero `yaml`) | Node.js, Browser, Edge |
| `@blueheartsworkshop/typed-firestore-odm/admin` | `createAdminAdapter` | `firebase-admin/firestore` | Node.js server / Cloud Functions |
| `@blueheartsworkshop/typed-firestore-odm/web` | `createWebAdapter` | `firebase/firestore` | Browser / Web client |
| `@blueheartsworkshop/typed-firestore-odm/memory` | `createMemoryAdapter`, `MemoryTimestamp` (also re-exported from root) | None | Unit tests, local dev, CI |
| `@blueheartsworkshop/typed-firestore-odm/yaml` | `defineDatabaseFromYaml`, `loadDatabaseFromFile`, `buildModelsFromYaml`, `seedDatabase`, `compileFieldSchema`, `compileModelSchemas`, YAML loaders, `Register`, `RegisteredModels` | `yaml` (no `zod`/`valibot` required) | Node.js |
| `@blueheartsworkshop/typed-firestore-odm/yaml/runtime` | `defineDatabaseFromConfig`, `buildModelsFromConfig`, `deserializeModelsConfig`, `Register`, `RegisteredModels` | None (zero `node:fs`, zero `yaml` parser) | Browser, Edge, Node.js |
| `@blueheartsworkshop/typed-firestore-odm/vite` | `typedFirestoreYaml` (Vite / Rollup plugin: virtual YAML module, HMR, auto `.d.ts`) | `yaml` (build-time only) | Vite / Rollup build pipeline |
| `@blueheartsworkshop/typed-firestore-odm/codegen` | `generateFromYaml`, `generateTypeScript`, `generateTypeDeclarations`, `generateTypesFromYaml`, `generateRulesFromYaml`, `generateIndexesFromYaml`, `generateFixturesFromYaml`, `loadOdmConfig` | `yaml` | Node.js, Build scripts, CI |
| `@blueheartsworkshop/typed-firestore-odm/zod` | `timestampSchema` and Zod helpers | `zod` | Node.js, Browser |
| `typed-firestore-odm` (CLI bin) | `init`, `generate`, `validate`, `seed` (`./dist/cli.mjs`) | `yaml` + Node built-ins | Local dev & CI pipelines |

::: info Why root never re-exports Admin or Web adapters
`firebase-admin`, `firebase`, `zod`, and `valibot` are all optional `peerDependencies`. Because the root entrypoint never re-exports `createAdminAdapter` or `createWebAdapter`, a browser bundler importing the root package and `./web` can never accidentally bundle `firebase-admin` or Node built-ins.
:::

## 3. Three-path YAML-First architecture (v0.6.0)

In `v0.6.0`, a single declarative YAML source (`models.yaml`, directory glob, or `odm.config.yaml` with `include`s) feeds **three complementary execution paths** that share the exact same parser, shorthand grammar, and cross-model validator (`src/codegen/parser.ts`, `loader.ts`, `shorthand.ts`, `yaml-validator.ts`).

<ArchitectureDiagram variant="dual-path" locale="en" />

| Dimension | Path A: Node Runtime (`./yaml`) | Path B: Vite + Browser/Edge Zero-Codegen (`./vite` + `./yaml/runtime`) | Path C: Static Codegen (`./codegen` / CLI) |
| --- | --- | --- | --- |
| Build / codegen step | None — loads YAML directly at runtime | Vite plugin emits `virtual:typed-firestore-odm/models` + `odm.d.ts` automatically | Run `typed-firestore-odm generate` (or `--types-only`) in dev/CI |
| Validation engine | Built-in compiler (`compileFieldSchema`) emits Standard Schema v1 | Built-in compiler in `./yaml/runtime` (zero `node:fs` / `yaml` parser) | Emits native `Zod v4`, `Valibot`, or pure `.d.ts` |
| TypeScript autocomplete | Auto-typed via `Register` module augmentation (`--types-only`) | Full static IDE autocomplete via `Register` + `virtual:typed-firestore-odm/models` | Full static IDE autocomplete on every field & dot-path |
| Firestore Rules & Indexes | Not emitted at runtime | Pair with CLI `--rules --indexes --fixtures` | Emitted together (`--rules --indexes --fixtures`) with zero drift |
| Extra runtime deps | `yaml` only (no Zod/Valibot) | **None** (zero `yaml`, zero Zod/Valibot) | `zod` or `valibot` (none for `--types-only`) |
| Best suited for | Server/Node rapid iteration, dynamic schemas | Web/SPA & Edge apps wanting Prisma-like DX with minimal bundle | Large production teams enforcing zero-drift CI gates |

## 4. Module layout & dependency rules

Every source directory has a narrow, verifiable boundary:

| Module | Key Files | Contents & Invariants |
| --- | --- | --- |
| `src/core/` | `database.ts`, `model.ts`, `model-types.ts`, `schema-builder.ts` | `defineModel`, `createDatabase`, model type inference, typed collection/subcollection registry |
| `src/core/` | `references.ts`, `collection-group.ts`, `query.ts`, `archiving.ts` | `Collection`, `Document`, `ArchiveCollection`, `CollectionGroup`, `TypedQuery` (cursor pagination, `stream()`, `getMany`, `count`/`aggregate`), transactional archive/restore |
| `src/core/` | `transaction.ts`, `bulk.ts`, `conversion.ts`, `errors.ts` | `TypedTransaction`, `TypedBatch`, 500-op chunked bulk writer (`PartialBulkWriteError`), path/segment assertions, `DocumentNotFoundError` |
| `src/converters/` | `pipeline.ts`, `migrations.ts`, `soft-delete.ts`, `sentinels.ts`, `touched-validation.ts` | 6-mode `ConverterPipeline`, declarative read migrations, in-place soft delete (`active()`/`trashed()`), sentinel-aware validation, touched-path partial update engine |
| `src/schema/` | `standard-schema.ts` | Synchronous & async Standard Schema v1 execution (`validateSchema`, `safeValidateSchema`, `SchemaValidationError`) |
| `src/adapters/` | `types.ts`, `shared.ts`, `admin.ts`, `web.ts`, `memory.ts` | `FirestoreAdapter` contract, iterative sentinel encoder (`createEncoder`), Admin/Web/Memory implementations |
| `src/types/` | `field-paths.ts`, `firestore-values.ts`, `firestore.ts`, `object-path.ts`, `paths.ts`, `plain-object.ts`, `schema.ts` | Strict dot-path typing, sentinel types, `TimestampLike`, `joinPath`, prototype-safe own-property utilities |
| `src/yaml/` | `runtime-schema.ts`, `runtime-db.ts` | `compileFieldSchema`, `compileModelSchemas`, `defineDatabaseFromYaml`, `loadDatabaseFromFile`, `buildModelsFromYaml`, `seedDatabase` |
| `src/codegen/` | `loader.ts`, `parser.ts`, `shorthand.ts`, `yaml-validator.ts`, `generator.ts`, `dts.ts`, `rules.ts`, `fixtures.ts`, `types.ts` | Multi-file `include` & `odm.config.yaml` loader, ReDoS-hardened shorthand parser, `ref(target)` & `$param` validator, 5-artifact generators (incl. pure `.d.ts`) |
| `src/cli/` | `index.ts` | `typed-firestore-odm` CLI entrypoint (`init`, `generate`, `validate`, `seed`) |
| `src/zod/` | `index.ts` | Optional Zod helpers (`timestampSchema`) |

`core/collection.ts`, `core/document.ts`, and `core/archive-collection.ts` are thin re-export facades over `core/references.ts` to prevent circular references between parent and child reference classes.

## 5. 6-mode converter pipeline

All data crossing between application code and `FirestoreAdapter` passes through `ConverterPipeline`, which operates in six explicit modes: `raw`, `get`, `create`, `set`, `update`, and `archive`.

### Read data flow (`raw` vs `get`)

<ArchitectureDiagram variant="read-flow" locale="en" />

- `getRaw()` stops immediately at `fromFirestoreRaw` — ideal for inspecting legacy payloads or debugging migration steps without validation overhead.
- Missing documents yield `undefined` on `Document.get()` (or throw `DocumentNotFoundError` on `getOrThrow()`) and are omitted from query results.
- Declarative `migrations` (`rename`, `copy`, `default`, `coerce`, `drop`) execute in version order in memory; they never issue hidden writes during a read.

### Write data flow (`create`, `set`, `update`, merge)

<ArchitectureDiagram variant="write-flow" locale="en" />

::: warning Partial update & merge semantics
Standard Schema v1 does not define a partial-object validation protocol. Instead of silently skipping all safety on `update()` and merge `set()`, the pipeline enforces three layered protections:
1. **Path conflict rejection (`assertNoPathConflicts`)**: Rejects overlapping ancestor-descendant keys such as `{ a: { b: 1 }, 'a.b': 2 }`.
2. **Immutable & protected field defense**: Strips or rejects (`onImmutableUpdate: 'strip' | 'error'`) fields in `immutableFields` and `ignoreAttributesAtUpdate`, and prunes them from `options.mergeFields` so Admin, Web, and Memory match.
3. **Touched-path validation (`fieldSchemas`)**: Validates only the exact dot-paths (including single-segment wildcards like `'scores.*'`) present in the payload, with configurable `unknownUpdatePath: 'allow' | 'strip' | 'error'` and Zod v4 `int` / `int32` / `uint32` format support.
:::

### Archive & restore flow (`archive` mode)

Both `archive()` and `restore()` execute inside a single transaction so documents are never duplicated or lost mid-flight:

<ArchitectureDiagram variant="archive-flow" locale="en" />

- If the destination already exists, `create` fails atomically and the source document remains untouched.
- For in-place logical deletion without moving collections, configure `softDelete` (`doc.softDelete()`, `doc.restore()`, and the `active()` / `trashed()` query scopes).

## 6. Path resolution, subcollections & `parentalId`

All paths are normalized via `joinPath`, which drops empty segments. Collection names, archive names, and document IDs must each be a single validated segment (non-empty, no `/`, no `.`/`..`, no `\0`, and no `/^__.*__$/` reserved names).

```text
users                                    Collection   parentId: undefined
users/ada                                Document     parentId: undefined
users/ada/posts                          Collection   parentId: "ada"
users/ada/posts/p1                       Document     parentId: "ada"
users/ada/posts/p1/comments              Collection   parentId: "p1"
users/ada/posts/p1/comments/c1           Document     parentId: "p1"
```

- **Subcollection resolution**: `doc.subcollection(key)` resolves `model.subcollections[key]` and builds `<doc path>/<child.name>`. The Firestore path always uses the child model's `name`, not the TypeScript property key.
- **`parentalId` lifecycle**:
  - On `create()`, the immediate parent document ID is written to `parentalId` (renamable or disableable via `parentalIdField`). An explicitly provided value is preserved.
  - On non-merge `set()`, `parentalId` is **not** re-injected automatically; include it in the payload if replacing a nested document in full.
  - On `get()`, `parentId` is derived from the snapshot path and passed in `ReadContext` to `readFilters`, `transforms.read`, and `hooks.afterRead`.
- **`CollectionGroup` scope**: Queries every collection whose ID equals `model.name` at any depth. Each returned item carries its own `id`, `path`, and derived `parentId`. Note that unrelated collections sharing the same segment name will also match.
- **Sibling archive paths**: Replaces only the final collection segment — e.g. `users/ada/posts` → `users/ada/archived_posts`.

## 7. Transactions, batches & chunked bulk engine

### Adapter concurrency & atomicity matrix

| Operation | Admin (`./admin`) | Web (`./web`) | Memory (`./memory`) |
| --- | --- | --- | --- |
| Transaction | Native Firestore transaction | Native transaction; writes buffered until callback resolves | Optimistic concurrency control, up to 5 retry attempts |
| Batch | Native `WriteBatch` | Native `WriteBatch`; auto-promoted to transaction if any `create()` is queued | Atomic snapshot copy — all-or-nothing commit |
| `create` on existing doc | Fails atomically | Fails atomically (`Document already exists: <path>`) | Fails atomically |
| `getMany` | Native `firestore.getAll(...)` | Parallel `getDoc(...)` fan-out | Synchronous in-memory map lookup |
| `count` / `aggregate` | Native server aggregation | Native server aggregation | In-process computation over matched docs |

#### Why Web batches with `create()` promote to transactions

The Firebase Web SDK provides no `create()` method on `Transaction` or `WriteBatch`. To preserve identical semantics with Admin SDK, the Web adapter:

1. Reads every `create` target path inside a Firestore transaction.
2. Throws `Document already exists: <path>` if any target already exists.
3. Commits all buffered writes, translating each `create` into a transactional `set`.

Consequently, a Web batch containing `create()` requires an active server connection and read permission on the target paths. See [Adapters](./adapters.md) for details.

#### Universal transaction rules

- Perform all reads before the first write. Because `tx.archive()` reads and then writes, invoke it after all other reads and at most once per transaction.
- Keep transaction callbacks pure and idempotent — retries on contention re-execute the callback.
- Every reference used in a transaction or batch must belong to the **same `FirestoreAdapter` instance**; mixing adapters throws a `TypeError`.

### Chunked bulk write engine (`src/core/bulk.ts`)

Firestore limits a single batch to 500 writes. The bulk engine (`bulkCreate`, `bulkSet`, `bulkUpdate`, `bulkDelete`) handles large workloads safely:

- **Adapter-aware chunk sizing**: `resolveAdapterBatchLimit()` caps `chunkSize` at `Math.min(500, adapter.capabilities.maxBatchWrites)` (and `maxBatchCreateWrites` for `create` workloads).
- **Bounded concurrency**: Runs chunks sequentially by default (`concurrency: 1`) or up to `concurrency` workers in parallel.
- **Deterministic partial-failure reporting**: On chunk failure, remaining unstarted chunks are aborted and `PartialBulkWriteError` reports exact `succeededIds`, `failedChunks` (index, IDs, error), and `skippedIds` so callers can retry idempotently.

## 8. Security & production hardening boundaries

Every untrusted input boundary in the core and codegen layers is explicitly hardened and covered by regression suites (`tests/unit/hardening.test.ts`):

| Threat Vector | Defense Mechanism | Enforced In |
| --- | --- | --- |
| Path traversal & reserved segments | Rejects `.`, `..`, empty segments, null bytes (`\0`), and Firestore reserved `/^__.*__$/` (`__proto__`, `__name__`) | `src/core/conversion.ts`, `src/core/references.ts`, `src/codegen/` |
| Prototype pollution | Uses `Object.defineProperty`-backed `setOwnProperty` / `setOwnValue` and `isSafeTopLevelFieldName` across transforms, `createDatabase`, and aggregate maps | `src/types/plain-object.ts`, `src/converters/`, `src/adapters/` |
| Circular / deeply nested inputs | Iterative `WeakSet`-tracked DFS in `containsSentinel` plus ancestor cycle guards in `createEncoder` and `MemoryAdapter.cloneValue` | `src/adapters/shared.ts`, `src/adapters/memory.ts` |
| ReDoS on YAML / Security Rules | Eliminates catastrophic backtracking regexes in shorthand parsing and Firestore Rules expression validation | `src/codegen/shorthand.ts`, `src/codegen/rules.ts` |
| Immutable field bypass via `mergeFields` | Double-strips protected fields (pre- and post-validation) and prunes them from `options.mergeFields` | `src/converters/pipeline.ts`, `src/converters/touched-validation.ts` |
| Duplicate pagination start bounds | Omits prior `startAt`/`startAfter` constraints when `paginate()` / `stream()` receives a cursor while preserving `endAt`/`endBefore` | `src/core/query.ts` |

## 9. Architectural trade-offs

| Design Choice | Rationale | Trade-off Accepted |
| --- | --- | --- |
| **Adapter interface instead of direct SDK wrapper** | Keeps core 100% SDK-free, enables millisecond in-memory tests, and prevents Admin SDK leaks into browser bundles | SDK-specific features not in `FirestoreAdapter` require escaping to the underlying native Firestore instance |
| **Standard Schema v1 over a built-in DSL** | Lets teams bring Zod v4, Valibot, or ArkType without adapter boilerplate or version lock-in | Partial `update()` cannot rely on Standard Schema alone, necessitating `fieldSchemas` touched-path validation |
| **Dual YAML paths (`./yaml` + `./codegen`)** | Teams can start with zero-codegen runtime YAML and graduate to static TypeScript + Rules + Indexes without rewriting schemas | Maintaining parity between the runtime compiler and static generator requires shared parser/validator invariants |
| **Transactional `create()` emulation on Web** | Guarantees strict create-only semantics identical to Admin SDK across all environments | Web batches containing `create()` require online connectivity and read access to created paths |
