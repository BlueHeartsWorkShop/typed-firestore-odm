import { getDocumentIdFromPath } from '../types/paths';

export type OdmErrorCode =
  | 'not-found'
  | 'already-exists'
  | 'transaction-conflict'
  | 'query-constraint'
  | 'invalid-path'
  | 'partial-bulk-write'
  | 'permission-denied'
  | 'quota-exceeded'
  | 'unavailable'
  | 'deadline-exceeded'
  | 'unsupported-operation'
  | 'invalid-argument'
  | 'migration-error'
  | 'invalid-transition'
  | 'version-conflict'
  | 'internal';

export interface OdmErrorOptions {
  readonly operation?: string | undefined;
  readonly path?: string | undefined;
  readonly model?: string | undefined;
  readonly retryable?: boolean | undefined;
  readonly cause?: unknown;
}

export class OdmError extends Error {
  readonly code: OdmErrorCode;
  readonly retryable: boolean;
  readonly operation?: string | undefined;
  readonly path?: string | undefined;
  readonly model?: string | undefined;
  override readonly cause?: unknown;

  constructor(code: OdmErrorCode, message: string, options?: OdmErrorOptions) {
    super(message, options !== undefined && 'cause' in options ? { cause: options.cause } : undefined);
    this.name = new.target.name;
    this.code = code;
    this.retryable = options?.retryable ?? false;
    if (options?.operation !== undefined) this.operation = options.operation;
    if (options?.path !== undefined) this.path = options.path;
    if (options?.model !== undefined) this.model = options.model;
    if (options !== undefined && 'cause' in options) this.cause = options.cause;
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

export class DocumentNotFoundError extends OdmError {
  override readonly path: string;
  readonly id: string;

  constructor(
    path: string,
    id?: string,
    options?: OdmErrorOptions,
  ) {
    const resolvedPath = options?.path ?? path;
    super(
      'not-found',
      resolvedPath ? `Document not found: ${resolvedPath}` : 'Document not found',
      { ...options, path: resolvedPath },
    );
    this.name = 'DocumentNotFoundError';
    this.path = resolvedPath;
    this.id = id ?? getDocumentIdFromPath(resolvedPath) ?? '';
  }
}

export class DocumentAlreadyExistsError extends OdmError {
  override readonly path: string;
  readonly id: string;

  constructor(
    path: string,
    id?: string,
    options?: OdmErrorOptions,
  ) {
    const resolvedPath = options?.path ?? path;
    super(
      'already-exists',
      resolvedPath ? `Document already exists: ${resolvedPath}` : 'Document already exists',
      { ...options, path: resolvedPath },
    );
    this.name = 'DocumentAlreadyExistsError';
    this.path = resolvedPath;
    this.id = id ?? getDocumentIdFromPath(resolvedPath) ?? '';
  }
}

export class TransactionConflictError extends OdmError {
  constructor(message = 'Transaction conflicted with concurrent writes', options?: OdmErrorOptions) {
    super('transaction-conflict', message, { ...options, retryable: options?.retryable ?? true });
    this.name = 'TransactionConflictError';
  }
}

export class QueryConstraintError extends OdmError {
  constructor(message: string, options?: OdmErrorOptions) {
    super('query-constraint', message, options);
    this.name = 'QueryConstraintError';
  }
}

export class InvalidPathError extends OdmError {
  constructor(message: string, options?: OdmErrorOptions) {
    super('invalid-path', message, options);
    this.name = 'InvalidPathError';
  }
}

export interface FailedBulkWriteChunk {
  readonly chunkIndex: number;
  readonly ids: readonly string[];
  readonly error: unknown;
}

export interface PartialBulkWriteErrorOptions extends OdmErrorOptions {
  readonly skippedIds?: readonly string[] | undefined;
}

export class PartialBulkWriteError extends OdmError {
  readonly skippedIds: readonly string[];

  constructor(
    message: string,
    readonly succeededIds: readonly string[],
    readonly failedChunks: readonly FailedBulkWriteChunk[],
    readonly errors: readonly unknown[],
    options?: PartialBulkWriteErrorOptions,
  ) {
    super('partial-bulk-write', message, options);
    this.name = 'PartialBulkWriteError';
    this.skippedIds = options?.skippedIds ?? [];
  }
}

export class PermissionDeniedError extends OdmError {
  constructor(message = 'Permission denied', options?: OdmErrorOptions) {
    super('permission-denied', message, options);
    this.name = 'PermissionDeniedError';
  }
}

export class QuotaExceededError extends OdmError {
  constructor(message = 'Quota exceeded', options?: OdmErrorOptions) {
    super('quota-exceeded', message, { ...options, retryable: options?.retryable ?? true });
    this.name = 'QuotaExceededError';
  }
}

export class UnsupportedOperationError extends OdmError {
  constructor(message: string, options?: OdmErrorOptions) {
    super('unsupported-operation', message, options);
    this.name = 'UnsupportedOperationError';
  }
}

export class MigrationError extends OdmError {
  constructor(message: string, options?: OdmErrorOptions) {
    super('migration-error', message, options);
    this.name = 'MigrationError';
  }
}

export class InvalidTransitionError extends OdmError {
  constructor(
    readonly field: string,
    readonly from: unknown,
    readonly to: unknown,
    readonly allowed: readonly string[],
    options?: OdmErrorOptions,
  ) {
    super(
      'invalid-transition',
      `Invalid state transition for "${field}": ${String(from)} -> ${String(to)} (allowed: ${allowed.join(', ') || 'none'})`,
      options,
    );
    this.name = 'InvalidTransitionError';
  }
}

export class VersionConflictError extends OdmError {
  override readonly path: string;

  constructor(
    path: string,
    readonly expected: number,
    readonly actual: unknown,
    options?: OdmErrorOptions,
  ) {
    super(
      'version-conflict',
      `Version conflict on "${path}": expected ${expected}, got ${String(actual)}`,
      { ...options, path, retryable: options?.retryable ?? true },
    );
    this.name = 'VersionConflictError';
    this.path = path;
  }
}
