import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  diffModelsYaml,
  generateFirestoreIndexes,
  generateFromYaml,
  generateTypesFromYaml,
  parseModelsYaml,
  YamlModelError,
} from '../../src/codegen';
import { createMemoryAdapter, defineModel, vectorValue } from '../../src';
import { defineDatabaseFromYaml } from '../../src/yaml';

describe('declarative vector YAML, indexes, and autoIndexes', () => {
  it('parses shorthand vector(N) and expanded vector with distanceMeasure', () => {
    const config = parseModelsYaml(`
models:
  articles:
    fields:
      title: string
      embedding: vector(4)
      altEmbedding:
        type: vector
        dimension: 8
        distanceMeasure: cosine
`);
    expect(config.models.articles!.fields.embedding).toEqual({ kind: 'vector', dimension: 4 });
    expect(config.models.articles!.fields.altEmbedding).toEqual({
      kind: 'vector',
      dimension: 8,
      distanceMeasure: 'COSINE',
    });
  });

  it('rejects invalid vector shorthand dimensions', () => {
    for (const bad of ['vector(0)', 'vector(2049)', 'vector(4.5)', 'vector(4, extra)', 'vector(abc)']) {
      expect(() => parseModelsYaml(`models:\n  a:\n    fields:\n      e: ${bad}`)).toThrow(YamlModelError);
    }
  });

  it('generates vectorConfig and scope-derived composite indexes with autoIndexes', () => {
    const config = parseModelsYaml(`
autoIndexes: true
models:
  articles:
    fields:
      category: string
      score: int
      embedding: vector(3)
    scopes:
      similar:
        where: { category: $category }
        nearest:
          field: embedding
          queryVector: $vec
          limit: $limit
          distanceMeasure: COSINE
      topInCategory:
        where: { category: tech, score: { gte: 10 } }
        orderBy: [{ field: score, direction: desc }]
`);
    const indexes = generateFirestoreIndexes(config);
    expect(indexes.indexes.some(idx =>
      idx.collectionGroup === 'articles' &&
      idx.fields.length === 1 &&
      idx.fields[0]?.fieldPath === 'embedding' &&
      idx.fields[0]?.vectorConfig?.dimension === 3,
    )).toBe(true);
    expect(indexes.indexes.some(idx =>
      idx.collectionGroup === 'articles' &&
      idx.fields.length === 2 &&
      idx.fields[0]?.fieldPath === 'category' &&
      idx.fields[1]?.vectorConfig?.dimension === 3,
    )).toBe(true);
    expect(indexes.indexes.some(idx =>
      idx.collectionGroup === 'articles' &&
      idx.fields.length === 2 &&
      idx.fields[0]?.fieldPath === 'category' &&
      idx.fields[1]?.fieldPath === 'score' &&
      idx.fields[1]?.order === 'DESCENDING',
    )).toBe(true);
  });

  it('supports QuerySpec nearest via find() and parameterized YAML scope', async () => {
    const adapter = createMemoryAdapter();
    const Article = defineModel({
      name: 'articles',
      schema: z.object({ title: z.string(), category: z.string(), embedding: z.unknown() }),
    });
    const col = Article.collection(adapter);
    await col.create({ title: 'A', category: 'ai', embedding: vectorValue([1, 0, 0]) }, 'a');
    await col.create({ title: 'B', category: 'ai', embedding: vectorValue([0.9, 0.1, 0]) }, 'b');
    await col.create({ title: 'C', category: 'web', embedding: vectorValue([1, 0, 0]) }, 'c');

    const res = await col.find({
      where: { category: 'ai' },
      nearest: { field: 'embedding', queryVector: [1, 0, 0], limit: 2, distanceMeasure: 'COSINE', distanceResultField: 'distance' },
    });
    expect(res.map(r => r.id)).toEqual(['a', 'b']);

    const db = defineDatabaseFromYaml(`
models:
  articles:
    fields:
      title: string
      category: string
      embedding: vector(3)
    scopes:
      similar:
        where: { category: $category }
        nearest:
          field: embedding
          queryVector: $vec
          limit: $limit
          distanceMeasure: COSINE
`, createMemoryAdapter());
    await db.collections.articles!.create({ title: 'X', category: 'ai', embedding: vectorValue([1, 0, 0]) }, 'x');
    await db.collections.articles!.create({ title: 'Y', category: 'ai', embedding: vectorValue([0, 1, 0]) }, 'y');
    const found = await (db.collections.articles!.scopes.similar as any)({
      category: 'ai',
      vec: [1, 0, 0],
      limit: 1,
    }).get();
    expect(found).toHaveLength(1);
    expect(found[0].id).toBe('x');
  });

  it('flags vector dimension changes as breaking in schema diff and emits TS/DTS', () => {
    const report = diffModelsYaml(
      'models:\n  a:\n    fields:\n      v: vector(4)\n',
      'models:\n  a:\n    fields:\n      v: vector(8)\n',
    );
    expect(report.hasBreaking).toBe(true);
    expect(generateFromYaml('models:\n  a:\n    fields:\n      v: vector(4)\n', { schema: 'zod' })).toContain('arr.length === 4');
    expect(generateTypesFromYaml('models:\n  a:\n    fields:\n      v: vector(4)\n')).toContain('VectorValueLike');
  });
});
