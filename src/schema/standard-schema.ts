import type { AnyStandardSchema, InferSchemaInput, InferSchemaOutput } from '../types/schema';
import type { StandardSchemaV1 } from '@standard-schema/spec';

function formatIssue(issue: StandardSchemaV1.Issue): string {
  if (!issue.path || issue.path.length === 0) return issue.message;
  const path = issue.path.map(segment => (segment !== null && typeof segment === 'object' ? String(segment.key) : String(segment))).join('.');
  return `${path}: ${issue.message}`;
}

export class SchemaValidationError extends Error {
  readonly issues: readonly StandardSchemaV1.Issue[];
  readonly schemaName: string | undefined;

  constructor(
    issues: readonly StandardSchemaV1.Issue[],
    schemaName?: string | undefined,
  ) {
    super(issues.map(formatIssue).join('; ') || 'Schema validation failed');
    this.name = 'SchemaValidationError';
    this.issues = issues;
    this.schemaName = schemaName;
  }
}

export type ValidationResult<T> =
  | { readonly success: true; readonly value: T }
  | { readonly success: false; readonly issues: readonly StandardSchemaV1.Issue[] };

export function isStandardSchema(value: unknown): value is StandardSchemaV1 {
  if (typeof value !== 'object' && typeof value !== 'function') {
    return false;
  }
  if (value === null || !('~standard' in value)) {
    return false;
  }
  const standard = value['~standard'];
  return typeof standard === 'object'
    && standard !== null
    && 'version' in standard
    && standard.version === 1
    && 'validate' in standard
    && typeof standard.validate === 'function';
}

export const isBaseSchema = isStandardSchema;

function isPromiseLike(value: unknown): value is PromiseLike<StandardSchemaV1.Result<unknown>> {
  return typeof value === 'object'
    && value !== null
    && 'then' in value
    && typeof value.then === 'function';
}

function toValidationResult<T>(result: StandardSchemaV1.Result<T>): ValidationResult<T> {
  if (result.issues) {
    return { success: false, issues: result.issues };
  }
  return { success: true, value: result.value };
}

export function safeValidateSchema<S extends AnyStandardSchema>(
  schema: S,
  value: unknown,
): ValidationResult<InferSchemaOutput<S>> {
  const result = schema['~standard'].validate(value);
  if (isPromiseLike(result)) {
    result.then(undefined, () => {});
    throw new Error('Schema validation is asynchronous. Use safeValidateSchemaAsync');
  }
  return toValidationResult(result as StandardSchemaV1.Result<InferSchemaOutput<S>>);
}

export function validateSchema<S extends AnyStandardSchema>(
  schema: S,
  value: unknown,
  options?: { readonly schemaName?: string | undefined },
): InferSchemaOutput<S> {
  const result = safeValidateSchema(schema, value);
  if (!result.success) {
    throw new SchemaValidationError(result.issues, options?.schemaName);
  }
  return result.value;
}

export async function safeValidateSchemaAsync<S extends AnyStandardSchema>(
  schema: S,
  value: unknown,
): Promise<ValidationResult<InferSchemaOutput<S>>> {
  const result = await schema['~standard'].validate(value);
  return toValidationResult(result as StandardSchemaV1.Result<InferSchemaOutput<S>>);
}

export async function validateSchemaAsync<S extends AnyStandardSchema>(
  schema: S,
  value: unknown,
  options?: { readonly schemaName?: string | undefined },
): Promise<InferSchemaOutput<S>> {
  const result = await safeValidateSchemaAsync(schema, value);
  if (!result.success) {
    throw new SchemaValidationError(result.issues, options?.schemaName);
  }
  return result.value;
}

export function createTypeGuard<S extends AnyStandardSchema>(
  schema: S,
): (value: unknown) => value is InferSchemaInput<S> {
  return (value: unknown): value is InferSchemaInput<S> => {
    const result = safeValidateSchema(schema, value);
    return result.success;
  };
}
