import type { OrderByDirection, TimestampLike, WhereFilterOp } from '../types/firestore';

export interface DocumentSnapshotLike<T = Record<string, unknown>> {
  readonly id: string;
  readonly path: string;
  readonly exists: boolean;
  data(): T | undefined;
}

export type QueryConstraintSpec =
  | { readonly type: 'where'; readonly field: string; readonly op: WhereFilterOp; readonly value: unknown }
  | { readonly type: 'orderBy'; readonly field: string; readonly direction?: OrderByDirection | undefined }
  | { readonly type: 'limit'; readonly count: number }
  | { readonly type: 'limitToLast'; readonly count: number }
  | { readonly type: 'startAt'; readonly values: readonly unknown[] }
  | { readonly type: 'startAfter'; readonly values: readonly unknown[] }
  | { readonly type: 'endAt'; readonly values: readonly unknown[] }
  | { readonly type: 'endBefore'; readonly values: readonly unknown[] };

export interface SetOptions {
  readonly merge?: boolean | undefined;
  readonly mergeFields?: readonly string[] | undefined;
}

type DocumentData = Record<string, unknown>;

export interface AdapterTransaction {
  get(path: string): Promise<DocumentSnapshotLike>;
  create(path: string, data: DocumentData): void;
  set(path: string, data: DocumentData, options?: SetOptions): void;
  update(path: string, data: DocumentData): void;
  delete(path: string): void;
}

export interface AdapterBatch extends Omit<AdapterTransaction, 'get'> {
  commit(): Promise<void>;
}

export interface FirestoreAdapter {
  readonly kind: 'admin' | 'web' | 'memory';
  generateId(collectionPath?: string): string;
  getDocument(path: string): Promise<DocumentSnapshotLike>;
  createDocument(path: string, data: DocumentData): Promise<void>;
  setDocument(path: string, data: DocumentData, options?: SetOptions): Promise<void>;
  updateDocument(path: string, data: DocumentData): Promise<void>;
  deleteDocument(path: string): Promise<void>;
  queryCollection(path: string, constraints?: readonly QueryConstraintSpec[]): Promise<DocumentSnapshotLike[]>;
  queryCollectionGroup(collectionId: string, constraints?: readonly QueryConstraintSpec[]): Promise<DocumentSnapshotLike[]>;
  createBatch(): AdapterBatch;
  runTransaction<T>(callback: (transaction: AdapterTransaction) => T | Promise<T>): Promise<T>;
  encodeValue(value: unknown): unknown;
  nowTimestamp(): TimestampLike;
}

export type Adapter = FirestoreAdapter;
