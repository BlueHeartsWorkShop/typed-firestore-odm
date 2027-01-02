# typed-firestore-odm

[![npm version](https://img.shields.io/npm/v/@blueheartsworkshop/typed-firestore-odm.svg)](https://www.npmjs.com/package/@blueheartsworkshop/typed-firestore-odm)
[![CI](https://github.com/BlueHeartsWorkShop/typed-firestore-odm/actions/workflows/ci.yml/badge.svg)](https://github.com/BlueHeartsWorkShop/typed-firestore-odm/actions/workflows/ci.yml)
[![Docs](https://img.shields.io/badge/Docs-GitHub%20Pages-blue.svg)](https://blueheartsworkshop.github.io/typed-firestore-odm/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.x-3178c6.svg)](https://www.typescriptlang.org/)
[![Node.js >= 20](https://img.shields.io/badge/Node.js-%3E%3D20-339933.svg)](https://nodejs.org/)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://github.com/BlueHeartsWorkShop/typed-firestore-odm/blob/main/LICENSE)

[Docs (EN)](https://blueheartsworkshop.github.io/typed-firestore-odm/) · [문서 (KO)](https://blueheartsworkshop.github.io/typed-firestore-odm/ko/) · [한국어](https://github.com/BlueHeartsWorkShop/typed-firestore-odm/blob/main/README.ko.md) · [API Reference](https://github.com/BlueHeartsWorkShop/typed-firestore-odm/blob/main/docs/api.md) · [Architecture](https://github.com/BlueHeartsWorkShop/typed-firestore-odm/blob/main/docs/architecture.md) · [Queries & Performance](https://github.com/BlueHeartsWorkShop/typed-firestore-odm/blob/main/docs/queries-and-performance.md) · [Transactions & Errors](https://github.com/BlueHeartsWorkShop/typed-firestore-odm/blob/main/docs/transactions-and-errors.md) · [Testing](https://github.com/BlueHeartsWorkShop/typed-firestore-odm/blob/main/docs/testing.md)

**YAML-First, Prisma-style Firestore ODM for TypeScript.** Declare your models once in `models.yaml` and run them immediately with zero codegen via `@blueheartsworkshop/typed-firestore-odm/yaml` (no Zod or Valibot required), or optionally generate static TypeScript, Zod/Valibot schemas, `firestore.indexes.json`, `firestore.rules`, and test fixtures. Prefer code? The TypeScript-first API validates with [Standard Schema v1](https://standardschema.dev/) (Zod v4, Valibot, ArkType, and more). Every model runs on the Firebase Admin SDK, Firebase Web SDK, or an in-memory adapter — with cursor pagination, aggregations, and atomic transactions.

## v1.2.0 Release Highlights (2026-12-31)

- **Stable Query/Document Keys & SSR Guards for Framework Bindings**:
  - Core `TypedQuery.toKey()` builds a deterministic key; `./react` exports `documentKey()` and `queryKey()`, and `useDocument` / `useQuery` memoize stores by logical key.
  - `./vue`: `ssr` option and SSR guard returning `getServerSnapshot()` without subscribing; `useReactiveStore` returns a `ReactiveStoreRef` with `.stop()`.
  - `./svelte`: `ssr` option that returns `getServerSnapshot()` without attaching listeners.
- **Strict `doctor` Index & Vector Validation**: `missing-composite-index` checks prefix field kinds, `orderBy` order and direction, and inequality placement; new `invalid-vector-config` error rule; `missing-vector-index` flags index entries that do not emit `vectorConfig`.

## v1.1.0 Release Highlights (2026-12-31)

- **Framework Reactive Bindings (`./react`, `./vue`, `./svelte`)**:
  - `@blueheartsworkshop/typed-firestore-odm/react`: `useReactiveStore`, `useDocument`, `useQuery` built on `useSyncExternalStore` (StrictMode safe).
  - `@blueheartsworkshop/typed-firestore-odm/vue`: `useReactiveStore`, `useDocument`, `useQuery` composables powered by `shallowRef` + `watchEffect(onCleanup)` + `toValue`.
  - `@blueheartsworkshop/typed-firestore-odm/svelte`: Zero-runtime-import `toSvelteStore`, `documentStore`, `queryStore` readable store adapters.
  - All three are optional `peerDependencies`; core `dependencies` remains strictly `@standard-schema/spec`.
- **CLI `doctor` command (`typed-firestore-odm doctor [input] [--json] [--strict]`)**: Diagnoses 7 common config issues across models and subcollections (`missing-security-rules`, `missing-composite-index`, `missing-vector-index`, `unknown-ref-target`, `transitions-without-optimistic-lock`, `invalid-transition-field`, `derive-unknown-source`).
- **10-Tab Live Playground**: Adds `firestore.rules.test.ts`, `schema.json` (JSON Schema Draft 2020-12), and `openapi.json` (OpenAPI 3.1) preview tabs, a **Declarative Suite (v1.0)** preset, and an **Auto-indexes** toggle.
- **Core Runtime Mutation Hardening**: Added targeted tests for `collection.ts`, `document.ts`, `query.ts`, and `pipeline.ts` (`collection.ts` `86.31%`, `document.ts` `80.97%` mutation score).

## v1.0.0 GA Release Highlights (2026-12-31)

- **General Availability (`v1.0.0`)**: Stable SemVer-guaranteed API across all 9 entrypoints (`core`, `admin`, `web`, `memory`, `zod`, `yaml`, `yaml/runtime`, `vite`, `codegen`).
- **Stryker mutation-tested declarative suite**: All 6 declarative modules exceed 82% mutation score (`optimistic-lock.ts` 91.67%, `rules-test.ts` 91.23%, `derive.ts` 90.97%, `introspect.ts` 88.79%, `json-schema.ts` 86.91%, `include.ts` 82.48%), with `Document.get({ include })` dot-path relations and `none` read policy edge cases fixed.
- **Vector YAML, `QuerySpec.nearest`, and `--auto-indexes`**: Declare `vector(N)` or `{ type: vector, dimension, distanceMeasure? }`, use `nearest` inside `QuerySpec` and parameterized YAML `scopes`, emit `vectorConfig` in `firestore.indexes.json`, and auto-infer composite/vector indexes with `--auto-indexes`.
- **Runtime relations & declarative `include`**: Auto-wire YAML `ref(target)` / `ref(target)[]` relations (or declare `ModelOptions.relations`) and batch-load them via `Document.get({ include })` / `Collection.find({ ...spec, include })` backed by `getMany`, including subcollection queries and field projection.
- **Declarative `roles` + `access` & `--rules-test`**: Compile top-level `roles:` and model `access:` policies (`public`, `none`, `authenticated`, `owner(field)`, `role(...)`) into `firestore.rules` (verified against Firestore Emulator Rules compiler) and scaffold `@firebase/rules-unit-testing` Vitest suites with `--rules-test`.
- **State machine (`transitions`) & optimistic locking (`optimisticLock`)**: Atomic `doc.transition(field, nextValue, extraPatch?)`, `InvalidTransitionError` / `VersionConflictError`, and `{ expectedVersion }` checks on `update`, `set`, and `merge` with automatic `_rev` stamping and matching `firestore.rules` guards.
- **Derived/computed fields & composite keys (`key`)**: Write-time `derive` (`lowercase`, `uppercase`, `trim`, `slug`, `tokens`, `prefixes`, `concat`, with chaining support), read-time virtual `computed` (`compileTemplate`), and deterministic `key` IDs via `collection.docByKey(parts)`.
- **DX & artifacts**: Contextual `defineSchema` typing, `.store()` shorthand on `Document` / `Collection` / `TypedQuery` / `CollectionGroup`, `--json-schema` (Draft 2020-12), `--openapi` (3.1.0), and `typed-firestore-odm introspect <json-file>`.

```yaml
roles:
  admin: "request.auth != null && request.auth.token.role == 'admin'"
models:
  orders:
    optimisticLock: true
    key: "${orgId}:${slug}"
    derive:
      slug: { from: title, op: slug }
    access:
      read: authenticated
      create: [authenticated, owner(ownerId)]
      update: [owner(ownerId), role(admin)]
      delete: role(admin)
    fields:
      orgId: string
      ownerId: string
      title: string
      slug: string
      embedding: vector(4)
      status:
        type: enum
        values: [pending, paid, shipped]
        transitions:
          pending: [paid]
          paid: [shipped]
          shipped: []
```

See [Declarative Suite API](https://github.com/BlueHeartsWorkShop/typed-firestore-odm/blob/main/docs/api.md#declarative-suite-v090) and [YAML Declarative Features](https://github.com/BlueHeartsWorkShop/typed-firestore-odm/blob/main/docs/yaml-codegen.md#declarative-suite-v090).

## v0.8.0 Release Highlights (2026-12-30)

- **Vector Search**: Store embeddings with `vectorValue` and query them with `findNearest` (`EUCLIDEAN`, `COSINE`, `DOT_PRODUCT`), with pre-filters. Supported on the Admin and Memory adapters; the Web adapter writes vectors but cannot search them.
- **Reactive Snapshot Stores**: `createDocumentStore` / `createQueryStore` give ref-counted stores for `useSyncExternalStore`, Vue, or plain TypeScript, with no framework dependency.

See [Vector search](https://github.com/BlueHeartsWorkShop/typed-firestore-odm/blob/main/docs/api.md#vector-search) and [Reactive snapshot stores](https://github.com/BlueHeartsWorkShop/typed-firestore-odm/blob/main/docs/api.md#reactive-stores).

## v0.7.0 Release Highlights (2026-12-30)

- **Realtime `onSnapshot`**: Subscribe to documents, collections, collection groups, and queries on the Admin, Web, and Memory adapters, with converted data and `added` / `modified` / `removed` diffs.
- **Schema Diff CLI**: Compare two YAML model versions, flag breaking changes, and get suggested migrations.

```ts
import { z } from 'zod';
import { createMemoryAdapter, defineModel } from '@blueheartsworkshop/typed-firestore-odm';

const User = defineModel({ name: 'users', schema: z.object({ name: z.string(), score: z.number() }), softDelete: true });
const users = User.collection(createMemoryAdapter());

const unsubscribe = users.where('score', '>=', 1).onSnapshot(
  (items, meta) => {
    for (const change of meta.changes) console.log(change.type, change.id, change.doc.name);
  },
  error => console.error(error),
);

await users.create({ name: 'Ada', score: 1 }, 'ada'); // added
await users.doc('ada').softDelete();                  // removed
unsubscribe();
```

```sh
pnpm exec typed-firestore-odm diff models.before.yaml models.yaml --fail-on-breaking --suggest-migrations
```

See [Realtime subscriptions](https://github.com/BlueHeartsWorkShop/typed-firestore-odm/blob/main/docs/api.md#realtime) and [Schema Diff](https://github.com/BlueHeartsWorkShop/typed-firestore-odm/blob/main/docs/yaml-codegen.md#schema-diff).

## v0.6.0 Release Highlights (2026-12-30)

- **Zero-codegen static typing (`Register` / `RegisteredModels`)**: Augment `Register` on `@blueheartsworkshop/typed-firestore-odm/yaml` or `./yaml/runtime` for Prisma/TanStack-style autocomplete and strict dot-path inference without generating runtime schema files.
- **Pure `.d.ts` generator (`--types-only`, `--no-register`)**: Emit standalone TypeScript declarations with zero Zod/Valibot dependency via `generateTypeDeclarations` / `generateTypesFromYaml`, CLI flags `--types-only` / `--no-register`, or `odm.config.yaml` (`typesOnly` / `typesOut`).
- **Browser/Edge-safe runtime (`@blueheartsworkshop/typed-firestore-odm/yaml/runtime`)**: Pure runtime loader bundling zero `node:fs` and zero `yaml` parser code (`defineDatabaseFromConfig`, `buildModelsFromConfig`, `deserializeModelsConfig`).
- **Vite / Rollup plugin (`@blueheartsworkshop/typed-firestore-odm/vite`)**: `typedFirestoreYaml()` (no peer dependencies, build-time only) compiles YAML models into `virtual:typed-firestore-odm/models` with HMR updates and automatic `.d.ts` emission.
- **5-artifact browser Playground**: Preview `models.gen.ts`, `odm.d.ts`, `firestore.rules`, `firestore.indexes.json`, and `fixtures.gen.ts` live at [GitHub Pages](https://blueheartsworkshop.github.io/typed-firestore-odm/playground).
- **Previous YAML-First foundations (`v0.5.0`)**: `ref(target)` relation validation, `$param` scopes, named `hooks`/`transforms`, declarative `seeds`, multi-file `include` / `odm.config.yaml`, and CLI `init --config` / `validate` / `seed --dry-run`.

![Architecture overview](https://raw.githubusercontent.com/BlueHeartsWorkShop/typed-firestore-odm/main/docs/images/architecture-overview-en.svg)

## Entrypoints

| Import | Contents | Needs |
| --- | --- | --- |
| `typed-firestore-odm` | Models, collections, documents, queries, transactions, converters, field values, schema utilities, memory adapter | No peer dependency |
| `@blueheartsworkshop/typed-firestore-odm/admin` | `createAdminAdapter` | `firebase-admin` >= 12 |
| `@blueheartsworkshop/typed-firestore-odm/web` | `createWebAdapter` | `firebase` >= 11 |
| `@blueheartsworkshop/typed-firestore-odm/memory` | `createMemoryAdapter`, `MemoryAdapter` | No peer dependency |
| `@blueheartsworkshop/typed-firestore-odm/zod` | `timestampSchema`, `dateOrTimestampSchema`, `fieldValueSchema`, `withFieldValueSchema`, `createModelSchemas` | `zod` |
| `@blueheartsworkshop/typed-firestore-odm/codegen` | `parseModelsYaml`, `generateTypeScript`, `generateFromYaml`, `generateTypeDeclarations`, `generateTypesFromYaml`, `generateFirestoreIndexes`, `generateIndexesFromYaml`, `diffModelsConfig`, `diffModelsYaml`, `formatSchemaDiff`, `YamlModelError` (YAML → TS models & pure `.d.ts`, schema diff) | No peer dependency (`yaml` is bundled) |
| `@blueheartsworkshop/typed-firestore-odm/yaml` | `defineDatabaseFromYaml`, `loadDatabaseFromFile`, `buildModelsFromYaml`, `seedDatabase`, `loadModels`, `loadOdmConfig`, `Register`, `RegisteredModels` (Node zero-codegen runtime YAML ODM) | No peer dependency (`yaml` is bundled; Zod/Valibot **not** required) |
| `@blueheartsworkshop/typed-firestore-odm/yaml/runtime` | `defineDatabaseFromConfig`, `buildModelsFromConfig`, `deserializeModelsConfig`, `Register`, `RegisteredModels` (Browser/Edge pure runtime) | No peer dependency (zero `node:fs`, zero `yaml` parser) |
| `@blueheartsworkshop/typed-firestore-odm/vite` | `typedFirestoreYaml` (Vite / Rollup plugin: virtual YAML module, HMR, auto `.d.ts`) | No peer dependency (`yaml` bundled, build-time only) |
| `@blueheartsworkshop/typed-firestore-odm/react` | `useReactiveStore`, `useDocument`, `useQuery`, `optionsKey` | `react` >= 18 (optional) |
| `@blueheartsworkshop/typed-firestore-odm/vue` | `useReactiveStore`, `useDocument`, `useQuery` | `vue` >= 3.3 (optional) |
| `@blueheartsworkshop/typed-firestore-odm/svelte` | `toSvelteStore`, `documentStore`, `queryStore` | `svelte` >= 4 (optional, zero runtime imports) |
| `typed-firestore-odm` (CLI) | `init [--config]`, `generate [input]`, `validate [input]`, `doctor [input] [--json] [--strict]`, `seed [input] --dry-run`, `diff <before> <after>`, `introspect <file>`, `odm.config.yaml` auto-discovery; `generate` supports `-o`, `--schema`, `--types-only`, `--no-register`, `--import-extension`, `--indexes`, `--auto-indexes`, `--rules`, `--rules-test`, `--json-schema`, `--openapi`, `--fixtures`, `--watch`, `--check` | No peer dependency |

The core entrypoint is isolated: it never imports `firebase-admin`, `firebase`, or `zod`. All three are optional peer dependencies, so you install only what you use. The only runtime dependency is `@standard-schema/spec`.

## Why typed-firestore-odm?

| Feature | What you get |
| --- | --- |
| YAML-First declarative ODM | Prisma-style `models.yaml`: fields, `ref(...)`, timestamps, soft delete, scopes (static and `$param`), subcollections, hooks, transforms, and seed data in one file |
| Zero-codegen runtime | `defineDatabaseFromYaml` / `loadDatabaseFromFile` build live models with a built-in Standard Schema compiler. No Zod, no build step |
| Optional static codegen | `typed-firestore-odm generate` emits TypeScript types, Zod/Valibot schemas, indexes, Security Rules, and fixtures |
| Standard Schema v1 | Bring Zod v4, Valibot, ArkType, or any other compliant library. Validation must be synchronous. |
| Declarative API | `defineSchema`, `doc.sub`, `find` / `findOne`, scopes, transforms, and hooks |
| Converter pipeline | Six modes (`raw`, `get`, `create`, `set`, `update`, `archive`) plus a restore conversion |
| Adapters | Firebase Admin SDK, Firebase Web SDK, and in-memory |
| Field values | SDK-independent `serverTimestamp`, `increment`, `arrayUnion`, `arrayRemove`, `deleteField`, `vectorValue`, typed with `WithFieldValue` |
| Nested data | Type-safe subcollections and `CollectionGroup` queries |
| Atomic operations | Transactional `ArchiveCollection` archive/restore, typed transactions and batches |

## Install

```sh
pnpm add @blueheartsworkshop/typed-firestore-odm zod
pnpm add firebase-admin   # server
pnpm add firebase         # web client
```

Requires Node.js 20 or later. Both ESM and CommonJS builds are shipped.

## Quick Start

Start from YAML (recommended), or use the [TypeScript-first API](#alternative-typescript-first-definemodel--zodvalibot) if you prefer code.

### Step 1: Write `models.yaml`

```yaml
# models.yaml
models:
  users:
    timestamps: true
    softDelete: true
    fields:
      name: string
      email: string(email)
      role: enum(admin, member) = member
      invitedBy: { type: ref, target: users, optional: true }
    scopes:
      admins: { where: { role: admin } }                  # static scope
      byRole: { where: { role: $role }, limit: 20 }       # parameterized scope
    subcollections:
      posts:
        fields:
          title: string
          tags: string[] = []
    seeds:
      - id: ada
        data: { name: Ada, email: ada@example.com, role: admin }
        subcollections:
          posts:
            - data: { title: Hello, tags: [intro] }
```

`pnpm exec typed-firestore-odm init` writes a starter file for you. See the [YAML-First Guide](https://github.com/BlueHeartsWorkShop/typed-firestore-odm/blob/main/docs/yaml-codegen.md) for the full syntax.

### Step 2A: Run it with zero codegen

```ts
import { createMemoryAdapter } from '@blueheartsworkshop/typed-firestore-odm';
import { loadDatabaseFromFile, loadModels, seedDatabase } from '@blueheartsworkshop/typed-firestore-odm/yaml';

const adapter = createMemoryAdapter();
const db = loadDatabaseFromFile('./models.yaml', adapter); // or defineDatabaseFromYaml(yamlText, adapter)
await seedDatabase(loadModels('./models.yaml').config, adapter);               // inserts the `seeds:` documents

const users = db.collections.users;
const grace = await users.create({ name: 'Grace', email: 'grace@example.com' }, 'grace');
const admins = await users.scopes.admins().get();
const members = await users.scopes.byRole({ role: 'member' }).get();
await grace.softDelete();
```

The runtime compiles YAML fields into Standard Schema validators itself. Nothing to install besides this package, and there is no generation step.

### Step 2B: Vite + Browser/Edge Zero-Codegen (Recommended for Web/Edge)

```ts
// vite.config.ts
import { defineConfig } from 'vite';
import { typedFirestoreYaml } from '@blueheartsworkshop/typed-firestore-odm/vite';

export default defineConfig({
  plugins: [typedFirestoreYaml({ schema: './models.yaml', typesOut: './src/odm.d.ts' })],
});
```

```ts
// client.ts (zero node:fs, zero yaml parser, full static autocomplete via Register)
import { config } from 'virtual:typed-firestore-odm/models';
import { createWebAdapter } from '@blueheartsworkshop/typed-firestore-odm/web';
import { defineDatabaseFromConfig } from '@blueheartsworkshop/typed-firestore-odm/yaml/runtime';

const db = defineDatabaseFromConfig(config, createWebAdapter(firestore));
const admins = await db.collections.users.scopes.byRole({ role: 'admin' }).get();
```

### Step 2C: Optional static TypeScript codegen (or `--types-only`)

```sh
npx typed-firestore-odm generate --types-only -o src/odm.d.ts   # pure .d.ts (Register)
npx typed-firestore-odm generate                                 # full models.gen.ts + artifacts
```

This emits fully typed `defineModel` code with dot-path typing and Zod (or Valibot) schemas, plus `firestore.indexes.json`, `firestore.rules`, and test fixtures when configured in `odm.config.yaml`.

### Alternative: TypeScript-first (`defineModel` + Zod/Valibot)

```ts
import { z } from 'zod';
import { createMemoryAdapter, defineModel, increment } from '@blueheartsworkshop/typed-firestore-odm';
import { timestampSchema } from '@blueheartsworkshop/typed-firestore-odm/zod';

const userSchema = z.object({
  name: z.string().trim().min(1),
  score: z.number(),
});

export const User = defineModel({
  name: 'users',
  schemas: {
    base: userSchema,
    // Read schema: declare the injected `id` and timestamps, or Zod strips them.
    get: userSchema.extend({
      id: z.string(),
      createdAt: timestampSchema().optional(),
      updatedAt: timestampSchema().optional(),
    }),
  },
});

const adapter = createMemoryAdapter();
const users = User.collection(adapter);

const ada = await users.create({ name: '  Ada ', score: 1 }, 'ada');
await ada.update({ score: increment(2) });

const data = await ada.getOrThrow(); // { id: 'ada', name: 'Ada', score: 3, createdAt, updatedAt }
const top = await users.where('score', '>=', 1).orderBy('score', 'desc').limit(10).get();
```

### Choose an adapter

Only the adapter changes; models stay the same.

```ts
// Server
import { initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { createAdminAdapter } from '@blueheartsworkshop/typed-firestore-odm/admin';

initializeApp();
const adapter = createAdminAdapter(getFirestore());
```

```ts
// Web client
import { initializeApp } from 'firebase/app';
import { getFirestore } from 'firebase/firestore';
import { createWebAdapter } from '@blueheartsworkshop/typed-firestore-odm/web';

const app = initializeApp({ projectId: 'your-project-id' /* ...your Firebase config */ });
const adapter = createWebAdapter(getFirestore(app));
```

```ts
// Tests and local development
import { createMemoryAdapter } from '@blueheartsworkshop/typed-firestore-odm';

const adapter = createMemoryAdapter();
```

The Web SDK has no native `create`, so the web adapter runs `create()` (and batches containing a create) inside a transaction.

### Write semantics

- `create()` validates with `create ?? set ?? base`. Full `set()` validates with `set ?? base`. `update()` and `set(data, { merge: true })` write partial data and are **not** schema-validated by default. Opt in to touched-path validation with `fieldSchemas` (plus `unknownUpdatePath`), or with YAML `validateOnUpdate` in codegen; see [Schemas & Migrations](https://github.com/BlueHeartsWorkShop/typed-firestore-odm/blob/main/docs/schemas-and-migrations.md).
- `createdAt` / `updatedAt` are added automatically; disable with `timestamps: false`.
- A `set()` without merge replaces the document and does not keep `createdAt`. Use `update()` or merge to preserve it.

## Valibot (Standard Schema v1)

Pass Standard Schema objects directly, with no wrapper or plugin.

```ts
import * as v from 'valibot';
import { createMemoryAdapter, defineModel } from '@blueheartsworkshop/typed-firestore-odm';

const tagSchema = v.object({ label: v.pipe(v.string(), v.trim(), v.nonEmpty()) });

const Tag = defineModel({
  name: 'tags',
  schemas: {
    base: tagSchema,
    get: v.object({ ...tagSchema.entries, id: v.string() }),
  },
});

const tags = Tag.collection(createMemoryAdapter());
const tag = await tags.create({ label: ' oss ' });
const data = await tag.get(); // { id, label: 'oss' } | undefined
```

## Declarative API

### Hierarchy with `defineSchema`

Declare the whole tree top-down. `doc.sub.*` walks it, and `db.groups` includes every nested subcollection.

```ts
import { z } from 'zod';
import { createDatabase, createMemoryAdapter, defineSchema, increment } from '@blueheartsworkshop/typed-firestore-odm';

const models = defineSchema({
  orgs: {
    schema: z.object({ name: z.string() }),
    subcollections: {
      projects: {
        schema: z.object({ title: z.string(), stars: z.number() }),
        archive: 'projects_trash',
        subcollections: {
          tasks: { schema: z.object({ title: z.string(), done: z.boolean() }) },
        },
      },
    },
  },
});

const db = createDatabase(createMemoryAdapter(), models);
const org = await db.collections.orgs.create({ name: 'Acme' }, 'acme');
const project = await org.sub.projects.create({ title: 'Launch', stars: 1 }, 'launch');
await project.sub.tasks.create({ title: 'Ship', done: false }, 't1');
await project.merge({ stars: increment(1) }); // set(data, { merge: true })

const open = await db.groups.tasks.find({ where: { done: false } });
const top = await org.sub.projects.findOne({ where: { stars: { gte: 1 } }, orderBy: { stars: 'desc' } });

// Commits after the callback; nothing is written if it throws.
await db.batch(batch => {
  batch.update(project, { stars: increment(1) });
});
```

### Model shorthand, transforms, hooks, and scopes

`schema` replaces `schemas: { base }`, `timestamps` takes a boolean, and `archive` names the archive collection.

```ts
import { z } from 'zod';
import { createMemoryAdapter, defineModel } from '@blueheartsworkshop/typed-firestore-odm';

const Member = defineModel({
  name: 'members',
  schema: z.object({ email: z.string(), age: z.number(), handle: z.string().optional() }),
  timestamps: true,
  archive: 'members_trash',
  transforms: { email: { write: email => email.trim().toLowerCase() } },
  hooks: { beforeCreate: data => ({ ...data, handle: String(data.email).split('@')[0] }) },
  scopes: {
    adults: query => query.where('age', '>=', 18),
    olderThan: (query, age: number) => query.where('age', '>', age),
  },
});

const members = Member.collection(createMemoryAdapter());
await members.create({ email: ' Ada@Example.com ', age: 36 }, 'ada');
const adults = await members.scopes.adults().orderBy('age').get();
const count = await members.scopes.olderThan(30).count();
```

See the [API reference](https://github.com/BlueHeartsWorkShop/typed-firestore-odm/blob/main/docs/api.md#definemodel) for ordering rules and limits, and [`QuerySpec`](https://github.com/BlueHeartsWorkShop/typed-firestore-odm/blob/main/docs/api.md#queryspec) for the full query syntax.

## Subcollections and CollectionGroup

```ts
import { z } from 'zod';
import { createMemoryAdapter, defineModel } from '@blueheartsworkshop/typed-firestore-odm';

const postSchema = z.object({ title: z.string(), rank: z.number() });

const Post = defineModel({
  name: 'posts',
  schemas: { base: postSchema, get: postSchema.extend({ id: z.string() }) },
});

const Author = defineModel({
  name: 'authors',
  schemas: { base: z.object({ name: z.string() }) },
  subcollections: { posts: Post },
});

const adapter = createMemoryAdapter();
const ada = await Author.collection(adapter).create({ name: 'Ada' }, 'ada');

// Path: authors/ada/posts. `parentalId: 'ada'` is stored automatically.
await ada.subcollection('posts').create({ title: 'Hello', rank: 1 });

// Every `posts` collection, under any parent.
const ranked = await Post.collectionGroup(adapter).orderBy('rank', 'desc').limit(5).get();
```

The collection ID is the child model's `name`. On a real Firestore, filtered or ordered collection group queries may require an index.

## Archive and Restore (`ArchiveCollection`)

```ts
import { z } from 'zod';
import { createMemoryAdapter, defineModel } from '@blueheartsworkshop/typed-firestore-odm';

const Note = defineModel({
  name: 'notes',
  schemas: { base: z.object({ body: z.string() }) },
  // archiveCollectionName: 'archived_notes' (default: `archived_<name>`)
});

const adapter = createMemoryAdapter();
const notes = Note.collection(adapter);
const archive = Note.archiveCollection(adapter);

const note = await notes.create({ body: 'keep me' }, 'n1');

await note.archive(); // atomically moves notes/n1 -> archived_notes/n1 and adds `archivedAt`
const archived = await archive.get('n1'); // { body, archivedAt?, ... } | undefined

await archive.restore('n1', notes); // atomically moves it back and removes `archivedAt`

await note.archive();
await archive.purge('n1'); // permanent delete
```

For subcollection documents the archive is a sibling collection under the same parent. Use `doc.archiveCollection()` or `collection.archiveCollection()` to get it.

## Transactions and Batches

```ts
import { z } from 'zod';
import {
  createMemoryAdapter,
  createTypedBatch,
  defineModel,
  increment,
  runTypedTransaction,
} from '@blueheartsworkshop/typed-firestore-odm';

const Account = defineModel({
  name: 'accounts',
  schemas: { base: z.object({ balance: z.number() }) },
});

const adapter = createMemoryAdapter();
const accounts = Account.collection(adapter);
const from = await accounts.create({ balance: 100 }, 'from');
const to = await accounts.create({ balance: 0 }, 'to');

await runTypedTransaction(adapter, async tx => {
  const source = await tx.get(from); // reads must come before writes
  if (!source || source.balance < 30) throw new Error('Insufficient balance');
  tx.update(from, { balance: increment(-30) });
  tx.update(to, { balance: increment(30) });
});

const batch = createTypedBatch(adapter);
batch.create(accounts.doc('new'), { balance: 0 });
batch.delete(to);
await batch.commit();
```

Every document in a transaction or batch must use the same adapter instance. Transactions also offer `tx.getOrThrow(doc)` and `tx.getMany(docs)`, and `db.batch(callback)` commits for you.

## Model Composition, Database Facade, and Strict Field-Path Typing

```ts
import { z } from 'zod';
import { createDatabase, createMemoryAdapter, defineModel, increment } from '@blueheartsworkshop/typed-firestore-odm';

const baseUser = defineModel({
  name: 'users',
  schemas: {
    base: z.object({
      email: z.string().email(),
      profile: z.object({ displayName: z.string(), visits: z.number() }),
    }),
  },
  // Runs after `id` strip on create (before validation), and before `stripUpdateFields` on set/update.
  writeFilters: [
    (data, { mode }) => ({
      ...data,
      ...(typeof data.email === 'string' ? { emailLower: data.email.toLowerCase() } : {}),
      ...(mode === 'create' ? { schemaVersion: 1 } : {}),
    }),
  ],
});

const Post = defineModel({
  name: 'posts',
  schemas: { base: z.object({ title: z.string(), views: z.number() }) },
});

// Immutable model composition
const User = baseUser.withSubcollections({ posts: Post }).extend({
  immutableFields: ['profile.displayName'],
});

// Group models behind one shared adapter
const db = createDatabase(createMemoryAdapter(), { users: User, posts: Post });
const ada = await db.collections.users.create(
  { email: 'Ada@Example.com', profile: { displayName: 'Ada', visits: 1 } },
  'ada',
);

// Strict dot-path typing on update, where, select, and numeric aggregations
await ada.update({ 'profile.visits': increment(1) });
const projected = await db.collections.users
  .where('profile.visits', '>=', 1)
  .select('email', 'profile.displayName')
  .get(); // readonly { id: string; email: string; profile: { displayName: string } }[]
const totalVisits = await db.collections.users.sum('profile.visits');
```

## YAML-First Guide

Define models in a YAML file, run them directly through the `/yaml` entrypoint, or generate typed `defineModel` code from them with no YAML parser at runtime:

```sh
pnpm exec typed-firestore-odm init
pnpm exec typed-firestore-odm validate models.yaml
pnpm exec typed-firestore-odm generate models.yaml -o src/db/models.gen.ts --check
```

```yaml
models:
  users:
    timestamps: true
    fields:
      email: string(email)
      role: enum(admin, member) = member
    subcollections:
      posts:
        fields:
          title: string
          tags: string[] = []
```

YAML also supports reusable `types:`, discriminated `union` fields, inline `immutable` / `ignoreOnUpdate`, and `indexes` written to `firestore.indexes.json` with `--indexes`.

Generated models are plain `defineModel` results, so they keep full dot-path typing and can be extended with `.extend({ writeFilters })`. See [YAML-First Guide](https://github.com/BlueHeartsWorkShop/typed-firestore-odm/blob/main/docs/yaml-codegen.md) for the full syntax.

## Performance & I/O Features

```ts
// Skip schema validation on trusted reads
const fast = await users.doc('ada').get({ validate: false });
const allFast = await users.getAll({ validate: false });

// Batch document reads (Admin: db.getAll, Web: 30-ID `in` query chunks)
const fetched = await users.getMany(['ada', 'grace', 'missing']); // [User, User, undefined]

// Server-side aggregations (avoids downloading full documents)
const total = await users.count();
const stats = await users.where('score', '>=', 1).aggregate({
  total: { type: 'count' },
  sumScore: { type: 'sum', field: 'score' },
  avgScore: { type: 'average', field: 'score' },
});

// Auto-chunked bulk writes (up to 500 writes per Firestore batch)
await users.bulkCreate(items, { chunkSize: 500, concurrency: 2 });
await users.bulkUpdate([{ id: 'ada', data: { score: increment(1) } }]);
await users.bulkDelete(['old-id-1', 'old-id-2']);

// Field projection (defaults `validate` to `false` unless overridden)
const projected = await users.select('name', 'score').get();

// Cursor pagination and async streaming
const page = await users.orderBy('score', 'desc').paginate({ pageSize: 25 });
if (page.hasMore) {
  const next = await users.orderBy('score', 'desc').paginate({ pageSize: 25, cursor: page.nextCursor });
}
for await (const user of users.orderBy('score', 'desc').stream({ pageSize: 100 })) {
  console.log(user.name);
}
```

## Performance & Benchmarks

Measured with `pnpm bench` (Vitest v5.1.2, Node.js `v26.15.0`, Apple M6 `arm64`). Benchmarks run **in-memory** against `createMemoryAdapter()` and Zod v4 schemas; network/billing gains on real Firestore (fewer RPCs for `getMany`, server-side `count`/`aggregate`, reduced payload for `select`) are not reflected in memory timings.

### `ConverterPipeline` hot paths

| Benchmark | Ops/sec (hz) | Mean latency |
| --- | ---: | ---: |
| `toFirestoreUpdate` — flat exclusions (zero-copy fast path) | 6,742,211 | 0.0002 ms |
| `toFirestoreUpdate` — nested exclusions (recursive strip) | 959,459 | 0.0011 ms |
| `toFirestoreCreate` — plain object (zero-copy validation path) | 453,352 | 0.0025 ms |
| `toFirestoreCreate` — object with `FieldValueSentinel` | 123,762 | 0.0089 ms |
| `fromFirestoreGet` — `validate: false` | 22,909,170 | < 0.0001 ms |
| `fromFirestoreGet` — `validate: true` (Zod v4) | 3,274,077 | 0.0003 ms |

### `Collection` I/O (in-memory, 200 seeded docs)

| Benchmark | Ops/sec (hz) | Mean latency |
| --- | ---: | ---: |
| `getAll({ validate: false })` | 2,730 | 0.3769 ms |
| `getAll()` (`validate: true`) | 2,419 | 0.4224 ms |
| `getMany(100 ids)` | 3,903 | 0.5353 ms |
| `Promise.all(100 doc().get())` | 1,187 | 1.2288 ms |
| `count()` | 13,824 | 0.0766 ms |
| `getAll()` (full read, vs aggregations) | 2,400 | 0.4270 ms |
| `aggregate({ count, sum, avg })` | 1,776 | 0.5735 ms |
| `bulkCreate(1_200 items)` (3 chunks of 500) | 120 | 8.4557 ms |
| `select('name', 'score').get()` | 2,648 | 0.4029 ms |
| `getAll()` (vs `select`) | 1,516 | 0.6945 ms |

## Documentation
| Topic | When to read | English | 한국어 |
| --- | --- | --- | --- |
| Comparison | Feature and alternative comparison | [comparison.md](https://github.com/BlueHeartsWorkShop/typed-firestore-odm/blob/main/docs/comparison.md) | [comparison.ko.md](https://github.com/BlueHeartsWorkShop/typed-firestore-odm/blob/main/docs/comparison.ko.md) |
| Interactive YAML Playground | Edit YAML and preview generated TypeScript in the browser | [Playground (EN)](https://blueheartsworkshop.github.io/typed-firestore-odm/playground) | [플레이그라운드 (KO)](https://blueheartsworkshop.github.io/typed-firestore-odm/ko/playground) |
| API Reference | Complete API reference, constraints, throws, and FAQ | [api.md](https://github.com/BlueHeartsWorkShop/typed-firestore-odm/blob/main/docs/api.md) | [api.ko.md](https://github.com/BlueHeartsWorkShop/typed-firestore-odm/blob/main/docs/api.ko.md) |
| Architecture | Layered architecture, entrypoint isolation, and data flow | [architecture.md](https://github.com/BlueHeartsWorkShop/typed-firestore-odm/blob/main/docs/architecture.md) | [architecture.ko.md](https://github.com/BlueHeartsWorkShop/typed-firestore-odm/blob/main/docs/architecture.ko.md) |
| Converters | 6-mode converter pipeline, field protection, and sentinels | [converters.md](https://github.com/BlueHeartsWorkShop/typed-firestore-odm/blob/main/docs/converters.md) | [converters.ko.md](https://github.com/BlueHeartsWorkShop/typed-firestore-odm/blob/main/docs/converters.ko.md) |
| Adapters | Admin, Web, Memory, and custom adapter contracts | [adapters.md](https://github.com/BlueHeartsWorkShop/typed-firestore-odm/blob/main/docs/adapters.md) | [adapters.ko.md](https://github.com/BlueHeartsWorkShop/typed-firestore-odm/blob/main/docs/adapters.ko.md) |
| Schemas & Migrations | Schema design, Zod/Valibot, `Timestamp`/`deleteField`, and zero-downtime migrations | [schemas-and-migrations.md](https://github.com/BlueHeartsWorkShop/typed-firestore-odm/blob/main/docs/schemas-and-migrations.md) | [schemas-and-migrations.ko.md](https://github.com/BlueHeartsWorkShop/typed-firestore-odm/blob/main/docs/schemas-and-migrations.ko.md) |
| Queries & Performance | Composite indexes, billing/RPC costs, cursor pagination, streaming, and bulk write tuning | [queries-and-performance.md](https://github.com/BlueHeartsWorkShop/typed-firestore-odm/blob/main/docs/queries-and-performance.md) | [queries-and-performance.ko.md](https://github.com/BlueHeartsWorkShop/typed-firestore-odm/blob/main/docs/queries-and-performance.ko.md) |
| Transactions & Errors | Transactions, atomicity, error catalog, and soft-delete recovery | [transactions-and-errors.md](https://github.com/BlueHeartsWorkShop/typed-firestore-odm/blob/main/docs/transactions-and-errors.md) | [transactions-and-errors.ko.md](https://github.com/BlueHeartsWorkShop/typed-firestore-odm/blob/main/docs/transactions-and-errors.ko.md) |
| Testing | Memory vs Emulator verification matrix, test isolation, and benchmarking | [testing.md](https://github.com/BlueHeartsWorkShop/typed-firestore-odm/blob/main/docs/testing.md) | [testing.ko.md](https://github.com/BlueHeartsWorkShop/typed-firestore-odm/blob/main/docs/testing.ko.md) |
| YAML-First Guide | Runtime YAML loader, `odm.config.yaml`, `ref`, `$param` scopes, hooks, seeds, YAML model syntax, CLI, and programmatic API | [yaml-codegen.md](https://github.com/BlueHeartsWorkShop/typed-firestore-odm/blob/main/docs/yaml-codegen.md) | [yaml-codegen.ko.md](https://github.com/BlueHeartsWorkShop/typed-firestore-odm/blob/main/docs/yaml-codegen.ko.md) |
| Recipes | Practical patterns for common Firestore workflows | [recipes.md](https://github.com/BlueHeartsWorkShop/typed-firestore-odm/blob/main/docs/recipes.md) | [recipes.ko.md](https://github.com/BlueHeartsWorkShop/typed-firestore-odm/blob/main/docs/recipes.ko.md) |
| Releasing | Release checklist, verification, and bilingual doc policy | [releasing.md](https://github.com/BlueHeartsWorkShop/typed-firestore-odm/blob/main/docs/releasing.md) | [releasing.ko.md](https://github.com/BlueHeartsWorkShop/typed-firestore-odm/blob/main/docs/releasing.ko.md) |
| Changelog | Version history and release notes | [CHANGELOG.md](https://github.com/BlueHeartsWorkShop/typed-firestore-odm/blob/main/CHANGELOG.md) | [CHANGELOG.ko.md](https://github.com/BlueHeartsWorkShop/typed-firestore-odm/blob/main/CHANGELOG.ko.md) |

## Contributing & Security

See [CONTRIBUTING.md](https://github.com/BlueHeartsWorkShop/typed-firestore-odm/blob/main/CONTRIBUTING.md) for setup and verification, and [SECURITY.md](https://github.com/BlueHeartsWorkShop/typed-firestore-odm/blob/main/SECURITY.md) to report vulnerabilities and understand the Firestore security boundary.

## Development and Testing

```sh
pnpm install
pnpm typecheck            # tsc --noEmit
pnpm build                # ESM + CJS + type declarations
pnpm test                 # unit tests
pnpm bench                # Vitest v5 benchmark suite (in-memory)
pnpm test:emulator:exec   # Firestore Emulator integration tests (requires Java 25)
pnpm check:release        # version, changelog, bilingual docs, and exports checks
```

## Engineering Note

Read the full architecture deep dive and design trade-offs on the engineering blog:

- [Building a Type-Safe Firestore ODM with Standard Schema v1 & Converter Pipelines](https://blueheartsworkshop.github.io/notes/typed-firestore-odm.html)

## License

[MIT](https://github.com/BlueHeartsWorkShop/typed-firestore-odm/blob/main/LICENSE)
