import { isTimestampLike } from '../types/firestore-values';
import { isPlainObject, isSafeTopLevelFieldName, setOwnProperty } from '../types/plain-object';

export type CoerceTarget = 'number' | 'int' | 'string' | 'boolean' | 'date';

export type FutureVersionMode = 'passthrough' | 'error' | 'readonly';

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
  readonly onFutureVersion?: FutureVersionMode | undefined;
}

export interface CompiledMigrations {
  readonly schemaVersion: number | undefined;
  readonly versionField: string;
  readonly onFutureVersion: FutureVersionMode;
  readonly steps: readonly MigrationStep[];
}

type Data = Record<string, unknown>;
const MISSING = Symbol('missing migration field');
const REMOVE = Symbol('remove migration field');

function formatValue(value: unknown): string {
  if (typeof value === 'number' && !Number.isFinite(value)) return String(value);
  if (typeof value === 'bigint') return `${value}n`;
  if (typeof value === 'symbol') return value.toString();
  try {
    return JSON.stringify(value) ?? String(value);
  } catch {
    return String(value);
  }
}

export function assertSchemaVersion(version: number | undefined, versionField?: string): void {
  if (versionField !== undefined && !isSafeTopLevelFieldName(versionField)) {
    throw new RangeError('versionField must be a non-empty string without dots or reserved names');
  }
  if (version !== undefined && (!Number.isInteger(version) || version < 1)) {
    const field = versionField ?? 'schemaVersion';
    throw new RangeError(`versionField "${field}" must be a positive integer, got ${formatValue(version)}`);
  }
}

function assertFutureVersionMode(mode: FutureVersionMode | undefined): FutureVersionMode {
  if (mode === undefined) return 'passthrough';
  if (mode !== 'passthrough' && mode !== 'error' && mode !== 'readonly') {
    throw new RangeError(`onFutureVersion must be 'passthrough', 'error', or 'readonly', got ${formatValue(mode)}`);
  }
  return mode;
}

function read(data: unknown, path: readonly string[]): unknown {
  let current = data;
  for (const key of path) {
    if (!isPlainObject(current) || isTimestampLike(current) || !Object.hasOwn(current, key)) return MISSING;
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

const TypedArrayConstructor = Object.getPrototypeOf(Uint8Array) as abstract new (...args: never[]) => object;

function cloneDefault(value: unknown, seen = new WeakMap<object, unknown>()): unknown {
  if (value instanceof Date) return new Date(value.getTime());
  if (value instanceof DataView) {
    return new DataView(value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength));
  }
  if (value instanceof TypedArrayConstructor && !(value instanceof Uint8Array)) {
    const typed = value as unknown as { constructor: new (b: ArrayBuffer) => object; buffer: ArrayBufferLike; byteOffset: number; byteLength: number };
    return new typed.constructor(typed.buffer.slice(typed.byteOffset, typed.byteOffset + typed.byteLength) as ArrayBuffer);
  }
  if (value instanceof Uint8Array) {
    return typeof Buffer !== 'undefined' && Buffer.isBuffer(value)
      ? Buffer.from(value)
      : new Uint8Array(value);
  }
  if (typeof value !== 'object' || value === null) return value;
  if (seen.has(value)) return seen.get(value);
  if (value instanceof Map) {
    const copy = new Map<unknown, unknown>();
    seen.set(value, copy);
    for (const [key, item] of value.entries()) {
      copy.set(cloneDefault(key, seen), cloneDefault(item, seen));
    }
    return copy;
  }
  if (value instanceof Set) {
    const copy = new Set<unknown>();
    seen.set(value, copy);
    for (const item of value.values()) {
      copy.add(cloneDefault(item, seen));
    }
    return copy;
  }
  if (Array.isArray(value)) {
    const copy: unknown[] = new Array(value.length);
    seen.set(value, copy);
    for (let i = 0; i < value.length; i++) {
      if (i in value) copy[i] = cloneDefault(value[i], seen);
    }
    return copy;
  }
  if (!isPlainObject(value) || isTimestampLike(value)) return value;
  const copy: Data = {};
  seen.set(value, copy);
  for (const [key, item] of Object.entries(value)) {
    setOwnProperty(copy, key, cloneDefault(item, seen));
  }
  return copy;
}

const DATE_MUTATORS = new Set<PropertyKey>([
  'setTime', 'setMilliseconds', 'setUTCMilliseconds', 'setSeconds', 'setUTCSeconds', 'setMinutes', 'setUTCMinutes',
  'setHours', 'setUTCHours', 'setDate', 'setUTCDate', 'setMonth', 'setUTCMonth', 'setFullYear', 'setUTCFullYear', 'setYear',
]);
const MAP_MUTATORS = new Set<PropertyKey>(['set', 'delete', 'clear', 'getOrInsert', 'getOrInsertComputed']);
const SET_MUTATORS = new Set<PropertyKey>(['add', 'delete', 'clear']);
const BYTE_MUTATORS = new Set<PropertyKey>(['set', 'fill', 'copyWithin', 'reverse', 'sort', 'copy', 'swap16', 'swap32', 'swap64']);
const COLLECTION_CALLBACKS = new Set<string>([
  'forEach', 'map', 'filter', 'every', 'some', 'find', 'findIndex', 'findLast', 'findLastIndex', 'reduce', 'reduceRight',
]);
const BYTE_VIEW_RETURNERS = new Set<PropertyKey>(['subarray', 'slice']);

function isByteMutator(property: PropertyKey): boolean {
  return BYTE_MUTATORS.has(property) ||
    (typeof property === 'string' &&
      (property.startsWith('write') || property.startsWith('set') || property.endsWith('Write')));
}

/** Wraps `copy` in a proxy that forwards reads (bound to the real target), rejects mutators and every write trap. */
function readOnlyProxy<T extends object>(
  copy: T,
  isMutator: (property: PropertyKey) => boolean,
  wrapResult?: (property: PropertyKey, target: T) => ((...args: unknown[]) => unknown) | undefined,
  getOverride?: (property: PropertyKey, target: T) => { readonly value: unknown } | undefined,
): T {
  const fail = (): never => { throw new TypeError('Cannot modify a read-only value'); };
  const proxy: T = new Proxy(copy, {
    get(target, property) {
      if (isMutator(property)) {
        return () => { throw new TypeError(`Cannot call ${String(property)}() on a read-only value`); };
      }
      const override = getOverride?.(property, target);
      if (override !== undefined) return override.value;
      if (property === 'valueOf') return target instanceof Date ? () => target.valueOf() : () => proxy;
      if (typeof property === 'string' && COLLECTION_CALLBACKS.has(property) &&
        (target instanceof Map || target instanceof Set || ArrayBuffer.isView(target))) {
        const original = Reflect.get(target, property, target) as (...a: unknown[]) => unknown;
        if (typeof original !== 'function') return undefined;
        const argIndex = property === 'reduce' || property === 'reduceRight' ? 3 : 2;
        return (...args: unknown[]) => {
          const cb = args[0];
          if (typeof cb === 'function') {
            args[0] = function (this: unknown, ...cbArgs: unknown[]) {
              if (cbArgs[argIndex] === target) cbArgs[argIndex] = proxy;
              return (cb as (...a: unknown[]) => unknown).apply(this, cbArgs);
            };
          }
          return original.apply(target, args);
        };
      }
      const wrapped = wrapResult?.(property, target);
      if (wrapped !== undefined) return wrapped;
      const member = Reflect.get(target, property, target) as unknown;
      return typeof member === 'function' && property !== 'constructor'
        ? (member as (...args: unknown[]) => unknown).bind(target)
        : member;
    },
    set: fail,
    defineProperty: fail,
    deleteProperty: fail,
    setPrototypeOf: () => false,
    preventExtensions: () => false,
  });
  return proxy;
}

/** Returns a deeply frozen clone of plain objects, arrays, Dates, byte arrays, Maps and Sets (cycle-safe). */
export function deepFreeze<T>(value: T, seen = new WeakMap<object, unknown>()): T {
  if (typeof value !== 'object' || value === null) return value;
  if (seen.has(value)) return seen.get(value) as T;
  if (isTimestampLike(value)) {
    if (!isPlainObject(value)) return value;
    const copy: Data = {};
    seen.set(value, copy);
    for (const key of Object.keys(value)) {
      setOwnProperty(copy, key, deepFreeze((value as Record<string, unknown>)[key], seen));
    }
    return Object.freeze(copy) as T;
  }
  if (value instanceof Date) {
    const guarded = readOnlyProxy(
      new Date(value.getTime()),
      property => DATE_MUTATORS.has(property),
      undefined,
      property => property === Symbol.toStringTag ? { value: 'Date' } : undefined,
    );
    seen.set(value, guarded);
    return guarded as unknown as T;
  }
  if (ArrayBuffer.isView(value)) {
    const view = value as unknown as { readonly buffer: ArrayBufferLike; readonly byteOffset: number; readonly byteLength: number };
    const isDataView = value instanceof DataView;
    const bytes = new Uint8Array(view.buffer, view.byteOffset, view.byteLength);
    let copy: object;
    if (isDataView) {
      copy = new DataView(bytes.slice().buffer);
    } else if (typeof Buffer !== 'undefined' && Buffer.isBuffer(value)) {
      copy = Buffer.from(bytes.slice().buffer);
    } else {
      copy = (value as unknown as Uint8Array).slice();
    }
    const guarded = readOnlyProxy(
      copy,
      isDataView
        ? property => typeof property === 'string' && property.startsWith('set')
        : isByteMutator,
      isDataView
        ? undefined
        : (property, target) => BYTE_VIEW_RETURNERS.has(property)
          ? (...args) => deepFreeze(
            (Reflect.get(target, property, target) as (...a: unknown[]) => unknown).apply(target, args), seen)
          : undefined,
      (property, target) => property === 'buffer' || property === 'parent'
        ? { value: (target as unknown as { readonly buffer: ArrayBuffer }).buffer.slice(0) }
        : undefined,
    );
    seen.set(value, guarded);
    return guarded as unknown as T;
  }
  if (value instanceof Map) {
    const frozenMap = new Map<unknown, unknown>();
    const guarded = readOnlyProxy(frozenMap, property => MAP_MUTATORS.has(property));
    seen.set(value, guarded);
    for (const [k, v] of value.entries()) {
      frozenMap.set(deepFreeze(k, seen), deepFreeze(v, seen));
    }
    return guarded as unknown as T;
  }
  if (value instanceof Set) {
    const frozenSet = new Set<unknown>();
    const guarded = readOnlyProxy(frozenSet, property => SET_MUTATORS.has(property));
    seen.set(value, guarded);
    for (const v of value.values()) {
      frozenSet.add(deepFreeze(v, seen));
    }
    return guarded as unknown as T;
  }
  if (Array.isArray(value)) {
    const copy: unknown[] = new Array(value.length);
    seen.set(value, copy);
    for (let i = 0; i < value.length; i++) {
      if (i in value) copy[i] = deepFreeze(value[i], seen);
    }
    return Object.freeze(copy) as unknown as T;
  }
  if (!isPlainObject(value)) return value;
  const copy: Data = {};
  seen.set(value, copy);
  for (const key of Object.keys(value)) {
    setOwnProperty(copy, key, deepFreeze(value[key], seen));
  }
  return Object.freeze(copy) as T;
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
      if (typeof value === 'boolean' || Number.isFinite(value)) return String(value);
      if (value instanceof Date) return Number.isFinite(value.getTime()) ? value.toISOString() : value;
      if (isTimestampLike(value)) {
        try {
          const date = value.toDate();
          return Number.isFinite(date.getTime()) ? date.toISOString() : value;
        } catch {
          return value;
        }
      }
      return value;
    case 'boolean':
      if (value === 'true') return true;
      if (value === 'false') return false;
      return value;
    case 'date': return coerceDate(value);
  }
}

function operationField(operation: MigrationOp): string {
  return operation.op === 'rename' || operation.op === 'copy'
    ? `${operation.from}->${operation.to}`
    : typeof (operation as { field?: unknown }).field === 'string'
      ? operation.field
      : '';
}

const VALID_COERCE_TARGETS: ReadonlySet<string> = new Set(['number', 'int', 'string', 'boolean', 'date']);

function isValidMigrationFieldPath(value: unknown): value is string {
  if (typeof value !== 'string' || value.length === 0) return false;
  return value.split('.').every(segment =>
    segment.trim().length > 0 && segment !== '__proto__' && segment !== 'constructor' && segment !== 'prototype');
}

function assertMigrationOp(operation: unknown): asserts operation is MigrationOp {
  if (typeof operation !== 'object' || operation === null) {
    throw new TypeError('each migration op must be an object');
  }
  const op = (operation as { op?: unknown }).op;
  switch (op) {
    case 'rename':
    case 'copy': {
      const { from, to } = operation as { from?: unknown; to?: unknown };
      if (!isValidMigrationFieldPath(from) || !isValidMigrationFieldPath(to)) {
        throw new TypeError(`migration op "${op}" requires valid non-empty "from" and "to" field paths`);
      }
      return;
    }
    case 'default': {
      const { field } = operation as { field?: unknown };
      if (!isValidMigrationFieldPath(field)) {
        throw new TypeError('migration op "default" requires a valid non-empty "field" path');
      }
      if (!('value' in operation)) {
        throw new TypeError('migration op "default" requires a "value" property');
      }
      return;
    }
    case 'coerce': {
      const { field, to } = operation as { field?: unknown; to?: unknown };
      if (!isValidMigrationFieldPath(field)) {
        throw new TypeError('migration op "coerce" requires a valid non-empty "field" path');
      }
      if (typeof to !== 'string' || !VALID_COERCE_TARGETS.has(to)) {
        throw new TypeError(`migration op "coerce" requires "to" to be one of number, int, string, boolean, date; got ${formatValue(to)}`);
      }
      return;
    }
    case 'drop': {
      const { field } = operation as { field?: unknown };
      if (!isValidMigrationFieldPath(field)) {
        throw new TypeError('migration op "drop" requires a valid non-empty "field" path');
      }
      return;
    }
    default:
      throw new TypeError(`unknown migration op: ${formatValue(op)}`);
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
    const nextValue = operation.op === 'copy' ? cloneDefault(source) : source;
    const written = edit(data, to, nextValue);
    return operation.op === 'rename' && written !== data ? edit(written, from, REMOVE) : written;
  }

  switch (operation.op) {
    case 'default': {
      const path = operation.field.split('.');
      const value = read(data, path);
      return value === MISSING || value === undefined ? edit(data, path, cloneDefault(operation.value)) : data;
    }
    case 'coerce': {
      const path = operation.field.split('.');
      const value = read(data, path);
      return value === MISSING ? data : edit(data, path, coerce(value, operation.to));
    }
    case 'drop': {
      const path = operation.field.split('.');
      return edit(data, path, REMOVE);
    }
    default: {
      const unknownOp: never = operation;
      throw new TypeError(`unknown migration op: ${formatValue((unknownOp as { op?: unknown }).op)}`);
    }
  }
}

/** Validate that migration targets are positive integers and unique, and that all ops are valid. */
export function assertMigrations(migrations: readonly MigrationStep[] | undefined): void {
  if (migrations === undefined) return;
  if (!Array.isArray(migrations)) throw new TypeError('migrations must be an array');
  const seen = new Set<number>();
  for (const step of migrations) {
    if (typeof step !== 'object' || step === null) {
      throw new TypeError('each migration step must be an object');
    }
    if (typeof step.toVersion !== 'number' || !Number.isInteger(step.toVersion) || step.toVersion < 1) {
      throw new RangeError('migration toVersion must be a positive integer');
    }
    if (seen.has(step.toVersion)) throw new RangeError(`duplicate migration toVersion: ${step.toVersion}`);
    seen.add(step.toVersion);
    if (!Array.isArray(step.ops)) throw new TypeError('each migration step must have an ops array');
    for (const operation of step.ops) {
      assertMigrationOp(operation);
    }
  }
}

/** Validate and pre-sort migrations once so hot read paths avoid repeated validation and sorting. */
export function compileMigrations(
  migrations?: readonly MigrationStep[] | undefined,
  schemaVersion?: number | undefined,
  options?: Pick<MigrationOptions, 'versionField' | 'onFutureVersion'>,
): CompiledMigrations {
  const versionField = options?.versionField ?? 'schemaVersion';
  assertSchemaVersion(schemaVersion, versionField);
  assertMigrations(migrations);
  const onFutureVersion = assertFutureVersionMode(options?.onFutureVersion);
  const steps = migrations !== undefined && migrations.length > 0
    ? Object.freeze(
        migrations
          .map(step => Object.freeze({
            ...step,
            ops: Object.freeze(step.ops.map(op =>
              op.op === 'default'
                ? Object.freeze({ ...op, value: deepFreeze(cloneDefault(op.value)) })
                : Object.freeze({ ...op }),
            )),
          }))
          .sort((a, b) => a.toVersion - b.toVersion),
      )
    : Object.freeze([]);
  return Object.freeze({ schemaVersion, versionField, onFutureVersion, steps });
}

/** Apply pending steps to a copy. Only a missing (or undefined) version field defaults to version 1. */
export function applyMigrations(
  data: Readonly<Data>,
  options: MigrationOptions,
  compiled?: CompiledMigrations,
): Data {
  const plan = compiled ?? compileMigrations(options.migrations, options.schemaVersion, options);
  const { versionField, schemaVersion, onFutureVersion, steps } = plan;

  const hasVersion = Object.hasOwn(data, versionField);
  const rawVersion = hasVersion ? data[versionField] : undefined;
  const currentVersion = !hasVersion || rawVersion === undefined ? 1 : rawVersion;
  if (typeof currentVersion !== 'number' || !Number.isInteger(currentVersion) || currentVersion < 1) {
    throw new RangeError(
      `Invalid version field "${versionField}" (toVersion=${schemaVersion ?? 'latest'}, op="readVersion", field="${versionField}"): must be a positive integer, got ${formatValue(currentVersion)}`,
    );
  }

  let migrated = { ...data };
  if (schemaVersion !== undefined && currentVersion > schemaVersion) {
    if (onFutureVersion === 'error') {
      throw new RangeError(
        `Document version ${currentVersion} is newer than schemaVersion ${schemaVersion} (toVersion=${schemaVersion}, op="checkVersion", field="${versionField}")`,
      );
    }
    if (onFutureVersion === 'readonly') {
      return deepFreeze(migrated);
    }
    return migrated;
  }

  for (const { toVersion, ops } of steps) {
    if (toVersion <= currentVersion) continue;
    if (schemaVersion !== undefined && toVersion > schemaVersion) break;
    for (const operation of ops) {
      try {
        migrated = applyOp(migrated, operation);
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        throw new Error(
          `Migration failed (toVersion=${toVersion}, op="${operation.op}", field="${operationField(operation)}"): ${detail}`,
          { cause: error },
        );
      }
    }
  }
  if (schemaVersion !== undefined) {
    setOwnProperty(migrated, versionField, schemaVersion);
  }
  return migrated;
}
