[한국어](./comparison.ko.md)

# Comparison Guide

This guide compares `@blueheartsworkshop/typed-firestore-odm` with direct Firebase SDK usage, Fireorm, and Typesaurus across the capabilities that most affect day-to-day Firestore work. It is meant to help you choose the right layer rather than argue that one tool fits every project; the comparison reflects package capabilities and measured v0.1.0 artifact sizes, not benchmarks of application performance.

![Feature comparison of Firestore access approaches and typed-firestore-odm](./images/comparison-matrix-en.svg)

Related: [Architecture](./architecture.md) · [Converters](./converters.md) · [Adapters](./adapters.md) · [YAML Codegen](./yaml-codegen.md) · [Playground](./playground.md)

## Scope and methodology

- `typed-firestore-odm` claims are based on this repository at v0.1.0 and its documentation: [architecture](./architecture.md), [converters](./converters.md), [adapters](./adapters.md), and [YAML codegen](./yaml-codegen.md).
- Raw SDK, Fireorm, and Typesaurus are summarized at the capability level. These projects evolve independently, so check their current docs and versions before deciding; no competitor benchmarks or bundle sizes were measured for this guide.
- "Strict dot-path typing" means compile-time checking of field paths passed to `where`, `orderBy`, `select`, and `update`, including nested paths.
- Build sizes are measured gzip sizes for the v0.1.0 output listed below; your bundler, tree shaking, and peer dependencies (for example `firebase-admin` or `zod`) change the final application footprint.

## When to choose `typed-firestore-odm`

`typed-firestore-odm` is a schema-first layer over a Firestore instance. It fits teams that want validation, typed queries, and one model definition across runtimes. It is not a replacement for every Firestore client feature, so the table below includes cases where the raw SDK or another library is the better primary tool.

| Use case | Fit | Why |
| --- | --- | --- |
| Shared models across Admin, Web, and tests | **Strong fit** | One `defineModel` works with `createAdminAdapter`, `createWebAdapter`, and `createMemoryAdapter`; only the adapter changes. See [Adapters](./adapters.md). |
| Runtime write/read validation without locking in a validator | **Strong fit** | Standard Schema v1 accepts Zod v4, Valibot, ArkType, and other compliant schemas. `create` and non-merge `set` are validated on write; reads validate by default. |
| Strict nested field paths for queries, projections, and updates | **Strong fit** | `where`, `orderBy`, `select`, and `update` accept typed dot paths such as `'profile.visits'`, including subcollections and collection groups. |
| Consistent write lifecycle (timestamps, immutable fields, filters, soft delete) | **Strong fit** | The six-mode converter pipeline (`raw`, `get`, `create`, `set`, `update`, `archive`) plus restore, `readFilters`/`writeFilters`, `immutableFields`, and `ignoreAttributesAtUpdate` centralize document rules. See [Converters](./converters.md). |
| Declarative model catalog with generated TypeScript | **Strong fit** | `typed-firestore-odm init` / `generate` turns YAML into plain `defineModel` code; `--watch` supports local editing and `--check` enforces freshness in CI. See [YAML Codegen](./yaml-codegen.md). |
| Fast, network-free unit tests for models and queries | **Strong fit** | `createMemoryAdapter()` runs models in-process without an emulator. It is a test double with approximated query semantics, so keep emulator tests for real SDK behavior. |
| Real-time `onSnapshot` listeners | **Use Raw Web/Admin SDK alongside** | `typed-firestore-odm` does not provide a listener or snapshot API. Keep raw `onSnapshot` calls on the same `Firestore` instance and use the ODM for typed writes/queries; the two can coexist on the same documents. |
| Offline IndexedDB persistence and offline-first client writes | **Use Raw Web SDK alongside** | The ODM does not expose offline cache controls, and Web `create()` runs in a transaction that requires a server connection. Offline persistence, local cache behavior, and listener-driven UI remain Web SDK responsibilities. |
| Admin-only app built around classes, decorators, and class-validator | **Consider Fireorm** | Fireorm's class/decorator model may fit an existing class-based domain layer better. Choose this ODM when schema-first Standard Schema models and the converter pipeline matter more than decorators. |
| Small script or one-off prototype | **Raw SDK is usually simpler** | Direct SDK calls avoid a model layer and extra concepts when a single script has no shared schema or cross-runtime needs. |
| Existing Typesaurus codebase | **Consider staying or migrating incrementally** | If typed collections already cover your needs, migration has a cost. Evaluate this ODM when you need Standard Schema validation, unified Admin/Web/Memory adapters, converter lifecycle features, or YAML codegen. |

> [!NOTE]
> Real-time listeners and offline persistence are not missing configuration flags; they are outside the ODM's current abstraction. Teams that need them can adopt the ODM for writes and typed reads while keeping raw SDK code for listener and offline workflows. See [Migration and coexistence notes](#migration-and-coexistence-notes).

## Feature and ecosystem comparison

The matrix below compares built-in capabilities. "Manual" means you can implement the behavior with the raw SDK or with helper code, but the library does not supply it as a first-class feature.

| Capability | `@blueheartsworkshop/typed-firestore-odm` | Raw Firebase SDK (Admin / Web + `withConverter`) | Fireorm | Typesaurus |
| --- | --- | --- | --- | --- |
| Runtime validation | Standard Schema v1: Zod/Valibot/ArkType or any compliant schema; validates `create`, non-merge `set`, and reads (`update` is not validated). | Manual validation inside converters or write helpers; `withConverter` only runs `toFirestore`/`fromFirestore` when you wire it. | Class-bound validation (class-validator style); not Standard Schema v1. | Schema-first TypeScript types; no built-in Standard Schema runtime validation layer. |
| SDK portability | Unified Admin + Web + Memory adapters behind one `FirestoreAdapter` contract; models stay the same across runtimes. | Admin and Web SDKs are separate APIs; no built-in in-memory adapter. | Admin-oriented (Firebase Admin SDK); no unified Web/Memory adapter contract. | SDK-specific bindings; no unified adapter contract and no built-in memory adapter. |
| Strict dot-path typing (`where`, `orderBy`, `select`, `update`) | Strict typed paths, including nested dot paths and subcollections/collection groups. | Field paths are plain strings (`'profile.visits'`); no compile-time check against the document shape. | Basic field typing for entities/queries; limited path safety for nested updates and projections. | Typed queries and collections; partial dot-path coverage on updates/projections. |
| Converter pipeline & lifecycle | 6 modes (`raw`, `get`, `create`, `set`, `update`, `archive`) plus `restore`; `readFilters`/`writeFilters`, `immutableFields`, `ignoreAttributesAtUpdate`, `archive`/`restore` workflows. | `FirestoreDataConverter` with two methods (`toFirestore`, `fromFirestore`); archive, field protection, and lifecycle rules are manual. | Entity lifecycle hooks and optional soft-delete support; no 6-mode converter pipeline. | Converter-style mapping at the schema/type layer; archive, field protection, and restore are manual. |
| YAML-to-TS codegen & CLI | `typed-firestore-odm` CLI: `init`, `generate`, `--watch`, `--check`, plus `codegen` entrypoint; generated code has no YAML parser at runtime. | Not included; models and converters are hand-written. | Not included; decorators/classes are the source of truth. | Not included; TypeScript schemas are the source of truth. |
| Runtime dependencies & bundle footprint | Only `@standard-schema/spec` at runtime; peer SDKs (`firebase-admin`, `firebase`, `zod`) are optional. Measured v0.1.0 ESM entry sizes are listed below. | No extra ODM runtime; you ship the Firebase SDK and any validation library you choose. | Requires the Firebase Admin SDK and its class-based validation stack (verify current dependencies for your version). | Requires its own core/schema packages plus the Firebase SDK (verify current dependencies for your version); sizes not measured here. |

### Measured build footprint (v0.1.0)

Build sizes below are the measured v0.1.0 ESM output. They include the ODM code for each entrypoint but exclude optional peer dependencies such as `firebase-admin`, `firebase`, and `zod`.

| Entrypoint | ESM output | Raw | Gzip |
| --- | --- | ---: | ---: |
| Core (`typed-firestore-odm`) | `dist/index.mjs` | 41.2 kB | 9.6 kB |
| Admin adapter (`@blueheartsworkshop/typed-firestore-odm/admin`) | `dist/adapters/admin.mjs` | 4.6 kB | 1.5 kB |
| Web adapter (`@blueheartsworkshop/typed-firestore-odm/web`) | `dist/adapters/web.mjs` | 8.2 kB | 2.5 kB |
| Memory adapter (`@blueheartsworkshop/typed-firestore-odm/memory`) | `dist/adapters/memory.mjs` | 15.4 kB | 4.5 kB |
| Zod helpers (`@blueheartsworkshop/typed-firestore-odm/zod`) | `dist/zod/index.mjs` | 0.8 kB | 0.35 kB |

The core entrypoint has no runtime dependency on Firebase SDKs or Zod; `@standard-schema/spec` is its only runtime dependency. The Web adapter keeps the Admin SDK out of browser bundles by living on a separate entrypoint (see [Architecture](./architecture.md) and [Adapters](./adapters.md)). Competitor bundle sizes are not listed because they were not measured under the same conditions.

## Side-by-side code comparison

The task is the same in every example: define a `users` model with a `posts` subcollection, validate writes with Zod, increment `profile.visits` atomically, and query users with a nested path and an ordering. The examples use the Admin SDK for brevity; the ODM version only changes the adapter for Web or memory.

### Raw Firebase SDK

With the raw SDK, schema validation lives in a manual `FirestoreDataConverter`, field paths are strings, and updates do not pass through the converter.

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

// `update` bypasses the converter, and the dot path is an unchecked string.
await users.doc('ada').update({ 'profile.visits': FieldValue.increment(1) });

// A projection query bypasses the full-document converter, so results are untyped DocumentData.
const activeUsers = await db
  .collection('users')
  .where('profile.visits', '>=', 1)
  .orderBy('profile.visits', 'desc')
  .select('email', 'profile.displayName')
  .get();
```

### typed-firestore-odm (TypeScript)

```ts
import { z } from 'zod';
import { defineModel, increment } from '@blueheartsworkshop/typed-firestore-odm';
import { createAdminAdapter } from '@blueheartsworkshop/typed-firestore-odm/admin';
import { getFirestore } from 'firebase-admin/firestore';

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

const Post = defineModel({
  name: 'posts',
  schemas: { base: postSchema, get: postSchema.extend({ id: z.string() }) },
});

const User = defineModel({
  name: 'users',
  schemas: { base: userSchema, get: userSchema.extend({ id: z.string() }) },
  subcollections: { posts: Post },
});

const users = User.collection(createAdminAdapter(getFirestore()));
const ada = await users.create(
  { email: 'ada@example.com', profile: { displayName: 'Ada', visits: 0 } },
  'ada',
);
await ada.subcollection('posts').create({ title: 'Hello', likes: 0 });

// Validated inputs, typed sentinel fields, and strict dot paths.
await ada.update({ 'profile.visits': increment(1) });

const activeUsers = await users
  .where('profile.visits', '>=', 1)
  .orderBy('profile.visits', 'desc')
  .select('email', 'profile.displayName')
  .get(); // readonly { id: string; email: string; profile: { displayName: string } }[]
```

### typed-firestore-odm (YAML codegen)

```yaml
# models.yaml
schema: zod
models:
  users:
    fields:
      email: string(email)
      profile:
        displayName: string
        visits: int = 0
    subcollections:
      posts:
        fields:
          title: string
          likes: int = 0
```

```sh
pnpm exec typed-firestore-odm generate models.yaml -o src/db/models.gen.ts --watch
# CI: fail if src/db/models.gen.ts is missing or stale (writes nothing)
pnpm exec typed-firestore-odm generate models.yaml -o src/db/models.gen.ts --check
```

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
await ada.subcollection('posts').create({ title: 'Hello', likes: 0 });

await ada.update({ 'profile.visits': increment(1) });

const activeUsers = await users
  .where('profile.visits', '>=', 1)
  .orderBy('profile.visits', 'desc')
  .select('email', 'profile.displayName')
  .get();
```

The generated model is plain `defineModel` code, so `.extend({ writeFilters })` still works for logic YAML cannot express. See [YAML Codegen](./yaml-codegen.md) for syntax and generated exports.

### What the comparison shows

- The raw SDK requires three separate concerns—schema, converter wiring, and field-path strings—to stay in sync by hand. The ODM derives input/read types and paths from the same model definition.
- In both approaches, `update` is not schema-validated (Standard Schema v1 has no partial validation); typed dot paths and `increment()` still make the update expression safer to write.
- The ODM adds a model layer and its runtime dependency. If a project only needs raw reads/writes and listeners, that layer may not pay for itself.

## Migration and coexistence notes

`typed-firestore-odm` wraps a `Firestore` instance you already created; it does not initialize Firebase, own credentials, or replace your app setup.

```ts
const adapter = createAdminAdapter(getFirestore()); // existing Admin instance

const firestore = getFirestore(app); // existing Web instance
const webAdapter = createWebAdapter(firestore);
```

Because the adapters accept an existing instance, adoption can be incremental:

1. **Keep your initialization.** Continue using `initializeApp`, emulator settings, auth, and Security Rules as before. `createAdminAdapter(firestore)` and `createWebAdapter(firestore)` only adapt the instance you pass. See [Adapters](./adapters.md).
2. **Adopt collection by collection.** Define a model for one collection and use the ODM for its typed writes and queries while other collections stay on raw SDK calls. Both read and write the same Firestore documents; there is no separate store or data migration.
3. **Mix in raw `onSnapshot` listeners.** Keep Web/Admin `onSnapshot` calls on the same `Firestore` instance for real-time UI or offline cache workflows:

```ts
import { initializeApp } from 'firebase/app';
import { collection, getFirestore, onSnapshot } from 'firebase/firestore';
import { createWebAdapter } from '@blueheartsworkshop/typed-firestore-odm/web';
import { createTypedDatabase } from './db/models.gen';

const app = initializeApp(firebaseConfig);
const firestore = getFirestore(app);
const db = createTypedDatabase(createWebAdapter(firestore));

// Typed, validated write through the ODM.
await db.collections.users.create(
  { email: 'ada@example.com', profile: { displayName: 'Ada', visits: 0 } },
  'ada',
);

// Real-time listener through the raw Web SDK on the same documents.
const unsubscribe = onSnapshot(collection(firestore, 'users'), snapshot => {
  for (const change of snapshot.docChanges()) {
    console.log(change.type, change.doc.id, change.doc.data());
  }
});
```

4. **Route new code first.** Start by using the ODM in new features or in one high-value workflow (validated creates, strict queries, soft delete), then migrate existing call sites as needed. Keep raw SDK utilities for features the ODM does not wrap, such as listeners, offline persistence controls, and SDK-specific APIs.
5. **Expect raw reads and raw writes to bypass ODM behavior.** The ODM converter does not run on direct SDK calls. A raw `onSnapshot` or `getDocs` returns stored data without injected `id` and `readFilters`/validation, and a raw `update` or `set` bypasses `writeFilters`, field protection, and schema validation. Also note that ODM `update()` and merge writes are intentionally not schema-validated, and that `immutableFields`/`ignoreAttributesAtUpdate` are client-side conveniences—enforce security boundaries in Firestore Security Rules (see [Converters](./converters.md)).
6. **Respect adapter-specific behavior.** Web `create()` runs in a transaction and can fail offline; the memory adapter is a test double, not an emulator. Run emulator tests before relying on real Firestore behavior (see [Adapters](./adapters.md)).

For the internal layering and data flow behind these boundaries, see [Architecture](./architecture.md); for interactive exploration of models and queries, see [Playground](./playground.md).
