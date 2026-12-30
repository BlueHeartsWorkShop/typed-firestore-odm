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

  it('supports dot-path scalar and multiple relations in Document.get and Collection.find', async () => {
    const adapter = createMemoryAdapter();
    const User = defineModel({
      name: 'users',
      schema: z.object({ name: z.string(), email: z.string() }),
    });
    const Note = defineModel({
      name: 'notes',
      schema: z.object({
        meta: z.object({
          authorId: z.string(),
          reviewerIds: z.array(z.string()).optional(),
        }),
      }),
      relations: {
        author: { field: 'meta.authorId', target: () => User },
        reviewers: { field: 'meta.reviewerIds', target: () => User, multiple: true },
      },
    });
    const db = createDatabase(adapter, { users: User, notes: Note });
    await db.collections.users.create({ name: 'Ada', email: 'ada@example.com' }, 'u1');
    await db.collections.users.create({ name: 'Grace', email: 'grace@example.com' }, 'u2');
    await db.collections.notes.create({ meta: { authorId: 'u1', reviewerIds: ['u2', 'missing'] } }, 'n1');
    await db.collections.notes.create({ meta: { authorId: 'u1' } }, 'n2');

    const doc = await db.collections.notes.doc('n1').get({
      include: { author: { select: ['name'] }, reviewers: { select: ['email'] } },
    });
    expect(doc?.author).toEqual({ id: 'u1', name: 'Ada' });
    expect(doc?.reviewers).toEqual([{ id: 'u2', email: 'grace@example.com' }, null]);

    const found = await db.collections.notes.find({
      include: { reviewers: true },
    });
    expect(found.find(n => n.id === 'n1')?.reviewers).toMatchObject([
      { id: 'u2', name: 'Grace' },
      null,
    ]);
    expect(found.find(n => n.id === 'n2')?.reviewers).toEqual([]);
  });

  it('covers fetchTargetsById, resolveCollectionIncludes, and resolveDocumentIncludes edge cases', async () => {
    const adapter = createMemoryAdapter();
    const getDocsSpy = vi.spyOn(adapter, 'getDocuments');

    const Profile = defineModel({
      name: 'profiles',
      injectId: false,
      schema: z.object({ name: z.string(), age: z.number() }),
    });
    const Comment = defineModel({
      name: 'comments',
      schema: z.object({ body: z.string() }),
    });
    const Article = defineModel({
      name: 'articles',
      injectId: false,
      schema: z.object({
        title: z.string(),
        authorId: z.unknown(),
        reviewerIds: z.unknown().optional(),
      }),
      subcollections: { comments: Comment },
      relations: {
        author: { field: 'authorId', target: () => Profile },
        reviewers: { field: 'reviewerIds', target: () => Profile, multiple: true },
      },
    });
    const db = createDatabase(adapter, { profiles: Profile, articles: Article });

    // Only empty / non-string IDs -> getDocuments must NOT be called
    await db.collections.articles.create({ title: 'A1', authorId: '', reviewerIds: ['', 123] }, 'a1');
    getDocsSpy.mockClear();
    const a1 = await db.collections.articles.doc('a1').get({ include: { author: true, reviewers: true } });
    expect(a1?.author).toBeNull();
    expect(a1?.reviewers).toEqual([null, null]);
    expect(getDocsSpy).toHaveBeenCalledTimes(0);

    // Non-array multiple ref and undefined include entry on Document.get
    await db.collections.articles.create({ title: 'A2', authorId: 123 }, 'a2');
    const a2 = await db.collections.articles.doc('a2').get({ include: { author: undefined, reviewers: true } });
    expect('author' in a2!).toBe(false);
    expect(a2?.reviewers).toEqual([]);

    // Collection find with injectId: false parent -> subcollection include returns []
    const articles = await db.collections.articles.find({ include: { comments: true } });
    expect(articles.every(a => Array.isArray(a.comments) && a.comments.length === 0)).toBe(true);

    // Collection find with include: undefined and all-false/undefined entries returns docs unchanged
    expect(await db.collections.articles.find({})).toHaveLength(2);
    expect(await db.collections.articles.find({ include: { author: false, reviewers: undefined } })).toHaveLength(2);

    // Corrupted target document: validate: false passes, validate: true throws
    await adapter.setDocument('profiles/bad', { name: 'Bad', age: 'not-a-number' });
    await db.collections.articles.create({ title: 'A3', authorId: 'bad', reviewerIds: [123, '', 'bad'] }, 'a3');
    const a3NoVal = await db.collections.articles.doc('a3').get({
      include: {
        author: { select: ['name', 'missingField' as any, 'toString' as any], validate: false },
        reviewers: { select: ['name'], validate: false },
      },
    });
    expect(a3NoVal?.author).toEqual({ name: 'Bad' });
    expect(Object.hasOwn(a3NoVal?.author as object, 'id')).toBe(false);
    expect(Object.hasOwn(a3NoVal?.author as object, 'missingField')).toBe(false);
    expect(Object.hasOwn(a3NoVal?.author as object, 'toString')).toBe(false);
    expect(a3NoVal?.reviewers).toEqual([null, null, { name: 'Bad' }]);

    await expect(
      db.collections.articles.doc('a3').get({ include: { author: { validate: true } } }),
    ).rejects.toThrow();

    // readOptions forwarded to subcollection find in resolveCollectionIncludes
    const CommentParent = defineModel({
      name: 'parents',
      schema: z.object({ title: z.string() }),
      subcollections: { comments: Comment },
    });
    const db2 = createDatabase(adapter, { parents: CommentParent });
    await db2.collections.parents.create({ title: 'P1' }, 'p1');
    await adapter.setDocument('parents/p1/comments/cbad', { body: 999 });
    const parentsUnvalidated = await db2.collections.parents.find(
      { include: { comments: true } },
      { validate: false },
    );
    expect(parentsUnvalidated[0]?.comments).toEqual([{ id: 'cbad', body: 999 }]);

    // Collection find where every doc has empty/non-string IDs -> 0 getDocuments calls
    getDocsSpy.mockClear();
    const emptyIdResults = await db.collections.articles.find({
      where: { title: 'A1' },
      include: { author: true, reviewers: true },
    });
    expect(emptyIdResults[0]?.author).toBeNull();
    expect(emptyIdResults[0]?.reviewers).toEqual([null, null]);
    expect(getDocsSpy).toHaveBeenCalledTimes(0);

    // Collection find with subcollection on doc with empty string id (direct call)
    getDocsSpy.mockClear();
    const docNoRef = await db.collections.articles.doc('a2').get({ include: { author: true, reviewers: true } });
    expect(docNoRef?.author).toBeNull();
    expect(docNoRef?.reviewers).toEqual([]);
    expect(getDocsSpy).toHaveBeenCalledTimes(0);

    // Direct resolveCollectionIncludes / resolveDocumentIncludes calls for strict reference & guard branches
    const { resolveCollectionIncludes, resolveDocumentIncludes } = await import('../../src/core/include');
    const getManyMock = vi.fn(async () => []);
    const findMock = vi.fn(async () => []);
    const factory = () => ({ getMany: getManyMock, find: findMock });

    const origDocs = [{ id: '', authorId: 'u1' }];
    expect(await resolveCollectionIncludes(factory, Article, 'articles', origDocs, undefined)).toBe(origDocs);
    expect(await resolveCollectionIncludes(factory, Article, 'articles', origDocs, { author: false })).toBe(origDocs);
    expect(await resolveCollectionIncludes(factory, Article, 'articles', origDocs, { comments: true })).toEqual([
      { id: '', authorId: 'u1', comments: [] },
    ]);
    expect(findMock).toHaveBeenCalledTimes(0);

    const origDoc = { id: 'x', authorId: '' };
    expect(await resolveDocumentIncludes(factory, Article, 'articles/x', origDoc, undefined)).toBe(origDoc);
    expect(await resolveDocumentIncludes(factory, Article, 'articles/x', origDoc, { author: false })).toBe(origDoc);
    expect(await resolveDocumentIncludes(factory, Article, 'articles/x', { id: 'x', authorId: 99 }, { author: true })).toEqual({
      id: 'x',
      authorId: 99,
      author: null,
    });
    expect(await resolveDocumentIncludes(factory, Article, 'articles/x', { id: 'x', authorId: '' }, { author: true })).toEqual({
      id: 'x',
      authorId: '',
      author: null,
    });
    expect(getManyMock).toHaveBeenCalledTimes(0);
  });
});
