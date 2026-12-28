import { isTimestampLike } from '../types/firestore-values';
import { isPlainObject, isSafeTopLevelFieldName, setOwnProperty } from '../types/plain-object';

export type CoerceTarget = 'number' | 'int' | 'string' | 'boolean' | 'date';

export type MigrationOp =
  | { readonly op: 'rename'; readonly from: string; readonly to: string }
  | { readonly op: 'copy'; readonly from: string; readonly to: string }
  | { readonly op: 'default'; readonly field: string; readonly value: unknown }
  | { readonly op: 'coerce'; readonly field: string; readonly to: CoerceTarget }
  | { readonly op: 'drop'; readonly field: string };

export type MigrationStep = { readonly toVersion: number; readonly ops: readonly MigrationOp[] };

export interface MigrationOptions {
  readonly schemaVersion?: number | undefined;
  readonly versionField?: string | undefined;
  readonly migrations?: readonly MigrationStep[] | undefined;
}

type Data = Record<string, unknown>;
const MISSING = Symbol('missing migration field');
const REMOVE = Symbol('remove migration field');

export function assertSchemaVersion(version: number | undefined, versionField?: string): void {
  if (versionField !== undefined && !isSafeTopLevelFieldName(versionField)) {
    throw new RangeError('versionField must be a non-empty string without dots or reserved names');
  }
  if (version !== undefined && (!Number.isInteger(version) || version < 1)) {
    const field = versionField ?? 'schemaVersion';
    throw new RangeError(`versionField "${field}" must be a positive integer, got ${JSON.stringify(version)}`);
  }
}

function read(data: unknown, path: readonly string[]): unknown {
  let current = data;
  for (const key of path) {
    if (!isPlainObject(current) || !Object.hasOwn(current, key)) return MISSING;
    current = current[key];
  }
  return current;
}

/** Copy only the maps along the path. A scalar ancestor cannot be traversed. */
function edit(data: Data, path: readonly string[], value: unknown): Data {
  const [key, ...rest] = path;
  if (!key) return data;
  const previous = Object.hasOwn(data, key) ? data[key] : MISSING;
  let next = value;
  if (rest.length > 0) {
    if (value === REMOVE && !isPlainObject(previous)) return data;
    const child = previous === MISSING || previous === undefined ? {} : previous;
    if (!isPlainObject(child) || isTimestampLike(child)) return data;
    next = edit(child, rest, value);
    if (next === child) return data;
  }
  if (Object.is(previous, next) || (previous === MISSING && next === REMOVE)) return data;
  const copy = { ...data };
  if (next === REMOVE) delete copy[key];
  else setOwnProperty(copy, key, next);
  return copy;
}

function cloneDefault(value: unknown): unknown {
  if (value instanceof Date) return new Date(value.getTime());
  if (value instanceof Uint8Array) return new Uint8Array(value);
  if (Array.isArray(value)) return value.map(cloneDefault);
  if (!isPlainObject(value) || isTimestampLike(value)) return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, cloneDefault(item)]));
}

const DECIMAL = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i;
const ISO_DATE = /^(\d{4}|[+-]\d{6})-(\d{2})-(\d{2})(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/;

function coerceDate(value: unknown): unknown {
  let date: unknown;
  if (typeof value === 'number') {
    date = new Date(value);
  } else if (typeof value === 'string') {
    const match = ISO_DATE.exec(value);
    if (!match) return value;
    const [, year, month, day] = match;
    const calendar = new Date(`${year}-${month}-${day}`);
    if (calendar.getUTCDate() !== Number(day)) return value;
    const localTime = value.includes('T') && !/(?:Z|[+-]\d{2}:?\d{2})$/.test(value.slice(value.indexOf('T')));
    date = new Date(localTime ? `${value}Z` : value);
  } else if (isTimestampLike(value)) {
    try {
      date = value.toDate();
    } catch {
      return value;
    }
  }
  return date instanceof Date && Number.isFinite(date.getTime()) ? date : value;
}

function coerce(value: unknown, to: CoerceTarget): unknown {
  switch (to) {
    case 'number':
    case 'int': {
      const number = typeof value === 'string' && DECIMAL.test(value.trim()) ? Number(value) : value;
      return (to === 'int' ? Number.isInteger(number) : Number.isFinite(number)) ? number : value;
    }
    case 'string':
      return typeof value === 'boolean' || Number.isFinite(value) ? String(value) : value;
    case 'boolean':
      if (value === 'true') return true;
      if (value === 'false') return false;
      return value;
    case 'date': return coerceDate(value);
  }
}

function applyOp(data: Data, operation: MigrationOp): Data {
  if (operation.op === 'rename' || operation.op === 'copy') {
    const from = operation.from.split('.');
    const to = operation.to.split('.');
    const source = read(data, from);
    const target = read(data, to);
    if (source === MISSING || (target !== MISSING && target !== undefined)) return data;
    if (operation.op === 'rename' && operation.to.startsWith(`${operation.from}.`)) return data;
    const written = edit(data, to, source);
    return operation.op === 'rename' && written !== data ? edit(written, from, REMOVE) : written;
  }

  const path = operation.field.split('.');
  const value = read(data, path);
  switch (operation.op) {
    case 'default':
      return value === MISSING || value === undefined ? edit(data, path, cloneDefault(operation.value)) : data;
    case 'coerce':
      return value === MISSING ? data : edit(data, path, coerce(value, operation.to));
    case 'drop': return edit(data, path, REMOVE);
  }
}

/** Validate that migration targets are positive integers and unique. */
export function assertMigrations(migrations: readonly MigrationStep[] | undefined): void {
  if (migrations === undefined) return;
  if (!Array.isArray(migrations)) throw new TypeError('migrations must be an array');
  const seen = new Set<number>();
  for (const step of migrations) {
    if (typeof step.toVersion !== 'number' || !Number.isInteger(step.toVersion) || step.toVersion < 1) {
      throw new RangeError('migration toVersion must be a positive integer');
    }
    if (seen.has(step.toVersion)) throw new RangeError(`duplicate migration toVersion: ${step.toVersion}`);
    seen.add(step.toVersion);
    if (!Array.isArray(step.ops)) throw new TypeError('each migration step must have an ops array');
  }
}

/** Apply pending steps to a copy. Unversioned data starts at version 1. */
export function applyMigrations(data: Readonly<Data>, options: MigrationOptions): Data {
  assertMigrations(options.migrations);
  const { versionField = 'schemaVersion', schemaVersion, migrations = [] } = options;
  assertSchemaVersion(schemaVersion, versionField);
  const currentVersion = (Object.hasOwn(data, versionField) ? data[versionField] : undefined) ?? 1;
  if (typeof currentVersion !== 'number' || !Number.isInteger(currentVersion) || currentVersion < 1) {
    throw new RangeError(`versionField "${versionField}" must be a positive integer`);
  }
  let migrated = { ...data };
  if (schemaVersion !== undefined && currentVersion > schemaVersion) return migrated;
  const steps = migrations.filter(({ toVersion }) =>
    toVersion > currentVersion && (schemaVersion === undefined || toVersion <= schemaVersion)
  ).sort((a, b) => a.toVersion - b.toVersion);
  for (const { ops } of steps) {
    for (const operation of ops) migrated = applyOp(migrated, operation);
  }
  if (schemaVersion !== undefined) {
    setOwnProperty(migrated, versionField, schemaVersion);
  }
  return migrated;
}
