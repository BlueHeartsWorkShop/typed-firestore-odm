# Architecture

`typed-firestore-odm` is a TypeScript ODM that layers schema validation, conversion, and typed Firestore operations over a small adapter interface. The public API is exported from `src/index.ts`; Firebase-specific adapters also have dedicated `typed-firestore-odm/admin` and `typed-firestore-odm/web` entry points.

## Models and schema types

`defineModel({ name, schemas, ...options })` creates a `Model`. A `SchemaSet` contains a required `base` Standard Schema v1 schema and optional `get` and `set` schemas. `base` is used when a stage-specific schema is omitted. Standard Schema input and output types determine accepted writes and returned read values, so Zod v4 and Valibot schemas work without a library-specific core integration.

Model options also configure `readFilters`, `immutableFields`, `ignoreAttributesAtUpdate`, `injectId`, `parentalIdField`, timestamps, and `validateOnGet` / `validateOnWrite`. Models can declare named `subcollections`; `Document.subcollection(key)` resolves the corresponding model under that document.

## Core objects

- **`Model`** creates top-level `Collection`, `CollectionGroup`, and `ArchiveCollection` instances for an adapter.
- **`Collection`** creates document references and supports `create`, `getAll`, and typed query construction. `TypedQuery` supports where, ordering, limits, and cursor constraints, with `get`, `getRaw`, and `first` readers.
- **`CollectionGroup`** queries all collections matching the model's collection ID.
- **`Document`** exposes `get`, `getRaw`, `getOrThrow`, `exists`, `create`, `set`, `update`, `delete`, `archive`, and declared subcollections.
- **`ArchiveCollection`** holds archived records in a sibling collection. `archiveDocument` moves a record into the archive through a typed transaction; `restore(id, targetCollection)` moves it back, and `purge(id)` permanently deletes it.

## Converter pipeline

`ConverterPipeline` validates and transforms data at six modes: `raw`, `get`, `create`, `set`, `update`, and `archive`. Read processing can inject the document ID and parent ID and apply read filters. Write processing applies the appropriate schema, immutable and ignored field rules, and timestamp fields. Restore removes archive metadata and writes the updated timestamp when configured. Validation preserves FieldValue sentinels through schema processing so server transforms can be used in writes.

## Adapters and writes

`FirestoreAdapter` is the boundary used by core objects:

- `createAdminAdapter(db)` maps operations to `firebase-admin/firestore`.
- `createWebAdapter(db)` maps operations to `firebase/firestore`.
- `createMemoryAdapter()` supplies an in-memory implementation, including queries, batches, and transactions.

`runTypedTransaction(adapter, callback)` wraps adapter transactions in `TypedTransaction`; `createTypedBatch(adapter)` returns a `TypedBatch`. Both support model-aware document reads and create, set, update, delete, and archive operations. A write must use the same adapter as its transaction or batch.

The exported sentinel helpers are `serverTimestamp()`, `increment(operand)`, `arrayUnion(...elements)`, `arrayRemove(...elements)`, and `deleteField()`. Each adapter encodes these into its native Firestore field value. The Web and Admin SDK adapters are optional peer integrations; the memory adapter is available from the main entry point.

## Source layout

```text
src/
  core/        Models, collections, documents, archives, transactions
  converters/  Schema and Firestore conversion pipeline
  schema/      Standard Schema v1 validation helpers
  adapters/    Adapter contract and Admin, Web, and memory implementations
  types/       Schema, Firestore sentinel, and path types
  zod/         Optional Zod helper exports
tests/
  unit/        Vitest tests using the memory adapter
  emulator/    Vitest integration tests for Admin and Web adapters
```

## Development checks

```sh
pnpm build
pnpm typecheck
pnpm test
pnpm test:emulator:exec
```

`test:emulator:exec` starts the Firestore Emulator with Firebase CLI and runs the integration suite against both SDK adapters.
