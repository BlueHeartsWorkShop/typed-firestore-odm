import type { DotUpdateData } from './field-paths';

export interface TimestampLike {
  readonly seconds: number;
  readonly nanoseconds: number;
  toDate(): Date;
  toMillis(): number;
  isEqual?(other: TimestampLike): boolean;
}

export type DateLike = Date | TimestampLike;

export type FieldValueKind =
  | 'serverTimestamp'
  | 'increment'
  | 'arrayUnion'
  | 'arrayRemove'
  | 'deleteField';

export interface ServerTimestampSentinel {
  readonly __odmFieldValue: 'serverTimestamp';
}

export interface IncrementSentinel {
  readonly __odmFieldValue: 'increment';
  readonly operand: number;
}

export interface ArrayUnionSentinel<T = unknown> {
  readonly __odmFieldValue: 'arrayUnion';
  readonly elements: readonly T[];
}

export interface ArrayRemoveSentinel<T = unknown> {
  readonly __odmFieldValue: 'arrayRemove';
  readonly elements: readonly T[];
}

export interface DeleteFieldSentinel {
  readonly __odmFieldValue: 'deleteField';
}

export type FieldValueSentinel =
  | ServerTimestampSentinel
  | IncrementSentinel
  | ArrayUnionSentinel
  | ArrayRemoveSentinel
  | DeleteFieldSentinel;

export function serverTimestamp(): ServerTimestampSentinel {
  return { __odmFieldValue: 'serverTimestamp' };
}

export function increment(operand: number): IncrementSentinel {
  return { __odmFieldValue: 'increment', operand };
}

export function arrayUnion<T>(...elements: readonly T[]): ArrayUnionSentinel<T> {
  return { __odmFieldValue: 'arrayUnion', elements };
}

export function arrayRemove<T>(...elements: readonly T[]): ArrayRemoveSentinel<T> {
  return { __odmFieldValue: 'arrayRemove', elements };
}

export function deleteField(): DeleteFieldSentinel {
  return { __odmFieldValue: 'deleteField' };
}

export const fieldValues = {
  serverTimestamp,
  increment,
  arrayUnion,
  arrayRemove,
  deleteField,
} as const;

export function isFieldValueSentinel(value: unknown): value is FieldValueSentinel {
  if (typeof value !== 'object' || value === null || !('__odmFieldValue' in value)) {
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

export type WithFieldValue<T> =
  T extends Date ? T | ServerTimestampSentinel
    : T extends TimestampLike ? T | ServerTimestampSentinel
    : T extends number ? T | IncrementSentinel
    : T extends readonly (infer Element)[]
      ? T | ArrayUnionSentinel<Element> | ArrayRemoveSentinel<Element>
    : T extends object
      ? { [K in keyof T]: WithFieldValue<Required<T>[K]> }
    : T;

export type PartialWithFieldValue<T> =
  T extends Date ? T | ServerTimestampSentinel | DeleteFieldSentinel
    : T extends TimestampLike ? T | ServerTimestampSentinel | DeleteFieldSentinel
    : T extends number ? T | IncrementSentinel | DeleteFieldSentinel
    : T extends readonly (infer Element)[]
      ? T | ArrayUnionSentinel<Element> | ArrayRemoveSentinel<Element> | DeleteFieldSentinel
    : T extends object
      ? { [K in keyof T]?: PartialWithFieldValue<Required<T>[K]> | DeleteFieldSentinel }
    : T | DeleteFieldSentinel;

export type UpdateData<T extends object> = DotUpdateData<T>;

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
