[한국어](./converters.ko.md)

# Converters

![ConverterPipeline read and write modes](./images/converter-pipeline-en.svg)

Every read and write through a model passes through its `ConverterPipeline`. Related: [Architecture](./architecture.md) · [API reference](./api.md)

## Modes

`ConverterMode` has six values: `raw`, `get`, `create`, `set`, `update`, `archive`. Restore is a separate method, `toFirestoreRestore`, not a seventh mode (it receives `mode: 'create'` in its context).

| Mode | Method | Schema | Removes | Adds |
| --- | --- | --- | --- | --- |
| `raw` | `fromFirestoreRaw` | — | — | — |
| `get` | `fromFirestoreGet` | `get ?? base` | whatever the schema strips | `id` (`injectId !== false`) |
| `create` | `toFirestoreCreate` | `create ?? set ?? base` | `id` (`injectId !== false`) | `createdAt`, `updatedAt`, `parentalId` |
| `set` | `toFirestoreSet` | `set ?? base` (non-merge only) | protected fields | `updatedAt` |
| `update` | `toFirestoreUpdate` | not validated | protected fields | `updatedAt` |
| `archive` | `toFirestoreArchive` | not validated | `id` (`injectId !== false`) | `archivedAt`, `updatedAt` |
| restore | `toFirestoreRestore` | not validated | `id` (`injectId !== false`), `archivedAt` | `updatedAt` |

"Protected fields" are `id`, `immutableFields` and `ignoreAttributesAtUpdate`.

### `raw`

Returns stored data unchanged. Used by `getRaw()`.

### `get`

1. Copies the data and sets `id` to the document ID, overriding a stored `id` (skipped with `injectId: false`).
2. Runs `readFilters` in order.
3. Validates with `get ?? base` (skipped with `validateOnGet: false` or per-call `{ validate: false }`).

The result is the schema **output**, so two things follow:

- Schema libraries that strip unknown keys (Zod's `z.object` does) remove `id`, timestamps and `parentalId` unless the `get` schema declares them.
- Stored dates come back as SDK `Timestamp` objects, which `z.date()` rejects. Declare them with `timestampSchema()` or `dateOrTimestampSchema()` in the `get` schema, or convert them in a read filter.

The schema must return a plain object, otherwise a `TypeError` is thrown.

### `create`

1. Removes `id` from the input when ID injection is enabled. With `injectId: false`, the caller-supplied `id` goes through the regular filters and schema.
2. Runs `writeFilters` in order (after `id` strip, before validation).
3. Validates with `create ?? set ?? base` and uses the schema output (transforms and defaults apply).
4. Sets `createdAt` and `updatedAt` to `serverTimestamp()`, overwriting supplied values.
5. Adds `parentalId` for nested documents, unless you supplied it in either the filtered input or the validated output.

### `set`

Runs `writeFilters` in order **before** `stripUpdateFields` so a filter cannot bypass protected field removal. A non-merge `set` then removes protected fields, validates with `set ?? base`, removes them again, and adds `updatedAt`.

With `merge: true` or `mergeFields`, validation is skipped. The payload type is `ModelMergeSetInput<M>`, a nested partial input that accepts sentinels. Use nested objects for the payload and dot paths in the `mergeFields` mask.

> [!WARNING]
> A non-merge `set` replaces the document, and `createdAt` is protected by default. Overwriting an existing document this way **removes its `createdAt`** (and `parentalId`, unless supplied). Use `update` or a merge `set` to keep them.

Because protected fields are removed before validation, a `set` schema that *requires* `id` or `createdAt` will reject a non-merge `set`.

With `mergeFields`, only the masked paths are written. When automatic timestamps are enabled, the ODM adds the configured update timestamp field (`updatedAt` by default) to the mask.

### `update`

Runs `writeFilters` in order **before** `stripUpdateFields` (so a filter cannot bypass protected field removal), removes protected fields, and adds `updatedAt`. **No validation**: an update can store data that a later `get()` rejects.

### `archive`

Copies the stored data, removes the injected `id` when injection is enabled, and sets `archivedAt` and `updatedAt`. All other fields are kept, including `createdAt` and `parentalId`.

### `restore`

Removes `archivedAt` and the injected `id` when injection is enabled, then sets `updatedAt`. `createdAt` is preserved. Nothing is re-validated and `parentalId` is not recomputed, so restoring into a different parent keeps the old value.

## Read filters

```ts
type ReadFilter = (data: Record<string, unknown>, context: ReadContext) => Record<string, unknown>;

interface ReadContext {
  readonly id: string;
  readonly path: string;
  readonly parentId?: string | undefined;
}
```

Filters are chained: each one receives the previous one's result. They run **before** validation, so the `get` schema must describe the filtered shape.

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

## Write filters

```ts
type WriteFilter = (data: Record<string, unknown>, context: WriteContext) => Record<string, unknown>;

interface WriteContext {
  readonly id?: string | undefined;
  readonly path?: string | undefined;
  readonly parentId?: string | undefined;
  readonly mode: Exclude<ConverterMode, 'raw' | 'get'>;
}
```

Write filters are chained in order on `create`, `set`, and `update`. They do **not** run on `archive` or `restore`.

- On `create`: runs **after** `id` is stripped and **before** `validateWrite` (using `schemas.create ?? schemas.set ?? schemas.base`).
- On `set` (merge and non-merge): runs **before** `stripUpdateFields`, so protected fields cannot be bypassed by a filter.
- On `update`: runs **before** `stripUpdateFields`, so protected fields cannot be bypassed by a filter.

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

## Field protection

`immutableFields` (default `['id', 'createdAt']`) and `ignoreAttributesAtUpdate` (default `[]`) behave the same way: matching keys are silently removed from `set` and `update` data. They do not affect `create`.

- **Passing `immutableFields` replaces the default.** Repeat `'createdAt'` if it should stay protected. `id` is always removed.
- A field is removed if its dotted path **equals** a protected name or **starts with** `<name>.`. The path is the same whether you write a dot-notation key (`'profile.email'`) or nest plain objects (`{ profile: { email } }`).
- Only plain objects are inspected. Arrays, `Date`, `Uint8Array`, timestamps and `FieldValue` sentinels are left as values.
- A parent object that stripping leaves empty is omitted, so it is not written as `{}`. An empty object you pass yourself is kept.
- **Hot-path note:** when no protected field uses dot notation, `stripUpdateFields` scans only top-level keys and returns the input object unchanged (zero-copy) if no excluded key is present.

With `immutableFields: ['createdAt', 'profile.email']`:

| Input to `update` | Removed? |
| --- | --- |
| `{ 'profile.email': 'x' }` | yes |
| `{ 'profile.email.domain': 'x' }` | yes |
| `{ 'profile.name': 'x' }` | no |
| `{ profile: { email: 'x', name: 'Ada' } }` | `email` only |
| `{ profile: { email: 'x' } }` | yes — the emptied `profile` is omitted too |

Protecting `'profile'` removes both `profile` and every `profile.*` key. These are client-side conveniences, not a security boundary; enforce immutability in Firestore Security Rules.

> [!WARNING]
> Stripping changes the payload, not how Firestore writes it. `update()` with a nested object **replaces that whole map**, so `update({ profile: { name: 'Ada' } })` also deletes the stored `profile.email`. Use dot-notation keys (`'profile.name'`) or a merge `set` to keep it. A non-merge `set` replaces the whole document.

## Timestamps

```ts
defineModel({
  name: 'articles',
  schemas,
  timestamps: {
    enabled: true,                 // default
    createdAtField: 'created',     // default 'createdAt'
    updatedAtField: 'modified',    // default 'updatedAt'
    archivedAtField: 'removed',    // default 'archivedAt'
  },
  immutableFields: ['id', 'created'],
});
```

- A renamed `createdAtField` is **not** protected automatically. Add it to `immutableFields`, as above.
- `enabled: false` stops all three timestamps from being added. Restore still removes `archivedAtField`.
- `ModelArchivedData` always types the archive field as `archivedAt`, even if you rename it.

## `parentalIdField`

Defaults to `'parentalId'`. Set a string to rename it, or `false` to disable it. It is written only by `create`, only when the document has a parent, and only if neither your input nor the schema output already contains it. It is added after validation, so the `set` schema need not declare it.

## FieldValue sentinels and validation

Sentinel factories freeze their results and brand them with `Symbol.for("typed-firestore-odm.fieldValue")`. Plain JSON cannot carry this symbol key, so a JSON object with a matching `__odmFieldValue` string is treated as ordinary data.

A schema expecting `number` would reject `increment(1)`. For `create` and non-merge `set`, the pipeline first checks for sentinels with `containsSentinel`; plain objects bypass deep cloning and validate directly. When a sentinel is present, the pipeline:

1. Copies the input, replacing each sentinel with a plain copy of it, and records its path.
2. Validates the copy. **On success**, it puts the original sentinels back into the schema output.
3. **On failure**, throws `SchemaValidationError` for any issue outside the sentinel paths.
4. If every issue is at or below a sentinel path, validates again with a placeholder for each rejected sentinel:

   | Sentinel | Placeholder |
   | --- | --- |
   | `increment(n)` | `n`, then `0` |
   | `arrayUnion(...items)`, `arrayRemove(...items)` | `[...items]` |
   | `serverTimestamp()` | a timestamp-like object, then a `Date` |
   | `deleteField()` | the key is left out |

   On success, the pipeline restores sentinels only at paths present in the schema output. Transforms, defaults, and coercion still apply to other fields, and unknown keys stripped by the schema stay removed.
5. If no placeholder satisfies the schema, the pipeline throws `SchemaValidationError`.

> [!IMPORTANT]
> Placeholders are not the values Firestore will store, so schema constraints are not enforced on sentinel results.

For strict checks such as `z.instanceof(Timestamp)` or array and numeric `.min()` constraints, use `timestampSchema()` for timestamp-like placeholders or explicitly accept sentinels with `withFieldValueSchema()`. You can put these definitions in `schemas.create` or `schemas.set` to keep a stricter read schema.

```ts
import { z } from 'zod';
import { withFieldValueSchema } from '@blueheartsworkshop/typed-firestore-odm/zod';

const schema = z.object({
  name: z.string().trim(),
  seenAt: withFieldValueSchema(z.date()),
});
```

`update` and merge writes skip validation, so sentinels pass straight to the adapter. Timestamps added by the pipeline are appended after validation and need no schema entry for writing.
