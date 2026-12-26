import { safeValidateSchema, SchemaValidationError, validateSchema } from '../schema/standard-schema';
import { isFieldValueSentinel, serverTimestamp } from '../types/firestore';
import type { FieldValueSentinel } from '../types/firestore';
import { isPlainObject } from '../types/plain-object';
import type { SchemaSet, StandardSchemaV1 } from '../types/schema';

type DocumentData = Record<string, unknown>;

export type ConverterMode = 'raw' | 'get' | 'create' | 'set' | 'update' | 'archive';

export interface ReadContext {
  readonly id: string;
  readonly path: string;
  readonly parentId?: string | undefined;
}

export interface WriteContext {
  readonly id?: string | undefined;
  readonly path?: string | undefined;
  readonly parentId?: string | undefined;
  readonly mode: Exclude<ConverterMode, 'raw' | 'get'>;
}

export type ReadFilter = (data: DocumentData, context: ReadContext) => DocumentData;

export interface ConverterPipelineOptions<TSchemas extends SchemaSet = SchemaSet> {
  readonly schemas?: TSchemas | undefined;
  readonly readFilters?: readonly ReadFilter[] | undefined;
  readonly immutableFields?: readonly string[] | undefined;
  readonly ignoreAttributesAtUpdate?: readonly string[] | undefined;
  readonly injectId?: boolean | undefined;
  readonly timestamps?: {
    readonly enabled?: boolean;
    readonly createdAtField?: string;
    readonly updatedAtField?: string;
    readonly archivedAtField?: string;
  } | undefined;
  readonly parentalIdField?: string | false | undefined;
  readonly validateOnGet?: boolean | undefined;
  readonly validateOnWrite?: boolean | undefined;
}

type SentinelPath = readonly (string | number)[];
type Sentinel = { readonly path: SentinelPath; readonly value: FieldValueSentinel };

function copyForValidation(value: unknown, path: SentinelPath, sentinels: Sentinel[]): unknown {
  if (path.length > 0 && isFieldValueSentinel(value)) {
    sentinels.push({ path, value });
    return copyForValidation(value, [], []);
  }
  if (value instanceof Date) return new Date(value.getTime());
  if (value instanceof Uint8Array) return new Uint8Array(value);
  if (Array.isArray(value)) return value.map((entry: unknown, index) => copyForValidation(entry, [...path, index], sentinels));
  if (!isPlainObject(value)) return value;
  return Object.fromEntries(Object.entries(value).map(([key, entry]) => [
    key, copyForValidation(entry, [...path, key], sentinels),
  ]));
}

function applySchemaOutput(value: unknown): DocumentData {
  if (!isPlainObject(value)) throw new TypeError('A Firestore document schema must return an object');
  return value;
}

function restoreSentinel(output: unknown, path: SentinelPath, value: FieldValueSentinel): unknown {
  const [key, ...rest] = path;
  if (key === undefined) return value;
  if (typeof key === 'number') {
    const array: unknown[] = Array.isArray(output) ? [...output] : [];
    array[key] = restoreSentinel(array[key], rest, value);
    return array;
  }
  const map = isPlainObject(output) ? output : {};
  const previous = Object.hasOwn(map, key) ? map[key] : undefined;
  return { ...map, [key]: restoreSentinel(previous, rest, value) };
}

function validateWrite(schema: StandardSchemaV1, data: DocumentData): DocumentData {
  const sentinels: Sentinel[] = [];
  const result = safeValidateSchema(schema, copyForValidation(data, [], sentinels));
  if (!result.success) {
    // Standard Schema has no partial output. Ignore issues only at transform fields.
    const issues = result.issues.filter(({ path: issuePath }) => !sentinels.some(({ path }) =>
      issuePath !== undefined && issuePath.length >= path.length && path.every((key, index) => {
        const segment = issuePath[index];
        return key === (typeof segment === 'object' ? segment.key : segment);
      }),
    ));
    if (issues.length > 0 || sentinels.length === 0) throw new SchemaValidationError(issues);
    return data;
  }
  return applySchemaOutput(sentinels.reduce<unknown>(
    (output, { path, value }) => restoreSentinel(output, path, value),
    applySchemaOutput(result.value),
  ));
}

export class ConverterPipeline<TSchemas extends SchemaSet = SchemaSet> {
  private readonly excludedFields: readonly string[];
  private readonly createdAtField: string;
  private readonly updatedAtField: string;
  private readonly archivedAtField: string;

  constructor(private readonly options: ConverterPipelineOptions<TSchemas> = {}) {
    const { timestamps, immutableFields = ['id', 'createdAt'], ignoreAttributesAtUpdate = [] } = options;
    this.excludedFields = ['id', ...immutableFields, ...ignoreAttributesAtUpdate];
    this.createdAtField = timestamps?.createdAtField ?? 'createdAt';
    this.updatedAtField = timestamps?.updatedAtField ?? 'updatedAt';
    this.archivedAtField = timestamps?.archivedAtField ?? 'archivedAt';
  }

  fromFirestoreRaw(data: DocumentData): DocumentData {
    return data;
  }

  fromFirestoreGet(data: DocumentData, context: ReadContext): DocumentData {
    const initial = this.options.injectId === false ? { ...data } : { ...data, id: context.id };
    const filtered = this.options.readFilters?.reduce((value, filter) => filter(value, context), initial) ?? initial;
    const schema = this.options.schemas?.get ?? this.options.schemas?.base;
    return schema && this.options.validateOnGet !== false
      ? applySchemaOutput(validateSchema(schema, filtered))
      : filtered;
  }

  toFirestoreCreate(data: DocumentData, context: WriteContext): DocumentData {
    const { id: _id, ...input } = data;
    const { id: _validatedId, ...output } = this.validateWrite(input);
    const parentalIdField = this.options.parentalIdField ?? 'parentalId';
    return {
      ...output,
      ...(this.options.timestamps?.enabled !== false ? { [this.createdAtField]: serverTimestamp() } : {}),
      ...this.updatedAt(),
      ...(parentalIdField !== false && context.parentId !== undefined &&
        !Object.hasOwn(input, parentalIdField) && !Object.hasOwn(output, parentalIdField)
        ? { [parentalIdField]: context.parentId }
        : {}),
    };
  }

  toFirestoreSet(data: DocumentData, _context: WriteContext, options?: { merge?: boolean }): DocumentData {
    const input = this.stripUpdateFields(data);
    return { ...(options?.merge ? input : this.stripUpdateFields(this.validateWrite(input))), ...this.updatedAt() };
  }

  toFirestoreUpdate(data: DocumentData, _context: WriteContext): DocumentData {
    return { ...this.stripUpdateFields(data), ...this.updatedAt() };
  }

  toFirestoreArchive(data: DocumentData, _context: WriteContext): DocumentData {
    const { id: _id, ...output } = data;
    return {
      ...output,
      ...(this.options.timestamps?.enabled !== false ? { [this.archivedAtField]: serverTimestamp() } : {}),
      ...this.updatedAt(),
    };
  }

  toFirestoreRestore(data: DocumentData, _context: WriteContext): DocumentData {
    const { id: _id, [this.archivedAtField]: _archivedAt, ...output } = data;
    return { ...output, ...this.updatedAt() };
  }

  private validateWrite(data: DocumentData): DocumentData {
    const schema = this.options.schemas?.set ?? this.options.schemas?.base;
    return schema && this.options.validateOnWrite !== false ? validateWrite(schema, data) : data;
  }

  private stripUpdateFields(data: DocumentData): DocumentData {
    return Object.fromEntries(Object.entries(data).filter(([key]) =>
      !this.excludedFields.some(field => key === field || key.startsWith(`${field}.`)),
    ));
  }

  private updatedAt(): DocumentData {
    return this.options.timestamps?.enabled !== false ? { [this.updatedAtField]: serverTimestamp() } : {};
  }
}

export function createConverterPipeline<TSchemas extends SchemaSet = SchemaSet>(
  options?: ConverterPipelineOptions<TSchemas>,
): ConverterPipeline<TSchemas> {
  return new ConverterPipeline(options);
}

export const pipeline = createConverterPipeline();
