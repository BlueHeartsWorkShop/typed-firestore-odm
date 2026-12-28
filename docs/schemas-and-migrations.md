[한국어](./schemas-and-migrations.ko.md)

# Schemas & Migrations Manual

Operational manual for designing Standard Schema v1 models, handling dates and `FieldValue` sentinels, protecting fields, and running zero-downtime schema evolutions with `typed-firestore-odm`.

Related: [Converters](./converters.md) · [API reference](./api.md) · [Adapters](./adapters.md) · [Transactions & errors](./transactions-and-errors.md) · [Queries & performance](./queries-and-performance.md) · [Testing](./testing.md)

---

## 1. Schema splitting (`base` vs `get` vs `set` vs `create`)

Every model accepts a `SchemaSet` implementing [Standard Schema v1](https://standardschema.dev/):

```ts
export interface SchemaSet<
  TBase extends AnyStandardSchema = AnyStandardSchema,
  TGet extends AnyStandardSchema | undefined = TBase,
  TSet extends AnyStandardSchema | undefined = TBase,
  TCreate extends AnyStandardSchema | undefined = TSet,
> {
  readonly base: TBase;
  readonly get?: TGet | undefined;
  readonly set?: TSet | undefined;
  readonly create?: TCreate | undefined;
}
```

### Resolution rules in `ConverterPipeline`

| Operation | Schema selected | Validation toggle | Failure behavior |
| --- | --- | --- | --- |
| `get()`, `getOrThrow()`, `getMany()`, `query().get()`, `first()`, `paginate()`, `stream()` | `schemas.get ?? schemas.base` | `validateOnGet !== false` and `options?.validate !== false` (defaults to `false` when `select()` is present) | Throws `SchemaValidationError` (or `TypeError` if output is not a plain object) |
| `getRaw()`, `query().getRaw()`, `archive.get()`, `archive.getAll()` | None | Never validated | Returns stored data unchanged |
| `create()`, `bulkCreate()`, `tx.create()`, `batch.create()` | `schemas.create ?? schemas.set ?? schemas.base` | `validateOnWrite !== false` | Throws `SchemaValidationError` (or `TypeError` if output is not a plain object) |
| `set(data)` (non-merge) | `schemas.set ?? schemas.base` | `validateOnWrite !== false` | Throws `SchemaValidationError` |
| `set(data, { merge: true })` / `set(data, { mergeFields })` | `fieldSchemas` (touched paths only) | Skipped unless `fieldSchemas` is set (and `validateOnWrite !== false`) | `writeFilters` run; protected fields stripped; `updatedAt` added |
| `update()`, `bulkUpdate()`, `tx.update()`, `batch.update()` | `fieldSchemas` (touched paths only) | Skipped unless `fieldSchemas` is set (and `validateOnWrite !== false`) | `writeFilters` run; protected fields stripped; `updatedAt` added |
| `doc.archive()`, `archiveCollection.restore(id, targetCollection)` | None | Skipped | `id` (and `archivedAt` on restore) stripped; timestamps updated |

### Why splitting matters

A single `base` schema rarely matches both reads and writes in Firestore:

1. **Reads** include server-injected fields (`id`, `createdAt`, `updatedAt`, `parentalId`) and return dates as SDK `Timestamp` objects rather than `Date`.
2. **Writes** must omit protected fields (`id`, `createdAt`) because `ConverterPipeline` strips them *before* validating a non-merge `set` and ignores `id` on `create`. Requiring `id` or `createdAt` in `set` causes every `create` and non-merge `set` to fail.
3. **Reads** run *after* `readFilters`, so `get` must describe the post-filter output shape (including migrated or computed fields).
4. **Writes** may accept `Date` or `FieldValue` sentinels (such as `increment(1)` or `serverTimestamp()`), and may apply defaults or normalization transforms.

### Recommended 3-schema pattern

```ts
import { z } from 'zod';
import { defineModel } from '@blueheartsworkshop/typed-firestore-odm';
import { createModelSchemas, dateOrTimestampSchema, timestampSchema } from '@blueheartsworkshop/typed-firestore-odm/zod';

const userBase = z.object({
  email: z.string().email(),
  displayName: z.string().min(1),
  role: z.enum(['member', 'admin']),
  loginCount: z.number().int().nonnegative(),
});

const userGet = userBase.extend({
  id: z.string(),
  createdAt: timestampSchema(),
  updatedAt: timestampSchema(),
  lastLoginAt: timestampSchema().optional(),
  schemaVersion: z.number().int().default(1),
});

const userSet = userBase.extend({
  role: z.enum(['member', 'admin']).default('member'),
  loginCount: z.number().int().nonnegative().default(0),
  lastLoginAt: dateOrTimestampSchema().optional(),
  schemaVersion: z.literal(1).default(1),
});

export const User = defineModel({
  name: 'users',
  schemas: createModelSchemas({
    base: userBase,
    get: userGet,
    set: userSet,
  }),
});
```

> [!IMPORTANT]
> Any schema stage must output a **plain object** (`isPlainObject(value) === true`). Returning a primitive, array, `null`, or class instance throws `TypeError: A Firestore document schema must return an object`.

> [!NOTE]
> `Model` also exposes synchronous type guards created from each stage: `User.isBase(value)`, `User.isGet(value)`, `User.isSet(value)`, and `User.isCreate(value)`. Because `safeValidateSchema` is synchronous, passing an async schema (one whose `~standard.validate()` returns a Promise/thenable) throws `Error: Schema validation is asynchronous. Use safeValidateSchemaAsync`.
>
> Pair `readFilters` with `writeFilters` when writes need normalization, derived search fields (such as `emailLower`), or automatic `schemaVersion` stamping. On `create`, `writeFilters` run after `id` is stripped and before `create ?? set ?? base` validation; on `set` and `update`, they run before `stripUpdateFields` so protected fields cannot be bypassed.

---

### Generated read, create, and set schemas

Use YAML `readOnly` for fields that appear only in `get`, `writeOnly` for fields accepted by `create` and `set`, and `createOnly` for fields returned by `get` and accepted by `create`. Static `createOnly` paths are added to `immutableFields`. Add `immutable: true` to protect a `readOnly` field from partial writes. A `writeOnly` field can still appear in raw or unvalidated reads. See [YAML Codegen](./yaml-codegen.md#field-access-modifiers).

### In-place soft deletion

Enable `softDelete: true` to use `deletedAt`, or set `softDelete: { field: 'removedAt' }` for a custom top-level field. Creates and full sets default the marker to `null` and preserve an explicit non-null value. `doc.softDelete()` writes `serverTimestamp()` and `doc.restore()` writes `null`. Both return `Promise<void>`; transactions and typed batches expose corresponding synchronous `softDelete(doc)` and `restore(doc)` queueing methods.

The methods use the update pipeline, including write hooks and timestamp handling. The configured marker accepts `null` and the server timestamp sentinel during touched-path validation even with `unknownUpdatePath: 'error'`. Keep the marker out of update exclusions. To expose the marker in a validated read, declare a nullable timestamp-compatible field in the get schema. Make it optional for legacy documents without a marker.

Normal reads and queries include both states. For filters use `collection.scopes.active()` (marker equals `null`) or `collection.scopes.trashed()` (marker differs from `null`). Backfill a missing marker with `null` before relying on the active query for legacy documents. See [Static scopes](./yaml-codegen.md#static-scopes).

---

## 2. Choosing Zod v4 vs Valibot

`typed-firestore-odm` depends only on `@standard-schema/spec`. Zod (`@blueheartsworkshop/typed-firestore-odm/zod`) is an optional peer dependency (`>=3.24.0 || >=4.0.0`).

| Criterion | Zod v4 (`@blueheartsworkshop/typed-firestore-odm/zod`) | Valibot (`valibot` v1+) |
| --- | --- | --- |
| Built-in ODM helpers | `timestampSchema()`, `dateOrTimestampSchema()`, `fieldValueSchema()`, `withFieldValueSchema()`, `createModelSchemas()` | Define thin helpers using `v.custom(isTimestampLike)` and `v.union(...)` |
| Client bundle impact | Larger (method-chaining API retains more schema logic) | Significantly smaller (tree-shakeable functional `v.pipe(...)` API) |
| Server / Cloud Functions | Ideal default; minimal bundle sensitivity | Great, especially for cold-start-sensitive runtimes |
| Unknown keys behavior | `z.object()` strips unknown keys by default (use `z.looseObject()` / `.passthrough()` to preserve) | `v.object()` strips unknown keys by default (use `v.looseObject()` to preserve) |
| Transforms & defaults | `.transform()`, `.default()`, `.pipe()` | `v.transform()`, `v.optional(schema, defaultVal)`, `v.pipe()` |
| Issue formatting (`SchemaValidationError.issues`) | Standard Schema v1 `{ message, path }` objects; path segments are property keys or array indices | Standard Schema v1 `{ message, path }` objects; path segments are `{ type, origin, key, ... }` objects |
| Recommended target | Admin SDK backends, monorepos already using Zod | Web SDK clients with strict JS bundle budgets |

### Equivalent Valibot helpers (zero Zod dependency)

```ts
import * as v from 'valibot';
import {
  defineModel,
  isFieldValueSentinel,
  isTimestampLike,
  type FieldValueSentinel,
  type TimestampLike,
} from '@blueheartsworkshop/typed-firestore-odm';

const timestampSchema = () =>
  v.custom<TimestampLike>(isTimestampLike, 'Expected a Firestore Timestamp');

const dateOrTimestampSchema = () =>
  v.union([v.date(), timestampSchema()]);

const fieldValueSchema = () =>
  v.custom<FieldValueSentinel>(isFieldValueSentinel, 'Expected a FieldValue sentinel');

const withFieldValueSchema = <T extends v.GenericSchema>(schema: T) =>
  v.union([schema, fieldValueSchema()]);

const orderBase = v.object({
  totalCents: v.pipe(v.number(), v.integer(), v.minValue(0)),
  status: v.picklist(['pending', 'paid', 'cancelled']),
});

export const Order = defineModel({
  name: 'orders',
  schemas: {
    base: orderBase,
    get: v.object({
      ...orderBase.entries,
      id: v.string(),
      createdAt: timestampSchema(),
      updatedAt: timestampSchema(),
    }),
    set: v.object({
      totalCents: withFieldValueSchema(orderBase.entries.totalCents),
      status: v.optional(orderBase.entries.status, 'pending'),
      dueAt: v.optional(dateOrTimestampSchema()),
    }),
  },
});
```

> [!TIP]
> Avoid importing `@blueheartsworkshop/typed-firestore-odm/zod` in a Valibot-only web bundle. Keep the root import (`typed-firestore-odm`) separate from `./zod` so bundlers never pull Zod into client chunks.

---

## 3. `TimestampLike` vs `Date` serialization rules

### Structural contract of `TimestampLike`

From `src/types/firestore.ts`:

```ts
export interface TimestampLike {
  readonly seconds: number;
  readonly nanoseconds: number;
  toDate(): Date;
  toMillis(): number;
  isEqual?(other: TimestampLike): boolean;
}

export type DateLike = Date | TimestampLike;
```

`isTimestampLike(value)` returns `true` when `value` is a non-null object with:
- numeric `seconds` and `nanoseconds`
- callable `toDate` and `toMillis`
- if `isEqual` is present as a property, it must be callable

This contract matches Admin `Timestamp`, Web `Timestamp`, and `MemoryTimestamp` without importing either SDK.

### Adapter round-trip behavior

| Adapter | Value written as `Date` | Value read back | `serverTimestamp()` read back |
| --- | --- | --- | --- |
| Admin (`createAdminAdapter`) | Stored as Firestore Timestamp | Admin `Timestamp` (`TimestampLike`) | Admin `Timestamp` |
| Web (`createWebAdapter`) | Stored as Firestore Timestamp | Web `Timestamp` (`TimestampLike`) | Web `Timestamp` |
| Memory (`createMemoryAdapter`) | Stored and read back as **`Date`** | **`Date`** (NOT `TimestampLike`!) | `MemoryTimestamp` (`TimestampLike`) |

> [!WARNING]
> **Critical test pitfall:** `createMemoryAdapter()` stores a written `Date` as a `Date`, whereas real Firestore SDKs return a `Timestamp`.
> If your `get` schema uses `timestampSchema()` on a field you wrote as `new Date()`, unit tests on `MemoryAdapter` will **fail validation** unless you either:
> - write `adapter.nowTimestamp()` (returns `MemoryTimestamp` in tests, SDK `Timestamp` in prod), OR
> - use `dateOrTimestampSchema()` (from `@blueheartsworkshop/typed-firestore-odm/zod`), OR
> - normalize to `Date` (or `TimestampLike`) inside a `readFilter`.

### Recommended date rules

1. **ODM-managed timestamps (`createdAt`, `updatedAt`, `archivedAt`)**: Always written with `serverTimestamp()`, so they always read back as `TimestampLike` even in `MemoryAdapter`. Declare them with `timestampSchema()` in `get`.
2. **Application date fields (`dueAt`, `publishedAt`, `expiresAt`)**:
   - In `set`: accept `dateOrTimestampSchema()` (or `z.date()` if you only ever write `Date`).
   - In `get`: prefer `dateOrTimestampSchema()` + convert with a shared helper (`toDate(value)`), or normalize inside a `readFilter` so app code always receives a consistent type:

```ts
import { isTimestampLike, type DateLike } from '@blueheartsworkshop/typed-firestore-odm';

export const toDate = (value: DateLike): Date =>
  isTimestampLike(value) ? value.toDate() : value;

export const toMillis = (value: DateLike): number =>
  isTimestampLike(value) ? value.toMillis() : value.getTime();
```

3. **Do not call `.toDate()` or `.toMillis()` on an unvalidated `unknown` value** in `readFilters` without checking `isTimestampLike(value)` first—legacy or corrupted docs may store an ISO string, epoch number, or `Date`.

---

## 4. `undefined` vs `null` vs `deleteField()` matrix

Firestore distinguishes between an absent field, a `null` value, and a rejected `undefined` value.

| Value | `create()` | `set(data)` (non-merge) | `set(data, { merge: true })` | `update(data)` |
| --- | --- | --- | --- | --- |
| Property **omitted** | Field absent in Firestore | Field absent (previous value wiped!) | Existing field **preserved** | Existing field **preserved** |
| `undefined` (own key present) | **Admin/Web:** Rejected by SDK unless `ignoreUndefinedProperties: true`. **Memory:** Stored as `undefined` (no validation error). Zod `.optional()` allows it through! | Same as `create()` | **Admin/Web:** Rejected unless `ignoreUndefinedProperties: true`. | **Admin/Web:** Rejected unless `ignoreUndefinedProperties: true`. |
| `null` | Stored as Firestore `null` (queryable with `where(f, '==', null)`) | Stored as Firestore `null` | Overwrites field with Firestore `null` | Overwrites field with Firestore `null` |
| `deleteField()` | **Not valid semantic on new doc** (removed by Firestore; avoid in `create`) | **Not allowed in non-merge `set` on real Firestore** (omit the key instead) | **Deletes** the field from the stored document | **Deletes** the field from the stored document |

> [!CAUTION]
> Real Firestore SDKs (both `firebase-admin` and `firebase`) reject `undefined` values by default, while `createMemoryAdapter()` does **not**.
> Always omit optional keys instead of assigning `field: undefined` (e.g., `...(bio !== undefined ? { bio } : {})`), or enable `ignoreUndefinedProperties: true` in your Firestore initialization (and test for `undefined` in your unit tests).

### TypeScript helper types in `src/types/firestore.ts`

- `ModelCreateInput<M>` = `WithFieldValue<InferCreateInput<M['schemas']>>` and `ModelSetInput<M>` = `WithFieldValue<InferSetInput<M['schemas']>>` (maps `Date`/`TimestampLike` → `| ServerTimestampSentinel`, `number` → `| IncrementSentinel`, arrays → `| ArrayUnionSentinel | ArrayRemoveSentinel`; does **not** include `DeleteFieldSentinel`).
- `ModelUpdateInput<M>` = `UpdateData<InferSetInput<M['schemas']>>` (alias of `DotUpdateData`, which extends `PartialWithFieldValue` with strictly typed nested dot-notation keys and allows `DeleteFieldSentinel`).

---

## 5. Field protection & nested map stripping

`ConverterPipeline` protects fields on **`set` (both merge and non-merge)** and **`update`**. It does **not** strip `immutableFields` or `ignoreAttributesAtUpdate` on `create` (only `id` is always removed on `create`, and `createdAt`/`updatedAt` are overwritten with `serverTimestamp()` when `timestamps.enabled !== false`).

### Configuration options

| Option | Default | Effect |
| --- | --- | --- |
| `immutableFields` | `['id', 'createdAt']` | Silently stripped from `set` and `update`. **Passing this replaces the default**—re-include `'createdAt'` to keep protecting it. `'id'` is always stripped regardless. |
| `ignoreAttributesAtUpdate` | `[]` | Behaves identically to `immutableFields` during `set` and `update`. Use it for transient/computed fields added by `readFilters` (e.g. `['slug', 'displayLabel']`). |

### Exact stripping algorithm (`stripUpdateFields`)

```mermaid
flowchart TD
  A["stripUpdateFields(data)"] --> B{"Any dotted path in excludedSet?"}
  B -- No --> C["Fast path: scan top-level keys only"]
  C --> D{"Any key excluded?"}
  D -- No --> E["Return original data (zero-copy)"]
  D -- Yes --> F["Copy non-excluded keys into new object"]
  B -- Yes --> G["Recursive path: track dotted prefix"]
  G --> H{"isExcludedPath(path)?"}
  H -- Yes --> I["Drop key"]
  H -- No --> J{"Plain object AND not sentinel AND not TimestampLike AND nestedPrefixes.has(path)?"}
  J -- No --> K["Keep value as-is (no recursion)"]
  J -- Yes --> L["Recurse into child map"]
  L --> M{"Input non-empty AND stripped empty?"}
  M -- Yes --> N["Omit parent key (avoid writing {})"]
  M -- No --> O["Keep nested object"]
```

### Critical edge cases

1. **Dot-notation and nested maps are normalized identically:**
   With `immutableFields: ['createdAt', 'profile.email']`:
   - `{ 'profile.email': 'a@b.com' }` → **dropped**
   - `{ 'profile.email.domain': 'b.com' }` → **dropped** (prefix match `<name>.`)
   - `{ 'profile.name': 'Ada' }` → **kept**
   - `{ profile: { email: 'a@b.com', name: 'Ada' } }` → `{ profile: { name: 'Ada' } }`
2. **Emptied nested map omission rule:**
   - `{ profile: { email: 'a@b.com' } }` → stripped to **`{}`** (the entire `profile` key is **omitted**!). If `profile` were written as `{}`, Firestore would wipe sibling keys like `profile.name`.
   - `{ profile: {} }` (caller *explicitly* passed an empty map) → **kept** as `{ profile: {} }`.
3. **Non-recursion for value objects:**
   - `FieldValueSentinel` objects (`increment`, `serverTimestamp`, `arrayUnion`, `arrayRemove`, `deleteField`), `TimestampLike` objects, `Date`, `Uint8Array`, and arrays are treated as **atomic values**. Even though sentinels and timestamps are plain objects in JS, `stripUpdateFields` never recurses into them.
4. **Non-merge `set` overwrites `createdAt`:**
   - Because `createdAt` is stripped before writing, calling `doc.set(fullData)` (without `{ merge: true }`) on an existing document **erases `createdAt`** (and `parentalId`, if not supplied). Use `update()` or `set(..., { merge: true })` to preserve them.
5. **Double strip on non-merge `set`:**
   - `toFirestoreSet` strips protected fields *before* schema validation (so caller-supplied `id` / `createdAt` don't pollute validation), and strips them *again* after validation (in case a schema `.default()` re-introduced a protected field).

> [!NOTE]
> With `mergeFields: [...]`, `set` skips validation and strips protected fields. When automatic timestamps are enabled, the ODM adds the configured update timestamp field (`updatedAt` by default) to `mergeFields`, so you do not have to list it.

---

## 6. `FieldValueSentinel` validation mechanics

When validating writes (`create` and non-merge `set`), `ConverterPipeline` supports `increment()`, `serverTimestamp()`, `arrayUnion()`, `arrayRemove()`, and `deleteField()` even if your schema does not explicitly allow them.

### Two execution paths (`validateWrite` in `src/converters/pipeline.ts`)

1. **Zero-copy fast path (`!containsSentinel(data)`)**:
   - `containsSentinel` recursively inspects plain objects and arrays (stopping immediately without recursing into `Date`, `Uint8Array`, or `TimestampLike`).
   - If no sentinel is found, `safeValidateSchema(schema, data)` runs directly on `data` with zero cloning.
2. **Sentinel path (`containsSentinel(data) === true`)**:
   - Deep-copies `data` via `copyForValidation`, recording `{ path, value }` for every sentinel found at `path.length > 0`.
   - Runs `safeValidateSchema(schema, copy)`:
     - **Case A — Schema accepts sentinels** (e.g., `withFieldValueSchema()` or `fieldValueSchema()`): `restoreSentinels(result.value, sentinels)` writes each original sentinel back at its recorded path, if that path exists in the schema output, while keeping every transform/default produced by the schema.
     - **Case B — Validation fails on non-sentinel fields**: Any issue whose `issue.path` is *not* at or below a sentinel's path (`isAtOrBelow`) causes an immediate `SchemaValidationError` containing only those non-sentinel issues.
     - **Case C — Validation fails *only* on sentinel paths**: Because Standard Schema v1 has no partial output, `validateWrite` retries in a loop by substituting each failing sentinel with ordered placeholders:

| Sentinel | Placeholder order tried | Rationale |
| --- | --- | --- |
| `increment(operand)` | `[operand, 0]` | Matches `z.number()`, and falls back to `0` for `nonnegative()`/`int()` when `operand` is negative or fractional |
| `arrayUnion(...elements)` / `arrayRemove(...elements)` | `[copyOf(elements)]` | Matches typed element array schemas like `z.array(z.string())` |
| `serverTimestamp()` | `[{ seconds, nanoseconds, toDate(), toMillis() }, new Date(now)]` | Matches `timestampSchema()` first, then `z.date()` |
| `deleteField()` | `[OMIT]` (key omitted from parent map; `undefined` inside arrays) | Matches `.optional()` schemas |

   - On the first retry that succeeds, `restoreSentinels(retry.value, sentinels)` restores the real sentinels onto the transformed schema output.
   - **Exhaustion:** If all placeholders are exhausted and validation *still* fails (for example, `increment(5)` on a schema requiring `z.number().min(10)` or `arrayUnion()` with `z.array(z.string()).min(1)` and an empty list), `validateWrite` **throws `SchemaValidationError`**. The unvalidated input is never written. Use `timestampSchema()` or `withFieldValueSchema()` for such fields.
   - Only objects created by the ODM factories count as sentinels. They carry the `Symbol.for('typed-firestore-odm.fieldValue')` brand, which plain JSON cannot forge.

### Interaction pitfalls with schema transforms

| Pitfall | What happens | Mitigation |
| --- | --- | --- |
| Placeholder exhaustion | `validateWrite` throws `SchemaValidationError` and nothing is written. | Wrap sentinel fields with `withFieldValueSchema(...)` so validation succeeds on the first pass without placeholder retries. |
| Cross-field `.refine()` / `.superRefine()` at root | Its issue path is `[]` (not under the sentinel path), so `nonSentinelIssues` treats it as a real failure and throws `SchemaValidationError`. | Target the specific field path or guard for `isFieldValueSentinel(val)` inside the refinement. |
| Structural transforms on a map/array containing a sentinel | `restoreSentinel` walks the *original* `path` to re-insert sentinels into the schema output. If a transform renames or removes a key, the sentinel is dropped (the key is not recreated); if it filters or reorders an array, the sentinel is restored at the old index. | Keep keys/indices stable for containers that hold sentinels, or apply structural transforms on read (`readFilters`) instead of write. |
| `arrayUnion` with a schema constraint like `.min(1)` or custom refinement | If `elements` passes validation, transforms apply; an empty `arrayUnion()` that fails `.min(1)` throws `SchemaValidationError`. | Use `withFieldValueSchema()` or validate element types explicitly. |
| `deleteField()` inside `create()` | With a schema, the key is left out of the validated output; `deleteField()` has no meaning in `create()` or non-merge `set`. | Only pass `deleteField()` in `update()` or `set(..., { merge: true })`. |

---

## 6a. Touched-path partial update validation (`fieldSchemas`)

`update()` and `set(data, { merge: true })` / `set(data, { mergeFields })` write partial data, so the whole-document schemas cannot run. Opt in with `fieldSchemas`, a map from dot paths to Standard Schema validators. Only the paths a write actually touches are validated; untouched fields are never read.

```ts
const User = defineModel({
  name: 'users',
  schemas: { base: UserSchema },
  fieldSchemas: {
    email: z.string().email(),
    'profile.visits': z.number().int().min(0),
    'scores.*': z.number(),          // wildcard: every key of a record/map
  },
  unknownUpdatePath: 'error',        // 'allow' (default) | 'strip' | 'error'
});

await users.doc('ada').update({ 'profile.visits': increment(1) }); // sentinel checked against z.number()
await users.doc('ada').update({ 'profile.visits': 'x' });           // throws SchemaValidationError
```

| Option | Values | Behavior |
| --- | --- | --- |
| `fieldSchemas` | `Record<string, StandardSchema>` | Opt-in. Keys are dot paths; `*` matches any single key of a record. A parent entry (`profile`) validates the whole value when a write replaces it; child entries (`profile.city`) validate and transform individual keys when a write merges into it. |
| `unknownUpdatePath` | `'allow'` (default) \| `'strip'` \| `'error'` | Pass through, remove, or reject a touched path with no validator. An explicit `fieldSchemas: {}` activates the policy by itself. With `mergeFields`, `'strip'` preserves masked paths. |

Details:

- **`FieldValue` sentinels** (`increment`, `serverTimestamp`, `arrayUnion`, `arrayRemove`, `deleteField`) are kept as given on both `update()` and merge `set()`. They are checked for compatibility with the target schema (for example `increment()` on a `z.string()` field is rejected), and a sentinel on an unmatched path follows `unknownUpdatePath`.
- **`deleteField()`** removes a key, so "required" issues for the deleted key are ignored. Surviving sibling keys are still validated/transformed by their child schemas, and are never rejected as unknown when the parent schema already validated them.
- **Transforms** (`trim()`, defaults, coercion) from `fieldSchemas` replace the input value.
- **Empty maps** (`{ profile: {} }`) have no touched children, so they are validated as a whole value or follow `unknownUpdatePath`.
- `validateOnWrite: false` disables this validation as well.
- `timestamps`, `immutableFields` and `ignoreAttributesAtUpdate` fields are stripped before this step and never count as unknown paths.

> [!WARNING]
> **Unvalidated `update()` + read-side `{ validate: false }` can hide corruption.** Without `fieldSchemas`, `update({ 'profile.visits': increment(1) })` is not validated, and Firestore overwrites a non-numeric existing value (a legacy `'42'`) with the operand `1` without error. If reads then use `get({ validate: false })` (or `select()`, which defaults to no validation), the damaged document passes through without any error. Configure `fieldSchemas` (or YAML `validateOnUpdate`) so the bad write is rejected at the boundary, and keep full validation on at least the paths that mutate data. See [Testing](./testing.md) for a regression recipe that detects such resets.

### Index, rules, and fixture outputs

Schema fields can also drive deployment and test artifacts. Use `index: false` for a single-field index exemption and `ttl: true` for TTL on a `date` or `timestamp` field. The CLI writes these as `fieldOverrides` with `--indexes`. With `--rules`, `generateFirestoreRules` validates stored document shapes and combines validation with model authorization expressions. With `--fixtures`, `generateFixtures` emits separate factories for the get and create stages. See [YAML Codegen](./yaml-codegen.md) and [Testing](./testing.md).

---

## 7. Zero-downtime schema evolution & migrations

Because Firestore is schemaless, old and new document versions coexist during deployments. Combine two strategies:

1. **Lazy migration on read** (`schemaVersion` + `readFilters`) for immediate zero-downtime compatibility.
2. **Batch backfill migration** (`stream()` + `bulkUpdate()`) to persist the new shape and enable queries/indexes on new fields.

### Declarative migrations

Set `schemaVersion` to a positive integer to stamp it on creates and full sets. `versionField` names the stored field and defaults to `schemaVersion`. Converted reads run pending `migrations` before read filters, transforms, hooks, and validation, even with `validate: false`. Raw reads return the stored version and fields. Persist a migration separately with a backfill when stored queries need the new fields.

```ts
import { defineModel } from '@blueheartsworkshop/typed-firestore-odm';
import { z } from 'zod';

const profileSchema = z.object({
  displayName: z.string(),
  visits: z.number().int(),
});

const Profile = defineModel({
  name: 'profiles',
  schemas: {
    base: profileSchema,
    get: profileSchema.extend({ schemaVersion: z.number().int() }),
  },
  schemaVersion: 2,
  migrations: [{
    toVersion: 2,
    ops: [
      { op: 'rename', from: 'name', to: 'displayName' },
      { op: 'coerce', field: 'visits', to: 'int' },
      { op: 'default', field: 'visits', value: 0 },
      { op: 'drop', field: 'legacyFlag' },
    ],
  }],
});
```

| Operation | Fields | Effect |
| --- | --- | --- |
| `rename` | `from`, `to` | Move a value if the source exists and the target is absent or undefined. |
| `copy` | `from`, `to` | Copy a value under the same source and target conditions. |
| `default` | `field`, `value` | Fill a missing or undefined value. |
| `coerce` | `field`, `to` | Convert to `number`, `int`, `string`, `boolean`, or `date` when possible. Failed conversions preserve the original value. |
| `drop` | `field` | Remove a field if present. |

The paths in `field`, `from`, and `to` can use dot notation for nested maps. Each step has `toVersion` and an ordered `ops` list. The core export `applyMigrations(data, options)` applies steps in ascending target order to a copy. A missing or null version starts at 1. Invalid non-null versions throw `RangeError`. With a target `schemaVersion`, it applies only steps through that version and stamps it on the result. Documents already above the target retain their stored version and fields. Without a target, it applies all pending steps and leaves the version stamp alone. `Model.extend()` merges the migration lists and rejects duplicate targets.

### Pattern A: Lazy migration (v1 → v2 → v3)

Never mutate legacy data blindly in place without a version discriminant. Chain pure, idempotent `readFilters` from oldest to newest before validating against the latest `get` schema:

```ts
import { z } from 'zod';
import { defineModel } from '@blueheartsworkshop/typed-firestore-odm';
import { timestampSchema } from '@blueheartsworkshop/typed-firestore-odm/zod';

// Current v3 shape:
// - v1 had: { name: string, active: boolean }
// - v2 split name -> { firstName, lastName }
// - v3 replaced active: boolean -> status: 'active' | 'suspended'
const profileBase = z.object({
  schemaVersion: z.literal(3),
  firstName: z.string().min(1),
  lastName: z.string(),
  status: z.enum(['active', 'suspended']),
});

const profileGet = profileBase.extend({
  id: z.string(),
  createdAt: timestampSchema(),
  updatedAt: timestampSchema(),
});

const profileSet = profileBase.extend({
  schemaVersion: z.literal(3).default(3),
});

function migrateV1ToV2(data: Record<string, unknown>): Record<string, unknown> {
  const version = typeof data.schemaVersion === 'number' ? data.schemaVersion : 1;
  if (version >= 2) return data;

  const fullName = typeof data.name === 'string' ? data.name.trim() : '';
  const [firstName = 'Unknown', ...rest] = fullName.split(/\s+/);
  const { name: _oldName, ...withoutName } = data;

  return {
    ...withoutName,
    firstName,
    lastName: rest.join(' '),
    schemaVersion: 2,
  };
}

function migrateV2ToV3(data: Record<string, unknown>): Record<string, unknown> {
  const version = typeof data.schemaVersion === 'number' ? data.schemaVersion : 1;
  if (version >= 3) return data;

  const { active, ...withoutActive } = data;
  return {
    ...withoutActive,
    status: active === false ? 'suspended' : 'active',
    schemaVersion: 3,
  };
}

export const Profile = defineModel({
  name: 'profiles',
  schemas: {
    base: profileBase,
    get: profileGet,
    set: profileSet,
  },
  readFilters: [migrateV1ToV2, migrateV2ToV3],
});
```

#### Operational rules for lazy migrations
- **Keep each step idempotent** (`if (version >= N) return data`).
- **Deploy readers first**, before writers start producing v3 docs (or write backwards-compatible fields during the transition window).
- **Do not query on v3-only fields** (e.g. `where('status', '==', 'active')`) until all v1/v2 documents are backfilled—Firestore queries exclude documents missing the indexed field.

### Pattern B: Batch backfill migration (`stream()` + `bulkUpdate()`)

Use `stream()` with `{ validate: false }` (or `getRaw()` via pagination) so corrupted documents do not abort the entire migration scan, and write in chunks with `bulkUpdate()` and `deleteField()` to remove deprecated keys.

```ts
import { deleteField, type FirestoreAdapter } from '@blueheartsworkshop/typed-firestore-odm';
import { Profile } from './models';

export async function backfillProfilesToV3(
  adapter: FirestoreAdapter,
  options: { dryRun?: boolean; chunkSize?: number; concurrency?: number } = {},
) {
  const { dryRun = true, chunkSize = 250, concurrency = 2 } = options;
  const profiles = Profile.collection(adapter);

  const pending: { id: string; data: Record<string, unknown> }[] = [];
  const failures: { id: string; reason: string }[] = [];
  let scanned = 0;
  let migrated = 0;

  // Iterate raw documents so a single bad doc never halts the cursor.
  let cursor: readonly unknown[] | undefined;
  while (true) {
    const page = await profiles
      .query()
      .orderBy('__name__', 'asc')
      .paginate({ pageSize: 200, cursor, validate: false });

    for (const doc of page.items) {
      scanned++;
      const raw = doc as Record<string, unknown>;
      const version = typeof raw.schemaVersion === 'number' ? raw.schemaVersion : 1;
      if (version >= 3) continue;

      try {
        const id = String(raw.id);
        // Reuse the model's readFilters? No—run pure migration directly to emit deleteField()!
        const v2 = version < 2
          ? {
              firstName: typeof raw.name === 'string' && raw.name.trim()
                ? raw.name.trim().split(/\s+/)[0]!
                : 'Unknown',
              lastName: typeof raw.name === 'string'
                ? raw.name.trim().split(/\s+/).slice(1).join(' ')
                : '',
            }
          : {};
        const v3 = {
          status: raw.active === false ? 'suspended' : 'active',
        };

        pending.push({
          id,
          data: {
            ...v2,
            ...v3,
            schemaVersion: 3,
            name: deleteField(),
            active: deleteField(),
          },
        });
      } catch (error) {
        failures.push({ id: String(raw.id ?? 'unknown'), reason: String(error) });
      }

      if (pending.length >= chunkSize) {
        if (!dryRun) {
          await profiles.bulkUpdate(pending, { chunkSize, concurrency });
        }
        migrated += pending.length;
        pending.length = 0;
      }
    }

    if (!page.hasMore || page.nextCursor === undefined) break;
    cursor = page.nextCursor;
  }

  if (pending.length > 0) {
    if (!dryRun) {
      await profiles.bulkUpdate(pending, { chunkSize, concurrency });
    }
    migrated += pending.length;
  }

  return { scanned, migrated, failures, dryRun };
}
```

#### Simpler backfill using `stream()` + `bulkUpdate()`

When you only need to add/overwrite fields (and `readFilters` already produces the target shape without needing `deleteField()`):

```ts
const batch: { id: string; data: { status: 'active' | 'suspended'; schemaVersion: 3 } }[] = [];
for await (const profile of profiles.stream({ pageSize: 200 })) {
  batch.push({
    id: profile.id,
    data: { status: profile.status, schemaVersion: 3 },
  });
  if (batch.length >= 250) {
    await profiles.bulkUpdate(batch, { chunkSize: 250, concurrency: 2 });
    batch.length = 0;
  }
}
if (batch.length > 0) {
  await profiles.bulkUpdate(batch, { chunkSize: 250, concurrency: 2 });
}
```

> [!WARNING]
> **Non-atomicity across chunks:** `bulkUpdate()` commits one atomic batch per chunk (`1..500`), **not** one transaction across the entire collection. Always make migrations idempotent (guarded by `schemaVersion`) so you can safely re-run after partial failures.

> [!IMPORTANT]
> **Do not pass `profiles.stream()` directly into `bulkUpdate()` with `validate: true` if any doc already fails validation**—the generator throws `SchemaValidationError` and stops iteration. Use `{ validate: false }` or `getRaw()` during repair/backfill runs.

### Rollout & rollback sequence

1. **T0 (Prepare):** Add `readFilters` (v1 → v2 → v3) and update `get` schema. Keep `set` schema compatible or dual-write if old instances still run.
2. **T1 (Deploy readers):** Deploy new code; verify zero `SchemaValidationError` spikes in logs.
3. **T2 (Dry-run backfill):** Run backfill script with `dryRun: true`; inspect `scanned`, `migrated`, and `failures`.
4. **T3 (Execute backfill):** Run backfill with `dryRun: false`, `chunkSize: 200–500`, and low `concurrency` (`1–4`) to avoid hotkey/write contention.
5. **T4 (Verify):** Query count of documents with `schemaVersion < 3` (and run a sample `get()` with default validation).
6. **T5 (Cleanup):** Switch queries to v3 fields; in a later release, retire obsolete `readFilters` only after confirming zero legacy docs remain.

---

## 8. Schema design checklist

Before shipping a new or modified model:

- [ ] **Split schemas explicitly:** `get` declares `id`, `createdAt`, `updatedAt`, and `parentalId` (if nested); `set` does **not** require `id` or `createdAt`.
- [ ] **Timestamp consistency:** ODM timestamps use `timestampSchema()` in `get`. App dates use `dateOrTimestampSchema()` (or normalize in `readFilters`) so `MemoryAdapter` and real Firestore agree.
- [ ] **No `undefined` writes:** Optional fields are omitted rather than explicitly set to `undefined`; nullable fields intentionally use `.nullable()`.
- [ ] **Protected fields intact:** If `immutableFields` is customized, `'createdAt'` is explicitly repeated if it must stay protected.
- [ ] **No `doc.set(data)` on existing docs** unless you intentionally want to replace the entire document (which drops `createdAt` and unpassed `parentalId`).
- [ ] **Sentinel-safe validation:** Fields receiving `increment()`, `serverTimestamp()`, `arrayUnion()`, `arrayRemove()` are wrapped with `withFieldValueSchema()` if other fields rely on `.transform()` / `.default()`.
- [ ] **No structural transforms** on objects/arrays containing `FieldValue` sentinels.
- [ ] **Plain object output:** Schema root always evaluates to a plain object (never array/primitive/class).
- [ ] **Synchronous validation:** Schemas contain no `async` refinements (`safeValidateSchema` throws on Promises).
- [ ] **No Zod leaked to Valibot bundles:** Valibot-only frontends do not import `@blueheartsworkshop/typed-firestore-odm/zod`.
- [ ] **Evolution ready:** Documents carry `schemaVersion`, and `readFilters` steps are pure and idempotent.
- [ ] **Corrupt-doc escape hatch:** Repair/audit scripts use `getRaw()` or `{ validate: false }`.

### Common anti-patterns

| Anti-pattern | Consequence | Fix |
| --- | --- | --- |
| Single `base` schema with required `id: z.string()` | Every `create()` and non-merge `set()` fails because `id` is stripped before write validation | Split `base`/`get`/`set` |
| `z.date()` in `get` schema | Fails on real Firestore (`Timestamp` is not `instanceof Date`) | Use `timestampSchema()`, `dateOrTimestampSchema()`, or a `readFilter` |
| `immutableFields: ['email']` forgetting `'createdAt'` | `'createdAt'` is no longer protected on `update()` / `set()` | `immutableFields: ['createdAt', 'email']` |
| Setting `{ nickname: undefined }` on `create`/`update` | Passes `MemoryAdapter` tests, crashes on Admin/Web SDK | Omit key or use `null` / `deleteField()` |
| Async Zod `.refine(async ...)` | Throws `Schema validation is asynchronous. Use safeValidateSchemaAsync` | Validate async invariants in service code or a transaction before writing |
| Expecting `update()` to validate against `set` schema | Invalid data gets saved; subsequent `get()` throws `SchemaValidationError` | Validate untrusted partial inputs explicitly before calling `update()` |
| `doc.collection.select('name').get({ validate: true })` | Throws `SchemaValidationError` for every omitted required field | Omit `validate` (defaults to `false` with `select()`) or use `getRaw()` |
