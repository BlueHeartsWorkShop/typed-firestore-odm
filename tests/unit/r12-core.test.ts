import { describe, expect, expectTypeOf, it, vi } from 'vitest';
import { z } from 'zod/v4';
import { createAdminAdapter } from '../../src/adapters/admin';
import { createMemoryAdapter, defineModel, OdmError, QueryConstraintError } from '../../src/index';
import type { ModelGetData, SelectResult } from '../../src/index';

describe('r12 core P1 fixes', () => {
  it('P1-1: AdminAdapter.runTransaction enforces attempt-scoped checkOpen and read-before-write guards', async () => {
    const create = vi.fn();
    const set = vi.fn();
    const update = vi.fn();
    const del = vi.fn();
    const get = vi.fn(async (ref: { path: string; id: string }) => ({
      id: ref.id,
      ref,
      exists: true,
      data: () => ({ n: 1 }),
    }));

    const txHandle = { create, set, update, delete: del, get };
    let attempts = 0;
    const captured: Array<Parameters<Parameters<typeof adapter.runTransaction>[0]>[0]> = [];

    const db = {
      doc: (path: string) => ({ path, id: path.slice(path.lastIndexOf('/') + 1) }),
      collection: (path: string) => ({ doc: () => ({ id: `${path}-id` }) }),
      runTransaction: vi.fn(async (cb: (tx: typeof txHandle) => Promise<unknown>) => {
        // First attempt throws a retryable SDK error after capturing tx; second succeeds.
        attempts++;
        if (attempts === 1) {
          try {
            await cb(txHandle);
          } catch {
            // Simulate SDK retry
          }
          return cb(txHandle);
        }
        return cb(txHandle);
      }),
    };

    const adapter = createAdminAdapter(db as never);

    // Concurrent reads before any write work, then write, then read throws invalid-argument.
    const result = await adapter.runTransaction(async tx => {
      captured.push(tx);
      const [a, b] = await Promise.all([tx.get('items/a'), tx.get('items/b')]);
      expect(a.exists).toBe(true);
      expect(b.exists).toBe(true);
      tx.set('items/a', { n: 2 });
      await expect(tx.get('items/c')).rejects.toSatisfy(
        (err: unknown) => err instanceof OdmError && err.code === 'invalid-argument' && /precede writes/.test(err.message),
      );
      if (captured.length === 1) {
        const sdkErr = new Error('aborted');
        // Force an SDK error via create throwing synchronously on attempt 1
        create.mockImplementationOnce(() => { throw sdkErr; });
        expect(() => tx.create('items/d', { n: 3 })).toThrow(sdkErr);
        throw sdkErr;
      }
      return 'ok';
    });

    expect(result).toBe('ok');
    expect(captured).toHaveLength(2);

    // Both the aborted attempt handle and the completed attempt handle reject post-completion calls.
    for (const staleTx of captured) {
      await expect(staleTx.get('items/a')).rejects.toSatisfy(
        (err: unknown) => err instanceof OdmError && err.code === 'invalid-argument' && /already completed/.test(err.message),
      );
      expect(() => staleTx.create('items/x', { n: 1 })).toThrow(OdmError);
      expect(() => staleTx.set('items/x', { n: 1 })).toThrow(OdmError);
      expect(() => staleTx.update('items/x', { n: 1 })).toThrow(OdmError);
      expect(() => staleTx.delete('items/x')).toThrow(OdmError);
    }

    // Fresh attempt: throwing create() does NOT mark hasWrites = true.
    create.mockReset();
    const retryDb = {
      doc: (path: string) => ({ path, id: path.slice(path.lastIndexOf('/') + 1) }),
      collection: (path: string) => ({ doc: () => ({ id: `${path}-id` }) }),
      runTransaction: vi.fn(async (cb: (tx: typeof txHandle) => Promise<unknown>) => cb(txHandle)),
    };
    const retryAdapter = createAdminAdapter(retryDb as never);
    await retryAdapter.runTransaction(async tx => {
      create.mockImplementationOnce(() => { throw new Error('sync fail'); });
      expect(() => tx.create('items/fail', { n: 1 })).toThrow('sync fail');
      const snap = await tx.get('items/after-fail');
      expect(snap.exists).toBe(true);
    });

    // Verify all write methods (create, set, update, delete) trip hasWrites.
    for (const op of ['create', 'set', 'update', 'delete'] as const) {
      await retryAdapter.runTransaction(async tx => {
        if (op === 'create') tx.create('items/w', { n: 1 });
        else if (op === 'set') tx.set('items/w', { n: 1 });
        else if (op === 'update') tx.update('items/w', { n: 1 });
        else tx.delete('items/w');
        await expect(tx.get('items/r')).rejects.toSatisfy(
          (err: unknown) => err instanceof OdmError && err.code === 'invalid-argument' && /precede writes/.test(err.message),
        );
      });
    }
  });

  it('P1-2: SelectProjected preserves Record<string, unknown> for unknown and keyless object types', () => {
    expectTypeOf<SelectResult<unknown, 'a'>>().toEqualTypeOf<Record<string, unknown>>();
    expectTypeOf<SelectResult<object, 'a'>>().toEqualTypeOf<Record<string, unknown>>();

    type UnknownNested = SelectResult<{ id: string; meta: unknown }, 'meta.foo'>;
    expectTypeOf<UnknownNested>().toEqualTypeOf<{ id: string; meta?: Record<string, unknown> }>();

    type ObjectNested = SelectResult<{ id: string; meta: object }, 'meta.foo'>;
    expectTypeOf<ObjectNested>().toEqualTypeOf<{ id: string; meta?: Record<string, unknown> }>();

    type DeepUnknown = SelectResult<{ id: string; meta: { nested: unknown } }, 'meta.nested.x'>;
    expectTypeOf<DeepUnknown>().toEqualTypeOf<{ id: string; meta?: { nested?: Record<string, unknown> } }>();
  });

  it('P1-3: SelectResult removes unmatched nested union branches instead of leaving { b?: undefined }', () => {
    type NestedUnion = SelectResult<
      { id: string; a: { b: { c: number } } | { b: { d: string } } },
      'a.b.c'
    >;
    expectTypeOf<NestedUnion>().toEqualTypeOf<{ id: string; a?: { b: { c: number } } }>();

    type DeepUnion = SelectResult<
      { id: string; a: { b: { c: { d: boolean } } } | { b: { c: { e: string } } } },
      'a.b.c.d'
    >;
    expectTypeOf<DeepUnion>().toEqualTypeOf<{ id: string; a?: { b: { c: { d: boolean } } } }>();

    type NoMatch = SelectResult<{ id: string; a: { b: { d: string } } }, 'a.b.c'>;
    expectTypeOf<NoMatch>().toEqualTypeOf<{ id: string }>();

    type IndexedNoMatch = SelectResult<{ id: string; m: Record<string, { d: string }> }, 'm.b.c'>;
    expectTypeOf<IndexedNoMatch>().toEqualTypeOf<{ id: string }>();
  });
});

describe('r12 core P2 fixes', () => {
  it('P2-1: onlyDeleted() with where(deletedAt, "in", []) does not trigger vacuous-truth null error', async () => {
    const Post = defineModel({
      name: 'r12_posts',
      schema: z.object({ title: z.string(), deletedAt: z.date().nullable().optional() }),
      softDelete: true,
    });
    const adapter = createMemoryAdapter();
    const posts = Post.collection(adapter);

    // Must still throw the null-filter error when [null] is passed.
    await expect(posts.onlyDeleted().where('deletedAt', 'in', [null]).get()).rejects.toSatisfy(
      (err: unknown) => err instanceof QueryConstraintError && /requiring "deletedAt" to be null/.test(err.message),
    );

    // Empty array must NOT hit the vacuous truth null-filter error.
    await expect(posts.onlyDeleted().where('deletedAt', 'in', []).get()).rejects.toSatisfy(
      (err: unknown) => err instanceof QueryConstraintError && !/requiring "deletedAt" to be null/.test(err.message),
    );
  });

  it('P2-2: Archive query deeply freezes archivedAtValue when result is frozen (futureVersion: readonly)', async () => {
    const Model = defineModel({
      name: 'r12_archive',
      schema: z.object({ title: z.string() }),
      schemaVersion: 1,
      onFutureVersion: 'readonly',
    });
    const adapter = createMemoryAdapter();
    const rawArchivedAt = { seconds: 1700000000, nanoseconds: 0, meta: { by: 'sys' } };
    await adapter.createDocument(Model.archiveCollectionName + '/a1', {
      title: 'future doc',
      schemaVersion: 2,
      archivedAt: rawArchivedAt,
    });

    const archive = Model.collection(adapter).archiveCollection();
    const rows = await archive.find(undefined, { validate: true });
    expect(rows).toHaveLength(1);
    const row = rows[0] as Record<string, unknown>;
    expect(Object.isFrozen(row)).toBe(true);
    const archivedAt = row['archivedAt'] as { seconds: number; meta: { by: string } };
    expect(Object.isFrozen(archivedAt)).toBe(true);
    expect(Object.isFrozen(archivedAt.meta)).toBe(true);
    // Original object passed to adapter must not have been frozen/mutated.
    expect(Object.isFrozen(rawArchivedAt)).toBe(false);
    expect(Object.isFrozen(rawArchivedAt.meta)).toBe(false);
  });

  it('P2-3: InjectIdMeta handles index signatures and required id: string | undefined', () => {
    const UndefId = defineModel({
      name: 'r12_undef_id',
      schemas: { base: z.object({ id: z.union([z.string(), z.undefined()]), name: z.string() }) },
    });
    expectTypeOf<ModelGetData<typeof UndefId>>().toEqualTypeOf<{ name: string; readonly id: string }>();

    const DynUnknown = defineModel({
      name: 'r12_dyn_unknown',
      schemas: { base: z.record(z.string(), z.unknown()) },
    });
    expectTypeOf<ModelGetData<typeof DynUnknown>['id']>().toEqualTypeOf<string>();
    expectTypeOf<ModelGetData<typeof DynUnknown>>().toEqualTypeOf<{ [x: string]: unknown; readonly id: string }>();

    const DynNumber = defineModel({
      name: 'r12_dyn_number',
      schemas: { base: z.record(z.string(), z.number()) },
    });
    expectTypeOf<ModelGetData<typeof DynNumber>>().toEqualTypeOf<Record<string, number>>();

    const DynWithOptId = defineModel({
      name: 'r12_dyn_opt_id',
      schemas: { base: z.object({ id: z.string().optional() }).catchall(z.unknown()) },
    });
    expectTypeOf<ModelGetData<typeof DynWithOptId>['id']>().toEqualTypeOf<string>();

    const DynWithNumId = defineModel({
      name: 'r12_dyn_num_id',
      schemas: { base: z.object({ id: z.number() }).catchall(z.unknown()) },
    });
    expectTypeOf<ModelGetData<typeof DynWithNumId>['id']>().toEqualTypeOf<number>();
  });

  it('P2-4: SelectProjected preserves readonly modifiers on nested properties', () => {
    type RequiredReadonly = SelectResult<
      { id: string; readonly profile: { readonly city: string; age: number }; mutable: { x: number } },
      'profile.city' | 'mutable.x'
    >;
    expectTypeOf<RequiredReadonly>().toEqualTypeOf<{
      id: string;
      readonly profile: { readonly city: string };
      mutable: { x: number };
    }>();

    type OptionalReadonly = SelectResult<
      { id: string; readonly meta?: { readonly tag: string } },
      'meta.tag'
    >;
    expectTypeOf<OptionalReadonly>().toEqualTypeOf<{
      id: string;
      readonly meta?: { readonly tag: string };
    }>();
  });
});
