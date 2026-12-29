import { describe, expect, expectTypeOf, it, vi } from 'vitest';
import { z } from 'zod/v4';
import { defineModel } from '../../src/index';
import type { ModelArchivedData, SelectResult, TimestampLike } from '../../src/index';

const getDocsMock = vi.fn();
const queryMock = vi.fn((...args: unknown[]) => ({ args }));
const collectionMock = vi.fn((_db: unknown, path: string) => ({ path }));

vi.mock('firebase/firestore', () => ({
  arrayRemove: vi.fn(),
  arrayUnion: vi.fn(),
  average: vi.fn(),
  collection: (...args: [unknown, string]) => collectionMock(...args),
  collectionGroup: vi.fn(),
  count: vi.fn(),
  deleteDoc: vi.fn(),
  deleteField: vi.fn(),
  doc: vi.fn(),
  documentId: vi.fn(),
  endAt: vi.fn(),
  endBefore: vi.fn(),
  getAggregateFromServer: vi.fn(),
  getDoc: vi.fn(),
  getDocs: (...args: unknown[]) => getDocsMock(...args),
  increment: vi.fn(),
  limit: vi.fn(),
  limitToLast: vi.fn(),
  orderBy: vi.fn(),
  query: (...args: unknown[]) => queryMock(...args),
  runTransaction: vi.fn(),
  serverTimestamp: vi.fn(),
  setDoc: vi.fn(),
  startAfter: vi.fn(),
  startAt: vi.fn(),
  sum: vi.fn(),
  Timestamp: { now: () => ({ seconds: 0, nanoseconds: 0, toDate: () => new Date(0), toMillis: () => 0, isEqual: () => true }) },
  updateDoc: vi.fn(),
  where: vi.fn(),
  writeBatch: vi.fn(),
}));

import { createWebAdapter } from '../../src/adapters/web';

describe('r13 core P2 fixes', () => {
  it('P2-1: ModelArchivedData guards index-signature models for TimestampLike compatibility', () => {
    const DynString = defineModel({
      name: 'r13_dyn_string',
      schemas: { base: z.record(z.string(), z.string()) },
    });
    expectTypeOf<ModelArchivedData<typeof DynString>>().toEqualTypeOf<Record<string, string>>();
    const dynStringDoc: ModelArchivedData<typeof DynString> = { foo: 'bar' };
    expect(dynStringDoc.foo).toBe('bar');

    const DynUnknown = defineModel({
      name: 'r13_dyn_unknown',
      schemas: { base: z.record(z.string(), z.unknown()) },
    });
    expectTypeOf<ModelArchivedData<typeof DynUnknown>>().toEqualTypeOf<{
      [x: string]: unknown;
      readonly archivedAt?: TimestampLike;
    }>();
    expectTypeOf<ModelArchivedData<typeof DynUnknown>['archivedAt']>().toEqualTypeOf<TimestampLike | undefined>();

    const DynTimestamp = defineModel({
      name: 'r13_dyn_ts',
      schemas: { base: z.record(z.string(), z.custom<TimestampLike>()) },
    });
    expectTypeOf<ModelArchivedData<typeof DynTimestamp>>().toEqualTypeOf<Record<string, TimestampLike>>();

    const DynOptTimestamp = defineModel({
      name: 'r13_dyn_opt_ts',
      schemas: { base: z.record(z.string(), z.custom<TimestampLike>().optional()) },
    });
    expectTypeOf<ModelArchivedData<typeof DynOptTimestamp>['archivedAt']>().toEqualTypeOf<TimestampLike | undefined>();

    const DynWithStringArchivedAt = defineModel({
      name: 'r13_dyn_str_archived_at',
      schemas: { base: z.object({ archivedAt: z.string() }).catchall(z.unknown()) },
    });
    expectTypeOf<ModelArchivedData<typeof DynWithStringArchivedAt>['archivedAt']>().toEqualTypeOf<string>();

    // Non-index-signature models keep existing behavior (archivedAt omitted and replaced with TimestampLike?).
    const Normal = defineModel({
      name: 'r13_normal',
      schemas: { base: z.object({ id: z.string(), title: z.string(), archivedAt: z.string() }) },
    });
    expectTypeOf<ModelArchivedData<typeof Normal>['archivedAt']>().toEqualTypeOf<TimestampLike | undefined>();
    expectTypeOf<'id' extends keyof ModelArchivedData<typeof Normal> ? true : false>().toEqualTypeOf<false>();
  });

  it('P2-2: SelectResult does not drop non-index nested objects on template wildcard paths', () => {
    type WildcardProfile = SelectResult<
      { id: string; profile: { name: string; age: number }; other: boolean },
      `profile.${string}`
    >;
    expectTypeOf<WildcardProfile>().toEqualTypeOf<{ id: string; profile?: Record<string, unknown> }>();

    type NestedWildcard = SelectResult<
      { id: string; profile: { nested: { x: number } } },
      `profile.nested.${string}`
    >;
    expectTypeOf<NestedWildcard>().toEqualTypeOf<{ id: string; profile?: { nested?: Record<string, unknown> } }>();

    type OptionalProfileWildcard = SelectResult<
      { id: string; profile?: { name: string } | null },
      `profile.${string}`
    >;
    expectTypeOf<OptionalProfileWildcard>().toEqualTypeOf<{ id: string; profile?: Record<string, unknown> }>();

    type IndexedWildcard = SelectResult<
      { id: string; scores: Record<string, number> },
      `scores.${string}`
    >;
    expectTypeOf<IndexedWildcard>().toEqualTypeOf<{ id: string; scores?: { [x: string]: number | undefined } }>();
  });

  it('P2-4: WebAdapter getQuery checks snapshot.data() before returning {} for empty select', async () => {
    getDocsMock.mockResolvedValueOnce({
      docs: [
        { id: 'missing', ref: { path: 'items/missing' }, exists: () => false, data: () => undefined },
        { id: 'present', ref: { path: 'items/present' }, exists: () => true, data: () => ({ a: 1, b: 2 }) },
      ],
    });
    const adapter = createWebAdapter({} as never);
    const snaps = await adapter.queryCollection('items', [{ type: 'select', fields: [] }]);
    expect(snaps).toHaveLength(2);
    expect(snaps[0]!.data()).toBeUndefined();
    expect(snaps[1]!.data()).toEqual({});

    // Non-empty select still projects when data exists and returns undefined when missing.
    getDocsMock.mockResolvedValueOnce({
      docs: [
        { id: 'missing', ref: { path: 'items/missing' }, exists: () => false, data: () => undefined },
        { id: 'present', ref: { path: 'items/present' }, exists: () => true, data: () => ({ a: 1, b: 2 }) },
      ],
    });
    const projected = await adapter.queryCollection('items', [{ type: 'select', fields: ['a'] }]);
    expect(projected[0]!.data()).toBeUndefined();
    expect(projected[1]!.data()).toEqual({ a: 1 });
  });

  it('P2-5: Model.extend derives defaultImmutableFields from resolved timestamps when timestamps change', () => {
    const schema = z.object({ title: z.string(), code: z.string() });

    const CustomCreated = defineModel({
      name: 'r13_custom_created',
      schema,
      timestamps: { createdAtField: 'created_at' },
    });
    expect(
      CustomCreated.extend({ timestamps: false, immutableFields: ['code'] }).options.immutableFields,
    ).toEqual(['code']);
    expect(
      CustomCreated.extend({ timestamps: { createdAtField: 'bornAt' }, immutableFields: ['code'] }).options.immutableFields,
    ).toEqual(['bornAt', 'code']);

    const DefaultTs = defineModel({
      name: 'r13_default_ts',
      schema,
    });
    expect(
      DefaultTs.extend({ timestamps: false, immutableFields: ['code'] }).options.immutableFields,
    ).toEqual(['code']);

    const DisabledTs = defineModel({
      name: 'r13_disabled_ts',
      schema,
      timestamps: false,
    });
    expect(
      DisabledTs.extend({ timestamps: true, immutableFields: ['code'] }).options.immutableFields,
    ).toEqual(['createdAt', 'code']);

    const DisabledObjTs = defineModel({
      name: 'r13_disabled_obj_ts',
      schema,
      timestamps: { enabled: false, createdAtField: 'created_at' },
    });
    expect(
      DisabledObjTs.extend({ timestamps: true, immutableFields: ['code'] }).options.immutableFields,
    ).toEqual(['createdAt', 'code']);

    // Explicit base immutableFields and explicit empty override still behave identically.
    const Explicit = defineModel({
      name: 'r13_explicit',
      schema,
      timestamps: { createdAtField: 'created_at' },
      immutableFields: ['owner'],
    });
    expect(
      Explicit.extend({ timestamps: false, immutableFields: ['code'] }).options.immutableFields,
    ).toEqual(['owner', 'code']);
    expect(
      CustomCreated.extend({ immutableFields: [] }).options.immutableFields,
    ).toEqual([]);
  });
});
