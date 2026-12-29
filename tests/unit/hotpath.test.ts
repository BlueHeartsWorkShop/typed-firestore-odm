import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  Collection,
  CollectionGroup,
  createConverterPipeline,
  createMemoryAdapter,
  defineModel,
  increment,
  SchemaValidationError,
  serverTimestamp,
  transaction,
} from '../../src';
import type { ReadOptions } from '../../src';

describe('hotpath optimizations', () => {
  describe('ReadOptions validate override', () => {
    const schema = z.object({
      id: z.string(),
      name: z.string().trim().min(2),
      score: z.number().transform(value => value * 2),
    });

    const User = defineModel({
      name: 'users',
      schemas: { base: schema },
    });

    async function setup() {
      const adapter = createMemoryAdapter();
      const users = new Collection(User, adapter);
      const group = new CollectionGroup(User, adapter);
      // Seed invalid document directly in adapter (name too short, score transform checkable)
      await adapter.setDocument('users/bad', { name: 'x', score: 5 });
      await adapter.setDocument('users/good', { name: '  Alice  ', score: 10 });
      return { adapter, users, group };
    }

    it('skips validation on Document.get and Document.getOrThrow when validate is false', async () => {
      const { users } = await setup();
      const opts: ReadOptions = { validate: false };

      await expect(users.doc('bad').get()).rejects.toThrow(SchemaValidationError);
      await expect(users.doc('bad').get({ validate: true })).rejects.toThrow(SchemaValidationError);
      await expect(users.doc('bad').get(opts)).resolves.toEqual({ id: 'bad', name: 'x', score: 5 });

      await expect(users.doc('bad').getOrThrow()).rejects.toThrow(SchemaValidationError);
      await expect(users.doc('bad').getOrThrow({ validate: true })).rejects.toThrow(SchemaValidationError);
      await expect(users.doc('bad').getOrThrow(opts)).resolves.toEqual({ id: 'bad', name: 'x', score: 5 });

      // Transform runs when validating, skipped when validate: false
      await expect(users.doc('good').get()).resolves.toEqual({ id: 'good', name: 'Alice', score: 20 });
      await expect(users.doc('good').get(opts)).resolves.toEqual({ id: 'good', name: '  Alice  ', score: 10 });
    });

    it('skips validation on TypedQuery.get and TypedQuery.first when validate is false', async () => {
      const { users } = await setup();

      await expect(users.where('name', '==', 'x').get()).rejects.toThrow(SchemaValidationError);
      await expect(users.where('name', '==', 'x').get({ validate: true })).rejects.toThrow(SchemaValidationError);
      await expect(users.where('name', '==', 'x').get({ validate: false })).resolves.toEqual([
        { id: 'bad', name: 'x', score: 5 },
      ]);

      await expect(users.where('name', '==', 'x').first()).rejects.toThrow(SchemaValidationError);
      await expect(users.where('name', '==', 'x').first({ validate: true })).rejects.toThrow(SchemaValidationError);
      await expect(users.where('name', '==', 'x').first({ validate: false })).resolves.toEqual({
        id: 'bad',
        name: 'x',
        score: 5,
      });
    });

    it('skips validation on Collection.getAll and CollectionGroup.getAll when validate is false', async () => {
      const { users, group } = await setup();

      await expect(users.getAll()).rejects.toThrow(SchemaValidationError);
      await expect(users.getAll({ validate: true })).rejects.toThrow(SchemaValidationError);
      const allUsers = await users.getAll({ validate: false });
      expect(allUsers).toEqual([
        { id: 'bad', name: 'x', score: 5 },
        { id: 'good', name: '  Alice  ', score: 10 },
      ]);

      await expect(group.getAll()).rejects.toThrow(SchemaValidationError);
      await expect(group.getAll({ validate: true })).rejects.toThrow(SchemaValidationError);
      const allGroup = await group.getAll({ validate: false });
      expect(allGroup).toEqual([
        { id: 'bad', name: 'x', score: 5 },
        { id: 'good', name: '  Alice  ', score: 10 },
      ]);
    });

    it('skips validation on TypedTransaction.get when validate is false', async () => {
      const { adapter, users } = await setup();
      const badDoc = users.doc('bad');
      const goodDoc = users.doc('good');

      await expect(transaction.run(adapter, tx => tx.get(badDoc))).rejects.toThrow(SchemaValidationError);
      await expect(transaction.run(adapter, tx => tx.get(badDoc, { validate: true }))).rejects.toThrow(SchemaValidationError);

      const rawBad = await transaction.run(adapter, tx => tx.get(badDoc, { validate: false }));
      expect(rawBad).toEqual({ id: 'bad', name: 'x', score: 5 });

      const validatedGood = await transaction.run(adapter, tx => tx.get(goodDoc, { validate: true }));
      expect(validatedGood).toEqual({ id: 'good', name: 'Alice', score: 20 });

      const unvalidatedGood = await transaction.run(adapter, tx => tx.get(goodDoc, { validate: false }));
      expect(unvalidatedGood).toEqual({ id: 'good', name: '  Alice  ', score: 10 });
    });

    it('allows validate: true to override validateOnGet: false', () => {
      const pipeline = createConverterPipeline({
        schemas: { base: schema },
        validateOnGet: false,
      });

      expect(pipeline.fromFirestoreGet({ name: 'x', score: 5 }, { id: '1', path: 'users/1' })).toEqual({
        id: '1',
        name: 'x',
        score: 5,
      });
      expect(() => pipeline.fromFirestoreGet(
        { name: 'x', score: 5 },
        { id: '1', path: 'users/1' },
        { validate: true },
      )).toThrow(SchemaValidationError);
    });
  });

  describe('validateWrite zero-copy fast path', () => {
    const schema = z.object({
      title: z.string().trim().min(1),
      count: z.number(),
      nested: z.object({
        flag: z.boolean(),
        updatedAt: z.date().optional(),
      }).optional(),
    });

    const pipeline = createConverterPipeline({
      schemas: { base: schema },
      timestamps: { enabled: false },
    });

    it('runs transforms and rejects invalid data without sentinels', () => {
      const output = pipeline.toFirestoreCreate(
        { title: '  hello  ', count: 3, nested: { flag: true, updatedAt: new Date(1000) } },
        { mode: 'create' },
      );
      expect(output).toEqual({
        title: 'hello',
        count: 3,
        nested: { flag: true, updatedAt: new Date(1000) },
      });

      expect(() => pipeline.toFirestoreCreate(
        { title: '   ', count: 3 },
        { mode: 'create' },
      )).toThrow(SchemaValidationError);
    });

    it('preserves sentinel handling when sentinels are present', () => {
      const inc = increment(2);
      const ts = serverTimestamp();
      const output = pipeline.toFirestoreCreate(
        { title: '  hello  ', count: inc, nested: { flag: true, updatedAt: ts } },
        { mode: 'create' },
      );
      expect(output).toEqual({
        title: 'hello',
        count: inc,
        nested: { flag: true, updatedAt: ts },
      });
    });

    it('still rejects non-sentinel errors when sentinels are present', () => {
      expect(() => pipeline.toFirestoreCreate(
        { title: '   ', count: increment(1) },
        { mode: 'create' },
      )).toThrow(SchemaValidationError);
    });
  });

  describe('stripUpdateFields fast path and nested exclusions', () => {
    it('returns the exact same object reference from stripUpdateFields when there are no nested exclusions and nothing is stripped', () => {
      const pipeline = createConverterPipeline({
        timestamps: { enabled: false },
      });
      const nested = { keep: true, id: 'nested-id-is-not-top-level' };
      const input = { name: 'Alice', nested };
      const stripped = (pipeline as unknown as {
        stripUpdateFields(data: Record<string, unknown>): Record<string, unknown>;
      }).stripUpdateFields(input);
      expect(stripped).toBe(input);

      const output = pipeline.toFirestoreUpdate(input, { mode: 'update' });
      expect(output).toEqual(input);
      expect(output.nested).toBe(nested);
    });

    it('strips top-level and dot-notation keys matching top-level exclusions', () => {
      const pipeline = createConverterPipeline({
        immutableFields: ['id', 'createdAt', 'meta'],
        ignoreAttributesAtUpdate: ['secret'],
        timestamps: { enabled: false },
      });
      const output = pipeline.toFirestoreUpdate(
        {
          id: '1',
          createdAt: 100,
          meta: { a: 1 },
          'meta.sub': 'drop-me',
          secret: 'shh',
          'secret.deep': 'drop-me-too',
          name: 'Alice',
          profile: { meta: 'keep-nested-unrelated' },
        },
        { mode: 'update' },
      );
      expect(output).toEqual({
        name: 'Alice',
        profile: { meta: 'keep-nested-unrelated' },
      });
    });

    it('handles nested exclusions, dot-notation keys, emptied maps, and untouched sibling maps', () => {
      const pipeline = createConverterPipeline({
        immutableFields: ['id', 'a.b.c'],
        ignoreAttributesAtUpdate: ['audit.createdBy'],
        timestamps: { enabled: false },
      });
      const sibling = { x: 1, y: { z: 2 } };
      const ts = { seconds: 1, nanoseconds: 0, toDate: () => new Date(1000) };
      const sentinel = increment(1);

      const output = pipeline.toFirestoreUpdate(
        {
          id: '1',
          a: { b: { c: 'drop' } }, // becomes emptied -> omitted
          audit: { createdBy: 'u1', updatedBy: 'u2' }, // whole-map ancestor of ignored path -> omitted on update
          'a.b.c': 'drop-dot',
          'a.b.c.d': 'drop-dot-child',
          'audit.createdBy': 'drop-audit-dot',
          'audit.kept': 'keep-dot',
          emptyObj: {},
          sibling,
          ts,
          sentinel,
        },
        { mode: 'update' },
      );

      expect(output).toEqual({
        'audit.kept': 'keep-dot',
        emptyObj: {},
        sibling,
        ts,
        sentinel,
      });
      expect(output.sibling).toBe(sibling);
    });

    it('strips empty nested map on update when it would overwrite a nested immutable field, but preserves it on merge', () => {
      const pipeline = createConverterPipeline({
        immutableFields: ['id', 'a.b'],
        timestamps: { enabled: false },
      });
      const input = { a: {} };
      const updateOutput = pipeline.toFirestoreUpdate(input, { mode: 'update' });
      expect(updateOutput).toEqual({});
      const mergeOutput = pipeline.toFirestoreSet(input, { mode: 'set' }, { merge: true });
      expect(mergeOutput).toEqual({ a: {} });
    });

    it('returns the exact same reference lazily when nested exclusions match nothing', () => {
      const pipeline = createConverterPipeline({
        immutableFields: ['id', 'a.b'],
        timestamps: { enabled: false },
      });
      const input = { a: { c: 1 }, name: 'Alice' };
      const stripped = (pipeline as unknown as {
        stripUpdateFields(data: Record<string, unknown>): Record<string, unknown>;
      }).stripUpdateFields(input);
      expect(stripped).toBe(input);
    });
  });
});
