import {
  arrayRemove, arrayUnion, average, collection, collectionGroup, count, deleteDoc, deleteField, doc,
  documentId, endAt, endBefore, getAggregateFromServer, getDoc, getDocs, increment, limit, limitToLast,
  onSnapshot, orderBy, query, runTransaction, serverTimestamp, setDoc, startAfter, startAt, sum,
  Timestamp, updateDoc, vector, where, writeBatch,
} from 'firebase/firestore';
import type {
  AggregateField, DocumentReference, DocumentSnapshot, Firestore, Query, QueryConstraint, SetOptions, Transaction,
} from 'firebase/firestore';
import {
  DocumentAlreadyExistsError,
  DocumentNotFoundError,
  OdmError,
  QueryConstraintError,
  UnsupportedOperationError,
} from '../core/errors';
import { setOwnProperty } from '../types/plain-object';
import {
  assertBatchLimit,
  createEncoder,
  MAX_BATCH_WRITES,
  normalizeSetOptions,
  observeOperation,
  projectFields,
  queueWrites,
  UserCallbackError,
} from './shared';
import { planLimits } from './shared';
import type { Write } from './shared';
import type {
  AdapterCapabilities,
  AggregateResult,
  AggregateSpec,
  DocumentSnapshotListener,
  DocumentSnapshotLike,
  FirestoreAdapter,
  OdmObserver,
  QueryConstraintSpec,
  QuerySnapshotListener,
  SnapshotErrorHandler,
  Unsubscribe,
} from './types';

export interface WebAdapterOptions {
  readonly batchGetStrategy?: 'getDoc' | 'inQuery' | undefined;
  readonly maxBatchCreateWrites?: number | undefined;
  readonly observer?: OdmObserver | undefined;
}

const { encodeValue, encodeData } = createEncoder({
  serverTimestamp,
  increment,
  arrayUnion,
  arrayRemove,
  deleteField,
  vector: values => vector([...values]),
});
const MAX_WEB_GET_CONCURRENCY = 20;
const DEFAULT_MAX_BATCH_CREATE_WRITES = 20;

function snapshotOf(snapshot: DocumentSnapshot): DocumentSnapshotLike {
  return { id: snapshot.id, path: snapshot.ref.path, exists: snapshot.exists(), data: () => snapshot.data() };
}

function toConstraint(constraint: Exclude<QueryConstraintSpec, { readonly type: 'select' }>): QueryConstraint {
  switch (constraint.type) {
    case 'where':
      return where(
        constraint.field === '__name__' ? documentId() : constraint.field,
        constraint.op,
        encodeValue(constraint.value),
      );
    case 'orderBy':
      return orderBy(constraint.field === '__name__' ? documentId() : constraint.field, constraint.direction);
    case 'limit': return limit(constraint.count);
    case 'limitToLast': return limitToLast(constraint.count);
    case 'startAt': return startAt(...constraint.values.map(encodeValue));
    case 'startAfter': return startAfter(...constraint.values.map(encodeValue));
    case 'endAt': return endAt(...constraint.values.map(encodeValue));
    case 'endBefore': return endBefore(...constraint.values.map(encodeValue));
  }
}

function buildWebQuery(base: Query, constraints: readonly QueryConstraintSpec[]) {
  let selectedFields: readonly string[] | undefined;
  const queryConstraints: QueryConstraint[] = [];
  for (const constraint of constraints) {
    if (constraint.type === 'select') {
      selectedFields = constraint.fields;
    } else {
      queryConstraints.push(toConstraint(constraint));
    }
  }
  return { query: query(base, ...queryConstraints), selectedFields };
}

function projectSnapshots(snapshots: DocumentSnapshotLike[], selectedFields: readonly string[] | undefined) {
  if (selectedFields === undefined) return snapshots;
  return snapshots.map(snapshot => ({
    ...snapshot,
    data: () => {
      const raw = snapshot.data();
      return raw === undefined ? undefined : (selectedFields.length === 0 ? {} : projectFields(raw, selectedFields));
    },
  }));
}

async function getQuery(base: Query, constraints: readonly QueryConstraintSpec[]) {
  const plan = planLimits(constraints);
  if (plan.empty) return [];
  const { query, selectedFields } = buildWebQuery(base, plan.kept);
  return projectSnapshots((await getDocs(query)).docs.map(snapshotOf), selectedFields);
}

function subscribeQuery(
  base: () => Query,
  constraints: readonly QueryConstraintSpec[],
  onNext: QuerySnapshotListener,
  onError?: SnapshotErrorHandler,
): Unsubscribe {
  const plan = planLimits(constraints);
  if (plan.empty) {
    let active = true;
    queueMicrotask(() => { if (active) onNext([]); });
    return () => { active = false; };
  }
  const { query, selectedFields } = buildWebQuery(base(), plan.kept);
  return onSnapshot(
    query,
    qs => onNext(projectSnapshots(qs.docs.map(snapshotOf), selectedFields)),
    err => onError?.(err),
  );
}

async function aggregateQuery<TSpec extends AggregateSpec>(
  base: Query,
  spec: TSpec,
  constraints: readonly QueryConstraintSpec[],
): Promise<AggregateResult<TSpec>> {
  const plan = planLimits(constraints);
  if (plan.empty) {
    const empty: Record<string, number | null> = {};
    for (const [key, entry] of Object.entries(spec)) {
      setOwnProperty(empty, key, entry.type === 'count' ? 0 : entry.type === 'sum' ? 0 : null);
    }
    return empty as AggregateResult<TSpec>;
  }
  const queryConstraints = plan.kept
    .filter((constraint): constraint is Exclude<QueryConstraintSpec, { readonly type: 'select' }> => constraint.type !== 'select')
    .map(toConstraint);
  const aggSpec: Record<string, AggregateField<number | null>> = {};
  for (const [key, entry] of Object.entries(spec)) {
    switch (entry.type) {
      case 'count': setOwnProperty(aggSpec, key, count()); break;
      case 'sum': setOwnProperty(aggSpec, key, sum(entry.field)); break;
      case 'average': setOwnProperty(aggSpec, key, average(entry.field)); break;
    }
  }
  const snapshot = await getAggregateFromServer(query(base, ...queryConstraints), aggSpec);
  return snapshot.data() as AggregateResult<TSpec>;
}

interface WriteTarget {
  set(ref: DocumentReference, data: Record<string, unknown>): unknown;
  set(ref: DocumentReference, data: Record<string, unknown>, options: SetOptions): unknown;
  update(ref: DocumentReference, data: Record<string, unknown>): unknown;
  delete(ref: DocumentReference): unknown;
}

export function createWebAdapter(db: Firestore, options: WebAdapterOptions = {}): FirestoreAdapter {
  const strategy = options.batchGetStrategy ?? 'getDoc';
  const maxBatchCreateWrites = options.maxBatchCreateWrites ?? DEFAULT_MAX_BATCH_CREATE_WRITES;
  if (!Number.isInteger(maxBatchCreateWrites) || maxBatchCreateWrites < 1) {
    throw new RangeError('maxBatchCreateWrites must be a positive integer');
  }
  const { observer } = options;
  const capabilities: AdapterCapabilities = Object.freeze({
    supportsBatchCreate: false,
    supportsServerProjection: false,
    supportsBatchGet: strategy === 'inQuery',
    supportsRealtime: true,
    supportsVectorSearch: false,
    maxBatchWrites: MAX_BATCH_WRITES,
    maxBatchCreateWrites,
  });
  const docRef = (path: string) => doc(db, path);

  function countPreconditionReads(writes: readonly Write[]): number {
    const seen = new Set<string>();
    const toCheck = new Set<string>();
    for (const write of writes) {
      const path = docRef(write.path).path;
      switch (write.type) {
        case 'create':
        case 'update':
          if (!seen.has(path)) toCheck.add(path);
          seen.add(path);
          break;
        case 'set':
        case 'delete':
          seen.add(path);
          break;
      }
    }
    return toCheck.size;
  }

  function applyWrites(target: WriteTarget, writes: readonly Write[]): void {
    for (const write of writes) {
      const ref = docRef(write.path);
      switch (write.type) {
        case 'create': target.set(ref, write.data); break;
        case 'set': target.set(ref, write.data, normalizeSetOptions(write.options)); break;
        case 'update': target.update(ref, write.data); break;
        case 'delete': target.delete(ref); break;
      }
    }
  }

  async function applyTransactionWrites(
    transaction: Transaction,
    writes: readonly Write[],
    readExistence?: ReadonlyMap<string, boolean>,
  ): Promise<void> {
    const entries = writes.map(write => ({ type: write.type, ref: docRef(write.path) }));
    const pendingExistence = new Map(readExistence);
    const pathsToCheck = new Map<string, DocumentReference>();
    for (const { type, ref } of entries) {
      switch (type) {
        case 'create':
          if (!pendingExistence.has(ref.path)) pathsToCheck.set(ref.path, ref);
          pendingExistence.set(ref.path, true);
          break;
        case 'update':
          if (!pendingExistence.has(ref.path)) pathsToCheck.set(ref.path, ref);
          pendingExistence.set(ref.path, true);
          break;
        case 'set': pendingExistence.set(ref.path, true); break;
        case 'delete': pendingExistence.set(ref.path, false); break;
      }
    }

    // Finish all precondition reads before queuing writes in the SDK transaction.
    const knownExistence = new Map(readExistence);
    await Promise.all(Array.from(pathsToCheck, async ([path, ref]) => {
      knownExistence.set(path, (await transaction.get(ref)).exists());
    }));
    for (const { type, ref: { path } } of entries) {
      switch (type) {
        case 'create':
          if (knownExistence.get(path)) {
            throw new DocumentAlreadyExistsError(path, undefined, { operation: 'transaction.create' });
          }
          knownExistence.set(path, true);
          break;
        case 'update':
          if (!knownExistence.get(path)) {
            throw new DocumentNotFoundError(path, undefined, { operation: 'transaction.update' });
          }
          knownExistence.set(path, true);
          break;
        case 'set': knownExistence.set(path, true); break;
        case 'delete': knownExistence.set(path, false); break;
      }
    }
    applyWrites(transaction, writes);
  }

  return {
    kind: 'web',
    capabilities,
    generateId: (path = '_') => doc(collection(db, path)).id,
    getDocument: path => observeOperation(
      observer,
      'web',
      'getDocument',
      async () => snapshotOf(await getDoc(docRef(path))),
      { path, docCount: snap => snap.exists ? 1 : 0 },
    ),
    getDocuments: paths => observeOperation(
      observer,
      'web',
      'getDocuments',
      async () => {
        if (paths.length === 0) return [];
        const normalizedPaths = paths.map(path => docRef(path).path);
        if (strategy === 'getDoc') {
          const uniquePaths = [...new Set(normalizedPaths)];
          const found = new Map<string, DocumentSnapshotLike>();
          const pending = uniquePaths.values();
          async function readDocs() {
            for (const path of pending) {
              found.set(path, snapshotOf(await getDoc(docRef(path))));
            }
          }
          await Promise.all(Array.from({ length: Math.min(uniquePaths.length, MAX_WEB_GET_CONCURRENCY) }, readDocs));
          return normalizedPaths.map(path => found.get(path) ?? {
            id: path.slice(path.lastIndexOf('/') + 1),
            path,
            exists: false,
            data: () => undefined,
          });
        }
        const groups = new Map<string, Set<string>>();
        for (const path of normalizedPaths) {
          const idx = path.lastIndexOf('/');
          const colPath = path.slice(0, idx);
          const docId = path.slice(idx + 1);
          let ids = groups.get(colPath);
          if (ids === undefined) {
            ids = new Set();
            groups.set(colPath, ids);
          }
          ids.add(docId);
        }
        const batches: { colPath: string; ids: string[] }[] = [];
        for (const [colPath, idSet] of groups) {
          const docIds = [...idSet];
          for (let i = 0; i < docIds.length; i += 30) {
            batches.push({ colPath, ids: docIds.slice(i, i + 30) });
          }
        }
        const found = new Map<string, DocumentSnapshotLike>();
        const pending = batches.values();
        async function readBatches() {
          for (const { colPath, ids } of pending) {
            const result = await getDocs(query(collection(db, colPath), where(documentId(), 'in', ids)));
            for (const snapshot of result.docs) found.set(snapshot.ref.path, snapshotOf(snapshot));
          }
        }
        await Promise.all(Array.from({ length: Math.min(batches.length, MAX_WEB_GET_CONCURRENCY) }, readBatches));
        return normalizedPaths.map(path => found.get(path) ?? {
          id: path.slice(path.lastIndexOf('/') + 1),
          path,
          exists: false,
          data: () => undefined,
        });
      },
      { docCount: snaps => snaps.length },
    ),
    createDocument: (path, data) => observeOperation(
      observer,
      'web',
      'createDocument',
      async () => {
        const write: Write = { type: 'create', path, data: encodeData(data) };
        await runTransaction(db, transaction => applyTransactionWrites(transaction, [write]));
      },
      { path },
    ),
    setDocument: (path, data, setOptions) => observeOperation(
      observer,
      'web',
      'setDocument',
      () => setDoc(doc(db, path), encodeData(data), normalizeSetOptions(setOptions)),
      { path },
    ),
    updateDocument: (path, data) => observeOperation(
      observer,
      'web',
      'updateDocument',
      () => updateDoc(doc(db, path), encodeData(data)),
      { path },
    ),
    deleteDocument: path => observeOperation(
      observer,
      'web',
      'deleteDocument',
      () => deleteDoc(doc(db, path)),
      { path },
    ),
    queryCollection: (path, constraints = []) => observeOperation(
      observer,
      'web',
      'queryCollection',
      () => getQuery(collection(db, path), constraints),
      { path, docCount: snaps => snaps.length },
    ),
    queryCollectionGroup: (id, constraints = []) => observeOperation(
      observer,
      'web',
      'queryCollectionGroup',
      () => getQuery(collectionGroup(db, id), constraints),
      { path: id, docCount: snaps => snaps.length },
    ),
    subscribeDocument: (path, onNext: DocumentSnapshotListener, onError) =>
      onSnapshot(docRef(path), snap => onNext(snapshotOf(snap)), err => onError?.(err)),
    subscribeCollection: (path, constraints, onNext, onError) =>
      subscribeQuery(() => collection(db, path), constraints, onNext, onError),
    subscribeCollectionGroup: (id, constraints, onNext, onError) =>
      subscribeQuery(() => collectionGroup(db, id), constraints, onNext, onError),
    aggregateCollection: (path, spec, constraints = []) => observeOperation(
      observer,
      'web',
      'aggregateCollection',
      () => aggregateQuery(collection(db, path), spec, constraints),
      { path },
    ),
    aggregateCollectionGroup: (id, spec, constraints = []) => observeOperation(
      observer,
      'web',
      'aggregateCollectionGroup',
      () => aggregateQuery(collectionGroup(db, id), spec, constraints),
      { path: id },
    ),
    createBatch() {
      const writes: Write[] = [];
      let committed = false;
      const checkOpen = () => {
        if (committed) {
          throw new OdmError('invalid-argument', 'Batch has already been committed', { operation: 'batch.commit' });
        }
      };

      return {
        ...queueWrites(writes, encodeData, checkOpen),
        commit: () => observeOperation(
          observer,
          'web',
          'batch.commit',
          async () => {
            checkOpen();
            assertBatchLimit(writes.length, MAX_BATCH_WRITES);
            const createCount = writes.filter(write => write.type === 'create').length;
            if (createCount > maxBatchCreateWrites) {
              throw new UnsupportedOperationError(
                `WebAdapter batch contains ${createCount} create writes (limit: ${maxBatchCreateWrites}). Split into smaller batches or use AdminAdapter.`,
                { operation: 'batch.commit' },
              );
            }
            if (createCount > 0) {
              const preconditionReads = countPreconditionReads(writes);
              if (preconditionReads > maxBatchCreateWrites) {
                throw new UnsupportedOperationError(
                  `WebAdapter batch requires ${preconditionReads} precondition reads (limit: ${maxBatchCreateWrites}). Split into smaller batches or use AdminAdapter.`,
                  { operation: 'batch.commit' },
                );
              }
            }
            committed = true;
            if (createCount > 0) {
              await runTransaction(db, transaction => applyTransactionWrites(transaction, writes));
            } else {
              const batch = writeBatch(db);
              applyWrites(batch, writes);
              await batch.commit();
            }
          },
          { docCount: () => writes.length },
        ),
      };
    },
    runTransaction: callback => observeOperation(
      observer,
      'web',
      'runTransaction',
      () => runTransaction(db, async transaction => {
        const writes: Write[] = [];
        const readExistence = new Map<string, boolean>();
        const sdkErrors = new Set<unknown>();
        let open = true;
        const checkOpen = () => {
          if (!open) {
            throw new OdmError('invalid-argument', 'Transaction has already completed', {
              operation: 'transaction',
            });
          }
        };
        let result: Awaited<ReturnType<typeof callback>>;
        try {
          result = await callback({
            ...queueWrites(writes, encodeData, checkOpen),
            async get(path) {
              checkOpen();
              if (writes.length > 0) {
                throw new OdmError('invalid-argument', 'Transaction reads must precede writes', {
                  operation: 'transaction.get',
                  path,
                });
              }
              let raw: DocumentSnapshot;
              try {
                raw = await transaction.get(docRef(path));
              } catch (err) {
                sdkErrors.add(err);
                throw err;
              }
              const snapshot = snapshotOf(raw);
              readExistence.set(snapshot.path, snapshot.exists);
              return snapshot;
            },
          });
        } catch (err) {
          if (!(err instanceof OdmError) && !(err instanceof UserCallbackError) && !sdkErrors.has(err)) {
            throw new UserCallbackError(err);
          }
          throw err;
        } finally {
          open = false;
        }
        await applyTransactionWrites(transaction, [...writes], readExistence);
        return result;
      }),
      { preserveUserErrors: true },
    ),
    encodeValue,
    nowTimestamp: () => Timestamp.now(),
  };
}
