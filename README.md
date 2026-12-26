# typed-firestore-odm

[![npm version](https://img.shields.io/npm/v/typed-firestore-odm.svg)](https://www.npmjs.com/package/typed-firestore-odm)
[![CI](https://github.com/blueheart0/typed-firestore-odm/actions/workflows/ci.yml/badge.svg)](https://github.com/blueheart0/typed-firestore-odm/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](./LICENSE)

[한국어](./README.ko.md) · [API Reference](./docs/api.md) · [Architecture](./docs/architecture.md) · [Converters](./docs/converters.md) · [Adapters](./docs/adapters.md) · [Releasing](./docs/releasing.md)

Type-safe Firestore models for TypeScript. Data is validated and transformed with [Standard Schema v1](https://standardschema.dev/), and the same model runs on the Firebase Admin SDK, the Web SDK, or an in-memory adapter.

## Entrypoints

| Import | Contents | Needs |
| --- | --- | --- |
| `typed-firestore-odm` | Models, collections, documents, queries, transactions, converters, field values, schema utilities, memory adapter | No peer dependency |
| `typed-firestore-odm/admin` | `createAdminAdapter` | `firebase-admin` >= 12 |
| `typed-firestore-odm/web` | `createWebAdapter` | `firebase` >= 11 |
| `typed-firestore-odm/zod` | `timestampSchema`, `dateOrTimestampSchema`, `fieldValueSchema`, `withFieldValueSchema`, `createModelSchemas` | `zod` |

The core entrypoint is isolated: it never imports `firebase-admin`, `firebase`, or `zod`. All three are optional peer dependencies, so you install only what you use. The only runtime dependency is `@standard-schema/spec`.

## Why typed-firestore-odm?

| Feature | What you get |
| --- | --- |
| Standard Schema v1 | Bring Zod v4, Valibot, ArkType, or any other compliant library. Validation must be synchronous. |
| Converter pipeline | Six modes (`raw`, `get`, `create`, `set`, `update`, `archive`) plus a restore conversion |
| Adapters | Firebase Admin SDK, Firebase Web SDK, and in-memory |
| Field values | SDK-independent `serverTimestamp`, `increment`, `arrayUnion`, `arrayRemove`, `deleteField`, typed with `WithFieldValue` |
| Nested data | Type-safe subcollections and `CollectionGroup` queries |
| Atomic operations | Transactional `ArchiveCollection` archive/restore, typed transactions and batches |

## Install

```sh
pnpm add typed-firestore-odm zod
pnpm add firebase-admin   # server
pnpm add firebase         # web client
```

Requires Node.js 20 or later. Both ESM and CommonJS builds are shipped.

## Quick Start

```ts
import { z } from 'zod';
import { createMemoryAdapter, defineModel, increment } from 'typed-firestore-odm';
import { timestampSchema } from 'typed-firestore-odm/zod';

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
import { createAdminAdapter } from 'typed-firestore-odm/admin';

initializeApp();
const adapter = createAdminAdapter(getFirestore());
```

```ts
// Web client
import { initializeApp } from 'firebase/app';
import { getFirestore } from 'firebase/firestore';
import { createWebAdapter } from 'typed-firestore-odm/web';

const app = initializeApp({ projectId: 'your-project-id' /* ...your Firebase config */ });
const adapter = createWebAdapter(getFirestore(app));
```

```ts
// Tests and local development
import { createMemoryAdapter } from 'typed-firestore-odm';

const adapter = createMemoryAdapter();
```

The Web SDK has no native `create`, so the web adapter runs `create()` (and batches containing a create) inside a transaction.

### Write semantics

- `create()` and `set()` validate with the `set` schema (falling back to `base`). `update()` and `set(data, { merge: true })` write partial data and are **not** schema-validated.
- `createdAt` / `updatedAt` are added automatically; disable with `timestamps: { enabled: false }`.
- A `set()` without merge replaces the document and does not keep `createdAt`. Use `update()` or merge to preserve it.

## Valibot (Standard Schema v1)

Pass Standard Schema objects directly, with no wrapper or plugin.

```ts
import * as v from 'valibot';
import { createMemoryAdapter, defineModel } from 'typed-firestore-odm';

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

## Subcollections and CollectionGroup

```ts
import { z } from 'zod';
import { createMemoryAdapter, defineModel } from 'typed-firestore-odm';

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

## Soft Delete (`ArchiveCollection`) and Restore

```ts
import { z } from 'zod';
import { createMemoryAdapter, defineModel } from 'typed-firestore-odm';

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
} from 'typed-firestore-odm';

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

Every document in a transaction or batch must use the same adapter instance.

## Documentation

| Topic | English | 한국어 |
| --- | --- | --- |
| API Reference | [api.md](./docs/api.md) | [api.ko.md](./docs/api.ko.md) |
| Architecture | [architecture.md](./docs/architecture.md) | [architecture.ko.md](./docs/architecture.ko.md) |
| Converters | [converters.md](./docs/converters.md) | [converters.ko.md](./docs/converters.ko.md) |
| Adapters | [adapters.md](./docs/adapters.md) | [adapters.ko.md](./docs/adapters.ko.md) |
| Releasing | [releasing.md](./docs/releasing.md) | [releasing.ko.md](./docs/releasing.ko.md) |
| Changelog | [CHANGELOG.md](./CHANGELOG.md) | [CHANGELOG.ko.md](./CHANGELOG.ko.md) |

## Development and Testing

```sh
pnpm install
pnpm typecheck            # tsc --noEmit
pnpm build                # ESM + CJS + type declarations
pnpm test                 # unit tests
pnpm test:emulator:exec   # Firestore Emulator integration tests (requires Java 21)
pnpm check:release        # version, changelog, bilingual docs, and exports checks
```

## License

[MIT](./LICENSE)
