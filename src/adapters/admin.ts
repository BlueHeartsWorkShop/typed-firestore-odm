import { AggregateField, FieldPath, FieldValue, Timestamp } from 'firebase-admin/firestore';
import type { DocumentReference, DocumentSnapshot, Firestore, Query, SetOptions } from 'firebase-admin/firestore';
import { OdmError } from '../core/errors';
import { setOwnProperty } from '../types/plain-object';
import {
  assertBatchLimit,
  createEncoder,
  MAX_BATCH_WRITES,
  normalizeSetOptions,
  observeOperation,
  planLimits,
  projectFields,
  UserCallbackError,
  validateVectorQuerySpec,
} from './shared';
import type {
  AdapterCapabilities,
  AdapterTransaction,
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
  VectorQuerySpec,
} from './types';

export interface AdminAdapterOptions {
  readonly observer?: OdmObserver | undefined;
}

const ADMIN_CAPABILITIES: AdapterCapabilities = Object.freeze({
  supportsBatchCreate: true,
  supportsServerProjection: true,
  supportsBatchGet: true,
  supportsRealtime: true,
  supportsVectorSearch: true,
  maxBatchWrites: MAX_BATCH_WRITES,
});

const { encodeValue, encodeData } = createEncoder({
  serverTimestamp: () => FieldValue.serverTimestamp(),
  increment: operand => FieldValue.increment(operand),
  arrayUnion: (...elements) => FieldValue.arrayUnion(...elements),
  arrayRemove: (...elements) => FieldValue.arrayRemove(...elements),
  deleteField: () => FieldValue.delete(),
  vector: values => FieldValue.vector([...values]),
});

function snapshotOf(snapshot: DocumentSnapshot): DocumentSnapshotLike {
  return { id: snapshot.id, path: snapshot.ref.path, exists: snapshot.exists, data: () => snapshot.data() };
}

const MAX_GET_ALL_BATCH = 500;

function applyConstraint(query: Query, constraint: Exclude<QueryConstraintSpec, { readonly type: 'select' }>): Query {
  switch (constraint.type) {
    case 'where':
      return query.where(
        constraint.field === '__name__' ? FieldPath.documentId() : constraint.field,
        constraint.op,
        encodeValue(constraint.value),
      );
    case 'orderBy':
      return query.orderBy(
        constraint.field === '__name__' ? FieldPath.documentId() : constraint.field,
        constraint.direction,
      );
    case 'limit': return query.limit(constraint.count);
    case 'limitToLast': return query.limitToLast(constraint.count);
    case 'startAt': return query.startAt(...constraint.values.map(encodeValue));
    case 'startAfter': return query.startAfter(...constraint.values.map(encodeValue));
    case 'endAt': return query.endAt(...constraint.values.map(encodeValue));
    case 'endBefore': return query.endBefore(...constraint.values.map(encodeValue));
  }
}

function buildAdminQuery(base: Query, constraints: readonly QueryConstraintSpec[]) {
  let selectedFields: readonly string[] | undefined;
  let query = base;
  for (const constraint of constraints) {
    if (constraint.type === 'select') {
      selectedFields = constraint.fields;
    } else {
      query = applyConstraint(query, constraint);
    }
  }
  return { query, selectedFields };
}

async function getQuery(base: Query, constraints: readonly QueryConstraintSpec[]) {
  const plan = planLimits(constraints);
  if (plan.empty) return [];
  const { query, selectedFields } = buildAdminQuery(base, plan.kept);
  const readQuery = selectedFields === undefined ? query : query.select(...selectedFields);
  return (await readQuery.get()).docs.map(snapshotOf);
}

async function findNearestQuery(
  base: Query,
  vector: VectorQuerySpec,
  constraints: readonly QueryConstraintSpec[],
) {
  validateVectorQuerySpec(vector);
  const plan = planLimits(constraints);
  if (plan.empty) return [];
  const { query, selectedFields } = buildAdminQuery(base, plan.kept);
  const { vectorField, queryVector, limit, distanceMeasure, distanceResultField, distanceThreshold } = vector;
  const result = await query.findNearest({
    vectorField,
    queryVector: FieldValue.vector([...queryVector]),
    limit,
    distanceMeasure,
    ...(distanceResultField !== undefined ? { distanceResultField } : {}),
    ...(distanceThreshold !== undefined ? { distanceThreshold } : {}),
  }).get();
  const snapshots = result.docs.map(snapshotOf);
  if (selectedFields === undefined) return snapshots;
  const fields = distanceResultField === undefined ? selectedFields : [...selectedFields, distanceResultField];
  return snapshots.map(snapshot => ({
    ...snapshot,
    data: () => {
      const raw = snapshot.data();
      return raw === undefined ? undefined : projectFields(raw, fields);
    },
  }));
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
  const { query, selectedFields } = buildAdminQuery(base(), plan.kept);
  // Firestore Admin listeners do not support query field masks.
  return query.onSnapshot(qs => {
    const snapshots = qs.docs.map(snapshotOf);
    if (selectedFields === undefined) {
      onNext(snapshots);
      return;
    }
    onNext(snapshots.map(snapshot => ({
      ...snapshot,
      data: () => {
        const raw = snapshot.data();
        return raw === undefined ? undefined : projectFields(raw, selectedFields);
      },
    })));
  }, err => onError?.(err));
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
  const query = plan.kept.filter(constraint => constraint.type !== 'select').reduce(applyConstraint, base);
  const aggSpec: Record<string, AggregateField<number | null>> = {};
  for (const [key, entry] of Object.entries(spec)) {
    switch (entry.type) {
      case 'count': setOwnProperty(aggSpec, key, AggregateField.count()); break;
      case 'sum': setOwnProperty(aggSpec, key, AggregateField.sum(entry.field)); break;
      case 'average': setOwnProperty(aggSpec, key, AggregateField.average(entry.field)); break;
    }
  }
  const snapshot = await query.aggregate(aggSpec).get();
  return snapshot.data() as AggregateResult<TSpec>;
}

interface WriteTarget {
  create(ref: DocumentReference, data: Record<string, unknown>): unknown;
  set(ref: DocumentReference, data: Record<string, unknown>, options: SetOptions): unknown;
  update(ref: DocumentReference, data: Record<string, unknown>): unknown;
  delete(ref: DocumentReference): unknown;
}

export function createAdminAdapter(db: Firestore, options: AdminAdapterOptions = {}): FirestoreAdapter {
  const { observer } = options;

  function wrapWrites(
    target: WriteTarget,
    beforeWrite?: () => void,
    afterWrite?: () => void,
    onSdkError?: (err: unknown) => void,
  ): Omit<AdapterTransaction, 'get'> {
    const record = <T>(fn: () => T): T => {
      try {
        return fn();
      } catch (err) {
        onSdkError?.(err);
        throw err;
      }
    };
    return {
      create(path, data) {
        beforeWrite?.();
        const encoded = encodeData(data);
        record(() => target.create(db.doc(path), encoded));
        afterWrite?.();
      },
      set(path, data, setOptions) {
        beforeWrite?.();
        const encoded = encodeData(data);
        const normalizedOptions = normalizeSetOptions(setOptions);
        record(() => target.set(db.doc(path), encoded, normalizedOptions));
        afterWrite?.();
      },
      update(path, data) {
        beforeWrite?.();
        const encoded = encodeData(data);
        record(() => target.update(db.doc(path), encoded));
        afterWrite?.();
      },
      delete(path) {
        beforeWrite?.();
        record(() => target.delete(db.doc(path)));
        afterWrite?.();
      },
    };
  }

  return {
    kind: 'admin',
    capabilities: ADMIN_CAPABILITIES,
    generateId: (path = '_') => db.collection(path).doc().id,
    getDocument: path => observeOperation(
      observer,
      'admin',
      'getDocument',
      async () => snapshotOf(await db.doc(path).get()),
      { path, docCount: snap => snap.exists ? 1 : 0 },
    ),
    getDocuments: paths => observeOperation(
      observer,
      'admin',
      'getDocuments',
      async () => {
        if (paths.length === 0) return [];
        const snapshots: DocumentSnapshotLike[] = [];
        for (let i = 0; i < paths.length; i += MAX_GET_ALL_BATCH) {
          const refs = paths.slice(i, i + MAX_GET_ALL_BATCH).map(path => db.doc(path));
          const batch = await db.getAll(...refs);
          for (const snapshot of batch) snapshots.push(snapshotOf(snapshot));
        }
        return snapshots;
      },
      { docCount: snaps => snaps.length },
    ),
    createDocument: (path, data) => observeOperation(
      observer,
      'admin',
      'createDocument',
      async () => { await db.doc(path).create(encodeData(data)); },
      { path },
    ),
    setDocument: (path, data, setOptions) => observeOperation(
      observer,
      'admin',
      'setDocument',
      async () => { await db.doc(path).set(encodeData(data), normalizeSetOptions(setOptions)); },
      { path },
    ),
    updateDocument: (path, data) => observeOperation(
      observer,
      'admin',
      'updateDocument',
      async () => { await db.doc(path).update(encodeData(data)); },
      { path },
    ),
    deleteDocument: path => observeOperation(
      observer,
      'admin',
      'deleteDocument',
      async () => { await db.doc(path).delete(); },
      { path },
    ),
    queryCollection: (path, constraints = []) => observeOperation(
      observer,
      'admin',
      'queryCollection',
      () => getQuery(db.collection(path), constraints),
      { path, docCount: snaps => snaps.length },
    ),
    queryCollectionGroup: (id, constraints = []) => observeOperation(
      observer,
      'admin',
      'queryCollectionGroup',
      () => getQuery(db.collectionGroup(id), constraints),
      { path: id, docCount: snaps => snaps.length },
    ),
    subscribeDocument: (path, onNext: DocumentSnapshotListener, onError) =>
      db.doc(path).onSnapshot(snap => onNext(snapshotOf(snap)), err => onError?.(err)),
    subscribeCollection: (path, constraints, onNext, onError) =>
      subscribeQuery(() => db.collection(path), constraints, onNext, onError),
    subscribeCollectionGroup: (id, constraints, onNext, onError) =>
      subscribeQuery(() => db.collectionGroup(id), constraints, onNext, onError),
    aggregateCollection: (path, spec, constraints = []) => observeOperation(
      observer,
      'admin',
      'aggregateCollection',
      () => aggregateQuery(db.collection(path), spec, constraints),
      { path },
    ),
    aggregateCollectionGroup: (id, spec, constraints = []) => observeOperation(
      observer,
      'admin',
      'aggregateCollectionGroup',
      () => aggregateQuery(db.collectionGroup(id), spec, constraints),
      { path: id },
    ),
    findNearestCollection: (path, vector, constraints = []) => observeOperation(
      observer,
      'admin',
      'findNearestCollection',
      () => findNearestQuery(db.collection(path), vector, constraints),
      { path, docCount: snaps => snaps.length },
    ),
    findNearestCollectionGroup: (id, vector, constraints = []) => observeOperation(
      observer,
      'admin',
      'findNearestCollectionGroup',
      () => findNearestQuery(db.collectionGroup(id), vector, constraints),
      { path: id, docCount: snaps => snaps.length },
    ),
    createBatch() {
      const batch = db.batch();
      let writeCount = 0;
      let committed = false;
      const checkOpen = () => {
        if (committed) {
          throw new OdmError('invalid-argument', 'Batch has already been committed', { operation: 'batch.commit' });
        }
      };
      return {
        ...wrapWrites(batch, checkOpen, () => {
          writeCount++;
        }),
        commit: () => observeOperation(
          observer,
          'admin',
          'batch.commit',
          async () => {
            checkOpen();
            assertBatchLimit(writeCount, MAX_BATCH_WRITES);
            committed = true;
            await batch.commit();
          },
          { docCount: () => writeCount },
        ),
      };
    },
    runTransaction: callback => observeOperation(
      observer,
      'admin',
      'runTransaction',
      () => db.runTransaction(async transaction => {
        const sdkErrors = new Set<unknown>();
        let open = true;
        let hasWrites = false;
        const checkOpen = () => {
          if (!open) {
            throw new OdmError('invalid-argument', 'Transaction has already completed', {
              operation: 'transaction',
            });
          }
        };
        try {
          return await callback({
            ...wrapWrites(
              transaction,
              checkOpen,
              () => { hasWrites = true; },
              err => { sdkErrors.add(err); },
            ),
            get: async path => {
              checkOpen();
              if (hasWrites) {
                throw new OdmError('invalid-argument', 'Transaction reads must precede writes', {
                  operation: 'transaction.get',
                  path,
                });
              }
              let raw: DocumentSnapshot;
              try {
                raw = await transaction.get(db.doc(path));
              } catch (err) {
                sdkErrors.add(err);
                throw err;
              }
              return snapshotOf(raw);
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
      }),
      { preserveUserErrors: true },
    ),
    encodeValue,
    nowTimestamp: () => Timestamp.now(),
  };
}
