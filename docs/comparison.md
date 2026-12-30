[한국어](./comparison.ko.md)

# Comparison Guide

<GuideDiagram variant="comparison-matrix" locale="en" />

`@blueheartsworkshop/typed-firestore-odm` v0.6.0 adds schema validation, typed queries, and document lifecycle policies over an existing Firestore instance. This guide compares that approach with direct Firebase SDK usage, Fireorm, and Typesaurus, then shows how to adopt the ODM one collection at a time.

Related guides · [Architecture](./architecture.md) · [Converters](./converters.md) · [Adapters](./adapters.md) · [YAML-First Guide](./yaml-codegen.md) · [Playground](./playground.md)

## 1. Scope and methodology

- ODM capabilities refer to v0.6.0. **Strict dot-path typing** means compile-time checks of nested paths supplied to `where`, `orderBy`, `select`, and `update`, such as `'profile.visits'`.
- Ecosystem columns summarize documented capabilities. **Application code** means the team supplies the workflow using the library or SDK primitives. Feature coverage can vary by version. [Firebase SDK](https://firebase.google.com/docs/firestore) · [Fireorm repositories](https://fireorm.js.org/classes/basefirestorerepository.html) · [Typesaurus features](https://typesaurus.com/about/features/) · [Typesaurus queries](https://typesaurus.com/api/reading/query/)
- Footprint figures measure each v0.6.0 ESM artifact after `pnpm build`. Raw counts file bytes, Gzip counts the output bytes of `gzip -c <file>`, and 1 kB is 1,000 bytes. Application size depends on imports, peer dependencies, and tree shaking. The guide includes no application performance benchmarks or competitor size measurements.

## 2. When to choose `typed-firestore-odm`

| Project need | Fit | Decision factor |
| --- | --- | --- |
| Shared Firestore models on servers, browsers, and in tests | **Adopt the ODM** | Define models once and use Admin, Web, or Memory via the same adapter contract. Use the emulator to verify real SDK behavior. [Adapters](./adapters.md) |
| Runtime validation and consistent document lifecycle | **Adopt the ODM** | Combine Standard Schema v1, typed paths, read migrations, and write policies in the model. [Converters](./converters.md) |
| Checked-in Firestore artifacts from one YAML catalog | **Use static codegen** | Generate TypeScript models, Rules, indexes, and fixtures together. Use `--check` in CI to detect drift. [YAML-First Guide](./yaml-codegen.md) |
| Load YAML models as the application starts | **Use `./yaml`** | Compile YAML to Standard Schema v1 validators at runtime. Static generation provides stronger field and dot-path inference. [Architecture](./architecture.md) |
| Real-time subscriptions or offline-first Web workflows | **Keep the Firebase SDK alongside** | Use `onSnapshot` and Web SDK cache controls on the existing instance. ODM Web `create()` requires an online transaction. [Adapters](./adapters.md) |
| A small script or an established class-based or TypeScript-first model layer | **Evaluate adoption per collection** | The SDK suits direct access, Fireorm centers on decorated classes, and Typesaurus centers on typed collections. Start with a collection that benefits from runtime validation or a shared lifecycle. |

::: tip Adoption boundary
The ODM and native SDK can operate on the same documents. Pick a collection where typed queries or validated writes have immediate value, then follow the [coexistence steps](#coexistence).
:::

## 3. Feature and ecosystem comparison

| Capability | `typed-firestore-odm` v0.6.0 | Firebase SDK (Admin / Web) | Fireorm | Typesaurus |
| --- | --- | --- | --- | --- |
| Runtime validation | Standard Schema v1 (Zod, Valibot, ArkType, or another compatible validator). Configured schemas validate reads and full writes. `fieldSchemas` adds Touched-Path validation for partial writes. | Add validators to converters and write helpers. Updates bypass the converter. | Decorated entities with `class-validator` support. | TypeScript schema and type-level checks. Add runtime validation in application code. |
| Runtime portability and tests | One `FirestoreAdapter` contract for Admin, Web, and the in-process Memory test adapter. | Separate Admin and Web APIs. Use the Firestore Emulator for integration tests. | Admin-oriented repositories. | Unified API for Admin and Web. |
| Nested models and field paths | `defineSchema`, `doc.sub.*`, and recursive `db.groups`. Typed nested paths for filters, ordering, projections, and updates. | Compose document and collection references. Query and projection paths are string or SDK `FieldPath` values. | Decorated collections and subcollections, with typed repository queries. | Typed schema tree, subcollections, and nested field queries. |
| Declarative queries and scopes | `find`, `findOne`, and `query(spec)` alongside fluent builders and named model `scopes`. | SDK query constraints. Compose reusable filters in application code. | Fluent repository query builder. | Typed query builder with callback helpers. |
| Document conversion and read migrations | Six converter modes (`raw`, `get`, `create`, `set`, `update`, `archive`), transforms, hooks, and filters. Declarative versioned migrations run on reads without writing back. | `FirestoreDataConverter` for mapping. Versioned migration policy lives in application code. | Repository-based entity mapping. Versioned migration policy lives in application code. | JavaScript-native value mapping. Versioned migration policy lives in application code. |
| Archive and in-place soft delete | Transactional archive and restore. With `softDelete`, `doc.softDelete()` and `doc.restore()` keep the document at its existing path. Query with `active()` or `trashed()`. | Implement archive moves or deletion markers and query filters in application code. | Repository delete API. Archive moves and explicit active/trashed queries are application workflows. | Collection delete API. Archive moves and explicit active/trashed queries are application workflows. |
| Cursor pagination and streaming | `paginate()` returns a page and cursor. `stream()` asynchronously iterates results page by page. | Native cursor primitives. Admin also provides query streaming. | Repository filters and limits. | Cursor helpers such as `startAfter` and `limit`. |
| Operation telemetry | `OdmObserver` exposes `onOperation` and `onRetry` for operation timing, outcomes, and transaction retries. | Instrument SDK operations in application code. | Instrument repository calls in application code. | Instrument collection or query calls in application code. |
| Static YAML codegen | Five artifacts from one YAML source using `generate`: TypeScript models (`models.gen.ts`), pure `.d.ts` (`--types-only` / `Register`), `firestore.rules`, `firestore.indexes.json`, and test fixtures. Supports `--watch` and `--check`. | Maintain models and deployment artifacts in project tooling. | Decorated TypeScript entities. The multi-artifact YAML workflow requires project tooling. | TypeScript schema. The multi-artifact YAML workflow requires project tooling. |
| Zero-codegen YAML loading | Node `./yaml` runtime loader, zero-dependency Vite plugin (`./vite`), and browser/Edge pure runtime (`./yaml/runtime` — zero `node:fs` / `yaml` parser) with `Register` static autocomplete. | Application code. | Application code. | Application code. |

::: warning Full-document and partial-write validation
When write validation is enabled and a document schema is configured, `create()` and non-merge `set()` run full-document validation. `update()` and merge `set()` (`merge: true` or `mergeFields`) support Touched-Path partial validation when `fieldSchemas` is configured. A wildcard like `'scores.*'` matches one path segment. `unknownUpdatePath` handles unmatched paths with `'allow'` (default), `'strip'`, or `'error'`.

`update()` rejects overlapping paths such as `{ profile: { visits: 1 }, 'profile.visits': 2 }`. Its `onImmutableUpdate` policy strips immutable fields by default or rejects them with `'error'`. Merge writes strip protected fields and remove corresponding entries from the merge mask. [Converters](./converters.md)
:::

### Other Firestore ecosystem tools

| Project | Primary approach |
| --- | --- |
| **Fireschema** | Schema-driven Firestore types and Security Rules generation. [Fireschema](https://github.com/yarnaimo/fireschema) |
| **FirelordJS / Firelord** | Strongly typed wrappers around the Web and Admin SDK APIs. [FirelordJS](https://firelordjs.com/quick_start_admin/) |
| **Firebase SQL Connect** | Managed PostgreSQL with GraphQL and generated SDKs for relational workloads. [Firebase SQL Connect](https://firebase.google.com/docs/sql-connect) |

### Measured build footprint (v0.6.0)

| Entrypoint | ESM output | Entry (Raw / Gzip) | Total w/ shared chunks (Raw / Gzip) |
| --- | --- | ---: | ---: |
| Core (`@blueheartsworkshop/typed-firestore-odm`) | `dist/index.mjs` | 3.09 kB / 0.99 kB | 246.79 kB / 56.26 kB |
| Admin adapter (`./admin`) | `dist/adapters/admin.mjs` | 8.24 kB / 2.34 kB | 29.05 kB / 8.56 kB |
| Web adapter (`./web`) | `dist/adapters/web.mjs` | 13.18 kB / 3.56 kB | 35.97 kB / 10.52 kB |
| Memory adapter (`./memory`) | `dist/adapters/memory.mjs` | 31.21 kB / 7.52 kB | 54.01 kB / 14.47 kB |
| Zod helpers (`./zod`) | `dist/zod/index.mjs` | 0.79 kB / 0.35 kB | 2.81 kB / 1.00 kB |
| YAML runtime — Browser/Edge (`./yaml/runtime`) | `dist/yaml/runtime.mjs` | 0.12 kB / 0.12 kB | 256.56 kB / 58.57 kB |
| YAML runtime — Node (`./yaml`) | `dist/yaml/index.mjs` | 285.13 kB / 66.01 kB | 541.57 kB / 124.47 kB |
| Vite / Rollup plugin (`./vite`) | `dist/vite/index.mjs` | 368.17 kB / 86.63 kB | 368.17 kB / 86.63 kB |
| Codegen (`./codegen`) | `dist/codegen/index.mjs` | 388.83 kB / 90.59 kB | 388.83 kB / 90.59 kB |

::: info What the artifacts include
The core stays independent of Firebase SDKs and validator packages. Optional peers (`firebase-admin`, `firebase`, `zod`, and `valibot`) are outside the measured artifacts. `tsdown` deduplicates shared runtime chunks across entrypoints, so apps importing both core and `./yaml/runtime` pay for the shared core chunk only once. `./yaml/runtime` bundles zero `node:fs` and zero `yaml` parser code; `./vite` and `./codegen` are for build-time and CI use only. [Entrypoint isolation](./architecture.md)
:::

## 4. Side-by-side code comparison

All three examples use an initialized Admin SDK. Each models `users/{userId}/posts`, validates full writes with Zod, increments `profile.visits` atomically, and queries users by that nested field with ordering and a projection.

### Raw Firebase SDK

The converter validates full documents on `set()` and reads. `update()` bypasses it. The projection uses a separate unconverted reference so that the full-document parser does not receive a partial document. [Firebase converter API](https://firebase.google.com/docs/reference/js/firestore.firestoredataconverter)

```ts
import { FieldValue, getFirestore, type FirestoreDataConverter } from 'firebase-admin/firestore';
import { z } from 'zod';

const userSchema = z.object({
  email: z.string().email(),
  profile: z.object({
    displayName: z.string().min(1),
    visits: z.number().int().nonnegative(),
  }),
});
const postSchema = z.object({
  title: z.string().min(1),
  likes: z.number().int().nonnegative(),
});

type User = z.infer<typeof userSchema>;
type Post = z.infer<typeof postSchema>;

const userConverter: FirestoreDataConverter<User> = {
  toFirestore: user => userSchema.parse(user),
  fromFirestore: snapshot => userSchema.parse(snapshot.data()),
};
const postConverter: FirestoreDataConverter<Post> = {
  toFirestore: post => postSchema.parse(post),
  fromFirestore: snapshot => postSchema.parse(snapshot.data()),
};

const db = getFirestore();
const users = db.collection('users').withConverter(userConverter);
const posts = users.doc('ada').collection('posts').withConverter(postConverter);

await users.doc('ada').set({
  email: 'ada@example.com',
  profile: { displayName: 'Ada', visits: 0 },
});
await posts.doc().set({ title: 'Hello', likes: 0 });

await users.doc('ada').update({ 'profile.visits': FieldValue.increment(1) });

const activeUsers = await db
  .collection('users')
  .where('profile.visits', '>=', 1)
  .orderBy('profile.visits', 'desc')
  .select('email', 'profile.displayName')
  .get();
```

### typed-firestore-odm (TypeScript)

`defineSchema` defines the hierarchy and provides typed query paths. Reuse the `visits` validator in `fieldSchemas` to check literal values written to that path during partial writes. The adapter translates `increment(1)` to a Firestore transform. Firestore computes the resulting value.

```ts
import { z } from 'zod';
import { createDatabase, defineSchema, increment } from '@blueheartsworkshop/typed-firestore-odm';
import { createAdminAdapter } from '@blueheartsworkshop/typed-firestore-odm/admin';
import { getFirestore } from 'firebase-admin/firestore';

const visitCount = z.number().int().nonnegative();

const models = defineSchema({
  users: {
    schema: z.object({
      email: z.string().email(),
      profile: z.object({
        displayName: z.string().min(1),
        visits: visitCount,
      }),
    }),
    fieldSchemas: { 'profile.visits': visitCount },
    subcollections: {
      posts: {
        schema: z.object({
          title: z.string().min(1),
          likes: z.number().int().nonnegative(),
        }),
      },
    },
  },
});

const db = createDatabase(createAdminAdapter(getFirestore()), models);
const users = db.collections.users;
const ada = await users.create(
  { email: 'ada@example.com', profile: { displayName: 'Ada', visits: 0 } },
  'ada',
);
await ada.sub.posts.create({ title: 'Hello', likes: 0 });

await ada.update({ 'profile.visits': increment(1) });

const activeUsers = await users.find({
  where: { 'profile.visits': { gte: 1 } },
  orderBy: { 'profile.visits': 'desc' },
  select: ['email', 'profile.displayName'],
});

const popularPosts = await db.groups.posts.find({
  where: { likes: { gte: 10 } },
});
```

### typed-firestore-odm (YAML codegen)

`validateOnUpdate: true` on `visits` generates the touched-path validator for `profile.visits`. Generate all four artifacts locally and run the same command with `--check` in CI.

```yaml
# models.yaml
schema: zod
types:
  Profile:
    type: object
    fields:
      displayName: { type: string, min: 1 }
      visits: { type: int, min: 0, validateOnUpdate: true }
models:
  users:
    fields:
      email: { type: string, format: email }
      profile: Profile
    indexes:
      - ['profile.visits desc', 'email asc']
    subcollections:
      posts:
        fields:
          title: { type: string, min: 1 }
          likes: { type: int, min: 0 }
```

```sh
pnpm exec typed-firestore-odm generate models.yaml -o src/db/models.gen.ts \
  --rules firestore.rules --indexes firestore.indexes.json --fixtures src/db/models.fixtures.ts
pnpm exec typed-firestore-odm generate models.yaml -o src/db/models.gen.ts \
  --rules firestore.rules --indexes firestore.indexes.json --fixtures src/db/models.fixtures.ts --check
```

::: warning Generated Firestore artifacts
The CLI replaces the Rules and indexes output files. This YAML example omits access expressions, so its generated Rules deny client access. Set the intended access policies in YAML before deploying the generated Rules. [YAML-First Guide](./yaml-codegen.md)
:::

Use the generated `createTypedDatabase` with the same adapter and query API.

```ts
import { increment } from '@blueheartsworkshop/typed-firestore-odm';
import { createAdminAdapter } from '@blueheartsworkshop/typed-firestore-odm/admin';
import { getFirestore } from 'firebase-admin/firestore';
import { createTypedDatabase } from './db/models.gen';

const db = createTypedDatabase(createAdminAdapter(getFirestore()));
const users = db.collections.users;
const ada = await users.create(
  { email: 'ada@example.com', profile: { displayName: 'Ada', visits: 0 } },
  'ada',
);
await ada.sub.posts.create({ title: 'Hello', likes: 0 });

await ada.update({ 'profile.visits': increment(1) });

const activeUsers = await users.find({
  where: { 'profile.visits': { gte: 1 } },
  orderBy: { 'profile.visits': 'desc' },
  select: ['email', 'profile.displayName'],
});
```

### What changes across the examples

- **SDK:** The model schema, converter wiring, and query paths are maintained explicitly. Add a write helper when raw partial updates need runtime validation.
- **TypeScript ODM:** The model supplies types for the payloads, paths, and projections. Configured field schemas validate touched paths.
- **YAML codegen:** YAML supplies model definitions, validation settings, and deployable artifacts. Generated models still support `.extend()` for TypeScript hooks or filters. [YAML-First Guide](./yaml-codegen.md)

## 5. Incremental migration and coexistence {#coexistence}

1. **Reuse the initialized instance.** Pass your existing Admin or Web Firestore instance to `createAdminAdapter()` or `createWebAdapter()`. Keep Firebase initialization, authentication, and emulator configuration where they already live. [Adapters](./adapters.md)
2. **Pilot one collection.** Match the deployed collection name, document shape, and subcollection paths. Use the ODM for one workflow such as validated creates or typed queries. Versioned read migrations can normalize legacy documents in memory when needed. [Converters](./converters.md)
3. **Keep live subscriptions on the native SDK.** The Web example exposes both an ODM collection for typed operations such as `users.create()` and a native listener against the same Firestore instance. Call `unsubscribe()` when the subscription is no longer needed.

```ts
import { collection, onSnapshot, type Firestore } from 'firebase/firestore';
import { createWebAdapter } from '@blueheartsworkshop/typed-firestore-odm/web';
import { createTypedDatabase } from './db/models.gen';

export function watchUsers(firestore: Firestore) {
  const db = createTypedDatabase(createWebAdapter(firestore));

  const unsubscribe = onSnapshot(collection(firestore, 'users'), snapshot => {
    for (const change of snapshot.docChanges()) {
      console.log(change.type, change.doc.id, change.doc.data());
    }
  });

  return { users: db.collections.users, unsubscribe };
}
```

4. **Account for mixed write paths.** Direct SDK calls bypass ODM validation, migrations, filters, and field protection. Keep shared invariants in Security Rules for Web clients and in trusted server write paths for Admin callers. Raw snapshots contain stored data and expose the document ID separately as `snapshot.id`.
5. **Verify on the target SDK.** Use Memory for fast model and query tests, and use the emulator to exercise SDK behavior and Rules. Web `create()` requires a server connection and permission to read the target document within the transaction. [Adapters](./adapters.md)

For the underlying data flow and an interactive query walkthrough, see [Architecture](./architecture.md) and [Playground](./playground.md).
