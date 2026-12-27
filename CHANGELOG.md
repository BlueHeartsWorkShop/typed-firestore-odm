# Changelog

[한국어](./CHANGELOG.ko.md)

All notable changes to this project are documented in this file. The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project follows [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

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

### Changed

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
- Adapters: Firebase Admin SDK (`typed-firestore-odm/admin`), Firebase Web SDK (`typed-firestore-odm/web`), and in-memory.
- Zod helpers (`typed-firestore-odm/zod`).
- ESM and CommonJS builds; `firebase-admin`, `firebase`, and `zod` as optional peer dependencies.

[Unreleased]: https://github.com/BlueHeartsWorkShop/typed-firestore-odm/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/BlueHeartsWorkShop/typed-firestore-odm/releases/tag/v0.1.0
