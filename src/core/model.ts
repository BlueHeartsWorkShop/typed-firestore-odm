import type { FirestoreAdapter } from '../adapters/types';
import { ConverterPipeline } from '../converters/pipeline';
import type { ConverterPipelineOptions, FieldTransform, LifecycleHooks, TimestampOptions } from '../converters/pipeline';
import { assertMigrations } from '../converters/migrations';
import type { SoftDeleteConfig } from '../converters/soft-delete';
import { createTypeGuard } from '../schema/standard-schema';
import type {
  AnyStandardSchema, InferBaseData, InferCreateInput, InferGetInput, InferSchemaInput, InferSetInput, SchemaSet,
} from '../types/schema';
import { isPlainObject, setOwnProperty } from '../types/plain-object';
import { CollectionGroup } from './collection-group';
import { ArchiveCollection, Collection, type Document } from './references';
import { assertPathSegment } from './conversion';
import type { AnyModel, DocumentKeySpec, ModelRelations, ModelScopes, RelationDefinition, ScopeDefinitions, ScopeQuery, TransitionMap } from './model-types';

export type {
  AnyModel, BoundScopes, DocumentKeySpec, ModelArchivedData, ModelCreateInput, ModelGetData, ModelMergeSetInput, ModelRelations, ModelScope, ModelScopes,
  ModelSetInput, ModelSubcollections, ModelUpdateInput, RelationDefinition, ScopeDefinitions, ScopeQuery, TransitionMap,
} from './model-types';

type Prettify<T> = { [K in keyof T]: T[K] } & {};

type IsEmptySubcollections<T extends Record<string, AnyModel>> =
  string extends keyof T
    ? [T[string]] extends [never] ? true : false
    : [keyof T] extends [never] ? true : false;

type MergeSubcollections<TBase extends Record<string, AnyModel>, TExtra extends Record<string, AnyModel>> =
  IsEmptySubcollections<TExtra> extends true
    ? TBase
    : IsEmptySubcollections<TBase> extends true
      ? TExtra
      : Prettify<Omit<TBase, keyof TExtra> & TExtra>;

type MergeScopes<TBase extends ModelScopes, TExtra extends ModelScopes> =
  [keyof TExtra] extends [never]
    ? TBase
    : [keyof TBase] extends [never]
      ? TExtra
      : Prettify<Omit<TBase, keyof TExtra> & TExtra>;

type ResolveSoftDelete<
  TBase extends SoftDeleteConfig | undefined,
  TNext extends SoftDeleteConfig | undefined,
> = [Exclude<TNext, undefined>] extends [never]
  ? TBase
  : undefined extends TNext
    ? Exclude<TNext, undefined> | TBase
    : TNext;

type ModelScopeSet<
  TSchemas extends SchemaSet,
  TInjectId extends boolean,
  TScopes extends ModelScopes,
  TSoftDelete extends SoftDeleteConfig | undefined,
> = [TSoftDelete] extends [true | { readonly enabled?: true | undefined; readonly field?: string }]
  ? MergeScopes<{
      readonly active: (query: ScopeQuery<TSchemas, TInjectId>) => ScopeQuery<TSchemas, TInjectId>;
      readonly trashed: (query: ScopeQuery<TSchemas, TInjectId>) => ScopeQuery<TSchemas, TInjectId>;
    }, TScopes>
  : TScopes;

type IsAny<T> = 0 extends (1 & T) ? true : false;
type UntypedFieldTransforms = Readonly<Record<string, FieldTransform | undefined>>;

/** `transforms` keyed by the fields of the base schema, when those are statically known. */
export type ModelFieldTransforms<TSchemas> =
  IsAny<InferBaseData<TSchemas>> extends true
    ? UntypedFieldTransforms
    : string extends keyof InferBaseData<TSchemas>
      ? UntypedFieldTransforms
      : {
          readonly [K in keyof InferBaseData<TSchemas>]?:
            FieldTransform<Exclude<InferBaseData<TSchemas>[K], undefined>> | undefined;
        };

function mergeArrays<T>(base?: readonly T[], extra?: readonly T[]): readonly T[] | undefined {
  if (base === undefined && extra === undefined) return undefined;
  return [...(base ?? []), ...(extra ?? [])];
}

function mergeUnique(base?: readonly string[], extra?: readonly string[]): readonly string[] | undefined {
  if (base === undefined && extra === undefined) return undefined;
  return [...new Set([...(base ?? []), ...(extra ?? [])])];
}

function stripUndefined<T extends object>(obj: T): Partial<T> {
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(obj)) {
    if (value !== undefined) setOwnProperty(result, key, value);
  }
  return result as Partial<T>;
}

function mergeRecords<T extends object>(base: T | undefined, extra: T | undefined): T | undefined {
  if (base === undefined) return extra === undefined ? undefined : (stripUndefined(extra) as T);
  if (extra === undefined) return base;
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(base)) {
    setOwnProperty(result, key, value);
  }
  for (const [key, value] of Object.entries(extra)) {
    if (value !== undefined) setOwnProperty(result, key, value);
  }
  return result as T;
}

export interface ModelOptions<
  TName extends string,
  TSchemas extends SchemaSet,
  TSubcollections extends Record<string, AnyModel> = Record<string, never>,
  TInjectId extends boolean = true,
  TScopes extends ModelScopes = ModelScopes,
> extends Omit<ConverterPipelineOptions<TSchemas>, 'transforms'> {
  readonly name: TName;
  readonly schemas: TSchemas;
  readonly archiveCollectionName?: string | undefined;
  /** Alias of `archiveCollectionName`, which takes precedence when both are given. */
  readonly archive?: string | undefined;
  readonly subcollections?: TSubcollections | undefined;
  readonly injectId?: TInjectId | undefined;
  readonly transforms?: ModelFieldTransforms<NoInfer<TSchemas>> | undefined;
  readonly scopes?: TScopes | undefined;
  readonly relations?: ModelRelations | undefined;
  readonly transitions?: TransitionMap | undefined;
  readonly key?: DocumentKeySpec | undefined;
}

/** `ModelOptions` written with `schema: X` instead of `schemas: { base: X }`. */
export interface ModelShorthandOptions<
  TName extends string,
  TBase extends AnyStandardSchema,
  TSubcollections extends Record<string, AnyModel> = Record<string, never>,
  TInjectId extends boolean = true,
  TScopes extends ModelScopes = ModelScopes,
> extends Omit<ModelOptions<TName, { readonly base: TBase }, TSubcollections, TInjectId, TScopes>, 'schemas'> {
  readonly schema: TBase;
  readonly schemas?: never;
}

export interface ModelExtendOptions<
  TName extends string,
  TSchemas extends SchemaSet,
  TSubcollections extends Record<string, AnyModel>,
  TInjectId extends boolean,
  TScopes extends ModelScopes = ModelScopes,
> extends Omit<
  Partial<ModelOptions<TName, TSchemas, TSubcollections, TInjectId, TScopes>>,
  'name' | 'schemas' | 'subcollections' | 'injectId' | 'scopes'
> {
  readonly name?: TName | undefined;
  readonly schemas?: TSchemas | undefined;
  readonly subcollections?: TSubcollections | undefined;
  readonly injectId?: TInjectId | undefined;
  readonly scopes?: TScopes | undefined;
}

export interface BoundModel<TModel extends AnyModel> {
  readonly model: TModel;
  readonly adapter: FirestoreAdapter;
  readonly collection: Collection<TModel>;
  doc(id?: string): Document<TModel>;
  collectionGroup(): CollectionGroup<TModel>;
  archiveCollection(path?: string): ArchiveCollection<TModel>;
}

export class Model<
  TName extends string,
  TSchemas extends SchemaSet,
  TSubcollections extends Record<string, AnyModel> = Record<string, never>,
  TInjectId extends boolean = true,
  TScopes extends ModelScopes = Record<never, never>,
  TSoftDelete extends SoftDeleteConfig | undefined = undefined,
> implements AnyModel {
  readonly name: TName;
  readonly schemas: TSchemas;
  readonly pipeline: ConverterPipeline<TSchemas>;
  readonly archiveCollectionName: string;
  readonly subcollections: TSubcollections;
  readonly injectId: TInjectId;
  readonly scopes: ModelScopeSet<TSchemas, TInjectId, TScopes, TSoftDelete>;
  readonly relations: ModelRelations;
  readonly transitions: TransitionMap;
  readonly key: DocumentKeySpec | undefined;
  readonly options: ModelOptions<TName, TSchemas, TSubcollections, TInjectId, TScopes>;
  readonly isBase: (value: unknown) => value is InferSchemaInput<TSchemas['base']>;
  readonly isGet: (value: unknown) => value is InferGetInput<TSchemas>;
  readonly isSet: (value: unknown) => value is InferSetInput<TSchemas>;
  readonly isCreate: (value: unknown) => value is InferCreateInput<TSchemas>;

  constructor(options: ModelOptions<TName, TSchemas, TSubcollections, TInjectId, TScopes> & {
    readonly softDelete?: TSoftDelete | undefined;
  }) {
    this.options = options;
    this.name = options.name;
    this.schemas = options.schemas;
    this.pipeline = new ConverterPipeline(options as unknown as ConverterPipelineOptions<TSchemas>);
    this.archiveCollectionName = options.archiveCollectionName ?? options.archive ?? `archived_${this.name}`;
    this.subcollections = options.subcollections ?? ({} as TSubcollections);
    this.injectId = (options.injectId ?? true) as TInjectId;
    const { deletedAtField } = this.pipeline;
    this.scopes = (deletedAtField === undefined ? options.scopes ?? {} : {
      active: (q: ScopeQuery<SchemaSet, boolean>) => q.where(deletedAtField, '==', null),
      trashed: (q: ScopeQuery<SchemaSet, boolean>) => q.onlyDeleted(),
      ...options.scopes,
    }) as typeof this.scopes;
    this.relations = options.relations ?? {};
    this.transitions = options.transitions ?? {};
    this.key = options.key;

    assertPathSegment(this.name, 'Collection name');
    assertPathSegment(this.archiveCollectionName, 'Archive collection name');

    const { base, get = base, set = base, create = set } = this.schemas;
    this.isBase = /* @__PURE__ */ createTypeGuard(base) as typeof this.isBase;
    this.isGet = /* @__PURE__ */ createTypeGuard(get) as typeof this.isGet;
    this.isSet = /* @__PURE__ */ createTypeGuard(set) as typeof this.isSet;
    this.isCreate = /* @__PURE__ */ createTypeGuard(create) as typeof this.isCreate;
  }

  withSubcollections<const TExtra extends Record<string, AnyModel>>(
    subcollections: TExtra,
  ): Model<TName, TSchemas, MergeSubcollections<TSubcollections, TExtra>, TInjectId, TScopes, TSoftDelete> {
    return new Model<TName, TSchemas, MergeSubcollections<TSubcollections, TExtra>, TInjectId, TScopes, TSoftDelete>({
      ...this.options,
      softDelete: this.options.softDelete as TSoftDelete,
      subcollections: {
        ...this.subcollections,
        ...subcollections,
      } as MergeSubcollections<TSubcollections, TExtra>,
    });
  }

  extend<
    const TNextName extends string = TName,
    TNextSchemas extends SchemaSet = TSchemas,
    const TExtraSub extends Record<string, AnyModel> = Record<string, never>,
    TNextInjectId extends boolean = TInjectId,
    TExtraScopes extends ModelScopes = Record<never, never>,
    const TNextSoftDelete extends SoftDeleteConfig | undefined = TSoftDelete,
  >(
    overrides: ModelExtendOptions<TNextName, TNextSchemas, TExtraSub, TNextInjectId, TExtraScopes> & {
      readonly softDelete?: TNextSoftDelete | undefined;
    },
  ): Model<
    TNextName, TNextSchemas, MergeSubcollections<TSubcollections, TExtraSub>, TNextInjectId, MergeScopes<TScopes, TExtraScopes>,
    ResolveSoftDelete<TSoftDelete, TNextSoftDelete>
  > {
    const {
      transforms: baseTransforms, hooks: baseHooks, scopes: baseScopes, fieldSchemas: baseFieldSchemas,
      timestamps: baseTimestamps, relations: baseRelations, transitions: baseTransitions,
      derive: baseDerive, computed: baseComputed, optimisticLock: baseOptimisticLock, ...base
    } = this.options;
    const {
      transforms: nextTransforms, hooks: nextHooks, scopes: nextScopes, fieldSchemas: nextFieldSchemas,
      timestamps: nextTimestamps, relations: nextRelations, transitions: nextTransitions,
      derive: nextDerive, computed: nextComputed, optimisticLock: nextOptimisticLock, ...next
    } = overrides;
    const readFilters = mergeArrays(base.readFilters, next.readFilters);
    const writeFilters = mergeArrays(base.writeFilters, next.writeFilters);
    const migrations = mergeArrays(base.migrations, next.migrations);
    assertMigrations(migrations);
    const ignoreAttributesAtUpdate = mergeUnique(base.ignoreAttributesAtUpdate, next.ignoreAttributesAtUpdate);
    // Either spelling in the overrides replaces either spelling in the base.
    const archiveCollectionName =
      next.archiveCollectionName ?? next.archive ?? base.archiveCollectionName ?? base.archive;
    const transforms = mergeRecords<object>(baseTransforms, nextTransforms) as
      ModelFieldTransforms<TNextSchemas> | undefined;
    const hooks = mergeRecords<LifecycleHooks>(baseHooks, nextHooks);
    const scopes = mergeRecords<ModelScopes>(baseScopes, nextScopes) as
      MergeScopes<TScopes, TExtraScopes> | undefined;
    const relations = mergeRecords<ModelRelations>(baseRelations, nextRelations);
    const transitions = mergeRecords<TransitionMap>(baseTransitions, nextTransitions);
    const derive = mergeRecords(baseDerive, nextDerive);
    const computed = mergeRecords(baseComputed, nextComputed);
    const fieldSchemas = mergeRecords(baseFieldSchemas, nextFieldSchemas);
    let optimisticLock = baseOptimisticLock;
    if (nextOptimisticLock !== undefined) {
      if (typeof nextOptimisticLock === 'boolean') {
        optimisticLock = nextOptimisticLock;
      } else if (isPlainObject(baseOptimisticLock)) {
        optimisticLock = mergeRecords(baseOptimisticLock, nextOptimisticLock);
      } else {
        optimisticLock = stripUndefined(nextOptimisticLock);
      }
    }
    const subcollections = (mergeRecords<Record<string, AnyModel>>(this.subcollections, next.subcollections) ?? {}) as
      MergeSubcollections<TSubcollections, TExtraSub>;
    let timestamps: ConverterPipelineOptions['timestamps'] = baseTimestamps;
    if (nextTimestamps !== undefined) {
      if (typeof nextTimestamps === 'boolean') {
        timestamps = nextTimestamps;
      } else if (nextTimestamps.enabled === false) {
        timestamps = (isPlainObject(baseTimestamps)
          ? { ...baseTimestamps, ...stripUndefined(nextTimestamps) }
          : stripUndefined(nextTimestamps)) as TimestampOptions;
      } else if (isPlainObject(baseTimestamps)) {
        timestamps = mergeRecords<TimestampOptions>(baseTimestamps as TimestampOptions, nextTimestamps);
      } else if (baseTimestamps === false && nextTimestamps.enabled === undefined) {
        timestamps = { ...stripUndefined(nextTimestamps), enabled: false } as TimestampOptions;
      } else {
        timestamps = stripUndefined(nextTimestamps) as TimestampOptions;
      }
    }

    const defaultImmutableFields = (): readonly string[] => {
      if (timestamps === false) return [];
      const options: TimestampOptions | undefined = typeof timestamps === 'object' ? timestamps : undefined;
      if (options?.enabled === false) return [];
      return [options?.createdAtField ?? 'createdAt'];
    };
    const immutableFields = next.immutableFields !== undefined
      ? (next.immutableFields.length === 0 ? [] : mergeUnique(base.immutableFields ?? defaultImmutableFields(), next.immutableFields))
      : base.immutableFields;
    const definedNext = stripUndefined(next);
    return new Model<
      TNextName, TNextSchemas, MergeSubcollections<TSubcollections, TExtraSub>, TNextInjectId, MergeScopes<TScopes, TExtraScopes>,
      ResolveSoftDelete<TSoftDelete, TNextSoftDelete>
    >({
      ...base,
      ...definedNext,
      name: (next.name ?? base.name) as TNextName,
      schemas: (next.schemas ?? base.schemas) as TNextSchemas,
      subcollections,
      injectId: (next.injectId ?? base.injectId) as TNextInjectId,
      schemaVersion: next.schemaVersion ?? base.schemaVersion,
      versionField: next.versionField ?? base.versionField,
      softDelete: (next.softDelete ?? base.softDelete) as never,
      ...(timestamps === undefined ? {} : { timestamps }),
      ...(migrations === undefined ? {} : { migrations }),
      ...(readFilters === undefined ? {} : { readFilters }),
      ...(writeFilters === undefined ? {} : { writeFilters }),
      ...(immutableFields === undefined ? {} : { immutableFields }),
      ...(ignoreAttributesAtUpdate === undefined ? {} : { ignoreAttributesAtUpdate }),
      ...(archiveCollectionName === undefined ? {} : { archiveCollectionName }),
      ...(transforms === undefined ? {} : { transforms }),
      ...(hooks === undefined ? {} : { hooks }),
      ...(scopes === undefined ? {} : { scopes }),
      ...(relations === undefined ? {} : { relations }),
      ...(transitions === undefined ? {} : { transitions }),
      ...(derive === undefined ? {} : { derive }),
      ...(computed === undefined ? {} : { computed }),
      ...(optimisticLock === undefined ? {} : { optimisticLock }),
      ...(fieldSchemas === undefined ? {} : { fieldSchemas }),
    });
  }

  collection(adapter: FirestoreAdapter, path: string = this.name): Collection<this> {
    return new Collection(this, adapter, path);
  }

  collectionGroup(adapter: FirestoreAdapter): CollectionGroup<this> {
    return new CollectionGroup(this, adapter);
  }

  archiveCollection(adapter: FirestoreAdapter, path = this.archiveCollectionName): ArchiveCollection<this> {
    return new ArchiveCollection(this, adapter, path);
  }

  bind(adapter: FirestoreAdapter, path: string = this.name): BoundModel<this> {
    const collection = this.collection(adapter, path);
    return {
      model: this,
      adapter,
      collection,
      doc: (id?: string) => collection.doc(id),
      collectionGroup: () => this.collectionGroup(adapter),
      archiveCollection: (archivePath?: string) =>
        archivePath === undefined ? collection.archiveCollection() : this.archiveCollection(adapter, archivePath),
    };
  }
}

export function defineModel<
  const TName extends string,
  TBase extends AnyStandardSchema,
  const TSubcollections extends Record<string, AnyModel> = Record<string, never>,
  TInjectId extends boolean = true,
  TScopes extends ModelScopes = Record<never, never>,
  const TSoftDelete extends SoftDeleteConfig | undefined = undefined,
>(
  options: ModelShorthandOptions<TName, TBase, TSubcollections, TInjectId, TScopes> & {
    readonly scopes?: ScopeDefinitions<{ readonly base: TBase }, TInjectId> & TScopes;
    readonly softDelete?: TSoftDelete | undefined;
  },
): Model<TName, { readonly base: TBase }, TSubcollections, TInjectId, TScopes, TSoftDelete>;
export function defineModel<
  const TName extends string,
  TSchemas extends SchemaSet,
  const TSubcollections extends Record<string, AnyModel> = Record<string, never>,
  TInjectId extends boolean = true,
  TScopes extends ModelScopes = Record<never, never>,
  const TSoftDelete extends SoftDeleteConfig | undefined = undefined,
>(
  options: ModelOptions<TName, TSchemas, TSubcollections, TInjectId, TScopes> & {
    readonly scopes?: ScopeDefinitions<TSchemas, TInjectId> & TScopes;
    readonly softDelete?: TSoftDelete | undefined;
  },
): Model<TName, TSchemas, TSubcollections, TInjectId, TScopes, TSoftDelete>;
export function defineModel(options: any): any {
  if (options.schema === undefined) return new Model(options);
  const { schema, ...rest } = options;
  return new Model({ ...rest, schemas: { base: schema } });
}
