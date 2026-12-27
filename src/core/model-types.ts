import type { ConverterPipeline } from '../converters/pipeline';
import type { PartialWithFieldValue, TimestampLike, UpdateData, WithFieldValue } from '../types/firestore';
import type { InferBaseData, InferCreateInput, InferGetData, InferSetInput, SchemaSet } from '../types/schema';

type Prettify<T> = { [K in keyof T]: T[K] } & {};

export interface AnyModel {
  readonly name: string;
  readonly schemas: SchemaSet;
  readonly pipeline: ConverterPipeline;
  readonly archiveCollectionName: string;
  readonly subcollections: Record<string, AnyModel>;
  readonly injectId?: boolean | undefined;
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
export type ModelMergeSetInput<M extends AnyModel> = PartialWithFieldValue<InferSetInput<M['schemas']>>;
export type ModelCreateInput<M extends AnyModel> = WithFieldValue<InferCreateInput<M['schemas']>>;
type PartialWrite<T> = T extends object ? UpdateData<T> : never;
export type ModelUpdateInput<M extends AnyModel> = PartialWrite<InferSetInput<M['schemas']>>;
export type ModelArchivedData<M extends AnyModel> = (M['injectId'] extends false
  ? InferBaseData<M['schemas']>
  : Omit<InferBaseData<M['schemas']>, 'id'>) & {
  readonly archivedAt?: TimestampLike;
};
export type ModelSubcollections<M extends AnyModel> = M['subcollections'];
