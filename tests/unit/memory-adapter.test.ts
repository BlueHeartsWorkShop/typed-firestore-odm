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
    })).rejects.toThrow('does not exist');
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
