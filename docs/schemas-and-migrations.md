[한국어](./schemas-and-migrations.ko.md)

# Schemas & Migrations Manual

Use this manual to define the document shape at each I/O boundary and deploy changes while old and new records coexist. The examples target v0.6.0.

[Converters](./converters.md) · [Queries and performance](./queries-and-performance.md) · [YAML codegen](./yaml-codegen.md)

<ManualDiagram variant="schema-evolution" locale="en" />

## 1. Schema splitting (`base` vs `get` vs `set` vs `create`)

`base` is required in `schemas` and supplies the fallback for stages without an override. Use a separate schema when the caller's input and the converted document have different shapes.

### Resolution rules in `ConverterPipeline`

| Operation | Validator | Boundary |
| --- | --- | --- |
| Converted read | `get ?? base` | After migration, ID injection, read filters, field transforms and the read hook. |
| Create | `create ?? set ?? base` | After write filters, field transforms and `beforeCreate`, before stamping managed metadata. |
| Full set | `set ?? base` | After write filters, protection stripping, field transforms, `beforeSet` and another strip. Schema output is stripped again before stamping. |
| Update or merge set | `fieldSchemas`, when configured | Validate surviving touched paths after filtering, transforms, the write hook and protection stripping. |
| Raw read | None | Returns adapter snapshot data directly. |

`fromFirestoreGet` applies `applyMigrations` when configured → injects the snapshot ID as `id` unless `injectId: false` → runs `readFilters` in order → applies each configured `transforms[field].read` to present, defined values → runs `hooks.afterRead` → calls `validateSchema` with `schemas.get ?? schemas.base` when validation is enabled. If validation output omits the injected ID, the pipeline restores it. An explicit read `validate` overrides `validateOnGet`, which defaults to enabled. `validateOnWrite` also defaults to enabled.

### Why splitting matters

A write schema can default or normalize user input. A get schema can require fields available only after conversion, such as an injected ID or stored timestamps. Whole-document schema output must be a plain object. An invalid output shape throws `TypeError`; Standard Schema issues surface as `SchemaValidationError`. The pipeline validates synchronously.

### Recommended 3-schema pattern

Use `base` for shared fields, `get` for read metadata, and `set` for write defaults. Create falls back to `set` here. Add `create` when creation needs a distinct input contract.

```ts
import { defineModel } from '@blueheartsworkshop/typed-firestore-odm';
import { timestampSchema } from '@blueheartsworkshop/typed-firestore-odm/zod';
import { z } from 'zod';

const base = z.object({
  displayName: z.string().min(1),
  visits: z.number().int().nonnegative(),
});

const User = defineModel({
  name: 'users',
  schemas: {
    base,
    get: base.extend({
      id: z.string(),
      createdAt: timestampSchema(),
      updatedAt: timestampSchema(),
    }),
    set: base.extend({ visits: base.shape.visits.default(0) }),
  },
});
```

### Generated read, create, and set schemas

YAML `readOnly` omits a field from create and set schemas. `writeOnly` omits it from the get schema, and `createOnly` omits it from set and adds its static path to immutable protection. Treat stage omission as a schema boundary. A write-only field can still be present in raw or unvalidated reads. [Field access modifiers](./yaml-codegen.md#field-access-modifiers)

### In-place soft deletion

`softDelete: true` uses `deletedAt`; `softDelete: { field: 'removedAt' }` changes the marker. Creates and full sets stamp `null` by default. `doc.softDelete()` and `doc.restore()` return `Promise<void>` and use the update pipeline to write `serverTimestamp()` and `null`, respectively. Keep the marker out of update exclusions.

::: warning Legacy documents without a marker
Default queries require the marker to equal `null`. Backfill an explicit `null` before relying on that query for legacy documents. Point reads and `getMany()` treat a missing marker as active. Use an optional, nullable timestamp field in the get schema while both shapes exist.
:::

[Soft-delete query behavior](./queries-and-performance.md#static-scopes-and-soft-delete-queries)

## 2. Choosing Zod v4 vs Valibot

Both libraries provide Standard Schema v1 validators. The core accepts either directly; the optional ODM `/zod` entry point provides Zod-specific helpers. Choose based on the schemas your application already uses and measure bundle impact in the application build.

### Equivalent Valibot helpers (zero Zod dependency)

Use the exported structural guard in a Valibot custom validator.

```ts
import { isTimestampLike, type TimestampLike } from '@blueheartsworkshop/typed-firestore-odm';
import * as v from 'valibot';

const timestamp = v.custom<TimestampLike>(isTimestampLike);
const dateOrTimestamp = v.union([v.date(), timestamp]);
```

## 3. `TimestampLike` vs `Date` serialization rules

Accept `Date` at application boundaries where millisecond precision suffices. Use `TimestampLike` in converted reads when callers need the adapter timestamp or its nanosecond component.

### Structural contract of `TimestampLike`

`isTimestampLike(value)` checks for numeric `seconds` and `nanoseconds`, callable `toDate` and `toMillis`, and a callable `isEqual` if present. A JSON object containing only the numeric fields fails this guard.

### Adapter round-trip behavior

| Adapter | Stored timestamp on read | Write boundary |
| --- | --- | --- |
| Admin | Admin SDK timestamp | ODM encodes sentinels and delegates value serialization to the SDK. |
| Web | Web SDK timestamp | ODM encodes sentinels and delegates value serialization to the SDK. |
| Memory | `MemoryTimestamp` for a server timestamp or cloned timestamp-like value | A supplied `Date` is cloned as a `Date`. Test production serialization with an SDK adapter when shape matters. |

### Recommended date rules

Use `timestampSchema()` for stored timestamps or `dateOrTimestampSchema()` for a boundary accepting both representations. Convert to `Date` explicitly for display. For pagination cursors, preserve timestamp seconds and nanoseconds and rehydrate the SDK type at decode time. [Cursor serialization](./queries-and-performance.md#exact-boundary-behavior-serialization)

## 4. `undefined` vs `null` vs `deleteField()` matrix

| Input | Meaning in a write |
| --- | --- |
| Omitted field | Unchanged in a partial write, absent from a replacement unless supplied by schema output or managed metadata. |
| `undefined` | Subject to SDK serialization settings after conversion. Memory rejects it by default with `invalid-argument`; `ignoreUndefinedProperties: true` skips object properties and still rejects undefined array entries. |
| `null` | A stored value. A validator must accept it when validation is enabled for that field. |
| `deleteField()` | Requests field removal in update or merge set. Adapter write rules still apply when schema validation succeeds. |

### TypeScript helper types in `src/types/firestore.ts`

`UpdateData<T>` is the exported alias for `DotUpdateData<T>`. TypeScript accepts field paths and compatible sentinel types at compile time. Runtime partial validation is configured separately with `fieldSchemas`.

## 5. Field protection & nested map stripping

Specify what an update may touch, then choose how it should report an attempt to change an immutable path.

### Configuration options

| Option | Default and effect |
| --- | --- |
| `immutableFields` | Defaults to the configured creation timestamp field, usually `createdAt`, when timestamps are enabled, or `[]` otherwise. A supplied array replaces the default. |
| `ignoreAttributesAtUpdate` | Defaults to `[]`. Adds paths to the strip set. |
| `injectId` | Defaults to `true`. The injected `id` is excluded from set and update payloads. |
| `onImmutableUpdate` | `'strip'` by default. `'error'` throws `TypeError` for immutable paths, their descendants, and ancestor replacements in the update pipeline. Set keeps its stripping behavior. |

### Exact stripping algorithm (`stripUpdateFields`)

The exclusion set matches exact paths and descendants. Set can recurse through ordinary maps along prefixes of a dotted exclusion and prune a parent emptied by stripping. Arrays, dates, timestamps and sentinels are treated as values. Update uses whole-map replacement semantics and drops an ancestor of an excluded field, even when the supplied map is empty.

<ManualDiagram variant="strip-algorithm" locale="en" />

### Critical edge cases

With `immutableFields: ['profile.email']`:

| Input or operation | Result |
| --- | --- |
| `update({ profile: { city: 'Seoul' } })` | Default mode omits `profile`. Error mode rejects the ancestor with `TypeError`. |
| `update({ 'profile.city': 'Seoul' })` | Updates only the allowed leaf. |
| `set({ profile: { email: 'a@example.com', city: 'Seoul' } }, { merge: true })` | Strips `profile.email` and merges `profile.city`. |
| `update({ prefs: { theme: 'light' }, 'prefs.theme': 'dark' })` | `assertNoPathConflicts` throws `TypeError` if both keys survive stripping. |

::: warning Full replacement
A full set replaces the stored document. Stripping a protected field from the outgoing payload does not carry the stored value forward. Use an allowed leaf update or a merge when stored siblings must survive.
:::

Update checks the stripped input for path conflicts before filters. It runs write filters → protection before field transforms → write transforms → `beforeUpdate` → final protection and a conflict recheck when processors are configured → touched-path validation → timestamp stamping. Error mode checks immutable input before filters and also rejects immutable paths introduced by the processors.

## 6. `FieldValueSentinel` validation mechanics

Sentinels express server operations. Validation can check compatibility with the target field schema. For example, validating the operand of `increment()` cannot establish the stored counter's type or its final value.

### Two execution paths (`validateWrite` in `src/converters/sentinels.ts`)

The pipeline delegates whole-document validation to `validateWrite` in `src/converters/sentinels.ts`. Without sentinels, that helper validates the original input directly. With sentinels, it records their positions, validates a copy and can retry with representative values when issues are limited to sentinel paths. Successful output restores the actual sentinels at retained positions. Unresolved validation issues produce `SchemaValidationError`.

### Interaction pitfalls with schema transforms

Keep keys and array positions stable when schema transforms operate on containers holding sentinels. Restoration uses the original paths. `withFieldValueSchema(schema)` from `/zod` explicitly permits ODM sentinels alongside the ordinary field schema. The adapter still enforces write context rules such as where a deletion is valid.

## 6a. Touched-path partial update validation (`fieldSchemas`)

| Setting | Behavior |
| --- | --- |
| `fieldSchemas` | Maps dot paths to validators. `*` matches one segment, and more specific matches take precedence. A validator may normalize the surviving write value. |
| `unknownUpdatePath` | `'allow'` by default; `'strip'` drops unmatched touched paths; `'error'` reports them through `SchemaValidationError`. An explicit empty `fieldSchemas` activates the policy. With explicit `mergeFields`, `'strip'` allows unmatched masked paths. |
| `validateOnWrite: false` | Skips touched-path and whole-document schema validation. Protection and update conflict checks still run. |

Touched-path validation operates on the payload and performs no document read. It validates transformed values and checks sentinel compatibility. When a field is deleted, the deleted key's required-field check is skipped while surviving sibling fields can still be validated.

### Index, rules, and fixture outputs

YAML codegen can generate touched-path validators through `validateOnUpdate`. Its CLI flags `--indexes`, `--rules`, and `--fixtures` emit index configuration, Security Rules, and fixtures. Each artifact serves a separate boundary, so review it before deployment or test use. [YAML codegen](./yaml-codegen.md)

## 7. Zero-downtime schema evolution & migrations

Use converted reads to bridge stored versions during rollout. Persist the latest shape before switching Firestore queries to renamed or newly indexed fields.

### Declarative migrations

`schemaVersion` is a positive integer and is stamped on creates and full sets. `versionField` defaults to `schemaVersion`. `applyMigrations(data, options)` applies steps in ascending `toVersion` order and runs each step's `ops` in array order. It applies only steps newer than the stored version, up to the configured target if one exists. It stamps that target in the result. Without a target, it applies all pending steps without stamping a version.

| Operation | Keys | Effect |
| --- | --- | --- |
| `rename` | `from`, `to` | Move a present source when the target is absent or undefined. |
| `copy` | `from`, `to` | Copy under the same source and target conditions. |
| `default` | `field`, `value` | Supply a value when absent or undefined. |
| `coerce` | `field`, `to` | Try `'number'`, `'int'`, `'string'`, `'boolean'`, or `'date'`; keep the original on failed conversion. |
| `drop` | `field` | Remove the path if present. |

Paths can use dot notation for nested maps. A missing or undefined version means v1. An explicit `null` or any other value outside positive integers throws `RangeError`. Duplicate step targets throw `RangeError`; invalid operation definitions throw `TypeError`.

| `onFutureVersion` | Converted read when stored version exceeds the target |
| --- | --- |
| `'passthrough'` (default) | Skips migrations and continues conversion. With validation enabled, supported schema shapes allow validating known fields while preserving future fields and the stored version in the output. |
| `'readonly'` | Same compatibility behavior, with deep freezing of the returned data. |
| `'error'` | Throws `RangeError` before filters and validation. |

### Pattern A: Lazy migration (v1 → v2 → v3)

This model reads v1 `fullName` as v3 `displayName` and supplies a default for documents without `visits`. Create and full set stamp v3 after validation.

```ts
import { defineModel } from '@blueheartsworkshop/typed-firestore-odm';
import { z } from 'zod';

const profile = z.object({
  displayName: z.string(),
  visits: z.number().int().nonnegative(),
  schemaVersion: z.number().int().positive().optional(),
});

const Profile = defineModel({
  name: 'profiles',
  schemas: {
    base: profile,
    get: profile.extend({ schemaVersion: z.literal(3) }),
  },
  schemaVersion: 3,
  migrations: [
    { toVersion: 2, ops: [{ op: 'rename', from: 'fullName', to: 'displayName' }] },
    { toVersion: 3, ops: [{ op: 'default', field: 'visits', value: 0 }] },
  ],
});
```

#### Operational rules for lazy migrations

- A converted read applies migrations even with `validate: false`. `getRaw()` exposes the stored fields and version.
- Read filters see the migrated version. Keep version transitions in `migrations` so filters can focus on read normalization.
- Validate representative documents at every stored version, including missing, invalid, and future version markers.

### Pattern B: Batch backfill migration (`stream()` + `bulkUpdate()`)

A backfill writes the new fields and version marker to Firestore. Scan in document-key order so the write does not change the scan's ordering, and use a raw read to distinguish stored v3 documents from records converted to v3 only in memory. Keep the checkpoint outside the documents being migrated and advance it only after a flushed batch succeeds.

::: warning Concurrent writers
The scan and subsequent bulk write are separate operations. If writers can change the migrated fields between them, use a transaction to reread raw state and compute the patch inside the transaction, or coordinate the write window. An unconditional bulk update can overwrite a newer value.
:::

#### Simpler backfill using `stream()` + `bulkUpdate()`

This example uses the `Profile` model above with the Memory adapter and a single writer. It writes only the migrated fields and leaves legacy-field cleanup for a later rollout. The `bulkUpdate` call receives a bounded buffer and `stream` holds one page of query results.

```ts
import { createMemoryAdapter } from '@blueheartsworkshop/typed-firestore-odm/memory';

const adapter = createMemoryAdapter();
await adapter.createDocument('profiles/ada', { fullName: 'Ada' });
const profiles = Profile.collection(adapter);
let pending: Parameters<typeof profiles.bulkUpdate>[0][number][] = [];

for await (const item of profiles.stream({ pageSize: 100 })) {
  const stored = await profiles.doc(item.id).getRaw();
  if (!stored || (typeof stored.schemaVersion === 'number' && stored.schemaVersion >= 3)) continue;

  pending.push({
    id: item.id,
    data: { displayName: item.displayName, visits: item.visits, schemaVersion: 3 },
  });

  if (pending.length === 100) {
    await profiles.bulkUpdate(pending);
    pending = [];
  }
}
if (pending.length > 0) await profiles.bulkUpdate(pending);
```

### Rollout & rollback sequence

1. Deploy readers that handle both shapes and check the future-version policy against rollback requirements.
2. Deploy new writers. Keep any legacy fields needed by older readers while those readers are still in service.
3. Backfill in bounded batches, verify stored versions and fields, and wait for the indexes used by the new queries.
4. Switch queries. Remove legacy fields only after the rollback window closes.

## 8. Schema design checklist

- [ ] Match `get`, `set`, and `create` to their actual input shapes and check the transformed output.
- [ ] Test immutable paths, ancestor map replacements, and overlapping update keys.
- [ ] Test sentinels with validators and stored values through the target adapter.
- [ ] Verify raw stored versions and required indexes before moving production queries.

### Common anti-patterns

| Anti-pattern | Consequence |
| --- | --- |
| Querying a field added only by lazy migration | Firestore evaluates the query on the stored document before the converter runs. |
| Replacing a protected map to edit one child | The update may drop the parent or throw. Write the allowed dotted leaf. |
| Retrying a whole bulk write after some chunks committed | Already committed side effects can run again. Reconcile chunk outcomes and retry from a verified checkpoint. |
