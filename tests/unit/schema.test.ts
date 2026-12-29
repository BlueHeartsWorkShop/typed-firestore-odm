import * as v from 'valibot';
import { describe, expect, expectTypeOf, it } from 'vitest';
import { z } from 'zod/v4';
import {
  arrayRemove, arrayUnion, createTypeGuard, defineModel, deleteField, increment,
  MemoryTimestamp, safeValidateSchema, safeValidateSchemaAsync, SchemaValidationError,
  serverTimestamp, validateSchema, validateSchemaAsync,
} from '../../src/index';
import { validateWrite } from '../../src/converters/sentinels';
import {
  createModelSchemas, dateOrTimestampSchema, fieldValueSchema, timestampSchema, withFieldValueSchema,
} from '../../src/zod/index';

describe('Standard Schema with Zod v4', () => {
  const schema = z.object({
    count: z.number({ error: 'Expected a count' }),
    name: z.string().min(1, 'Expected a name').transform(name => name.toUpperCase()),
  });

  it('returns validated output, including transformations', () => {
    const input = { count: 2, name: 'Ada', extra: true };
    const output = { count: 2, name: 'ADA' };

    expect(validateSchema(schema, input)).toEqual(output);
    expect(safeValidateSchema(schema, input)).toEqual({ success: true, value: output });
    expect(input.name).toBe('Ada');
  });

  it('keeps every issue and its path and reports the optional schema name', () => {
    const input = { count: 'two', name: '' };
    const result = safeValidateSchema(schema, input);
    expect(result).toEqual({
      success: false,
      issues: [
        expect.objectContaining({ message: 'Expected a count', path: ['count'] }),
        expect.objectContaining({ message: 'Expected a name', path: ['name'] }),
      ],
    });

    const validate = () => validateSchema(schema, input, { schemaName: 'UsersSet' });
    expect(validate).toThrow(SchemaValidationError);
    expect(validate).toThrow(expect.objectContaining({
      name: 'SchemaValidationError',
      schemaName: 'UsersSet',
      message: 'count: Expected a count; name: Expected a name',
      issues: 'issues' in result ? result.issues : undefined,
    }));
    expect(() => validateSchema(schema, input)).toThrow(expect.objectContaining({ schemaName: undefined }));
  });

  it('includes nested dot paths in SchemaValidationError message', () => {
    const nested = z.object({ profile: z.object({ address: z.object({ zip: z.string() }) }) });
    expect(() => validateSchema(nested, { profile: { address: { zip: 123 } } })).toThrow(
      /profile\.address\.zip:/,
    );
  });

  it('narrows to schema input and uses the model’s distinct base, get and set guards', () => {
    const base = z.strictObject({ count: z.number() });
    const get = base.extend({ id: z.string() });
    const set = z.strictObject({ count: z.string().transform(Number) });
    const isSet = createTypeGuard(set);
    const candidate: unknown = { count: '2' };

    expect(isSet(candidate)).toBe(true);
    if (isSet(candidate)) expectTypeOf(candidate).toEqualTypeOf<{ count: string }>();
    expect(isSet({ count: 2 })).toBe(false);

    const model = defineModel({ name: 'counts', schemas: { base, get, set } });
    expect(model.isBase({ count: 2 })).toBe(true);
    expect(model.isBase(candidate)).toBe(false);
    expect(model.isGet({ id: 'a', count: 2 })).toBe(true);
    expect(model.isGet({ count: 2 })).toBe(false);
    expect(model.isSet(candidate)).toBe(true);
    expect(model.isSet({ count: 2 })).toBe(false);
  });
});

describe('Standard Schema with Valibot', () => {
  const schema = v.object({ count: v.pipe(v.string('Expected text'), v.transform(Number)) });

  it('validates and transforms using Valibot’s own Standard Schema implementation', () => {
    const input = { count: '12', extra: true };

    expect(validateSchema(schema, input)).toEqual({ count: 12 });
    expect(safeValidateSchema(schema, input)).toEqual({ success: true, value: { count: 12 } });
    expect(safeValidateSchema(schema, { count: 12 })).toEqual({
      success: false,
      issues: [expect.objectContaining({ message: 'Expected text', path: [expect.objectContaining({ key: 'count' })] })],
    });
    expect(() => validateSchema(schema, { count: 12 })).toThrow(SchemaValidationError);
  });

  it('narrows the input and falls back to the base schema for model guards', () => {
    const guard = createTypeGuard(schema);
    const input: unknown = { count: '12' };

    expect(guard(input)).toBe(true);
    if (guard(input)) expectTypeOf(input).toEqualTypeOf<{ count: string }>();
    expect(guard({ count: 12 })).toBe(false);
    expect(guard(null)).toBe(false);

    const model = defineModel({ name: 'counts', schemas: { base: schema } });
    expect([model.isBase(input), model.isGet(input), model.isSet(input)]).toEqual([true, true, true]);
    expect([model.isBase({}), model.isGet({}), model.isSet({})]).toEqual([false, false, false]);
  });
});

describe.each([
  {
    vendor: 'Zod v4',
    schema: z.string().refine(async value => value.length >= 2, 'Too short')
      .transform(async value => value.toUpperCase()),
  },
  {
    vendor: 'Valibot',
    schema: v.pipeAsync(v.string(), v.checkAsync(async value => value.length >= 2, 'Too short'),
      v.transformAsync(async value => value.toUpperCase())),
  },
])('async Standard Schema with $vendor', ({ schema }) => {
  it('awaits validation and transformations', async () => {
    await expect(validateSchemaAsync(schema, 'ok')).resolves.toBe('OK');
    await expect(safeValidateSchemaAsync(schema, 'ok')).resolves.toEqual({ success: true, value: 'OK' });
    await expect(safeValidateSchemaAsync(schema, 'x')).resolves.toEqual({
      success: false,
      issues: [expect.objectContaining({ message: 'Too short' })],
    });
    const validation = validateSchemaAsync(schema, 'x', { schemaName: 'AsyncName' });
    await expect(validation).rejects.toBeInstanceOf(SchemaValidationError);
    await expect(validation).rejects.toMatchObject({
      schemaName: 'AsyncName',
      issues: [expect.objectContaining({ message: 'Too short' })],
    });
  });

  it('reports how to validate an async schema when called synchronously', () => {
    const message = 'Schema validation is asynchronous. Use safeValidateSchemaAsync';
    expect(() => validateSchema(schema, 'ok')).toThrow(new Error(message));
    expect(() => safeValidateSchema(schema, 'ok')).toThrow(new Error(message));
  });
});

describe('Round 2 standard-schema regressions', () => {
  it('handles null segments in issue paths without throwing TypeError', () => {
    const err = new SchemaValidationError([{ message: 'bad', path: [null as never, 'field'] }]);
    expect(err.message).toBe('null.field: bad');
  });

  it('attaches a rejection handler to rejected promises returned from sync validation', async () => {
    const rejections: unknown[] = [];
    const onUnhandled = (reason: unknown) => rejections.push(reason);
    process.on('unhandledRejection', onUnhandled);
    try {
      const rejectingSchema = {
        '~standard': {
          version: 1 as const,
          vendor: 'test',
          validate: () => Promise.reject(new Error('async boom')),
        },
      };
      expect(() => safeValidateSchema(rejectingSchema, {})).toThrow(
        'Schema validation is asynchronous. Use safeValidateSchemaAsync',
      );
      await new Promise(resolve => setTimeout(resolve, 10));
      expect(rejections).toEqual([]);
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
  });
});

describe('typed-firestore-odm/zod helpers', () => {
  const timestamp = new MemoryTimestamp(42, 125_000_000);

  it('accepts a timestamp instance and a structural TimestampLike', () => {
    const schema = timestampSchema();
    const timestampLike = {
      seconds: 42,
      nanoseconds: 125_000_000,
      toDate: () => timestamp.toDate(),
      toMillis: () => timestamp.toMillis(),
    };

    expect(schema.parse(timestamp)).toBe(timestamp);
    expect(schema.parse(timestampLike)).toBe(timestampLike);
    for (const invalid of [timestamp.toDate(), null, { ...timestampLike, seconds: '42' },
      { ...timestampLike, toDate: undefined }, { ...timestampLike, isEqual: true }]) {
      expect(schema.safeParse(invalid).success).toBe(false);
    }
  });

  it('accepts both dates and timestamps and rejects invalid dates and strings', () => {
    const schema = dateOrTimestampSchema();
    const date = timestamp.toDate();

    expect(schema.parse(date)).toEqual(date);
    expect(schema.parse(timestamp)).toBe(timestamp);
    expect(schema.safeParse(new Date(NaN)).success).toBe(false);
    expect(schema.safeParse(date.toISOString()).success).toBe(false);
  });

  it.each([serverTimestamp(), increment(2), arrayUnion('a'), arrayRemove('a'), deleteField()])(
    'accepts the $__odmFieldValue sentinel through both helpers',
    sentinel => {
      expect(fieldValueSchema().parse(sentinel)).toBe(sentinel);
      expect(withFieldValueSchema(z.number()).parse(sentinel)).toBe(sentinel);
    },
  );

  it('validates ordinary values with the wrapped schema and rejects malformed sentinels', () => {
    const schema = withFieldValueSchema(z.string().trim().min(1));

    expect(schema.parse(' Ada ')).toBe('Ada');
    for (const invalid of [
      7, '', { __odmFieldValue: 'unknown' }, { __odmFieldValue: 'increment', operand: '1' },
      { __odmFieldValue: 'arrayUnion' }, { __odmFieldValue: 'arrayRemove', elements: 'a' },
    ]) {
      expect(fieldValueSchema().safeParse(invalid).success).toBe(false);
      expect(schema.safeParse(invalid).success).toBe(false);
    }
  });

  it('retains schema identity and omits unset stages', () => {
    const base = z.object({ count: z.number() });
    const get = base.extend({ id: z.string() });
    const set = z.object({ count: z.string().transform(Number) });
    const schemas = createModelSchemas({ base, get, set });

    expect(schemas.base).toBe(base);
    expect(schemas.get).toBe(get);
    expect(schemas.set).toBe(set);
    expectTypeOf(schemas.set).toEqualTypeOf<typeof set | undefined>();
    expect(createModelSchemas({ base, get })).toStrictEqual({ base, get });
    expect(createModelSchemas({ base, set })).toStrictEqual({ base, set });
    expect(createModelSchemas({ base })).toStrictEqual({ base });
  });
});

describe('Round 4 validateWrite root-level sentinels', () => {
  it('accepts valid root-level sentinels and rejects invalid ones', () => {
    const ts = serverTimestamp();
    expect(validateWrite(z.date(), ts, x => x)).toBe(ts);
    const inc = increment(2);
    expect(validateWrite(z.number().int(), inc, x => x)).toBe(inc);
    const union = arrayUnion('a');
    expect(validateWrite(z.array(z.string()), union, x => x)).toBe(union);
    const del = deleteField();
    expect(validateWrite(z.string(), del, x => x)).toBe(del);

    expect(() => validateWrite(z.string(), serverTimestamp(), x => x)).toThrow(SchemaValidationError);
    expect(() => validateWrite(z.number().int(), increment(0.5), x => x)).toThrow(SchemaValidationError);
    expect(() => validateWrite(z.number(), increment(NaN), x => x)).toThrow(SchemaValidationError);
    expect(() => validateWrite(z.array(z.string()), arrayUnion(123 as never), x => x)).toThrow(SchemaValidationError);
  });
});
