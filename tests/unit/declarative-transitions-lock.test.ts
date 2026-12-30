import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  createMemoryAdapter,
  defineModel,
  DocumentNotFoundError,
  InvalidTransitionError,
  VersionConflictError,
} from '../../src';
import { optimisticLockField } from '../../src/converters/optimistic-lock';
import { parseModelsYaml, YamlModelError } from '../../src/codegen';

describe('declarative state transitions and optimisticLock', () => {
  it('resolves optimisticLockField configurations and rejects unsafe field names', () => {
    expect(optimisticLockField(undefined)).toBeUndefined();
    expect(optimisticLockField(false)).toBeUndefined();
    expect(optimisticLockField(true)).toBe('_rev');
    expect(optimisticLockField({ enabled: false, field: 'version' })).toBeUndefined();
    expect(optimisticLockField({ enabled: true })).toBe('_rev');
    expect(optimisticLockField({ field: 'version' })).toBe('version');
    expect(() => optimisticLockField({ field: '__proto__' })).toThrow('Invalid optimisticLock field name "__proto__"');
    expect(() => optimisticLockField({ field: 'a.b' })).toThrow('Invalid optimisticLock field name "a.b"');
  });

  it('enforces expectedVersion on set, merge, update and throws on missing/unconfigured models', async () => {
    const Plain = defineModel({
      name: 'plain',
      schema: z.object({ title: z.string() }),
    });
    const plainCol = Plain.collection(createMemoryAdapter());
    const plainDoc = await plainCol.create({ title: 'hi' }, 'p1');
    await expect(plainDoc.update({ title: 'bye' }, { expectedVersion: 1 })).rejects.toThrow(
      'expectedVersion requires optimisticLock to be enabled on the model',
    );
    await expect(plainDoc.set({ title: 'bye' }, { expectedVersion: 1 })).rejects.toThrow(
      'expectedVersion requires optimisticLock to be enabled on the model',
    );
    await expect(plainDoc.transition('status', 'paid')).rejects.toBeInstanceOf(InvalidTransitionError);

    const Custom = defineModel({
      name: 'custom_lock',
      optimisticLock: { field: 'ver' },
      transitions: {
        status: { draft: ['live'], live: [] },
      },
      schema: z.object({
        status: z.enum(['draft', 'live']),
        note: z.string().optional(),
        ver: z.number().int().optional(),
      }),
    });
    const col = Custom.collection(createMemoryAdapter());
    await expect(col.doc('missing').update({ note: 'x' }, { expectedVersion: 1 })).rejects.toBeInstanceOf(DocumentNotFoundError);
    await expect(col.doc('missing').set({ status: 'draft' }, { expectedVersion: 1 })).rejects.toBeInstanceOf(DocumentNotFoundError);
    await expect(col.doc('missing').transition('status', 'live')).rejects.toBeInstanceOf(DocumentNotFoundError);

    const doc = await col.create({ status: 'draft' }, 'c1');
    expect((await doc.get())?.ver).toBe(1);
    await expect(doc.set({ status: 'live' }, { expectedVersion: 99 })).rejects.toBeInstanceOf(VersionConflictError);
    await doc.set({ status: 'live' }, { expectedVersion: 1 });
    expect(await doc.get()).toMatchObject({ status: 'live', ver: 2 });
    await expect(doc.merge({ note: 'bad' }, { expectedVersion: 1 })).rejects.toBeInstanceOf(VersionConflictError);
    await doc.merge({ note: 'ok' }, { expectedVersion: 2 });
    expect(await doc.get()).toMatchObject({ status: 'live', note: 'ok', ver: 3 });
  });

  it('enforces state transitions atomically and increments _rev when optimisticLock is enabled', async () => {
    const Order = defineModel({
      name: 'orders',
      optimisticLock: true,
      transitions: {
        status: {
          pending: ['paid', 'cancelled'],
          paid: ['shipped'],
          shipped: [],
          cancelled: [],
        },
      },
      schema: z.object({
        status: z.enum(['pending', 'paid', 'shipped', 'cancelled']),
        _rev: z.number().int().optional(),
      }),
    });

    const col = Order.collection(createMemoryAdapter());
    const doc = await col.create({ status: 'pending' }, 'o1');
    expect((await doc.get())?._rev).toBe(1);

    await doc.transition('status', 'paid');
    expect(await doc.get()).toMatchObject({ status: 'paid', _rev: 2 });

    await expect(doc.transition('status', 'pending')).rejects.toBeInstanceOf(InvalidTransitionError);

    // Optimistic locking conflict check
    await expect(doc.update({ status: 'shipped' }, { expectedVersion: 1 })).rejects.toBeInstanceOf(VersionConflictError);
    await doc.update({ status: 'shipped' }, { expectedVersion: 2 });
    expect(await doc.get()).toMatchObject({ status: 'shipped', _rev: 3 });

    // Plain update auto-increments _rev via increment(1)
    await doc.update({ status: 'shipped' });
    expect((await doc.get())?._rev).toBe(4);
  });

  it('validates YAML enum transitions against declared enum values', () => {
    expect(() => parseModelsYaml(`
models:
  orders:
    fields:
      status:
        type: enum
        values: [draft, done]
        transitions:
          draft: [missing]
`)).toThrow(YamlModelError);
  });
});
