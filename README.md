# typed-firestore-odm

Type-safe Firestore models for TypeScript. `typed-firestore-odm` validates and transforms data with [Standard Schema v1](https://standardschema.dev/), and works with the Firebase Admin SDK, Web SDK, or an in-memory adapter.

## Install

```sh
npm install typed-firestore-odm
npm install zod # or valibot, plus the Firebase SDK you use
```

Requires Node.js 20 or later. Firebase SDKs and Zod are optional peer dependencies; use `firebase-admin` on the server and `firebase` in Web clients.

## Define a model

Schemas can be any Standard Schema v1 implementation. This example uses Zod v4:

```ts
import { z } from 'zod/v4';
import { createAdminAdapter, defineModel, serverTimestamp } from 'typed-firestore-odm';
import { getFirestore } from 'firebase-admin/firestore';

const userSchema = z.object({
  name: z.string().trim().min(1),
  createdAt: z.date().optional(),
});

const User = defineModel({
  name: 'users',
  schemas: {
    base: userSchema,
    get: userSchema.extend({ id: z.string() }),
  },
  timestamps: { enabled: true },
});

const users = User.collection(createAdminAdapter(getFirestore()));
const user = users.doc('ada');
await user.create({ name: ' Ada ', createdAt: serverTimestamp() });
const data = await user.get(); // { id, name: 'Ada', createdAt, ... }
```

For Valibot, pass its Standard Schema-compatible schemas in the same `schemas: { base, get?, set? }` shape:

```ts
import * as v from 'valibot';
import { defineModel } from 'typed-firestore-odm';

const User = defineModel({
  name: 'users',
  schemas: {
    base: v.object({ name: v.pipe(v.string(), v.trim(), v.nonEmpty()) }),
    get: v.object({ id: v.string(), name: v.string() }),
  },
});
```

`base` is the default schema for reads and writes; `get` and `set` override those stages. Schema input and output types flow through model methods. Optional model settings include read filters, immutable fields, update exclusions, ID and parent ID injection, timestamps, and read/write validation.

## Collections and documents

`Model.collection(adapter)` returns a `Collection`. Use `doc(id)`, `create(data, id?)`, `getAll()`, and immutable query builders: `where`, `orderBy`, `limit`, `limitToLast`, `startAt`, `startAfter`, `endAt`, and `endBefore`. Queries support `get()`, `getRaw()`, and `first()`.

Documents provide `get()`, `getRaw()`, `getOrThrow()`, `exists()`, `create()`, `set()`, `update()`, and `delete()`. Declare nested models with `subcollections` to access them by key:

```ts
const Post = defineModel({ name: 'posts', schemas: { base: z.object({ title: z.string() }) } });
const User = defineModel({
  name: 'users', schemas: { base: userSchema }, subcollections: { posts: Post },
});
const posts = User.collection(adapter).doc('ada').subcollection('posts');
```

`Model.collectionGroup(adapter)` queries all collections with that model's collection ID.

## Adapters, transactions, and archives

- `createAdminAdapter(db)` and `createWebAdapter(db)` adapt the corresponding Firebase Firestore SDKs. Import from `typed-firestore-odm/admin` or `typed-firestore-odm/web` when preferred.
- `createMemoryAdapter()` provides an in-memory adapter for tests and local use.
- `runTypedTransaction(adapter, tx => ...)` and `createTypedBatch(adapter)` provide typed `get`, `create`, `set`, `update`, `delete`, and `archive` writes.
- `ArchiveCollection` stores archived documents in a sibling collection (default name `archived_<collection>`). Use `doc.archive()`, `archiveCollection.restore(id, targetCollection)`, and `purge(id)`.

Field value helpers are `serverTimestamp()`, `increment(number)`, `arrayUnion(...values)`, `arrayRemove(...values)`, and `deleteField()`. Adapters convert these sentinels to their SDK's native field values.

## Development

```sh
pnpm install
pnpm build
pnpm typecheck
pnpm test                 # Vitest unit tests
pnpm test:emulator:exec    # Firestore Emulator integration tests
```

The emulator command runs Firebase Emulator Suite through `firebase-tools` via `npx`. See [architecture](docs/ARCHITECTURE.md) for implementation details.

## License

MIT
