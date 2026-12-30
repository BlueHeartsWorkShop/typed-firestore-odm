[한국어](./converters.ko.md)

# Converters

<GuideDiagram variant="converter-pipeline" locale="en" />

Every read and write operation passing through a model flows strictly through its `ConverterPipeline`. The pipeline normalizes data between Firestore snapshots and application models, enforcing schema validation, field protection, timestamps, filters, and transforms.

Related: [Architecture](./architecture.md) · [API reference](./api.md)

## 6 Modes

`ConverterMode` has six values: `raw`, `get`, `create`, `set`, `update`, and `archive`. Document restoration (`restore`) is a separate method (`toFirestoreRestore`) rather than a seventh mode (it receives `mode: 'create'` in its execution context and accepts `RestoreOptions`).

| Mode | Method | Schema | Strips | Adds |
| --- | --- | --- | --- | --- |
| `raw` | `fromFirestoreRaw` | — | — | — |
| `get` | `fromFirestoreGet` | `get ?? base` | Whatever the schema strips | `id` (`injectId !== false`) |
| `create` | `toFirestoreCreate` | `create ?? set ?? base` | `id` (`injectId !== false`) | `createdAt`, `updatedAt`, `parentalId` |
| `set` | `toFirestoreSet` | `set ?? base` (non-merge only) | Protected fields | `updatedAt` |
| `update` | `toFirestoreUpdate` | Touched-path validation (`fieldSchemas`) | Protected fields | `updatedAt` |
| `archive` | `toFirestoreArchive` | Not validated | `id` (`injectId !== false`) | `archivedAt`, `updatedAt` |
| Restore | `toFirestoreRestore` | Optional (`options.validate ? (set ?? base) : none`) | `id` (`injectId !== false`), `archivedAt` | `updatedAt`, preserved `createdAt` / `parentalId` |

"Protected fields" include `id` (when ID injection is enabled), `immutableFields`, and `ignoreAttributesAtUpdate`.

---

### `raw`
Returns stored database data completely unchanged without applying ID injection, read filters, transforms, or migrations. Used by `getRaw()`.

---

### `get`
Reads a document from Firestore and transforms it into the application model shape:
1. **Migrations** — Calls `applyMigrations` when versioning or migrations are configured and runs pending migrations in memory.
2. **ID Injection** — Injects the document `id` unless `injectId: false`.
3. **Read Filters** — Executes `readFilters` in order.
4. **Field Transforms** — Applies `transforms[field].read` for each configured field with a value.
5. **Lifecycle Hook** — Runs `hooks.afterRead`.
6. **Validation** — Calls `validateSchema` with `schemas.get ?? schemas.base` when a schema is available and validation is enabled. Per-call `{ validate: false }` disables validation. If the caller omits `validate`, the pipeline uses `validateOnGet`.

::: info Schema Output & SDK Timestamps
Because validation uses the schema output:
- Object schemas that strip unknown keys (such as Zod's `z.object`) remove undeclared timestamps and `parentalId`. When ID injection is enabled, the pipeline restores `id` if the schema output omits it.
- Stored dates return as SDK `Timestamp` objects, which `z.date()` rejects. Declare them with `timestampSchema()` or `dateOrTimestampSchema()` in the `get` schema, or convert them in a read filter.
- The schema must return a plain object; otherwise, a `TypeError` is thrown.
:::

---

### `create`
Prepares a new document for insertion into Firestore:
1. **ID Stripping**: Removes `id` from the input when ID injection is enabled (`injectId !== false`). With `injectId: false`, the caller-supplied `id` passes through write filters and schema validation.
2. **Write Filters, Transforms & Hook** — Runs `writeFilters` in order, followed by `transforms[field].write` and `hooks.beforeCreate`.
3. **Validation**: Validates with `create ?? set ?? base` and adopts the schema output (applying transforms and defaults).
4. **Timestamps & Parental ID**: Overwrites `createdAt` and `updatedAt` with `serverTimestamp()`, and injects `parentalId` for nested documents (unless present in the filtered input or validated output).

---

### `set`
Writes or replaces a document:
- **Write Filters & Field Protection** — Runs `writeFilters`, strips protected fields, applies `transforms[field].write`, and runs `hooks.beforeSet`. It strips protected fields again after the hook.
- **Non-Merge `set`** — Validates with `set ?? base`, strips protected fields from the schema output, and applies the timestamp, soft-delete, and version settings.
- **Merge Write (`merge: true` or `mergeFields`)** — Filters protected paths out of `mergeFields` and validates touched paths when `fieldSchemas` is configured. The payload type is `ModelMergeSetInput<M>`, a nested partial input accepting sentinels.

::: warning Overwriting CreatedAt
A non-merge `set` replaces the entire document. Because `createdAt` is a protected field by default, overwriting an existing document this way **removes its `createdAt`** (and `parentalId`, unless supplied). Use `update()` or a merge `set` to preserve them.
:::

---

### `update`
Performs a partial document update:
1. **Input Checks** — Rejects immutable paths when `onImmutableUpdate: 'error'` and runs `assertNoPathConflicts` on the input after excluding protected fields.
2. **Write Filters, Protection, Transforms & Hook** — Runs `writeFilters`, rechecks immutable paths in `'error'` mode, and strips `immutableFields` and `ignoreAttributesAtUpdate` paths. Then it applies `transforms[field].write` and runs `hooks.beforeUpdate`.
3. **Final Protection** — Reapplies the immutable-field guard in `'error'` mode when write processors have run, strips protected fields again, and rechecks path conflicts when write processors have run.
4. **Touched-Path Validation & Timestamp** — Validates touched paths when `fieldSchemas` is configured and appends `updatedAt` when automatic timestamps are enabled.

---

### `archive` & `restore`
- **`archive`**: Copies stored data, strips the injected `id`, and sets `archivedAt` and `updatedAt` via `serverTimestamp()`. Preserves `createdAt` and `parentalId`.
- **`restore`**: Strips `archivedAt` and injected `id`, adds `updatedAt`, preserves `createdAt`, and optionally migrates (`options.migrate`) or validates (`options.validate`).

---

## Read Filters

```ts
type ReadFilter = (data: Record<string, unknown>, context: ReadContext) => Record<string, unknown>;

interface ReadContext {
  readonly id: string;
  readonly path: string;
  readonly parentId?: string | undefined;
}
```

Read filters are chained: each filter receives the previous filter's result. They run **before** validation, so the `get` schema must describe the filtered shape.

```ts
import { z } from 'zod';
import { defineModel } from '@blueheartsworkshop/typed-firestore-odm';

const Post = defineModel({
  name: 'posts',
  schemas: {
    base: z.object({ title: z.string() }),
    get: z.object({ id: z.string(), title: z.string(), authorId: z.string().optional(), slug: z.string() }),
  },
  readFilters: [
    (data, { parentId }) => ({ ...data, authorId: parentId }),
    data => ({ ...data, slug: String(data.title).toLowerCase().replaceAll(' ', '-') }),
  ],
});
```

---

## Write Filters & Lifecycle Hooks

```ts
type WriteFilter = (data: Record<string, unknown>, context: WriteContext) => Record<string, unknown>;

interface WriteContext {
  readonly id?: string | undefined;
  readonly path?: string | undefined;
  readonly parentId?: string | undefined;
  readonly mode: Exclude<ConverterMode, 'raw' | 'get'>;
}
```

Write filters run in order on `create`, `set`, and `update`. They do **not** run on `archive` or `restore`. Lifecycle hooks (`beforeCreate`, `beforeSet`, `beforeUpdate`, `afterRead`) execute at precise pipeline milestones.

`transforms` is a per-field map (`Record<fieldName, { read?, write? }>`). Each entry can define a `transforms[field].read` callback, a `transforms[field].write` callback, or both.

```ts
const User = defineModel({
  name: 'users',
  schemas: { base: userSchema },
  writeFilters: [
    (data, { mode }) => ({
      ...data,
      ...(typeof data.email === 'string' ? { emailLower: data.email.toLowerCase() } : {}),
      ...(mode === 'create' ? { schemaVersion: 1 } : {}),
    }),
  ],
});
```

---

## Field Protection & `immutableFields`

`immutableFields` (default `['id', 'createdAt']`) and `ignoreAttributesAtUpdate` (default `[]`) silently remove matching keys from `set` and `update` payloads. They do not affect `create`.

- **Replacing Defaults**: Providing `immutableFields` replaces the default list. Include `'createdAt'` explicitly if it should remain protected. `id` is always protected when injection is enabled.
- **Dot-Notation & Nested Objects**: A field is removed if its dotted path **equals** a protected name or **starts with** `<name>.`. The behavior is identical whether writing dot-notation keys (`'profile.email'`) or nested plain objects (`{ profile: { email } }`).
- **Zero-Copy Hot Path**: When no protected field uses dot notation, `stripUpdateFields` scans top-level keys and returns the input object unchanged (zero-copy) if no excluded key is present.

::: warning Nested Map Replacement
Stripping modifies the payload, not how Firestore writes maps. An `update()` with a nested object **replaces that entire map**, so `update({ profile: { name: 'Ada' } })` deletes the stored `profile.email`. Use dot-notation keys (`'profile.name'`) or a merge `set` to preserve sibling fields.
:::

---

## Partial Updates & Touched-Path Validation (`fieldSchemas`)

<GuideDiagram variant="touched-validation" locale="en" />

When performing partial updates (`update()`) or merge sets, standard full-document validation would fail because required fields are omitted. The ODM provides a robust 3-layer protection and validation mechanism:

1. **Layer 1: Path Conflict Detection (`assertNoPathConflicts`)**: Rejects overlapping ancestor-descendant keys (e.g., `{ a: { b: 1 }, 'a.b': 2 }`) to prevent Firestore write anomalies.
2. **Layer 2: Protected Field Guard**: Strips or rejects (`onImmutableUpdate: 'strip' | 'error'`) immutable and ignored update attributes.
3. **Layer 3: Touched-Path Validation (`fieldSchemas`)**: Validates only the exact dot-paths touched by the update against registered field schemas (supporting single-segment wildcards like `'scores.*'`). Unmatched paths follow `unknownUpdatePath` (`'allow'`, `'strip'`, or `'error'`).

---

## Timestamps & `parentalIdField`

- **Timestamps**: Configured via `timestamps: { enabled: true, createdAtField: 'createdAt', updatedAtField: 'updatedAt', archivedAtField: 'archivedAt' }`. Setting `enabled: false` stops automatic timestamps (though `restore` still cleans up `archivedAtField`).
- **`parentalIdField`**: Defaults to `'parentalId'`. Automatically records the parent document ID for subcollection documents on `create()`.

---

## FieldValue Sentinels and Validation

Sentinel factories (`serverTimestamp()`, `increment()`, `arrayUnion()`, `arrayRemove()`, `deleteField()`) produce frozen objects branded with `Symbol.for("typed-firestore-odm.fieldValue")`.

When sentinels are present in `create` or non-merge `set` payloads:
1. The pipeline copies the input, replacing sentinels with plain placeholder copies to satisfy type checks.
2. If validation succeeds, original sentinels are restored in the schema output.
3. If validation fails exclusively at sentinel paths, re-validation runs with valid placeholder values (`0`, `[items]`, `Date`, etc.) to allow transforms and defaults while insulating sentinel evaluation.

::: tip Using Sentinels with Strict Schemas
For strict checks like `z.instanceof(Timestamp)` or `.min()` constraints, use `timestampSchema()` or accept sentinels explicitly via `withFieldValueSchema()`.
:::
