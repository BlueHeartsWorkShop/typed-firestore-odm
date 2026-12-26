import type { FirestoreAdapter } from '../adapters/types';
import { ConverterPipeline } from '../converters/pipeline';
import type { ConverterPipelineOptions } from '../converters/pipeline';
import { createTypeGuard } from '../schema/standard-schema';
import type { TimestampLike, UpdateData, WithFieldValue } from '../types/firestore';
import type {
  InferBaseData, InferGetData, InferGetInput, InferSchemaInput, InferSetInput, SchemaSet,
} from '../types/schema';
import { ArchiveCollection } from './archive-collection';
import { Collection } from './collection';
import { CollectionGroup } from './collection-group';
import { assertPathSegment } from './conversion';

export interface AnyModel {
  readonly name: string;
  readonly schemas: SchemaSet;
  readonly pipeline: ConverterPipeline;
  readonly archiveCollectionName: string;
  readonly subcollections: Record<string, AnyModel>;
}

export interface ModelOptions<
  TName extends string,
  TSchemas extends SchemaSet,
  TSubcollections extends Record<string, AnyModel> = Record<string, never>,
> extends ConverterPipelineOptions<TSchemas> {
  readonly name: TName;
  readonly schemas: TSchemas;
  readonly archiveCollectionName?: string | undefined;
  readonly subcollections?: TSubcollections | undefined;
}

export type ModelGetData<M extends AnyModel> = InferGetData<M['schemas']>;
export type ModelSetInput<M extends AnyModel> = WithFieldValue<InferSetInput<M['schemas']>>;
export type ModelCreateInput<M extends AnyModel> = ModelSetInput<M>;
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
> implements AnyModel {
  readonly name: TName;
  readonly schemas: TSchemas;
  readonly pipeline: ConverterPipeline<TSchemas>;
  readonly archiveCollectionName: string;
  readonly subcollections: TSubcollections;
  readonly isBase: (value: unknown) => value is InferSchemaInput<TSchemas['base']>;
  readonly isGet: (value: unknown) => value is InferGetInput<TSchemas>;
  readonly isSet: (value: unknown) => value is InferSetInput<TSchemas>;

  constructor(options: ModelOptions<TName, TSchemas, TSubcollections>) {
    this.name = options.name;
    this.schemas = options.schemas;
    this.pipeline = new ConverterPipeline(options);
    this.archiveCollectionName = options.archiveCollectionName ?? `archived_${this.name}`;
    this.subcollections = options.subcollections ?? ({} as TSubcollections);

    assertPathSegment(this.name, 'Collection name');
    assertPathSegment(this.archiveCollectionName, 'Archive collection name');

    const { base, get = base, set = base } = this.schemas;
    this.isBase = createTypeGuard(base) as typeof this.isBase;
    this.isGet = createTypeGuard(get) as typeof this.isGet;
    this.isSet = createTypeGuard(set) as typeof this.isSet;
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
}

export function defineModel<
  const TName extends string,
  TSchemas extends SchemaSet,
  const TSubcollections extends Record<string, AnyModel> = Record<string, never>,
>(
  options: ModelOptions<TName, TSchemas, TSubcollections>,
): Model<TName, TSchemas, TSubcollections> {
  return new Model(options);
}
