import {
  arrayRemove, arrayUnion, average, collection, collectionGroup, count, deleteDoc, deleteField, doc,
  documentId, endAt, endBefore, getAggregateFromServer, getDoc, getDocs, increment, limit, limitToLast,
  orderBy, query, runTransaction, serverTimestamp, setDoc, startAfter, startAt, sum,
  Timestamp, updateDoc, where, writeBatch,
} from 'firebase/firestore';
import type {
  AggregateField, DocumentReference, DocumentSnapshot, Firestore, Query, QueryConstraint, SetOptions, Transaction,
} from 'firebase/firestore';
import { createEncoder, normalizeSetOptions, projectFields, queueWrites } from './shared';
import type { Write } from './shared';
import type {
  AggregateResult, AggregateSpec, DocumentSnapshotLike, FirestoreAdapter, QueryConstraintSpec,
} from './types';

const { encodeValue, encodeData } = createEncoder({ serverTimestamp, increment, arrayUnion, arrayRemove, deleteField });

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

async function getQuery(base: Query, constraints: readonly QueryConstraintSpec[]) {
  let hasSelect = false;
  const selectFields: string[] = [];
  const queryConstraints: QueryConstraint[] = [];
  for (const constraint of constraints) {
    if (constraint.type === 'select') {
      hasSelect = true;
      selectFields.push(...constraint.fields);
    } else {
      queryConstraints.push(toConstraint(constraint));
    }
  }
  const snapshots = (await getDocs(query(base, ...queryConstraints))).docs.map(snapshotOf);
  if (!hasSelect) return snapshots;
  return snapshots.map(snapshot => ({
    ...snapshot,
    data: () => {
      const raw = snapshot.data();
      return raw === undefined ? undefined : projectFields(raw, selectFields);
    },
  }));
}

async function aggregateQuery<TSpec extends AggregateSpec>(
  base: Query,
  spec: TSpec,
  constraints: readonly QueryConstraintSpec[],
): Promise<AggregateResult<TSpec>> {
  const queryConstraints = constraints
    .filter((constraint): constraint is Exclude<QueryConstraintSpec, { readonly type: 'select' }> => constraint.type !== 'select')
    .map(toConstraint);
  const aggSpec: Record<string, AggregateField<number | null>> = {};
  for (const [key, entry] of Object.entries(spec)) {
    switch (entry.type) {
      case 'count': aggSpec[key] = count(); break;
      case 'sum': aggSpec[key] = sum(entry.field); break;
      case 'average': aggSpec[key] = average(entry.field); break;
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

export function createWebAdapter(db: Firestore): FirestoreAdapter {
  function applyWrites(target: WriteTarget, writes: readonly Write[]): void {
    for (const write of writes) {
      const ref = doc(db, write.path);
      switch (write.type) {
        case 'create': target.set(ref, write.data); break;
        case 'set': target.set(ref, write.data, normalizeSetOptions(write.options)); break;
        case 'update': target.update(ref, write.data); break;
        case 'delete': target.delete(ref); break;
      }
    }
  }

  async function applyTransactionWrites(transaction: Transaction, writes: readonly Write[]): Promise<void> {
    const exists = new Map<string, boolean>();
    // Resolve create preconditions before emitting any SDK writes.
    for (const write of writes) {
      const ref = doc(db, write.path);
      switch (write.type) {
        case 'create': {
          const present = exists.get(ref.path) ?? (await transaction.get(ref)).exists();
          if (present) throw new Error(`Document already exists: ${ref.path}`);
          exists.set(ref.path, true);
          break;
        }
        case 'set': exists.set(ref.path, true); break;
        case 'delete': exists.set(ref.path, false); break;
      }
    }
    applyWrites(transaction, writes);
  }

  return {
    kind: 'web',
    generateId: (path = '_') => doc(collection(db, path)).id,
    getDocument: async path => snapshotOf(await getDoc(doc(db, path))),
    async getDocuments(paths) {
      if (paths.length === 0) return [];
      const groups = new Map<string, Set<string>>();
      for (const path of paths) {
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
      const queries: Promise<readonly DocumentSnapshotLike[]>[] = [];
      for (const [colPath, idSet] of groups) {
        const docIds = [...idSet];
        for (let i = 0; i < docIds.length; i += 30) {
          const chunk = docIds.slice(i, i + 30);
          queries.push(
            getDocs(query(collection(db, colPath), where(documentId(), 'in', chunk)))
              .then(result => result.docs.map(snapshotOf)),
          );
        }
      }
      const found = new Map<string, DocumentSnapshotLike>();
      for (const batch of await Promise.all(queries)) {
        for (const snapshot of batch) found.set(snapshot.path, snapshot);
      }
      return paths.map(path => found.get(path) ?? {
        id: path.slice(path.lastIndexOf('/') + 1),
        path,
        exists: false,
        data: () => undefined,
      });
    },
    async createDocument(path, data) {
      const write: Write = { type: 'create', path, data: encodeData(data) };
      await runTransaction(db, transaction => applyTransactionWrites(transaction, [write]));
    },
    setDocument: (path, data, options) => setDoc(doc(db, path), encodeData(data), normalizeSetOptions(options)),
    updateDocument: (path, data) => updateDoc(doc(db, path), encodeData(data)),
    deleteDocument: path => deleteDoc(doc(db, path)),
    queryCollection: (path, constraints = []) => getQuery(collection(db, path), constraints),
    queryCollectionGroup: (id, constraints = []) => getQuery(collectionGroup(db, id), constraints),
    aggregateCollection: (path, spec, constraints = []) => aggregateQuery(collection(db, path), spec, constraints),
    aggregateCollectionGroup: (id, spec, constraints = []) => aggregateQuery(collectionGroup(db, id), spec, constraints),
    createBatch() {
      const writes: Write[] = [];
      let committed = false;
      const checkOpen = () => {
        if (committed) throw new Error('Batch has already been committed');
      };
      return {
        ...queueWrites(writes, encodeData, checkOpen),
        async commit() {
          checkOpen();
          committed = true;
          if (writes.some(write => write.type === 'create')) {
            await runTransaction(db, transaction => applyTransactionWrites(transaction, writes));
          } else {
            const batch = writeBatch(db);
            applyWrites(batch, writes);
            await batch.commit();
          }
        },
      };
    },
    runTransaction: callback => runTransaction(db, async transaction => {
      const writes: Write[] = [];
      const result = await callback({
        ...queueWrites(writes, encodeData),
        async get(path) {
          if (writes.length > 0) throw new Error('Transaction reads must precede writes');
          return snapshotOf(await transaction.get(doc(db, path)));
        },
      });
      await applyTransactionWrites(transaction, [...writes]);
      return result;
    }),
    encodeValue,
    nowTimestamp: () => Timestamp.now(),
  };
}
