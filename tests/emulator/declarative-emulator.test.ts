import { randomUUID } from 'node:crypto';
import { deleteApp as deleteAdminApp, initializeApp as initializeAdminApp } from 'firebase-admin/app';
import { getFirestore as getAdminFirestore } from 'firebase-admin/firestore';
import { deleteApp, initializeApp } from 'firebase/app';
import { connectFirestoreEmulator, getFirestore, terminate } from 'firebase/firestore';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod/v4';
import { createAdminAdapter } from '../../src/adapters/admin';
import { createWebAdapter } from '../../src/adapters/web';
import {
  createDatabase,
  defineModel,
  InvalidTransitionError,
  VersionConflictError,
} from '../../src/index';
import type { FirestoreAdapter } from '../../src/index';
import { defineDatabaseFromYaml } from '../../src/yaml';

const projectId = 'demo-typed-firestore-odm';

async function waitFor<T>(predicate: () => T | undefined | false, timeoutMs = 5000): Promise<T> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const value = predicate();
    if (value) return value;
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  throw new Error(`Timed out after ${timeoutMs}ms waiting for condition`);
}

describe.each(['admin', 'web'] as const)('Declarative Suite Emulator (%s adapter)', kind => {
  let adapter: FirestoreAdapter;
  let closeApp: (() => Promise<void>) | undefined;
  let prefix: string;

  beforeAll(() => {
    const host = process.env.FIRESTORE_EMULATOR_HOST ??= '127.0.0.1:8080';
    const name = `decl-emu-${kind}-${randomUUID()}`;
    if (kind === 'admin') {
      const app = initializeAdminApp({ projectId }, name);
      closeApp = () => deleteAdminApp(app);
      adapter = createAdminAdapter(getAdminFirestore(app));
    } else {
      const app = initializeApp({ projectId }, name);
      const db = getFirestore(app);
      closeApp = async () => {
        try {
          await terminate(db);
        } finally {
          await deleteApp(app);
        }
      };
      const endpoint = new URL(`http://${host}`);
      connectFirestoreEmulator(db, endpoint.hostname, Number(endpoint.port || 80));
      adapter = createWebAdapter(db);
    }
  });

  afterAll(async () => {
    await closeApp?.();
  });

  beforeEach(() => {
    prefix = `decl_${kind}_${randomUUID().slice(0, 8)}`;
  });

  it('enforces optimisticLock and atomic transitions across create, transition, update, set, and merge', async () => {
    const Order = defineModel({
      name: `${prefix}_orders`,
      optimisticLock: true,
      transitions: {
        status: {
          pending: ['paid', 'cancelled'],
          paid: ['shipped'],
          shipped: [],
          cancelled: [],
        },
      },
      schema: z.object({
        status: z.enum(['pending', 'paid', 'shipped', 'cancelled']),
        note: z.string().optional(),
        _rev: z.number().int().optional(),
      }),
    });

    const col = Order.collection(adapter);
    const doc = await col.create({ status: 'pending' }, 'o1');
    expect((await doc.get())?._rev).toBe(1);

    await doc.transition('status', 'paid');
    expect(await doc.get()).toMatchObject({ status: 'paid', _rev: 2 });

    await expect(doc.transition('status', 'pending')).rejects.toBeInstanceOf(InvalidTransitionError);

    // update conflict & success
    await expect(doc.update({ note: 'stale' }, { expectedVersion: 1 })).rejects.toBeInstanceOf(VersionConflictError);
    await doc.update({ note: 'ok' }, { expectedVersion: 2 });
    expect(await doc.get()).toMatchObject({ status: 'paid', note: 'ok', _rev: 3 });

    // set conflict & success
    await expect(doc.set({ status: 'shipped' }, { expectedVersion: 2 })).rejects.toBeInstanceOf(VersionConflictError);
    await doc.set({ status: 'shipped' }, { expectedVersion: 3 });
    expect(await doc.get()).toMatchObject({ status: 'shipped', _rev: 4 });

    // merge conflict & success
    await expect(doc.merge({ note: 'stale-merge' }, { expectedVersion: 1 })).rejects.toBeInstanceOf(VersionConflictError);
    await doc.merge({ note: 'merged' }, { expectedVersion: 4 });
    expect(await doc.get()).toMatchObject({ status: 'shipped', note: 'merged', _rev: 5 });
  });

  it('batches ref(target) and ref(target)[] include lookups and subcollections via real Firestore', async () => {
    const spy = vi.spyOn(adapter, 'getDocuments');
    const User = defineModel({
      name: `${prefix}_users`,
      schema: z.object({ name: z.string(), email: z.string() }),
    });
    const Comment = defineModel({
      name: 'comments',
      schema: z.object({ body: z.string() }),
    });
    const Post = defineModel({
      name: `${prefix}_posts`,
      schema: z.object({
        title: z.string(),
        authorId: z.string(),
        reviewerIds: z.array(z.string()).optional(),
      }),
      subcollections: { comments: Comment },
      relations: {
        author: { field: 'authorId', target: () => User },
        reviewers: { field: 'reviewerIds', target: () => User, multiple: true },
      },
    });

    const db = createDatabase(adapter, { users: User, posts: Post });
    await db.collections.users.create({ name: 'Ada', email: 'ada@example.com' }, 'u1');
    await db.collections.users.create({ name: 'Grace', email: 'grace@example.com' }, 'u2');
    const p1 = await db.collections.posts.create({ title: 'P1', authorId: 'u1', reviewerIds: ['u2', 'missing'] }, 'p1');
    await db.collections.posts.create({ title: 'P2', authorId: 'u1' }, 'p2');
    await p1.sub.comments.create({ body: 'LGTM' }, 'c1');

    spy.mockClear();
    const posts = await db.collections.posts.find({
      include: {
        author: { select: ['name'] },
        comments: true,
      },
    });
    expect(posts).toHaveLength(2);
    expect(spy).toHaveBeenCalledTimes(1);
    const first = posts.find(p => p.id === 'p1')!;
    expect(first.author).toEqual({ id: 'u1', name: 'Ada' });
    expect(first.comments).toHaveLength(1);
    expect(first.comments[0]!.body).toBe('LGTM');

    const fetched = await db.collections.posts.doc('p1').get({ include: { reviewers: true } });
    expect(fetched?.reviewers).toHaveLength(2);
    expect((fetched?.reviewers as any[])[0]?.name).toBe('Grace');
    expect((fetched?.reviewers as any[])[1]).toBeNull();
    spy.mockRestore();
  });

  it('supports composite key, docByKey, derive on create/update, and computed fields', async () => {
    const Article = defineModel({
      name: `${prefix}_articles`,
      key: ['orgId', 'slug'],
      derive: {
        slug: { from: 'title', op: 'slug' },
        searchTokens: { from: 'title', op: 'tokens' },
      },
      computed: {
        label: (doc: { orgId: string; title: string }) => `[${doc.orgId}] ${doc.title}`,
      },
      schema: z.object({
        orgId: z.string(),
        title: z.string(),
        slug: z.string(),
        searchTokens: z.array(z.string()),
      }),
    });

    const col = Article.collection(adapter);
    const created = await col.create({
      orgId: 'acme',
      title: 'Hello Firestore!',
      slug: '',
      searchTokens: [],
    });
    expect(created.id).toBe('acme:hello-firestore');

    const byKey = await col.docByKey({ orgId: 'acme', slug: 'hello-firestore' }).get();
    expect(byKey).toMatchObject({
      id: 'acme:hello-firestore',
      slug: 'hello-firestore',
      searchTokens: ['hello', 'firestore'],
      label: '[acme] Hello Firestore!',
    });

    await created.update({ title: 'Updated Heading' });
    expect(await created.get()).toMatchObject({
      slug: 'updated-heading',
      searchTokens: ['updated', 'heading'],
      label: '[acme] Updated Heading',
    });
  });

  it('syncs doc.store() and col.store() with live Emulator snapshots', async () => {
    const Task = defineModel({
      name: `${prefix}_tasks`,
      schema: z.object({ title: z.string(), done: z.boolean() }),
    });
    const col = Task.collection(adapter);
    const doc = await col.create({ title: 'Initial', done: false }, 't1');

    const docStore = doc.store();
    const colStore = col.store();
    const unsubDoc = docStore.subscribe(() => {});
    const unsubCol = colStore.subscribe(() => {});

    try {
      await waitFor(() => docStore.getSnapshot().data?.title === 'Initial');
      await waitFor(() => colStore.getSnapshot().data?.length === 1);

      await doc.update({ title: 'Updated', done: true });
      await waitFor(() => docStore.getSnapshot().data?.title === 'Updated');
      await waitFor(() => colStore.getSnapshot().data?.[0]?.done === true);
    } finally {
      unsubDoc();
      unsubCol();
      docStore.dispose();
      colStore.dispose();
    }
  });

  it('runs defineDatabaseFromYaml end-to-end against real Firestore Emulator', async () => {
    const usersName = `${prefix}_y_users`;
    const postsName = `${prefix}_y_posts`;
    const db = defineDatabaseFromYaml(`
models:
  ${usersName}:
    key: "\${orgId}:\${handle}"
    derive:
      handle: { from: name, op: slug }
    computed:
      display: "\${name} (@\${handle})"
    fields:
      orgId: string
      name: string
      handle: string
  ${postsName}:
    optimisticLock: true
    fields:
      title: string
      authorId: ref(${usersName})
      status:
        type: enum
        values: [draft, live]
        transitions:
          draft: [live]
          live: []
`, adapter);

    const user = await db.collections[usersName]!.create({ orgId: 'o1', name: 'Ada Lovelace', handle: 'tmp' });
    expect(user.id).toBe('o1:ada-lovelace');
    const fetchedUser = await db.collections[usersName]!.docByKey({ orgId: 'o1', handle: 'ada-lovelace' }).get();
    expect(fetchedUser).toMatchObject({ display: 'Ada Lovelace (@ada-lovelace)' });

    const post = await db.collections[postsName]!.create({
      title: 'Notes',
      authorId: user.id,
      status: 'draft',
    }, 'p1');
    expect((await post.get())?._rev).toBe(1);
    await post.transition('status', 'live');
    const loaded = await post.get({ include: { author: true } });
    expect(loaded).toMatchObject({
      status: 'live',
      _rev: 2,
      author: { id: 'o1:ada-lovelace', name: 'Ada Lovelace' },
    });
  });
});
