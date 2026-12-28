import type { FirestoreAdapter } from '../adapters/types';
import { ConverterPipeline } from '../converters/pipeline';
import type { ConverterPipelineOptions, FieldTransform, LifecycleHooks } from '../converters/pipeline';
import { createTypeGuard } from '../schema/standard-schema';
import type {
  AnyStandardSchema, InferBaseData, InferCreateInput, InferGetInput, InferSchemaInput, InferSetInput, SchemaSet,
} from '../types/schema';
import { CollectionGroup } from './collection-group';
import { ArchiveCollection, Collection, type Document } from './references';
import { assertPathSegment } from './conversion';
import type { AnyModel, ModelScopes, ScopeDefinitions } from './model-types';

export type {
  AnyModel, BoundScopes, ModelArchivedData, ModelCreateInput, ModelGetData, ModelMergeSetInput, ModelScope, ModelScopes,
  ModelSetInput, ModelSubcollections, ModelUpdateInput, ScopeDefinitions, ScopeQuery,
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

function mergeRecords<T extends object>(base: T | undefined, extra: T | undefined): T | undefined {
  if (base === undefined) return extra;
  if (extra === undefined) return base;
  return { ...base, ...extra };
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
> implements AnyModel {
  readonly name: TName;
  readonly schemas: TSchemas;
  readonly pipeline: ConverterPipeline<TSchemas>;
  readonly archiveCollectionName: string;
  readonly subcollections: TSubcollections;
  readonly injectId: TInjectId;
  readonly scopes: TScopes;
  readonly options: ModelOptions<TName, TSchemas, TSubcollections, TInjectId, TScopes>;
  readonly isBase: (value: unknown) => value is InferSchemaInput<TSchemas['base']>;
  readonly isGet: (value: unknown) => value is InferGetInput<TSchemas>;
  readonly isSet: (value: unknown) => value is InferSetInput<TSchemas>;
  readonly isCreate: (value: unknown) => value is InferCreateInput<TSchemas>;

  constructor(options: ModelOptions<TName, TSchemas, TSubcollections, TInjectId, TScopes>) {
    this.options = options;
    this.name = options.name;
    this.schemas = options.schemas;
    this.pipeline = new ConverterPipeline(options as unknown as ConverterPipelineOptions<TSchemas>);
    this.archiveCollectionName = options.archiveCollectionName ?? options.archive ?? `archived_${this.name}`;
    this.subcollections = options.subcollections ?? ({} as TSubcollections);
    this.injectId = (options.injectId ?? true) as TInjectId;
    this.scopes = options.scopes ?? ({} as TScopes);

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
  ): Model<TName, TSchemas, MergeSubcollections<TSubcollections, TExtra>, TInjectId, TScopes> {
    return new Model<TName, TSchemas, MergeSubcollections<TSubcollections, TExtra>, TInjectId, TScopes>({
      ...this.options,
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
  >(
    overrides: ModelExtendOptions<TNextName, TNextSchemas, TExtraSub, TNextInjectId, TExtraScopes>,
  ): Model<
    TNextName, TNextSchemas, MergeSubcollections<TSubcollections, TExtraSub>, TNextInjectId, MergeScopes<TScopes, TExtraScopes>
  > {
    const { transforms: baseTransforms, hooks: baseHooks, scopes: baseScopes, fieldSchemas: baseFieldSchemas, ...base } = this.options;
    const { transforms: nextTransforms, hooks: nextHooks, scopes: nextScopes, fieldSchemas: nextFieldSchemas, ...next } = overrides;
    const readFilters = mergeArrays(base.readFilters, next.readFilters);
    const writeFilters = mergeArrays(base.writeFilters, next.writeFilters);
    const immutableFields = next.immutableFields === undefined
      ? base.immutableFields
      : mergeUnique(base.immutableFields ?? ['createdAt'], next.immutableFields);
    const ignoreAttributesAtUpdate = mergeUnique(base.ignoreAttributesAtUpdate, next.ignoreAttributesAtUpdate);
    // Either spelling in the overrides replaces either spelling in the base.
    const archiveCollectionName =
      next.archiveCollectionName ?? next.archive ?? base.archiveCollectionName ?? base.archive;
    const transforms = mergeRecords<object>(baseTransforms, nextTransforms) as
      ModelFieldTransforms<TNextSchemas> | undefined;
    const hooks = mergeRecords<LifecycleHooks>(baseHooks, nextHooks);
    const scopes = mergeRecords<ModelScopes>(baseScopes, nextScopes) as
      MergeScopes<TScopes, TExtraScopes> | undefined;
    const fieldSchemas = mergeRecords(baseFieldSchemas, nextFieldSchemas);
    const subcollections = {
      ...this.subcollections,
      ...next.subcollections,
    } as MergeSubcollections<TSubcollections, TExtraSub>;

    return new Model<
      TNextName, TNextSchemas, MergeSubcollections<TSubcollections, TExtraSub>, TNextInjectId, MergeScopes<TScopes, TExtraScopes>
    >({
      ...base,
      ...next,
      name: (next.name ?? base.name) as TNextName,
      schemas: (next.schemas ?? base.schemas) as TNextSchemas,
      subcollections,
      injectId: (next.injectId ?? base.injectId) as TNextInjectId,
      ...(readFilters === undefined ? {} : { readFilters }),
      ...(writeFilters === undefined ? {} : { writeFilters }),
      ...(immutableFields === undefined ? {} : { immutableFields }),
      ...(ignoreAttributesAtUpdate === undefined ? {} : { ignoreAttributesAtUpdate }),
      ...(archiveCollectionName === undefined ? {} : { archiveCollectionName }),
      ...(transforms === undefined ? {} : { transforms }),
      ...(hooks === undefined ? {} : { hooks }),
      ...(scopes === undefined ? {} : { scopes }),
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
>(
  options: ModelShorthandOptions<TName, TBase, TSubcollections, TInjectId, TScopes> & {
    readonly scopes?: ScopeDefinitions<{ readonly base: TBase }, TInjectId> & TScopes;
  },
): Model<TName, { readonly base: TBase }, TSubcollections, TInjectId, TScopes>;
export function defineModel<
  const TName extends string,
  TSchemas extends SchemaSet,
  const TSubcollections extends Record<string, AnyModel> = Record<string, never>,
  TInjectId extends boolean = true,
  TScopes extends ModelScopes = Record<never, never>,
>(
  options: ModelOptions<TName, TSchemas, TSubcollections, TInjectId, TScopes> & {
    readonly scopes?: ScopeDefinitions<TSchemas, TInjectId> & TScopes;
  },
): Model<TName, TSchemas, TSubcollections, TInjectId, TScopes>;
export function defineModel(options: any): any {
  if (options.schema === undefined) return new Model(options);
  const { schema, ...rest } = options;
  return new Model({ ...rest, schemas: { base: schema } });
}
