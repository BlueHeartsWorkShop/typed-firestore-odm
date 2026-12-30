import { isStandardSchema, safeValidateSchema, validateSchema } from '../schema/standard-schema';
import { isFieldValueSentinel, isTimestampLike, increment, serverTimestamp } from '../types/firestore';
import { isPlainObject, isSafeTopLevelFieldName, setOwnProperty } from '../types/plain-object';
import { applyComputed, applyDerive } from './derive';
import type { ComputedMap, DeriveMap } from './derive';
import { applyMigrations, compileMigrations, deepFreeze } from './migrations';
import type { CompiledMigrations, MigrationOptions } from './migrations';
import { optimisticLockField } from './optimistic-lock';
import type { OptimisticLockConfig } from './optimistic-lock';
import { softDeleteField } from './soft-delete';
import type { SoftDeleteConfig } from './soft-delete';
import {
  applySchemaOutput, getDefType, getSchemaDef, getSchemaObjectShape, isStrictObjectSchema, unwrapSchema, validateWrite,
} from './sentinels';
import type { DocumentData } from './sentinels';
import {
  applyWriteTransforms,
  assertNoPathConflicts,
  readPath,
  splitPath,
  stripUpdateFields,
  validateTouched,
  writePath,
} from './touched-validation';
import type { FieldSchemaEntry, ImmutableUpdateMode, UnknownUpdatePathMode } from './touched-validation';
import type { AnyStandardSchema, SchemaSet, StandardSchemaV1 } from '../types/schema';

export type { UnknownUpdatePathMode, ImmutableUpdateMode };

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
export type WriteFilter = (data: DocumentData, context: WriteContext) => DocumentData;

/**
 * Per-field conversion. Declared with method syntax so that a transform typed for a
 * specific field value stays assignable to the untyped pipeline options.
 */
export interface FieldTransform<TValue = any> {
  read?(value: any, context: ReadContext): any;
  write?(value: TValue, context: WriteContext): any;
}

export interface LifecycleHooks {
  readonly beforeCreate?: WriteFilter | undefined;
  readonly beforeSet?: WriteFilter | undefined;
  readonly beforeUpdate?: WriteFilter | undefined;
  readonly afterRead?: ReadFilter | undefined;
}

export interface TimestampOptions {
  readonly enabled?: boolean;
  readonly createdAtField?: string;
  readonly updatedAtField?: string;
  readonly archivedAtField?: string;
}

export interface RestoreOptions {
  readonly migrate?: boolean | undefined;
  readonly validate?: boolean | undefined;
}

export interface ConverterPipelineOptions<TSchemas extends SchemaSet = SchemaSet> extends MigrationOptions {
  readonly softDelete?: SoftDeleteConfig | undefined;
  readonly optimisticLock?: OptimisticLockConfig | undefined;
  readonly derive?: DeriveMap | undefined;
  readonly computed?: ComputedMap | undefined;
  readonly schemas?: TSchemas | undefined;
  readonly readFilters?: readonly ReadFilter[] | undefined;
  readonly writeFilters?: readonly WriteFilter[] | undefined;
  readonly immutableFields?: readonly string[] | undefined;
  readonly ignoreAttributesAtUpdate?: readonly string[] | undefined;
  readonly injectId?: boolean | undefined;
  /** `true` / `false` are shorthands for `{ enabled: true }` / `{ enabled: false }`. */
  readonly timestamps?: boolean | TimestampOptions | undefined;
  /** Top-level or dot-notation field conversions, applied after the read or write filters. */
  readonly transforms?: Readonly<Record<string, FieldTransform | undefined>> | undefined;
  readonly hooks?: LifecycleHooks | undefined;
  readonly parentalIdField?: string | false | undefined;
  readonly validateOnGet?: boolean | undefined;
  readonly validateOnWrite?: boolean | undefined;
  /**
   * Schemas for individual field paths (`'profile.visits'`, or `'scores.*'` where `*` matches one segment).
   * They validate only the paths that `update()` and merge `set()` touch, since those writes are partial.
   */
  readonly fieldSchemas?: Readonly<Record<string, AnyStandardSchema>> | undefined;
  /** Handling of touched paths without a matching `fieldSchemas` entry. Only active with `fieldSchemas`. Defaults to `'allow'`. */
  readonly unknownUpdatePath?: UnknownUpdatePathMode | undefined;
  /** Handling of `immutableFields` in `update()`. Defaults to `'strip'`. */
  readonly onImmutableUpdate?: ImmutableUpdateMode | undefined;
}

export class ConverterPipeline<TSchemas extends SchemaSet = SchemaSet> {
  private readonly compiledMigrations: CompiledMigrations;
  private readonly immutableSet: ReadonlySet<string>;
  private readonly excludedSet: ReadonlySet<string>;
  private readonly hasNestedExclusions: boolean;
  private readonly nestedPrefixes: ReadonlySet<string>;
  private readonly immutableNestedPrefixes: ReadonlySet<string>;
  private readonly onImmutableUpdate: ImmutableUpdateMode;
  readonly createdAtField: string;
  readonly updatedAtField: string;
  readonly deletedAtField: string | undefined;
  readonly lockField: string | undefined;
  readonly archivedAtField: string;
  get deriveMap(): DeriveMap | undefined {
    return this.options.derive;
  }
  private readonly timestampsEnabled: boolean;
  private readonly fieldSchemaEntries: readonly FieldSchemaEntry[];
  private readonly wildcardCounts: ReadonlyMap<readonly string[], number>;

  get autoTimestamps(): boolean {
    return this.timestampsEnabled;
  }

  constructor(private readonly options: ConverterPipelineOptions<TSchemas> = {}) {
    this.compiledMigrations = compileMigrations(options.migrations, options.schemaVersion, options);
    this.deletedAtField = softDeleteField(options.softDelete);
    this.lockField = optimisticLockField(options.optimisticLock);
    const { ignoreAttributesAtUpdate = [] } = options;
    const timestamps: TimestampOptions | undefined =
      typeof options.timestamps === 'boolean' ? { enabled: options.timestamps } : options.timestamps;
    const immutableFields = options.immutableFields ??
      (timestamps?.enabled !== false ? [timestamps?.createdAtField ?? 'createdAt'] : []);
    const immutableSet = new Set(immutableFields);
    const excludedSet = new Set([...immutableFields, ...ignoreAttributesAtUpdate]);
    if (options.injectId !== false) excludedSet.add('id');
    const nestedPrefixes = new Set<string>();
    const immutableNestedPrefixes = new Set<string>();
    let hasNestedExclusions = false;
    for (const field of excludedSet) {
      let dot = field.indexOf('.');
      if (dot !== -1) {
        hasNestedExclusions = true;
        const isImmutable = immutableSet.has(field);
        while (dot !== -1) {
          const prefix = field.slice(0, dot);
          nestedPrefixes.add(prefix);
          if (isImmutable) immutableNestedPrefixes.add(prefix);
          dot = field.indexOf('.', dot + 1);
        }
      }
    }
    this.fieldSchemaEntries = Object.entries(options.fieldSchemas ?? {}).map(([path, schema]) => [path, splitPath(path), schema]);
    this.wildcardCounts = new Map(this.fieldSchemaEntries.map(([, segments]) => [segments, segments.filter(segment => segment === '*').length]));
    this.immutableSet = immutableSet;
    this.excludedSet = excludedSet;
    this.hasNestedExclusions = hasNestedExclusions;
    this.nestedPrefixes = nestedPrefixes;
    this.immutableNestedPrefixes = immutableNestedPrefixes;
    this.onImmutableUpdate = options.onImmutableUpdate ?? 'strip';
    this.timestampsEnabled = timestamps?.enabled !== false;
    const createdAtField = timestamps?.createdAtField ?? 'createdAt';
    const updatedAtField = timestamps?.updatedAtField ?? 'updatedAt';
    const archivedAtField = timestamps?.archivedAtField ?? 'archivedAt';
    if (!isSafeTopLevelFieldName(createdAtField)) {
      throw new RangeError('timestamps.createdAtField must be a non-empty string without dots or reserved names');
    }
    if (!isSafeTopLevelFieldName(updatedAtField)) {
      throw new RangeError('timestamps.updatedAtField must be a non-empty string without dots or reserved names');
    }
    if (!isSafeTopLevelFieldName(archivedAtField)) {
      throw new RangeError('timestamps.archivedAtField must be a non-empty string without dots or reserved names');
    }
    if (options.parentalIdField !== undefined && options.parentalIdField !== false && !isSafeTopLevelFieldName(options.parentalIdField)) {
      throw new RangeError('parentalIdField must be a non-empty string without dots or reserved names');
    }
    const metadataFields: Array<[string, string]> = [];
    if (this.timestampsEnabled) {
      metadataFields.push(
        ['timestamps.createdAtField', createdAtField],
        ['timestamps.updatedAtField', updatedAtField],
        ['timestamps.archivedAtField', archivedAtField],
      );
    }
    if (this.deletedAtField !== undefined) {
      metadataFields.push(['softDelete.field', this.deletedAtField]);
    }
    const versionEnabled =
      this.compiledMigrations.schemaVersion !== undefined ||
      this.compiledMigrations.steps.length > 0 ||
      options.versionField !== undefined;
    if (versionEnabled) {
      metadataFields.push(['versionField', this.compiledMigrations.versionField]);
    }
    if (options.injectId !== false) metadataFields.push(['injectId', 'id']);
    if (this.lockField !== undefined) metadataFields.push(['optimisticLock.field', this.lockField]);
    const effectiveParentalIdField = options.parentalIdField ?? 'parentalId';
    if (effectiveParentalIdField !== false) {
      metadataFields.push(['parentalIdField', effectiveParentalIdField]);
    }
    const seenMetadata = new Map<string, string>();
    for (const [label, fieldName] of metadataFields) {
      const existingLabel = seenMetadata.get(fieldName);
      if (existingLabel !== undefined) {
        throw new RangeError(`Colliding metadata field "${fieldName}" used by both ${existingLabel} and ${label}`);
      }
      seenMetadata.set(fieldName, label);
    }
    this.createdAtField = createdAtField;
    this.updatedAtField = updatedAtField;
    this.archivedAtField = archivedAtField;
  }

  fromFirestoreRaw(data: DocumentData): DocumentData {
    return data;
  }

  fromFirestoreGet(
    data: DocumentData,
    context: ReadContext,
    options?: { readonly validate?: boolean | undefined },
  ): DocumentData {
    const { schemaVersion, versionField, onFutureVersion, steps } = this.compiledMigrations;
    const hasMigrations = schemaVersion !== undefined || steps.length > 0;
    const rawVersion = Object.hasOwn(data, versionField) ? data[versionField] : undefined;
    const isFutureVersion =
      schemaVersion !== undefined &&
      typeof rawVersion === 'number' &&
      Number.isInteger(rawVersion) &&
      rawVersion > schemaVersion;
    const source = hasMigrations
      ? applyMigrations(data, this.options, this.compiledMigrations)
      : data;
    const freezeOutput = isFutureVersion && onFutureVersion === 'readonly';
    const initial = this.options.injectId === false ? { ...source } : { ...source, id: context.id };
    const readFiltered = this.options.readFilters?.reduce((value, filter) => filter(value, context), initial) ?? initial;
    const transformed = this.applyReadTransforms(readFiltered, context);
    const afterRead = this.options.hooks?.afterRead;
    const filtered = afterRead ? afterRead(transformed, context) : transformed;
    const schema = this.options.schemas?.get ?? this.options.schemas?.base;
    const shouldValidate = options?.validate ?? (this.options.validateOnGet !== false);
    if (!schema || !shouldValidate) {
      const withComputed = applyComputed(filtered, this.options.computed);
      return freezeOutput ? deepFreeze(withComputed) : withComputed;
    }
    const keepFutureVersion = isFutureVersion && (onFutureVersion === 'readonly' || onFutureVersion === 'passthrough');
    let toValidate = filtered;
    if (keepFutureVersion) {
      const stripped = stripUnknownFutureFields(filtered, schema, undefined, { field: versionField, value: schemaVersion });
      if (isPlainObject(stripped)) {
        toValidate = stripped;
        if (Object.hasOwn(toValidate, versionField)) {
          const rootShape = getSchemaObjectShape(schema);
          if (!isStrictObjectSchema(schema) || rootShape === undefined || Object.hasOwn(rootShape, versionField)) {
            toValidate = { ...toValidate };
            setOwnProperty(toValidate, versionField, schemaVersion);
          }
        }
      }
    }
    const validated = applySchemaOutput(validateSchema(schema, toValidate));
    // Object schemas strip unknown keys, so restore the injected ID unless the schema produced one.
    let output = this.options.injectId !== false && !Object.hasOwn(validated, 'id')
      ? { ...validated, id: context.id }
      : validated;
    if (isFutureVersion && (onFutureVersion === 'readonly' || onFutureVersion === 'passthrough')) {
      output = restoreFutureFields(filtered, output, new Set([versionField])) as DocumentData;
      if (!Object.hasOwn(output, versionField) || output[versionField] !== rawVersion) {
        const copy = { ...output };
        setOwnProperty(copy, versionField, rawVersion);
        output = copy;
      }
    }
    output = applyComputed(output, this.options.computed);
    return freezeOutput ? deepFreeze(output) : output;
  }

  toFirestoreCreate(data: DocumentData, context: WriteContext): DocumentData {
    const derived = applyDerive(this.stripInjectedId(data), this.options.derive, false);
    const filtered = this.applyWriteFilters(derived, context);
    const createSchema = this.options.schemas?.create ?? this.options.schemas?.set ?? this.options.schemas?.base;
    const output = this.stripInjectedId(this.validateWrite(filtered, createSchema));
    const parentalIdField = this.options.parentalIdField ?? 'parentalId';
    return {
      ...output,
      ...(this.autoTimestamps ? { [this.createdAtField]: serverTimestamp() } : {}),
      ...this.updatedAt(),
      ...this.deletionStamp(output, filtered),
      ...this.versionStamp(),
      ...(this.lockField !== undefined && output[this.lockField] === undefined ? { [this.lockField]: 1 } : {}),
      ...(parentalIdField !== false && context.parentId !== undefined &&
        output[parentalIdField] === undefined
        ? { [parentalIdField]: context.parentId }
        : {}),
    };
  }

  toFirestoreSet(
    data: DocumentData,
    context: WriteContext,
    options?: { merge?: boolean | undefined; mergeFields?: readonly string[] | undefined },
  ): DocumentData {
    const isMerge = options?.merge === true || options?.mergeFields !== undefined;
    const derived = applyDerive(data, this.options.derive, isMerge);
    const filtered = this.applyWriteFilters(derived, context, d => this.stripUpdateFields(d));
    let input = this.stripUpdateFields(filtered);
    if (isMerge) {
      let effectiveMergeFields = options?.mergeFields;
      if (effectiveMergeFields !== undefined) {
        const kept = effectiveMergeFields.filter(
          field => !this.isExcludedPath(field) && !this.isExcludedAncestorPath(field),
        );
        for (const field of effectiveMergeFields) {
          if (this.isExcludedAncestorPath(field) && !kept.some(other => other.startsWith(`${field}.`))) {
            input = deletePath(input, splitPath(field));
          }
        }
        effectiveMergeFields = kept;
      }
      const lockStamp = this.lockField !== undefined && input[this.lockField] === undefined
        ? { [this.lockField]: increment(1) }
        : {};
      return { ...this.validateTouched(input, 'merge', effectiveMergeFields), ...this.updatedAt(), ...lockStamp };
    }
    const output = this.stripUpdateFields(this.validateWrite(input));
    const lockStamp = this.lockField !== undefined && output[this.lockField] === undefined
      ? { [this.lockField]: 1 }
      : {};
    return { ...output, ...this.updatedAt(), ...this.deletionStamp(output, input), ...this.versionStamp(), ...lockStamp };
  }

  toFirestoreUpdate(data: DocumentData, context: WriteContext): DocumentData {
    if (this.onImmutableUpdate === 'error') {
      this.assertNoImmutableFields(data);
    }
    assertNoPathConflicts(this.stripUpdateFields(data, true));
    const derived = applyDerive(data, this.options.derive, true);
    const filtered = this.applyWriteFilters(derived, context, d => {
      if (this.onImmutableUpdate === 'error') this.assertNoImmutableFields(d);
      return this.stripUpdateFields(d, true);
    });
    const hasPostProcessors =
      (this.options.writeFilters?.length ?? 0) > 0 ||
      this.options.transforms !== undefined ||
      this.options.derive !== undefined ||
      this.options.hooks?.beforeUpdate !== undefined;
    if (this.onImmutableUpdate === 'error' && (filtered !== data || hasPostProcessors)) {
      this.assertNoImmutableFields(filtered);
    }
    const stripped = this.stripUpdateFields(filtered, true);
    if (filtered !== data || hasPostProcessors) {
      assertNoPathConflicts(stripped);
    }
    const lockStamp = this.lockField !== undefined && stripped[this.lockField] === undefined
      ? { [this.lockField]: increment(1) }
      : {};
    return { ...this.validateTouched(stripped, 'update'), ...this.updatedAt(), ...lockStamp };
  }

  toFirestoreArchive(data: DocumentData, _context: WriteContext): DocumentData {
    const output = this.stripInjectedId(data);
    return {
      ...output,
      ...(this.autoTimestamps ? { [this.archivedAtField]: serverTimestamp() } : {}),
      ...this.updatedAt(),
    };
  }

  toFirestoreRestore(data: DocumentData, _context: WriteContext, options?: RestoreOptions): DocumentData {
    const idStripped = this.stripInjectedId(data);
    let stripped: DocumentData = idStripped;
    if (this.autoTimestamps) {
      const { [this.archivedAtField]: _archivedAt, ...rest } = idStripped;
      stripped = rest;
    }
    let output: DocumentData = stripped;
    const shouldMigrate = options?.migrate === true;
    const shouldValidate = options?.validate === true;
    const { schemaVersion, versionField, onFutureVersion, steps } = this.compiledMigrations;
    const hasMigrations = schemaVersion !== undefined || steps.length > 0;
    const preHasVersion = Object.hasOwn(stripped, versionField) && stripped[versionField] !== undefined;
    const preVersion = preHasVersion ? stripped[versionField] : undefined;
    const isFutureVersion =
      schemaVersion !== undefined &&
      typeof preVersion === 'number' &&
      Number.isInteger(preVersion) &&
      preVersion > schemaVersion;
    if (shouldMigrate && hasMigrations) {
      // Restore builds write data, so a future-version document must stay mutable instead of frozen.
      output = applyMigrations(output, this.options, onFutureVersion === 'readonly'
        ? { ...this.compiledMigrations, onFutureVersion: 'passthrough' }
        : this.compiledMigrations);
    }
    if (this.deletedAtField !== undefined) {
      const { [this.deletedAtField]: _deletedAt, ...withoutDeleted } = output;
      output = withoutDeleted;
    }
    const preValidate = output;
    const migratedHasVersion = Object.hasOwn(preValidate, versionField) && preValidate[versionField] !== undefined;
    const migratedVersion = migratedHasVersion ? preValidate[versionField] : undefined;
    const parentalIdField = this.options.parentalIdField ?? 'parentalId';
    const preservedMetadata: DocumentData = {};
    if (shouldValidate) {
      const schema = this.options.schemas?.set ?? this.options.schemas?.base;
      if (schema) {
        const shape = getSchemaObjectShape(schema);
        const keepFutureVersion = isFutureVersion && (onFutureVersion === 'readonly' || onFutureVersion === 'passthrough');
        let toValidate = output;
        let copied = false;
        if (keepFutureVersion) {
          const stripped = stripUnknownFutureFields(output, schema, undefined, { field: versionField, value: schemaVersion });
          if (isPlainObject(stripped)) {
            toValidate = stripped;
            copied = stripped !== output;
            if (Object.hasOwn(toValidate, versionField)) {
              const rootShape = getSchemaObjectShape(schema);
              if (!isStrictObjectSchema(schema) || rootShape === undefined || Object.hasOwn(rootShape, versionField)) {
                toValidate = copied ? toValidate : { ...toValidate };
                copied = true;
                setOwnProperty(toValidate, versionField, schemaVersion);
              }
            }
          }
        } else if (isStrictObjectSchema(schema) && shape !== undefined) {
          const managedKeys = [
            ...(this.autoTimestamps ? [this.createdAtField, this.updatedAtField] : []),
            ...(parentalIdField !== false ? [parentalIdField] : []),
            ...(hasMigrations || preHasVersion ? [versionField] : []),
          ];
          for (const key of managedKeys) {
            if (!Object.hasOwn(shape, key) && Object.hasOwn(toValidate, key)) {
              if (!copied) {
                toValidate = { ...toValidate };
                copied = true;
              }
              delete toValidate[key];
            }
          }
        }
        if (this.deletedAtField !== undefined && shape !== undefined && Object.hasOwn(shape, this.deletedAtField)) {
          const deletedSchema = shape[this.deletedAtField] as StandardSchemaV1 | undefined;
          if (deletedSchema !== undefined && safeValidateSchema(deletedSchema, null).success) {
            if (!copied) {
              toValidate = { ...toValidate };
              copied = true;
            }
            setOwnProperty(toValidate, this.deletedAtField, null);
          }
        }
        const restoredTimestamps = new Map<string, unknown>();
        if (this.autoTimestamps && shape !== undefined) {
          for (const key of [this.createdAtField, this.updatedAtField]) {
            if (!Object.hasOwn(shape, key) || !Object.hasOwn(toValidate, key)) continue;
            const rawVal = toValidate[key];
            if (!isTimestampLike(rawVal) || typeof rawVal.toDate !== 'function') continue;
            const fieldSchema = shape[key] as StandardSchemaV1 | undefined;
            if (fieldSchema !== undefined && !safeValidateSchema(fieldSchema, rawVal).success) {
              if (!copied) {
                toValidate = { ...toValidate };
                copied = true;
              }
              restoredTimestamps.set(key, rawVal);
              setOwnProperty(toValidate, key, rawVal.toDate());
            }
          }
        }
        output = validateWrite(schema, toValidate);
        for (const [key, rawVal] of restoredTimestamps) {
          if (Object.hasOwn(output, key)) {
            output = { ...output };
            setOwnProperty(output, key, rawVal);
          }
        }
      }
      if (this.autoTimestamps && Object.hasOwn(preValidate, this.createdAtField) && preValidate[this.createdAtField] !== undefined &&
          !Object.hasOwn(output, this.createdAtField)) {
        setOwnProperty(preservedMetadata, this.createdAtField, preValidate[this.createdAtField]);
      }
      if (
        parentalIdField !== false &&
        Object.hasOwn(preValidate, parentalIdField) &&
        preValidate[parentalIdField] !== undefined &&
        !Object.hasOwn(output, parentalIdField)
      ) {
        setOwnProperty(preservedMetadata, parentalIdField, preValidate[parentalIdField]);
      }
      if (isFutureVersion && (onFutureVersion === 'readonly' || onFutureVersion === 'passthrough')) {
        const skipTopLevel = new Set<string>([versionField]);
        if (this.deletedAtField !== undefined) skipTopLevel.add(this.deletedAtField);
        if (this.autoTimestamps) skipTopLevel.add(this.updatedAtField);
        output = restoreFutureFields(preValidate, output, skipTopLevel) as DocumentData;
      }
    }
    const versionStamp = this.versionStamp();
    const versionRestore = shouldMigrate
      ? isFutureVersion
        ? { [versionField]: preVersion }
        : Object.hasOwn(versionStamp, versionField)
          ? versionStamp
          : migratedHasVersion
            ? { [versionField]: migratedVersion }
            : {}
      : shouldValidate && preHasVersion
        ? { [versionField]: preVersion }
        : {};
    return {
      ...preservedMetadata,
      ...output,
      ...(this.deletedAtField !== undefined ? { [this.deletedAtField]: null } : {}),
      ...versionRestore,
      ...this.updatedAt(),
    };
  }

  private stripInjectedId(data: DocumentData): DocumentData {
    if (this.options.injectId === false) return data;
    const { id: _id, ...output } = data;
    return output;
  }

  /** Runs the write filters, then the field transforms, then the hook matching the write mode. */
  private applyWriteFilters(data: DocumentData, context: WriteContext, preTransform?: (d: DocumentData) => DocumentData): DocumentData {
    const rawFiltered = this.options.writeFilters?.reduce((value, filter) => filter(value, context), data) ?? data;
    const filtered = preTransform ? preTransform(rawFiltered) : rawFiltered;
    const transformed = applyWriteTransforms(filtered, this.options.transforms, context);
    const hook = this.writeHook(context.mode);
    return hook ? hook(transformed, context) : transformed;
  }

  private writeHook(mode: WriteContext['mode']): WriteFilter | undefined {
    switch (mode) {
      case 'create': return this.options.hooks?.beforeCreate;
      case 'set': return this.options.hooks?.beforeSet;
      case 'update': return this.options.hooks?.beforeUpdate;
      default: return undefined;
    }
  }

  private applyReadTransforms(data: DocumentData, context: ReadContext): DocumentData {
    const transforms = this.options.transforms;
    if (!transforms) return data;
    let result: DocumentData | undefined;
    for (const [key, transform] of Object.entries(transforms)) {
      if (transform?.read === undefined) continue;
      const current = result ?? data;
      if (Object.hasOwn(current, key)) {
        const value = current[key];
        if (value === undefined) continue;
        result ??= { ...data };
        setOwnProperty(result, key, transform.read(value, context));
      } else if (key.includes('.')) {
        const path = splitPath(key);
        const found = readPath(current, path);
        if (!found.exists || found.value === undefined) continue;
        result = writePath(current, path, transform.read(found.value, context));
      }
    }
    return result ?? data;
  }

  private validateWrite(
    data: DocumentData,
    schema: StandardSchemaV1 | undefined = this.options.schemas?.set ?? this.options.schemas?.base,
  ): DocumentData {
    return schema && this.options.validateOnWrite !== false ? validateWrite(schema, data) : data;
  }

  private validateTouched(data: DocumentData, mode: 'update' | 'merge', mergeFields?: readonly string[]): DocumentData {
    if (this.options.fieldSchemas === undefined || this.options.validateOnWrite === false) return data;
    return validateTouched(data, {
      entries: this.fieldSchemaEntries,
      wildcardCounts: this.wildcardCounts,
      deletedAtField: this.deletedAtField,
      unknownUpdatePath: this.options.unknownUpdatePath,
      mode,
      mergeFields,
    });
  }

  private isImmutablePath(path: string): boolean {
    if (this.immutableSet.has(path)) return true;
    let dot = path.indexOf('.');
    while (dot !== -1) {
      if (this.immutableSet.has(path.slice(0, dot))) return true;
      dot = path.indexOf('.', dot + 1);
    }
    return false;
  }

  private assertNoImmutableFields(data: DocumentData, prefix = ''): void {
    for (const key of Object.keys(data)) {
      const path = prefix ? `${prefix}${key}` : key;
      if (this.isImmutablePath(path)) {
        throw new TypeError(`Cannot update immutable field "${path}"`);
      }
      if (this.immutableNestedPrefixes.has(path)) {
        throw new TypeError(`Cannot update immutable field ancestor "${path}"`);
      }
      const value = data[key];
      if (
        this.hasNestedExclusions &&
        isPlainObject(value) &&
        !isFieldValueSentinel(value) &&
        !isTimestampLike(value) &&
        this.nestedPrefixes.has(path)
      ) {
        this.assertNoImmutableFields(value, `${path}.`);
      }
    }
  }

  isImmutableAncestorPath(path: string): boolean {
    return this.immutableNestedPrefixes.has(path);
  }

  isExcludedAncestorPath(path: string): boolean {
    return this.nestedPrefixes.has(path);
  }

  isExcludedPath(path: string): boolean {
    if (this.excludedSet.has(path)) return true;
    let dot = path.indexOf('.');
    while (dot !== -1) {
      if (this.excludedSet.has(path.slice(0, dot))) return true;
      dot = path.indexOf('.', dot + 1);
    }
    return false;
  }

  private stripUpdateFields(data: DocumentData, replaceWholeMaps = false): DocumentData {
    return stripUpdateFields(data, {
      isExcludedPath: path => this.isExcludedPath(path),
      isImmutableAncestorPath: path => this.isImmutableAncestorPath(path),
      isExcludedAncestorPath: path => this.isExcludedAncestorPath(path),
      replaceWholeMaps,
      hasNestedExclusions: this.hasNestedExclusions,
      nestedPrefixes: this.nestedPrefixes,
    });
  }

  private deletionStamp(output: DocumentData, filtered: DocumentData): DocumentData {
    const field = this.deletedAtField;
    if (field === undefined) return {};
    if (Object.hasOwn(output, field)) {
      const value = output[field];
      if (isFieldValueSentinel(value) && value.__odmFieldValue !== 'serverTimestamp') {
        return { [field]: null };
      }
      return { [field]: value ?? null };
    }
    if (Object.hasOwn(filtered, field)) {
      const candidate = filtered[field];
      if (
        candidate === null ||
        candidate instanceof Date ||
        isTimestampLike(candidate) ||
        (isFieldValueSentinel(candidate) && candidate.__odmFieldValue === 'serverTimestamp')
      ) {
        return { [field]: candidate };
      }
    }
    return { [field]: null };
  }

  private versionStamp(): DocumentData {
    const { schemaVersion, versionField } = this.compiledMigrations;
    return schemaVersion === undefined ? {} : { [versionField]: schemaVersion };
  }

  private updatedAt(): DocumentData {
    return this.autoTimestamps ? { [this.updatedAtField]: serverTimestamp() } : {};
  }
}

interface VersionOverride {
  readonly field: string;
  readonly value: unknown;
}

function normalizeVersionForOption(
  candidate: unknown,
  option: unknown,
  versionOverride: VersionOverride | undefined,
): unknown {
  if (versionOverride === undefined || !isPlainObject(candidate) || !Object.hasOwn(candidate, versionOverride.field)) {
    return candidate;
  }
  const optShape = getSchemaObjectShape(option);
  if (isStrictObjectSchema(option) && optShape !== undefined && !Object.hasOwn(optShape, versionOverride.field)) {
    return candidate;
  }
  const copy = { ...candidate };
  setOwnProperty(copy, versionOverride.field, versionOverride.value);
  return copy;
}

function collectIntersectionMembers(
  schema: unknown,
  out: unknown[] = [],
  visited = new Set<object>(),
): unknown[] {
  const unwrapped = unwrapSchema(schema);
  if (typeof unwrapped !== 'object' || unwrapped === null || visited.has(unwrapped)) {
    return out;
  }
  const s = unwrapped as { readonly type?: unknown; readonly options?: unknown };
  const def = getSchemaDef(unwrapped);
  const type = getDefType(def) ?? (typeof s.type === 'string' ? s.type : undefined);
  if (type === 'intersection' || type === 'intersect' || def?.typeName === 'ZodIntersection') {
    visited.add(unwrapped);
    if (def?.left !== undefined) collectIntersectionMembers(def.left, out, visited);
    if (def?.right !== undefined) collectIntersectionMembers(def.right, out, visited);
    const options = Array.isArray(def?.options) ? def.options : Array.isArray(s.options) ? s.options : undefined;
    if (options !== undefined) {
      for (const option of options) collectIntersectionMembers(option, out, visited);
    }
    return out;
  }
  out.push(unwrapped);
  return out;
}

function resolveIntersectionUnionMember(
  value: Record<string, unknown>,
  member: unknown,
  versionOverride: VersionOverride | undefined,
): unknown {
  const unwrapped = unwrapSchema(member);
  if (typeof unwrapped !== 'object' || unwrapped === null) return member;
  const def = getSchemaDef(unwrapped);
  const s = unwrapped as { readonly type?: unknown; readonly options?: unknown; readonly key?: unknown };
  const type = getDefType(def) ?? (typeof s.type === 'string' ? s.type : undefined);
  if (type !== 'union' && type !== 'variant') return member;
  const options = Array.isArray(def?.options) ? def.options : Array.isArray(s.options) ? s.options : undefined;
  if (options === undefined) return member;
  const discriminator = typeof def?.discriminator === 'string'
    ? def.discriminator
    : typeof s.key === 'string'
      ? s.key
      : undefined;
  if (discriminator !== undefined && Object.hasOwn(value, discriminator)) {
    const actual = versionOverride !== undefined && discriminator === versionOverride.field
      ? versionOverride.value
      : value[discriminator];
    for (const option of options) {
      const opt = unwrapSchema(option);
      const optShape = getSchemaObjectShape(opt);
      const discSchema = optShape !== undefined && Object.hasOwn(optShape, discriminator)
        ? optShape[discriminator]
        : undefined;
      if (isStandardSchema(discSchema) && safeValidateSchema(discSchema, actual).success) return resolveIntersectionUnionMember(value, opt, versionOverride);
    }
    return member;
  }
  // Regular union: pick the object option sharing the most keys with the value.
  let best: unknown;
  let bestScore = 0;
  for (const option of options) {
    const opt = unwrapSchema(option);
    const optShape = getSchemaObjectShape(opt);
    if (optShape === undefined) continue;
    let score = 0;
    for (const key of Object.keys(value)) if (Object.hasOwn(optShape, key)) score++;
    if (score > bestScore) {
      best = opt;
      bestScore = score;
    }
  }
  return best === undefined ? member : resolveIntersectionUnionMember(value, best, versionOverride);
}

function stripIntersectionValue(
  value: unknown,
  members: readonly unknown[],
  seen: WeakMap<object, Set<object>>,
  versionOverride?: VersionOverride,
): unknown {
  if (typeof value !== 'object' || value === null) return value;
  if (isFieldValueSentinel(value) || isTimestampLike(value)) return value;
  if (Array.isArray(value)) {
    let current: unknown = value;
    for (const member of members) {
      current = stripUnknownFutureFields(current, member, seen, versionOverride);
    }
    return current;
  }
  if (!isPlainObject(value)) return value;
  let seenSchemas = seen.get(value);
  const addedMembers: object[] = [];
  const activeMembers: unknown[] = [];
  for (const member of members) {
    if (typeof member === 'object' && member !== null) {
      if (seenSchemas?.has(member)) continue;
      if (seenSchemas === undefined) {
        seenSchemas = new Set<object>();
        seen.set(value, seenSchemas);
      }
      seenSchemas.add(member);
      addedMembers.push(member);
    }
    activeMembers.push(member);
  }
  if (activeMembers.length === 0) return value;
  try {
    const shapes: Record<string, unknown>[] = [];
    let allObjectMembers = true;
    let allStrict = true;
    // Track members that could not be resolved to object shapes (e.g. unresolved unions/variants)
    const nonShapeMemberIndices: number[] = [];
    for (let i = 0; i < activeMembers.length; i++) {
      const rawMember = activeMembers[i];
      const member = resolveIntersectionUnionMember(value, rawMember, versionOverride);
      const shape = getSchemaObjectShape(member);
      if (shape === undefined) {
        allObjectMembers = false;
        nonShapeMemberIndices.push(i);
        continue;
      }
      shapes.push(shape);
      if (!isStrictObjectSchema(member)) allStrict = false;
    }
    // Even if some members could not be resolved to shapes, still run stripping
    // if we have at least one resolved shape. Keys not in any shape are only stripped
    // when ALL resolved shapes are strict objects.
    if (shapes.length === 0) {
      // No resolved shapes at all - bail out, but only if there are no non-shape members
      // that could potentially contribute after resolution.
      return value;
    }
    const stripUnknown = allObjectMembers && allStrict;
    let copy: DocumentData | undefined;
    const keys = Object.keys(value);
    for (let i = 0; i < keys.length; i++) {
      const key = keys[i]!;
      const entry = value[key];
      const fieldSchemas: unknown[] = [];
      for (const shape of shapes) {
        if (Object.hasOwn(shape, key)) fieldSchemas.push(shape[key]);
      }
      if (fieldSchemas.length === 0) {
        if (stripUnknown) {
          if (copy === undefined) {
            copy = {};
            for (let j = 0; j < i; j++) setOwnProperty(copy, keys[j]!, value[keys[j]!]);
          }
        } else if (copy !== undefined) {
          setOwnProperty(copy, key, entry);
        }
        continue;
      }
      let next: unknown;
      if (fieldSchemas.length === 1) {
        next = stripUnknownFutureFields(entry, fieldSchemas[0], seen);
      } else {
        const flattened: unknown[] = [];
        for (const fieldSchema of fieldSchemas) {
          collectIntersectionMembers(fieldSchema, flattened);
        }
        next = flattened.length === 1
          ? stripUnknownFutureFields(entry, flattened[0], seen)
          : stripIntersectionValue(entry, flattened, seen);
      }
      if (next !== entry && copy === undefined) {
        copy = {};
        for (let j = 0; j < i; j++) setOwnProperty(copy, keys[j]!, value[keys[j]!]);
      }
      if (copy !== undefined) setOwnProperty(copy, key, next);
    }
    return copy ?? value;
  } finally {
    if (seenSchemas !== undefined) {
      for (const member of addedMembers) seenSchemas.delete(member);
      if (seenSchemas.size === 0) seen.delete(value);
    }
  }
}

function stripUnknownFutureFields(
  value: unknown,
  schema: unknown,
  seen = new WeakMap<object, Set<object>>(),
  versionOverride?: VersionOverride,
): unknown {
  if (typeof value !== 'object' || value === null) return value;
  if (isFieldValueSentinel(value) || isTimestampLike(value)) return value;
  const unwrapped = unwrapSchema(schema);
  if (typeof unwrapped !== 'object' || unwrapped === null) return value;
  let seenSchemas = seen.get(value);
  if (seenSchemas?.has(unwrapped)) return value;
  if (seenSchemas === undefined) {
    seenSchemas = new Set<object>();
    seen.set(value, seenSchemas);
  }
  seenSchemas.add(unwrapped);
  try {
    const s = unwrapped as {
      readonly element?: unknown;
      readonly item?: unknown;
      readonly items?: unknown;
      readonly rest?: unknown;
      readonly value?: unknown;
      readonly options?: unknown;
      readonly key?: unknown;
      readonly type?: unknown;
    };
    const def = getSchemaDef(unwrapped);
    const type = getDefType(def) ?? (typeof s.type === 'string' ? s.type : undefined);
    if (type === 'intersection' || type === 'intersect' || def?.typeName === 'ZodIntersection') {
      const members = collectIntersectionMembers(unwrapped);
      if (members.length === 0) return value;
      return stripIntersectionValue(value, members, seen, versionOverride);
    }
    if (type === 'union' || type === 'variant') {
      const options = Array.isArray(def?.options) ? def.options : Array.isArray(s.options) ? s.options : undefined;
      if (options !== undefined) {
        const discriminator = typeof def?.discriminator === 'string'
          ? def.discriminator
          : typeof s.key === 'string'
            ? s.key
            : undefined;
        if (isPlainObject(value) && discriminator !== undefined && Object.hasOwn(value, discriminator)) {
          const actual =
            versionOverride !== undefined && discriminator === versionOverride.field
              ? versionOverride.value
              : value[discriminator];
          let firstMatchedStripped: unknown;
          let matchedAny = false;
          for (const option of options) {
            const optShape = getSchemaObjectShape(option);
            const discSchema = optShape !== undefined && Object.hasOwn(optShape, discriminator)
              ? optShape[discriminator]
              : undefined;
            if (!isStandardSchema(discSchema) || !safeValidateSchema(discSchema, actual).success) continue;
            const candidate = stripUnknownFutureFields(value, option, seen, versionOverride);
            if (!matchedAny) {
              firstMatchedStripped = candidate;
              matchedAny = true;
            }
            const candidateToCheck = normalizeVersionForOption(candidate, option, versionOverride);
            if (isStandardSchema(option) && safeValidateSchema(option, candidateToCheck).success) {
              return candidate;
            }
          }
          if (matchedAny) return firstMatchedStripped;
        }
        for (const option of options) {
          const candidate = stripUnknownFutureFields(value, option, seen, versionOverride);
          const candidateToCheck = normalizeVersionForOption(candidate, option, versionOverride);
          if (isStandardSchema(option) && safeValidateSchema(option, candidateToCheck).success) {
            return candidate;
          }
        }
      }
      return value;
    }
    if (Array.isArray(value)) {
      const items = Array.isArray(def?.items) ? def.items : Array.isArray(s.items) ? s.items : undefined;
      const element =
        s.element ??
        def?.element ??
        s.item ??
        def?.rest ??
        s.rest ??
        (def?.typeName === 'ZodArray' ? def.type : undefined);
      let out: unknown[] | undefined;
      for (let i = 0; i < value.length; i++) {
        if (!(i in value)) continue;
        const childSchema = items && i < items.length ? items[i] : element;
        if (childSchema === undefined) continue;
        const next = stripUnknownFutureFields(value[i], childSchema, seen);
        if (next !== value[i]) {
          out ??= value.slice();
          out[i] = next;
        }
      }
      return out ?? value;
    }
    if (!isPlainObject(value)) return value;
    if (type === 'record') {
      const valueSchema = def?.valueType ?? s.value;
      if (valueSchema === undefined) return value;
      let copy: DocumentData | undefined;
      const keys = Object.keys(value);
      for (let i = 0; i < keys.length; i++) {
        const key = keys[i]!;
        const entry = value[key];
        const next = stripUnknownFutureFields(entry, valueSchema, seen);
        if (next !== entry && copy === undefined) {
          copy = {};
          for (let j = 0; j < i; j++) setOwnProperty(copy, keys[j]!, value[keys[j]!]);
        }
        if (copy !== undefined) setOwnProperty(copy, key, next);
      }
      return copy ?? value;
    }
    const shape = getSchemaObjectShape(unwrapped);
    if (shape === undefined) return value;
    const strict = isStrictObjectSchema(unwrapped);
    let copy: DocumentData | undefined;
    const keys = Object.keys(value);
    for (let i = 0; i < keys.length; i++) {
      const key = keys[i]!;
      const entry = value[key];
      if (!Object.hasOwn(shape, key)) {
        if (strict) {
          if (copy === undefined) {
            copy = {};
            for (let j = 0; j < i; j++) setOwnProperty(copy, keys[j]!, value[keys[j]!]);
          }
        } else if (copy !== undefined) {
          setOwnProperty(copy, key, entry);
        }
        continue;
      }
      const next = stripUnknownFutureFields(entry, shape[key], seen);
      if (next !== entry && copy === undefined) {
        copy = {};
        for (let j = 0; j < i; j++) setOwnProperty(copy, keys[j]!, value[keys[j]!]);
      }
      if (copy !== undefined) setOwnProperty(copy, key, next);
    }
    return copy ?? value;
  } finally {
    seenSchemas.delete(unwrapped);
    if (seenSchemas.size === 0) seen.delete(value);
  }
}

function restoreFutureFields(
  source: unknown,
  validated: unknown,
  skipTopLevel?: ReadonlySet<string>,
  seen = new WeakSet<object>(),
): unknown {
  if (typeof source !== 'object' || source === null || typeof validated !== 'object' || validated === null) {
    return validated;
  }
  if (seen.has(source)) return validated;
  if (isFieldValueSentinel(source) || isTimestampLike(source)) return validated;
  if (isFieldValueSentinel(validated) || isTimestampLike(validated)) return validated;
  seen.add(source);
  try {
    if (Array.isArray(source) && Array.isArray(validated) && source.length === validated.length) {
      let copy: unknown[] | undefined;
      for (let i = 0; i < source.length; i++) {
        if (!(i in source) || !(i in validated)) continue;
        const next = restoreFutureFields(source[i], validated[i], undefined, seen);
        if (next !== validated[i]) {
          copy ??= validated.slice();
          copy[i] = next;
        }
      }
      return copy ?? validated;
    }
    if (!isPlainObject(source) || !isPlainObject(validated)) return validated;
    let copy: DocumentData | undefined;
    for (const key of Object.keys(source)) {
      if (skipTopLevel?.has(key)) continue;
      const srcVal = source[key];
      if (!Object.hasOwn(validated, key)) {
        copy ??= { ...validated };
        setOwnProperty(copy, key, srcVal);
        continue;
      }
      const valVal = validated[key];
      const next = restoreFutureFields(srcVal, valVal, undefined, seen);
      if (next !== valVal) {
        copy ??= { ...validated };
        setOwnProperty(copy, key, next);
      }
    }
    return copy ?? validated;
  } finally {
    seen.delete(source);
  }
}

function deletePath(data: DocumentData, path: readonly string[]): DocumentData {
  const joined = path.join('.');
  let next = data;
  if (Object.hasOwn(next, joined)) {
    const copy = { ...next };
    delete copy[joined];
    next = copy;
  }
  const [key, ...rest] = path;
  if (key === undefined || !Object.hasOwn(next, key)) return next;
  if (rest.length === 0) {
    const copy = { ...next };
    delete copy[key];
    return copy;
  }
  const child = next[key];
  if (!isPlainObject(child) || isFieldValueSentinel(child) || isTimestampLike(child)) return next;
  const updatedChild = deletePath(child, rest);
  if (updatedChild === child) return next;
  const copy = { ...next };
  if (Object.keys(updatedChild).length === 0 && Object.keys(child).length > 0) {
    delete copy[key];
  } else {
    setOwnProperty(copy, key, updatedChild);
  }
  return copy;
}

export function createConverterPipeline<TSchemas extends SchemaSet = SchemaSet>(
  options?: ConverterPipelineOptions<TSchemas>,
): ConverterPipeline<TSchemas> {
  return new ConverterPipeline(options);
}

export const pipeline = /* @__PURE__ */ createConverterPipeline();
