import { afterEach, describe, expect, expectTypeOf, it, vi } from 'vitest';
import * as v from 'valibot';
import { z } from 'zod/v4';
import {
  createDatabase, createMemoryAdapter, defineModel, defineSchema, DocumentNotFoundError, increment,
  SchemaValidationError, serverTimestamp,
} from '../../src/index';
import type {
  Collection, CollectionGroup, Database, FirestoreAdapter, MemoryAdapter, ModelGetData, QueryConstraintSpec,
  QuerySpec, ReadContext, TypedBatch, TypedQuery, WriteContext,
} from '../../src/index';

const item = z.object({
  name: z.string(),
  rank: z.number(),
  role: z.enum(['admin', 'member']),
  tags: z.array(z.string()),
  meta: z.object({ city: z.string() }),
  createdAt: z.any().optional(),
  updatedAt: z.any().optional(),
});

const rows = [
  { id: 'a', name: 'Ada', rank: 1, role: 'admin', tags: ['x'], meta: { city: 'Seoul' } },
  { id: 'b', name: 'Bob', rank: 2, role: 'member', tags: ['y'], meta: { city: 'Busan' } },
  { id: 'c', name: 'Cid', rank: 3, role: 'member', tags: ['x', 'y'], meta: { city: 'Seoul' } },
] as const;

const Item = defineModel({
  name: 'items',
  schema: item,
  timestamps: false,
  scopes: {
    byRole: (query, role: 'admin' | 'member') => query.where('role', '==', role),
    top: (query, count: number) => query.orderBy('rank', 'desc').limit(count),
    all: query => query,
  },
});

/** Records the constraints of the last collection, group or aggregate query. */
function recording(adapter: MemoryAdapter = createMemoryAdapter()) {
  const calls: (readonly QueryConstraintSpec[])[] = [];
  const spied: FirestoreAdapter = {
    ...adapter,
    queryCollection: (path, constraints = []) => {
      calls.push(constraints);
      return adapter.queryCollection(path, constraints);
    },
    queryCollectionGroup: (id, constraints = []) => {
      calls.push(constraints);
      return adapter.queryCollectionGroup(id, constraints);
    },
  };
  return { adapter: spied, calls, last: () => calls.at(-1)! };
}

async function seed(collection: Collection<typeof Item>) {
  for (const { id, ...data } of rows) {
    await collection.doc(id).create({ ...data, tags: [...data.tags] });
  }
}

const ids = (items: readonly unknown[]) => items.map(entry => (entry as { id: string }).id);

afterEach(() => vi.useRealTimers());

// ---------------------------------------------------------------------------
// Step 1
// ---------------------------------------------------------------------------

describe('Model.extend immutableFields', () => {
  const Base = defineModel({ name: 'docs', schema: z.object({ a: z.string().optional(), createdAt: z.any().optional(), code: z.string().optional(), owner: z.string().optional() }) });

  const updated = async (model: typeof Base) => {
    const adapter = createMemoryAdapter();
    const doc = model.collection(adapter).doc('1');
    await doc.create({ a: 'a', code: 'c', owner: 'o' });
    const before = await doc.getRaw();
    await doc.update({ a: 'A', createdAt: new Date(0), code: 'C', owner: 'O' });
    return { before: before!, after: (await doc.getRaw())! };
  };

  it('keeps the default createdAt when the override adds other immutable fields', async () => {
    const Next = Base.extend({ immutableFields: ['code'] });
    expect(Next.options.immutableFields).toEqual(['createdAt', 'code']);
    const { before, after } = await updated(Next);
    expect(after).toMatchObject({ a: 'A', code: 'c', owner: 'O' });
    expect(after.createdAt).toEqual(before.createdAt);
  });

  it('keeps the default createdAt when the override omits immutableFields', async () => {
    const Next = Base.extend({ validateOnGet: true });
    const { before, after } = await updated(Next);
    expect(after.createdAt).toEqual(before.createdAt);
    expect(after.code).toBe('C');
  });

  it('accumulates across several extends without duplicates', () => {
    const Next = Base.extend({ immutableFields: ['code'] }).extend({ immutableFields: ['owner', 'code'] });
    expect(Next.options.immutableFields).toEqual(['createdAt', 'code', 'owner']);
  });

  it('keeps an explicit base list, including an empty one, as the base of the merge', () => {
    const Explicit = defineModel({ name: 'docs', schema: z.object({}), immutableFields: ['x'] });
    expect(Explicit.extend({ immutableFields: ['y'] }).options.immutableFields).toEqual(['x', 'y']);
    const Empty = defineModel({ name: 'docs', schema: z.object({}), immutableFields: [] });
    expect(Empty.extend({ immutableFields: ['y'] }).options.immutableFields).toEqual(['y']);
  });
});

describe('ArchiveCollection query shortcuts', () => {
  async function archived() {
    const spy = recording();
    const items = Item.collection(spy.adapter);
    await seed(items);
    for (const { id } of rows) await items.doc(id).archive();
    return { ...spy, items, archive: items.archiveCollection() };
  }

  it('queries the archive path, not the source collection', async () => {
    const { archive, items } = await archived();
    expect(archive.path).toBe('archived_items');
    expect(await items.getAll()).toEqual([]);
    expect(await archive.getAll()).toHaveLength(3);
  });

  it('supports where, orderBy, limit and select', async () => {
    const { archive } = await archived();
    expect(ids(await archive.where('rank', '>=', 2).get())).toEqual(['b', 'c']);
    expect(ids(await archive.orderBy('rank', 'desc').get())).toEqual(['c', 'b', 'a']);
    expect(await archive.limit(2).get()).toHaveLength(2);
    expect(await archive.select('name').limit(1).get()).toEqual([{ id: 'a', name: 'Ada' }]);
  });

  it('supports find, findOne and query with a spec', async () => {
    const { archive } = await archived();
    expect(ids(await archive.find())).toEqual(['a', 'b', 'c']);
    expect(ids(await archive.find({ where: { role: 'member' }, orderBy: { rank: 'desc' } }))).toEqual(['c', 'b']);
    expect(await archive.findOne({ where: { name: 'Bob' } })).toMatchObject({ id: 'b', rank: 2 });
    expect(await archive.findOne({ where: { name: 'nobody' } })).toBeUndefined();
    expect(await archive.findOne()).toMatchObject({ id: 'a' });
    expect(ids(await archive.query({ where: { rank: { lt: 3 } }, limit: 1 }).get())).toEqual(['a']);
    expect(await archive.query().get()).toHaveLength(3);
    expectTypeOf(await archive.findOne()).toEqualTypeOf<ModelGetData<typeof Item> | undefined>();
  });

  it('applies a select spec with narrowed types', async () => {
    const { archive } = await archived();
    const list = await archive.find({ select: ['name'], limit: 1 });
    const one = await archive.findOne({ select: ['name'], limit: 1 });
    expect(list).toEqual([{ id: 'a', name: 'Ada' }]);
    expect(one).toEqual({ id: 'a', name: 'Ada' });
  });

  it('supports aggregates, pagination and streaming', async () => {
    const { archive } = await archived();
    expect(await archive.count()).toBe(3);
    expect(await archive.where('role', '==', 'member').count()).toBe(2);
    expect(await archive.sum('rank')).toBe(6);
    expect(await archive.average('rank')).toBe(2);
    expect(await archive.aggregate({ n: { type: 'count' }, total: { type: 'sum', field: 'rank' } }))
      .toEqual({ n: 3, total: 6 });
    const page = await archive.paginate({ pageSize: 2 });
    expect(ids(page.items)).toEqual(['a', 'b']);
    expect(page.hasMore).toBe(true);
    const streamed: unknown[] = [];
    for await (const entry of archive.stream({ pageSize: 2 })) streamed.push(entry);
    expect(ids(streamed)).toEqual(['a', 'b', 'c']);
  });
});

// ---------------------------------------------------------------------------
// Step 2
// ---------------------------------------------------------------------------

describe('defineModel shorthand', () => {
  it('maps `schema` to `schemas.base` with zod and valibot', async () => {
    const zodSchema = z.object({ name: z.string() });
    const valibotSchema = v.object({ name: v.string() });
    const Zod = defineModel({ name: 'z', schema: zodSchema });
    const Valibot = defineModel({ name: 'v', schema: valibotSchema });
    expect(Zod.schemas).toEqual({ base: zodSchema });
    expect(Valibot.schemas.base).toBe(valibotSchema);
    expect('schema' in Zod.options).toBe(false);
    expectTypeOf<ModelGetData<typeof Zod>>().toEqualTypeOf<{ name: string; readonly id: string }>();

    for (const model of [Zod, Valibot]) {
      const doc = model.collection(createMemoryAdapter()).doc('1');
      await expect(doc.create({ name: 1 } as never)).rejects.toThrow(SchemaValidationError);
      await doc.create({ name: 'ok' });
      expect(await doc.get()).toMatchObject({ id: '1', name: 'ok' });
    }
  });

  it.each([
    [undefined, true],
    [true, true],
    [false, false],
    [{ enabled: false }, false],
  ] as const)('interprets timestamps: %j', async (timestamps, enabled) => {
    const Model = defineModel({
      name: 't', schema: z.object({ a: z.number() }), ...(timestamps === undefined ? {} : { timestamps }),
    });
    expect(Model.pipeline.autoTimestamps).toBe(enabled);
    const doc = Model.collection(createMemoryAdapter()).doc('1');
    await doc.create({ a: 1 });
    expect(Object.keys((await doc.getRaw())!).sort()).toEqual(enabled ? ['a', 'createdAt', 'updatedAt'] : ['a']);
    await doc.update({ a: 2 });
    expect('updatedAt' in (await doc.getRaw())!).toBe(enabled);
  });

  it('accepts `archive` as an alias, with archiveCollectionName taking precedence', () => {
    const schema = z.object({});
    expect(defineModel({ name: 'a', schema }).archiveCollectionName).toBe('archived_a');
    expect(defineModel({ name: 'a', schema, archive: 'old' }).archiveCollectionName).toBe('old');
    expect(defineModel({ name: 'a', schema, archive: 'old', archiveCollectionName: 'new' }).archiveCollectionName)
      .toBe('new');
    expect(() => defineModel({ name: 'a', schema, archive: 'x/y' })).toThrow(TypeError);
  });

  it('lets either archive spelling in extend replace either spelling in the base', () => {
    const schema = z.object({});
    const Aliased = defineModel({ name: 'a', schema, archive: 'one' });
    const Named = defineModel({ name: 'a', schema, archiveCollectionName: 'one' });
    expect(Aliased.extend({}).archiveCollectionName).toBe('one');
    expect(Aliased.extend({ archiveCollectionName: 'two' }).archiveCollectionName).toBe('two');
    expect(Named.extend({ archive: 'two' }).archiveCollectionName).toBe('two');
  });
});

describe('id injection after validation', () => {
  it('restores the id that an object schema strips', async () => {
    const Model = defineModel({ name: 'm', schema: z.object({ a: z.number() }), timestamps: false });
    const adapter = createMemoryAdapter();
    await adapter.setDocument('m/1', { a: 1, unknown: true });
    expect(await Model.collection(adapter).doc('1').get()).toEqual({ id: '1', a: 1 });
    expect(await Model.collection(adapter).doc('1').get({ validate: false })).toEqual({ id: '1', a: 1, unknown: true });
    expect(await Model.collection(adapter).getAll()).toEqual([{ id: '1', a: 1 }]);
    expect(await Model.collectionGroup(adapter).getAll()).toEqual([{ id: '1', a: 1 }]);
  });

  it('keeps the id a schema declares and transforms', async () => {
    const Model = defineModel({ name: 'm', schema: z.object({ id: z.string().transform(id => `x-${id}`).optional() }) });
    const adapter = createMemoryAdapter();
    await adapter.setDocument('m/1', {});
    expect(await Model.collection(adapter).doc('1').get()).toEqual({ id: 'x-1' });
  });

  it('adds nothing when injectId is false', async () => {
    const Model = defineModel({ name: 'm', schema: z.object({ a: z.number() }), injectId: false });
    const adapter = createMemoryAdapter();
    await adapter.setDocument('m/1', { a: 1 });
    expect(await Model.collection(adapter).doc('1').get()).toEqual({ a: 1 });
    expectTypeOf<ModelGetData<typeof Model>>().toEqualTypeOf<{ a: number }>();
  });
});

describe('transforms', () => {
  const schema = z.object({
    price: z.number(),
    label: z.string().optional(),
    note: z.string().nullable().optional(),
    createdAt: z.any().optional(),
    updatedAt: z.any().optional(),
  });

  function make() {
    const write = vi.fn((value: number, _context: WriteContext) => value * 100);
    const read = vi.fn((value: number, _context: ReadContext) => value / 100);
    const Model = defineModel({
      name: 'p',
      schema,
      timestamps: false,
      transforms: {
        price: { write, read },
        label: { write: value => value.trim() },
        note: { read: value => value ?? 'none' },
      },
    });
    return { Model, write, read, doc: Model.collection(createMemoryAdapter()).doc('1') };
  }

  it('converts on create, set, merge, update and read, with context', async () => {
    const { doc, write, read } = make();
    await doc.create({ price: 1, label: ' a ' });
    expect(await doc.getRaw()).toEqual({ price: 100, label: 'a' });
    expect(write).toHaveBeenLastCalledWith(1, { id: '1', path: 'p/1', parentId: undefined, mode: 'create' });
    expect(await doc.get()).toEqual({ id: '1', price: 1, label: 'a' });
    expect(read).toHaveBeenLastCalledWith(100, { id: '1', path: 'p/1', parentId: undefined });

    await doc.set({ price: 2 });
    expect(await doc.getRaw()).toEqual({ price: 200 });
    await doc.merge({ price: 3 });
    expect(await doc.getRaw()).toEqual({ price: 300 });
    await doc.update({ price: 4 });
    expect(await doc.getRaw()).toEqual({ price: 400 });
    expect(write.mock.calls.map(([, context]) => context.mode)).toEqual(['create', 'set', 'set', 'update']);
  });

  it('applies to query results but not to getRaw', async () => {
    const { Model } = make();
    const collection = Model.collection(createMemoryAdapter());
    await collection.create({ price: 5 }, 'q');
    expect((await collection.find())[0]?.price).toBe(5);
    expect((await collection.query().getRaw())[0]).toMatchObject({ price: 500 });
  });

  it('skips absent, undefined and sentinel values on write', async () => {
    const { doc, write } = make();
    await doc.create({ price: 1 });
    write.mockClear();
    await doc.update({ label: 'only' });
    await doc.update({ price: increment(1) });
    expect(write).not.toHaveBeenCalled();
    expect(await doc.getRaw()).toMatchObject({ price: 101 });
  });

  it('passes a stored null to read but leaves an absent field alone', async () => {
    const { doc } = make();
    await doc.create({ price: 1, note: null });
    expect((await doc.get())?.note).toBe('none');
    await doc.set({ price: 1 });
    expect('note' in (await doc.get())!).toBe(false);
  });

  it('merges per field through extend', async () => {
    const { Model } = make();
    const Next = Model.extend({ transforms: { label: { write: (value: string) => value.toUpperCase() } } });
    const doc = Next.collection(createMemoryAdapter()).doc('1');
    await doc.create({ price: 1, label: ' a ' });
    expect(await doc.getRaw()).toEqual({ price: 100, label: ' A ' });
  });
});

describe('hooks', () => {
  type Data = Record<string, unknown>;
  const trail = (tag: string) => (data: Data) => ({ ...data, trail: [...((data.trail as string[]) ?? []), tag] });
  const schema = z.object({ a: z.number().optional(), trail: z.array(z.string()).optional() });

  it('runs the hook that matches the write mode', async () => {
    const beforeCreate = vi.fn(trail('create'));
    const beforeSet = vi.fn(trail('set'));
    const beforeUpdate = vi.fn(trail('update'));
    const Model = defineModel({ name: 'h', schema, timestamps: false, hooks: { beforeCreate, beforeSet, beforeUpdate } });
    const doc = Model.collection(createMemoryAdapter()).doc('1');

    await doc.create({ a: 1 });
    expect(await doc.getRaw()).toEqual({ a: 1, trail: ['create'] });
    await doc.set({ a: 2 });
    expect(await doc.getRaw()).toEqual({ a: 2, trail: ['set'] });
    await doc.merge({ a: 3 });
    expect(await doc.getRaw()).toEqual({ a: 3, trail: ['set'] });
    await doc.update({ a: 4 });
    expect(await doc.getRaw()).toEqual({ a: 4, trail: ['update'] });

    expect(beforeCreate).toHaveBeenCalledTimes(1);
    expect(beforeSet).toHaveBeenCalledTimes(2);
    expect(beforeUpdate).toHaveBeenCalledTimes(1);
    expect(beforeCreate.mock.calls[0]).toEqual([{ a: 1 }, { id: '1', path: 'h/1', parentId: undefined, mode: 'create' }]);
  });

  it('runs writeFilters, then transforms, then the hook; and filters, transforms, afterRead on reads', async () => {
    const order: string[] = [];
    const pass = (tag: string) => (data: Data) => {
      order.push(tag);
      return data;
    };
    const Model = defineModel({
      name: 'h',
      schema,
      writeFilters: [pass('writeFilter')],
      readFilters: [pass('readFilter')],
      transforms: {
        a: {
          write: value => (order.push('writeTransform'), value),
          read: value => (order.push('readTransform'), value),
        },
      },
      hooks: { beforeCreate: pass('beforeCreate'), afterRead: pass('afterRead') },
    });
    const doc = Model.collection(createMemoryAdapter()).doc('1');
    await doc.create({ a: 1 });
    await doc.get();
    expect(order).toEqual(['writeFilter', 'writeTransform', 'beforeCreate', 'readFilter', 'readTransform', 'afterRead']);
  });

  it('validates what a write hook returns and what afterRead returns', async () => {
    const BadWrite = defineModel({ name: 'h', schema, hooks: { beforeCreate: data => ({ ...data, a: 'nope' }) } });
    const adapter = createMemoryAdapter();
    await expect(BadWrite.collection(adapter).create({ a: 1 }, '1')).rejects.toThrow(SchemaValidationError);
    expect(adapter.dump().size).toBe(0);

    const BadRead = defineModel({ name: 'h', schema, hooks: { afterRead: data => ({ ...data, a: 'nope' }) } });
    await adapter.setDocument('h/1', { a: 1 });
    await expect(BadRead.collection(adapter).doc('1').get()).rejects.toThrow(SchemaValidationError);
    expect(await BadRead.collection(adapter).doc('1').getRaw()).toEqual({ a: 1 });
  });

  it('runs hooks for bulk, batch and transaction writes', async () => {
    const Model = defineModel({
      name: 'h', schema, timestamps: false, hooks: { beforeCreate: trail('create'), beforeUpdate: trail('update') },
    });
    const db = createDatabase(createMemoryAdapter(), { h: Model });
    await db.collections.h.bulkCreate([{ id: '1', data: { a: 1 } }]);
    await db.batch(batch => batch.create(db.collections.h.doc('2'), { a: 2 }));
    await db.transaction(tx => tx.update(db.collections.h.doc('1'), { a: 3 }));
    expect(await db.collections.h.doc('1').getRaw()).toEqual({ a: 3, trail: ['update'] });
    expect(await db.collections.h.doc('2').getRaw()).toEqual({ a: 2, trail: ['create'] });
  });

  it('merges hooks by name through extend', () => {
    const create = trail('create');
    const read = (data: Data) => data;
    const replaced = trail('new');
    const Base = defineModel({ name: 'h', schema, hooks: { beforeCreate: create, afterRead: read } });
    expect(Base.extend({ hooks: { beforeCreate: replaced } }).options.hooks)
      .toEqual({ beforeCreate: replaced, afterRead: read });
  });
});

describe('named scopes', () => {
  it('binds scopes on a collection, each call starting from a fresh query', async () => {
    const items = Item.collection(createMemoryAdapter());
    await seed(items);
    expect(ids(await items.scopes.byRole('member').get())).toEqual(['b', 'c']);
    expect(ids(await items.scopes.byRole('admin').get())).toEqual(['a']);
    expect(ids(await items.scopes.top(2).get())).toEqual(['c', 'b']);
    expect(await items.scopes.all().count()).toBe(3);
    expect(ids(await items.scopes.byRole('member').where('rank', '>', 2).get())).toEqual(['c']);
    expectTypeOf(items.scopes.byRole).parameters.toEqualTypeOf<[role: 'admin' | 'member']>();
    expectTypeOf(items.scopes.all).parameters.toEqualTypeOf<[]>();
    // @ts-expect-error unknown scope
    expect(items.scopes.missing).toBeUndefined();
  });

  it('binds scopes on a collection group', async () => {
    const Parent = defineModel({ name: 'parents', schema: z.object({}), subcollections: { items: Item } });
    const adapter = createMemoryAdapter();
    const root = Parent.collection(adapter);
    await seed(root.doc('p1').subcollection('items'));
    await root.doc('p2').subcollection('items').create(
      { name: 'Dee', rank: 4, role: 'member', tags: [], meta: { city: 'Jeju' } }, 'd',
    );
    const group = Item.collectionGroup(adapter);
    expect(ids(await group.scopes.byRole('member').get())).toEqual(['b', 'c', 'd']);
    expect(ids(await group.scopes.top(1).get())).toEqual(['d']);
    expectTypeOf(group.scopes.top).parameters.toEqualTypeOf<[count: number]>();
  });

  it('is empty without scopes and merges through extend', async () => {
    const Plain = defineModel({ name: 'n', schema: item });
    expect(Plain.collection(createMemoryAdapter()).scopes).toEqual({});

    const Extended = Item.extend({
      scopes: { seoul: (query: TypedQuery<any, any, any>) => query.where('meta.city', '==', 'Seoul') },
    });
    const items = Extended.collection(createMemoryAdapter());
    for (const { id, ...data } of rows) await items.doc(id).create({ ...data, tags: [...data.tags] });
    expect(ids(await items.scopes.seoul().get())).toEqual(['a', 'c']);
    expect(ids(await items.scopes.byRole('admin').get())).toEqual(['a']);
  });

  it('keeps scopes through withSubcollections and defineSchema', () => {
    const next = Item.withSubcollections({});
    expect(Object.keys(next.scopes)).toEqual(['byRole', 'top', 'all']);
    const tree = defineSchema({
      things: { schema: item, scopes: { one: (query: TypedQuery<any, any, any>) => query.limit(1) } },
    });
    expect(Object.keys(tree.things.collection(createMemoryAdapter()).scopes)).toEqual(['one']);
  });
});

describe('declarative query specs', () => {
  async function setup() {
    const spy = recording();
    const items = Item.collection(spy.adapter);
    await seed(items);
    return { ...spy, items, group: Item.collectionGroup(spy.adapter) };
  }

  it('treats plain values as equality, including objects and arrays', async () => {
    const { items, last } = await setup();
    expect(ids(await items.find({ where: { role: 'member', rank: 2 } }))).toEqual(['b']);
    expect(last()).toEqual([
      { type: 'where', field: 'role', op: '==', value: 'member' },
      { type: 'where', field: 'rank', op: '==', value: 2 },
    ]);
    expect(ids(await items.find({ where: { meta: { city: 'Busan' } } }))).toEqual(['b']);
    expect(ids(await items.find({ where: { tags: ['x'] } }))).toEqual(['a']);
    expect(ids(await items.find({ where: { 'meta.city': 'Seoul' } }))).toEqual(['a', 'c']);
    expect(ids(await items.find({ where: { __name__: 'c' } }))).toEqual(['c']);
  });

  it.each([
    [{ '==': 2 }, '==', ['b']],
    [{ eq: 2 }, '==', ['b']],
    [{ '!=': 2 }, '!=', ['a', 'c']],
    [{ ne: 2 }, '!=', ['a', 'c']],
    [{ '<': 2 }, '<', ['a']],
    [{ lt: 2 }, '<', ['a']],
    [{ lte: 2 }, '<=', ['a', 'b']],
    [{ gt: 2 }, '>', ['c']],
    [{ gte: 2 }, '>=', ['b', 'c']],
    [{ in: [1, 3] }, 'in', ['a', 'c']],
    [{ 'not-in': [1, 3] }, 'not-in', ['b']],
    [{ notIn: [1, 3] }, 'not-in', ['b']],
  ] as const)('maps the operator object %j', async (condition, op, expected) => {
    const { items, last } = await setup();
    expect(ids(await items.find({ where: { rank: condition as never } }))).toEqual(expected);
    expect(last()).toMatchObject([{ type: 'where', field: 'rank', op }]);
  });

  it.each([
    [{ 'array-contains': 'x' }, ['a', 'c']],
    [{ arrayContains: 'x' }, ['a', 'c']],
    [{ 'array-contains-any': ['y'] }, ['b', 'c']],
    [{ arrayContainsAny: ['y'] }, ['b', 'c']],
  ] as const)('maps the array operator object %j', async (condition, expected) => {
    const { items } = await setup();
    expect(ids(await items.find({ where: { tags: condition as never } }))).toEqual(expected);
  });

  it('combines several operators and ignores undefined entries', async () => {
    const { items, last } = await setup();
    expect(ids(await items.find({ where: { rank: { gte: 2, lt: 3 } } }))).toEqual(['b']);
    await items.find({ where: { role: undefined, rank: { gt: 1, lt: undefined } }, orderBy: { rank: undefined } });
    expect(last()).toEqual([{ type: 'where', field: 'rank', op: '>', value: 1 }]);
  });

  it('accepts both orderBy forms, limit, limitToLast and cursors', async () => {
    const { items, last } = await setup();
    expect(ids(await items.find({ orderBy: { role: 'asc', rank: 'desc' } }))).toEqual(['a', 'c', 'b']);
    expect(ids(await items.find({ orderBy: [{ field: 'rank', direction: 'desc' }], limit: 2 }))).toEqual(['c', 'b']);
    expect(ids(await items.find({ orderBy: [{ field: 'rank' }], limitToLast: 1 }))).toEqual(['c']);
    expect(ids(await items.find({ orderBy: { rank: 'asc' }, startAt: [2] }))).toEqual(['b', 'c']);
    expect(ids(await items.find({ orderBy: { rank: 'asc' }, startAfter: [2] }))).toEqual(['c']);
    expect(ids(await items.find({ orderBy: { rank: 'asc' }, endAt: [2] }))).toEqual(['a', 'b']);
    expect(ids(await items.find({ orderBy: { rank: 'asc' }, endBefore: [2] }))).toEqual(['a']);
    expect(last().map(({ type }) => type)).toEqual(['orderBy', 'endBefore']);
  });

  it('emits constraints equal to the chained calls, appending in apply()', async () => {
    const { items, last } = await setup();
    await items.where('role', '==', 'member').orderBy('rank', 'desc').limit(1).get();
    const chained = last();
    await items.query({ where: { role: 'member' }, orderBy: { rank: 'desc' }, limit: 1 }).get();
    expect(last()).toEqual(chained);
    await items.where('role', '==', 'member').apply({ orderBy: { rank: 'desc' }, limit: 1 }).get();
    expect(last()).toEqual(chained);
  });

  it('does not mutate the query that apply() is called on', async () => {
    const { items } = await setup();
    const base = items.query();
    base.apply({ limit: 1 });
    expect(await base.get()).toHaveLength(3);
  });

  it('projects with select, skipping validation, and narrows the type', async () => {
    const { items } = await setup();
    const found = await items.find({ select: ['name', 'meta.city'], limit: 1 });
    expect(found).toEqual([{ id: 'a', name: 'Ada', meta: { city: 'Seoul' } }]);
    expectTypeOf(found[0]!.name).toEqualTypeOf<string>();
    // @ts-expect-error not selected
    expect(found[0]!.rank).toBeUndefined();

    const one = await items.findOne({ select: ['rank'] });
    expect(one).toEqual({ id: 'a', rank: 1 });
    expectTypeOf(one!.rank).toEqualTypeOf<number>();
    expect(await items.query({ select: ['rank'], limit: 1 }).get()).toEqual([{ id: 'a', rank: 1 }]);
  });

  it('supports find, findOne and an undefined or empty spec', async () => {
    const { items } = await setup();
    expect(await items.find()).toHaveLength(3);
    expect(await items.find({})).toHaveLength(3);
    expect(await items.query(undefined).get()).toHaveLength(3);
    expect(await items.findOne()).toMatchObject({ id: 'a' });
    expect(await items.findOne({ orderBy: { rank: 'desc' } })).toMatchObject({ id: 'c' });
    expect(await items.findOne({ orderBy: { rank: 'asc' }, limitToLast: 2 })).toMatchObject({ id: 'b' });
    expect(await items.findOne({ limit: 0 })).toBeUndefined();
    expect(await items.findOne({ where: { rank: 99 } })).toBeUndefined();
    expectTypeOf(await items.find()).toEqualTypeOf<readonly ModelGetData<typeof Item>[]>();
  });

  it('passes read options through', async () => {
    const adapter = createMemoryAdapter();
    await adapter.setDocument('items/bad', { rank: 'x' });
    const items = Item.collection(adapter);
    await expect(items.find()).rejects.toThrow(SchemaValidationError);
    expect(await items.find({}, { validate: false })).toEqual([{ id: 'bad', rank: 'x' }]);
    expect(await items.findOne({}, { validate: false })).toMatchObject({ id: 'bad' });
  });

  it('works on a collection group', async () => {
    const { group } = await setup();
    expect(ids(await group.find({ where: { role: 'member' }, orderBy: { rank: 'desc' } }))).toEqual(['c', 'b']);
    expect(await group.findOne({ where: { name: 'Bob' } })).toMatchObject({ id: 'b' });
    expect(await group.query({ where: { rank: { gt: 1 } } }).count()).toBe(2);
    expect(await group.find({ select: ['name'], limit: 1 })).toEqual([{ id: 'a', name: 'Ada' }]);
  });

  it('rejects limit specs in paginate', async () => {
    const { items } = await setup();
    await expect(items.query({ limit: 1 }).paginate({ pageSize: 1 })).rejects.toThrow(/limit/);
  });

  it('type-checks field names and values', () => {
    type Spec = QuerySpec<ModelGetData<typeof Item>>;
    const specs: Spec[] = [
      { where: { role: 'admin', rank: { in: [1] }, tags: { arrayContains: 'x' } } },
      // @ts-expect-error unknown field
      { where: { nope: 1 } },
      // @ts-expect-error wrong value type
      { where: { rank: 'one' } },
      // @ts-expect-error unknown orderBy field
      { orderBy: { nope: 'asc' } },
    ];
    expect(specs).toHaveLength(4);
  });
});

describe('db.batch', () => {
  const setup = () => {
    const adapter = createMemoryAdapter();
    return { adapter, db: createDatabase(adapter, { items: Item }) };
  };
  const data = { name: 'n', rank: 1, role: 'admin' as const, tags: [], meta: { city: 'c' } };

  it('commits after a sync or async callback', async () => {
    const { adapter, db } = setup();
    await db.batch(batch => batch.create(db.collections.items.doc('1'), data));
    await db.batch(async batch => {
      await Promise.resolve();
      batch.create(db.collections.items.doc('2'), data);
      expect(adapter.dump().has('items/2')).toBe(false);
    });
    expect([...adapter.dump().keys()]).toEqual(['items/1', 'items/2']);
  });

  it('commits nothing when the callback throws or rejects', async () => {
    const { adapter, db } = setup();
    const fail = new Error('boom');
    await expect(db.batch(batch => {
      batch.create(db.collections.items.doc('1'), data);
      throw fail;
    })).rejects.toBe(fail);
    await expect(db.batch(async batch => {
      batch.create(db.collections.items.doc('2'), data);
      throw fail;
    })).rejects.toBe(fail);
    expect(adapter.dump().size).toBe(0);
  });

  it('commits nothing when a write fails validation', async () => {
    const { adapter, db } = setup();
    await expect(db.batch(batch => {
      batch.create(db.collections.items.doc('1'), data);
      batch.create(db.collections.items.doc('2'), { ...data, rank: 'x' as never });
    })).rejects.toThrow(SchemaValidationError);
    expect(adapter.dump().size).toBe(0);
  });

  it('still returns a manual TypedBatch without a callback', async () => {
    const { adapter, db } = setup();
    const batch = db.batch();
    expectTypeOf(batch).toEqualTypeOf<TypedBatch>();
    batch.create(db.collections.items.doc('1'), data);
    expect(adapter.dump().size).toBe(0);
    await batch.commit();
    expect(adapter.dump().size).toBe(1);
  });
});

describe('transaction reads', () => {
  async function setup() {
    const adapter = createMemoryAdapter();
    const db = createDatabase(adapter, { items: Item });
    await seed(db.collections.items);
    return { db, doc: (id: string) => db.collections.items.doc(id) };
  }

  it('getOrThrow returns the document', async () => {
    const { db, doc } = await setup();
    const data = await db.transaction(tx => tx.getOrThrow(doc('a')));
    expect(data).toMatchObject({ id: 'a', name: 'Ada' });
    expectTypeOf(data).toEqualTypeOf<ModelGetData<typeof Item>>();
  });

  it('getOrThrow throws DocumentNotFoundError and aborts earlier writes', async () => {
    const { db, doc } = await setup();
    const run = db.transaction(async tx => {
      await tx.getOrThrow(doc('missing'));
      tx.delete(doc('a'));
    });
    await expect(run).rejects.toBeInstanceOf(DocumentNotFoundError);
    await expect(db.transaction(tx => tx.getOrThrow(doc('missing'))))
      .rejects.toMatchObject({ path: 'items/missing', id: 'missing' });
    expect(await doc('a').exists()).toBe(true);
  });

  it('getMany keeps order and yields undefined for missing documents', async () => {
    const { db, doc } = await setup();
    const result = await db.transaction(tx => tx.getMany([doc('c'), doc('missing'), doc('a')]));
    expect(result.map(entry => entry?.id)).toEqual(['c', undefined, 'a']);
    expect(await db.transaction(tx => tx.getMany([]))).toEqual([]);
    expectTypeOf(result).toEqualTypeOf<readonly (ModelGetData<typeof Item> | undefined)[]>();
  });

  it('getMany supports read-then-write and read options', async () => {
    const { db, doc } = await setup();
    await db.adapter.setDocument('items/bad', { rank: 'x' });
    await expect(db.transaction(tx => tx.getMany([doc('bad')]))).rejects.toThrow(SchemaValidationError);
    expect(await db.transaction(tx => tx.getMany([doc('bad')], { validate: false }))).toEqual([{ id: 'bad', rank: 'x' }]);
    await db.transaction(async tx => {
      const [a, b] = await tx.getMany([doc('a'), doc('b')]);
      tx.update(doc('a'), { rank: a!.rank + b!.rank });
    });
    expect((await doc('a').get())?.rank).toBe(3);
  });

  it('getMany rejects documents bound to another adapter', async () => {
    const { db } = await setup();
    const foreign = Item.collection(createMemoryAdapter()).doc('a');
    await expect(db.transaction(tx => tx.getMany([foreign]))).rejects.toThrow(/same adapter/);
  });
});

describe('doc.merge', () => {
  it('behaves like set with merge: true', async () => {
    const adapter = createMemoryAdapter();
    const spy = vi.spyOn(adapter, 'setDocument');
    const doc = Item.collection(adapter).doc('a');
    await doc.create({ name: 'Ada', rank: 1, role: 'admin', tags: [], meta: { city: 'Seoul' } });
    await doc.merge({ rank: 5 });
    expect(spy).toHaveBeenLastCalledWith('items/a', { rank: 5 }, { merge: true });
    expect(await doc.get()).toMatchObject({ name: 'Ada', rank: 5, meta: { city: 'Seoul' } });
  });

  it('creates a missing document and keeps immutable fields', async () => {
    const Model = defineModel({ name: 'm', schema: z.object({ a: z.number(), createdAt: z.any().optional() }) });
    const doc = Model.collection(createMemoryAdapter()).doc('1');
    await doc.merge({ a: 1, createdAt: serverTimestamp() });
    expect(await doc.getRaw()).toMatchObject({ a: 1 });
    expect('createdAt' in (await doc.getRaw())!).toBe(false);
    expect('updatedAt' in (await doc.getRaw())!).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Step 3
// ---------------------------------------------------------------------------

const Tag = defineModel({ name: 'tags', schema: z.object({ label: z.string() }) });

function orgTree() {
  return defineSchema({
    org: {
      name: 'organizations',
      schema: z.object({ title: z.string() }),
      subcollections: {
        projects: {
          schemas: { base: z.object({ name: z.string() }) },
          subcollections: {
            tasks: { schema: z.object({ done: z.boolean(), name: z.string() }), injectId: true },
            tags: Tag,
          },
        },
      },
    },
    logs: {
      schema: z.object({ level: z.string(), at: z.number() }),
      injectId: false,
      timestamps: false,
      transforms: { level: { write: (value: string) => value.toUpperCase() } },
      scopes: { errors: (query: TypedQuery<any, any, any>) => query.where('level', '==', 'ERROR') },
      archive: 'old_logs',
    },
  });
}

describe('defineSchema', () => {
  it('names models from keys unless overridden', () => {
    const tree = orgTree();
    expect(tree.org.name).toBe('organizations');
    expect(tree.logs.name).toBe('logs');
    expect(tree.org.subcollections.projects.name).toBe('projects');
    expect(tree.org.subcollections.projects.subcollections.tasks.name).toBe('tasks');
    expectTypeOf(tree.org.name).toEqualTypeOf<'organizations'>();
    expectTypeOf(tree.logs.name).toEqualTypeOf<'logs'>();
    expectTypeOf(tree.org.subcollections.projects.name).toEqualTypeOf<'projects'>();
  });

  it('accepts both schema and schemas', () => {
    const { org } = orgTree();
    expect(org.schemas.base).toBeDefined();
    expect(org.subcollections.projects.schemas.base).toBeDefined();
    expectTypeOf<ModelGetData<typeof org>>().toEqualTypeOf<{ title: string; readonly id: string }>();
    expectTypeOf<ModelGetData<typeof org.subcollections.projects>>().toEqualTypeOf<{ name: string; readonly id: string }>();
  });

  it('reuses an existing Model node as is', () => {
    const { org } = orgTree();
    expect(org.subcollections.projects.subcollections.tags).toBe(Tag);
    expect(defineSchema({ renamed: Tag }).renamed.name).toBe('tags');
  });

  it('passes injectId, transforms, scopes, timestamps and archive through', async () => {
    const { logs } = orgTree();
    expect(logs.injectId).toBe(false);
    expect(logs.archiveCollectionName).toBe('old_logs');
    expectTypeOf<ModelGetData<typeof logs>>().toEqualTypeOf<{ level: string; at: number }>();
    const collection = logs.collection(createMemoryAdapter());
    await collection.create({ level: 'error', at: 1 }, '1');
    await collection.create({ level: 'info', at: 2 }, '2');
    expect(await collection.scopes.errors().get()).toEqual([{ level: 'ERROR', at: 1 }]);
  });

  it('handles an empty tree and does not mutate the input', () => {
    expect(defineSchema({})).toEqual({});
    const input = { a: { schema: z.object({}), subcollections: { b: { schema: z.object({}) } } } };
    const keys = Object.keys(input.a);
    defineSchema(input);
    expect(Object.keys(input.a)).toEqual(keys);
    expect('pipeline' in input.a.subcollections.b).toBe(false);
  });

  it('validates collection names', () => {
    expect(() => defineSchema({ 'a/b': { schema: z.object({}) } })).toThrow(TypeError);
    expect(() => defineSchema({ a: { name: '', schema: z.object({}) } })).toThrow(TypeError);
  });

  it('uses the model name, not the key, in subcollection paths', () => {
    const tree = defineSchema({
      a: { schema: z.object({}), subcollections: { kids: { name: 'children', schema: z.object({}) } } },
    });
    const doc = tree.a.collection(createMemoryAdapter()).doc('1');
    expect(doc.sub.kids.path).toBe('a/1/children');
  });
});

describe('Document.sub', () => {
  it('chains through several levels and matches subcollection()', async () => {
    const adapter = createMemoryAdapter();
    const db = createDatabase(adapter, orgTree());
    const project = db.collections.org.doc('o1').sub.projects.doc('p1');
    const tasks = project.sub.tasks;
    expect(tasks.path).toBe('organizations/o1/projects/p1/tasks');
    expect(tasks.path).toBe(db.collections.org.doc('o1').subcollection('projects').doc('p1').subcollection('tasks').path);
    expect(tasks.parentId).toBe('p1');
    await tasks.create({ done: false, name: 't' }, 't1');
    expect(await tasks.doc('t1').get()).toMatchObject({ id: 't1', name: 't' });
    expect(adapter.dump().get('organizations/o1/projects/p1/tasks/t1')).toMatchObject({ parentalId: 'p1' });
    expectTypeOf(tasks.doc('t1').get).returns.resolves
      .toEqualTypeOf<{ done: boolean; name: string; readonly id: string } | undefined>();
  });

  it('is lazy and enumerable, and empty without subcollections', () => {
    const adapter = createMemoryAdapter();
    const doc = orgTree().org.collection(adapter).doc('o1');
    const sub = doc.sub;
    expect(Object.keys(sub)).toEqual(['projects']);
    expect(sub.projects).not.toBe(sub.projects);
    expect(sub.projects.path).toBe('organizations/o1/projects');
    expect(Tag.collection(adapter).doc('t').sub).toEqual({});
  });

  it('does not expose unknown keys', () => {
    const doc = orgTree().org.collection(createMemoryAdapter()).doc('o1');
    // @ts-expect-error unknown subcollection
    expect(doc.sub.nope).toBeUndefined();
  });
});

describe('createDatabase recursive groups', () => {
  it('exposes nested models on groups with inferred types', async () => {
    const tree = orgTree();
    const db = createDatabase(createMemoryAdapter(), tree);
    expect(Object.keys(db.groups).sort()).toEqual(['logs', 'org', 'projects', 'tags', 'tasks']);
    expect(Object.keys(db.collections)).toEqual(['org', 'logs']);
    expect(Object.keys(db.archives)).toEqual(['org', 'logs']);
    expect(db.groups.org.collectionId).toBe('organizations');
    expect(db.groups.tags.model).toBe(Tag);

    await db.collections.org.doc('o1').sub.projects.doc('p1').sub.tasks.create({ done: true, name: 'x' }, 't1');
    await db.collections.org.doc('o2').sub.projects.doc('p2').sub.tasks.create({ done: false, name: 'y' }, 't2');
    expect(ids(await db.groups.tasks.find({ where: { done: true } }))).toEqual(['t1']);
    expect(await db.groups.tasks.count()).toBe(2);

    expectTypeOf(db.groups.tasks).toEqualTypeOf<
      CollectionGroup<typeof tree.org.subcollections.projects.subcollections.tasks>
    >();
    expectTypeOf(db.groups.tags).toEqualTypeOf<CollectionGroup<typeof Tag>>();
    expectTypeOf(db).toExtend<Database<typeof tree>>();
    // @ts-expect-error unknown group
    expect(db.groups.nope).toBeUndefined();
  });

  it('collects nested models declared with defineModel', () => {
    const Comment = defineModel({ name: 'comments', schema: z.object({ text: z.string() }) });
    const Post = defineModel({ name: 'posts', schema: z.object({}), subcollections: { comments: Comment } });
    const db = createDatabase(createMemoryAdapter(), { posts: Post });
    expect(db.groups.comments.model).toBe(Comment);
    expectTypeOf(db.groups.comments).toEqualTypeOf<CollectionGroup<typeof Comment>>();
  });

  it('lets the shallower key win on a name collision', () => {
    const Deep = defineModel({ name: 'deep_tags', schema: z.object({ deep: z.string() }) });
    const Holder = defineModel({ name: 'holder', schema: z.object({}), subcollections: { tags: Deep } });
    const Wrapper = defineModel({ name: 'wrapper', schema: z.object({}), subcollections: { holder: Holder } });

    const top = createDatabase(createMemoryAdapter(), { wrapper: Wrapper, tags: Tag });
    expect(top.groups.tags.model).toBe(Tag);
    expectTypeOf(top.groups.tags).toEqualTypeOf<CollectionGroup<typeof Tag>>();

    const Shallow = defineModel({ name: 'shallow', schema: z.object({}), subcollections: { tags: Tag } });
    // The deeper branch is listed first: depth, not declaration order, decides.
    const nested = createDatabase(createMemoryAdapter(), { wrapper: Wrapper, shallow: Shallow });
    expect(nested.groups.tags.model).toBe(Tag);
    expectTypeOf(nested.groups.tags).toEqualTypeOf<CollectionGroup<typeof Tag>>();
  });

  it('handles a model shared by several parents', () => {
    const A = defineModel({ name: 'a', schema: z.object({}), subcollections: { tags: Tag } });
    const B = defineModel({ name: 'b', schema: z.object({}), subcollections: { tags: Tag, labels: Tag } });
    const db = createDatabase(createMemoryAdapter(), { a: A, b: B });
    expect(Object.keys(db.groups).sort()).toEqual(['a', 'b', 'labels', 'tags']);
  });

  it('keeps the literal injectId of tree nodes', () => {
    expectTypeOf(orgTree().logs.injectId).toEqualTypeOf<false>();
  });
});
