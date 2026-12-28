import type { ConverterPipeline } from '../converters/pipeline';
import type { PartialWithFieldValue, TimestampLike, UpdateData, WithFieldValue } from '../types/firestore';
import type { InferBaseData, InferCreateInput, InferGetData, InferSetInput, SchemaSet } from '../types/schema';
import type { TypedQuery } from './query';

type Prettify<T> = { [K in keyof T]: T[K] } & {};

/** A named, reusable query fragment. The query argument is bound by the collection. */
export type ModelScope = (query: any, ...args: any[]) => any;
export type ModelScopes = Readonly<Record<string, ModelScope>>;

/** Scope functions with the leading query argument already applied. */
export type BoundScopes<TScopes> = {
  readonly [K in keyof TScopes]: TScopes[K] extends (query: any, ...args: infer TArgs) => infer TReturn
    ? (...args: TArgs) => TReturn
    : never;
};

export interface AnyModel {
  readonly name: string;
  readonly schemas: SchemaSet;
  readonly pipeline: ConverterPipeline;
  readonly archiveCollectionName: string;
  readonly subcollections: Record<string, AnyModel>;
  readonly injectId?: boolean | undefined;
  readonly scopes?: ModelScopes | undefined;
}

/** The query a scope receives, derived from the model definition before the model exists. */
export type ScopeQuery<TSchemas extends SchemaSet, TInjectId extends boolean> = TypedQuery<
  any,
  InjectIdMeta<InferGetData<TSchemas>, TInjectId>,
  InjectIdMeta<InferGetData<TSchemas>, TInjectId>
>;

/** Constraint that contextually types the `query` argument of each scope. */
export type ScopeDefinitions<TSchemas extends SchemaSet, TInjectId extends boolean> = Readonly<
  Record<string, (query: ScopeQuery<TSchemas, TInjectId>, ...args: any[]) => TypedQuery<any, any, any, any, any>>
>;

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
export type ModelArchivedData<M extends AnyModel> =
  0 extends (1 & InferBaseData<M['schemas']>)
    ? any
    : (M['injectId'] extends false
        ? InferBaseData<M['schemas']>
        : Omit<InferBaseData<M['schemas']>, 'id'>) & {
        readonly archivedAt?: TimestampLike;
      };
export type ModelSubcollections<M extends AnyModel> = M['subcollections'];
