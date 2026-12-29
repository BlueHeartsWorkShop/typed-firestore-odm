import { describe, expect, expectTypeOf, it } from 'vitest';
import { z } from 'zod/v4';
import { createMemoryAdapter, defineModel, increment } from '../../src/index';
import type { ModelArchivedData, NonNumericIncrementInfo, TimestampLike } from '../../src/index';

describe('r14 core/types/adapters fixes', () => {
  it('P1-1: Model.extend derives defaultImmutableFields from resolved timestamps', async () => {
    const adapter = createMemoryAdapter();
    const schema = z.object({
      title: z.string(),
      code: z.string(),
      createdAt: z.string().optional(),
      created: z.string().optional(),
    });

    const Base = defineModel({
      name: 'r14_items',
      schema,
      onImmutableUpdate: 'error',
    });

    // Disabling timestamps removes default createdAt from immutableFields so updates no longer throw.
    const NoTs = Base.extend({ timestamps: false, immutableFields: ['code'] });
    expect(NoTs.options.immutableFields).toEqual(['code']);
    const noTsDoc = await NoTs.collection(adapter).create({ title: 'a', code: 'c1', createdAt: 'old' }, 'd1');
    await expect(noTsDoc.update({ createdAt: 'new' })).resolves.toBeUndefined();
    expect(await noTsDoc.getRaw()).toMatchObject({ createdAt: 'new' });
    await expect(noTsDoc.update({ code: 'c2' })).rejects.toThrow(/code/i);

    // Renaming createdAtField protects the new field instead of the old one.
    const Renamed = Base.extend({ timestamps: { createdAtField: 'created' }, immutableFields: ['code'] });
    expect(Renamed.options.immutableFields).toEqual(['created', 'code']);
    const renamedDoc = await Renamed.collection(adapter).create({ title: 'b', code: 'c1', createdAt: 'old' }, 'd2');
    await expect(renamedDoc.update({ createdAt: 'changed' })).resolves.toBeUndefined();
    expect(await renamedDoc.getRaw()).toMatchObject({ createdAt: 'changed' });
    await expect(renamedDoc.update({ created: 'forged' })).rejects.toThrow(/created/i);

    // Enabling timestamps on a disabled base protects createdAt (or inherited custom createdAtField).
    const DisabledObj = defineModel({
      name: 'r14_disabled_obj',
      schema,
      timestamps: { enabled: false, createdAtField: 'created' },
    });
    expect(DisabledObj.extend({ timestamps: { enabled: true }, immutableFields: ['code'] }).options.immutableFields)
      .toEqual(['created', 'code']);
    expect(DisabledObj.extend({ timestamps: true, immutableFields: ['code'] }).options.immutableFields)
      .toEqual(['createdAt', 'code']);

    // Disabling via object form also drops default createdAt.
    expect(Base.extend({ timestamps: { enabled: false }, immutableFields: ['code'] }).options.immutableFields)
      .toEqual(['code']);
  });

  it('P1-2: ArchivedDataMeta removes literal id on index-signature models unless injectId is false', () => {
    const IndexedWithId = defineModel({
      name: 'r14_indexed_id',
      schemas: { base: z.object({ id: z.string(), title: z.string() }).catchall(z.unknown()) },
    });
    const archivedIndexed: ModelArchivedData<typeof IndexedWithId> = { title: 'hello' };
    expect(archivedIndexed.title).toBe('hello');
    expectTypeOf<ModelArchivedData<typeof IndexedWithId>>().toEqualTypeOf<{
      [x: string]: unknown;
      title: string;
      readonly archivedAt?: TimestampLike;
    }>();
    expectTypeOf<ModelArchivedData<typeof IndexedWithId>['archivedAt']>().toEqualTypeOf<TimestampLike | undefined>();
    expectTypeOf<ModelArchivedData<typeof IndexedWithId>['id']>().toEqualTypeOf<unknown>();

    const IndexedStringWithId = defineModel({
      name: 'r14_indexed_str_id',
      schemas: { base: z.object({ id: z.string(), title: z.string() }).catchall(z.string()) },
    });
    const archivedStr: ModelArchivedData<typeof IndexedStringWithId> = { title: 'ok', extra: 'val' };
    expect(archivedStr.extra).toBe('val');
    expectTypeOf<ModelArchivedData<typeof IndexedStringWithId>>().toEqualTypeOf<{
      [x: string]: string;
      title: string;
    }>();

    const IndexedStrArchivedAt = defineModel({
      name: 'r14_indexed_str_arch',
      schemas: { base: z.object({ id: z.string(), archivedAt: z.string() }).catchall(z.unknown()) },
    });
    const archivedStrAt: ModelArchivedData<typeof IndexedStrArchivedAt> = { archivedAt: '2026-01-01' };
    expect(archivedStrAt.archivedAt).toBe('2026-01-01');
    expectTypeOf<ModelArchivedData<typeof IndexedStrArchivedAt>>().toEqualTypeOf<{
      [x: string]: unknown;
      archivedAt: string;
    }>();
    expectTypeOf<ModelArchivedData<typeof IndexedStrArchivedAt>['archivedAt']>().toEqualTypeOf<string>();
    expectTypeOf<ModelArchivedData<typeof IndexedStrArchivedAt>['id']>().toEqualTypeOf<unknown>();

    // When injectId is false, literal id is preserved on index-signature models.
    const IndexedKeepId = defineModel({
      name: 'r14_indexed_keep_id',
      schemas: { base: z.object({ id: z.string(), title: z.string() }).catchall(z.unknown()) },
      injectId: false,
    });
    expectTypeOf<ModelArchivedData<typeof IndexedKeepId>>().toEqualTypeOf<{
      [x: string]: unknown;
      id: string;
      title: string;
      readonly archivedAt?: TimestampLike;
    }>();
    expectTypeOf<ModelArchivedData<typeof IndexedKeepId>['id']>().toEqualTypeOf<string>();
    expectTypeOf<{} extends Pick<ModelArchivedData<typeof IndexedKeepId>, 'id'> ? true : false>().toEqualTypeOf<false>();

    // Plain record models retain their exact types.
    const DynUnknown = defineModel({
      name: 'r14_dyn_unknown',
      schemas: { base: z.record(z.string(), z.unknown()) },
    });
    expectTypeOf<ModelArchivedData<typeof DynUnknown>>().toEqualTypeOf<{
      [x: string]: unknown;
      readonly archivedAt?: TimestampLike;
    }>();
  });

  it('P2-4: MemoryAdapter normalizes path in onNonNumericIncrement for batch and transaction commits', async () => {
    const events: NonNumericIncrementInfo[] = [];
    const adapter = createMemoryAdapter({
      onNonNumericIncrement: info => { events.push(info); },
    });

    await adapter.setDocument('items/a', { count: 'not-a-number' });
    await adapter.setDocument('items/b', { count: 'legacy' });
    await adapter.setDocument('items/c', { nested: { count: true } });

    // Single-doc update normalizes path.
    await adapter.updateDocument('/items//a/', { count: increment(1) });
    // Batch update and mergeFields set normalize path.
    const batch = adapter.createBatch();
    batch.update('/items//b/', { count: increment(2) });
    batch.set('items//c/', { nested: { count: increment(3) } }, { mergeFields: ['nested.count'] });
    await batch.commit();
    // Transaction update normalizes path.
    await adapter.runTransaction(async tx => {
      tx.update('/items//a/', { count: increment(5) });
      tx.set('/items//b/', { count: increment(4) }, { merge: true });
    });

    expect(events).toEqual([
      { path: 'items/a', field: 'count', previous: 'not-a-number', operand: 1 },
      { path: 'items/b', field: 'count', previous: 'legacy', operand: 2 },
      { path: 'items/c', field: 'nested.count', previous: true, operand: 3 },
    ]);

    // Verify a throwing callback in batch/transaction leaves store unchanged and still reports normalized path.
    const throwingEvents: NonNumericIncrementInfo[] = [];
    const strictAdapter = createMemoryAdapter({
      onNonNumericIncrement: info => {
        throwingEvents.push(info);
        throw new Error('boom');
      },
    });
    await strictAdapter.setDocument('items/x', { count: 'bad' });
    const failingBatch = strictAdapter.createBatch();
    failingBatch.update('/items//x/', { count: increment(10) });
    await expect(failingBatch.commit()).rejects.toThrow('boom');
    expect(throwingEvents).toEqual([
      { path: 'items/x', field: 'count', previous: 'bad', operand: 10 },
    ]);
    expect((await strictAdapter.getDocument('items/x')).data()).toEqual({ count: 'bad' });
  });

  it('P2-5: ArchiveProjection avoids collapsing id to never when injectId is false and base/get id types differ', async () => {
    const adapter = createMemoryAdapter();
    const MismatchedKeepId = defineModel({
      name: 'r14_arch_mismatch_keep',
      injectId: false,
      schemas: {
        base: z.object({ id: z.number(), title: z.string() }),
        get: z.object({ id: z.string(), title: z.string() }),
      },
    });
    const OptionalMismatchKeepId = defineModel({
      name: 'r14_arch_opt_mismatch_keep',
      injectId: false,
      schemas: {
        base: z.object({ id: z.number().optional(), title: z.string() }),
        get: z.object({ id: z.string(), title: z.string() }),
      },
    });
    const NoBaseIdKeepId = defineModel({
      name: 'r14_arch_no_base_id',
      injectId: false,
      schemas: {
        base: z.object({ title: z.string() }),
        get: z.object({ id: z.string(), title: z.string() }),
      },
    });
    const MismatchedInjectId = defineModel({
      name: 'r14_arch_mismatch_inject',
      injectId: true,
      schemas: {
        base: z.object({ id: z.number(), title: z.string() }),
        get: z.object({ id: z.string(), title: z.string() }),
      },
    });

    await adapter.createDocument(`${MismatchedKeepId.archiveCollectionName}/doc1`, { id: 42, title: 'archived' });
    const archive = MismatchedKeepId.archiveCollection(adapter);
    const list = await archive.find();
    const one = await archive.findOne();
    const page = await archive.paginate({ pageSize: 10 });
    expect(list[0]).toMatchObject({ id: 42, title: 'archived' });
    expect(one).toMatchObject({ id: 42, title: 'archived' });
    expect(page.items[0]).toMatchObject({ id: 42, title: 'archived' });

    const checkTypes = async () => {
      const a = await MismatchedKeepId.archiveCollection(adapter).find();
      const b = await MismatchedKeepId.archiveCollection(adapter).findOne();
      const c = await OptionalMismatchKeepId.archiveCollection(adapter).find();
      const d = await NoBaseIdKeepId.archiveCollection(adapter).find();
      const e = await MismatchedInjectId.archiveCollection(adapter).find();
      const f = await MismatchedKeepId.archiveCollection(adapter).query().get();
      const g = await MismatchedKeepId.archiveCollection(adapter).paginate({ pageSize: 1 });
      expectTypeOf(a[0]!.id).toEqualTypeOf<number>();
      expectTypeOf(b?.id).toEqualTypeOf<number | undefined>();
      expectTypeOf(c[0]!.id).toEqualTypeOf<number | undefined>();
      expectTypeOf<'id' extends keyof (typeof d)[number] ? true : false>().toEqualTypeOf<false>();
      expectTypeOf(e[0]!.id).toEqualTypeOf<string>();
      expectTypeOf(f[0]!.id).toEqualTypeOf<number>();
      expectTypeOf(g.items[0]!.id).toEqualTypeOf<number>();
    };
    void checkTypes;
  });
});
