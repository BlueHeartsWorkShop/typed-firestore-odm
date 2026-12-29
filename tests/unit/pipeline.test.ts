import * as v from 'valibot';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod/v4';
import {
  arrayRemove, arrayUnion, createConverterPipeline, deleteField, increment, SchemaValidationError, serverTimestamp,
} from '../../src/index';
import { timestampSchema, withFieldValueSchema } from '../../src/zod/index';

const readContext = { id: 'new', path: 'users/alice/posts/new', parentId: 'alice' };
const createContext = { ...readContext, mode: 'create' } as const;
const setContext = { mode: 'set' } as const;
const updateContext = { mode: 'update' } as const;
const archiveContext = { mode: 'archive' } as const;

describe('converter reads', () => {
  it('returns the exact raw input without filtering, validation or ID injection', () => {
    const filter = vi.fn(() => { throw new Error('Raw reads must bypass filters'); });
    const pipeline = createConverterPipeline({
      schemas: { base: z.object({ count: z.number() }) },
      readFilters: [filter],
    });
    const input = { id: 'stored', count: 'legacy', nested: { field: 1 } };

    expect(pipeline.fromFirestoreRaw(input)).toBe(input);
    expect(filter).not.toHaveBeenCalled();
  });

  it('injects the snapshot ID before ordered filters and validates their output with GetSchema', () => {
    const pipeline = createConverterPipeline({
      schemas: {
        base: z.object({ count: z.number() }),
        get: z.object({
          id: z.literal('new'),
          label: z.string().transform(label => label.toUpperCase()),
          slug: z.string().min(1),
        }),
      },
      readFilters: [
        data => ({ ...data, slug: String(data.title).trim() }),
        (data, { parentId, path }) => ({ ...data, label: `${parentId}/${data.id}/${data.slug}/${path}` }),
      ],
    });
    const input = { id: 'stale', title: ' note ', extra: true };

    expect(pipeline.fromFirestoreGet(input, readContext)).toEqual({
      id: 'new', slug: 'note', label: 'ALICE/NEW/NOTE/USERS/ALICE/POSTS/NEW',
    });
    expect(() => pipeline.fromFirestoreGet({ title: ' ' }, readContext)).toThrow(SchemaValidationError);
    expect(input).toEqual({ id: 'stale', title: ' note ', extra: true });
  });

  it('falls back to BaseSchema and supports disabling validation and ID injection', () => {
    const schemas = { base: z.object({ count: z.number() }) };
    expect(() => createConverterPipeline({ schemas }).fromFirestoreGet({ count: 'legacy' }, readContext))
      .toThrow(SchemaValidationError);

    const input = { id: 'stored', count: 'legacy' };
    const output = createConverterPipeline({ schemas, injectId: false, validateOnGet: false })
      .fromFirestoreGet(input, readContext);
    expect(output).toEqual(input);
    expect(output).not.toBe(input);
  });
});

describe('converter creates', () => {
  const schemas = {
    base: z.object({ title: z.number() }),
    set: z.strictObject({ title: z.string().trim().min(1) }).transform(data => ({ ...data, id: 'from-schema' })),
  };

  it('strips input and schema-output IDs, then injects timestamps and the parent from context', () => {
    const pipeline = createConverterPipeline({ schemas });
    const input = { id: 'caller', title: ' note ' };

    expect(pipeline.toFirestoreCreate(input, createContext)).toEqual({
      title: 'note', parentalId: 'alice', createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
    });
    expect(() => pipeline.toFirestoreCreate({ title: ' ' }, createContext)).toThrow(SchemaValidationError);
    expect(input).toEqual({ id: 'caller', title: ' note ' });
  });

  it('omits the parent for roots and when disabled and supports a custom parent field', () => {
    const input = { title: 'note' };
    const expected = { ...input, createdAt: serverTimestamp(), updatedAt: serverTimestamp() };

    expect(createConverterPipeline({ schemas }).toFirestoreCreate(input, { mode: 'create' })).toEqual(expected);
    expect(createConverterPipeline({ schemas, parentalIdField: false }).toFirestoreCreate(input, createContext))
      .toEqual(expected);
    expect(createConverterPipeline({ schemas, parentalIdField: 'owner' }).toFirestoreCreate(input, createContext))
      .toEqual({ ...expected, owner: 'alice' });
  });

  it('preserves a parent ID supplied by the caller or by the schema', () => {
    const schema = z.object({ parentalId: z.string().default('schema-parent') });
    const pipeline = createConverterPipeline({ schemas: { base: schema } });

    expect(pipeline.toFirestoreCreate({ parentalId: 'explicit' }, createContext))
      .toHaveProperty('parentalId', 'explicit');
    expect(pipeline.toFirestoreCreate({}, createContext)).toHaveProperty('parentalId', 'schema-parent');
  });

  it('supports disabling write validation and automatic timestamps', () => {
    const pipeline = createConverterPipeline({ schemas, validateOnWrite: false, timestamps: { enabled: false } });
    expect(pipeline.toFirestoreCreate({ id: 'caller', title: false }, createContext))
      .toEqual({ title: false, parentalId: 'alice' });
  });
});

describe('converter set and update', () => {
  const pipeline = createConverterPipeline({
    schemas: {
      base: z.strictObject({ title: z.string().trim() })
        .transform(data => ({ ...data, id: 'schema-id', createdAt: 'schema-time', local: 'schema-only' })),
    },
    ignoreAttributesAtUpdate: ['local', 'audit.createdBy'],
  });

  it('strips immutable and ignored fields before and after overwrite validation', () => {
    const input = { id: 'caller', createdAt: 'yesterday', local: true, title: ' note ' };
    expect(pipeline.toFirestoreSet(input, setContext)).toEqual({ title: 'note', updatedAt: serverTimestamp() });
    expect(() => pipeline.toFirestoreSet({ title: false }, setContext)).toThrow(SchemaValidationError);
    expect(input).toEqual({ id: 'caller', createdAt: 'yesterday', local: true, title: ' note ' });
  });

  it('merges partial data without full schema validation while still stripping protected fields', () => {
    expect(pipeline.toFirestoreSet({
      id: 'caller', createdAt: 'yesterday', local: true, 'audit.createdBy': 'caller', updatedAt: 'old',
      'audit.revision': 2,
    }, setContext, { merge: true })).toEqual({ 'audit.revision': 2, updatedAt: serverTimestamp() });
  });

  it('strips protected keys and their dot-notation descendants and keeps neighboring paths', () => {
    const input = {
      id: 'caller',
      createdAt: 'yesterday',
      'createdAt.seconds': 0,
      local: true,
      'local.detail': true,
      'audit.createdBy': 'caller',
      'audit.createdBy.name': 'caller',
      'audit.createdByName': 'allowed',
      'audit.revision': 2,
      updatedAt: 'old',
    };

    expect(pipeline.toFirestoreUpdate(input, updateContext)).toEqual({
      'audit.createdByName': 'allowed', 'audit.revision': 2, updatedAt: serverTimestamp(),
    });
    expect(input.createdAt).toBe('yesterday');
  });

  it('supports custom immutable fields while still protecting the document ID', () => {
    const custom = createConverterPipeline({ immutableFields: ['owner'] });
    const input = { id: 'caller', owner: 'alice', 'owner.name': 'Alice', 'ownerAlias.name': 'Ali' };

    expect(custom.toFirestoreUpdate(input, updateContext))
      .toEqual({ 'ownerAlias.name': 'Ali', updatedAt: serverTimestamp() });
  });
});

describe('converter archive and restore', () => {
  it('adds archive metadata and removes it on restore while preserving the original document fields', () => {
    const pipeline = createConverterPipeline();
    const payload = { title: 'note', createdAt: 'original', parentalId: 'alice' };
    const input = { ...payload, id: 'snapshot-id', archivedAt: 'old', updatedAt: 'old' };

    expect(pipeline.toFirestoreArchive(input, archiveContext)).toEqual({
      ...payload, archivedAt: serverTimestamp(), updatedAt: serverTimestamp(),
    });
    expect(pipeline.toFirestoreRestore(input, createContext)).toEqual({
      ...payload, updatedAt: serverTimestamp(),
    });
    expect(input.archivedAt).toBe('old');
  });

  it('uses configured timestamp names and can disable automatic timestamps', () => {
    const pipeline = createConverterPipeline({
      timestamps: { createdAtField: 'inserted', updatedAtField: 'modified', archivedAtField: 'removed' },
    });

    expect(pipeline.toFirestoreCreate({}, { mode: 'create' }))
      .toEqual({ inserted: serverTimestamp(), modified: serverTimestamp() });
    expect(pipeline.toFirestoreArchive({}, archiveContext))
      .toEqual({ removed: serverTimestamp(), modified: serverTimestamp() });
    expect(pipeline.toFirestoreRestore({ removed: true }, createContext)).toEqual({ modified: serverTimestamp() });

    const disabled = createConverterPipeline({ timestamps: { enabled: false } });
    expect(disabled.toFirestoreArchive({ id: 'caller', title: 'note' }, archiveContext)).toEqual({ title: 'note' });
    // R5: with timestamps disabled, a user-owned `archivedAt` is not library metadata and is preserved.
    expect(disabled.toFirestoreRestore({ archivedAt: true, title: 'note' }, createContext)).toEqual({ archivedAt: true, title: 'note' });
  });
});

describe('FieldValue sentinels in write converters', () => {
  const transforms = {
    date: serverTimestamp(),
    count: increment(3),
    additions: arrayUnion('new'),
    removals: arrayRemove('old'),
    optional: deleteField(),
  };
  const pipeline = createConverterPipeline({ schemas: { base: z.object({
    date: z.date(), count: z.number(), additions: z.array(z.string()), removals: z.array(z.string()),
    optional: z.string().optional(),
  }) } });

  it.each([
    { mode: 'create', omitDelete: true, convert: () => pipeline.toFirestoreCreate(transforms, createContext) },
    { mode: 'overwrite', omitDelete: true, convert: () => pipeline.toFirestoreSet(transforms, setContext) },
    { mode: 'merge', convert: () => pipeline.toFirestoreSet(transforms, setContext, { merge: true }) },
    { mode: 'update', convert: () => pipeline.toFirestoreUpdate(transforms, updateContext) },
    { mode: 'archive', convert: () => pipeline.toFirestoreArchive(transforms, archiveContext) },
    { mode: 'restore', convert: () => pipeline.toFirestoreRestore(transforms, createContext) },
  ])('preserves the sentinel objects in $mode', ({ convert, omitDelete }) => {
    const output = convert();
    for (const [key, sentinel] of Object.entries(transforms)) {
      if (key === 'optional' && omitDelete) expect(output).not.toHaveProperty(key);
      else expect(output[key]).toBe(sentinel);
    }
  });

  it.each([
    {
      vendor: 'Zod v4',
      base: z.object({ audit: z.object({ count: z.number(), label: z.string({ error: 'Expected label text' }) }) }),
      labelPath: ['audit', 'label'],
    },
    {
      vendor: 'Valibot',
      base: v.object({ audit: v.object({ count: v.number(), label: v.string('Expected label text') }) }),
      labelPath: [expect.objectContaining({ key: 'audit' }), expect.objectContaining({ key: 'label' })],
    },
  ])('ignores only issues at a sentinel path with $vendor', ({ base, labelPath }) => {
    const pipeline = createConverterPipeline({ schemas: { base } });
    const audit = { count: increment(2), label: 'valid' };

    expect(pipeline.toFirestoreCreate({ audit }, createContext)).toHaveProperty('audit', audit);
    const validate = () => pipeline.toFirestoreCreate({ audit: { ...audit, label: 4 } }, createContext);
    expect(validate).toThrow(SchemaValidationError);
    expect(validate).toThrow(expect.objectContaining({
      issues: [expect.objectContaining({ message: 'Expected label text', path: labelPath })],
    }));
  });

  it('respects a schema transformation that drops a nested sentinel', () => {
    const base = z.object({ audit: z.object({ count: z.unknown(), label: z.string().trim() }) })
      .transform(({ audit }) => ({ audit: { label: audit.label } }));
    const pipeline = createConverterPipeline({ schemas: { base } });
    const count = increment(2);

    const output = pipeline.toFirestoreCreate({ audit: { count, label: ' note ' } }, createContext);
    expect(output.audit).toEqual({ label: 'note' });
  });
});

describe('nested protected fields', () => {
  const pipeline = createConverterPipeline({
    immutableFields: ['profile.email', 'a.b.c'],
    ignoreAttributesAtUpdate: ['meta.internal.flag'],
  });

  describe.each([
    { mode: 'set', convert: (data: Record<string, unknown>) => pipeline.toFirestoreSet(data, setContext) },
    {
      mode: 'merge set',
      convert: (data: Record<string, unknown>) => pipeline.toFirestoreSet(data, setContext, { merge: true }),
    },
  ])('$mode', ({ convert }) => {
    const updatedAt = serverTimestamp();

    it('strips nested keys without mutating the input', () => {
      const input = { profile: { email: 'new@example.com', name: 'Ada' }, meta: { internal: { flag: true, n: 1 } } };
      const original = structuredClone(input);

      expect(convert(input)).toEqual({ profile: { name: 'Ada' }, meta: { internal: { n: 1 } }, updatedAt });
      expect(input).toEqual(original);
    });

    it('omits parents that stripping emptied, at any depth', () => {
      expect(convert({
        profile: { email: 'new@example.com' }, meta: { internal: { flag: true } }, a: { b: { c: 1 } },
      })).toStrictEqual({ updatedAt });
    });

    it('keeps explicitly empty objects', () => {
      expect(convert({ profile: {}, meta: { internal: {} } }))
        .toStrictEqual({ profile: {}, meta: { internal: {} }, updatedAt });
    });

    it('strips flat and mixed dot-notation keys', () => {
      expect(convert({
        'profile.email': 'x', 'profile.name': 'Ada', 'a.b': { c: 1, d: 2 }, meta: { 'internal.flag': true },
      })).toStrictEqual({ 'profile.name': 'Ada', 'a.b': { d: 2 }, updatedAt });
    });

    it('strips non-map replacements of immutable and ignored ancestors', () => {
      const values = {
        profile: [{ email: 'x' }],
        a: { b: new Date(0) },
        meta: { internal: increment(1) },
        bytes: new Uint8Array([1]),
        at: { seconds: 1, nanoseconds: 0, toDate: () => new Date(1000), toMillis: () => 1000 },
      };
      const output = convert(values);

      expect(output).not.toHaveProperty('profile');
      expect(output).not.toHaveProperty('a');
      expect(output).not.toHaveProperty('meta');
      expect(output.bytes).toBe(values.bytes);
      expect(output.at).toBe(values.at);
    });
  });

  describe('update', () => {
    const updatedAt = serverTimestamp();

    it('strips whole-map replacements of immutable and ignored ancestors while keeping dot-notation siblings', () => {
      const input = {
        profile: { email: 'new@example.com', name: 'Ada' },
        meta: { internal: { flag: true, n: 1 } },
      };
      const original = structuredClone(input);

      expect(pipeline.toFirestoreUpdate(input, updateContext)).toEqual({
        updatedAt,
      });
      expect(input).toEqual(original);
      expect(pipeline.toFirestoreUpdate({ 'profile.email': 'x', 'profile.name': 'Ada', 'meta.internal.flag': true, 'meta.internal.n': 1 }, updateContext))
        .toStrictEqual({ 'profile.name': 'Ada', 'meta.internal.n': 1, updatedAt });
    });

    it('strips empty map, deleteField(), and non-map replacements of immutable and ignored ancestors', () => {
      expect(pipeline.toFirestoreUpdate({ profile: {}, 'a.b': { d: 2 }, meta: { internal: {} } }, updateContext))
        .toStrictEqual({ updatedAt });
      expect(pipeline.toFirestoreUpdate({ profile: deleteField(), 'a.b': deleteField(), meta: deleteField() }, updateContext))
        .toStrictEqual({ updatedAt });
      expect(pipeline.toFirestoreUpdate({ profile: [{ email: 'x' }], a: new Date(0), meta: { internal: increment(1) } }, updateContext))
        .toStrictEqual({ updatedAt });
      expect(pipeline.toFirestoreUpdate({ profile: 'scalar', a: null, meta: 'scalar' }, updateContext))
        .toStrictEqual({ updatedAt });
    });
  });
});

describe('schema transforms alongside FieldValue sentinels', () => {
  it.each([
    {
      vendor: 'Zod v4',
      base: z.object({
        name: z.string().trim(),
        role: z.string().default('member'),
        views: z.number(),
        tags: z.array(z.string()),
        publishedAt: timestampSchema().optional(),
      }),
    },
    {
      vendor: 'Valibot',
      base: v.object({
        name: v.pipe(v.string(), v.trim()),
        role: v.optional(v.string(), 'member'),
        views: v.number(),
        tags: v.array(v.string()),
        publishedAt: v.optional(v.custom<object>(
          value => typeof value === 'object' && value !== null && 'toMillis' in value,
        )),
      }),
    },
  ])('applies transforms and restores the original sentinels with $vendor', ({ base }) => {
    const pipeline = createConverterPipeline({ schemas: { base }, timestamps: { enabled: false } });
    const sentinels = { views: increment(1), tags: arrayUnion('ts'), publishedAt: serverTimestamp() };
    const input = { name: '  Ada  ', ...sentinels };

    for (const output of [
      pipeline.toFirestoreCreate(input, { mode: 'create' }),
      pipeline.toFirestoreSet(input, setContext),
    ]) {
      expect(output).toEqual({ ...sentinels, name: 'Ada', role: 'member' });
      expect(output.views).toBe(sentinels.views);
      expect(output.tags).toBe(sentinels.tags);
      expect(output.publishedAt).toBe(sentinels.publishedAt);
    }
    expect(input.name).toBe('  Ada  ');
    expect(() => pipeline.toFirestoreCreate({ ...input, name: 123 }, createContext)).toThrow(SchemaValidationError);
  });

  const create = (base: z.ZodType, data: Record<string, unknown>) =>
    createConverterPipeline({ schemas: { base }, timestamps: { enabled: false } })
      .toFirestoreCreate(data, { mode: 'create' });
  const name = z.string().trim();

  it.each([
    { label: 'a negative increment on a nonnegative field', field: z.number().nonnegative(), value: increment(-1) },
    { label: 'serverTimestamp on a Date field', field: z.date(), value: serverTimestamp() },
    { label: 'arrayRemove', field: z.array(z.string()), value: arrayRemove('old') },
    { label: 'a sentinel the schema accepts', field: withFieldValueSchema(z.number()), value: increment(1) },
  ])('keeps transforms with $label', ({ field, value }) => {
    const output = create(z.object({ name, nested: z.object({ field }) }), { name: ' Ada ', nested: { field: value } });

    expect(output).toEqual({ name: 'Ada', nested: { field: value } });
    expect((output.nested as { field: unknown }).field).toBe(value);
  });

  it('throws when no placeholder satisfies the schema', () => {
    const input = { name: ' Ada ', count: increment(1) };

    expect(() => create(z.object({ name, count: z.number().min(100) }), input)).toThrow(SchemaValidationError);
  });

  it('throws when a refinement fails on placeholder values', () => {
    const base = z.object({ name, used: z.number(), limit: z.number() }).refine(data => data.used <= data.limit);
    const input = { name: ' Ada ', used: increment(5), limit: 1 };

    expect(() => create(base, input)).toThrow(SchemaValidationError);
  });

  it('throws TypeError immediately when deleteField() is inside an array', () => {
    const base = z.object({ tags: z.array(z.string()) });
    expect(() => create(base, { tags: ['a', deleteField()] })).toThrow(TypeError);
  });

  it('supports toFirestoreRestore with migrate and validate options', () => {
    const p = createConverterPipeline({
      schemas: { base: z.object({ name: z.string().trim().min(1) }) },
      schemaVersion: 2,
      timestamps: false,
      migrations: [{ toVersion: 2, ops: [{ op: 'rename', from: 'oldName', to: 'name' }] }],
    });
    expect(p.toFirestoreRestore({ oldName: '  Ada  ', archivedAt: 'old' }, createContext, {
      migrate: true,
      validate: true,
    })).toEqual({ name: 'Ada', schemaVersion: 2 });
    expect(() => p.toFirestoreRestore({ name: '   ', archivedAt: 'old' }, createContext, {
      validate: true,
    })).toThrow(SchemaValidationError);
  });
});

describe('Round 2 pipeline & sentinel regressions', () => {
  it('forces deletedAtField to null on restore when softDelete is enabled', () => {
    const p = createConverterPipeline({ softDelete: true, timestamps: false });
    expect(p.toFirestoreRestore({ name: 'Ada', deletedAt: new Date(0), archivedAt: new Date(1) }, createContext))
      .toEqual({ name: 'Ada', archivedAt: new Date(1), deletedAt: null });

    const custom = createConverterPipeline({ softDelete: { field: 'removedAt' }, timestamps: false });
    expect(custom.toFirestoreRestore({ name: 'Ada', removedAt: new Date(0) }, createContext))
      .toEqual({ name: 'Ada', removedAt: null });
  });

  it('preserves future schemaVersion on restore with migrate: true and preserves original version with migrate: false, validate: true', () => {
    const stripping = z.object({ name: z.string().trim() });
    const p = createConverterPipeline({
      schemas: { base: stripping },
      schemaVersion: 2,
      onFutureVersion: 'passthrough',
      timestamps: false,
    });
    expect(p.toFirestoreRestore({ name: '  Ada  ', schemaVersion: 5 }, createContext, { migrate: true, validate: true }))
      .toEqual({ name: 'Ada', schemaVersion: 5 });
    expect(p.toFirestoreRestore({ name: '  Ada  ', schemaVersion: 2 }, createContext, { migrate: false, validate: true }))
      .toEqual({ name: 'Ada', schemaVersion: 2 });
    expect(p.toFirestoreRestore({ name: '  Ada  ', schemaVersion: 1 }, createContext, { migrate: false, validate: true }))
      .toEqual({ name: 'Ada', schemaVersion: 1 });
    expect(p.toFirestoreRestore({ name: '  Ada  ', schemaVersion: undefined }, createContext, { migrate: false, validate: true }))
      .toEqual({ name: 'Ada' });

    const ro = createConverterPipeline({
      schemas: { base: stripping },
      schemaVersion: 2,
      onFutureVersion: 'readonly',
      timestamps: false,
    });
    expect(ro.toFirestoreRestore({ name: '  Ada  ', schemaVersion: 4 }, createContext, { migrate: true, validate: true }))
      .toEqual({ name: 'Ada', schemaVersion: 4 });
  });

  it('deletionStamp prefers schema output and never falls back to deleteField() or arbitrary values', () => {
    const stripping = z.object({ name: z.string() });
    const p = createConverterPipeline({ schemas: { base: stripping }, softDelete: true, timestamps: false });
    const date = new Date(1000);
    const ts = { seconds: 1, nanoseconds: 0, toDate: () => date, toMillis: () => 1000 };
    const st = serverTimestamp();

    expect(p.toFirestoreCreate({ name: 'a', deletedAt: date }, createContext).deletedAt).toBe(date);
    expect(p.toFirestoreCreate({ name: 'a', deletedAt: ts }, createContext).deletedAt).toBe(ts);
    expect(p.toFirestoreCreate({ name: 'a', deletedAt: st }, createContext).deletedAt).toBe(st);
    expect(p.toFirestoreCreate({ name: 'a', deletedAt: null }, createContext).deletedAt).toBeNull();
    expect(p.toFirestoreCreate({ name: 'a', deletedAt: deleteField() }, createContext).deletedAt).toBeNull();
    expect(p.toFirestoreCreate({ name: 'a', deletedAt: 'corrupt' }, createContext).deletedAt).toBeNull();
    expect(p.toFirestoreCreate({ name: 'a', deletedAt: increment(1) }, createContext).deletedAt).toBeNull();
    expect(p.toFirestoreSet({ name: 'a', deletedAt: 'corrupt' }, setContext).deletedAt).toBeNull();

    const keeps = z.object({ name: z.string(), deletedAt: z.string().transform(() => 'schema-marker') });
    const pKeeps = createConverterPipeline({ schemas: { base: keeps }, softDelete: true, timestamps: false });
    expect(pKeeps.toFirestoreCreate({ name: 'a', deletedAt: 'input' }, createContext).deletedAt).toBe('schema-marker');
  });

  it('rejects non-finite increment() operands unconditionally even with z.any() or passthrough schemas', () => {
    for (const schema of [z.any(), z.object({ count: z.any() }).passthrough()]) {
      const p = createConverterPipeline({ schemas: { base: schema }, timestamps: false });
      for (const bad of [NaN, Infinity, -Infinity]) {
        expect(() => p.toFirestoreCreate({ count: increment(bad) }, createContext)).toThrow(SchemaValidationError);
        expect(() => p.toFirestoreSet({ count: increment(bad) }, setContext)).toThrow(SchemaValidationError);
      }
    }
  });

  it('rejects invalid nested sentinels inside arrayUnion()/arrayRemove() on create and set', () => {
    const p = createConverterPipeline({ schemas: { base: z.any() }, timestamps: false });
    expect(() => p.toFirestoreCreate({ tags: arrayUnion(deleteField()) }, createContext)).toThrow(SchemaValidationError);
    expect(() => p.toFirestoreCreate({ tags: arrayUnion(increment(NaN)) }, createContext)).toThrow(SchemaValidationError);
    expect(() => p.toFirestoreCreate({ tags: arrayUnion({ nested: serverTimestamp() }) }, createContext)).toThrow(SchemaValidationError);
    expect(() => p.toFirestoreCreate({ tags: arrayRemove(arrayUnion('a')) }, createContext)).toThrow(SchemaValidationError);
    expect(() => p.toFirestoreSet({ tags: arrayRemove({ deep: [deleteField()] }) }, setContext)).toThrow(SchemaValidationError);
  });

  it('applies nested arrayRemove() per-element and empty-array fallbacks identically to top-level in validateWrite', () => {
    const schema = z.object({
      name: z.string().trim(),
      limited: z.array(z.string()).max(1),
      nonEmpty: z.array(z.string()).min(1, '최소 1개'),
    });
    const p = createConverterPipeline({ schemas: { base: schema }, timestamps: false });
    const rem = arrayRemove('a', 'b');
    const emptyRem = arrayRemove();
    const out = p.toFirestoreCreate({ name: '  Ada  ', limited: rem, nonEmpty: emptyRem }, createContext);
    expect(out.name).toBe('Ada');
    expect(out.limited).toBe(rem);
    expect(out.nonEmpty).toBe(emptyRem);

    expect(() => p.toFirestoreCreate({ name: 'Ada', limited: arrayRemove('a', 123 as never), nonEmpty: ['x'] }, createContext))
      .toThrow(SchemaValidationError);

    const strSchema = z.object({ label: z.string().min(1, '최소 1개') });
    const pStr = createConverterPipeline({ schemas: { base: strSchema }, timestamps: false });
    expect(() => pStr.toFirestoreCreate({ label: arrayRemove() }, createContext)).toThrow(SchemaValidationError);
  });

  it('supports dot-notation keys in applyReadTransforms without mutating input', () => {
    const p = createConverterPipeline({
      timestamps: false,
      transforms: {
        'profile.email': { read: (v: string) => v.trim().toLowerCase() },
      },
    });
    const input = { profile: { email: '  ADA@Example.COM  ', name: 'Ada' } };
    expect(p.fromFirestoreGet(input, readContext)).toEqual({
      id: 'new',
      profile: { email: 'ada@example.com', name: 'Ada' },
    });
    expect(input.profile.email).toBe('  ADA@Example.COM  ');
    expect(p.fromFirestoreGet({ profile: 'not-an-object' }, readContext)).toEqual({
      id: 'new',
      profile: 'not-an-object',
    });
  });

  it('preserves Object.freeze() in fromFirestoreGet when onFutureVersion is readonly', () => {
    const p = createConverterPipeline({
      schemas: { base: z.object({ name: z.string() }) },
      schemaVersion: 2,
      onFutureVersion: 'readonly',
      timestamps: false,
    });
    const frozen = p.fromFirestoreGet({ name: 'Ada', schemaVersion: 3 }, readContext);
    expect(frozen).toEqual({ id: 'new', name: 'Ada', schemaVersion: 3 });
    expect(Object.isFrozen(frozen)).toBe(true);

    const frozenUnvalidated = p.fromFirestoreGet({ name: 'Ada', schemaVersion: 3 }, readContext, { validate: false });
    expect(frozenUnvalidated).toEqual({ id: 'new', name: 'Ada', schemaVersion: 3 });
    expect(Object.isFrozen(frozenUnvalidated)).toBe(true);

    const normal = p.fromFirestoreGet({ name: 'Ada', schemaVersion: 2 }, readContext);
    expect(Object.isFrozen(normal)).toBe(false);
  });

  it('preserves Buffer and TimestampLike identity in copyForValidation alongside sentinels', () => {
    const buf = Buffer.from([1, 2, 3]);
    const ts = { seconds: 10, nanoseconds: 0, toDate: () => new Date(10_000), toMillis: () => 10_000 };
    const p = createConverterPipeline({
      schemas: { base: z.object({ buf: z.any(), ts: z.any(), n: z.number() }) },
      timestamps: false,
    });
    const out = p.toFirestoreCreate({ buf, ts, n: increment(1) }, createContext);
    expect(Buffer.isBuffer(out.buf)).toBe(true);
    expect(out.buf).not.toBe(buf);
    expect(out.ts).toBe(ts);
  });

  it('checks immutability after writeFilters when onImmutableUpdate is error and checks path conflicts before transforms', () => {
    const p = createConverterPipeline({
      immutableFields: ['owner'],
      onImmutableUpdate: 'error',
      timestamps: false,
      writeFilters: [data => ({ ...data, owner: 'injected' })],
    });
    expect(() => p.toFirestoreUpdate({ name: 'Ada' }, updateContext)).toThrow(TypeError);

    const transformSpy = vi.fn((v: number) => v + 1);
    const p2 = createConverterPipeline({
      timestamps: false,
      transforms: { 'a.b': { write: transformSpy } },
    });
    expect(() => p2.toFirestoreUpdate({ a: { b: 1 }, 'a.b': 2 }, updateContext)).toThrow(TypeError);
    expect(transformSpy).not.toHaveBeenCalled();
  });
});

describe('Round 3 pipeline & sentinel regressions', () => {
  it('P0: validates full schema (trim, strip, refine) with empty arrayUnion()/arrayRemove() on tuples and constrained arrays', () => {
    const tupleSchema = z.object({
      pair: z.tuple([z.string(), z.number()]),
      title: z.string().trim(),
      start: z.number(),
      end: z.number(),
    }).refine(d => d.start < d.end, 'start must be less than end');
    const tp = createConverterPipeline({ schemas: { base: tupleSchema }, timestamps: false });
    const emptyUnion = arrayUnion();

    expect(() => tp.toFirestoreCreate(
      { pair: emptyUnion, title: '  bad  ', start: 100, end: 1, extraSecret: 'nope' },
      createContext,
    )).toThrow(SchemaValidationError);

    const okTuple = tp.toFirestoreCreate(
      { pair: emptyUnion, title: '  good  ', start: 1, end: 100, extraSecret: 'nope' },
      { mode: 'create' },
    );
    expect(okTuple).toEqual({ pair: emptyUnion, title: 'good', start: 1, end: 100 });
    expect(okTuple.pair).toBe(emptyUnion);
    expect(okTuple).not.toHaveProperty('extraSecret');

    const constrainedSchema = z.object({
      nonEmpty: z.array(z.string().min(1)).min(1),
      emails: z.array(z.string().email()).min(1),
      urls: z.array(z.string().url()).min(1),
      uuids: z.array(z.string().uuid()).min(1),
      roles: z.array(z.enum(['admin', 'user'])).min(1),
      items: z.array(z.object({ id: z.string() })).min(1),
      title: z.string().trim(),
    });
    const cp = createConverterPipeline({ schemas: { base: constrainedSchema }, timestamps: false });
    const u = arrayUnion();
    const r = arrayRemove();
    const out = cp.toFirestoreCreate({
      nonEmpty: u, emails: r, urls: u, uuids: r, roles: u, items: r, title: '  hi  ', extra: 1,
    }, { mode: 'create' });
    expect(out).toEqual({
      nonEmpty: u, emails: r, urls: u, uuids: r, roles: u, items: r, title: 'hi',
    });
    expect(out).not.toHaveProperty('extra');

    const vSchema = v.object({
      emails: v.pipe(v.array(v.pipe(v.string(), v.email())), v.minLength(1)),
      pair: v.tuple([v.string(), v.number()]),
      title: v.pipe(v.string(), v.trim()),
    });
    const vp = createConverterPipeline({ schemas: { base: vSchema }, timestamps: false });
    expect(vp.toFirestoreCreate({ emails: u, pair: r, title: '  val  ', extra: true }, { mode: 'create' }))
      .toEqual({ emails: u, pair: r, title: 'val' });
  });

  it('P0: throws SchemaValidationError instead of bypassing validation when no replacement satisfies empty arrayUnion()', () => {
    const schema = z.object({
      codes: z.array(z.string().refine(() => false, 'unsatisfiable')).min(1),
      title: z.string().trim(),
      start: z.number(),
      end: z.number(),
    }).refine(d => d.start < d.end);
    const p = createConverterPipeline({ schemas: { base: schema }, timestamps: false });
    expect(() => p.toFirestoreCreate({ codes: arrayUnion(), title: '  x  ', start: 1, end: 2 }, createContext))
      .toThrow(SchemaValidationError);
    expect(() => p.toFirestoreCreate({ codes: arrayRemove(), title: '  x  ', start: 10, end: 1 }, createContext))
      .toThrow(SchemaValidationError);
  });

  it('P1: preserves schemaVersion in toFirestoreRestore when schemaVersion option is undefined with migrate + validate', () => {
    const p = createConverterPipeline({
      schemas: { base: z.object({ name: z.string().trim() }) },
      migrations: [{ toVersion: 2, ops: [{ op: 'rename', from: 'oldName', to: 'name' }] }],
      timestamps: false,
    });
    expect(p.toFirestoreRestore({ oldName: '  Ada  ', schemaVersion: 1 }, createContext, {
      migrate: true,
      validate: true,
    })).toEqual({ name: 'Ada', schemaVersion: 1 });
  });

  it('P1: preserves createdAt, parentalId, and unknown future fields in toFirestoreRestore({ validate: true })', () => {
    const createdAt = new Date('2025-01-01T00:00:00Z');
    const p = createConverterPipeline({
      schemas: { base: z.object({ name: z.string().trim() }) },
      schemaVersion: 2,
      onFutureVersion: 'readonly',
      timestamps: { createdAtField: 'createdAt', updatedAtField: 'updatedAt', archivedAtField: 'archivedAt' },
    });
    const restored = p.toFirestoreRestore(
      {
        name: '  Ada  ',
        createdAt,
        parentalId: 'parent-1',
        schemaVersion: 5,
        futureField: 'v99-data',
        archivedAt: new Date(0),
      },
      createContext,
      { migrate: true, validate: true },
    );
    expect(restored).toEqual({
      name: 'Ada',
      createdAt,
      parentalId: 'parent-1',
      schemaVersion: 5,
      futureField: 'v99-data',
      updatedAt: serverTimestamp(),
    });

    const passthrough = createConverterPipeline({
      schemas: { base: z.object({ name: z.string().trim() }) },
      schemaVersion: 2,
      onFutureVersion: 'passthrough',
      timestamps: false,
    });
    expect(passthrough.toFirestoreRestore(
      { name: '  Ada  ', createdAt, parentalId: 'p1', schemaVersion: 4, futureField: 'keep-me' },
      createContext,
      { migrate: true, validate: true },
    )).toEqual({
      name: 'Ada',
      createdAt,
      parentalId: 'p1',
      schemaVersion: 4,
      futureField: 'keep-me',
    });
  });

  it('P1: aligns direct toFirestoreSet mergeFields immutable-ancestor filtering before validateTouched', () => {
    const p = createConverterPipeline({
      immutableFields: ['profile.role'],
      fieldSchemas: { title: z.string().trim(), 'profile.bio': z.string().trim() },
      unknownUpdatePath: 'error',
      timestamps: false,
    });
    expect(p.toFirestoreSet(
      { title: '  new  ', profile: { bio: 'x' } },
      setContext,
      { mergeFields: ['title', 'profile'] },
    )).toEqual({ title: 'new' });
    expect(p.toFirestoreSet(
      { profile: { bio: '  hi  ' } },
      setContext,
      { mergeFields: ['profile.bio'] },
    )).toEqual({ profile: { bio: 'hi' } });
    expect(p.toFirestoreSet(
      { profile: { bio: 'x' } },
      setContext,
      { mergeFields: ['profile'] },
    )).toEqual({});
  });

  it('P2: runs post-filter immutability and path-conflict checks even for in-place mutating hooks', () => {
    const pImm = createConverterPipeline({
      immutableFields: ['owner'],
      onImmutableUpdate: 'error',
      timestamps: false,
      hooks: {
        beforeUpdate: data => {
          data.owner = 'injected-in-place';
          return data;
        },
      },
    });
    expect(() => pImm.toFirestoreUpdate({ name: 'Ada' }, updateContext)).toThrow(TypeError);

    const pConflict = createConverterPipeline({
      timestamps: false,
      hooks: {
        beforeUpdate: data => {
          data['a.b'] = 2;
          return data;
        },
      },
    });
    expect(() => pConflict.toFirestoreUpdate({ a: { b: 1 } }, updateContext)).toThrow(TypeError);
  });

  it('P2: validates createdAtField, updatedAtField, archivedAtField, and parentalIdField', () => {
    for (const bad of ['', ' ', 'a.b', '__proto__', 'constructor', 'prototype']) {
      expect(() => createConverterPipeline({ timestamps: { createdAtField: bad } })).toThrow(RangeError);
      expect(() => createConverterPipeline({ timestamps: { updatedAtField: bad } })).toThrow(RangeError);
      expect(() => createConverterPipeline({ timestamps: { archivedAtField: bad } })).toThrow(RangeError);
      expect(() => createConverterPipeline({ parentalIdField: bad })).toThrow(RangeError);
    }
  });

  it('P2: deep-freezes (cycle-safe, Buffer-safe) and preserves unknown future fields in fromFirestoreGet', () => {
    const p = createConverterPipeline({
      schemas: { base: z.object({ name: z.string() }) },
      schemaVersion: 2,
      onFutureVersion: 'readonly',
      timestamps: false,
    });
    const input = {
      name: 'Ada',
      schemaVersion: 3,
      futureField: 'v3-only',
      nested: { arr: [{ k: 1 }] },
      bin: Buffer.from([1, 2]),
    };
    const out = p.fromFirestoreGet(input, readContext);
    expect(out).toEqual({
      id: 'new',
      name: 'Ada',
      schemaVersion: 3,
      futureField: 'v3-only',
      nested: { arr: [{ k: 1 }] },
      bin: input.bin,
    });
    expect(Object.isFrozen(out)).toBe(true);
    expect(Object.isFrozen(out.nested)).toBe(true);
    expect(Object.isFrozen((out.nested as { arr: unknown[] }).arr)).toBe(true);
    expect(Object.isFrozen((out.nested as { arr: unknown[] }).arr[0])).toBe(true);
    expect(Object.isFrozen(input.nested)).toBe(false);

    const cyclic: Record<string, unknown> = { name: 'Loop', schemaVersion: 3 };
    cyclic.self = cyclic;
    const outCyclic = p.fromFirestoreGet(cyclic, readContext, { validate: false });
    expect(Object.isFrozen(outCyclic)).toBe(true);
    expect(Object.isFrozen(outCyclic.self)).toBe(true);
    expect((outCyclic.self as Record<string, unknown>).self).toBe(outCyclic.self);
  });

  it('P2: allows negative float increment() on non-negative float schemas while rejecting int() schemas', () => {
    const floatPipeline = createConverterPipeline({
      schemas: { base: z.object({ balance: z.number().min(0) }) },
      timestamps: false,
    });
    const dec = increment(-0.5);
    expect(floatPipeline.toFirestoreCreate({ balance: dec }, createContext).balance).toBe(dec);

    const intPipeline = createConverterPipeline({
      schemas: { base: z.object({ count: z.number().int().min(0) }) },
      timestamps: false,
    });
    expect(() => intPipeline.toFirestoreCreate({ count: increment(-0.5) }, createContext)).toThrow(SchemaValidationError);
    expect(() => intPipeline.toFirestoreCreate({ count: increment(0.5) }, createContext)).toThrow(SchemaValidationError);
  });
});

describe('Round 4 pipeline & sentinel regressions', () => {
  it('P0: fromFirestoreGet preserves schemaVersion on future-version docs for passthrough and readonly', () => {
    for (const onFutureVersion of ['passthrough', 'readonly'] as const) {
      const p = createConverterPipeline({
        schemas: { base: z.object({ name: z.string() }) },
        schemaVersion: 2,
        onFutureVersion,
        timestamps: false,
      });
      const out = p.fromFirestoreGet({ name: 'Ada', schemaVersion: 5, futureField: 'keep' }, readContext);
      expect(out).toEqual({ id: 'new', name: 'Ada', schemaVersion: 5, futureField: 'keep' });
      expect(Object.isFrozen(out)).toBe(onFutureVersion === 'readonly');
    }
  });

  it('P1: applyReadTransforms preserves nested dotted transforms when parent key runs later', () => {
    const p = createConverterPipeline({
      timestamps: false,
      transforms: {
        'a.b': { read: (val: number) => val * 10 },
        a: { read: (val: { b: number }) => ({ ...val, seen: val.b }) },
      },
    });
    expect(p.fromFirestoreGet({ a: { b: 2 } }, readContext)).toEqual({
      id: 'new',
      a: { b: 20, seen: 20 },
    });
  });

  it('P2: toFirestoreRestore clears deletedAt to null before validateWrite()', () => {
    const p = createConverterPipeline({
      schemas: { base: z.object({ name: z.string(), deletedAt: z.null().optional() }) },
      softDelete: true,
      timestamps: false,
    });
    const out = p.toFirestoreRestore(
      { name: 'Ada', deletedAt: new Date('2025-01-01T00:00:00Z'), archivedAt: new Date('2025-01-02T00:00:00Z') },
      createContext,
      { validate: true },
    );
    expect(out).toEqual({ name: 'Ada', deletedAt: null });
  });

  it('P2: rejects colliding metadata field names when both are enabled', () => {
    expect(() => createConverterPipeline({
      softDelete: { field: 'updatedAt' },
      timestamps: true,
    })).toThrow(RangeError);
    expect(() => createConverterPipeline({
      timestamps: { createdAtField: 'same', updatedAtField: 'same' },
    })).toThrow(RangeError);
    expect(() => createConverterPipeline({
      timestamps: { archivedAtField: 'rev' },
      schemaVersion: 2,
      versionField: 'rev',
    })).toThrow(RangeError);
    expect(() => createConverterPipeline({
      parentalIdField: 'updatedAt',
      timestamps: true,
    })).toThrow(RangeError);
    // Disabled timestamps/softDelete/parentalIdField should not collide.
    expect(() => createConverterPipeline({
      timestamps: false,
      softDelete: { field: 'updatedAt' },
      parentalIdField: false,
    })).not.toThrow();
  });

  it('P1: aligns sentinelIssues() and validateWrite() on empty arrayUnion()/arrayRemove() with regex and exclusive bounds', () => {
    const regexSchema = z.object({
      codes: z.array(z.object({ code: z.string().regex(/^TAG_\d+$/) })).min(1),
      tags: z.array(z.string().regex(/^[A-Z]{3}$/)).min(1),
    });
    const p = createConverterPipeline({ schemas: { base: regexSchema }, timestamps: false });
    const u = arrayUnion();
    const r = arrayRemove();
    expect(p.toFirestoreCreate({ codes: u, tags: r }, createContext)).toMatchObject({ codes: u, tags: r });

    const valibotExclusive = v.object({
      ratios: v.pipe(v.array(v.pipe(v.number(), v.gtValue(0), v.ltValue(1))), v.minLength(1)),
    });
    const vp = createConverterPipeline({ schemas: { base: valibotExclusive }, timestamps: false });
    expect(vp.toFirestoreCreate({ ratios: u }, createContext)).toMatchObject({ ratios: u });

    const zodExclusive = z.object({
      ratios: z.array(z.number().gt(0).lt(1)).min(1),
      ints: z.array(z.number().int().gt(0).lt(5)).min(1),
    });
    const zp = createConverterPipeline({ schemas: { base: zodExclusive }, timestamps: false });
    expect(zp.toFirestoreCreate({ ratios: u, ints: r }, createContext)).toMatchObject({ ratios: u, ints: r });

    // Unsatisfiable element schema must be rejected consistently by both validateWrite and fieldSchemas (sentinelIssues).
    const unsatArray = z.array(z.string().refine(() => false, 'nope')).min(1);
    const fullUnsat = createConverterPipeline({ schemas: { base: z.object({ items: unsatArray }) }, timestamps: false });
    const partialUnsat = createConverterPipeline({ fieldSchemas: { items: unsatArray }, timestamps: false });
    expect(() => fullUnsat.toFirestoreCreate({ items: arrayUnion() }, createContext)).toThrow(SchemaValidationError);
    expect(() => partialUnsat.toFirestoreUpdate({ items: arrayUnion() }, updateContext)).toThrow(SchemaValidationError);
  });
});
