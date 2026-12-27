import type { DeleteFieldSentinel, FieldValueSentinel, PartialWithFieldValue, TimestampLike, WhereFilterOp } from './firestore-values';

type Prev = [never, 0, 1, 2, 3, 4];

type IsAny<T> = 0 extends (1 & T) ? true : false;

type Primitive = string | number | boolean | bigint | symbol | null | undefined;

type NonTraversableObject =
  | Date
  | TimestampLike
  | Uint8Array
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

export type PathValue<T, P extends string> =
  IsAny<T> extends true
    ? unknown
    : string extends keyof T
      ? unknown
      : P extends `${infer K}.${infer Rest}`
        ? K extends keyof T
          ? PathValue<NonNullable<T[K]>, Rest>
            | (undefined extends T[K] ? undefined : never)
            | (null extends T[K] ? null : never)
          : unknown
        : P extends keyof T
          ? T[P]
          : unknown;

export type NumericFieldPath<T> =
  IsAny<T> extends true
    ? string
    : string extends keyof T
      ? string
      : {
          [P in FieldPath<T>]:
            IsAny<PathValue<T, P>> extends true
              ? never
              : [Exclude<PathValue<T, P>, undefined | null>] extends [never]
                ? never
                : Exclude<PathValue<T, P>, undefined | null> extends number
                  ? P
                  : never;
        }[FieldPath<T>];

export type QueryField<T> = FieldPath<T> | '__name__';

export type WhereValue<V, Op extends WhereFilterOp> =
  IsAny<V> extends true
    ? unknown
    : unknown extends V
      ? unknown
      : Op extends 'in' | 'not-in'
        ? readonly Exclude<V, undefined>[]
        : Op extends 'array-contains'
          ? Exclude<V, undefined | null> extends readonly (infer E)[]
            ? E
            : never
          : Op extends 'array-contains-any'
            ? Exclude<V, undefined | null> extends readonly (infer E)[]
              ? readonly E[]
              : never
            : V;

type TopLevelSelectedKeys<F extends string> = F extends `${string}.${string}` ? never : F;

type NestedSelectedRoots<F extends string> = Exclude<
  F extends `${infer K}.${string}` ? K : never,
  TopLevelSelectedKeys<F>
>;

type NestedSubPaths<F extends string, K extends string> =
  F extends `${K}.${infer Rest}` ? Rest : never;

type SelectProjected<T, F extends string, D extends number = 5> =
  [D] extends [0]
    ? Record<never, never>
    : Pick<T, Extract<TopLevelSelectedKeys<F>, keyof T>> &
      {
        [K in Extract<NestedSelectedRoots<F>, keyof T> as undefined extends T[K] ? never : K]:
          Prettify<SelectProjected<NonNullable<T[K]>, NestedSubPaths<F, K>, Prev[D]>>
          | (undefined extends T[K] ? undefined : never)
          | (null extends T[K] ? null : never);
      } &
      {
        [K in Extract<NestedSelectedRoots<F>, keyof T> as undefined extends T[K] ? K : never]?:
          Prettify<SelectProjected<NonNullable<T[K]>, NestedSubPaths<F, K>, Prev[D]>>
          | (undefined extends T[K] ? undefined : never)
          | (null extends T[K] ? null : never);
      };

export type SelectResult<T, F extends string> =
  IsAny<T> extends true
    ? Record<string, unknown>
    : string extends keyof T
      ? Record<string, unknown>
      : string extends F
        ? Record<string, unknown>
        : Prettify<
            ('id' extends keyof T ? Pick<T, 'id'> : unknown) &
            SelectProjected<T, F>
          >;

export type DotUpdateData<T extends object> =
  IsAny<T> extends true
    ? Record<string, unknown>
    : string extends keyof T
      ? Record<string, unknown>
      : PartialWithFieldValue<T> & {
          [P in Exclude<FieldPath<T>, keyof T>]?:
            PartialWithFieldValue<PathValue<T, P>> | DeleteFieldSentinel;
        };
