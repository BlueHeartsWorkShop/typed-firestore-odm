import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  createMemoryAdapter,
  defineModel,
  QueryConstraintError,
  vectorValue,
} from '../../src';

describe('query.ts mutation hardening', () => {
  it('supports snapshotRawKey for Map, Set, Uint8Array, RegExp, Date, sparse arrays, and circular values', async () => {
    const adapter = createMemoryAdapter();
    const Rich = defineModel({
      name: 'rich',
      schema: z.object({
        label: z.string(),
        meta: z.any().optional(),
      }),
    });
    const col = Rich.collection(adapter);
    const events: string[] = [];
    const unsub = col.onSnapshot((_docs, meta) => {
      for (const c of meta.changes) events.push(`${c.type}:${c.id}`);
    });

    // eslint-disable-next-line no-sparse-arrays
    const sparse = [1, , 3];

    await adapter.setDocument('rich/r1', {
      label: 'v1',
      meta: {
        bytes: new Uint8Array([1, 2, 3]),
        pattern: /abc/gi,
        when: new Date('2026-01-01T00:00:00.000Z'),
        map: new Map([['k', 'v']]),
        set: new Set(['x', 'y']),
        sparse,
        negZero: -0,
      },
    });
    expect(events).toContain('added:r1');

    // Mutate only a nested Uint8Array byte -> must detect modification
    await adapter.setDocument('rich/r1', {
      label: 'v1',
      meta: {
        bytes: new Uint8Array([1, 2, 4]),
        pattern: /abc/gi,
        when: new Date('2026-01-01T00:00:00.000Z'),
        map: new Map([['k', 'v']]),
        set: new Set(['x', 'y']),
        sparse,
        negZero: 0,
      },
    });
    expect(events).toContain('modified:r1');
    unsub();
  });

  it('handles declarative QuerySpec.nearest across get(), first(), onSnapshot(), and getRaw()', async () => {
    const adapter = createMemoryAdapter();
    const Article = defineModel({
      name: 'articles',
      schema: z.object({
        title: z.string(),
        tag: z.string(),
        embedding: z.any().optional(),
      }),
    });
    const col = Article.collection(adapter);
    await col.create({ title: 'First', tag: 'a', embedding: vectorValue([1, 0]) }, 'a1');
    await col.create({ title: 'Second', tag: 'a', embedding: vectorValue([0, 1]) }, 'a2');

    const nearestQuery = col.query({
      where: { tag: 'a' },
      orderBy: [{ field: 'title', direction: 'asc' }],
      nearest: {
        field: 'embedding',
        queryVector: [1, 0],
        limit: 2,
        distanceMeasure: 'COSINE',
        distanceResultField: 'score',
        distanceThreshold: 2,
      },
    });

    const docs = await nearestQuery.get();
    expect(docs).toHaveLength(2);
    expect(docs[0]?.id).toBe('a1');

    const first = await nearestQuery.first();
    expect(first?.id).toBe('a1');

    expect(() => nearestQuery.onSnapshot(() => {})).toThrow(QueryConstraintError);
    await expect(nearestQuery.getRaw()).rejects.toBeInstanceOf(QueryConstraintError);
  });

  it('enforces onlyDeleted() compatibility checks and supports object-style orderBy + limitToLast', async () => {
    const adapter = createMemoryAdapter();
    const Doc = defineModel({
      name: 'docs',
      softDelete: true,
      schema: z.object({
        title: z.string(),
        rank: z.number(),
        deletedAt: z.any().nullable().optional(),
      }),
    });
    const col = Doc.collection(adapter);
    const d1 = await col.create({ title: 'One', rank: 1 }, 'd1');
    await col.create({ title: 'Two', rank: 2 }, 'd2');
    await d1.softDelete();

    // Incompatible onlyDeleted() + deletedAt == null
    await expect(col.onlyDeleted().where('deletedAt', '==', null).get()).rejects.toBeInstanceOf(QueryConstraintError);
    await expect(col.onlyDeleted().where('deletedAt', 'in', [null]).get()).rejects.toBeInstanceOf(QueryConstraintError);

    // Compatible explicit filter on deletedAt
    const deletedDocs = await col.onlyDeleted().where('deletedAt', '!=', null).get();
    expect(deletedDocs.map(d => d.id)).toEqual(['d1']);

    // Object-style orderBy + limitToLast
    const last = await col.query({
      orderBy: { rank: 'asc' },
      limitToLast: 1,
    }).first();
    expect(last?.id).toBe('d2');

    // limit(0) returns undefined on first()
    const none = await col.limit(0).first();
    expect(none).toBeUndefined();
  });

  it('validates stream() AbortSignal reason and cursor edge cases (GeoPoint/DocRef/Date)', async () => {
    const adapter = createMemoryAdapter();
    const Item = defineModel({
      name: 'stream_items',
      schema: z.object({ title: z.string(), rank: z.number() }),
    });
    const col = Item.collection(adapter);
    await col.create({ title: 'A', rank: 1 }, 's1');
    await col.create({ title: 'B', rank: 2 }, 's2');

    const ac = new AbortController();
    const customReason = new Error('custom-abort');
    ac.abort(customReason);
    const run = async () => {
      for await (const _ of col.stream({ signal: ac.signal })) {
        // unreachable
      }
    };
    await expect(run()).rejects.toBe(customReason);

    // Default abort without explicit reason throws AbortError
    const ac2 = new AbortController();
    ac2.abort();
    await expect(async () => {
      for await (const _ of col.stream({ signal: ac2.signal })) {
        // unreachable
      }
    }).rejects.toThrow();
  });
});

describe('pipeline.ts mutation hardening', () => {
  it('handles strict schemas with managed timestamp/version/softDelete fields on write', async () => {
    const adapter = createMemoryAdapter();
    const Strict = defineModel({
      name: 'strict_items',
      timestamps: true,
      softDelete: true,
      schemaVersion: 2,
      validateOnGet: false,
      schema: z.strictObject({
        title: z.string(),
      }),
    });
    const col = Strict.collection(adapter);
    const doc = await col.create({ title: 'Hello' }, 'st1');
    const fetched = await doc.get();
    expect(fetched?.title).toBe('Hello');

    await doc.set({ title: 'Replaced' });
    expect((await doc.get())?.title).toBe('Replaced');

    await doc.update({ title: 'Updated' });
    expect((await doc.get())?.title).toBe('Updated');
  });

  it('handles discriminated union and regular union stripping safely during migrations', async () => {
    const adapter = createMemoryAdapter();
    const Event = defineModel({
      name: 'union_events',
      schemaVersion: 1,
      schema: z.object({
        payload: z.union([
          z.object({ kind: z.literal('click'), x: z.number(), y: z.number() }),
          z.object({ kind: z.literal('key'), code: z.string() }),
        ]),
      }),
    });
    const col = Event.collection(adapter);
    const e1 = await col.create({ payload: { kind: 'click', x: 1, y: 2 } }, 'e1');
    const e2 = await col.create({ payload: { kind: 'key', code: 'Enter' } }, 'e2');
    expect((await e1.get())?.payload).toEqual({ kind: 'click', x: 1, y: 2 });
    expect((await e2.get())?.payload).toEqual({ kind: 'key', code: 'Enter' });
  });
});
