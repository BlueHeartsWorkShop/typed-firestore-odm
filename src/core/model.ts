import type { FirestoreAdapter } from '../adapters/types';
import { ConverterPipeline } from '../converters/pipeline';
import type { ConverterPipelineOptions } from '../converters/pipeline';
import { createTypeGuard } from '../schema/standard-schema';
import type { TimestampLike, UpdateData, WithFieldValue } from '../types/firestore';
import type {
  InferBaseData, InferCreateInput, InferGetData, InferGetInput, InferSchemaInput, InferSetInput, SchemaSet,
} from '../types/schema';
import { ArchiveCollection } from './archive-collection';
import { Collection } from './collection';
import { CollectionGroup } from './collection-group';
import { assertPathSegment } from './conversion';
import type { Document } from './document';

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

function mergeArrays<T>(base?: readonly T[], extra?: readonly T[]): readonly T[] | undefined {
  if (base === undefined && extra === undefined) return undefined;
  return [...(base ?? []), ...(extra ?? [])];
}

function mergeUnique(base?: readonly string[], extra?: readonly string[]): readonly string[] | undefined {
  if (base === undefined && extra === undefined) return undefined;
  return [...new Set([...(base ?? []), ...(extra ?? [])])];
}

export interface AnyModel {
  readonly name: string;
  readonly schemas: SchemaSet;
  readonly pipeline: ConverterPipeline;
  readonly archiveCollectionName: string;
  readonly subcollections: Record<string, AnyModel>;
  readonly injectId?: boolean | undefined;
}

export interface ModelOptions<
  TName extends string,
  TSchemas extends SchemaSet,
  TSubcollections extends Record<string, AnyModel> = Record<string, never>,
  TInjectId extends boolean = true,
> extends ConverterPipelineOptions<TSchemas> {
  readonly name: TName;
  readonly schemas: TSchemas;
  readonly archiveCollectionName?: string | undefined;
  readonly subcollections?: TSubcollections | undefined;
  readonly injectId?: TInjectId | undefined;
}

export interface ModelExtendOptions<
  TName extends string,
  TSchemas extends SchemaSet,
  TSubcollections extends Record<string, AnyModel>,
  TInjectId extends boolean,
> extends Omit<
  Partial<ModelOptions<TName, TSchemas, TSubcollections, TInjectId>>,
  'name' | 'schemas' | 'subcollections' | 'injectId'
> {
  readonly name?: TName | undefined;
  readonly schemas?: TSchemas | undefined;
  readonly subcollections?: TSubcollections | undefined;
  readonly injectId?: TInjectId | undefined;
}

export interface BoundModel<TModel extends AnyModel> {
  readonly model: TModel;
  readonly adapter: FirestoreAdapter;
  readonly collection: Collection<TModel>;
  doc(id?: string): Document<TModel>;
  collectionGroup(): CollectionGroup<TModel>;
  archiveCollection(path?: string): ArchiveCollection<TModel>;
}

type InjectIdMeta<T, TInjectId extends boolean | undefined> =
  TInjectId extends false
    ? T
    : 'id' extends keyof T
      ? T
      : T extends object
        ? Prettify<T & { readonly id: string }>
        : T;

export type ModelGetData<M extends AnyModel> = InjectIdMeta<InferGetData<M['schemas']>, M['injectId']>;
export type ModelSetInput<M extends AnyModel> = WithFieldValue<InferSetInput<M['schemas']>>;
export type ModelCreateInput<M extends AnyModel> = WithFieldValue<InferCreateInput<M['schemas']>>;
type PartialWrite<T> = T extends object ? UpdateData<T> : never;
export type ModelUpdateInput<M extends AnyModel> = PartialWrite<InferSetInput<M['schemas']>>;
export type ModelArchivedData<M extends AnyModel> = Omit<InferBaseData<M['schemas']>, 'id'> & {
  readonly archivedAt?: TimestampLike;
};
export type ModelSubcollections<M extends AnyModel> = M['subcollections'];

export class Model<
  TName extends string,
  TSchemas extends SchemaSet,
  TSubcollections extends Record<string, AnyModel> = Record<string, never>,
  TInjectId extends boolean = true,
> implements AnyModel {
  readonly name: TName;
  readonly schemas: TSchemas;
  readonly pipeline: ConverterPipeline<TSchemas>;
  readonly archiveCollectionName: string;
  readonly subcollections: TSubcollections;
  readonly injectId: TInjectId;
  readonly options: ModelOptions<TName, TSchemas, TSubcollections, TInjectId>;
  readonly isBase: (value: unknown) => value is InferSchemaInput<TSchemas['base']>;
  readonly isGet: (value: unknown) => value is InferGetInput<TSchemas>;
  readonly isSet: (value: unknown) => value is InferSetInput<TSchemas>;
  readonly isCreate: (value: unknown) => value is InferCreateInput<TSchemas>;

  constructor(options: ModelOptions<TName, TSchemas, TSubcollections, TInjectId>) {
    this.options = options;
    this.name = options.name;
    this.schemas = options.schemas;
    this.pipeline = new ConverterPipeline(options);
    this.archiveCollectionName = options.archiveCollectionName ?? `archived_${this.name}`;
    this.subcollections = options.subcollections ?? ({} as TSubcollections);
    this.injectId = (options.injectId ?? true) as TInjectId;

    assertPathSegment(this.name, 'Collection name');
    assertPathSegment(this.archiveCollectionName, 'Archive collection name');

    const { base, get = base, set = base, create = set } = this.schemas;
    this.isBase = createTypeGuard(base) as typeof this.isBase;
    this.isGet = createTypeGuard(get) as typeof this.isGet;
    this.isSet = createTypeGuard(set) as typeof this.isSet;
    this.isCreate = createTypeGuard(create) as typeof this.isCreate;
  }

  withSubcollections<const TExtra extends Record<string, AnyModel>>(
    subcollections: TExtra,
  ): Model<TName, TSchemas, MergeSubcollections<TSubcollections, TExtra>, TInjectId> {
    return new Model({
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
  >(
    overrides: ModelExtendOptions<TNextName, TNextSchemas, TExtraSub, TNextInjectId>,
  ): Model<TNextName, TNextSchemas, MergeSubcollections<TSubcollections, TExtraSub>, TNextInjectId> {
    const base = this.options;
    const readFilters = mergeArrays(base.readFilters, overrides.readFilters);
    const writeFilters = mergeArrays(base.writeFilters, overrides.writeFilters);
    const immutableFields = overrides.immutableFields === undefined
      ? base.immutableFields
      : mergeUnique(base.immutableFields ?? ['id', 'createdAt'], overrides.immutableFields);
    const ignoreAttributesAtUpdate = mergeUnique(base.ignoreAttributesAtUpdate, overrides.ignoreAttributesAtUpdate);
    const subcollections = {
      ...this.subcollections,
      ...overrides.subcollections,
    } as MergeSubcollections<TSubcollections, TExtraSub>;

    return new Model({
      ...base,
      ...overrides,
      name: (overrides.name ?? base.name) as TNextName,
      schemas: (overrides.schemas ?? base.schemas) as TNextSchemas,
      subcollections,
      injectId: (overrides.injectId ?? base.injectId) as TNextInjectId,
      ...(readFilters === undefined ? {} : { readFilters }),
      ...(writeFilters === undefined ? {} : { writeFilters }),
      ...(immutableFields === undefined ? {} : { immutableFields }),
      ...(ignoreAttributesAtUpdate === undefined ? {} : { ignoreAttributesAtUpdate }),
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
  TSchemas extends SchemaSet,
  const TSubcollections extends Record<string, AnyModel> = Record<string, never>,
  TInjectId extends boolean = true,
>(
  options: ModelOptions<TName, TSchemas, TSubcollections, TInjectId>,
): Model<TName, TSchemas, TSubcollections, TInjectId> {
  return new Model(options);
}
