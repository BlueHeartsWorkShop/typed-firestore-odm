import type {
  DeleteFieldSentinel,
  DocumentReferenceLike,
  FieldValueSentinel,
  GeoPointLike,
  PartialWithFieldValue,
  TimestampLike,
  WhereFilterOp,
} from './firestore-values';

type Prev = [never, 0, 1, 2, 3, 4];

type IsAny<T> = 0 extends (1 & T) ? true : false;

type Primitive = string | number | boolean | bigint | symbol | null | undefined;

type NonTraversableObject =
  | Date
  | TimestampLike
  | Uint8Array
  | Map<unknown, unknown>
  | Set<unknown>
  | RegExp
  | Error
  | GeoPointLike
  | DocumentReferenceLike
  | readonly unknown[]
  | ((...args: any[]) => any)
  | FieldValueSentinel;

type Prettify<T> = { [K in keyof T]: T[K] } & {};

export type IsLeafValue<T> =
  IsAny<T> extends true
    ? true
    : unknown extends T
      ? true
      : [NonNullable<T>] extends [Primitive | NonTraversableObject]
        ? true
        : false;

export type FieldPath<T, D extends number = 5> =
  [D] extends [0]
    ? never
    : IsAny<T> extends true
      ? string
      : unknown extends T
        ? string
        : T extends Primitive | NonTraversableObject
          ? never
          : T extends object
            ? string extends keyof T
              ? string
              : {
                  [K in keyof T & string]:
                    IsLeafValue<NonNullable<T[K]>> extends true
                      ? K
                      : K | `${K}.${FieldPath<NonNullable<T[K]>, Prev[D]>}`;
                }[keyof T & string]
            : never;

type ResolveMissing<V> = [V] extends [never] ? unknown : V;

type PathValueBranch<T, P extends string> =
  IsAny<T> extends true
    ? unknown
    : T extends unknown
      ? P extends `${infer K}.${infer Rest}`
        ? K extends keyof T
          ? unknown extends T[K] ? unknown : PathValueBranch<NonNullable<T[K]>, Rest>
            | (undefined extends T[K] ? undefined : never)
            | (null extends T[K] ? null : never)
          : string extends keyof T
            ? unknown extends T[string] ? unknown : PathValueBranch<NonNullable<T[string]>, Rest>
              | (undefined extends T[string] ? undefined : never)
              | (null extends T[string] ? null : never)
            : never
        : P extends keyof T
          ? T[P]
          : string extends keyof T
            ? T[string]
            : never
      : never;

/**
 * Value at a dotted path. Distributes over union members: branches that do not contain the path are
 * dropped (`never`), and the result only falls back to `unknown` when no branch contains it.
 */
export type PathValue<T, P extends string> =
  IsAny<T> extends true
    ? unknown
    : P extends string
      ? ResolveMissing<PathValueBranch<T, P>>
      : never;

type NumericPaths<T, D extends number = 5> =
  [D] extends [0]
    ? never
    : T extends Primitive | NonTraversableObject
      ? never
      : T extends object
        ? {
            [K in keyof T & string]: NumericKey<K, T[K], D>;
          }[keyof T & string]
        : never;

type NumericKey<K extends string, V, D extends number> =
  IsAny<V> extends true
    ? never
    : unknown extends V
      ? never
      : [NonNullable<V>] extends [never]
        ? never
        : [NonNullable<V>] extends [number]
          ? K
          : IsLeafValue<NonNullable<V>> extends true
            ? never
            : `${K}.${NumericPaths<NonNullable<V>, Prev[D]>}`;

export type NumericFieldPath<T> =
  IsAny<T> extends true
    ? string
    : string extends keyof T
      ? string
      : NumericPaths<T>;

export type QueryField<T> = FieldPath<T> | '__name__';

type ArrayElement<V> =
  Extract<Exclude<V, undefined | null>, readonly unknown[]> extends infer A
    ? A extends readonly (infer E)[] ? Exclude<E, undefined> : never
    : never;

export type WhereValue<V, Op extends WhereFilterOp> =
  IsAny<V> extends true
    ? unknown
    : unknown extends V
      ? unknown
      : Op extends 'in' | 'not-in'
        ? readonly Exclude<V, undefined>[]
        : Op extends 'array-contains'
          ? ArrayElement<V>
          : Op extends 'array-contains-any'
            ? [ArrayElement<V>] extends [never] ? never : readonly ArrayElement<V>[]
            : Exclude<V, undefined>;

type TopLevelSelectedKeys<F extends string> = F extends `${string}.${string}` ? never : F;

type NestedSelectedRoots<F extends string> = Exclude<
  F extends `${infer K}.${string}` ? K : never,
  TopLevelSelectedKeys<F>
>;

type NestedSubPaths<F extends string, K extends string> =
  F extends `${K}.${infer Rest}` ? Rest : never;

type IsUnknownOrUntypedObject<T> =
  unknown extends T
    ? true
    : [keyof T] extends [never]
      ? [T] extends [object]
        ? object extends T
          ? true
          : false
        : false
      : false;

type NestedProjection<T, K extends keyof T, F extends string, D extends number> =
  SelectProjected<unknown extends T[K] ? unknown : NonNullable<T[K]>, NestedSubPaths<F, K & string>, D>;

type AllBranchesNonEmpty<P> = [P] extends [never]
  ? false
  : [P extends unknown ? ({} extends P ? false : true) : never] extends [true] ? true : false;

type NestedRequired<T, K extends keyof T, F extends string, D extends number> =
  undefined extends T[K]
    ? false
    : null extends T[K]
      ? false
      : AllBranchesNonEmpty<NestedProjection<T, K, F, D>>;

type NestedValue<T, K extends keyof T, F extends string, D extends number> =
  Prettify<NonEmptyBranch<NestedProjection<T, K, F, D>>>;

type NonEmptyBranch<P> = P extends unknown ? ([keyof P] extends [never] ? never : P) : never;

type NestedSelectedObject<T, F extends string, D extends number> =
  {
    [K in keyof Pick<T, Extract<NestedSelectedRoots<F>, keyof T>> as
      [NestedValue<T, K, F, D>] extends [never]
        ? never
        : NestedRequired<T, K, F, D> extends true
          ? K
          : never]-?:
      NestedValue<T, K, F, D>;
  } &
  {
    [K in keyof Pick<T, Extract<NestedSelectedRoots<F>, keyof T>> as
      [NestedValue<T, K, F, D>] extends [never]
        ? never
        : NestedRequired<T, K, F, D> extends true
          ? never
          : K]+?:
      NestedValue<T, K, F, D>;
  };

type SelectProjected<T, F extends string, D extends number = 5> =
  [D] extends [0]
    ? Record<string, unknown>
    : T extends unknown
      ? (IsUnknownOrUntypedObject<T> extends true
        ? Record<string, unknown>
        : string extends keyof T
          ? IndexedProjected<T, F, D>
          : string extends F
            ? Record<string, unknown>
            : Pick<T, Extract<TopLevelSelectedKeys<F>, keyof T>> &
              NestedSelectedObject<T, F, Prev[D]>)
      : never;

type IndexedProjected<T, F extends string, D extends number> =
  { [K in Extract<TopLevelSelectedKeys<F>, string>]?: T[K & keyof T] } &
  {
    [K in NestedSelectedRoots<F> as
      [NestedValue<T, K & keyof T, F, Prev[D]>] extends [never]
        ? never
        : K]?: NestedValue<T, K & keyof T, F, Prev[D]>;
  };

export type SelectResult<T, F extends string, TInjectId extends boolean | undefined = true> =
  IsAny<T> extends true
    ? Record<string, unknown>
    : IsUnknownOrUntypedObject<T> extends true
      ? Record<string, unknown>
      : string extends keyof T
        ? Record<string, unknown>
        : string extends F
          ? Record<string, unknown>
          : SelectResultBranch<T, F, TInjectId>;

type SelectResultBranch<T, F extends string, TInjectId extends boolean | undefined = true> = T extends unknown
  ? Prettify<
      ([TInjectId] extends [false] ? unknown : ('id' extends keyof T ? Pick<T, 'id'> : unknown)) &
      SelectProjected<T, F>
    >
  : never;

type PathEntries<T, D extends number = 5> =
  [D] extends [0]
    ? never
    : T extends Primitive | NonTraversableObject
      ? never
      : T extends object
        ? {
            [K in keyof T & string]: EntryOf<K, T[K], D>;
          }[keyof T & string]
        : never;

type EntryOf<K extends string, V, D extends number> =
  | { readonly path: K; readonly value: Exclude<V, undefined> }
  | (IsLeafValue<NonNullable<V>> extends true
    ? never
    : PrefixEntries<K, PathEntries<NonNullable<V>, Prev[D]>>);

type PrefixEntries<K extends string, E> =
  E extends { readonly path: infer Q extends string; readonly value: infer W }
    ? { readonly path: `${K}.${Q}`; readonly value: W }
    : never;

/** Union of value types of every entry whose path is matched by `P` (wildcards match deeper paths; unavoidable: TS requires a key matching several template index signatures to satisfy all of them). */
type EntryValue<E, P extends string> =
  E extends { readonly path: infer Q extends string; readonly value: infer W }
    ? Q extends P ? W : never
    : never;

export type DotUpdateData<T extends object> =
  IsAny<T> extends true
    ? Record<string, unknown>
    : string extends keyof T
      ? Record<string, unknown>
      : PartialWithFieldValue<T> & {
          [P in Exclude<PathEntries<T>['path'], keyof T>]?:
            PartialWithFieldValue<EntryValue<PathEntries<T>, P>> | DeleteFieldSentinel;
        };
