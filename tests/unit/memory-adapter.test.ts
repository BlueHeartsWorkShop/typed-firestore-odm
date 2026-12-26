import { describe, expect, it } from 'vitest';
import {
  arrayRemove, arrayUnion, createMemoryAdapter, deleteField, increment, MemoryTimestamp, serverTimestamp,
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
