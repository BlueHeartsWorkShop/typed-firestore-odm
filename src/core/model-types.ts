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

/** A declared relation to another model, keyed by relation name (e.g., `author`). */
export interface RelationDefinition<TTarget extends AnyModel = AnyModel> {
  readonly field: string;
  readonly target: () => TTarget;
  readonly multiple?: boolean | undefined;
}
export type ModelRelations = Readonly<Record<string, RelationDefinition>>;

/** Allowed enum state transitions keyed by field name then current value. */
export type TransitionMap = Readonly<Record<string, Readonly<Record<string, readonly string[]>>>>;

/** Declarative document ID strategy: template `"${orgId}:${slug}"` or field list `['orgId', 'slug']`. */
export type DocumentKeySpec = string | readonly string[];

export interface AnyModel {
  readonly name: string;
  readonly schemas: SchemaSet;
  readonly pipeline: ConverterPipeline;
  readonly archiveCollectionName: string;
  readonly subcollections: Record<string, AnyModel>;
  readonly injectId?: boolean | undefined;
  readonly scopes?: ModelScopes | undefined;
  readonly relations?: ModelRelations | undefined;
  readonly transitions?: TransitionMap | undefined;
  readonly key?: DocumentKeySpec | undefined;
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
    : 0 extends (1 & T)
      ? T
      : T extends unknown
        ? T extends object
          ? string extends keyof T
            ? string extends T['id' & keyof T]
              ? undefined extends T['id' & keyof T]
                ? Prettify<T & { readonly id: string }>
                : T
              : T
            : 'id' extends keyof T
              ? ({} extends Pick<T, 'id'>
                ? Prettify<Omit<T, 'id'> & { readonly id: string }>
                : undefined extends T['id']
                  ? Prettify<Omit<T, 'id'> & { readonly id: string }>
                  : T)
              : Prettify<T & { readonly id: string }>
          : T
        : never;

export type ModelGetData<M extends AnyModel> = InjectIdMeta<InferGetData<M['schemas']>, M['injectId']>;
export type ModelSetInput<M extends AnyModel> = WithFieldValue<InferSetInput<M['schemas']>>;
export type ModelMergeSetInput<M extends AnyModel> = PartialWithFieldValue<InferSetInput<M['schemas']>>;
export type ModelCreateInput<M extends AnyModel> = WithFieldValue<InferCreateInput<M['schemas']>>;
type PartialWrite<T> = T extends object ? UpdateData<T> : never;
export type ModelUpdateInput<M extends AnyModel> = PartialWrite<InferSetInput<M['schemas']>>;
type ArchivedDataMeta<T, TInjectId extends boolean | undefined> =
  T extends unknown
    ? T extends object
      ? string extends keyof T
        ? (TInjectId extends false
          ? T
          : { [K in keyof T as K extends 'id' ? never : K]: T[K] }) extends infer TBase
          ? TimestampLike extends T['archivedAt' & keyof T]
            ? undefined extends T['archivedAt' & keyof T]
              ? Prettify<TBase & { readonly archivedAt?: TimestampLike }>
              : TBase
            : TBase
          : never
        : (TInjectId extends false
          ? Omit<T, 'archivedAt'>
          : Omit<T, 'id' | 'archivedAt'>) & {
          readonly archivedAt?: TimestampLike;
        }
      : T
    : never;
export type ModelArchivedData<M extends AnyModel> =
  0 extends (1 & InferBaseData<M['schemas']>)
    ? any
    : unknown extends InferBaseData<M['schemas']>
      ? unknown
      : ArchivedDataMeta<InferBaseData<M['schemas']>, M['injectId']>;
export type ModelSubcollections<M extends AnyModel> = M['subcollections'];
