import type { CoerceTarget, MigrationOp, MigrationStep } from '../converters/migrations';
import { parseIndexField, parseModelsYaml } from './parser';
import type { FieldSpec, IndexSpec, ModelSpec, ModelsConfig } from './types';

export type SchemaChangeSeverity = 'breaking' | 'non-breaking';

export type SchemaChangeKind =
  | 'model_added'
  | 'model_removed'
  | 'subcollection_added'
  | 'subcollection_removed'
  | 'field_added'
  | 'field_removed'
  | 'field_type_changed'
  | 'field_nullability_changed'
  | 'field_optionality_changed'
  | 'enum_values_added'
  | 'enum_values_removed'
  | 'ref_target_changed'
  | 'immutable_changed'
  | 'index_added'
  | 'index_removed'
  | 'rules_changed'
  | 'soft_delete_changed'
  | 'schema_version_changed';

export interface SchemaChange {
  readonly kind: SchemaChangeKind;
  readonly severity: SchemaChangeSeverity;
  readonly path: string;
  readonly message: string;
  readonly before?: unknown;
  readonly after?: unknown;
}

export interface SchemaDiffReport {
  readonly changes: readonly SchemaChange[];
  readonly breakingCount: number;
  readonly nonBreakingCount: number;
  readonly hasBreaking: boolean;
  readonly suggestedMigrations: Readonly<Record<string, readonly MigrationStep[]>>;
  readonly suggestedMigrationsYaml: string;
}

type FieldMap = Readonly<Record<string, FieldSpec>>;
type ModelMap = ModelsConfig['models'];
type AddChange = (
  kind: SchemaChangeKind,
  severity: SchemaChangeSeverity,
  path: string,
  message: string,
  before?: unknown,
  after?: unknown,
) => void;

const COERCIONS: Partial<Record<FieldSpec['kind'], readonly CoerceTarget[]>> = {
  string: ['number', 'int', 'boolean', 'date'],
  number: ['int', 'string'],
  int: ['number', 'string'],
  boolean: ['string'],
  date: ['string'],
  timestamp: ['date', 'string'],
};

function sortedSet(values: Iterable<string>): string[] {
  return [...new Set(values)].sort();
}

function sharedKeys<T>(before: Readonly<Record<string, T>>, after: Readonly<Record<string, T>>): string[] {
  return sortedSet([...Object.keys(before), ...Object.keys(after)]);
}

function stableJson(value: unknown): string | undefined {
  return JSON.stringify(value, (_, item: unknown) => {
    if (item === null || typeof item !== 'object' || Array.isArray(item)) return item;
    const entries = item as Record<string, unknown>;
    return Object.fromEntries(Object.keys(entries).sort().map(key => [key, entries[key]]));
  });
}

function indexMap(indexes: readonly IndexSpec[] | undefined, path: string): Map<string, IndexSpec> {
  return new Map((indexes ?? []).map(index => {
    const { fields, queryScope = 'COLLECTION' }: Extract<IndexSpec, { fields: unknown }> =
      'fields' in index ? index : { fields: index };
    return [stableJson([queryScope, fields.map(field => parseIndexField(field, path))])!, index];
  }));
}

function defaultPlaceholder(field: FieldSpec): unknown {
  switch (field.kind) {
    case 'string': return '';
    case 'number':
    case 'int': return 0;
    case 'boolean': return false;
    case 'array': return [];
    case 'record':
    case 'object': return {};
    case 'enum': return field.values[0];
    default: return field.nullable ? null : undefined;
  }
}

function canMigrateSegment(segment: string): boolean {
  return segment.trim().length > 0 && !segment.includes('.') &&
    !['__proto__', 'constructor', 'prototype'].includes(segment);
}

function compareFields(
  before: FieldMap,
  after: FieldMap,
  path: string,
  migrationParent: string | undefined,
  add: AddChange,
  ops: MigrationOp[],
): void {
  for (const key of sharedKeys(before, after)) {
    const oldField = Object.hasOwn(before, key) ? before[key] : undefined;
    const newField = Object.hasOwn(after, key) ? after[key] : undefined;
    const fieldPath = `${path}.${key}`;
    const migrationField = migrationParent === undefined || !canMigrateSegment(key)
      ? undefined
      : migrationParent === '' ? key : `${migrationParent}.${key}`;
    if (oldField === undefined && newField !== undefined) {
      const required = !newField.optional && newField.default === undefined && !newField.readOnly;
      add('field_added', required ? 'breaking' : 'non-breaking', fieldPath, 'Field added', undefined, newField);
      if (required && migrationField !== undefined) {
        const value = defaultPlaceholder(newField);
        if (value !== undefined) ops.push({ op: 'default', field: migrationField, value });
      }
    } else if (oldField !== undefined && newField === undefined) {
      add('field_removed', 'breaking', fieldPath, 'Field removed', oldField);
      if (migrationField !== undefined) ops.push({ op: 'drop', field: migrationField });
    } else if (oldField !== undefined && newField !== undefined) {
      compareField(oldField, newField, fieldPath, migrationField, add, ops);
    }
  }
}

function compareField(
  before: FieldSpec,
  after: FieldSpec,
  path: string,
  migrationField: string | undefined,
  add: AddChange,
  ops: MigrationOp[],
): void {
  if (before.kind !== after.kind) {
    add('field_type_changed', 'breaking', path, `Field type changed from ${before.kind} to ${after.kind}`, before.kind, after.kind);
    const to = COERCIONS[before.kind]?.find(target => target === after.kind);
    if (to !== undefined && migrationField !== undefined) {
      ops.push({ op: 'coerce', field: migrationField, to });
    }
  }

  const wasOptional = before.optional ?? false;
  const isOptional = after.optional ?? false;
  if (wasOptional !== isOptional) {
    add('field_optionality_changed', !isOptional && after.default === undefined ? 'breaking' : 'non-breaking',
      path, isOptional ? 'Field became optional' : 'Field became required', wasOptional, isOptional);
  }
  const wasNullable = before.nullable ?? false;
  const isNullable = after.nullable ?? false;
  if (wasNullable !== isNullable) {
    add('field_nullability_changed', isNullable ? 'non-breaking' : 'breaking',
      path, isNullable ? 'Field became nullable' : 'Field no longer accepts null', wasNullable, isNullable);
  }

  // Migration paths can traverse named maps. Array items, record values and union variants need custom migrations.
  if (before.kind === 'object' && after.kind === 'object') {
    compareFields(before.fields, after.fields, path, migrationField, add, ops);
  } else if (before.kind === 'array' && after.kind === 'array') {
    compareField(before.item, after.item, `${path}[]`, undefined, add, ops);
  } else if (before.kind === 'record' && after.kind === 'record') {
    compareField(before.value, after.value, `${path}.*`, undefined, add, ops);
  } else if (before.kind === 'union' && after.kind === 'union') {
    if (before.discriminator !== after.discriminator) {
      add('field_type_changed', 'breaking', path, 'Union discriminator changed', before.discriminator, after.discriminator);
    }
    for (const variant of sharedKeys(before.variants, after.variants)) {
      const variantPath = `${path}.${variant}`;
      const oldFields = Object.hasOwn(before.variants, variant) ? before.variants[variant] : undefined;
      const newFields = Object.hasOwn(after.variants, variant) ? after.variants[variant] : undefined;
      if (oldFields === undefined && newFields !== undefined) {
        add('field_added', 'non-breaking', variantPath, 'Union variant added', undefined, newFields);
      } else if (oldFields !== undefined && newFields === undefined) {
        add('field_removed', 'breaking', variantPath, 'Union variant removed', oldFields);
      } else if (oldFields !== undefined && newFields !== undefined) {
        compareFields(oldFields, newFields, variantPath, undefined, add, ops);
      }
    }
  } else if (before.kind === 'enum' && after.kind === 'enum') {
    const removed = sortedSet(before.values.filter(value => !after.values.includes(value)));
    const added = sortedSet(after.values.filter(value => !before.values.includes(value)));
    if (removed.length > 0) add('enum_values_removed', 'breaking', path, `Enum values removed: ${removed.join(', ')}`, removed);
    if (added.length > 0) add('enum_values_added', 'non-breaking', path, `Enum values added: ${added.join(', ')}`, undefined, added);
  } else if (before.kind === 'ref' && after.kind === 'ref' && before.target !== after.target) {
    add('ref_target_changed', 'breaking', path, `Reference target changed from ${before.target} to ${after.target}`, before.target, after.target);
  } else if (before.kind === 'vector' && after.kind === 'vector' && before.dimension !== after.dimension) {
    add('field_type_changed', 'breaking', path, `Vector dimension changed from ${before.dimension} to ${after.dimension}`, before.dimension, after.dimension);
  }
}

function compareModelOptions(before: ModelSpec, after: ModelSpec, path: string, add: AddChange): void {
  const oldImmutable = sortedSet(before.immutableFields ?? []);
  const newImmutable = sortedSet(after.immutableFields ?? []);
  if (stableJson(oldImmutable) !== stableJson(newImmutable)) {
    const tightened = newImmutable.some(field => !oldImmutable.includes(field));
    add('immutable_changed', tightened ? 'breaking' : 'non-breaking', path, 'Immutable fields changed', oldImmutable, newImmutable);
  }

  const oldIndexes = indexMap(before.indexes, path);
  const newIndexes = indexMap(after.indexes, path);
  for (const key of sortedSet([...oldIndexes.keys(), ...newIndexes.keys()])) {
    const oldIndex = oldIndexes.get(key);
    const newIndex = newIndexes.get(key);
    if (oldIndex === undefined) add('index_added', 'non-breaking', path, `Index added: ${JSON.stringify(newIndex)}`, undefined, newIndex);
    if (newIndex === undefined) add('index_removed', 'breaking', path, `Index removed: ${JSON.stringify(oldIndex)}`, oldIndex);
  }

  if (stableJson(before.rules) !== stableJson(after.rules)) {
    add('rules_changed', 'breaking', path, 'Security rules changed', before.rules, after.rules);
  }
  if (stableJson(before.softDelete) !== stableJson(after.softDelete)) {
    add('soft_delete_changed', 'breaking', path, 'Soft-delete configuration changed', before.softDelete, after.softDelete);
  }
  if (before.schemaVersion !== after.schemaVersion) {
    const severity = (after.schemaVersion ?? 1) < (before.schemaVersion ?? 1) ? 'breaking' : 'non-breaking';
    add('schema_version_changed', severity, path, 'Schema version changed', before.schemaVersion, after.schemaVersion);
  }
}

function migrationsYaml(entries: ReadonlyMap<string, readonly MigrationStep[]>): string {
  const lines: string[] = [];
  for (const [path, steps] of entries) {
    lines.push(`${JSON.stringify(path)}:`);
    for (const { toVersion, ops } of steps) {
      lines.push(`  - toVersion: ${toVersion}`, '    ops:');
      for (const { op, ...args } of ops) {
        lines.push(`      - op: ${op}`);
        for (const [key, value] of Object.entries(args)) {
          lines.push(`        ${key}: ${JSON.stringify(value)}`);
        }
      }
    }
  }
  return lines.length === 0 ? '' : `${lines.join('\n')}\n`;
}

export function diffModelsConfig(before: ModelsConfig, after: ModelsConfig): SchemaDiffReport {
  const changes: SchemaChange[] = [];
  const migrations = new Map<string, readonly MigrationStep[]>();
  const add: AddChange = (kind, severity, path, message, before, after) => {
    changes.push({
      kind, severity, path, message,
      ...(before === undefined ? {} : { before }),
      ...(after === undefined ? {} : { after }),
    });
  };
  const compareModels = (before: ModelMap, after: ModelMap, parent: string): void => {
    for (const key of sharedKeys(before, after)) {
      const oldModel = Object.hasOwn(before, key) ? before[key] : undefined;
      const newModel = Object.hasOwn(after, key) ? after[key] : undefined;
      const path = parent === '' ? key : `${parent}.${key}`;
      if (oldModel === undefined && newModel !== undefined) {
        add(parent === '' ? 'model_added' : 'subcollection_added', 'non-breaking',
          path, parent === '' ? 'Model added' : 'Subcollection added', undefined, newModel);
      } else if (oldModel !== undefined && newModel === undefined) {
        add(parent === '' ? 'model_removed' : 'subcollection_removed', 'breaking',
          path, parent === '' ? 'Model removed' : 'Subcollection removed', oldModel);
      } else if (oldModel !== undefined && newModel !== undefined) {
        const ops: MigrationOp[] = [];
        compareFields(oldModel.fields, newModel.fields, path, '', add, ops);
        compareModelOptions(oldModel, newModel, path, add);
        if (ops.length > 0) {
          const oldVersion = oldModel.schemaVersion ?? 1;
          const newVersion = newModel.schemaVersion ?? 1;
          const toVersion = newVersion > oldVersion ? newVersion : oldVersion + 1;
          migrations.set(path, [{ toVersion, ops }]);
        }
        compareModels(oldModel.subcollections ?? {}, newModel.subcollections ?? {}, path);
      }
    }
  };

  compareModels(before.models, after.models, '');
  const breakingCount = changes.filter(change => change.severity === 'breaking').length;
  return {
    changes,
    breakingCount,
    nonBreakingCount: changes.length - breakingCount,
    hasBreaking: breakingCount > 0,
    suggestedMigrations: Object.fromEntries(migrations),
    suggestedMigrationsYaml: migrationsYaml(migrations),
  };
}

export function diffModelsYaml(beforeYaml: string, afterYaml: string): SchemaDiffReport {
  return diffModelsConfig(parseModelsYaml(beforeYaml), parseModelsYaml(afterYaml));
}

export function formatSchemaDiff(report: SchemaDiffReport, options?: { readonly format?: 'text' | 'markdown' }): string {
  const markdown = options?.format === 'markdown';
  const lines = markdown ? ['## Schema diff', ''] : [];
  lines.push(`${report.breakingCount} breaking, ${report.nonBreakingCount} non-breaking change(s)`);
  if (report.changes.length === 0) return lines.join('\n');

  lines.push('');
  for (const { severity, path, message } of report.changes) {
    if (markdown) {
      const escape = (text: string) => text.replace(/[\\`*_{}\[\]<>]/g, '\\$&').replace(/\r?\n/g, ' ');
      lines.push(`- **${severity}** — ${escape(path)}: ${escape(message)}`);
    } else {
      lines.push(`[${severity}] ${path}: ${message}`);
    }
  }
  return lines.join('\n');
}
