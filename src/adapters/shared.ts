import {
  DocumentAlreadyExistsError,
  DocumentNotFoundError,
  OdmError,
  PermissionDeniedError,
  QueryConstraintError,
  QuotaExceededError,
  TransactionConflictError,
  UnsupportedOperationError,
} from '../core/errors';
import type { OdmErrorOptions } from '../core/errors';
import { isFieldValueSentinel } from '../types/firestore';
import { isPlainObject } from '../types/plain-object';
import type { AdapterBatch, OdmObserver, QueryConstraintSpec, SetOptions } from './types';

export { validateVectorQuerySpec } from '../core/vector-query';
export { getFieldByPath, projectFields } from '../types/object-path';

export function planLimits(constraints: readonly QueryConstraintSpec[]): { readonly empty: boolean; readonly kept: readonly QueryConstraintSpec[] } {
  validateQueryConstraints(constraints);
  const limits = constraints.filter(c => c.type === 'limit' || c.type === 'limitToLast');
  for (const c of limits) {
    const count = (c as { count: number }).count;
    if (!Number.isInteger(count) || count < 0) {
      throw new QueryConstraintError(`Invalid query limit: ${String(count)}`, { operation: 'query' });
    }
  }
  const last = limits.at(-1);
  if (last !== undefined && last.type === 'limitToLast' && !constraints.some(c => c.type === 'orderBy')) {
    throw new QueryConstraintError('limitToLast requires orderBy', { operation: 'query' });
  }
  const empty = last !== undefined && (last as { count: number }).count === 0;
  const lastIndex = last === undefined ? -1 : constraints.lastIndexOf(last);
  return {
    empty,
    kept: constraints.filter((c, index) => (c.type !== 'limit' && c.type !== 'limitToLast') || index === lastIndex),
  };
}

export const MAX_BATCH_WRITES = 500;

export function assertBatchLimit(count: number, max: number = MAX_BATCH_WRITES): void {
  if (count > max) {
    throw new QueryConstraintError(
      `Batch write limit exceeded: ${count} writes exceeds maximum of ${max}`,
      { operation: 'batch.commit' },
    );
  }
}

const INEQUALITY_OPS: ReadonlySet<string> = new Set(['<', '<=', '>', '>=', '!=', 'not-in']);

function hasUndefinedElement(values: readonly unknown[]): boolean {
  for (let i = 0; i < values.length; i++) {
    if (values[i] === undefined) return true;
  }
  return false;
}

function safeString(value: unknown): string {
  try {
    return String(value);
  } catch {
    return '[Unstringifiable error]';
  }
}

export function validateQueryConstraints(constraints: readonly QueryConstraintSpec[] = []): void {
  let arrayFilterCount = 0;
  const notEqualFields = new Set<string>();
  const orderFields: string[] = [];
  const inequalityFields = new Set<string>();
  const cursors: Extract<QueryConstraintSpec, { readonly values: readonly unknown[] }>[] = [];

  for (const constraint of constraints) {
    if (constraint.type === 'orderBy') {
      orderFields.push(constraint.field);
      continue;
    }
    if (
      constraint.type === 'startAt' ||
      constraint.type === 'startAfter' ||
      constraint.type === 'endAt' ||
      constraint.type === 'endBefore'
    ) {
      if (constraint.values.length === 0) {
        throw new QueryConstraintError(
          `Cursor '${constraint.type}' requires at least one value`,
          { operation: 'query' },
        );
      }
      if (hasUndefinedElement(constraint.values)) {
        throw new QueryConstraintError(
          `Cursor '${constraint.type}' cannot contain undefined values`,
          { operation: 'query' },
        );
      }
      cursors.push(constraint);
      continue;
    }
    if (constraint.type !== 'where') continue;
    const { op, value, field } = constraint;

    if (value === undefined) {
      throw new QueryConstraintError(
        `Filter '${op}' on field '${field}' cannot use undefined as a value`,
        { operation: 'query' },
      );
    }

    if (op === 'in' || op === 'not-in' || op === 'array-contains-any') {
      if (!Array.isArray(value) || value.length === 0) {
        throw new QueryConstraintError(
          `Filter '${op}' on field '${field}' requires a non-empty array`,
          { operation: 'query' },
        );
      }
      if (hasUndefinedElement(value)) {
        throw new QueryConstraintError(
          `Filter '${op}' on field '${field}' cannot contain undefined values`,
          { operation: 'query' },
        );
      }
      const maxLen = op === 'not-in' ? 10 : 30;
      if (value.length > maxLen) {
        throw new QueryConstraintError(
          `Filter '${op}' on field '${field}' supports at most ${maxLen} values (got ${value.length})`,
          { operation: 'query' },
        );
      }
    }

    if (op === 'array-contains' || op === 'array-contains-any') {
      arrayFilterCount++;
      if (arrayFilterCount > 1) {
        throw new QueryConstraintError(
          'At most one array-contains or array-contains-any filter is allowed per query',
          { operation: 'query' },
        );
      }
    }

    if (op === '!=' || op === 'not-in') {
      notEqualFields.add(field);
      if (notEqualFields.size > 1) {
        throw new QueryConstraintError(
          `At most one field may use '!=' or 'not-in' filters per query (found: ${[...notEqualFields].join(', ')})`,
          { operation: 'query' },
        );
      }
    }

    if (INEQUALITY_OPS.has(op) && field !== '__name__') {
      inequalityFields.add(field);
    }
  }

  if (cursors.length > 0) {
    const hasExplicitName = orderFields.includes('__name__');
    let effectiveOrderCount = orderFields.length;
    if (!hasExplicitName) {
      for (const field of inequalityFields) {
        if (!orderFields.includes(field)) effectiveOrderCount++;
      }
    }
    const maxCursorValues = hasExplicitName ? effectiveOrderCount : effectiveOrderCount + 1;
    for (const cursor of cursors) {
      if (cursor.values.length > maxCursorValues) {
        throw new QueryConstraintError(
          `Too many cursor values: expected at most ${maxCursorValues}, got ${cursor.values.length}`,
          { operation: 'query' },
        );
      }
    }
  }
}

export interface AdapterErrorContext {
  readonly operation?: string | undefined;
  readonly path?: string | undefined;
  readonly model?: string | undefined;
}

function withSdkMessage<E extends OdmError>(error: E, path: string | undefined, prefix: string, sdkMessage: string): E {
  if (!path && sdkMessage !== '' && sdkMessage !== '[object Object]') {
    Object.defineProperty(error, 'message', { value: `${prefix}: ${sdkMessage}`, configurable: true, writable: true });
  }
  return error;
}

export function normalizeAdapterError(error: unknown, context?: AdapterErrorContext): OdmError {
  if (error instanceof OdmError) return error;

  const rawCode = typeof error === 'object' && error !== null && 'code' in error
    ? (error as { readonly code: unknown }).code
    : undefined;
  const message = error instanceof Error
    ? error.message
    : typeof error === 'object' && error !== null && typeof (error as { message?: unknown }).message === 'string'
      ? (error as { message: string }).message
      : safeString(error);
  const options: OdmErrorOptions = {
    operation: context?.operation,
    path: context?.path,
    model: context?.model,
    cause: error,
  };

  switch (rawCode) {
    case 5:
    case 'not-found':
    case 'NOT_FOUND':
      return withSdkMessage(new DocumentNotFoundError(context?.path ?? '', undefined, options), context?.path, 'Document not found', message);
    case 6:
    case 'already-exists':
    case 'ALREADY_EXISTS':
      return withSdkMessage(new DocumentAlreadyExistsError(context?.path ?? '', undefined, options), context?.path, 'Document already exists', message);
    case 10:
    case 'aborted':
    case 'ABORTED':
      return new TransactionConflictError(message, options);
    case 7:
    case 'permission-denied':
    case 'PERMISSION_DENIED':
      return new PermissionDeniedError(message, options);
    case 8:
    case 'resource-exhausted':
    case 'RESOURCE_EXHAUSTED':
      return new QuotaExceededError(message, options);
    case 16:
    case 'unauthenticated':
    case 'UNAUTHENTICATED':
      return new PermissionDeniedError(message, options);
    case 9:
    case 'failed-precondition':
    case 'FAILED_PRECONDITION':
    case 11:
    case 'out-of-range':
    case 'OUT_OF_RANGE':
    case 3:
    case 'invalid-argument':
    case 'INVALID_ARGUMENT':
      return new OdmError('invalid-argument', message, options);
    case 4:
    case 'deadline-exceeded':
    case 'DEADLINE_EXCEEDED':
      return new OdmError('deadline-exceeded', message, { ...options, retryable: true });
    case 14:
    case 'unavailable':
    case 'UNAVAILABLE':
      return new OdmError('unavailable', message, { ...options, retryable: true });
    case 12:
    case 'unimplemented':
    case 'UNIMPLEMENTED':
      return new UnsupportedOperationError(message, options);
    default:
      return new OdmError('internal', message, options);
  }
}

const ADAPTER_ERROR_CODES: ReadonlySet<unknown> = new Set([
  1, 'cancelled', 'CANCELLED',
  2, 'unknown', 'UNKNOWN',
  3, 'invalid-argument', 'INVALID_ARGUMENT',
  4, 'deadline-exceeded', 'DEADLINE_EXCEEDED',
  5, 'not-found', 'NOT_FOUND',
  6, 'already-exists', 'ALREADY_EXISTS',
  7, 'permission-denied', 'PERMISSION_DENIED',
  8, 'resource-exhausted', 'RESOURCE_EXHAUSTED',
  9, 'failed-precondition', 'FAILED_PRECONDITION',
  10, 'aborted', 'ABORTED',
  11, 'out-of-range', 'OUT_OF_RANGE',
  12, 'unimplemented', 'UNIMPLEMENTED',
  13, 'internal', 'INTERNAL',
  14, 'unavailable', 'UNAVAILABLE',
  15, 'data-loss', 'DATA_LOSS',
  16, 'unauthenticated', 'UNAUTHENTICATED',
]);

export function isAdapterCodedError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null || !('code' in error)) return false;
  return ADAPTER_ERROR_CODES.has((error as { readonly code: unknown }).code);
}

export class UserCallbackError extends Error {
  constructor(readonly originalError: unknown) {
    super(originalError instanceof Error ? originalError.message : safeString(originalError));
    this.name = 'UserCallbackError';
  }
}

export function safeNotify(fn: (() => void) | undefined): void {
  if (fn === undefined) return;
  try {
    fn();
  } catch {
    // Observers must never corrupt committed operations or mask original errors.
  }
}

export async function observeOperation<T>(
  observer: OdmObserver | undefined,
  adapter: 'admin' | 'web' | 'memory',
  operation: string,
  fn: () => Promise<T>,
  meta?: {
    readonly path?: string | undefined;
    readonly model?: string | undefined;
    readonly docCount?: ((result: T) => number) | undefined;
    readonly preserveUserErrors?: boolean | undefined;
  },
): Promise<T> {
  const start = Date.now();
  let result: T;
  try {
    result = await fn();
  } catch (error) {
    const normalized = error instanceof UserCallbackError
      ? error.originalError
      : meta?.preserveUserErrors && !(error instanceof OdmError) && !isAdapterCodedError(error)
        ? error
        : normalizeAdapterError(error, {
          operation,
          path: meta?.path,
          model: meta?.model,
        });
    safeNotify(() => observer?.onOperation?.({
      adapter,
      operation,
      path: meta?.path,
      model: meta?.model,
      durationMs: Date.now() - start,
      ok: false,
      error: normalized,
    }));
    throw normalized;
  }
  safeNotify(() => observer?.onOperation?.({
    adapter,
    operation,
    path: meta?.path,
    model: meta?.model,
    durationMs: Date.now() - start,
    ok: true,
    docCount: meta?.docCount?.(result),
  }));
  return result;
}

type DocumentData = Record<string, unknown>;

export type Write =
  | { readonly type: 'create' | 'update'; readonly path: string; readonly data: DocumentData }
  | { readonly type: 'set'; readonly path: string; readonly data: DocumentData; readonly options: SetOptions | undefined }
  | { readonly type: 'delete'; readonly path: string };

export function queueWrites(
  writes: Write[],
  prepare: (data: DocumentData) => DocumentData,
  checkOpen: () => void = () => {},
): Omit<AdapterBatch, 'commit'> {
  return {
    create(path, data) {
      checkOpen();
      writes.push({ type: 'create', path, data: prepare(data) });
    },
    set(path, data, options) {
      checkOpen();
      writes.push({ type: 'set', path, data: prepare(data), options: normalizeSetOptions(options) });
    },
    update(path, data) {
      checkOpen();
      writes.push({ type: 'update', path, data: prepare(data) });
    },
    delete(path) {
      checkOpen();
      writes.push({ type: 'delete', path });
    },
  };
}

export function normalizeSetOptions(options: SetOptions | undefined) {
  if (options?.mergeFields !== undefined) return { mergeFields: [...options.mergeFields] };
  return { merge: options?.merge ?? false };
}

interface FieldTransforms {
  serverTimestamp(): unknown;
  increment(operand: number): unknown;
  arrayUnion(...elements: unknown[]): unknown;
  arrayRemove(...elements: unknown[]): unknown;
  deleteField(): unknown;
  vector?: (values: readonly number[]) => unknown;
}

export function createEncoder(transforms: FieldTransforms) {
  function encodeValueInner(value: unknown, ancestors: WeakSet<object>): unknown {
    if (isFieldValueSentinel(value)) {
      switch (value.__odmFieldValue) {
        case 'serverTimestamp': return transforms.serverTimestamp();
        case 'increment': return transforms.increment(value.operand);
        case 'arrayUnion': return transforms.arrayUnion(...value.elements.map(element => encodeValueInner(element, ancestors)));
        case 'arrayRemove': return transforms.arrayRemove(...value.elements.map(element => encodeValueInner(element, ancestors)));
        case 'deleteField': return transforms.deleteField();
        case 'vector': return transforms.vector ? transforms.vector(value.values) : value;
      }
    }
    if (Array.isArray(value)) {
      if (ancestors.has(value)) throw new RangeError('Cannot encode a circular value');
      ancestors.add(value);
      try {
        return value.map(element => encodeValueInner(element, ancestors));
      } finally {
        ancestors.delete(value);
      }
    }
    if (isPlainObject(value)) {
      if (ancestors.has(value)) throw new RangeError('Cannot encode a circular value');
      ancestors.add(value);
      try {
        return encodeDataInner(value, ancestors);
      } finally {
        ancestors.delete(value);
      }
    }
    return value;
  }

  function encodeDataInner(data: DocumentData, ancestors: WeakSet<object>): DocumentData {
    const encoded: DocumentData = {};
    for (const key of Object.keys(data)) {
      const value = encodeValueInner(data[key], ancestors);
      if (key === '__proto__') {
        Object.defineProperty(encoded, key, { value, enumerable: true, writable: true, configurable: true });
      } else {
        encoded[key] = value;
      }
    }
    return encoded;
  }

  return {
    encodeValue: (value: unknown): unknown => encodeValueInner(value, new WeakSet()),
    encodeData: (data: DocumentData): DocumentData => encodeDataInner(data, new WeakSet()),
  };
}
