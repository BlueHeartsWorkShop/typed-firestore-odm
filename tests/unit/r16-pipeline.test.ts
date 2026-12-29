import { describe, expect, it } from 'vitest';
import { z } from 'zod/v4';
import { createConverterPipeline } from '../../src/converters/pipeline';
import { SchemaValidationError } from '../../src/schema/standard-schema';

const setContext = { id: 'doc-1', path: 'items/doc-1', parentId: undefined, mode: 'set' as const };
const readContext = { id: 'doc-1', path: 'items/doc-1', parentId: undefined };

describe('r16 pipeline fixes', () => {
  describe('P1-1: int32/uint32 are not general type mismatches', () => {
    for (const [name, make, bad] of [
      ['int32', () => z.int32(), '1.5'],
      ['uint32', () => z.uint32(), '1.5'],
      ['int', () => z.int(), '1.5'],
    ] as const) {
      it(`keeps ${name} violation after child coerces string to float`, () => {
        const p = createConverterPipeline({
          timestamps: false,
          fieldSchemas: { doc: z.object({ count: make() }), 'doc.count': z.coerce.number() },
        });
        expect(() => p.toFirestoreSet({ doc: { count: bad } }, setContext, { merge: true }))
          .toThrow(SchemaValidationError);
        expect(p.toFirestoreSet({ doc: { count: '15' } }, setContext, { merge: true }))
          .toEqual({ doc: { count: 15 } });
      });
    }
  });

  describe('P1-2: intersection strip with versionOverride and union members', () => {
    const mk = (schema: z.ZodType) =>
      createConverterPipeline({
        timestamps: false,
        injectId: false,
        schemas: { base: schema },
        schemaVersion: 2,
        onFutureVersion: 'passthrough',
      } as never);
    const read = (schema: z.ZodType, data: Record<string, unknown>) =>
      mk(schema).fromFirestoreGet(data as never, readContext as never) as Record<string, unknown>;

    it('passes versionOverride through intersection members (discriminator = version field)', () => {
      const schema = z.intersection(
        z.strictObject({ a: z.string() }).extend({ schemaVersion: z.number() }),
        z.discriminatedUnion('schemaVersion', [
          z.strictObject({ schemaVersion: z.literal(1), old: z.string() }),
          z.strictObject({ schemaVersion: z.literal(2), cur: z.string() }),
        ]),
      );
      const out = read(schema, { schemaVersion: 3, a: 'x', cur: 'c', future: true });
      expect(out).toMatchObject({ a: 'x', cur: 'c' });
      expect(out).toHaveProperty('future', true); // restored as passthrough future field
      expect(out).not.toHaveProperty('old');
    });

    it('strictObject & discriminatedUnion: keeps keys of all members, strips unknown', () => {
      const schema = z.intersection(
        z.strictObject({ a: z.string(), schemaVersion: z.number() }).partial({ schemaVersion: true }),
        z.discriminatedUnion('kind', [
          z.strictObject({ kind: z.literal('x'), x: z.number(), schemaVersion: z.number().optional() }),
          z.strictObject({ kind: z.literal('y'), y: z.number(), schemaVersion: z.number().optional() }),
        ]),
      );
      const out = read(schema, { schemaVersion: 3, a: 's', kind: 'y', y: 2, futureField: 1 });
      expect(out).toMatchObject({ a: 's', kind: 'y', y: 2 });
      expect(out).toHaveProperty('futureField', 1); // stripped for validation, restored as passthrough
    });

    it('discriminatedUnion & discriminatedUnion: preserves both sides, strips unknown', () => {
      const schema = z.intersection(
        z.discriminatedUnion('kind', [
          z.strictObject({ kind: z.literal('x'), x: z.number(), schemaVersion: z.number().optional() }),
          z.strictObject({ kind: z.literal('y'), y: z.number(), schemaVersion: z.number().optional() }),
        ]),
        z.discriminatedUnion('mode', [
          z.strictObject({ mode: z.literal('p'), p: z.string(), schemaVersion: z.number().optional() }),
          z.strictObject({ mode: z.literal('q'), q: z.string(), schemaVersion: z.number().optional() }),
        ]),
      );
      const out = read(schema, { schemaVersion: 3, kind: 'x', x: 1, mode: 'q', q: 'z', futureField: 1 });
      expect(out).toMatchObject({ kind: 'x', x: 1, mode: 'q', q: 'z' });
      expect(out).toHaveProperty('futureField', 1); // stripped for validation, restored as passthrough
    });

    it('does not strip keys when a non-strict member is present', () => {
      const schema = z.intersection(
        z.object({ a: z.string(), schemaVersion: z.number().optional() }),
        z.discriminatedUnion('kind', [
          z.strictObject({ kind: z.literal('x'), schemaVersion: z.number().optional() }),
        ]),
      );
      const out = read(schema, { schemaVersion: 3, a: 's', kind: 'x' });
      expect(out).toMatchObject({ a: 's', kind: 'x' });
    });
  });
});

describe('r17: versionOverride does not leak into nested child schemas', () => {
  it('resolves nested discriminatedUnion by its own version', () => {
    const schema = z.intersection(
      z.object({ version: z.number() }).passthrough(),
      z.object({
        child: z.discriminatedUnion('version', [
          z.strictObject({ version: z.literal(1), a: z.string() }),
          z.strictObject({ version: z.literal(2), b: z.string() }),
        ]),
      }),
    );
    const p = createConverterPipeline({
      timestamps: false,
      injectId: false,
      schemas: { base: schema },
      schemaVersion: 1,
      versionField: 'version',
      onFutureVersion: 'passthrough',
    } as never);
    const out = p.fromFirestoreGet(
      { version: 5, child: { version: 2, b: 'x', future: 1 } } as never,
      readContext as never,
    ) as Record<string, any>;
    expect(out.child.b).toBe('x');
    expect(out.child.version).toBe(2); // future key is stripped for validation, restored by passthrough
  });
});

