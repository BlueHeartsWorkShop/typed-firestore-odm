# Changelog

[한국어](https://github.com/BlueHeartsWorkShop/typed-firestore-odm/blob/main/CHANGELOG.ko.md)

All notable changes to this project are documented in this file. The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project follows [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.2.0] - 2026-12-31

### Added
- **Stable Query/Document Keys & SSR Guards for Framework Bindings**:
  - Core `TypedQuery.toKey()` produces a deterministic key combining adapter/source identity, model identity, target path, collection-group flag, parent ID, soft-delete/archive modes, serialized constraints, and `nearest` spec via `snapshotRawKey`.
  - `./react`: exported `documentKey()` and `queryKey()`; `useDocument` and `useQuery` now memoize stores by logical key so inline `col.doc(id)` / `col.where(...)` calls avoid redundant store recreation and resubscription.
  - `./vue`: added explicit/automatic SSR guard (`VueStoreOptions.ssr`, `isVueSsr()` checking `getCurrentInstance()?.isInSSRComponentSetup` without breaking Node tests) returning `getServerSnapshot()` without subscribing; `useReactiveStore` now returns a `ReactiveStoreRef` exposing `.stop()`.
  - `./svelte`: added `SvelteStoreOptions.ssr` / `SvelteReadOptions` returning `getServerSnapshot()` without attaching listeners when `ssr: true` while keeping zero runtime framework imports.
- **Strict `doctor` Index & Vector Validation (`./codegen`, CLI)**:
  - `missing-composite-index` now strictly validates prefix field kinds (`equality` / `array`), exact `orderBy` field order and sort direction (`asc`/`desc`), and inequality placement, with actionable expected-index suggestions.
  - Added `invalid-vector-config` (error) for `scope.nearest` targeting a non-vector field or any vector field with an invalid Firestore dimension (outside integer `1..2048`).
  - `missing-vector-index` now also flags plain `asc`/`desc`/`array` index entries that do not emit `vectorConfig`, and pre-filtered `nearest` scopes without `autoIndexes` warn about missing composite `vectorConfig` indexes.
  - Wired `DoctorOptions.sourceFile` through `DoctorReport.sourceFile` and `formatDoctorReport` (both text and JSON outputs).

### Improved
- **Packaging & Playground Polishing**:
  - Added `'svelte'` to `neverBundle` in `tsdown.config.ts`.
  - Split `YamlPlayground.vue` compilation into `baseCompiled` and `indexesCompiled` so toggling `autoIndexes` only recomputes the `indexes` tab.
  - Updated `CHANGELOG.md` and `CHANGELOG.ko.md` compare links through `v1.2.0`.

## [1.1.0] - 2026-12-31

### Added
- **Framework Reactive Bindings (`./react`, `./vue`, `./svelte`)**:
  - `@blueheartsworkshop/typed-firestore-odm/react`: `useReactiveStore`, `useDocument`, `useQuery`, and `optionsKey` built on React's `useSyncExternalStore` (StrictMode safe, never disposes shared stores on unmount).
  - `@blueheartsworkshop/typed-firestore-odm/vue`: `useReactiveStore`, `useDocument`, and `useQuery` composables powered by `shallowRef` + `watchEffect(onCleanup)` + `toValue` with automatic unsubscribe on reactive source changes and scope disposal.
  - `@blueheartsworkshop/typed-firestore-odm/svelte`: Zero-runtime-import Svelte readable store adapters (`toSvelteStore`, `documentStore`, `queryStore`) with synchronous initial emit and duplicate-sync guard.
  - Added optional `peerDependencies` (`react >= 18`, `vue >= 3.3`, `svelte >= 4`) while keeping core `dependencies` strictly at `@standard-schema/spec`.
- **CLI `doctor` command (`typed-firestore-odm doctor [input] [--json] [--strict]`)**:
  - Diagnoses 7 common configuration issues recursively across models and subcollections: `missing-security-rules`, `missing-composite-index`, `missing-vector-index`, `unknown-ref-target`, `transitions-without-optimistic-lock`, `invalid-transition-field`, and `derive-unknown-source`.
  - Programmatic API exported from `./codegen`: `diagnoseModelsConfig`, `diagnoseModelsYaml`, and `formatDoctorReport`.
- **Live Playground Declarative Suite Expansion (10 Tabs)**:
  - Added `firestore.rules.test.ts`, `schema.json` (JSON Schema Draft 2020-12), and `openapi.json` (OpenAPI 3.1) preview tabs alongside the existing 5 artifacts, Live Sandbox, and Schema Diff.
  - Added the **Declarative Suite (v1.0)** preset and an **Auto-indexes** toolbar toggle wired to `generateIndexesFromYaml(yaml, { autoIndexes })`.

### Improved
- **Core Runtime Mutation Testing & Hardening**:
  - Added `tests/unit/core-mutation-hardening.test.ts` and `tests/unit/query-pipeline-hardening.test.ts` covering composite key validation, `getMany` soft-delete filtering, collection query/vector delegators, `document.transition()`/`merge()`/`sub`, `snapshotRawKey` edge types, declarative `QuerySpec.nearest`, `onlyDeleted()` compatibility, `stream()` abort signals, strict schemas, and union stripping.
  - Stryker mutation scores: `collection.ts` `61.90%` → **`86.31%`**, `document.ts` `79.20%` → **`80.97%`** (Batch A overall **`83.25%`**), `query.ts` `52.96%` → **`55.73%`** (NoCoverage `195` → `99`), `pipeline.ts` **`63.76%`**.

## [1.0.0] - 2026-12-31

### Changed
- **General Availability (`v1.0.0`)**: Declares public API stability and SemVer guarantees across all 9 import entrypoints (`core`, `admin`, `web`, `memory`, `zod`, `yaml`, `yaml/runtime`, `vite`, and `codegen`).
- **Mutation-testing hardening**: Expanded declarative unit test suites so all 6 declarative modules exceed 82% Stryker mutation score (`optimistic-lock.ts` 91.67%, `rules-test.ts` 91.23%, `derive.ts` 90.97%, `introspect.ts` 88.79%, `json-schema.ts` 86.91%, `include.ts` 82.48%).

### Fixed
- `resolveDocumentIncludes()` now resolves dot-path relation fields (for example `meta.authorId`, `meta.reviewerIds`) in `Document.get({ include })`, matching `Collection.find({ include })`.
- `generateRulesTests()` now recognizes array and whitespace-padded `none` read policies (for example `read: ['none']`, `read: ' none '`) via `hasNonePolicy()`, matching `create`/`update`/`delete`.

## [0.9.0] - 2026-12-31

### Added
- **Vector YAML, index, and `QuerySpec` integration**: `vector(N)` shorthand and expanded `{ type: vector, dimension, distanceMeasure? }` fields, `nearest` in `QuerySpec` and parameterized YAML `scopes`, `firestore.indexes.json` `vectorConfig` emission, and `autoIndexes` (`--auto-indexes`) composite/vector index inference from `scopes` and vector fields.
- **Runtime relations and declarative `include`**: `ModelOptions.relations` (`RelationDefinition`), auto-wired YAML `ref(target)` / `ref(target)[]` relations, and batched `getMany`-based `include` on `Document.get({ include })` and `Collection.find({ ...spec, include })` (supporting relation projection and subcollection queries).
- **Declarative access control and rules tests**: top-level `roles:` and per-model `access:` policies (`public`, `none`, `authenticated`, `owner`, `owner(field)`, `role(...)`, arrays) compiled into `firestore.rules`, plus `generateRulesTests` / `generateRulesTestsFromYaml` (`--rules-test`) emitting `@firebase/rules-unit-testing` Vitest scaffolds.
- **Declarative state machine (`transitions`) and optimistic concurrency (`optimisticLock`)**: `InvalidTransitionError`, `VersionConflictError`, `doc.transition(field, nextValue, extraPatch?)`, `doc.update/set/merge` with `{ expectedVersion }`, automatic `_rev` stamping/incrementing, YAML `enum.transitions` validation, and matching `firestore.rules` enforcement.
- **Declarative derived fields (`computed` / `derive`) and composite document keys (`key`)**: write-time `derive` (`lowercase`, `uppercase`, `trim`, `slug`, `tokens`, `prefixes`, `concat`), read-time virtual `computed` (`compileTemplate`), and deterministic `key` IDs with `collection.docByKey(parts)` and auto-derived `collection.create(data)`.
- **DX & artifact polish**: contextual `defineSchema` typing for `transforms`/`scopes`, `.store()` shorthand on `Document` / `Collection` / `TypedQuery` / `CollectionGroup`, `generateJsonSchema` / `generateOpenApi` (`--json-schema`, `--openapi`), and `introspectDocuments` (`typed-firestore-odm introspect <json-file>`).
- **Verification suites**: Firestore Emulator integration tests (`tests/emulator/declarative-emulator.test.ts`, Admin & Web adapters), CLI E2E tests (`tests/unit/declarative-cli-e2e.test.ts`), generated `firestore.rules` Emulator compilation checks, and Stryker mutation-tested unit suites (76.43% overall; `optimistic-lock.ts` 91.67%, `derive.ts` 90.97%, `json-schema.ts` 86.91%).

### Fixed
- `Document.set()` and `Document.merge()` now enforce `{ expectedVersion }` optimistic locking atomically inside a transaction (matching `Document.update()`).
- `defineDatabaseFromYaml` now preserves the `optimisticLock` version field (`_rev` by default) in `injectedGetFields()` so reads no longer strip it.
- `applyDerive()` now checks `hasAnySource` against the working copy so chained `derive` rules can reference earlier derived fields.
- Added the missing `introspect <file>` entry to `typed-firestore-odm --help` usage output.

## [0.8.0] - 2026-12-30

### Added
- Vector search: the `vectorValue` sentinel (also in `fieldValues`), `isVectorValueLike`, the `VectorValueLike`, `VectorDistanceMeasure`, `VectorQuerySpec`, and `FindNearestOptions` types, and `findNearest` on `TypedQuery`, `Collection`, and `CollectionGroup` with `EUCLIDEAN`, `COSINE`, and `DOT_PRODUCT` measures, pre-filters, `distanceThreshold`, and `distanceResultField`.
- Vector search on the Admin and Memory adapters (`MemoryVectorValue`, `AdapterCapabilities.supportsVectorSearch`, optional `findNearestCollection` / `findNearestCollectionGroup`). The Web adapter writes vector values; `findNearest` rejects with `UnsupportedOperationError`.
- Reactive snapshot stores `createDocumentStore` and `createQueryStore` (`ReactiveStore`, `DocumentStoreState`, `QueryStoreState`) with ref-counted listeners, `getServerSnapshot`, and `dispose`.
- Firestore Emulator integration tests for realtime subscriptions on the Admin and Web adapters.

### Fixed
- `typed-firestore-odm validate` now rejects the `--dry-run` and `--mode` options instead of ignoring them.
- YAML Playground: the download object URL is revoked after the click is handled, and sandbox buttons are disabled when there is no sandbox model.
- v0.7.0 documentation: added the missing `onSnapshot` rows to the API tables and deep links for realtime and schema diff in the README.

## [0.7.0] - 2026-12-30

### Added
- Realtime subscriptions (`onSnapshot`) on the Admin, Web, and Memory adapters, exposed by `Document`, `Collection`, `CollectionGroup`, and `TypedQuery` (archive records through `archive.query().onSnapshot()`). Query listeners receive `meta.changes` (`SnapshotChange`: `added` / `modified` / `removed`), apply soft-delete filtering and read migrations, and return an `Unsubscribe` function.
- Optional `FirestoreAdapter` methods `subscribeDocument`, `subscribeCollection`, and `subscribeCollectionGroup`, plus `AdapterCapabilities.supportsRealtime`.
- Declarative Schema Diff & Migration Planner (`diffModelsConfig`, `diffModelsYaml`, `formatSchemaDiff`) in `@blueheartsworkshop/typed-firestore-odm/codegen`, and the CLI command `typed-firestore-odm diff <before> <after>` with `--json`, `--markdown`, `--fail-on-breaking`, and `--suggest-migrations`.

### Changed
- The GitHub Pages YAML Playground now has 7 tabs: the 5 artifacts, a Live Sandbox driven by in-memory `onSnapshot`, and a real-time Schema Diff against the selected preset.

## [0.6.0] - 2026-12-30

### Added
- Zero-codegen static typing via `Register` / `RegisteredModels` module augmentation on `@blueheartsworkshop/typed-firestore-odm/yaml` and `@blueheartsworkshop/typed-firestore-odm/yaml/runtime`, enabling Prisma/TanStack-style autocomplete and strict dot-path inference without generating runtime schema files.
- Pure `.d.ts` declaration generator (`generateTypeDeclarations`, `generateTypesFromYaml`) exported from `@blueheartsworkshop/typed-firestore-odm/codegen` with zero Zod or Valibot dependency, plus CLI flags `--types-only`, `--no-register`, and `odm.config.yaml` options `typesOnly` / `typesOut`.
- Browser/Edge-safe pure runtime subpath `@blueheartsworkshop/typed-firestore-odm/yaml/runtime` (`defineDatabaseFromConfig`, `buildModelsFromConfig`, `deserializeModelsConfig`) bundling zero `node:fs` and zero `yaml` parser code.
- Vite / Rollup plugin `@blueheartsworkshop/typed-firestore-odm/vite` (`typedFirestoreYaml()`, no peer dependencies, build-time only) with `virtual:typed-firestore-odm/models` compilation, HMR updates, and automatic `.d.ts` emission.
- Upgraded the browser YAML Playground on [GitHub Pages](https://blueheartsworkshop.github.io/typed-firestore-odm/playground) to 5 artifacts by adding live `odm.d.ts` declaration preview.

### Changed
- Overhauled EN/KO documentation (`README`, `docs/architecture`, `docs/comparison`, `docs/playground`, `docs/recipes`, `docs/api`, `docs/yaml-codegen`, production manuals, `llms.txt`, and architecture SVGs) and VitePress landing/explorer/diagram components to v0.6.0 across all 9 entrypoints.
- Extended `.github/workflows/release.yml` entrypoint smoke tests to cover `./dist/yaml/runtime.{mjs,cjs}` and `./dist/vite/index.{mjs,cjs}`.

## [0.5.0] - 2026-12-29

### Added
- YAML-First declarative ODM runtime loader subpath `@blueheartsworkshop/typed-firestore-odm/yaml` (`defineDatabaseFromYaml`, `loadDatabaseFromFile`, `buildModelsFromYaml`, `seedDatabase`, `compileFieldSchema`, `compileModelSchemas`) while keeping the core entrypoint zero-dependency (no `yaml`, `zod`, `firebase-admin`, or `firebase` imports).
- Extended YAML modeling syntax: `ref(target)` relation validation against defined models, parameterized scopes (`$param`), named `hooks` and `transforms` registries, declarative `seeds`, and multi-file `include` / directory loading / `odm.config.yaml` (`loadModels`, `loadModelsFromFile`, `loadModelsFromDir`, `loadOdmConfig`).
- Expanded CLI (`typed-firestore-odm`): `init --config`, `generate [input]`, `validate`, and `seed --dry-run/--mode`.

### Fixed / Hardened
- ReDoS-hardened YAML shorthand and Firestore Security Rules regex handling (`shorthand.ts`, `rules.ts`).
- Touched-path partial update validation support for Zod v4 `int` / `int32` / `uint32` formats (`touched-validation.ts`).
- Converter pipeline intersection stripping with `versionOverride` forwarding, union/discriminatedUnion member resolution, and `toFirestoreRestore` `Timestamp`↔`Date` compatibility (`pipeline.ts`).
- Browser-safe VitePress YAML Playground imports so `pnpm docs:build` bundles cleanly without Node built-ins.

### Changed
- Updated EN/KO documentation (`README`, `docs/yaml-codegen`, `docs/api`, `docs/architecture`, `docs/recipes`, `docs/testing`, `docs/comparison`, `docs/playground`, VitePress home/config, and `llms.txt`).

## [0.4.2] - 2026-12-28

### Fixed

- Reject path traversal (`.`, `..`), null bytes (`\0`), and Firestore reserved segments (`/^__.*__$/`, including `__proto__` and `__name__`) across `assertPathSegment`, `assertCollectionPath`, `Document` constructor, and YAML codegen `collectionId()`.
- Replace recursive `containsSentinel` with an iterative `WeakSet`-tracked DFS and add ancestor cycle guards to `MemoryAdapter.cloneValue` and `createEncoder` to prevent stack overflows on circular or deeply nested inputs.
- Filter excluded (`immutableFields`, `ignoreAttributesAtUpdate`, and injected `id`) paths out of `options.mergeFields` in `prepareSetWrite` so `MemoryAdapter` matches Admin/Web behavior.
- Omit prior `startAt`/`startAfter` bounds in `TypedQuery.paginate()` / `stream()` when a `cursor` is provided, preventing duplicate start bounds on Firestore Web SDK while preserving `endAt`/`endBefore`.
- Use own-property assignment (`setOwnProperty` / `setOwnValue`) in converter transforms, `createDatabase`, and adapter `aggregateQuery` maps to avoid invoking `__proto__` setters.

### Changed

- Updated EN/KO `validateOnWrite` and path segment constraint documentation in `docs/api.md` and `docs/api.ko.md`.
- Added regression tests covering all five fixes in `tests/unit/hardening.test.ts` (556/556 unit tests passing).

## [0.4.1] - 2026-12-28

### Changed

- Completed red-team & EGM verification with zero code, security, packaging, or documentation defects.
- Converted relative links in `CHANGELOG.md` to absolute GitHub URLs for npmjs.com rendering.

## [0.4.0] - 2026-12-28

### Added

- Set `unknownUpdatePath` independently to pass through, strip, or reject unmatched partial-update paths.
- Define reusable static YAML `scopes` backed by `QuerySpec`.
- Generate separate `get`, `create`, and `set` schemas with `readOnly`, `writeOnly`, and `createOnly`.
- Generate single-field index exemptions and TTL policies with `index: false` and `ttl: true`.
- Generate Firestore Security Rules with `--rules` or `generateFirestoreRules`.
- Generate typed test fixture factories with `--fixtures` or `generateFixtures`.
- Apply declarative `schemaVersion`, `versionField`, and `migrations` on converted reads using `rename`, `copy`, `default`, `coerce`, or `drop`.
- Enable in-place `softDelete` with `doc.softDelete()`, `doc.restore()`, and the `active()` and `trashed()` scopes.

## [0.3.0] - 2026-12-28

### Added

- Runtime touched-path partial update validation via `fieldSchemas` and `unknownUpdatePath` (`'allow' | 'strip' | 'error'`, `UnknownUpdatePathMode`) on `ModelOptions` and `ConverterPipelineOptions`, covering `update()`, `bulkUpdate()`, `tx.update()`, `batch.update()`, and merge `set()` with `merge: true` or `mergeFields`. Includes single-segment wildcard matching (`'scores.*'`), `FieldValue` sentinel validation (`increment`, `deleteField`, `serverTimestamp`, `arrayUnion`, `arrayRemove`), and `Model.extend()` merging of `fieldSchemas`.
- YAML `validateOnUpdate` (`boolean | 'strict'` at model/subcollection level, `boolean` at field level, `ValidateOnUpdateSpec`) in `@blueheartsworkshop/typed-firestore-odm/codegen`, emitting `fieldSchemas` (Zod and Valibot; prunes `immutable` / `ignoreOnUpdate` / `validateOnUpdate: false` children and `.default()` values) and `unknownUpdatePath: 'error'` for `'strict'`.
- `MemoryAdapter` `onNonNumericIncrement` diagnostic callback (`MemoryAdapterOptions`, `NonNumericIncrementInfo`), fired after commit with cloned `previous` values whenever `increment()` overwrites a non-numeric existing field.

### Fixed

- Forward `mergeFields` through `writeData` to `toFirestoreSet` with deduplication and consistent handling of empty `mergeFields: []`.
- Reject non-finite `increment(NaN | ±Infinity)` operands across sentinel validation and full-write placeholders.
- Guard `__proto__` keys via `setOwnProperty` in `stripUpdateFields`, and prevent non-merge `MemoryAdapter.setDocument` from reading replaced document values on `increment()`.

## [0.2.0] - 2026-12-28

### Added

- Top-down declarative schema tree builder `defineSchema(tree)` (`SchemaTree`, `SchemaNode`, `SchemaModels`), property-style `Document.sub` lazy subcollection accessor, and recursive `createDatabase` collection-group collection (`CollectAllModels`, shallower keys win on collision).
- Declarative `defineModel` shorthands and lifecycle extensions: `schema` (shorthand for `schemas: { base }`), `timestamps: boolean`, `archive` alias for `archiveCollectionName`, per-field `transforms`, lifecycle `hooks`, and reusable named `scopes` on `Collection` and `CollectionGroup`.
- Declarative object queries (`QuerySpec`, `apply`, `query(spec)`, `find(spec?)`, `findOne(spec?)`) across `Collection`, `CollectionGroup`, and `ArchiveCollection` (including `select` type narrowing), plus `ArchiveCollection` query/aggregate/pagination/stream shortcuts.
- Ergonomic write and transaction helpers: `db.batch(callback)` auto-commit overload (commits on resolve, skips commit on throw), `tx.getOrThrow`, `tx.getMany`, and `doc.merge` (shorthand for `set(data, { merge: true })`).
- YAML-to-TypeScript model codegen via the `@blueheartsworkshop/typed-firestore-odm/codegen` entrypoint (`parseModelsYaml`, `generateTypeScript`, `generateFromYaml`, `generateFirestoreIndexes`, `generateIndexesFromYaml`, `YamlModelError`) and the `typed-firestore-odm` CLI (`generate <input>` with `-o`, `--schema zod|valibot`, `--indexes <path>`, `--watch`, `--check`; `init [path]`), including reusable `types:` with circular-reference detection, `union` (`z.discriminatedUnion` / `v.variant`), string constraints (`trim`, `lowercase`, `uppercase`, `pattern`), inline `immutable` / `ignoreOnUpdate` (preserving default `createdAt` protection when timestamps are enabled), and `indexes` → `firestore.indexes.json` generation; see [docs/yaml-codegen.md](https://github.com/BlueHeartsWorkShop/typed-firestore-odm/blob/main/docs/yaml-codegen.md).
- `schemas.create` stage (`create ?? set ?? base` resolution) in `SchemaSet`, `createModelSchemas`, `ConverterPipeline.toFirestoreCreate`, and `Model.isCreate` type guard.
- `writeFilters` (`WriteFilter`) on `ConverterPipeline` / `defineModel`: runs on `create` after `id` strip and before `validateWrite`, and on `set` / `update` before `stripUpdateFields` so protected fields cannot be bypassed.
- Model composition and binding helpers: `model.withSubcollections(subcollections)`, `model.extend(overrides)` (merging filters, deduplicated field lists preserving default `['id', 'createdAt']`, and subcollections), `model.bind(adapter, path?)`, and `BoundModel`.
- `createDatabase(adapter, models)` and `Database<TModels>` (`adapter`, `models`, `collections`, `groups`, `archives`, `batch()`, `transaction()`).
- Strict field-path type utilities (`FieldPath`, `PathValue`, `NumericFieldPath`, `QueryField`, `WhereValue`, `SelectResult`, `DotUpdateData`, `TypedAggregateFieldSpec`, `TypedAggregateSpec`) wired into `TypedQuery`, `Collection`, `CollectionGroup`, and `UpdateData` (`DotUpdateData` alias).
- Automatic `{ readonly id: string }` intersection in `ModelGetData<M>` when `injectId !== false` and `id` is not already declared in the schema output.
- `ReadOptions` (`{ validate?: boolean }`) on `Document.get`, `Document.getOrThrow`, `Collection.getAll`, `Collection.getMany`, `CollectionGroup.getAll`, `TypedQuery.get`, `TypedQuery.first`, `TypedQuery.paginate`, `TypedQuery.stream`, `TypedTransaction.get`, and `ConverterPipeline.fromFirestoreGet` to skip schema validation on trusted reads.
- `Collection.getMany(ids, options?)` backed by adapter `getDocuments(paths)` (`db.getAll` on Admin SDK, chunked `documentId() in [...]` queries of 30 on Web SDK).
- Server-side aggregations on `TypedQuery`, `Collection`, and `CollectionGroup`: `aggregate(spec)`, `count()`, `sum(field)`, and `average(field)` backed by `aggregateCollection` / `aggregateCollectionGroup`.
- Bulk write helpers on `Collection`: `bulkCreate`, `bulkUpdate`, and `bulkDelete` with auto-chunking (up to 500 writes per batch) and configurable `chunkSize` / `concurrency`.
- Field projection with `select(...fields)` on `TypedQuery`, `Collection`, and `CollectionGroup` (defaults `validate` to `false` unless explicitly overridden).
- Cursor-based pagination (`paginate`) and async iteration (`stream`) on `TypedQuery`, `Collection`, and `CollectionGroup`.
- Vitest v5 benchmark suite (`pnpm bench`) covering `ConverterPipeline` hot paths and in-memory `Collection` I/O operations.
- `@blueheartsworkshop/typed-firestore-odm/memory` subpath export (the root export remains).

### Security

- FieldValue sentinels are branded with `Symbol.for('typed-firestore-odm.fieldValue')`, so plain JSON can no longer pose as a sentinel.
- A write that no sentinel placeholder can validate now throws `SchemaValidationError` instead of writing the unvalidated input, and keys stripped by the schema are not restored.

### Fixed

- `Model.extend()` now consistently preserves the default `immutableFields: ['createdAt']` protection (matching `defineModel`), and `fromFirestoreGet` augments `id` after validation when `injectId !== false` and the schema does not declare `id`.
- Merge `set` takes `ModelMergeSetInput<M>` (no dot-path keys), and the automatic `updatedAt` field is added to `mergeFields`.
- `injectId: false` keeps the caller's `id` on writes.
- `paginate()` / `stream()` keep explicit `orderBy('__name__')` ordering, add missing inequality and document-key ordering, and reject `limit()` / `limitToLast()`. Saved cursors may need to restart from the first page.
- Adapter parity: Admin `getDocuments()` reads in chunks of 500; Web `getDocuments()` normalizes paths and limits concurrency to 20; Web transactions reuse `tx.get()` results for `create` checks and report `code: 'already-exists'`; all adapters apply the last `select()` and support an empty one; Memory matches Firestore for `!= null` and repeated cursors.

### Changed

- Split the core into modules with no circular imports and no runtime `core` → `adapters` imports.

- Hot-path optimizations in `ConverterPipeline`: precomputed flat/nested exclusion lookup and timestamp field names, zero-copy `stripUpdateFields` when no nested exclusions match, and a `containsSentinel` fast path that avoids deep cloning on plain writes.
- Updated repository metadata and documentation links to `BlueHeartsWorkShop/typed-firestore-odm`.

## [0.1.0] - 2026-12-27

Initial clean-room release.

### Added

- `defineModel` with `base` / `get` / `set` schemas based on Standard Schema v1 (Zod v4, Valibot, ArkType, and others).
- `Collection`, `Document`, immutable `TypedQuery` builders, type-safe subcollections, and `CollectionGroup`.
- Converter pipeline with `raw`, `get`, `create`, `set`, `update`, and `archive` modes plus restore conversion: read filters, immutable fields, update exclusions, ID and parent ID injection, automatic timestamps, and read/write validation.
- `ArchiveCollection` soft delete with transactional archive and restore, and permanent `purge`.
- `runTypedTransaction` and `createTypedBatch`.
- SDK-independent field values (`serverTimestamp`, `increment`, `arrayUnion`, `arrayRemove`, `deleteField`) with `WithFieldValue` typing.
- Adapters: Firebase Admin SDK (`@blueheartsworkshop/typed-firestore-odm/admin`), Firebase Web SDK (`@blueheartsworkshop/typed-firestore-odm/web`), and in-memory.
- Zod helpers (`@blueheartsworkshop/typed-firestore-odm/zod`).
- ESM and CommonJS builds; `firebase-admin`, `firebase`, and `zod` as optional peer dependencies.

[Unreleased]: https://github.com/BlueHeartsWorkShop/typed-firestore-odm/compare/v1.2.0...HEAD
[1.2.0]: https://github.com/BlueHeartsWorkShop/typed-firestore-odm/compare/v1.1.0...v1.2.0
[1.1.0]: https://github.com/BlueHeartsWorkShop/typed-firestore-odm/compare/v1.0.0...v1.1.0
[1.0.0]: https://github.com/BlueHeartsWorkShop/typed-firestore-odm/compare/v0.9.0...v1.0.0
[0.9.0]: https://github.com/BlueHeartsWorkShop/typed-firestore-odm/compare/v0.8.0...v0.9.0
[0.8.0]: https://github.com/BlueHeartsWorkShop/typed-firestore-odm/compare/v0.7.0...v0.8.0
[0.7.0]: https://github.com/BlueHeartsWorkShop/typed-firestore-odm/compare/v0.6.0...v0.7.0
[0.6.0]: https://github.com/BlueHeartsWorkShop/typed-firestore-odm/compare/v0.5.0...v0.6.0
[0.5.0]: https://github.com/BlueHeartsWorkShop/typed-firestore-odm/compare/v0.4.2...v0.5.0
[0.4.2]: https://github.com/BlueHeartsWorkShop/typed-firestore-odm/compare/v0.4.1...v0.4.2
[0.4.1]: https://github.com/BlueHeartsWorkShop/typed-firestore-odm/compare/v0.4.0...v0.4.1
[0.4.0]: https://github.com/BlueHeartsWorkShop/typed-firestore-odm/compare/v0.3.0...v0.4.0
[0.3.0]: https://github.com/BlueHeartsWorkShop/typed-firestore-odm/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/BlueHeartsWorkShop/typed-firestore-odm/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/BlueHeartsWorkShop/typed-firestore-odm/releases/tag/v0.1.0
