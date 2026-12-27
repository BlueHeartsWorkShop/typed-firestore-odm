import type { StandardSchemaV1 } from '@standard-schema/spec';

export type { StandardSchemaV1 } from '@standard-schema/spec';

export type AnyStandardSchema = StandardSchemaV1<any, any>;
export type InferSchemaInput<S extends AnyStandardSchema> = StandardSchemaV1.InferInput<S>;
export type InferSchemaOutput<S extends AnyStandardSchema> = StandardSchemaV1.InferOutput<S>;

export type BaseSchema<TInput = any, TOutput = TInput> = StandardSchemaV1<TInput, TOutput>;
export type GetSchema<TInput = any, TOutput = TInput> = StandardSchemaV1<TInput, TOutput>;
export type SetSchema<TInput = any, TOutput = TInput> = StandardSchemaV1<TInput, TOutput>;
export type CreateSchema<TInput = any, TOutput = TInput> = StandardSchemaV1<TInput, TOutput>;

export interface SchemaSet<
  TBase extends AnyStandardSchema = AnyStandardSchema,
  TGet extends AnyStandardSchema | undefined = TBase,
  TSet extends AnyStandardSchema | undefined = TBase,
  TCreate extends AnyStandardSchema | undefined = TSet,
> {
  readonly base: TBase;
  readonly get?: TGet | undefined;
  readonly set?: TSet | undefined;
  readonly create?: TCreate | undefined;
}

export type InferBaseData<TSchemas> = TSchemas extends SchemaSet
  ? InferSchemaOutput<TSchemas['base']>
  : never;

type SchemaStage<TSchemas, Stage extends 'get' | 'set' | 'create'> = TSchemas extends SchemaSet
  ? Stage extends 'create'
    ? [NonNullable<TSchemas['create' & keyof TSchemas]>] extends [never]
      ? SchemaStage<TSchemas, 'set'>
      : NonNullable<TSchemas['create' & keyof TSchemas]>
    : [NonNullable<TSchemas[Stage & keyof TSchemas]>] extends [never]
      ? TSchemas['base']
      : NonNullable<TSchemas[Stage & keyof TSchemas]>
  : never;

export type InferGetInput<TSchemas> = InferSchemaInput<SchemaStage<TSchemas, 'get'>>;
export type InferGetData<TSchemas> = InferSchemaOutput<SchemaStage<TSchemas, 'get'>>;
export type InferSetInput<TSchemas> = InferSchemaInput<SchemaStage<TSchemas, 'set'>>;
export type InferSetOutput<TSchemas> = InferSchemaOutput<SchemaStage<TSchemas, 'set'>>;
export type InferCreateInput<TSchemas> = InferSchemaInput<SchemaStage<TSchemas, 'create'>>;
export type InferCreateOutput<TSchemas> = InferSchemaOutput<SchemaStage<TSchemas, 'create'>>;
