[한국어](./recipes.ko.md)

# Recipes

<GuideDiagram variant="recipes-map" locale="en" />

Copy-pasteable patterns for common Firestore workflows in `typed-firestore-odm` v1.0.0. Examples use the public APIs documented in the [API reference](./api.md), [Architecture](./architecture.md), and [YAML Codegen](./yaml-codegen.md).

Related: [Architecture](./architecture.md) · [Converters](./converters.md) · [Adapters](./adapters.md) · [Transactions & Errors](./transactions-and-errors.md) · [API Reference](./api.md)

::: tip Architectural Invariants
All recipes adhere to the zero-SDK core, boundary-only validation, SDK-agnostic sentinels, and cross-adapter parity guarantees outlined in [Architecture](./architecture.md).
:::

---

## 1. YAML Codegen, write filters, and CI

Keep generated output reproducible and put runtime rules in an extended model instead of editing generated code.

```yaml
# models.yaml
models:
  users:
    fields:
      email: string(email)
      displayName: string
```

```sh
pnpm exec typed-firestore-odm generate models.yaml -o src/db/models.gen.ts
pnpm exec typed-firestore-odm generate models.yaml -o src/db/models.gen.ts --check
```

```ts
// src/db/models.ts
import { usersModel } from './models.gen';

export const users = usersModel.extend({
  writeFilters: [data => ({
    ...data,
    ...(typeof data.email === 'string' ? { email: data.email.trim().toLowerCase() } : {}),
  })],
});
```

Run `generate ... --check`, `typed-firestore-odm validate models.yaml`, and `typed-firestore-odm seed --dry-run` in CI so stale generated files, invalid schemas, or failing seed states fail the pipeline without making local modifications.

::: tip CI Workflow Gate
Always run `--check` in your CI pipeline (`github actions`, `gitlab ci`) to guarantee developers commit generated types whenever `models.yaml` changes.
:::

---

## 2. Server-side Admin Adapter singleton

Initialize Admin once per process, then reuse the adapter and typed database in a Cloud Function, Next.js Route Handler, or Node API.

```ts
import { initializeApp, getApps } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { createAdminAdapter } from '@blueheartsworkshop/typed-firestore-odm/admin';
import { createTypedDatabase } from './db/models.gen';

if (getApps().length === 0) initializeApp();

export const db = createTypedDatabase(createAdminAdapter(getFirestore()));
```

In a Next.js Route Handler, use the shared `db` from server-only code and map request input to typed operations:

```ts
export async function GET() {
  const users = await db.collections.users.getAll();
  return Response.json(users);
}
```

::: warning Security Rules and Admin SDK
Keep authorization checks in your handler or service layer. The Admin SDK runs with full server credentials and completely bypasses client-facing Firebase Security Rules.
:::

---

## 3. Nested multi-tenant data and collection groups

Declare each child model on its parent. A document's `subcollection()` creates the correctly nested path; `db.groups` queries matching collection IDs across parents.

```ts
import { createDatabase, defineModel } from '@blueheartsworkshop/typed-firestore-odm';

const Task = defineModel({ name: 'tasks', schemas: { base: taskSchema } });
const Project = defineModel({ name: 'projects', schemas: { base: projectSchema }, subcollections: { tasks: Task } });
const Org = defineModel({ name: 'orgs', schemas: { base: orgSchema }, subcollections: { projects: Project } });

const db = createDatabase(adapter, { orgs: Org, projects: Project, tasks: Task });
const org = await db.collections.orgs.create({ name: 'Acme' }, 'acme');
const project = await org.subcollection('projects').create({ name: 'Launch' }, 'launch');
await project.subcollection('tasks').create({ title: 'Ship docs', done: false }, 'ship-docs');

const tasksAcrossOrgs = await db.groups.tasks.where('done', '==', false).get();
```

`db.groups` also collects nested subcollections, so passing only `{ orgs: Org }` is enough for `db.groups.tasks`. List a model in the map when you also need it in `db.collections`.

The same tree can be declared top-down with `defineSchema`, using `doc.sub` to walk it:

```ts
const models = defineSchema({
  orgs: {
    schema: orgSchema,
    subcollections: {
      projects: { schema: projectSchema, subcollections: { tasks: { schema: taskSchema } } },
    },
  },
});

const db = createDatabase(adapter, models);
await db.collections.orgs.doc('acme').sub.projects.doc('launch').sub.tasks
  .create({ title: 'Ship docs', done: false }, 'ship-docs');
const open = await db.groups.tasks.find({ where: { done: false } });
```

::: info Collection Group Scope Caution
`db.groups` queries every collection whose ID matches the model name across the entire database. Unrelated collections sharing the same segment name will also be scanned.
:::

---

## 4. Cursor-paginated list endpoint

`paginate` takes `pageSize` and an optional cursor from the same query's previous `nextCursor`.

```ts
export async function GET(request: Request) {
  const url = new URL(request.url);
  const pageSize = Math.min(Math.max(Number(url.searchParams.get('limit') ?? 25), 1), 100);
  const cursorParam = url.searchParams.get('cursor');
  const cursor = cursorParam ? JSON.parse(cursorParam) as readonly unknown[] : undefined;

  const page = await db.collections.users
    .orderBy('createdAt', 'desc')
    .paginate({ pageSize, cursor });

  return Response.json({ items: page.items, nextCursor: page.nextCursor });
}
```

::: warning Timestamp Cursors
When an ordered cursor value is a Firestore `Timestamp`, serialize and rehydrate it with its SDK type before passing the cursor back. Treat cursors as untrusted input and validate them at the endpoint boundary.
:::

---

## 5. Soft delete and archive recovery

`Document.archive()` performs the archive move in a transaction. Restore through `ArchiveCollection.restore()`; it uses a transaction to create the original document and delete its archived copy.

```ts
const users = db.collections.users;
const user = users.doc('ada');

await db.transaction(async tx => {
  // Reads must happen before writes in a Firestore transaction.
  const data = await tx.get(user);
  if (!data) return;
  await tx.archive(user, users.archiveCollection());
});

const restored = await users.archiveCollection().restore('ada', users);
```

For straightforward single-document archiving, `await user.archive()` is also available. For in-place logical deletion without moving collections, use `user.softDelete()` with the `active()` and `trashed()` query scopes. Keep the original target path when restoring nested documents so their subcollections remain attached.

---

## 6. Raw Firebase SDK alongside the ODM

Use the ODM for typed writes and queries while retaining raw SDK features that it does not provide, such as offline persistence. For converted realtime listeners, use the ODM's [`onSnapshot`](#_12-realtime-lists-with-soft-delete); use the SDK listener when you need SDK snapshot metadata. For Vector Search on Admin and Memory adapters, see [Recipe 13](#_13-vector-similarity-search).

```ts
import { collection, getFirestore, onSnapshot } from 'firebase/firestore';
import { increment } from '@blueheartsworkshop/typed-firestore-odm';
import { createWebAdapter } from '@blueheartsworkshop/typed-firestore-odm/web';
import { createTypedDatabase } from './db/models.gen';

const firestore = getFirestore(app);
const webDb = createTypedDatabase(createWebAdapter(firestore));

const stop = onSnapshot(collection(firestore, 'users'), snapshot => {
  const rawUsers = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
  renderUsers(rawUsers);
});

await webDb.collections.users.doc('ada').update({ score: increment(1) });
// Call stop() when the view unmounts.
```

::: warning Raw SDK Bypass
Configure Web SDK offline persistence on the same Firestore instance when needed. Raw SDK calls bypass ODM conversion, write filters, and validation. The Web adapter sets `supportsVectorSearch: false` because the Firebase Web SDK does not expose `findNearest`; use [Recipe 13](#_13-vector-similarity-search) with Admin or Memory adapters for `findNearest`.
:::

---

## 7. Declarative queries and scopes

Name the filters you repeat as scopes, and pass request filters as a [`QuerySpec`](./api.md#queryspec).

```ts
const Task = defineModel({
  name: 'tasks',
  schema: z.object({ title: z.string(), done: z.boolean(), priority: z.number(), owner: z.string() }),
  scopes: {
    open: query => query.where('done', '==', false),
    ownedBy: (query, owner: string) => query.where('owner', '==', owner),
  },
});
const tasks = Task.collection(adapter);

async function listTasks(filter: { owner?: string; minPriority?: number }) {
  return tasks.find({
    where: { owner: filter.owner, priority: { gte: filter.minPriority } },
    orderBy: { priority: 'desc' },
    limit: 20,
  });
}

const next = await tasks.scopes.open().orderBy('priority', 'desc').first();
const mine = await tasks.scopes.ownedBy('ada').count();
const urgent = await tasks.findOne({ where: { priority: { gte: 9 } } });
```

::: warning Optional Filter Caution
`undefined` conditions in `QuerySpec` are skipped, which suits optional filters. **Never** rely on that for authorization or tenant filters: explicitly check those values before querying.
:::

---

## 8. Atomic writes with `db.batch`, `tx.getOrThrow`, and `tx.getMany`

Use a batch when no reads are needed, and a transaction when writes depend on current data.

```ts
import { increment } from '@blueheartsworkshop/typed-firestore-odm';

await db.batch(batch => {
  batch.update(db.collections.tasks.doc('t1'), { done: true });
  batch.delete(db.collections.tasks.doc('t2'));
});

await db.transaction(async tx => {
  const account = await tx.getOrThrow(db.collections.accounts.doc('ada'));
  const items = await tx.getMany([db.collections.items.doc('a'), db.collections.items.doc('b')]);
  const total = items.reduce((sum, item) => sum + (item?.price ?? 0), 0);
  if (account.balance < total) throw new Error('Insufficient balance');
  tx.update(db.collections.accounts.doc('ada'), { balance: increment(-total) });
});
```

`db.batch` commits when the callback resolves and commits nothing when it throws. A batch holds at most 500 writes. In a transaction, finish every read before the first write.

---

## 9. Normalize fields with `transforms` and lifecycle hooks

`transforms` convert a single field in each direction; `hooks` work on the whole document for one lifecycle step.

```ts
const Product = defineModel({
  name: 'products',
  schema: z.object({ name: z.string(), price: z.number(), searchName: z.string().optional() }),
  transforms: {
    // Stored as integer cents, read back as a decimal amount.
    price: { write: value => Math.round(value * 100), read: value => value / 100 },
  },
  hooks: {
    beforeCreate: data => ({ ...data, searchName: String(data.name).toLowerCase() }),
  },
});
```

::: tip Transforms & Sentinels
Query values are not transformed, so filter on the stored form (`where('price', '>=', 1000)` for 10.00). `increment()` and other sentinels bypass transforms: pass cents there too. A dot-path key or a partial payload that omits `name` does not recompute `searchName`; add `beforeSet` / `beforeUpdate` hooks if it must follow later writes.
:::

---

## 10. YAML-First runtime loading & seeding

Load and seed Firestore data directly from YAML without a codegen step, using the `@blueheartsworkshop/typed-firestore-odm/yaml` subpath.

```yaml
# models.yaml
schema: zod
models:
  users:
    fields:
      email: string(email)
      displayName: string
    subcollections:
      posts:
        fields:
          title: string
          likes: int = 0
```

```ts
import { createMemoryAdapter } from '@blueheartsworkshop/typed-firestore-odm';
import {
  defineDatabaseFromYaml,
  loadDatabaseFromFile,
  seedDatabase,
  buildModelsFromYaml,
} from '@blueheartsworkshop/typed-firestore-odm/yaml';

const adapter = createMemoryAdapter();

// From YAML text
const db = defineDatabaseFromYaml(yamlText, adapter);

// From a file (supports `include` and `odm.config.yaml`)
const db2 = loadDatabaseFromFile('./models.yaml', adapter);

// Build model map without binding an adapter
const models = buildModelsFromYaml(yamlText);

// Seed data — idempotent upsert (default mode: 'set')
await seedDatabase(yamlText, adapter, { mode: 'set' });

// Seed with 'create' mode — fail if a document already exists
// await seedDatabase(yamlText, adapter, { mode: 'create' });
```

`typed-firestore-odm seed` runs seeds against `createMemoryAdapter()` for in-memory validation only. It never writes to live Firestore or the Firestore Emulator. It supports `--mode <set|create>` and defaults to `set`. To seed live Firestore or the Firestore Emulator, call `seedDatabase(config, createAdminAdapter(db))` from code.

```sh
# Validate seeds in memory
pnpm exec typed-firestore-odm seed models.yaml --dry-run --mode create

# Validate the YAML without writing files
pnpm exec typed-firestore-odm validate models.yaml
```

---

## 11. Vite + Browser / Edge Zero-Codegen YAML

Use the zero-dependency `@blueheartsworkshop/typed-firestore-odm/vite` plugin together with `@blueheartsworkshop/typed-firestore-odm/yaml/runtime` to get full static autocomplete in browsers and Edge runtimes with **zero `node:fs` and zero `yaml` parser** in your bundle.

```ts
// vite.config.ts
import { defineConfig } from 'vite';
import { typedFirestoreYaml } from '@blueheartsworkshop/typed-firestore-odm/vite';

export default defineConfig({
  plugins: [
    typedFirestoreYaml({
      schema: './models.yaml',
      typesOut: './src/odm.d.ts', // emits Register augmentation + virtual module types
    }),
  ],
});
```

```ts
// src/db.ts
import { config } from 'virtual:typed-firestore-odm/models';
import { createWebAdapter } from '@blueheartsworkshop/typed-firestore-odm/web';
import { defineDatabaseFromConfig } from '@blueheartsworkshop/typed-firestore-odm/yaml/runtime';
import { firestore } from './firebase';

// Full autocomplete via generated Register augmentation in src/odm.d.ts
export const db = defineDatabaseFromConfig(config, createWebAdapter(firestore));
```

Or generate the pure `.d.ts` declaration directly from the CLI without Zod or Valibot:

```sh
pnpm exec typed-firestore-odm generate models.yaml --types-only -o src/odm.d.ts
```

---

## 12. Realtime lists with soft delete

Keep a local view in sync by applying `meta.changes` instead of rebuilding it. Soft-deleted documents leave an active query as `removed`.

```ts
import { z } from 'zod';
import { createMemoryAdapter, defineModel } from '@blueheartsworkshop/typed-firestore-odm';

const Task = defineModel({
  name: 'tasks',
  schema: z.object({ title: z.string(), priority: z.number() }),
  softDelete: true,
});
const tasks = Task.collection(createMemoryAdapter());
const view = new Map<string, string>();

const unsubscribe = tasks.orderBy('priority', 'desc').onSnapshot(
  (items, meta) => {
    for (const change of meta.changes) {
      if (change.type === 'removed') view.delete(change.id);
      else view.set(change.id, change.doc.title);
    }
  },
  error => console.error(error),
);

await tasks.create({ title: 'Ship', priority: 2 }, 'ship'); // added
await tasks.doc('ship').update({ title: 'Ship v0.7.0' });   // modified
await tasks.doc('ship').softDelete();                       // removed
await tasks.doc('ship').restore();                          // added

unsubscribe(); // call when the view unmounts
```

- Use `items` when order matters; a `Map` updated from changes does not track position changes.
- Active queries filter `deletedAt == null`, so documents without that field are not matched. On real Firestore, combining this filter with ordering can require a composite index.
- With the Web SDK, a listener can fire for a pending local write where server timestamps still read as `null`. Allow `null` in read schemas that declare them.
- For collection groups, IDs can repeat across parents. Key such a view by a value that is unique across parents, not by `change.id` alone.

---

## 13. Vector similarity search {#vector-search}

Store embeddings with `vectorValue` and rank documents with `findNearest`. See the [API reference](./api.md#vector-search) for constraints.

```ts
import { z } from 'zod';
import {
  createMemoryAdapter,
  defineModel,
  isVectorValueLike,
  vectorValue,
  type VectorValueLike,
} from '@blueheartsworkshop/typed-firestore-odm';

const Article = defineModel({
  name: 'articles',
  schema: z.object({
    title: z.string(),
    category: z.string(),
    embedding: z.custom<VectorValueLike>(isVectorValueLike),
  }),
});
const articles = Article.collection(createMemoryAdapter()); // Admin also supports findNearest; Web does not

await articles.create({ title: 'Alpha', category: 'news', embedding: vectorValue([1, 0, 0]) }, 'a');
await articles.create({ title: 'Beta', category: 'news', embedding: vectorValue([0.8, 0.6, 0]) }, 'b');
await articles.create({ title: 'Gamma', category: 'blog', embedding: vectorValue([0, 1, 0]) }, 'c');

const query = [1, 0, 0];

// Nearest first: smaller distance (EUCLIDEAN, COSINE), larger value (DOT_PRODUCT)
await articles.findNearest('embedding', query, { limit: 2, distanceMeasure: 'EUCLIDEAN' }); // Alpha, Beta
await articles.findNearest('embedding', query, { limit: 2, distanceMeasure: 'DOT_PRODUCT' }); // Alpha, Beta

// Pre-filter, cut off by cosine distance, and return the distance
const matches = await articles
  .where('category', '==', 'news')
  .findNearest('embedding', query, {
    limit: 5,
    distanceMeasure: 'COSINE',
    distanceThreshold: 0.5,
    distanceResultField: 'distance',
  });

for (const match of matches) {
  const { distance } = match as typeof match & { distance: number };
  console.log(match.title, distance.toFixed(2)); // Alpha 0.00, Beta 0.20
}
```

- On real Firestore, create a vector index for `embedding` first; combining it with `category` needs a composite vector index.
- `distanceThreshold` is a maximum for `EUCLIDEAN` and `COSINE`, and a minimum for `DOT_PRODUCT`.

---

## 14. Framework-agnostic reactive stores {#reactive-stores}

`createQueryStore` and `createDocumentStore` share one listener among all subscribers and release it when the last one leaves. Create a store once (module scope, or `useMemo` for dynamic arguments) rather than on every render.

```ts
// stores.ts
import { z } from 'zod';
import {
  createDocumentStore,
  createMemoryAdapter,
  createQueryStore,
  defineModel,
} from '@blueheartsworkshop/typed-firestore-odm';

const Task = defineModel({ name: 'tasks', schema: z.object({ title: z.string(), priority: z.number() }) });
export const tasks = Task.collection(createMemoryAdapter());

export const taskList = createQueryStore(tasks.orderBy('priority', 'desc'));
export const shipTask = createDocumentStore(tasks.doc('ship'));
```

### React

```tsx
import { useSyncExternalStore } from 'react';
import { taskList } from './stores';

export function TaskList() {
  const { data, loading, error } = useSyncExternalStore(
    taskList.subscribe,
    taskList.getSnapshot,
    taskList.getServerSnapshot,
  );
  if (error) return <p>Failed to load</p>;
  if (loading) return <p>Loading…</p>;
  return <ul>{data.map(task => <li key={task.id}>{task.title}</li>)}</ul>;
}
```

### Vue

```ts
import { onScopeDispose, shallowRef } from 'vue';
import type { ReactiveStore } from '@blueheartsworkshop/typed-firestore-odm';

export function useStore<T>(store: ReactiveStore<T>) {
  const state = shallowRef(store.getSnapshot());
  const unsubscribe = store.subscribe(() => { state.value = store.getSnapshot(); });
  state.value = store.getSnapshot(); // catch an emission delivered during subscribe
  onScopeDispose(unsubscribe);
  return state;
}
```

### Vanilla TypeScript

```ts
import { shipTask, tasks } from './stores';

const unsubscribe = shipTask.subscribe(() => {
  const { data, loading } = shipTask.getSnapshot();
  if (!loading) console.log(data?.title ?? '(missing)');
});

await tasks.create({ title: 'Ship', priority: 2 }, 'ship');
unsubscribe(); // the last unsubscribe detaches the listener
```

- Unsubscribing is enough for cleanup. `dispose()` is permanent, so call it only when the store will never be used again, not in a React effect cleanup.

## Declarative `include`, `transitions`, and `optimisticLock` (v0.9.0) {#declarative-suite}

```ts
import { z } from 'zod';
import { createDatabase, createMemoryAdapter, defineModel } from '@blueheartsworkshop/typed-firestore-odm';

const User = defineModel({ name: 'users', schema: z.object({ name: z.string() }) });
const Order = defineModel({
  name: 'orders',
  optimisticLock: true,
  key: ['orgId', 'slug'],
  derive: { slug: { from: 'title', op: 'slug' } },
  computed: { label: (d: { orgId: string; title: string }) => `[${d.orgId}] ${d.title}` },
  transitions: {
    status: { pending: ['paid'], paid: ['shipped'], shipped: [] },
  },
  relations: {
    buyer: { field: 'buyerId', target: () => User },
  },
  schema: z.object({
    orgId: z.string(),
    title: z.string(),
    slug: z.string(),
    buyerId: z.string(),
    status: z.enum(['pending', 'paid', 'shipped']),
    _rev: z.number().int().optional(),
  }),
});

const db = createDatabase(createMemoryAdapter(), { users: User, orders: Order });
await db.collections.users.create({ name: 'Ada' }, 'u1');
const order = await db.collections.orders.create({
  orgId: 'acme',
  title: 'First Order',
  slug: '',
  buyerId: 'u1',
  status: 'pending',
}); // id: 'acme:first-order', _rev: 1

await order.transition('status', 'paid'); // _rev: 2
const withBuyer = await db.collections.orders.docByKey({ orgId: 'acme', slug: 'first-order' }).get({
  include: { buyer: { select: ['name'] } },
});
console.log(withBuyer?.label, withBuyer?.buyer?.name, withBuyer?._rev);
```

## React, Vue, Svelte bindings & `doctor` CLI (v1.1.0) {#framework-bindings}

```ts
// React
import { useDocument, useQuery } from '@blueheartsworkshop/typed-firestore-odm/react';

function TaskView({ doc, query }) {
  const task = useDocument(doc);
  const list = useQuery(query);
  if (task.loading || list.loading) return 'Loading...';
  return `${task.data?.title} (${list.data.length})`;
}
```

```ts
// Vue 3
import { shallowRef } from 'vue';
import { useDocument, useQuery } from '@blueheartsworkshop/typed-firestore-odm/vue';

const taskRef = shallowRef(doc);
const { data, loading, error, stop } = useDocument(taskRef);
const { data: items } = useQuery(() => query);
```

```ts
// Svelte
import { documentStore, queryStore } from '@blueheartsworkshop/typed-firestore-odm/svelte';

export const task = documentStore(doc);
export const tasks = queryStore(query);
// Use `$task.data` and `$tasks.data` directly in Svelte components.
```

```bash
# Diagnose missing security rules, indexes, broken refs, transitions, and derive paths
npx typed-firestore-odm doctor models.yaml --strict
npx typed-firestore-odm doctor models.yaml --json
```
