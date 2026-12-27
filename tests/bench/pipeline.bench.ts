import { describe, test } from 'vitest';
import { z } from 'zod';
import { createConverterPipeline, increment, serverTimestamp } from '../../src';

const userSchema = z.object({
  name: z.string(),
  email: z.string().email(),
  age: z.number().int().min(0),
  score: z.number(),
  role: z.enum(['member', 'admin']),
  tags: z.array(z.string()),
  profile: z.object({
    bio: z.string(),
    active: z.boolean(),
  }),
});

const getSchema = userSchema.extend({
  id: z.string(),
});

const flatPipeline = createConverterPipeline({
  schemas: { base: userSchema, get: getSchema, set: userSchema },
  immutableFields: ['id', 'createdAt'],
});

const nestedPipeline = createConverterPipeline({
  schemas: { base: userSchema, get: getSchema, set: userSchema },
  immutableFields: ['id', 'createdAt', 'meta.internal', 'meta.audit.createdBy'],
});

const updatePayload = {
  name: 'Ada Lovelace',
  score: 42,
  role: 'admin',
  meta: {
    display: 'Ada',
    internal: 'secret',
    audit: { createdBy: 'system', updatedBy: 'admin' },
  },
};

const plainCreatePayload = {
  name: 'Ada Lovelace',
  email: 'ada@example.com',
  age: 36,
  score: 100,
  role: 'admin' as const,
  tags: ['math', 'computing'],
  profile: { bio: 'First programmer', active: true },
};

const sentinelCreatePayload = {
  ...plainCreatePayload,
  score: increment(10),
  updatedAt: serverTimestamp(),
};

const readDocData = {
  name: 'Ada Lovelace',
  email: 'ada@example.com',
  age: 36,
  score: 100,
  role: 'admin',
  tags: ['math', 'computing'],
  profile: { bio: 'First programmer', active: true },
};

const readContext = { id: 'user-1', path: 'users/user-1' };
const writeContext = { id: 'user-1', path: 'users/user-1', mode: 'create' as const };
const updateContext = { id: 'user-1', path: 'users/user-1', mode: 'update' as const };

describe('ConverterPipeline benchmarks', () => {
  test('toFirestoreUpdate: flat vs nested exclusions', async ({ bench }) => {
    await bench.compare(
      bench('flat exclusions (zero-copy fast path)', () => {
        flatPipeline.toFirestoreUpdate(updatePayload, updateContext);
      }),
      bench('nested exclusions (recursive strip)', () => {
        nestedPipeline.toFirestoreUpdate(updatePayload, updateContext);
      }),
    );
  });

  test('toFirestoreCreate: plain vs FieldValueSentinel', async ({ bench }) => {
    await bench.compare(
      bench('plain object (zero-copy validation path)', () => {
        flatPipeline.toFirestoreCreate(plainCreatePayload, writeContext);
      }),
      bench('object with FieldValueSentinel (sentinel copy/restore)', () => {
        flatPipeline.toFirestoreCreate(sentinelCreatePayload, writeContext);
      }),
    );
  });

  test('fromFirestoreGet: validate true vs false', async ({ bench }) => {
    await bench.compare(
      bench('validate: true (Zod v4 schema)', () => {
        flatPipeline.fromFirestoreGet(readDocData, readContext, { validate: true });
      }),
      bench('validate: false (skip schema validation)', () => {
        flatPipeline.fromFirestoreGet(readDocData, readContext, { validate: false });
      }),
    );
  });
});
