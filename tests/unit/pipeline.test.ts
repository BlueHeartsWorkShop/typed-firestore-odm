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
    expect(disabled.toFirestoreRestore({ archivedAt: true, title: 'note' }, createContext)).toEqual({ title: 'note' });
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
    { mode: 'create', convert: () => pipeline.toFirestoreCreate(transforms, createContext) },
    { mode: 'overwrite', convert: () => pipeline.toFirestoreSet(transforms, setContext) },
    { mode: 'merge', convert: () => pipeline.toFirestoreSet(transforms, setContext, { merge: true }) },
    { mode: 'update', convert: () => pipeline.toFirestoreUpdate(transforms, updateContext) },
    { mode: 'archive', convert: () => pipeline.toFirestoreArchive(transforms, archiveContext) },
    { mode: 'restore', convert: () => pipeline.toFirestoreRestore(transforms, createContext) },
  ])('preserves the sentinel objects in $mode', ({ convert }) => {
    const output = convert();
    for (const [key, sentinel] of Object.entries(transforms)) expect(output[key]).toBe(sentinel);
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

  it('reinstates a nested sentinel on successful schema transformation', () => {
    const base = z.object({ audit: z.object({ count: z.unknown(), label: z.string().trim() }) })
      .transform(({ audit }) => ({ audit: { label: audit.label } }));
    const pipeline = createConverterPipeline({ schemas: { base } });
    const count = increment(2);

    const output = pipeline.toFirestoreCreate({ audit: { count, label: ' note ' } }, createContext);
    expect(output.audit).toEqual({ count, label: 'note' });
    expect((output.audit as { count: unknown }).count).toBe(count);
  });
});

describe('nested protected fields', () => {
  const pipeline = createConverterPipeline({
    immutableFields: ['profile.email', 'a.b.c'],
    ignoreAttributesAtUpdate: ['meta.internal.flag'],
  });

  describe.each([
    { mode: 'update', convert: (data: Record<string, unknown>) => pipeline.toFirestoreUpdate(data, updateContext) },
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

    it('does not recurse into non-map values', () => {
      const values = {
        profile: [{ email: 'x' }],
        a: { b: new Date(0) },
        meta: { internal: increment(1) },
        bytes: new Uint8Array([1]),
        at: { seconds: 1, nanoseconds: 0, toDate: () => new Date(1000), toMillis: () => 1000 },
      };
      const output = convert(values);

      expect(output.profile).toBe(values.profile);
      expect((output.a as { b: unknown }).b).toBe(values.a.b);
      expect((output.meta as { internal: unknown }).internal).toBe(values.meta.internal);
      expect(output.bytes).toBe(values.bytes);
      expect(output.at).toBe(values.at);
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
    { label: 'deleteField on an optional field', field: z.string().optional(), value: deleteField() },
    { label: 'deleteField on a defaulted field', field: z.string().default('x'), value: deleteField() },
    { label: 'a sentinel the schema accepts', field: withFieldValueSchema(z.number()), value: increment(1) },
  ])('keeps transforms with $label', ({ field, value }) => {
    const output = create(z.object({ name, nested: z.object({ field }) }), { name: ' Ada ', nested: { field: value } });

    expect(output).toEqual({ name: 'Ada', nested: { field: value } });
    expect((output.nested as { field: unknown }).field).toBe(value);
  });

  it('returns the input unchanged when no placeholder satisfies the schema', () => {
    const input = { name: ' Ada ', count: increment(1) };

    expect(create(z.object({ name, count: z.number().min(100) }), input)).toEqual(input);
  });

  it('does not reject a write because a refinement fails on placeholder values', () => {
    const base = z.object({ name, used: z.number(), limit: z.number() }).refine(data => data.used <= data.limit);
    const input = { name: ' Ada ', used: increment(5), limit: 1 };

    expect(create(base, input)).toEqual(input);
  });
});
