import { AggregateField, FieldPath, FieldValue, Timestamp } from 'firebase-admin/firestore';
import type { DocumentReference, DocumentSnapshot, Firestore, Query, SetOptions } from 'firebase-admin/firestore';
import { setOwnProperty } from '../types/plain-object';
import { createEncoder, normalizeSetOptions } from './shared';
import type {
  AdapterTransaction, AggregateResult, AggregateSpec, DocumentSnapshotLike, FirestoreAdapter, QueryConstraintSpec,
} from './types';

const { encodeValue, encodeData } = createEncoder({
  serverTimestamp: () => FieldValue.serverTimestamp(),
  increment: operand => FieldValue.increment(operand),
  arrayUnion: (...elements) => FieldValue.arrayUnion(...elements),
  arrayRemove: (...elements) => FieldValue.arrayRemove(...elements),
  deleteField: () => FieldValue.delete(),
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

async function getQuery(query: Query, constraints: readonly QueryConstraintSpec[]) {
  let selectedFields: readonly string[] | undefined;
  for (const constraint of constraints) {
    if (constraint.type === 'select') {
      selectedFields = constraint.fields;
    } else {
      query = applyConstraint(query, constraint);
    }
  }
  if (selectedFields !== undefined) query = query.select(...selectedFields);
  return (await query.get()).docs.map(snapshotOf);
}

async function aggregateQuery<TSpec extends AggregateSpec>(
  base: Query,
  spec: TSpec,
  constraints: readonly QueryConstraintSpec[],
): Promise<AggregateResult<TSpec>> {
  const query = constraints.filter(constraint => constraint.type !== 'select').reduce(applyConstraint, base);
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

export function createAdminAdapter(db: Firestore): FirestoreAdapter {
  function wrapWrites(target: WriteTarget): Omit<AdapterTransaction, 'get'> {
    return {
      create(path, data) { target.create(db.doc(path), encodeData(data)); },
      set(path, data, options) { target.set(db.doc(path), encodeData(data), normalizeSetOptions(options)); },
      update(path, data) { target.update(db.doc(path), encodeData(data)); },
      delete(path) { target.delete(db.doc(path)); },
    };
  }

  return {
    kind: 'admin',
    generateId: (path = '_') => db.collection(path).doc().id,
    getDocument: async path => snapshotOf(await db.doc(path).get()),
    async getDocuments(paths) {
      if (paths.length === 0) return [];
      const snapshots: DocumentSnapshotLike[] = [];
      for (let i = 0; i < paths.length; i += MAX_GET_ALL_BATCH) {
        const refs = paths.slice(i, i + MAX_GET_ALL_BATCH).map(path => db.doc(path));
        const batch = await db.getAll(...refs);
        for (const snapshot of batch) snapshots.push(snapshotOf(snapshot));
      }
      return snapshots;
    },
    async createDocument(path, data) { await db.doc(path).create(encodeData(data)); },
    async setDocument(path, data, options) { await db.doc(path).set(encodeData(data), normalizeSetOptions(options)); },
    async updateDocument(path, data) { await db.doc(path).update(encodeData(data)); },
    async deleteDocument(path) { await db.doc(path).delete(); },
    queryCollection: (path, constraints = []) => getQuery(db.collection(path), constraints),
    queryCollectionGroup: (id, constraints = []) => getQuery(db.collectionGroup(id), constraints),
    aggregateCollection: (path, spec, constraints = []) => aggregateQuery(db.collection(path), spec, constraints),
    aggregateCollectionGroup: (id, spec, constraints = []) => aggregateQuery(db.collectionGroup(id), spec, constraints),
    createBatch() {
      const batch = db.batch();
      return { ...wrapWrites(batch), async commit() { await batch.commit(); } };
    },
    runTransaction: callback => db.runTransaction(async transaction => callback({
      ...wrapWrites(transaction),
      get: async path => snapshotOf(await transaction.get(db.doc(path))),
    })),
    encodeValue,
    nowTimestamp: () => Timestamp.now(),
  };
}
