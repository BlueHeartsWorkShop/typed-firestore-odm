export interface TimestampLike {
  readonly seconds: number;
  readonly nanoseconds: number;
  toDate(): Date;
  toMillis(): number;
  isEqual?(other: TimestampLike): boolean;
}

export type DateLike = Date | TimestampLike;

export type VectorDistanceMeasure = 'EUCLIDEAN' | 'COSINE' | 'DOT_PRODUCT';

export interface VectorValueLike {
  toArray(): number[];
  isEqual?(other: VectorValueLike): boolean;
}

export type FieldValueKind =
  | 'serverTimestamp'
  | 'increment'
  | 'arrayUnion'
  | 'arrayRemove'
  | 'deleteField'
  | 'vector';

const FIELD_VALUE_BRAND = Symbol.for("typed-firestore-odm.fieldValue");

interface BrandedFieldValue {
  readonly [FIELD_VALUE_BRAND]: true;
}

export interface ServerTimestampSentinel extends BrandedFieldValue {
  readonly __odmFieldValue: 'serverTimestamp';
}

export interface IncrementSentinel extends BrandedFieldValue {
  readonly __odmFieldValue: 'increment';
  readonly operand: number;
}

export interface ArrayUnionSentinel<T = unknown> extends BrandedFieldValue {
  readonly __odmFieldValue: 'arrayUnion';
  readonly elements: readonly T[];
}

export interface ArrayRemoveSentinel<T = unknown> extends BrandedFieldValue {
  readonly __odmFieldValue: 'arrayRemove';
  readonly elements: readonly T[];
}

export interface DeleteFieldSentinel extends BrandedFieldValue {
  readonly __odmFieldValue: 'deleteField';
}

export interface VectorValueSentinel extends BrandedFieldValue {
  readonly __odmFieldValue: 'vector';
  readonly values: readonly number[];
}

export type FieldValueSentinel =
  | ServerTimestampSentinel
  | IncrementSentinel
  | ArrayUnionSentinel
  | ArrayRemoveSentinel
  | DeleteFieldSentinel
  | VectorValueSentinel;

export function serverTimestamp(): ServerTimestampSentinel {
  return Object.freeze({ __odmFieldValue: 'serverTimestamp', [FIELD_VALUE_BRAND]: true } as const);
}

export function increment(operand: number): IncrementSentinel {
  return Object.freeze({ __odmFieldValue: 'increment', [FIELD_VALUE_BRAND]: true, operand } as const);
}

export function arrayUnion<T>(...elements: readonly T[]): ArrayUnionSentinel<T> {
  return Object.freeze({ __odmFieldValue: 'arrayUnion', [FIELD_VALUE_BRAND]: true, elements: Object.freeze(elements) } as const);
}

export function arrayRemove<T>(...elements: readonly T[]): ArrayRemoveSentinel<T> {
  return Object.freeze({ __odmFieldValue: 'arrayRemove', [FIELD_VALUE_BRAND]: true, elements: Object.freeze(elements) } as const);
}

export function deleteField(): DeleteFieldSentinel {
  return Object.freeze({ __odmFieldValue: 'deleteField', [FIELD_VALUE_BRAND]: true } as const);
}

export function vectorValue(values: readonly number[]): VectorValueSentinel {
  // Copy first so that array holes become undefined and fail the element check.
  const copy = Array.isArray(values) ? [...values] : [];
  if (copy.length === 0 || !copy.every(n => typeof n === 'number' && Number.isFinite(n))) {
    throw new RangeError('vectorValue requires a non-empty array of finite numbers');
  }
  return Object.freeze({ __odmFieldValue: 'vector', [FIELD_VALUE_BRAND]: true, values: Object.freeze(copy) } as const);
}

export const fieldValues = {
  serverTimestamp,
  increment,
  arrayUnion,
  arrayRemove,
  deleteField,
  vectorValue,
} as const;

export function isFieldValueSentinel(value: unknown): value is FieldValueSentinel {
  if (typeof value !== 'object' || value === null ||
      !Object.hasOwn(value, FIELD_VALUE_BRAND) ||
      (value as Record<PropertyKey, unknown>)[FIELD_VALUE_BRAND] !== true ||
      !('__odmFieldValue' in value)) {
    return false;
  }

  switch (value.__odmFieldValue) {
    case 'serverTimestamp':
    case 'deleteField':
      return true;
    case 'increment':
      return 'operand' in value && typeof value.operand === 'number';
    case 'arrayUnion':
    case 'arrayRemove':
      return 'elements' in value && Array.isArray(value.elements);
    case 'vector':
      return 'values' in value && Array.isArray(value.values);
    default:
      return false;
  }
}

export function isTimestampLike(value: unknown): value is TimestampLike {
  return (
    typeof value === 'object' &&
    value !== null &&
    'seconds' in value && typeof value.seconds === 'number' &&
    'nanoseconds' in value && typeof value.nanoseconds === 'number' &&
    'toDate' in value && typeof value.toDate === 'function' &&
    'toMillis' in value && typeof value.toMillis === 'function' &&
    (!('isEqual' in value) || typeof value.isEqual === 'function')
  );
}

export function isVectorValueLike(value: unknown): value is VectorValueLike {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    !(value instanceof Date) &&
    !isTimestampLike(value) &&
    'toArray' in value && typeof value.toArray === 'function' &&
    (!('isEqual' in value) || typeof value.isEqual === 'function')
  );
}

export interface GeoPointLike {
  readonly latitude: number;
  readonly longitude: number;
}

export interface DocumentReferenceLike {
  readonly id: string;
  readonly path: string;
}

type DepthPrev = [never, 0, 1, 2, 3, 4, 5, 6, 7, 8];

type NonRecursingObject =
  | Date
  | TimestampLike
  | Uint8Array
  | Map<unknown, unknown>
  | Set<unknown>
  | RegExp
  | Error
  | GeoPointLike
  | DocumentReferenceLike
  | ((...args: any[]) => any)
  | FieldValueSentinel;

export type WithFieldValue<T, D extends number = 8> =
  [D] extends [0]
    ? T
    : T extends Date ? T | ServerTimestampSentinel
      : T extends TimestampLike ? T | ServerTimestampSentinel
      : T extends number ? T | IncrementSentinel
      : T extends readonly (infer Element)[]
        ? T | ArrayUnionSentinel<Element> | ArrayRemoveSentinel<Element>
      : T extends NonRecursingObject ? T
      : T extends object
        ? { [K in keyof T]: WithFieldValue<Required<T>[K], DepthPrev[D]> }
      : T;

export type PartialWithFieldValue<T, D extends number = 8> =
  [D] extends [0]
    ? T | DeleteFieldSentinel
    : T extends Date ? T | ServerTimestampSentinel | DeleteFieldSentinel
      : T extends TimestampLike ? T | ServerTimestampSentinel | DeleteFieldSentinel
      : T extends number ? T | IncrementSentinel | DeleteFieldSentinel
      : T extends readonly (infer Element)[]
        ? T | ArrayUnionSentinel<Element> | ArrayRemoveSentinel<Element> | DeleteFieldSentinel
      : T extends NonRecursingObject ? T | DeleteFieldSentinel
      : T extends object
        ? { [K in keyof T]?: PartialWithFieldValue<Required<T>[K], DepthPrev[D]> | DeleteFieldSentinel }
      : T | DeleteFieldSentinel;

export type WhereFilterOp =
  | '<'
  | '<='
  | '=='
  | '!='
  | '>='
  | '>'
  | 'array-contains'
  | 'in'
  | 'array-contains-any'
  | 'not-in';

export type OrderByDirection = 'asc' | 'desc';

export type DocumentIdMeta = { readonly id: string };
export type TimestampsMeta = {
  readonly createdAt: TimestampLike;
  readonly updatedAt: TimestampLike;
};
export type ParentalMeta = { readonly parentalId?: string | undefined };
export type ArchiveMeta = { readonly archivedAt: TimestampLike };
