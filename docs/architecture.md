[한국어](./architecture.ko.md)

# Architecture

![Architecture overview](./images/architecture-overview-en.svg)

`typed-firestore-odm` puts schema validation, data conversion and typed operations on top of a small adapter interface. The core never imports a Firebase SDK. Everything SDK-specific sits behind `FirestoreAdapter`.

Related: [API reference](./api.md) · [Converters](./converters.md) · [Adapters](./adapters.md) · [Releasing](./releasing.md)

## Layers

```mermaid
flowchart TD
  subgraph Core["ODM core (src/core)"]
    Model --> Collection
    Model --> CollectionGroup
    Model --> ArchiveCollection
    Collection --> Document
    Collection --> TypedQuery
    CollectionGroup --> TypedQuery
    Tx["TypedTransaction / TypedBatch"] --> Document
  end

  Core --> Pipeline["Converter pipeline (src/converters)"]
  Pipeline --> Schema["Standard Schema v1 helpers (src/schema)"]
  Core --> Adapter["FirestoreAdapter (src/adapters/types.ts)"]

  Adapter --> Admin["createAdminAdapter → firebase-admin/firestore"]
  Adapter --> Web["createWebAdapter → firebase/firestore"]
  Adapter --> Memory["createMemoryAdapter → in-process Map"]
```

| Layer | Source | Responsibility |
| --- | --- | --- |
| Core | `src/core/` | Models, references, queries, archives, transactions, batches |
| Converter pipeline | `src/converters/` | Read filters, field protection, timestamps, parent ID, validation calls |
| Schema helpers | `src/schema/` | Synchronous and asynchronous Standard Schema v1 validation |
| Adapter | `src/adapters/` | Reads, writes, queries, transactions; encodes `FieldValue` sentinels |
| Types | `src/types/` | Sentinels, schema inference, path utilities |
| Zod helpers | `src/zod/` | Optional schema helpers |

The core passes plain data containing ODM sentinels to the adapter. The adapter turns each sentinel into the native SDK value.

## Module layout

`src/` has no circular imports, and `src/core/` has no runtime imports from `src/adapters/` (only adapter types).

| Module | Contents |
| --- | --- |
| `core/model-types.ts` | Model type definitions and inference |
| `core/errors.ts` | `DocumentNotFoundError` |
| `core/query.ts` | `TypedQuery`, pagination and streaming |
| `core/references.ts` | `Collection`, `Document`, `ArchiveCollection` |
| `core/archiving.ts` | Transactional archive step shared by references and transactions |
| `types/object-path.ts` | Field-path read and projection helpers, shared by core and adapters |
| `types/firestore-values.ts` | Sentinels and `TimestampLike` |
| `yaml/runtime-schema.ts` | YAML field schema compilation to Standard Schema v1 (`compileFieldSchema`, `compileModelSchemas`, `CompiledModelSchemas`) |
| `yaml/runtime-db.ts` | YAML runtime database builder and seeder (`defineDatabaseFromYaml`, `loadDatabaseFromFile`, `buildModelsFromYaml`, `seedDatabase`, `SeedOptions`, `SeedResult`, `HookRegistry`, `TransformRegistry`, `RuntimeYamlOptions`, `LoadedModels`, `OdmConfig`, `FieldSpec`, `ModelSpec`, `ModelsConfig`, `SeedEntry`, `YamlScopeSpec`, `SchemaLibrary`) |

`core/collection.ts`, `core/document.ts` and `core/archive-collection.ts` only re-export from these modules.

`codegen/loader.ts`, `codegen/shorthand.ts`, `codegen/yaml-validator.ts` — YAML codegen pipeline components.

## Entrypoint isolation

| Import | Contents | Imports at runtime |
| --- | --- | --- |
| `typed-firestore-odm` | Core, types, schema helpers, converters, adapter **types**, memory adapter, **yaml** | No Firebase SDK, no Zod, no `yaml` (runtime `yaml` package required only for `./yaml` entrypoint) |
| `@blueheartsworkshop/typed-firestore-odm/admin` | `createAdminAdapter` | `firebase-admin/firestore` |
| `@blueheartsworkshop/typed-firestore-odm/web` | `createWebAdapter` | `firebase/firestore` |
| `@blueheartsworkshop/typed-firestore-odm/memory` | `createMemoryAdapter`, `MemoryTimestamp` (also exported from the root) | No Firebase SDK, no Zod |
| `@blueheartsworkshop/typed-firestore-odm/yaml` | YAML runtime: `defineDatabaseFromYaml`, `loadDatabaseFromFile`, `buildModelsFromYaml`, `seedDatabase`, compiler utilities | `yaml` (npm package) at runtime; compiles YAML to Standard Schema v1 — no `zod`/`valibot` required |
| `@blueheartsworkshop/typed-firestore-odm/zod` | Zod schema helpers | `zod` |

- `firebase-admin`, `firebase` and `zod` are optional peer dependencies. Install only what you import.
- The root entrypoint does **not** re-export `createAdminAdapter` or `createWebAdapter`. A browser bundle therefore cannot pull in the Admin SDK through the root import.
- Each entrypoint ships as both ESM and CommonJS with type declarations.
- `src/index.ts` / `dist/index.*` remains **100% free** of `firebase-admin`, `firebase`, `zod`, and `yaml` dependencies.

## Read data flow

```mermaid
sequenceDiagram
  participant App
  participant Doc as Document / TypedQuery
  participant A as Adapter
  participant P as ConverterPipeline
  participant S as Schema (get ?? base)

  App->>Doc: get()
  Doc->>A: getDocument / queryCollection
  A-->>Doc: snapshot
  Doc->>P: fromFirestoreRaw(data)
  Doc->>P: fromFirestoreGet(data, {id, path, parentId})
  P->>P: inject id (unless injectId: false)
  P->>P: apply readFilters in order
  P->>S: validate (unless validateOnGet: false)
  S-->>App: schema output
```

`getRaw()` stops after `fromFirestoreRaw`, which returns the stored data unchanged: no `id`, no filters, no validation. A missing document yields `undefined` (`Document`) or is left out of the result (queries).

## Write data flow

```mermaid
flowchart LR
  create["create()"] --> c1["remove id (unless injectId: false)"] --> c2["validate (create ?? set ?? base)"] --> c3["add createdAt, updatedAt, parentalId"]
  set["set()"] --> s1["remove protected fields"] --> s2["validate, then remove protected fields again"] --> s3["add updatedAt"]
  merge["set(merge) / update()"] --> m1["remove protected fields"] --> s3
  c3 --> enc["Adapter encodes sentinels"]
  s3 --> enc
  enc --> db[(Firestore)]
```

`update()` and merge writes are **not validated**, because Standard Schema v1 has no partial validation.

Archive and restore each run in a transaction:

```mermaid
sequenceDiagram
  participant App
  participant T as Transaction
  participant Src as Source collection
  participant Arc as Archive collection

  App->>T: archive()
  T->>Src: get
  T->>Arc: create (+ archivedAt, updatedAt)
  T->>Src: delete

  App->>T: restore(id, target)
  T->>Arc: get
  T->>Src: create (- archivedAt, + updatedAt)
  T->>Arc: delete
```

If the document to move does not exist, `DocumentNotFoundError` is thrown. If the destination already exists, `create` fails and nothing is moved.

## Path resolution and `parentalId`

Paths are normalized with `joinPath`, which drops empty segments. Model names, archive collection names and document IDs must each be a single segment (non-empty, no `/`).

```text
users                                    Collection   parentId: undefined
users/ada                                Document     parentId: undefined
users/ada/posts                          Collection   parentId: "ada"
users/ada/posts/p1                       Document     parentId: "ada"
users/ada/posts/p1/comments              Collection   parentId: "p1"
users/ada/posts/p1/comments/c1           Document     parentId: "p1"
```

- `doc.subcollection(key)` looks up `model.subcollections[key]` and builds `<doc path>/<child model name>`. The path uses the child's `name`, not the key.
- On `create`, the immediate parent document ID is written to `parentalId` (configurable or disabled with `parentalIdField`). A value you supply yourself is kept.
- `set` does not add it. A non-merge `set` on a nested document drops the stored `parentalId` unless your data includes it.
- On read, `parentId` is derived from the snapshot path and passed to `readFilters`. It is not added to the result automatically.
- `CollectionGroup` queries every collection whose ID equals `model.name`, at any depth. Each result gets its own `id`, `path` and `parentId`. This includes unrelated collections that happen to share the name.

Sibling archive paths replace the last collection segment: `users/ada/posts` → `users/ada/archived_posts`.

## Transaction and batch atomicity

| Operation | Admin | Web | Memory |
| --- | --- | --- | --- |
| Transaction | Native | Native, with writes buffered until the callback returns | Optimistic, up to 5 attempts |
| Batch | Native `WriteBatch` | `WriteBatch`, or a transaction if it contains a `create` | All-or-nothing copy of the store |
| `create` on an existing document | Fails | Fails | Fails |

The Web SDK has no `create` on transactions or batches. The Web adapter therefore:

1. Reads every `create` target inside a transaction.
2. Throws `Document already exists: <path>` if one exists.
3. Applies all buffered writes, using `set` for each `create`.

As a result, a Web batch containing `create` needs a server connection and read permission on the created paths. See [Adapters](./adapters.md).

Rules that apply to all typed transactions:

- Do every read before the first write. `tx.archive()` reads and then writes, so it counts as both: call it after all other reads, and at most once per transaction.
- The callback may run more than once on contention. Keep it free of side effects.
- Every reference must use the same adapter instance as the transaction or batch, otherwise a `TypeError` is thrown.
