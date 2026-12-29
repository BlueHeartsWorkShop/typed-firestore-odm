import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod/v4';
import {
  arrayRemove, arrayUnion, createMemoryAdapter, defineModel, deleteField, increment, MemoryTimestamp,
  SchemaValidationError, serverTimestamp,
} from '../../src/index';

describe('memory adapter', () => {
  it('isolates stored data and resolves transforms and field masks', async () => {
    const adapter = createMemoryAdapter();
    const path = 'items/a';
    const input = { nested: { count: 2, keep: true }, list: [{ value: 1 }], obsolete: true };
    await adapter.createDocument(path, input);
    input.nested.count = 99;
    await adapter.updateDocument(path, {
      'nested.count': increment(3), list: arrayUnion({ value: 1 }, { value: 2 }),
      obsolete: deleteField(), time: serverTimestamp(),
    });
    await adapter.setDocument(path, { nested: { count: increment(1), keep: false }, list: arrayRemove({ value: 1 }) },
      { mergeFields: ['nested.count', 'list'] });
    const snapshot = await adapter.getDocument(path);
    const expected = { nested: { count: 6, keep: true }, list: [{ value: 2 }], time: expect.any(MemoryTimestamp) };
    expect(snapshot.data()).toEqual(expected);
    const dump = adapter.dump();
    dump.delete(path);
    await adapter.setDocument(path, { nested: { keep: false } }, { merge: true });
    expect(snapshot.data()).toEqual(expected);
    expect((await adapter.getDocument(path)).data()?.nested).toEqual({ count: 6, keep: false });
  });

  it('filters, orders, and pages both collection and collection group queries', async () => {
    const adapter = createMemoryAdapter();
    await adapter.createDocument('items/a', { count: 3, tags: ['x'] });
    await adapter.createDocument('items/b', { count: 2, tags: ['y'] });
    await adapter.createDocument('items/c', { count: 1, tags: ['x'] });
    await adapter.createDocument('parent/id/items/d', { count: 0, tags: ['x'] });
    const rows = await adapter.queryCollection('items', [
      { type: 'where', field: 'tags', op: 'array-contains-any', value: ['x', 'y'] },
      { type: 'orderBy', field: 'count', direction: 'desc' },
      { type: 'startAfter', values: [3] }, { type: 'endAt', values: [1] },
      { type: 'limitToLast', count: 1 },
    ]);
    expect(rows.map(row => row.id)).toEqual(['c']);
    const group = await adapter.queryCollectionGroup('items', [
      { type: 'where', field: 'count', op: '<=', value: 1 },
      { type: 'where', field: 'tags', op: 'array-contains', value: 'x' },
    ]);
    expect(group.map(row => row.id)).toEqual(['d', 'c']);
  });

  it('rolls back partial writes and retries transactions whose reads changed', async () => {
    const adapter = createMemoryAdapter();
    const path = 'items/a';
    await adapter.createDocument(path, { count: 0 });
    const batch = adapter.createBatch();
    batch.create('items/b', {});
    batch.create(path, {});
    await expect(batch.commit()).rejects.toThrow('already exists');
    expect((await adapter.getDocument('items/b')).exists).toBe(false);

    await expect(adapter.runTransaction(transaction => {
      transaction.update(path, { count: 20 });
      transaction.update('items/missing', {});
    })).rejects.toThrow('Document not found');
    expect((await adapter.getDocument(path)).data()?.count).toBe(0);

    const incrementCount = () => adapter.runTransaction(async transaction => {
      const count = Number((await transaction.get(path)).data()?.count);
      transaction.update(path, { count: count + 1 });
    });
    await Promise.all([incrementCount(), incrementCount()]);
    expect((await adapter.getDocument(path)).data()?.count).toBe(2);
  });
});

describe('memory adapter legacy increment() diagnostics', () => {
  const setup = () => {
    const onNonNumericIncrement = vi.fn();
    const adapter = createMemoryAdapter({ onNonNumericIncrement });
    const model = defineModel({
      name: 'legacy',
      schema: z.object({ profile: z.object({ visits: z.number() }) }),
      timestamps: false,
    });
    return { adapter, onNonNumericIncrement, doc: model.bind(adapter).collection.doc('a') };
  };

  it('overwrites a legacy string like Firestore and reports it', async () => {
    const { adapter, onNonNumericIncrement, doc } = setup();
    await adapter.setDocument('legacy/a', { profile: { visits: '42' } });
    expect(await doc.get({ validate: false })).toMatchObject({ profile: { visits: '42' } });
    await expect(doc.get()).rejects.toThrow(SchemaValidationError);

    await adapter.updateDocument('legacy/a', { 'profile.visits': increment(1) });
    expect((await adapter.getDocument('legacy/a')).data()).toEqual({ profile: { visits: 1 } });
    expect(onNonNumericIncrement).toHaveBeenCalledTimes(1);
    expect(onNonNumericIncrement).toHaveBeenCalledWith({
      path: 'legacy/a', field: 'profile.visits', previous: '42', operand: 1,
    });
  });

  it('reports null, object, boolean and nested merge values but not missing or numeric ones', async () => {
    const { adapter, onNonNumericIncrement } = setup();
    await adapter.setDocument('legacy/a', { a: null, b: { x: 1 }, c: true, n: 1, m: { deep: 'x' } });
    await adapter.updateDocument('legacy/a', {
      a: increment(1), b: increment(2), c: increment(3), n: increment(4), missing: increment(5),
    });
    expect(onNonNumericIncrement.mock.calls.map(([info]) => [info.field, info.previous, info.operand])).toEqual([
      ['a', null, 1], ['b', { x: 1 }, 2], ['c', true, 3],
    ]);
    expect((await adapter.getDocument('legacy/a')).data()).toMatchObject({ a: 1, b: 2, c: 3, n: 5, missing: 5 });

    onNonNumericIncrement.mockClear();
    await adapter.setDocument('legacy/a', { m: { deep: increment(7) } }, { merge: true });
    expect(onNonNumericIncrement).toHaveBeenCalledWith({ path: 'legacy/a', field: 'm.deep', previous: 'x', operand: 7 });
  });

  it('works without a callback', async () => {
    const adapter = createMemoryAdapter();
    await adapter.setDocument('legacy/a', { v: 'x' });
    await adapter.updateDocument('legacy/a', { v: increment(1) });
    expect((await adapter.getDocument('legacy/a')).data()).toEqual({ v: 1 });
  });
});

describe('memory adapter onNonNumericIncrement audit regressions', () => {
  it('does not report or reuse previous values for a full overwrite', async () => {
    const onNonNumericIncrement = vi.fn();
    const adapter = createMemoryAdapter({ onNonNumericIncrement });
    await adapter.setDocument('d/a', { n: 'x', m: 5 });
    await adapter.setDocument('d/a', { n: increment(1), m: increment(2) });
    expect((await adapter.getDocument('d/a')).data()).toEqual({ n: 1, m: 2 });
    expect(onNonNumericIncrement).not.toHaveBeenCalled();
    await adapter.setDocument('d/a', { n: increment(1) }, { merge: true });
    expect((await adapter.getDocument('d/a')).data()).toEqual({ n: 2, m: 2 });
  });

  it('notifies only after a successful commit', async () => {
    const onNonNumericIncrement = vi.fn();
    const adapter = createMemoryAdapter({ onNonNumericIncrement });
    await adapter.setDocument('d/a', { n: 'x' });
    const batch = adapter.createBatch();
    batch.update('d/a', { n: increment(1) });
    batch.update('d/missing', { n: 1 });
    await expect(batch.commit()).rejects.toThrow();
    expect(onNonNumericIncrement).not.toHaveBeenCalled();
    expect((await adapter.getDocument('d/a')).data()).toEqual({ n: 'x' });
    await adapter.runTransaction(async tx => { tx.update('d/a', { n: increment(1) }); });
    expect(onNonNumericIncrement).toHaveBeenCalledTimes(1);
  });

  it('passes a clone of the previous value', async () => {
    let seen: { x: number } | undefined;
    const adapter = createMemoryAdapter({
      onNonNumericIncrement: info => { seen = info.previous as { x: number }; seen.x = 99; },
    });
    await adapter.setDocument('d/a', { n: { x: 1 } });
    await adapter.updateDocument('d/a', { n: increment(1) });
    expect(seen).toEqual({ x: 99 });
    expect((await adapter.getDocument('d/a')).data()).toEqual({ n: 1 });
    await adapter.setDocument('d/b', { n: { x: 1 } });
    await adapter.updateDocument('d/b', { n: increment(1) });
  });

  it('deduplicates overlapping mergeFields notifications per write', async () => {
    const onNonNumericIncrement = vi.fn();
    const adapter = createMemoryAdapter({ onNonNumericIncrement });
    await adapter.setDocument('d/a', { n: 'x' });
    await adapter.setDocument('d/a', { n: increment(1) }, { mergeFields: ['n', 'n'] });
    expect(onNonNumericIncrement).toHaveBeenCalledTimes(1);
  });
});

describe('Round 2 memory adapter regressions', () => {
  it('uses descending direction for implicit __name__ cursor tie-breaker on desc queries', async () => {
    const adapter = createMemoryAdapter();
    await adapter.createDocument('users/a', { age: 30 });
    await adapter.createDocument('users/b', { age: 25 });
    await adapter.createDocument('users/c', { age: 25 });
    await adapter.createDocument('users/d', { age: 25 });

    const rows = await adapter.queryCollection('users', [
      { type: 'orderBy', field: 'age', direction: 'desc' },
      { type: 'startAfter', values: [25, 'c'] },
    ]);
    expect(rows.map(row => row.id)).toEqual(['b']);
  });

  it('normalizes paths consistently so writes with empty segments are visible to queries', async () => {
    const adapter = createMemoryAdapter();
    await adapter.createDocument('/users//a/', { name: 'Ada' });
    expect((await adapter.getDocument('users/a')).data()).toEqual({ name: 'Ada' });
    const rows = await adapter.queryCollection('users', []);
    expect(rows.map(r => r.path)).toEqual(['users/a']);
  });

  it('treats plain GeoPoint/DocRef-shaped objects as maps while keeping class instances opaque and preserves user errors in batch.commit()', async () => {
    const geo = { latitude: 10, longitude: 20 };
    const ref = { id: 'r1', path: 'refs/r1' };
    class GeoPoint {
      constructor(readonly latitude: number, readonly longitude: number) {}
      isEqual(other: GeoPoint) { return this.latitude === other.latitude && this.longitude === other.longitude; }
    }
    class DocRef {
      readonly firestore = {};
      constructor(readonly id: string, readonly path: string) {}
    }
    const clsGeo = new GeoPoint(10, 20);
    const clsRef = new DocRef('r1', 'refs/r1');
    const userErr = Object.assign(new Error('increment hook failed'), { code: 'not-found' });
    const adapter = createMemoryAdapter({
      onNonNumericIncrement: () => { throw userErr; },
    });
    await adapter.createDocument('items/a', { loc: geo, ref, clsGeo, clsRef, n: 'legacy' });
    await adapter.updateDocument('items/a', {
      'loc.latitude': 99,
      'ref.id': 'spoof',
      'clsGeo.latitude': 99,
      'clsRef.id': 'spoof',
    });
    const updated = (await adapter.getDocument('items/a')).data();
    expect(updated?.loc).toEqual({ latitude: 99, longitude: 20 });
    expect(updated?.ref).toEqual({ id: 'spoof', path: 'refs/r1' });
    expect(updated?.clsGeo).toEqual({ latitude: 99 });
    expect(updated?.clsRef).toEqual({ id: 'spoof' });

    const batch = adapter.createBatch();
    batch.update('items/a', { n: increment(1) });
    await expect(batch.commit()).rejects.toBe(userErr);
  });

  it('aligns implicit inequality ordering with explicit orderBy(__name__, desc)', async () => {
    const adapter = createMemoryAdapter();
    await adapter.createDocument('users/a', { age: 30 });
    await adapter.createDocument('users/b', { age: 20 });
    await adapter.createDocument('users/c', { age: 25 });

    const rows = await adapter.queryCollection('users', [
      { type: 'where', field: 'age', op: '>', value: 18 },
      { type: 'orderBy', field: '__name__', direction: 'desc' },
      { type: 'startAfter', values: ['c'] },
    ]);
    expect(rows.map(row => row.id)).toEqual(['b', 'a']);
  });
});

describe('Round 3 memory adapter regressions', () => {
  it('treats plain objects with extra keys alongside lat/lng or id/path as normal maps and clones plain DocRefs', async () => {
    const adapter = createMemoryAdapter();
    const place = { latitude: 37.5, longitude: 127, label: 'Seoul', updatedAt: serverTimestamp() };
    const route = { id: 'r2', path: '/about', title: 'About' };
    const pureRef = { id: 'r1', path: 'refs/r1' };
    await adapter.createDocument('items/a', { place, route, pureRef });

    // Mutating caller objects must not corrupt the store.
    route.title = 'MUTATED';
    pureRef.id = 'MUTATED';

    const stored = (await adapter.getDocument('items/a')).data();
    expect(stored?.place).toMatchObject({ latitude: 37.5, longitude: 127, label: 'Seoul' });
    expect((stored?.place as Record<string, unknown>).updatedAt).toBeInstanceOf(MemoryTimestamp);
    expect(stored?.route).toEqual({ id: 'r2', path: '/about', title: 'About' });
    expect(stored?.pureRef).toEqual({ id: 'r1', path: 'refs/r1' });

    // Dot-update into a plain object that happens to contain id/path must preserve sibling keys.
    await adapter.updateDocument('items/a', { 'route.title': 'Updated', 'place.label': 'Busan' });
    const afterUpdate = (await adapter.getDocument('items/a')).data();
    expect(afterUpdate?.route).toEqual({ id: 'r2', path: '/about', title: 'Updated' });
    expect(afterUpdate?.place).toMatchObject({ latitude: 37.5, longitude: 127, label: 'Busan' });

    // Extra fields must participate in comparison/equality.
    await adapter.createDocument('items/b', { place: { latitude: 37.5, longitude: 127, label: 'Incheon' } });
    const busanOnly = await adapter.queryCollection('items', [
      { type: 'where', field: 'place.label', op: '==', value: 'Busan' },
    ]);
    expect(busanOnly.map(r => r.id)).toEqual(['a']);

    // Non-plain GeoPoint / DocRef class instances are still recognized.
    class GeoPoint {
      constructor(readonly latitude: number, readonly longitude: number) {}
      isEqual(other: GeoPoint) { return this.latitude === other.latitude && this.longitude === other.longitude; }
    }
    class DocRef {
      readonly firestore = {};
      constructor(readonly id: string, readonly path: string) {}
    }
    const clsGeo = new GeoPoint(1, 2);
    const clsRef = new DocRef('x1', 'other/x1');
    await adapter.createDocument('items/cls', { g: clsGeo, r: clsRef });
    const clsData = (await adapter.getDocument('items/cls')).data();
    expect(clsData?.g).toBe(clsGeo);
    expect(clsData?.g).toBeInstanceOf(GeoPoint);
    expect((clsData?.g as GeoPoint).isEqual(new GeoPoint(1, 2))).toBe(true);
    expect(clsData?.r).toBe(clsRef);
  });

  it('normalizes circular values to OdmError(internal) on non-transaction writes without stack overflow', async () => {
    const adapter = createMemoryAdapter();
    const circ: Record<string, unknown> = {};
    circ.self = circ;

    await expect(adapter.createDocument('x/1', circ)).rejects.toMatchObject({
      code: 'internal',
      cause: expect.any(RangeError),
    });
    await expect(adapter.setDocument('x/2', circ)).rejects.toMatchObject({
      code: 'internal',
      cause: expect.any(RangeError),
    });
    await adapter.createDocument('x/3', { ok: true });
    await expect(adapter.updateDocument('x/3', { nested: circ })).rejects.toMatchObject({
      code: 'internal',
      cause: expect.any(RangeError),
    });
    const batch = adapter.createBatch();
    batch.set('x/4', { ok: true });
    await expect(adapter.setDocument('x/4', { arr: arrayUnion(circ) })).rejects.toMatchObject({
      code: 'internal',
      cause: expect.any(RangeError),
    });
  });

  it('does not commit write to store when onNonNumericIncrement throws', async () => {
    const hookErr = new Error('hook exploded');
    const adapter = createMemoryAdapter({
      onNonNumericIncrement: () => { throw hookErr; },
    });
    await adapter.createDocument('d/a', { n: 'legacy' });
    await expect(adapter.runTransaction(async tx => {
      tx.update('d/a', { n: increment(1) });
    })).rejects.toBe(hookErr);
    expect((await adapter.getDocument('d/a')).data()).toEqual({ n: 'legacy' });

    const batch = adapter.createBatch();
    batch.update('d/a', { n: increment(2) });
    await expect(batch.commit()).rejects.toBe(hookErr);
    expect((await adapter.getDocument('d/a')).data()).toEqual({ n: 'legacy' });
  });
});

describe('Round 4 memory adapter regressions', () => {
  it('preserves sibling fields on dot-update, deleteField, and merge: true for plain { latitude, longitude } and { id, path } objects', async () => {
    const adapter = createMemoryAdapter();
    await adapter.createDocument('items/p', {
      coords: { latitude: 10, longitude: 20 },
      link: { id: 'l1', path: 'links/l1' },
    });

    await adapter.updateDocument('items/p', { 'coords.latitude': 30, 'link.id': 'l2' });
    expect((await adapter.getDocument('items/p')).data()).toEqual({
      coords: { latitude: 30, longitude: 20 },
      link: { id: 'l2', path: 'links/l1' },
    });

    await adapter.setDocument('items/p', { coords: { latitude: 40 }, link: { path: 'links/l2' } }, { merge: true });
    expect((await adapter.getDocument('items/p')).data()).toEqual({
      coords: { latitude: 40, longitude: 20 },
      link: { id: 'l2', path: 'links/l2' },
    });

    await adapter.updateDocument('items/p', { 'coords.latitude': deleteField(), 'link.id': deleteField() });
    expect((await adapter.getDocument('items/p')).data()).toEqual({
      coords: { longitude: 20 },
      link: { path: 'links/l2' },
    });
  });

  it('preserves GeoPoint class instance prototype and methods on clone/read and ignores deleteField/merge into it', async () => {
    class GeoPoint {
      constructor(readonly latitude: number, readonly longitude: number) {}
      isEqual(other: GeoPoint) { return this.latitude === other.latitude && this.longitude === other.longitude; }
    }
    const adapter = createMemoryAdapter();
    const gp = new GeoPoint(37.5, 127.0);
    await adapter.createDocument('items/gp', { loc: gp });
    const read = (await adapter.getDocument('items/gp')).data()?.loc;
    expect(read).toBe(gp);
    expect(read).toBeInstanceOf(GeoPoint);
    expect((read as GeoPoint).isEqual(new GeoPoint(37.5, 127.0))).toBe(true);

    // deleteField() into a non-plain GeoPoint instance must not mutate or destroy it.
    await adapter.updateDocument('items/gp', { 'loc.latitude': deleteField() });
    expect((await adapter.getDocument('items/gp')).data()?.loc).toBe(gp);
  });

  it('excludes null values on != queries matching Firestore semantics', async () => {
    const adapter = createMemoryAdapter();
    await adapter.createDocument('items/a', { status: 'open' });
    await adapter.createDocument('items/b', { status: 'closed' });
    await adapter.createDocument('items/c', { status: null });
    await adapter.createDocument('items/d', {});

    const notOpen = await adapter.queryCollection('items', [
      { type: 'where', field: 'status', op: '!=', value: 'open' },
    ]);
    expect(notOpen.map(r => r.id)).toEqual(['b']);

    const notNull = await adapter.queryCollection('items', [
      { type: 'where', field: 'status', op: '!=', value: null },
    ]);
    expect(notNull.map(r => r.id).sort()).toEqual(['a', 'b']);
  });
});
