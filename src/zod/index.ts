import { z } from 'zod';
import { isFieldValueSentinel, isTimestampLike } from '../types/firestore';
import type { FieldValueSentinel, TimestampLike } from '../types/firestore';
import type { SchemaSet } from '../types/schema';

export function timestampSchema() {
  return z.custom<TimestampLike>(isTimestampLike);
}

export function dateOrTimestampSchema() {
  return z.union([z.date(), timestampSchema()]);
}

export function fieldValueSchema() {
  return z.custom<FieldValueSentinel>(isFieldValueSentinel);
}

export function withFieldValueSchema<T extends z.ZodType>(schema: T) {
  return z.union([schema, fieldValueSchema()]);
}

export function createModelSchemas<
  TBase extends z.ZodType,
  TGet extends z.ZodType | undefined = TBase,
  TSet extends z.ZodType | undefined = TBase,
  TCreate extends z.ZodType | undefined = TSet,
>({ base, get, set, create }: {
  readonly base: TBase;
  readonly get?: TGet | undefined;
  readonly set?: TSet | undefined;
  readonly create?: TCreate | undefined;
}): SchemaSet<TBase, TGet, TSet, TCreate> {
  return {
    base,
    ...(get === undefined ? {} : { get }),
    ...(set === undefined ? {} : { set }),
    ...(create === undefined ? {} : { create }),
  };
}
