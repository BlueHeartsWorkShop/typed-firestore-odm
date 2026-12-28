[한국어](./recipes.ko.md)

# Recipes

Copy-pasteable patterns for common Firestore workflows. Examples use the public APIs documented in the [API reference](./api.md) and [YAML Codegen](./yaml-codegen.md).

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

Run the same `generate ... --check` command in CI so stale generated files fail the job without being rewritten.

## 2. Server-side Admin Adapter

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

Keep authorization checks in the handler or service layer. The Admin SDK runs with server credentials and does not rely on client Security Rules.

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

const tasksAcrossOrgs = await db.groups.tasks.where('done', '==', false).getAll();
```

Register every model used through `db.groups` in the model map passed to `createDatabase`.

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

When an ordered cursor value is a Firestore `Timestamp`, serialize and rehydrate it with its SDK type before passing the cursor back. Treat cursors as untrusted input and validate them at the endpoint boundary.

## 5. Soft delete and recovery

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

For a straightforward single-document archive, `await user.archive()` is also available. Keep the original target path when restoring nested documents so their subcollections remain attached.

## 6. Raw Firebase SDK alongside the ODM

Use the ODM for typed writes and queries while retaining raw SDK features that it does not provide, such as real-time listeners, offline persistence, or Vector Search.

```ts
import { collection, onSnapshot } from 'firebase/firestore';
import { getFirestore } from 'firebase/firestore';
import { createWebAdapter } from '@blueheartsworkshop/typed-firestore-odm/web';

const firestore = getFirestore(app);
const webDb = createTypedDatabase(createWebAdapter(firestore));

const stop = onSnapshot(collection(firestore, 'users'), snapshot => {
  const rawUsers = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
  renderUsers(rawUsers);
});

await webDb.collections.users.doc('ada').update({ score: increment(1) });
// Call stop() when the view unmounts.
```

Configure Web SDK offline persistence on the same Firestore instance when needed. Raw SDK calls bypass ODM conversion, filters, and validation. Use the raw SDK's Vector Search query APIs where supported by your Firestore environment; this package does not expose Vector Search methods.
