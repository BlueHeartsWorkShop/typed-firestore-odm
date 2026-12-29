import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod/v4';
import {
  createConverterPipeline,
  createDatabase,
  createMemoryAdapter,
  defineModel,
  SchemaValidationError,
  serverTimestamp,
} from '../../src/index';
import type { WriteContext } from '../../src/index';
import { createModelSchemas } from '../../src/zod/index';

describe('schemas.create and isCreate', () => {
  it('validates create writes with schemas.create while using schemas.set for overwrites', async () => {
    const adapter = createMemoryAdapter();
    const Account = defineModel({
      name: 'accounts',
      schemas: createModelSchemas({
        base: z.object({ email: z.string(), role: z.string(), verified: z.boolean() }),
        set: z.object({ email: z.string(), role: z.string(), verified: z.boolean() }),
        create: z.object({
          email: z.string().trim().email(),
          role: z.string().default('member'),
        }).transform(data => ({ ...data, verified: false })),
      }),
      timestamps: { enabled: false },
    });

    expect(Account.isCreate({ email: 'ada@example.com' })).toBe(true);
    expect(Account.isCreate({ email: 'not-an-email' })).toBe(false);
    expect(Account.isSet({ email: 'ada@example.com' })).toBe(false);

    const accounts = Account.collection(adapter);
    await expect(accounts.create({ email: 'bad' }, 'a1')).rejects.toBeInstanceOf(SchemaValidationError);

    const doc = await accounts.create({ email: '  ada@example.com  ' }, 'a1');
    expect(await doc.getRaw()).toEqual({
      email: 'ada@example.com',
      role: 'member',
      verified: false,
    });

    await expect(doc.set({ email: 'ada@example.com' } as never)).rejects.toBeInstanceOf(SchemaValidationError);
    await doc.set({ email: 'ada@example.com', role: 'admin', verified: true });
    expect(await doc.getRaw()).toEqual({
      email: 'ada@example.com',
      role: 'admin',
      verified: true,
    });
  });

  it('falls back to set then base for isCreate when schemas.create is omitted', () => {
    const withSet = defineModel({
      name: 'm1',
      schemas: {
        base: z.object({ a: z.number() }),
        set: z.object({ a: z.string() }),
      },
    });
    expect(withSet.isCreate({ a: 'hi' })).toBe(true);
    expect(withSet.isCreate({ a: 1 })).toBe(false);

    const baseOnly = defineModel({
      name: 'm2',
      schemas: { base: z.object({ a: z.number() }) },
    });
    expect(baseOnly.isCreate({ a: 1 })).toBe(true);
    expect(baseOnly.isCreate({ a: 'hi' })).toBe(false);
  });
});

describe('writeFilters', () => {
  it('runs ordered writeFilters on create before validation and strips id before and after', () => {
    const calls: { stage: string; context: WriteContext; data: Record<string, unknown> }[] = [];
    const pipeline = createConverterPipeline({
      schemas: {
        base: z.object({
          name: z.string(),
          normalized: z.string(),
          parentalId: z.string().optional(),
        }),
      },
      writeFilters: [
        (data, context) => {
          calls.push({ stage: 'f1', context, data: { ...data } });
          return { ...data, normalized: String(data.name).trim().toLowerCase(), id: 'injected-by-filter' };
        },
        (data, context) => {
          calls.push({ stage: 'f2', context, data: { ...data } });
          return { ...data, normalized: `${String(data.normalized)}!` };
        },
      ],
      timestamps: { enabled: false },
    });

    const output = pipeline.toFirestoreCreate(
      { id: 'caller-id', name: '  Ada  ' },
      { id: 'doc-1', path: 'orgs/acme/members/doc-1', parentId: 'acme', mode: 'create' },
    );

    expect(calls.map(c => c.stage)).toEqual(['f1', 'f2']);
    expect(calls[0]?.data).not.toHaveProperty('id');
    expect(calls[0]?.context.mode).toBe('create');
    expect(output).toEqual({
      name: '  Ada  ',
      normalized: 'ada!',
      parentalId: 'acme',
    });
    expect(output).not.toHaveProperty('id');
  });

  it('strips id even when validateOnWrite is false and writeFilter injects id', () => {
    const pipeline = createConverterPipeline({
      writeFilters: [data => ({ ...data, id: 'sneaky' })],
      validateOnWrite: false,
      timestamps: { enabled: false },
    });
    expect(pipeline.toFirestoreCreate({ title: 'ok' }, { mode: 'create' })).toEqual({ title: 'ok' });
  });

  it('preserves parentalId injected by writeFilter on create', () => {
    const pipeline = createConverterPipeline({
      writeFilters: [data => ({ ...data, parentalId: 'override-parent' })],
      timestamps: { enabled: false },
    });
    expect(pipeline.toFirestoreCreate({ title: 'ok' }, { parentId: 'ctx-parent', mode: 'create' }))
      .toMatchObject({ title: 'ok', parentalId: 'override-parent' });
  });

  it('runs writeFilters before stripUpdateFields on set, merge, and update so protected fields cannot be bypassed', () => {
    const seenModes: string[] = [];
    const pipeline = createConverterPipeline({
      immutableFields: ['id', 'createdAt', 'owner'],
      ignoreAttributesAtUpdate: ['secret'],
      writeFilters: [
        (data, context) => {
          seenModes.push(context.mode);
          return {
            ...data,
            id: 'forged-id',
            createdAt: 'forged-time',
            owner: 'forged-owner',
            secret: 'forged-secret',
            tag: `${context.mode}-filtered`,
          };
        },
      ],
      timestamps: { enabled: false },
    });

    expect(pipeline.toFirestoreSet({ name: 'Ada' }, { mode: 'set' })).toEqual({
      name: 'Ada',
      tag: 'set-filtered',
    });
    expect(pipeline.toFirestoreSet({ name: 'Ada' }, { mode: 'set' }, { merge: true })).toEqual({
      name: 'Ada',
      tag: 'set-filtered',
    });
    expect(pipeline.toFirestoreUpdate({ name: 'Ada' }, { mode: 'update' })).toEqual({
      name: 'Ada',
      tag: 'update-filtered',
    });
    expect(seenModes).toEqual(['set', 'set', 'update']);
  });
});

describe('Model.extend and Model.withSubcollections', () => {
  it('merges filters, field exclusions, and subcollections without mutating the base model', async () => {
    const adapter = createMemoryAdapter();
    const notes = defineModel({
      name: 'notes',
      schemas: { base: z.object({ body: z.string() }) },
      timestamps: { enabled: false },
    });
    const logs = defineModel({
      name: 'logs',
      schemas: { base: z.object({ msg: z.string() }) },
      timestamps: { enabled: false },
    });

    const baseSchema = z.object({
      title: z.string(),
      extra: z.string().optional(),
      owner: z.string().optional(),
      temp: z.string().optional(),
      createdAt: z.any().optional(),
    });
    const Base = defineModel({
      name: 'base_items',
      schemas: { base: baseSchema },
      readFilters: [data => ({ ...data, extra: 'r1' })],
      writeFilters: [data => ({ ...data, extra: 'w1' })],
      ignoreAttributesAtUpdate: ['temp'],
      subcollections: { notes },
      timestamps: { enabled: false },
    });

    const Extended = Base.extend({
      name: 'ext_items',
      archiveCollectionName: 'ext_archive',
      readFilters: [data => ({ ...data, extra: `${String(data.extra)}+r2` })],
      writeFilters: [data => ({ ...data, extra: `${String(data.extra)}+w2` })],
      immutableFields: ['owner'],
      subcollections: { logs },
      parentalIdField: 'parentRef',
    });

    // Base model remains untouched
    expect(Base.name).toBe('base_items');
    expect(Base.archiveCollectionName).toBe('archived_base_items');
    expect(Object.keys(Base.subcollections)).toEqual(['notes']);

    expect(Extended.name).toBe('ext_items');
    expect(Extended.archiveCollectionName).toBe('ext_archive');
    expect(Object.keys(Extended.subcollections).sort()).toEqual(['logs', 'notes']);

    const doc = await Extended.collection(adapter, 'parents/p1/ext_items').create(
      { title: 'Item', owner: 'alice' },
      'i1',
    );
    expect(await doc.getRaw()).toEqual({
      title: 'Item',
      extra: 'w1+w2',
      owner: 'alice',
      parentRef: 'p1',
    });
    expect(await doc.get()).toEqual({
      id: 'i1',
      title: 'Item',
      extra: 'r1+r2',
      owner: 'alice',
    });

    // Non-empty immutableFields merges with the base default; timestamps are disabled here so 'createdAt' is not protected
    await doc.update({ title: 'Updated', owner: 'mallory', temp: 'drop', createdAt: 'forged' });
    expect(await doc.getRaw()).toEqual({
      title: 'Updated',
      extra: 'w1+w2',
      owner: 'alice',
      parentRef: 'p1',
      createdAt: 'forged',
    });

    // Explicit empty immutableFields clears inherited immutableFields
    const Cleared = Extended.extend({ immutableFields: [] });
    const clearedDoc = Cleared.collection(adapter, 'parents/p1/ext_items').doc('i1');
    await clearedDoc.update({ owner: 'bob' });
    expect(await clearedDoc.getRaw()).toMatchObject({ owner: 'bob' });

    expect(doc.subcollection('notes').path).toBe('parents/p1/ext_items/i1/notes');
    expect(doc.subcollection('logs').path).toBe('parents/p1/ext_items/i1/logs');
  });

  it('supports overriding timestamps, validateOnGet, validateOnWrite, injectId, and schemas', async () => {
    const Base = defineModel({
      name: 'docs',
      schemas: { base: z.object({ title: z.string() }) },
      timestamps: { enabled: false },
      injectId: true,
    });

    const Extended = Base.extend({
      schemas: { base: z.object({ title: z.string(), count: z.number() }) },
      timestamps: { enabled: true, createdAtField: 'cAt', updatedAtField: 'uAt' },
      injectId: false,
      validateOnGet: false,
      validateOnWrite: false,
    });

    expect(Extended.injectId).toBe(false);
    expect(Base.injectId).toBe(true);
    const created = Extended.pipeline.toFirestoreCreate({ title: 123 }, { mode: 'create' });
    expect(created).toEqual({
      title: 123,
      cAt: serverTimestamp(),
      uAt: serverTimestamp(),
    });
    const read = Extended.pipeline.fromFirestoreGet({ title: 123 }, { id: 'd1', path: 'docs/d1' });
    expect(read).toEqual({ title: 123 });
  });

  it('adds and overrides subcollections cleanly with withSubcollections', () => {
    const a = defineModel({ name: 'a', schemas: { base: z.object({ x: z.number() }) } });
    const b = defineModel({ name: 'b', schemas: { base: z.object({ y: z.string() }) } });
    const b2 = defineModel({ name: 'b_v2', schemas: { base: z.object({ z: z.boolean() }) } });
    const root = defineModel({ name: 'roots', schemas: { base: z.object({ name: z.string() }) } });

    const withA = root.withSubcollections({ a });
    const withAB = withA.withSubcollections({ b });
    const replaced = withAB.withSubcollections({ b: b2 });

    expect(Object.keys(root.subcollections)).toEqual([]);
    expect(Object.keys(withA.subcollections)).toEqual(['a']);
    expect(Object.keys(withAB.subcollections).sort()).toEqual(['a', 'b']);
    expect(replaced.subcollections.b.name).toBe('b_v2');
  });
});

describe('Model.bind and createDatabase', () => {
  it('binds a model to an adapter with default and custom paths', async () => {
    const adapter = createMemoryAdapter();
    const User = defineModel({
      name: 'users',
      schemas: { base: z.object({ name: z.string(), score: z.number() }) },
      timestamps: { enabled: false },
    });

    const bound = User.bind(adapter);
    expect(bound.model).toBe(User);
    expect(bound.adapter).toBe(adapter);
    expect(bound.collection.path).toBe('users');
    expect(bound.archiveCollection().path).toBe('archived_users');
    expect(bound.archiveCollection('custom_archive').path).toBe('custom_archive');

    const doc = bound.doc('ada');
    await doc.create({ name: 'Ada', score: 10 });
    expect(await bound.collectionGroup().where('score', '==', 10).get()).toEqual([
      { id: 'ada', name: 'Ada', score: 10 },
    ]);

    const scoped = User.bind(adapter, 'orgs/acme/users');
    expect(scoped.collection.path).toBe('orgs/acme/users');
    expect(scoped.archiveCollection().path).toBe('orgs/acme/archived_users');
    await scoped.doc('grace').create({ name: 'Grace', score: 20 });
    expect(await scoped.doc('grace').exists()).toBe(true);
  });

  it('creates a typed database registry without colliding with model names like batch or transaction', async () => {
    const adapter = createMemoryAdapter();
    const users = defineModel({
      name: 'users',
      schemas: {
        base: z.object({ name: z.string(), score: z.number() }),
        get: z.object({ id: z.string(), name: z.string(), score: z.number() }),
      },
      timestamps: { enabled: false },
    });
    // Intentionally named 'batch' and 'transaction' to verify collision-free registry layout.
    const batch = defineModel({
      name: 'batch_jobs',
      schemas: { base: z.object({ status: z.string() }) },
      timestamps: { enabled: false },
    });
    const transaction = defineModel({
      name: 'transactions',
      schemas: { base: z.object({ amount: z.number() }) },
      timestamps: { enabled: false },
    });

    const runBatchSpy = vi.spyOn(adapter, 'createBatch');
    const db = createDatabase(adapter, { users, batch, transaction });

    expect(db.adapter).toBe(adapter);
    expect(db.models.users).toBe(users);
    expect(db.collections.users.path).toBe('users');
    expect(db.collections.batch.path).toBe('batch_jobs');
    expect(db.collections.transaction.path).toBe('transactions');
    expect(db.groups.users.collectionId).toBe('users');
    expect(db.archives.users.path).toBe('archived_users');

    const b = db.batch();
    b.create(db.collections.users.doc('u1'), { name: 'Ada', score: 5 });
    b.create(db.collections.batch.doc('j1'), { status: 'queued' });
    b.create(db.collections.transaction.doc('t1'), { amount: 100 });
    await b.commit();
    expect(runBatchSpy).toHaveBeenCalledTimes(1);

    const updatedScore = await db.transaction(async tx => {
      const user = await tx.get(db.collections.users.doc('u1'));
      const next = (user?.score ?? 0) + 10;
      tx.update(db.collections.users.doc('u1'), { score: next });
      return next;
    });
    expect(updatedScore).toBe(15);
    expect(await db.collections.users.doc('u1').get()).toEqual({ id: 'u1', name: 'Ada', score: 15 });

    await db.collections.users.doc('u1').archive();
    expect(await db.archives.users.get('u1')).toMatchObject({ name: 'Ada', score: 15 });
  });
});

describe('Model.extend fieldSchemas', () => {
  it('merges fieldSchemas from the base and the overrides', () => {
    const Base = defineModel({
      name: 'items',
      schemas: { base: z.object({ a: z.number(), b: z.number() }) },
      timestamps: false,
      fieldSchemas: { a: z.number(), b: z.number() },
    });
    const Extended = Base.extend({ fieldSchemas: { b: z.string(), c: z.boolean() } });
    const context = { mode: 'update' } as const;
    expect(() => Extended.pipeline.toFirestoreUpdate({ a: 'x' }, context)).toThrow(SchemaValidationError);
    expect(Extended.pipeline.toFirestoreUpdate({ b: 's', c: true }, context)).toEqual({ b: 's', c: true });
    expect(() => Extended.pipeline.toFirestoreUpdate({ b: 1 }, context)).toThrow(SchemaValidationError);
    expect(() => Base.pipeline.toFirestoreUpdate({ b: 's' }, context)).toThrow(SchemaValidationError);
    expect(Base.extend({ name: 'other' }).pipeline.toFirestoreUpdate({ a: 1 }, context)).toEqual({ a: 1 });
    expect(() => Base.extend({ name: 'other' }).pipeline.toFirestoreUpdate({ a: 's' }, context)).toThrow(SchemaValidationError);
  });

  it('ignores explicit undefined overrides in Model.extend() without clobbering base config', () => {
    const beforeCreate = vi.fn((d: Record<string, unknown>) => d);
    const Base = defineModel({
      name: 'base_undef',
      schemas: { base: z.object({ a: z.string() }) },
      timestamps: false,
      parentalIdField: 'pId',
      validateOnGet: false,
      hooks: { beforeCreate },
      immutableFields: ['a'],
    });
    const Extended = Base.extend({
      timestamps: undefined,
      parentalIdField: undefined,
      validateOnGet: undefined,
      hooks: { beforeCreate: undefined },
    });
    expect(Extended.pipeline.autoTimestamps).toBe(false);
    expect(Extended.options.parentalIdField).toBe('pId');
    expect(Extended.options.validateOnGet).toBe(false);
    expect(Extended.options.hooks?.beforeCreate).toBe(beforeCreate);
    expect(Extended.options.immutableFields).toEqual(['a']);

    const Cleared = Extended.extend({ immutableFields: [] });
    expect(Cleared.options.immutableFields).toEqual([]);
  });

  it('ignores undefined subcollection entries and shallow-merges timestamps in Model.extend()', () => {
    const child = defineModel({ name: 'child', schema: z.object({ x: z.number() }) });
    const Base = defineModel({
      name: 'r3_base',
      schema: z.object({ title: z.string() }),
      subcollections: { child },
      timestamps: { createdAtField: 'cAt', updatedAtField: 'uAt' },
    });
    const ExtSub = Base.extend({ subcollections: { child: undefined as any, extra: undefined as any } });
    const adapter = createMemoryAdapter();
    const doc = ExtSub.collection(adapter).doc('d1');
    expect(Object.keys(doc.sub)).toEqual(['child']);
    expect(doc.sub.child.path).toBe('r3_base/d1/child');

    const ExtTs = Base.extend({ timestamps: { updatedAtField: 'modifiedAt' } });
    expect(ExtTs.pipeline.createdAtField).toBe('cAt');
    expect(ExtTs.pipeline.updatedAtField).toBe('modifiedAt');

    const DisabledTs = Base.extend({ timestamps: { enabled: false } });
    expect(DisabledTs.pipeline.autoTimestamps).toBe(false);
  });
});

describe('Round 4 model regressions', () => {
  it('keeps timestamps disabled when extending timestamps: false with field names only, unless enabled: true is passed', () => {
    const Base = defineModel({
      name: 'r4_ts_base',
      schema: z.object({ title: z.string() }),
      timestamps: false,
    });
    const ExtFieldsOnly = Base.extend({
      timestamps: { createdAtField: 'c' },
    });
    expect(ExtFieldsOnly.pipeline.autoTimestamps).toBe(false);
    expect(ExtFieldsOnly.pipeline.createdAtField).toBe('c');

    const ExtReenabled = Base.extend({
      timestamps: { enabled: true, createdAtField: 'c' },
    });
    expect(ExtReenabled.pipeline.autoTimestamps).toBe(true);
    expect(ExtReenabled.pipeline.createdAtField).toBe('c');

    const ExtFromFieldsOnly = ExtFieldsOnly.extend({
      timestamps: { updatedAtField: 'u' },
    });
    expect(ExtFromFieldsOnly.pipeline.autoTimestamps).toBe(false);
    expect(ExtFromFieldsOnly.pipeline.createdAtField).toBe('c');
    expect(ExtFromFieldsOnly.pipeline.updatedAtField).toBe('u');
  });
});
