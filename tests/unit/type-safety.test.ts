import { describe, expectTypeOf, it } from 'vitest';
import { z } from 'zod/v4';
import {
  arrayUnion,
  createDatabase,
  createMemoryAdapter,
  defineModel,
  deleteField,
  increment,
  transaction,
} from '../../src/index';
import type {
  DotUpdateData,
  FieldPath,
  IncrementSentinel,
  ModelCreateInput,
  ModelGetData,
  ModelSetInput,
  NumericFieldPath,
  PathValue,
  QueryField,
  SelectResult,
  TimestampLike,
  WhereValue,
} from '../../src/index';
import { createModelSchemas } from '../../src/zod/index';

const userSchema = z.object({
  name: z.string(),
  age: z.number(),
  active: z.boolean(),
  tags: z.array(z.string()),
  note: z.string().optional(),
  profile: z.object({
    city: z.string(),
    name: z.string().optional(),
    visits: z.number(),
    rating: z.number().optional(),
  }),
  meta: z.object({
    weight: z.number().optional(),
    tag: z.string().optional(),
  }).optional(),
  createdAt: z.date(),
  updatedAt: z.custom<TimestampLike>(),
  payload: z.instanceof(Uint8Array),
});

const User = defineModel({
  name: 'users',
  schemas: {
    base: userSchema,
    get: userSchema.extend({ id: z.string() }),
  },
});

const NoNumbers = defineModel({
  name: 'labels',
  schemas: {
    base: z.object({
      title: z.string(),
      active: z.boolean(),
    }),
  },
});

const Dynamic = defineModel({
  name: 'dynamic',
  schemas: {
    base: z.record(z.string(), z.unknown()),
  },
});

const AutoId = defineModel({
  name: 'auto_id',
  schemas: {
    base: z.object({ title: z.string(), views: z.number() }),
  },
});

const NoAutoId = defineModel({
  name: 'no_auto_id',
  schemas: {
    base: z.object({ title: z.string(), views: z.number() }),
  },
  injectId: false,
});

const DeepModel = z.object({
  l1: z.object({
    l2: z.object({
      l3: z.object({
        l4: z.object({
          l5: z.object({
            l6: z.string(),
          }),
        }),
      }),
    }),
  }),
});

describe('field path utilities', () => {
  it('treats leaf values properly and enforces max depth 5', () => {
    type UserData = ModelGetData<typeof User>;
    type UserPaths = FieldPath<UserData>;

    expectTypeOf<'name'>().toExtend<UserPaths>();
    expectTypeOf<'profile.city'>().toExtend<UserPaths>();
    expectTypeOf<'profile.visits'>().toExtend<UserPaths>();
    expectTypeOf<'meta.weight'>().toExtend<UserPaths>();
    expectTypeOf<'tags'>().toExtend<UserPaths>();
    expectTypeOf<'createdAt'>().toExtend<UserPaths>();
    expectTypeOf<'updatedAt'>().toExtend<UserPaths>();
    expectTypeOf<'payload'>().toExtend<UserPaths>();
    expectTypeOf<'profile.unknown'>().not.toExtend<UserPaths>();
    expectTypeOf<'createdAt.toISOString'>().not.toExtend<UserPaths>();
    expectTypeOf<'tags.length'>().not.toExtend<UserPaths>();
    expectTypeOf<'payload.byteLength'>().not.toExtend<UserPaths>();

    type DeepPaths = FieldPath<z.infer<typeof DeepModel>>;
    expectTypeOf<'l1.l2.l3.l4.l5'>().toExtend<DeepPaths>();
    expectTypeOf<'l1.l2.l3.l4.l5.l6'>().not.toExtend<DeepPaths>();
  });

  it('resolves exact PathValue, NumericFieldPath, QueryField, and WhereValue', () => {
    type UserData = ModelGetData<typeof User>;

    expectTypeOf<PathValue<UserData, 'name'>>().toEqualTypeOf<string>();
    expectTypeOf<PathValue<UserData, 'profile.visits'>>().toEqualTypeOf<number>();
    expectTypeOf<PathValue<UserData, 'meta.weight'>>().toEqualTypeOf<number | undefined>();

    expectTypeOf<NumericFieldPath<UserData>>().toEqualTypeOf<'age' | 'profile.visits' | 'profile.rating' | 'meta.weight'>();
    expectTypeOf<NumericFieldPath<ModelGetData<typeof NoNumbers>>>().toBeNever();
    expectTypeOf<NumericFieldPath<ModelGetData<typeof Dynamic>>>().toEqualTypeOf<string>();

    expectTypeOf<'__name__'>().toExtend<QueryField<UserData>>();
    expectTypeOf<WhereValue<string[], 'array-contains'>>().toEqualTypeOf<string>();
    expectTypeOf<WhereValue<string[], 'array-contains-any'>>().toEqualTypeOf<readonly string[]>();
    expectTypeOf<WhereValue<number, 'in'>>().toEqualTypeOf<readonly number[]>();
    expectTypeOf<WhereValue<number | undefined, 'not-in'>>().toEqualTypeOf<readonly number[]>();
    expectTypeOf<WhereValue<number, 'array-contains'>>().toBeNever();
    expectTypeOf<WhereValue<unknown, 'in'>>().toEqualTypeOf<unknown>();
    expectTypeOf<SelectResult<UserData, 'name' | 'profile.city'>>().toEqualTypeOf<{
      id: string;
      name: string;
      profile: { city: string };
    }>();
    expectTypeOf<SelectResult<UserData, 'name' | 'meta.tag'>>().toEqualTypeOf<{
      id: string;
      name: string;
      meta?: { tag?: string | undefined } | undefined;
    }>();
    expectTypeOf<SelectResult<Record<string, unknown>, string>>().toEqualTypeOf<Record<string, unknown>>();
    expectTypeOf<DotUpdateData<Record<string, unknown>>>().toEqualTypeOf<Record<string, unknown>>();
  });
});

describe('type-safe queries and updates', () => {
  it('checks where, orderBy, select, aggregations, and update at compile time', () => {
    const adapter = createMemoryAdapter();
    const users = User.collection(adapter);
    const group = User.collectionGroup(adapter);
    const labels = NoNumbers.collection(adapter);
    const dyn = Dynamic.collection(adapter);

    // Valid where queries
    users.where('name', '==', 'Ada');
    users.where('age', '>=', 20);
    users.where('age', 'in', [10, 20]);
    users.where('age', 'not-in', [30] as const);
    users.where('tags', 'array-contains', 'admin');
    users.where('tags', 'array-contains-any', ['admin', 'mod']);
    users.where('profile.city', '==', 'Seoul');
    users.where('profile.visits', '>', 5);
    users.where('__name__', '==', 'user-1');
    users.where('__name__', 'in', ['user-1', 'user-2']);
    group.where('profile.city', '==', 'Seoul');
    dyn.where('anything.nested', '==', 123);

    // Invalid where queries
    // @ts-expect-error typo field name
    users.where('naem', '==', 'Ada');
    // @ts-expect-error wrong scalar value type
    users.where('age', '==', '20');
    // @ts-expect-error wrong nested scalar value type
    users.where('profile.city', '==', 42);
    // @ts-expect-error wrong 'in' element type
    users.where('age', 'in', ['10']);
    // @ts-expect-error wrong array-contains element type
    users.where('tags', 'array-contains', 123);
    // @ts-expect-error wrong array-contains-any element type
    users.where('tags', 'array-contains-any', [123]);
    // @ts-expect-error array-contains on non-array field
    users.where('age', 'array-contains', 1);
    // @ts-expect-error wrong __name__ value type
    users.where('__name__', '==', 123);

    // orderBy checks
    users.orderBy('age', 'desc');
    users.orderBy('profile.visits');
    users.orderBy('__name__', 'asc');
    group.orderBy('profile.city');
    // @ts-expect-error typo in orderBy
    users.orderBy('missing');

    // select narrowing (including chaining where after select)
    const projected = users.select('name', 'profile.city');
    expectTypeOf(projected.get).returns.toEqualTypeOf<
      Promise<readonly { id: string; name: string; profile: { city: string } }[]>
    >();
    expectTypeOf(projected.first).returns.toEqualTypeOf<
      Promise<{ id: string; name: string; profile: { city: string } } | undefined>
    >();
    expectTypeOf(projected.paginate({ pageSize: 10 })).toEqualTypeOf<
      Promise<{
        readonly items: readonly { id: string; name: string; profile: { city: string } }[];
        readonly nextCursor: readonly unknown[] | undefined;
        readonly hasMore: boolean;
      }>
    >();
    expectTypeOf(projected.stream()).toEqualTypeOf<
      AsyncGenerator<{ id: string; name: string; profile: { city: string } }, void, void>
    >();

    // Filtering after select still checks the full model shape
    const filteredProjected = projected.where('age', '>=', 18);
    expectTypeOf(filteredProjected.get).returns.toEqualTypeOf<
      Promise<readonly { id: string; name: string; profile: { city: string } }[]>
    >();

    // select with optional nested object preserves optionality
    const metaProjected = users.select('name', 'meta.tag');
    expectTypeOf(metaProjected.first).returns.toEqualTypeOf<
      Promise<{ id: string; name: string; meta?: { tag?: string | undefined } | undefined } | undefined>
    >();

    // CollectionGroup select narrowing
    expectTypeOf(group.select('name', 'profile.visits').get).returns.toEqualTypeOf<
      Promise<readonly { id: string; name: string; profile: { visits: number } }[]>
    >();

    // @ts-expect-error typo in select
    users.select('name', 'nonexistent');

    // Aggregations (compile-time only)
    const checkAggregations = () => {
      void users.sum('age');
      void users.sum('profile.visits');
      void users.sum('meta.weight');
      void users.average('age');
      void users.average('profile.rating');
      void users.aggregate({
        n: { type: 'count' },
        totalAge: { type: 'sum', field: 'age' },
        avgVisits: { type: 'average', field: 'profile.visits' },
      });
      void group.sum('profile.visits');
      void group.average('age');
      void labels.count();
      void labels.aggregate({ n: { type: 'count' } });

      // @ts-expect-error sum rejects string field
      void users.sum('name');
      // @ts-expect-error average rejects boolean field
      void users.average('active');
      // @ts-expect-error sum rejects nested string field
      void users.sum('profile.city');
      // @ts-expect-error aggregate sum rejects string field
      void users.aggregate({ bad: { type: 'sum', field: 'name' } });
      // @ts-expect-error aggregate average rejects boolean field
      void users.aggregate({ bad: { type: 'average', field: 'active' } });
      // @ts-expect-error model with no numeric fields rejects sum
      void labels.sum('title');
      // @ts-expect-error model with no numeric fields rejects average
      void labels.average('active');
      // @ts-expect-error model with no numeric fields rejects sum in aggregate
      void labels.aggregate({ bad: { type: 'sum', field: 'title' } });
    };
    void checkAggregations;

    // Update checks (compile-time only — never execute writes on missing doc)
    const doc = users.doc('ada');
    const checkUpdates = () => {
      void doc.update({
        name: 'Grace',
        age: increment(1),
        tags: arrayUnion('vip'),
        note: deleteField(),
        'profile.city': 'Busan',
        'profile.visits': increment(2),
        'meta.weight': 10,
        'meta.tag': deleteField(),
      });
      // @ts-expect-error unknown top-level field
      void doc.update({ typo: 'nope' });
      // @ts-expect-error unknown nested dot-path
      void doc.update({ 'profile.missing': 1 });
      // @ts-expect-error wrong type on nested dot-path
      void doc.update({ 'profile.visits': 'not-a-number' });
    };
    void checkUpdates;
  });
});

describe('auto-meta id, schemas.create, extend, bind, and database types', () => {
  it('auto-includes readonly id when injectId !== false and omits it when injectId: false', () => {
    expectTypeOf<ModelGetData<typeof AutoId>>().toEqualTypeOf<{
      title: string;
      views: number;
      readonly id: string;
    }>();
    expectTypeOf<ModelGetData<typeof NoAutoId>>().toEqualTypeOf<{
      title: string;
      views: number;
    }>();
    // Existing id in schema is preserved without duplicating readonly modifier
    expectTypeOf<ModelGetData<typeof User>['id']>().toEqualTypeOf<string>();

    const noIdAfterExtend = AutoId.extend({ injectId: false });
    expectTypeOf<ModelGetData<typeof noIdAfterExtend>>().toEqualTypeOf<{
      title: string;
      views: number;
    }>();
  });

  it('infers schemas.create input separately from schemas.set and falls back properly', () => {
    const base = z.object({ title: z.string(), count: z.number() });
    const set = z.object({ title: z.string(), count: z.number(), revision: z.number() });
    const create = z.object({ title: z.string(), slug: z.string() });

    const withCreate = defineModel({
      name: 'articles',
      schemas: createModelSchemas({ base, set, create }),
    });
    expectTypeOf<ModelCreateInput<typeof withCreate>>().toEqualTypeOf<{ title: string; slug: string }>();
    expectTypeOf<ModelSetInput<typeof withCreate>>().toEqualTypeOf<{
      title: string;
      count: number | IncrementSentinel;
      revision: number | IncrementSentinel;
    }>();

    const withoutCreate = defineModel({
      name: 'articles_set',
      schemas: createModelSchemas({ base, set }),
    });
    expectTypeOf<ModelCreateInput<typeof withoutCreate>>().toEqualTypeOf<{
      title: string;
      count: number | IncrementSentinel;
      revision: number | IncrementSentinel;
    }>();

    const baseOnly = defineModel({
      name: 'articles_base',
      schemas: createModelSchemas({ base }),
    });
    expectTypeOf<ModelCreateInput<typeof baseOnly>>().toEqualTypeOf<{
      title: string;
      count: number | IncrementSentinel;
    }>();
  });

  it('preserves types across withSubcollections, extend, bind, and createDatabase', () => {
    const comments = defineModel({ name: 'comments', schemas: { base: z.object({ text: z.string() }) } });
    const extended = AutoId.withSubcollections({ comments });
    const adapter = createMemoryAdapter();
    const doc = extended.collection(adapter).doc('p1');
    expectTypeOf(doc.subcollection).parameter(0).toEqualTypeOf<'comments'>();

    const bound = extended.bind(adapter);
    expectTypeOf(bound.doc('p1')).toEqualTypeOf<typeof doc>();

    const db = createDatabase(adapter, { users: User, auto: extended });
    expectTypeOf(db.collections.users.doc('1').get).returns.toEqualTypeOf<Promise<ModelGetData<typeof User> | undefined>>();
    expectTypeOf(db.groups.auto.where('views', '>', 0).get).returns.toEqualTypeOf<Promise<readonly ModelGetData<typeof extended>[]>>();
  });
});

it('accepts nested merge-set data and rejects dotted keys for each write API', () => {
  const adapter = createMemoryAdapter();
  const doc = User.collection(adapter).doc('ada');
  const checkWrites = () => {
    void doc.set({ profile: { name: 'z' } }, { merge: true });
    void doc.set({ profile: { name: 'z' } }, { mergeFields: ['profile.name'] });
    // @ts-expect-error merge-set data must use literal, nested keys
    void doc.set({ 'profile.name': 'z' }, { merge: true });
    // @ts-expect-error only the mask accepts dotted paths
    void doc.set({ 'profile.name': 'z' }, { mergeFields: ['profile.name'] });

    const batch = transaction.batch(adapter);
    batch.set(doc, { profile: { name: 'z', visits: increment(1) } }, { merge: true });
    batch.set(doc, { profile: { name: 'z' } }, { mergeFields: ['profile.name'] });
    // @ts-expect-error batch merge data must use nested keys
    batch.set(doc, { 'profile.name': 'z' }, { merge: true });
    // @ts-expect-error only the mask accepts dotted paths
    batch.set(doc, { 'profile.name': 'z' }, { mergeFields: ['profile.name'] });

    void transaction.run(adapter, tx => {
      tx.set(doc, { profile: { name: 'z' } }, { merge: true });
      tx.set(doc, { profile: { name: 'z' } }, { mergeFields: ['profile.name'] });
      // @ts-expect-error transaction merge data must use nested keys
      tx.set(doc, { 'profile.name': 'z' }, { merge: true });
      // @ts-expect-error only the mask accepts dotted paths
      tx.set(doc, { 'profile.name': 'z' }, { mergeFields: ['profile.name'] });
    });
  };
  void checkWrites;
});

describe('Round 3 type-safety regressions', () => {
  it('excludes undefined from WhereValue and DotUpdateData leaf types', () => {
    type Doc = {
      bio?: string;
      profile?: { city: string };
    };
    expectTypeOf<WhereValue<PathValue<Doc, 'bio'>, '=='>>().toEqualTypeOf<string>();
    expectTypeOf<WhereValue<PathValue<Doc, 'profile.city'>, '=='>>().toEqualTypeOf<string>();

    // @ts-expect-error undefined is invalid in Firestore dot-updates
    const badUpdate: DotUpdateData<Doc> = { 'profile.city': undefined };
    void badUpdate;
  });

  it('preserves active/trashed scopes when Model.extend receives softDelete: undefined', () => {
    const Soft = defineModel({
      name: 'r3_soft_types',
      schema: z.object({ title: z.string() }),
      softDelete: true,
    });
    const Ext = Soft.extend({ softDelete: undefined });
    expectTypeOf(Ext.scopes).toHaveProperty('active');
    expectTypeOf(Ext.scopes).toHaveProperty('trashed');
  });

  it('includes id on ArchiveCollection.find() and findOne() without select', async () => {
    const adapter = createMemoryAdapter();
    const archive = AutoId.collection(adapter).archiveCollection();
    const checkTypes = async () => {
      const list = await archive.find();
      const one = await archive.findOne();
      expectTypeOf(list[0]!.id).toEqualTypeOf<string>();
      expectTypeOf(one?.id).toEqualTypeOf<string | undefined>();
    };
    void checkTypes;
  });
});

describe('Round 4 type-safety regressions', () => {
  it('excludes undefined from array-contains and array-contains-any element types', () => {
    type WithUndef = (string | undefined)[];
    expectTypeOf<WhereValue<WithUndef, 'array-contains'>>().toEqualTypeOf<string>();
    expectTypeOf<WhereValue<WithUndef, 'array-contains-any'>>().toEqualTypeOf<readonly string[]>();
  });
});
