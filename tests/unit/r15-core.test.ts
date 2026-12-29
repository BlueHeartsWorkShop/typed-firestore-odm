import { describe, expect, expectTypeOf, it } from 'vitest';
import { z } from 'zod/v4';
import { createMemoryAdapter } from '../../src/adapters/memory';
import type { OdmOperationEvent } from '../../src/adapters/types';
import { defineModel } from '../../src/index';
import type { SelectResult } from '../../src/index';

describe('r15 core fixes', () => {
  describe('P1-1: SelectResult respects injectId: false', () => {
    it('omits id when TInjectId is false and id is not selected, while preserving backward compatibility', () => {
      type Item = { id: string; title: string; count: number };

      expectTypeOf<SelectResult<Item, 'title'>>().toEqualTypeOf<{ id: string; title: string }>();
      expectTypeOf<SelectResult<Item, 'title', true>>().toEqualTypeOf<{ id: string; title: string }>();
      expectTypeOf<SelectResult<Item, 'title', undefined>>().toEqualTypeOf<{ id: string; title: string }>();
      expectTypeOf<SelectResult<Item, 'title', boolean>>().toEqualTypeOf<{ id: string; title: string }>();
      expectTypeOf<SelectResult<Item, 'title', false>>().toEqualTypeOf<{ title: string }>();
      expectTypeOf<SelectResult<Item, 'id' | 'title', false>>().toEqualTypeOf<{ id: string; title: string }>();

      type Union = { id: string; a: number } | { id: string; b: string };
      expectTypeOf<SelectResult<Union, 'a', false>>().toEqualTypeOf<{ a: number } | {}>();
      expectTypeOf<SelectResult<Union, 'a', true>>().toEqualTypeOf<{ id: string; a: number } | { id: string }>();
    });

    it('matches type and runtime across Collection, CollectionGroup, ArchiveCollection, and TypedQuery', async () => {
      const adapter = createMemoryAdapter();

      const NoIdItem = defineModel({
        name: 'r15_items',
        schema: z.object({ id: z.string(), title: z.string(), count: z.number() }),
        injectId: false,
      });

      const col = NoIdItem.collection(adapter);
      const group = NoIdItem.collectionGroup(adapter);
      const archive = NoIdItem.archiveCollection(adapter);

      const doc = col.doc('doc-1');
      await doc.create({ id: 'schema-id-1', title: 'Widget', count: 3 });

      const colSelected = await col.select('title').get();
      expectTypeOf(colSelected).toEqualTypeOf<readonly { title: string }[]>();
      expect(colSelected).toEqual([{ title: 'Widget' }]);
      expect('id' in colSelected[0]!).toBe(false);

      const colWithExplicitId = await col.select('id', 'title').get();
      expectTypeOf(colWithExplicitId).toEqualTypeOf<readonly { id: string; title: string }[]>();
      expect(colWithExplicitId).toEqual([{ id: 'schema-id-1', title: 'Widget' }]);

      const colQuerySpec = await col.query({ select: ['title'] }).get();
      expectTypeOf(colQuerySpec).toEqualTypeOf<readonly { title: string }[]>();
      expect(colQuerySpec).toEqual([{ title: 'Widget' }]);

      const colFind = await col.find({ select: ['title'] });
      expectTypeOf(colFind).toEqualTypeOf<readonly { title: string }[]>();
      expect(colFind).toEqual([{ title: 'Widget' }]);

      const colFindOne = await col.findOne({ select: ['title'] });
      expectTypeOf(colFindOne).toEqualTypeOf<{ title: string } | undefined>();
      expect(colFindOne).toEqual({ title: 'Widget' });

      const colApply = await col.query().apply({ select: ['title'] }).get();
      expectTypeOf(colApply).toEqualTypeOf<readonly { title: string }[]>();
      expect(colApply).toEqual([{ title: 'Widget' }]);

      const groupSelected = await group.select('title').get();
      expectTypeOf(groupSelected).toEqualTypeOf<readonly { title: string }[]>();
      expect(groupSelected).toEqual([{ title: 'Widget' }]);

      const groupQuerySpec = await group.query({ select: ['title'] }).get();
      expectTypeOf(groupQuerySpec).toEqualTypeOf<readonly { title: string }[]>();
      expect(groupQuerySpec).toEqual([{ title: 'Widget' }]);

      const groupFind = await group.find({ select: ['title'] });
      expectTypeOf(groupFind).toEqualTypeOf<readonly { title: string }[]>();
      expect(groupFind).toEqual([{ title: 'Widget' }]);

      const groupFindOne = await group.findOne({ select: ['title'] });
      expectTypeOf(groupFindOne).toEqualTypeOf<{ title: string } | undefined>();
      expect(groupFindOne).toEqual({ title: 'Widget' });

      await archive.archiveDocument(doc);

      const archSelected = await archive.select('title').get();
      expectTypeOf(archSelected).toEqualTypeOf<readonly { title: string }[]>();
      expect(archSelected).toEqual([{ title: 'Widget' }]);
      expect('id' in archSelected[0]!).toBe(false);

      const archWithExplicitId = await archive.select('id', 'title').get();
      expectTypeOf(archWithExplicitId).toEqualTypeOf<readonly { id: string; title: string }[]>();
      expect(archWithExplicitId).toEqual([{ id: 'schema-id-1', title: 'Widget' }]);

      const archQuerySpec = await archive.query({ select: ['title'] }).get();
      expectTypeOf(archQuerySpec).toEqualTypeOf<readonly { title: string }[]>();
      expect(archQuerySpec).toEqual([{ title: 'Widget' }]);

      const archQueryRaw = await archive.query({ select: ['title'] }).getRaw();
      expectTypeOf(archQueryRaw).toEqualTypeOf<readonly { title: string }[]>();
      expect(archQueryRaw).toEqual([{ title: 'Widget' }]);

      const archFind = await archive.find({ select: ['title'] });
      expectTypeOf(archFind).toEqualTypeOf<readonly { title: string }[]>();
      expect(archFind).toEqual([{ title: 'Widget' }]);

      const archFindOne = await archive.findOne({ select: ['title'] });
      expectTypeOf(archFindOne).toEqualTypeOf<{ title: string } | undefined>();
      expect(archFindOne).toEqual({ title: 'Widget' });

      // Default (injectId: true) models still preserve id on select().
      const WithIdItem = defineModel({
        name: 'r15_items_with_id',
        schema: z.object({ id: z.string().optional(), title: z.string(), count: z.number() }),
      });
      const withIdCol = WithIdItem.collection(adapter);
      const withIdDoc = withIdCol.doc('doc-2');
      await withIdDoc.create({ title: 'Gadget', count: 1 });

      const withIdSelected = await withIdCol.select('title').get();
      expectTypeOf(withIdSelected).toEqualTypeOf<readonly { readonly id: string; title: string }[]>();
      expect(withIdSelected).toEqual([{ id: 'doc-2', title: 'Gadget' }]);

      const withIdArchive = WithIdItem.archiveCollection(adapter);
      await withIdArchive.archiveDocument(withIdDoc);
      const withIdArchSelected = await withIdArchive.select('title').get();
      expectTypeOf(withIdArchSelected).toEqualTypeOf<readonly { readonly id: string; title: string }[]>();
      expect(withIdArchSelected).toEqual([{ id: 'doc-2', title: 'Gadget' }]);
    });
  });

  describe('P2-3: MemoryAdapter normalizes path for observer on queryCollection/aggregateCollection', () => {
    it('reports normalized paths matching single-document CRUD operations', async () => {
      const events: OdmOperationEvent[] = [];
      const adapter = createMemoryAdapter({
        observer: { onOperation: event => events.push(event) },
      });

      await adapter.setDocument('/users/u1/', { age: 20 });
      await adapter.getDocument('/users/u1/');
      await adapter.queryCollection('/users/', []);
      await adapter.queryCollection('users//', []);
      await adapter.aggregateCollection('/users/', { total: { type: 'count' } }, []);

      await adapter.setDocument('/users/u1/posts/p1/', { score: 10 });
      await adapter.queryCollection('/users/u1/posts/', []);
      await adapter.aggregateCollection('/users/u1/posts/', { total: { type: 'count' } }, []);

      expect(events.map(e => [e.operation, e.path])).toEqual([
        ['setDocument', 'users/u1'],
        ['getDocument', 'users/u1'],
        ['queryCollection', 'users'],
        ['queryCollection', 'users'],
        ['aggregateCollection', 'users'],
        ['setDocument', 'users/u1/posts/p1'],
        ['queryCollection', 'users/u1/posts'],
        ['aggregateCollection', 'users/u1/posts'],
      ]);
    });
  });
});
