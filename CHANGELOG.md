# Changelog

[한국어](./CHANGELOG.ko.md)

All notable changes to this project are documented in this file. The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project follows [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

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

[Unreleased]: https://github.com/blueheart0/typed-firestore-odm/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/blueheart0/typed-firestore-odm/releases/tag/v0.1.0
