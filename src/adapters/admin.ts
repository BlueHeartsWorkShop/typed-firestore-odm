import { FieldPath, FieldValue, Timestamp } from 'firebase-admin/firestore';
import type { DocumentReference, DocumentSnapshot, Firestore, Query, SetOptions } from 'firebase-admin/firestore';
import { createEncoder, normalizeSetOptions } from './shared';
import type { AdapterTransaction, DocumentSnapshotLike, FirestoreAdapter, QueryConstraintSpec } from './types';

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

function applyConstraint(query: Query, constraint: QueryConstraintSpec): Query {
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
  return (await constraints.reduce(applyConstraint, query).get()).docs.map(snapshotOf);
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
    async createDocument(path, data) { await db.doc(path).create(encodeData(data)); },
    async setDocument(path, data, options) { await db.doc(path).set(encodeData(data), normalizeSetOptions(options)); },
    async updateDocument(path, data) { await db.doc(path).update(encodeData(data)); },
    async deleteDocument(path) { await db.doc(path).delete(); },
    queryCollection: (path, constraints = []) => getQuery(db.collection(path), constraints),
    queryCollectionGroup: (id, constraints = []) => getQuery(db.collectionGroup(id), constraints),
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
