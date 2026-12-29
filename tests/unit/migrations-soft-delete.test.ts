import { describe, expect, expectTypeOf, it } from 'vitest';
import { z } from 'zod/v4';
import {
  applyMigrations, compileMigrations, createConverterPipeline, createMemoryAdapter, defineModel, defineSchema,
  MemoryTimestamp, SchemaValidationError, transaction,
} from '../../src';
import type { MigrationStep } from '../../src';

const migrations = [
  { toVersion: 3, ops: [
    { op: 'copy', from: 'profile.visits', to: 'metrics.visits' },
    { op: 'drop', field: 'profile.obsolete' },
  ] },
  { toVersion: 2, ops: [
    { op: 'rename', from: 'profile.oldVisits', to: 'profile.visits' },
    { op: 'coerce', field: 'profile.visits', to: 'int' },
    { op: 'coerce', field: 'ratio', to: 'number' },
    { op: 'coerce', field: 'enabled', to: 'boolean' },
    { op: 'coerce', field: 'flag', to: 'string' },
    { op: 'coerce', field: 'label', to: 'string' },
    { op: 'coerce', field: 'iso', to: 'date' },
    { op: 'coerce', field: 'timestamp', to: 'date' },
    { op: 'coerce', field: 'epoch', to: 'date' },
    { op: 'default', field: 'profile.settings', value: { tags: ['new'] } },
  ] },
] as const satisfies readonly MigrationStep[];

describe('declarative migrations', () => {
  it('applies nested operations in version order without mutating the source or defaults', () => {
    const timestamp = new MemoryTimestamp(1, 0);
    const data = {
      profile: { oldVisits: '42', obsolete: true }, ratio: '4.25', enabled: 'false', flag: true, label: 15,
      iso: '2025-01-01T10:30:00+01:00', timestamp, epoch: 0,
    };
    const options = { schemaVersion: 3, migrations };
    const output = applyMigrations(data, options);
    expect(output).toEqual({
      profile: { visits: 42, settings: { tags: ['new'] } }, metrics: { visits: 42 },
      ratio: 4.25, enabled: false, flag: 'true', label: '15', iso: new Date('2025-01-01T09:30:00Z'),
      timestamp: new Date(1000), epoch: new Date(0), schemaVersion: 3,
    });
    expect(data.profile).toEqual({ oldVisits: '42', obsolete: true });
    expect((output.profile as { settings: unknown }).settings).not.toBe(migrations[1].ops[9].value);
    expect(applyMigrations(data, { ...options, schemaVersion: 2 })).not.toHaveProperty('metrics');
    expect(applyMigrations({ ...output, profile: { visits: 'untouched' } }, options))
      .toMatchObject({ profile: { visits: 'untouched' }, schemaVersion: 3 });
    expect(applyMigrations(data, { migrations })).not.toHaveProperty('schemaVersion');
  });

  it('keeps occupied destinations and leaves unsafe coercions and scalar ancestors intact', () => {
    const data = {
      legacy: 1, occupied: null, scalar: 'keep', empty: '', decimal: '1.5', infinite: 'Infinity',
      flag: 'yes', date: '2025-02-30', unspecified: undefined, nullable: null,
    };
    const result = applyMigrations(data, { migrations: [{ toVersion: 2, ops: [
      { op: 'rename', from: 'legacy', to: 'occupied' },
      { op: 'rename', from: 'legacy', to: 'scalar.child' },
      { op: 'copy', from: 'legacy', to: 'occupied' },
      { op: 'default', field: 'occupied', value: 2 },
      { op: 'coerce', field: 'empty', to: 'number' },
      { op: 'coerce', field: 'decimal', to: 'int' },
      { op: 'coerce', field: 'infinite', to: 'number' },
      { op: 'coerce', field: 'flag', to: 'boolean' },
      { op: 'coerce', field: 'date', to: 'date' },
      { op: 'coerce', field: 'nullable', to: 'string' },
      { op: 'coerce', field: 'unspecified', to: 'boolean' },
    ] }] });
    expect(result).toEqual(data);
  });

  it('treats __proto__ and inherited properties safely', () => {
    // R5: prototype-polluting path segments are rejected at compile time.
    expect(() => applyMigrations({}, { schemaVersion: 2, migrations: [{ toVersion: 2, ops: [
      { op: 'default', field: 'nested.__proto__.polluted', value: true },
    ] }] })).toThrow(TypeError);
    const options = { schemaVersion: 2, migrations: [{ toVersion: 2, ops: [
      { op: 'copy', from: 'nested.toString', to: 'inherited' },
    ] }] } as const;
    const result = applyMigrations({ nested: {} }, options);
    expect(Object.getPrototypeOf(result)).toBe(Object.prototype);
    expect(result.schemaVersion).toBe(2);
    expect(Object.hasOwn(result, 'inherited')).toBe(false);
    expect(Object.hasOwn(Object.prototype, 'polluted')).toBe(false);
  });

  it('starts at version 1 when the stored version field is missing or undefined', () => {
    const opts = {
      schemaVersion: 2, versionField: 'revision',
      migrations: [{ toVersion: 2, ops: [{ op: 'rename', from: 'legacy', to: 'value' }] }],
    } as const;
    expect(applyMigrations({ legacy: 42 }, opts)).toEqual({ revision: 2, value: 42 });
    expect(applyMigrations({ revision: undefined, legacy: 42 }, opts)).toEqual({ revision: 2, value: 42 });
  });

  it('throws on explicit null stored version instead of defaulting to v1', () => {
    expect(() => applyMigrations({ revision: null, legacy: 42 }, {
      schemaVersion: 2, versionField: 'revision',
      migrations: [{ toVersion: 2, ops: [{ op: 'rename', from: 'legacy', to: 'value' }] }],
    })).toThrow(RangeError);
  });

  it('supports onFutureVersion: "error" and "readonly"', () => {
    const data = { revision: 3, legacy: 42 };
    expect(() => applyMigrations(data, {
      schemaVersion: 2, versionField: 'revision', onFutureVersion: 'error',
    })).toThrow(RangeError);
    const ro = applyMigrations(data, {
      schemaVersion: 2, versionField: 'revision', onFutureVersion: 'readonly',
    });
    expect(ro).toEqual(data);
    expect(Object.isFrozen(ro)).toBe(true);
  });

  it.each([NaN, Infinity, -Infinity, 1.5, 0, '2', true, 2n, {}])('rejects invalid stored version %s', revision => {
    expect(() => applyMigrations({ revision }, { schemaVersion: 3, versionField: 'revision' })).toThrow(RangeError);
  });

  it('preserves a newer stored version and skips migrations', () => {
    const data = { revision: 3, legacy: 42 };
    expect(applyMigrations(data, {
      schemaVersion: 2, versionField: 'revision',
      migrations: [{ toVersion: 4, ops: [{ op: 'drop', field: 'legacy' }] }],
    })).toEqual(data);
  });

  it.each([NaN, Infinity, 1.5, 0, -1, '2' as unknown as number])('rejects invalid migration target %s', toVersion => {
    const migrations = [{ toVersion, ops: [] }];
    const model = defineModel({ name: 'versions', schema: z.object({}) });
    expect(() => applyMigrations({}, { migrations })).toThrow(RangeError);
    expect(() => createConverterPipeline({ migrations })).toThrow(RangeError);
    expect(() => model.extend({ migrations })).toThrow(RangeError);
  });

  it('rejects duplicate migration targets, including across a model extension', () => {
    const step = { toVersion: 2, ops: [] };
    const migrations = [step, step];
    const model = defineModel({ name: 'versions', schema: z.object({}), migrations: [step] });
    expect(() => applyMigrations({}, { migrations })).toThrow('duplicate migration toVersion: 2');
    expect(() => createConverterPipeline({ migrations })).toThrow('duplicate migration toVersion: 2');
    expect(() => model.extend({ migrations: [step] })).toThrow('duplicate migration toVersion: 2');
  });

  it.each(['', ' ', '.', 'nested.field', '__proto__', 'constructor', 'prototype'])(
    'rejects invalid programmatic metadata field %j',
    field => {
      expect(() => applyMigrations({}, { versionField: field })).toThrow(RangeError);
      expect(() => createConverterPipeline({ versionField: field })).toThrow(RangeError);
      expect(() => createConverterPipeline({ softDelete: { field } })).toThrow(RangeError);
      expect(() => createConverterPipeline({ softDelete: { field, enabled: false } })).toThrow(RangeError);
    },
  );

  it('migrates before read filters, transforms and validation and never writes back during reads', async () => {
    const adapter = createMemoryAdapter();
    const schema = z.object({ profile: z.object({ visits: z.number().int() }) });
    const model = defineModel({
      name: 'profiles', schema, schemaVersion: 2, migrations,
      readFilters: [data => {
        expect(data.schemaVersion).toBe(2);
        return data;
      }],
      transforms: { profile: { read: value => ({ visits: value.visits + 1 }) } },
    });
    const doc = model.collection(adapter).doc('legacy');
    await adapter.createDocument(doc.path, { profile: { visits: '42' } });
    expect(await doc.get()).toEqual({ id: 'legacy', profile: { visits: 43 } });
    expect(await doc.getRaw()).toEqual({ profile: { visits: '42' } });

    await adapter.updateDocument(doc.path, { 'profile.visits': 'broken' });
    await expect(doc.get()).rejects.toBeInstanceOf(SchemaValidationError);
  });

  it('stamps create and full set, leaves partial writes unversioned, and extends the migration chain', async () => {
    const adapter = createMemoryAdapter();
    const model = defineModel({
      name: 'versions', schema: z.object({ label: z.string() }).strict(), timestamps: false,
      schemaVersion: 2, versionField: 'revision',
      migrations: [{ toVersion: 2, ops: [{ op: 'rename', from: 'oldLabel', to: 'label' }] }],
    });
    const extended = model.extend({
      schemaVersion: 3,
      migrations: [{ toVersion: 3, ops: [{ op: 'coerce', field: 'label', to: 'string' }] }],
    });
    const doc = extended.collection(adapter).doc('entry');
    await adapter.createDocument(doc.path, { oldLabel: 42 });
    expect(await doc.get({ validate: false })).toEqual({ id: 'entry', label: '42', revision: 3 });
    await doc.set({ label: 'changed' }, { merge: true });
    expect(await doc.getRaw()).not.toHaveProperty('revision');
    await doc.set({ label: 'changed' }, { mergeFields: ['label'] });
    expect(await doc.getRaw()).not.toHaveProperty('revision');
    await doc.set({ label: 'replacement' });
    expect(await doc.getRaw()).toEqual({ label: 'replacement', revision: 3 });
    const fresh = extended.collection(adapter).doc('fresh');
    await fresh.create({ label: 'new' });
    expect(await fresh.getRaw()).toEqual({ label: 'new', revision: 3 });
    expect(() => model.extend({ schemaVersion: 1.5 })).toThrow('positive integer');
  });

  it('Round 2: rejects unknown or malformed migration ops in assertMigrations/compileMigrations', () => {
    expect(() => applyMigrations({}, {
      migrations: [{ toVersion: 2, ops: [{ op: 'unknownOp', field: 'a' } as never] }],
    })).toThrow(TypeError);
    expect(() => applyMigrations({}, {
      migrations: [{ toVersion: 2, ops: [{ op: 'rename', from: '', to: 'b' }] }],
    })).toThrow(TypeError);
    expect(() => applyMigrations({}, {
      migrations: [{ toVersion: 2, ops: [{ op: 'default', field: 'a' } as never] }],
    })).toThrow(TypeError);
    expect(() => applyMigrations({}, {
      migrations: [{ toVersion: 2, ops: [{ op: 'coerce', field: 'a', to: 'bigint' as never }] }],
    })).toThrow(TypeError);
    expect(() => applyMigrations({}, {
      migrations: [{ toVersion: 2, ops: [{ op: 'drop', field: '' }] }],
    })).toThrow(TypeError);
  });

  it('Round 2: clones Map and Set defaults and freezes compiled migration steps and ops', () => {
    const defaultMap = new Map([['k', { nested: 1 }]]);
    const defaultSet = new Set([{ tag: 'a' }]);
    const step = { toVersion: 2, ops: [
      { op: 'default' as const, field: 'm', value: defaultMap },
      { op: 'default' as const, field: 's', value: defaultSet },
    ] };
    const inputMigrations: MigrationStep[] = [step];
    const p = createConverterPipeline({ schemaVersion: 2, migrations: inputMigrations, timestamps: false });

    // Mutate caller arrays after pipeline creation — compiled plan must stay frozen & isolated.
    inputMigrations.push({ toVersion: 3, ops: [{ op: 'drop', field: 'm' }] });
    step.ops.push({ op: 'drop', field: 's' } as never);

    const out = p.fromFirestoreGet({}, { id: '1', path: 'items/1' });
    expect(out.m).toBeInstanceOf(Map);
    expect(out.m).not.toBe(defaultMap);
    expect((out.m as Map<string, { nested: number }>).get('k')).not.toBe(defaultMap.get('k'));
    expect(out.s).toBeInstanceOf(Set);
    expect(out.s).not.toBe(defaultSet);
  });

  it('Round 3 P2: compileMigrations freezes root, rejects malformed field paths, and cloneDefault preserves Buffer', () => {
    const compiled = compileMigrations([{ toVersion: 2, ops: [{ op: 'drop', field: 'old' }] }], 2);
    expect(Object.isFrozen(compiled)).toBe(true);
    expect(Object.isFrozen(compiled.steps)).toBe(true);

    for (const bad of ['', '  ', '.a', 'a.', 'a..b', 'a. .b']) {
      expect(() => applyMigrations({}, { migrations: [{ toVersion: 2, ops: [{ op: 'drop', field: bad }] }] })).toThrow(TypeError);
      expect(() => applyMigrations({}, { migrations: [{ toVersion: 2, ops: [{ op: 'rename', from: bad, to: 'b' }] }] })).toThrow(TypeError);
      expect(() => applyMigrations({}, { migrations: [{ toVersion: 2, ops: [{ op: 'copy', from: 'a', to: bad }] }] })).toThrow(TypeError);
    }

    const buf = Buffer.from([1, 2, 3]);
    const out = applyMigrations({}, {
      schemaVersion: 2,
      migrations: [{ toVersion: 2, ops: [{ op: 'default', field: 'payload', value: buf }] }],
    });
    expect(Buffer.isBuffer(out.payload)).toBe(true);
    expect(out.payload).not.toBe(buf);
    expect(out.payload).toEqual(buf);
  });

  it('Round 3 P2: applyMigrations deep-freezes readonly future docs without freezing input or crashing on Buffer/cycles', () => {
    const input: Record<string, unknown> = {
      schemaVersion: 5,
      nested: { count: 1 },
      bin: new Uint8Array([9]),
    };
    input.self = input;
    const ro = applyMigrations(input, { schemaVersion: 2, onFutureVersion: 'readonly' });
    expect(Object.isFrozen(ro)).toBe(true);
    expect(Object.isFrozen(ro.nested)).toBe(true);
    expect(Object.isFrozen(ro.self)).toBe(true);
    expect((ro.self as Record<string, unknown>).self).toBe(ro.self);
    expect(Object.isFrozen(input.nested)).toBe(false);
  });
});

describe('softDelete', () => {
  const schema = z.object({ name: z.string() });
  const model = defineModel({
    name: 'items', schema, softDelete: true, timestamps: false,
    fieldSchemas: { name: z.string() }, unknownUpdatePath: 'error',
  });

  it('stamps full set with the explicit marker or null and leaves merge writes alone', async () => {
    const adapter = createMemoryAdapter();
    const collection = model.extend({ softDelete: { field: 'discardedAt' } }).collection(adapter);
    const doc = collection.doc('item');
    await doc.set({ name: 'fresh' });
    expect(await doc.getRaw()).toEqual({ name: 'fresh', discardedAt: null });
    expect(await collection.scopes.active().count()).toBe(1);
    await doc.set({ name: 'trashed', discardedAt: new Date(0) } as never);
    expect(await doc.getRaw()).toEqual({ name: 'trashed', discardedAt: new Date(0) });
    await doc.set({ name: 'merged' }, { merge: true });
    await doc.set({ name: 'selected' }, { mergeFields: ['name'] });
    expect(await doc.getRaw()).toEqual({ name: 'selected', discardedAt: new Date(0) });
    await doc.set({ name: 'replaced' });
    expect(await doc.getRaw()).toEqual({ name: 'replaced', discardedAt: null });
  });

  it('types built-in scopes only for configurations that guarantee soft delete is enabled', () => {
    const widened: { enabled?: boolean } = { enabled: false };
    const required: { enabled: boolean } = { enabled: false };
    const enabled: { enabled?: true } = {};
    const adapter = createMemoryAdapter();
    const optionalModel = defineModel({ name: 'optional', schema, softDelete: widened });
    const requiredModel = defineModel({ name: 'required', schema, softDelete: required });
    const enabledModel = defineModel({ name: 'enabled', schema, softDelete: enabled });
    const extendedModel = model.extend({ softDelete: widened });
    expectTypeOf<keyof typeof optionalModel.scopes>().toBeNever();
    expectTypeOf<keyof typeof requiredModel.scopes>().toBeNever();
    expectTypeOf<keyof typeof extendedModel.scopes>().toBeNever();
    const collection = optionalModel.collection(adapter);
    const group = optionalModel.collectionGroup(adapter);
    expectTypeOf<keyof typeof collection.scopes>().toBeNever();
    expectTypeOf<keyof typeof group.scopes>().toBeNever();
    expectTypeOf<keyof typeof enabledModel.scopes>().toEqualTypeOf<'active' | 'trashed'>();
    expectTypeOf<keyof typeof model.scopes>().toEqualTypeOf<'active' | 'trashed'>();
    expect(collection.scopes).toEqual({});
    expect(group.scopes).toEqual({});
  });

  it('creates active documents and scopes collection and collection group queries', async () => {
    const adapter = createMemoryAdapter();
    const collection = model.collection(adapter);
    const group = model.collectionGroup(adapter);
    const doc = collection.doc('item');
    const nested = model.collection(adapter, 'parents/parent/items').doc('nested');
    await doc.create({ name: 'item' });
    await nested.create({ name: 'nested' });
    await adapter.createDocument('items/legacy', { name: 'legacy' });
    expect(await doc.getRaw()).toEqual({ name: 'item', deletedAt: null });
    expectTypeOf((await collection.scopes.active().get())[0]!.name).toEqualTypeOf<string>();
    expect((await collection.scopes.active().get()).map(value => value.name)).toEqual(['item']);
    expect((await group.scopes.active().get()).map(value => value.name)).toEqual(['item', 'nested']);
    await doc.softDelete();
    await nested.softDelete();
    expect((await doc.getRaw())?.deletedAt).toBeInstanceOf(MemoryTimestamp);
    expect(await collection.scopes.active().count()).toBe(0);
    expect(await collection.scopes.trashed().count()).toBe(1);
    expect(await group.scopes.trashed().count()).toBe(2);
    await doc.restore();
    expect((await doc.getRaw())?.deletedAt).toBeNull();
    expect(await collection.scopes.active().count()).toBe(1);
    await expect(adapter.getDocument(doc.path)).resolves.toMatchObject({ exists: true });
  });

  it('uses the same strict update validation in transactions and batches', async () => {
    const adapter = createMemoryAdapter();
    const doc = model.collection(adapter).doc('item');
    await doc.create({ name: 'item' });
    await transaction.run(adapter, tx => tx.softDelete(doc));
    expect((await doc.getRaw())?.deletedAt).toBeInstanceOf(MemoryTimestamp);
    await transaction.run(adapter, tx => tx.restore(doc));
    expect((await doc.getRaw())?.deletedAt).toBeNull();
    const first = transaction.batch(adapter);
    first.softDelete(doc);
    await first.commit();
    expect((await doc.getRaw())?.deletedAt).toBeInstanceOf(MemoryTimestamp);
    const second = transaction.batch(adapter);
    second.restore(doc);
    await second.commit();
    expect((await doc.getRaw())?.deletedAt).toBeNull();
    await expect(doc.update({ deletedAt: 'corrupt' } as never)).rejects.toBeInstanceOf(SchemaValidationError);
  });

  it('retains explicit deletion markers, supports a custom field, and lets user scopes take precedence', async () => {
    const adapter = createMemoryAdapter();
    const custom = model.extend({ softDelete: { field: 'discardedAt' } });
    const doc = custom.collection(adapter).doc('item');
    await doc.create({ name: 'item', discardedAt: new Date(0) } as never);
    expect(await custom.collection(adapter).scopes.trashed().count()).toBe(1);
    expect((await doc.getRaw())?.deletedAt).toBeUndefined();
    await doc.restore();
    expect((await doc.getRaw())?.discardedAt).toBeNull();
    await doc.softDelete();
    expect((await doc.getRaw())?.discardedAt).toBeInstanceOf(MemoryTimestamp);
    expect(await custom.extend({}).collection(adapter).scopes.trashed().count()).toBe(1);

    const { customItems } = defineSchema({ customItems: {
      schema, softDelete: {}, scopes: { active: (q, name: string) => q.where('name', '==', name) },
    } });
    const collection = customItems.collection(adapter);
    await collection.doc('custom').create({ name: 'chosen' });
    await collection.doc('custom').softDelete();
    expect(await collection.scopes.active('chosen').count()).toBe(0);
    expect(await collection.scopes.active('chosen').includeDeleted().count()).toBe(1);
    expect(await collection.scopes.trashed().count()).toBe(1);
  });

  it.each(['softDelete', 'restore'] as const)('rejects %s on disabled models across all write APIs', async operation => {
    const adapter = createMemoryAdapter();
    const disabled = model.extend({ softDelete: { enabled: false } }).collection(adapter);
    const doc = disabled.doc('item');
    expect(disabled.scopes).toEqual({});
    await expect(doc[operation]()).rejects.toThrow('softDelete is not enabled');
    await expect(transaction.run(adapter, tx => tx[operation](doc))).rejects.toThrow('softDelete is not enabled');
    expect(() => transaction.batch(adapter)[operation](doc)).toThrow('softDelete is not enabled');
  });

  it('Round 4 P1: compileMigrations deep-clones and deep-freezes default op values', () => {
    const defaultArr = ['a'];
    const defaultObj = { nested: { list: defaultArr } };
    const compiled = compileMigrations([{
      toVersion: 2,
      ops: [{ op: 'default', field: 'cfg', value: defaultObj }],
    }], 2);

    defaultArr.push('MUTATED');
    (defaultObj.nested as { extra?: boolean }).extra = true;

    const op = compiled.steps[0]!.ops[0] as { op: 'default'; field: string; value: typeof defaultObj };
    expect(Object.isFrozen(op.value)).toBe(true);
    expect(Object.isFrozen(op.value.nested)).toBe(true);
    expect(Object.isFrozen(op.value.nested.list)).toBe(true);
    expect(op.value).toEqual({ nested: { list: ['a'] } });

    const out = applyMigrations({}, { schemaVersion: 2 }, compiled);
    expect(out).toEqual({ schemaVersion: 2, cfg: { nested: { list: ['a'] } } });
  });

  it('Round 4 P1: cloneDefault handles circular defaults without stack overflow', () => {
    const cyclic: Record<string, unknown> = { label: 'root' };
    cyclic.self = cyclic;
    const arr: unknown[] = [1];
    arr.push(arr);
    const compiled = compileMigrations([{
      toVersion: 2,
      ops: [
        { op: 'default', field: 'node', value: cyclic },
        { op: 'default', field: 'arr', value: arr },
      ],
    }], 2);
    const out = applyMigrations({}, { schemaVersion: 2 }, compiled);
    const node = out.node as Record<string, unknown>;
    expect(node.label).toBe('root');
    expect(node.self).toBe(node);
    expect(node).not.toBe(cyclic);
    const outArr = out.arr as unknown[];
    expect(outArr[0]).toBe(1);
    expect(outArr[1]).toBe(outArr);
    expect(outArr).not.toBe(arr);
  });

  it('Round 4 P2: softDeleteField(null) returns undefined instead of throwing TypeError', () => {
    expect(() => createConverterPipeline({ softDelete: null as never })).not.toThrow();
    expect(createConverterPipeline({ softDelete: null as never }).deletedAtField).toBeUndefined();
  });
});
