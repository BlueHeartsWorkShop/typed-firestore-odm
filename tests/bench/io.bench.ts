import { describe, test } from 'vitest';
import { z } from 'zod';
import { Collection, createMemoryAdapter, defineModel } from '../../src';

const itemSchema = z.object({
  name: z.string(),
  email: z.string().email(),
  score: z.number(),
  role: z.enum(['member', 'admin']),
  tags: z.array(z.string()),
  active: z.boolean(),
});

const itemModel = defineModel({
  name: 'items',
  schemas: {
    base: itemSchema,
    get: itemSchema.extend({ id: z.string() }),
  },
});

const SEED_COUNT = 200;
const GET_MANY_COUNT = 100;
const BULK_CREATE_COUNT = 1_200;

function makeItem(index: number) {
  return {
    name: `Item ${index}`,
    email: `item${index}@example.com`,
    score: index * 1.5,
    role: index % 2 === 0 ? ('member' as const) : ('admin' as const),
    tags: ['alpha', 'beta'],
    active: index % 3 !== 0,
  };
}

const seedAdapter = createMemoryAdapter();
const seedCollection = new Collection(itemModel, seedAdapter);
const seededIds: string[] = [];

const seedItems = Array.from({ length: SEED_COUNT }, (_, i) => {
  const id = `item-${String(i).padStart(4, '0')}`;
  seededIds.push(id);
  return { id, data: makeItem(i) };
});
await seedCollection.bulkCreate(seedItems);

const hundredIds = seededIds.slice(0, GET_MANY_COUNT);
const bulkItems = Array.from({ length: BULK_CREATE_COUNT }, (_, i) => ({
  id: `bulk-${String(i).padStart(5, '0')}`,
  data: makeItem(i),
}));

describe('Collection I/O benchmarks (in-memory, 200 seeded docs)', () => {
  test('getAll: validate true vs false', async ({ bench }) => {
    await bench.compare(
      bench('getAll() (validate: true)', async () => {
        await seedCollection.getAll();
      }),
      bench('getAll({ validate: false })', async () => {
        await seedCollection.getAll({ validate: false });
      }),
    );
  });

  test('getMany(100) vs Promise.all(100 doc().get())', async ({ bench }) => {
    await bench.compare(
      bench('getMany(100 ids)', async () => {
        await seedCollection.getMany(hundredIds);
      }),
      bench('Promise.all(100 doc().get())', async () => {
        await Promise.all(hundredIds.map(id => seedCollection.doc(id).get()));
      }),
    );
  });

  test('aggregations vs full getAll()', async ({ bench }) => {
    await bench.compare(
      bench('count()', async () => {
        await seedCollection.count();
      }),
      bench('aggregate({ count, sum, avg })', async () => {
        await seedCollection.aggregate({
          count: { type: 'count' },
          sum: { type: 'sum', field: 'score' },
          avg: { type: 'average', field: 'score' },
        });
      }),
      bench('getAll() (full read)', async () => {
        await seedCollection.getAll();
      }),
    );
  });

  test('bulkCreate(1,200 docs, 3 chunks of 500)', async ({ bench }) => {
    await bench('bulkCreate(1_200 items)', async () => {
      const adapter = createMemoryAdapter();
      const col = new Collection(itemModel, adapter);
      await col.bulkCreate(bulkItems);
    }).run();
  });

  test("select('name', 'score').get() vs full getAll()", async ({ bench }) => {
    await bench.compare(
      bench("select('name', 'score').get()", async () => {
        await seedCollection.select('name', 'score').get();
      }),
      bench('getAll()', async () => {
        await seedCollection.getAll();
      }),
    );
  });
});
