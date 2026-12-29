import { describe, expect, expectTypeOf, it } from 'vitest';
import { arrayUnion, createMemoryAdapter, deleteField, increment, serverTimestamp } from '../../src/index';
import type { SelectResult } from '../../src/index';
import { projectFields } from '../../src/types/object-path';

describe('r8 projectFields parent+child', () => {
  it('is safe for frozen and does not mutate originals', () => {
    const data = Object.freeze({ a: Object.freeze({ b: 1, c: 2 }) });
    expect(projectFields(data, ['a', 'a.b'])).toEqual({ a: { b: 1, c: 2 } });
    expect(projectFields(data, ['a', 'a.b.c'])).toEqual({ a: { b: 1, c: 2 } });
    expect(projectFields(data, ['a.b', 'a'])).toEqual({ a: { b: 1, c: 2 } });
    expect(projectFields(data, ['a.b'])).toEqual({ a: { b: 1 } });
    expect(data).toEqual({ a: { b: 1, c: 2 } });
  });
});

describe('r8 MemoryAdapter sentinels in arrays', () => {
  it('rejects plain-array sentinels', async () => {
    const adapter = createMemoryAdapter();
    await expect(adapter.createDocument('c/1', { v: [serverTimestamp(), increment(1), deleteField()] } as never))
      .rejects.toMatchObject({ code: 'invalid-argument' });
    await expect(adapter.createDocument('c/2', { v: [{ x: [increment(1)] }] } as never))
      .rejects.toMatchObject({ code: 'invalid-argument' });
    await expect(adapter.createDocument('c/3', { v: [1, 2], u: arrayUnion(1) } as never)).resolves.not.toThrow();
  });
  it('handles shared DAGs quickly', async () => {
    let node: unknown = { leaf: 1 };
    for (let i = 0; i < 16; i++) node = { l: node, r: node };
    const adapter = createMemoryAdapter();
    await expect(adapter.createDocument('c/dag', { v: [node] } as never)).resolves.not.toThrow();
    await expect(adapter.createDocument('c/dag2', { v: arrayUnion(node) } as never)).resolves.not.toThrow();
  }, 5000);
});

describe('r8 SelectResult unions', () => {
  it('distributes over nested union objects', () => {
    type R = SelectResult<{ id: string; p: { a: number } | { b: string } }, 'p.a'>;
    expectTypeOf<R['id']>().toEqualTypeOf<string>();
    expectTypeOf<R['p']>().toEqualTypeOf<{ a: number } | undefined>();
    type O = SelectResult<{ id: string; p?: { a: number } | { b: string } }, 'p.a'>;
    expectTypeOf<O>().toHaveProperty('p');
    expectTypeOf<O['p']>().toEqualTypeOf<{ a: number } | undefined>();
  });
});
