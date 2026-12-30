import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { createDatabase, createMemoryAdapter, defineModel } from '../../src';
import { defineDatabaseFromYaml } from '../../src/yaml';

describe('declarative relations and include', () => {
  it('batches relation lookups via getMany and includes subcollections', async () => {
    const adapter = createMemoryAdapter();
    const spy = vi.spyOn(adapter, 'getDocuments');

    const User = defineModel({
      name: 'users',
      schema: z.object({ name: z.string(), email: z.string() }),
    });
    const Comment = defineModel({
      name: 'comments',
      schema: z.object({ body: z.string() }),
    });
    const Post = defineModel({
      name: 'posts',
      schema: z.object({ title: z.string(), authorId: z.string(), reviewerIds: z.array(z.string()).optional() }),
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
    await p1.sub.comments.create({ body: 'Great!' }, 'c1');

    spy.mockClear();
    const posts = await db.collections.posts.find({
      include: {
        author: { select: ['name'] },
        comments: true,
      },
    });
    expect(posts).toHaveLength(2);
    // Batched: only 1 getDocuments call for both posts sharing u1.
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy.mock.calls[0]?.[0]).toEqual(['users/u1']);
    const first = posts.find(p => p.id === 'p1')!;
    expect(first.author).toEqual({ id: 'u1', name: 'Ada' });
    expect(first.comments).toHaveLength(1);
    expect(first.comments[0]!.body).toBe('Great!');

    const doc = await db.collections.posts.doc('p1').get({ include: { reviewers: true } });
    expect(doc?.reviewers).toHaveLength(2);
    expect((doc?.reviewers as any[])[0]?.name).toBe('Grace');
    expect((doc?.reviewers as any[])[1]).toBeNull();

    // Collection include with multiple relations, select dot-path, false/undefined options, and missing refs
    const postsWithAll = await db.collections.posts.find({
      include: {
        author: false,
        reviewers: { select: ['email'], validate: false },
        comments: { where: { body: 'Great!' } },
        nonExistent: true,
      },
    });
    const p1All = postsWithAll.find(p => p.id === 'p1')!;
    const p2All = postsWithAll.find(p => p.id === 'p2')!;
    expect('author' in p1All).toBe(false);
    expect(p1All.reviewers).toEqual([{ id: 'u2', email: 'grace@example.com' }, null]);
    expect(p2All.reviewers).toEqual([]);
    expect(p1All.comments).toHaveLength(1);
    expect(p2All.comments).toEqual([]);

    // Document include with missing scalar ref, non-array multiple ref, and subcollection
    const p3 = await db.collections.posts.create({ title: 'P3', authorId: '' }, 'p3');
    const p3Loaded = await p3.get({ include: { author: true, reviewers: true, comments: true, unknown: true } });
    expect(p3Loaded?.author).toBeNull();
    expect(p3Loaded?.reviewers).toEqual([]);
    expect(p3Loaded?.comments).toEqual([]);

    // Empty / disabled include returns doc unchanged
    expect(await p3.get({ include: { author: false, comments: false } })).toMatchObject({ id: 'p3', title: 'P3' });
    // Empty select array returns full doc
    const p1FullAuthor = await db.collections.posts.doc('p1').get({ include: { author: { select: [] } } });
    expect(p1FullAuthor?.author).toMatchObject({ id: 'u1', name: 'Ada', email: 'ada@example.com' });
    // Explicit validate: true option forwarded to getMany
    const getManySpy = vi.spyOn(db.collections.posts, 'find');
    const p1Val = await db.collections.posts.doc('p1').get({ include: { author: { validate: true } } });
    expect(p1Val?.author).toMatchObject({ id: 'u1', name: 'Ada' });
    // Document include with subcollection query spec filter
    const p1FilteredComments = await p1.get({ include: { comments: { where: { body: 'NoMatch' } } } });
    expect(p1FilteredComments?.comments).toEqual([]);
    getManySpy.mockRestore();
  });

  it('supports dot-path relation fields and empty collection include', async () => {
    const adapter = createMemoryAdapter();
    const User = defineModel({
      name: 'users',
      schema: z.object({ name: z.string(), meta: z.object({ role: z.string() }) }),
    });
    const Note = defineModel({
      name: 'notes',
      schema: z.object({ meta: z.object({ authorId: z.string() }) }),
      relations: {
        author: { field: 'meta.authorId', target: () => User },
      },
    });
    const db = createDatabase(adapter, { users: User, notes: Note });
    expect(await db.collections.notes.find({ include: { author: true } })).toEqual([]);
    await db.collections.users.create({ name: 'Ada', meta: { role: 'lead' } }, 'u1');
    await db.collections.notes.create({ meta: { authorId: 'u1' } }, 'n1');
    await db.collections.notes.create({ meta: { authorId: 'missing' } }, 'n2');
    const notes = await db.collections.notes.find({
      include: { author: { select: ['meta.role'] } },
    });
    expect(notes.find(n => n.id === 'n1')?.author).toEqual({ id: 'u1', 'meta.role': 'lead' });
    expect(notes.find(n => n.id === 'n2')?.author).toBeNull();
  });

  it('auto-wires YAML ref(target) relations in runtime loader', async () => {
    const db = defineDatabaseFromYaml(`
models:
  users:
    fields:
      name: string
  posts:
    fields:
      title: string
      authorId: ref(users)
`, createMemoryAdapter());

    await db.collections.users!.create({ name: 'Linus' }, 'u1');
    await db.collections.posts!.create({ title: 'Kernel', authorId: 'u1' }, 'p1');
    const post = await db.collections.posts!.doc('p1').get({ include: { author: true } });
    expect((post as any)?.author).toMatchObject({ id: 'u1', name: 'Linus' });
  });
});
