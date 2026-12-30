import type {
  OrderByDirection,
  TimestampLike,
  VectorDistanceMeasure,
  WhereFilterOp,
} from '../types/firestore';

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
  | { readonly type: 'endBefore'; readonly values: readonly unknown[] }
  | { readonly type: 'select'; readonly fields: readonly string[] };

export type AggregateFieldSpec =
  | { readonly type: 'count' }
  | { readonly type: 'sum'; readonly field: string }
  | { readonly type: 'average'; readonly field: string };

export type AggregateSpec = Readonly<Record<string, AggregateFieldSpec>>;
export type AggregateResult<TSpec extends AggregateSpec = AggregateSpec> = {
  readonly [K in keyof TSpec]: TSpec[K] extends { readonly type: 'average' } ? number | null : number;
};

export interface VectorQuerySpec {
  readonly vectorField: string;
  readonly queryVector: readonly number[];
  readonly limit: number;
  readonly distanceMeasure: VectorDistanceMeasure;
  readonly distanceResultField?: string | undefined;
  readonly distanceThreshold?: number | undefined;
}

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

export interface AdapterCapabilities {
  readonly supportsBatchCreate: boolean;
  readonly supportsServerProjection: boolean;
  readonly supportsBatchGet: boolean;
  readonly maxBatchWrites: number;
  readonly maxBatchCreateWrites?: number | undefined;
  readonly supportsRealtime?: boolean | undefined;
  readonly supportsVectorSearch?: boolean | undefined;
}

export interface OdmOperationEvent {
  readonly adapter: 'admin' | 'web' | 'memory';
  readonly operation: string;
  readonly path?: string | undefined;
  readonly model?: string | undefined;
  readonly durationMs: number;
  readonly ok: boolean;
  readonly docCount?: number | undefined;
  readonly error?: unknown;
}

export interface OdmRetryEvent {
  readonly adapter: 'admin' | 'web' | 'memory';
  readonly operation: string;
  readonly attempt: number;
  readonly maxAttempts: number;
  readonly error: unknown;
  readonly path?: string | undefined;
  readonly model?: string | undefined;
}

export interface OdmObserver {
  onOperation?: ((event: OdmOperationEvent) => void) | undefined;
  onRetry?: ((event: OdmRetryEvent) => void) | undefined;
}

export interface FirestoreAdapter {
  readonly kind: 'admin' | 'web' | 'memory';
  readonly capabilities?: AdapterCapabilities | undefined;
  generateId(collectionPath?: string): string;
  getDocument(path: string): Promise<DocumentSnapshotLike>;
  getDocuments(paths: readonly string[]): Promise<DocumentSnapshotLike[]>;
  createDocument(path: string, data: DocumentData): Promise<void>;
  setDocument(path: string, data: DocumentData, options?: SetOptions): Promise<void>;
  updateDocument(path: string, data: DocumentData): Promise<void>;
  deleteDocument(path: string): Promise<void>;
  queryCollection(path: string, constraints?: readonly QueryConstraintSpec[]): Promise<DocumentSnapshotLike[]>;
  queryCollectionGroup(collectionId: string, constraints?: readonly QueryConstraintSpec[]): Promise<DocumentSnapshotLike[]>;
  aggregateCollection<TSpec extends AggregateSpec>(
    path: string,
    spec: TSpec,
    constraints?: readonly QueryConstraintSpec[],
  ): Promise<AggregateResult<TSpec>>;
  aggregateCollectionGroup<TSpec extends AggregateSpec>(
    collectionId: string,
    spec: TSpec,
    constraints?: readonly QueryConstraintSpec[],
  ): Promise<AggregateResult<TSpec>>;
  findNearestCollection?(
    path: string,
    vector: VectorQuerySpec,
    constraints?: readonly QueryConstraintSpec[],
  ): Promise<DocumentSnapshotLike[]>;
  findNearestCollectionGroup?(
    collectionId: string,
    vector: VectorQuerySpec,
    constraints?: readonly QueryConstraintSpec[],
  ): Promise<DocumentSnapshotLike[]>;
  createBatch(): AdapterBatch;
  runTransaction<T>(callback: (transaction: AdapterTransaction) => T | Promise<T>): Promise<T>;
  subscribeDocument?(
    path: string,
    onNext: DocumentSnapshotListener,
    onError?: SnapshotErrorHandler,
  ): Unsubscribe;
  subscribeCollection?(
    path: string,
    constraints: readonly QueryConstraintSpec[],
    onNext: QuerySnapshotListener,
    onError?: SnapshotErrorHandler,
  ): Unsubscribe;
  subscribeCollectionGroup?(
    collectionId: string,
    constraints: readonly QueryConstraintSpec[],
    onNext: QuerySnapshotListener,
    onError?: SnapshotErrorHandler,
  ): Unsubscribe;
  encodeValue(value: unknown): unknown;
  nowTimestamp(): TimestampLike;
}

export type Unsubscribe = () => void;
export type SnapshotErrorHandler = (error: unknown) => void;
export type DocumentSnapshotListener = (snapshot: DocumentSnapshotLike) => void;
export type QuerySnapshotListener = (snapshots: readonly DocumentSnapshotLike[]) => void;

export type Adapter = FirestoreAdapter;
