import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createMemoryAdapter, defineSchema } from '../../src';
import {
  generateJsonSchemaFromYaml,
  generateOpenApiFromYaml,
  introspectDocuments,
  parseModelsYaml,
} from '../../src/codegen';

describe('declarative DX polish: defineSchema, .store(), JSON Schema, OpenAPI, introspect', () => {
  it('supports .store() shorthand on Document, Collection, Query, and CollectionGroup', async () => {
    const models = defineSchema({
      items: {
        schema: z.object({ title: z.string(), done: z.boolean() }),
      },
    });
    const adapter = createMemoryAdapter();
    const col = models.items.collection(adapter);
    const doc = await col.create({ title: 'Ship', done: false }, 'i1');

    const docStore = doc.store();
    const docUnsub = docStore.subscribe(() => {});
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(docStore.getSnapshot().data?.title).toBe('Ship');
    docUnsub();
    docStore.dispose();

    const queryStore = col.where('done', '==', false).store();
    const queryUnsub = queryStore.subscribe(() => {});
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(queryStore.getSnapshot().data).toHaveLength(1);
    queryUnsub();
    queryStore.dispose();

    const colStore = col.store();
    const colUnsub = colStore.subscribe(() => {});
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(colStore.getSnapshot().data).toHaveLength(1);
    colUnsub();
    colStore.dispose();

    const groupStore = models.items.collectionGroup(adapter).store();
    const groupUnsub = groupStore.subscribe(() => {});
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(groupStore.getSnapshot().data).toHaveLength(1);
    groupUnsub();
    groupStore.dispose();
  });

  it('generates valid JSON Schema Draft 2020-12 and OpenAPI 3.1 documents', () => {
    const yaml = `
models:
  users:
    fields:
      email: string(email)
      age: { type: int, min: 0, optional: true }
      embedding: vector(4)
`;
    const jsonSchema = JSON.parse(generateJsonSchemaFromYaml(yaml, { title: 'Test' }));
    expect(jsonSchema.$schema).toBe('https://json-schema.org/draft/2020-12/schema');
    expect(jsonSchema.$defs.users.properties.email).toEqual({ type: 'string', format: 'email' });
    expect(jsonSchema.$defs.users.properties.embedding).toMatchObject({ type: 'array', minItems: 4, maxItems: 4 });
    expect(jsonSchema.$defs.users.required).toEqual(['id', 'email', 'embedding']);

    const openapi = JSON.parse(generateOpenApiFromYaml(yaml, { title: 'My API', version: '2.0.0' }));
    expect(openapi.openapi).toBe('3.1.0');
    expect(openapi.info.title).toBe('My API');
    expect(openapi.components.schemas.users.properties.age).toEqual({ type: 'integer', minimum: 0 });
  });

  it('introspects sample documents into valid parseable models.yaml', () => {
    const yaml = introspectDocuments({
      users: [
        { id: 'u1', email: 'a@example.com', age: 30, active: true, profile: { city: 'Seoul' } },
        { id: 'u2', email: 'b@example.com', age: 25, active: false, nickname: null, profile: { city: 'Tokyo' } },
      ],
    });
    const parsed = parseModelsYaml(yaml);
    expect(parsed.models.users!.fields.email).toMatchObject({ kind: 'string', format: 'email' });
    expect(parsed.models.users!.fields.age).toMatchObject({ kind: 'int' });
    expect(parsed.models.users!.fields.nickname).toMatchObject({ nullable: true, optional: true });
    expect(parsed.models.users!.fields.profile).toMatchObject({ kind: 'object' });
  });

  it('maps every field kind, constraint, nullable, union, and subcollection to JSON Schema and OpenAPI', () => {
    const fullYaml = `
models:
  accounts:
    injectId: false
    fields:
      email: string(email)
      uid: string(uuid)
      website: string(url)
      bio: { type: string, min: 2, max: 100, pattern: "^[a-z]+$", nullable: true }
      score: { type: number, min: 0.5, max: 9.5 }
      rank: { type: int, min: 1, max: 10, default: 1 }
      active: boolean
      createdAt: timestamp
      dueDate: date
      meta: { type: unknown, nullable: true }
      owner: ref(accounts)
      role: { type: enum, values: [admin, member], nullable: true }
      tags: { type: array, item: string, min: 1, max: 5, nullable: true }
      attrs: { type: record, value: number }
      profile:
        type: object
        fields:
          displayName: string
      event:
        type: union
        discriminator: kind
        nullable: true
        variants:
          click: { x: int }
          view: { path: string }
    subcollections:
      sessions:
        fields:
          token: string
`;
    const jsonSchema = JSON.parse(generateJsonSchemaFromYaml(fullYaml));
    const acct = jsonSchema.$defs.accounts;
    expect(acct.properties.id).toBeUndefined();
    expect(acct.properties.email).toEqual({ type: 'string', format: 'email' });
    expect(acct.properties.uid).toEqual({ type: 'string', format: 'uuid' });
    expect(acct.properties.website).toEqual({ type: 'string', format: 'uri' });
    expect(acct.properties.bio).toEqual({
      type: ['string', 'null'],
      minLength: 2,
      maxLength: 100,
      pattern: '^[a-z]+$',
    });
    expect(acct.properties.score).toEqual({ type: 'number', minimum: 0.5, maximum: 9.5 });
    expect(acct.properties.rank).toEqual({ type: 'integer', minimum: 1, maximum: 10, default: 1 });
    expect(acct.required).not.toContain('rank');
    expect(acct.properties.active).toEqual({ type: 'boolean' });
    expect(acct.properties.createdAt).toEqual({ type: 'string', format: 'date-time' });
    expect(acct.properties.dueDate).toEqual({ type: 'string', format: 'date-time' });
    expect(acct.properties.meta).toEqual({});
    expect(acct.properties.owner).toMatchObject({ type: 'string', minLength: 1 });
    expect(acct.properties.role).toEqual({ type: ['string', 'null'], enum: ['admin', 'member', null] });
    expect(acct.properties.tags).toEqual({ type: ['array', 'null'], items: { type: 'string' }, minItems: 1, maxItems: 5 });
    expect(acct.properties.attrs).toEqual({ type: 'object', additionalProperties: { type: 'number' } });
    expect(acct.properties.profile.properties.displayName).toEqual({ type: 'string' });
    expect(acct.properties.event.anyOf).toHaveLength(2);
    expect(acct.properties.event.anyOf[0].oneOf).toHaveLength(2);
    expect(acct.properties.event.anyOf[1]).toEqual({ type: 'null' });
    expect(jsonSchema.$defs.accounts_sessions.properties.token).toEqual({ type: 'string' });

    const openApi = JSON.parse(generateOpenApiFromYaml(fullYaml, { description: 'My API' }));
    expect(openApi.info.description).toBe('My API');
    expect(openApi.info.title).toBe('Firestore ODM API');
    expect(openApi.info.version).toBe('1.0.0');
    expect(openApi.components.schemas.accounts_sessions).toBeDefined();
  });

  it('infers diverse scalar, vector, array, nested, optional, nullable, and edge types via introspectDocuments', () => {
    const yaml = introspectDocuments({
      empty: [],
      'true': [{ 'weird key': 'ok', __proto__: { bad: 1 } } as any],
      items: [
        {
          id: 'doc1',
          email: 'ada@example.com',
          uid: '123e4567-e89b-42d3-a456-426614174000',
          url: 'https://example.com/path',
          httpUrl: 'http://example.com/a',
          notEmail: 'prefix a@b.co suffix',
          notIso: 'prefix 2026-12-30 suffix',
          notUuid: 'prefix 123e4567-e89b-42d3-a456-426614174000 suffix',
          iso: '2026-12-30T10:00:00Z',
          jsDate: new Date('2026-12-30T00:00:00Z'),
          fsTs: { seconds: 100, nanoseconds: 0 },
          notTs: { seconds: 100, nanoseconds: 'bad' },
          num: 1,
          mixedNum: 2,
          vec: [1, 2, 3, 4, 5, 6, 7, 8],
          tooBigVec: Array.from({ length: 2049 }, (_, i) => i),
          shortNums: [1, 2],
          sevenNums: [1, 2, 3, 4, 5, 6, 7],
          tags: ['a', 'b'],
          mixedArr: ['a', 1],
          obj: { nested: 'x' },
          optObj: { flag: true },
          mixed: 'str',
          alwaysNull: null,
          sym: Symbol('x') as any,
        },
        {
          email: 'grace@example.com',
          uid: '123e4567-e89b-42d3-a456-426614174001',
          url: 'https://example.org',
          httpUrl: 'http://example.org/b',
          notEmail: 'plain text',
          notIso: 'plain text',
          notUuid: 'plain text',
          iso: '2026-12-31T10:00:00Z',
          jsDate: new Date('2026-12-31T00:00:00Z'),
          fsTs: { seconds: 200, nanoseconds: 50 },
          notTs: { seconds: 200, nanoseconds: 'bad' },
          num: 2,
          mixedNum: 2.5,
          vec: [8, 7, 6, 5, 4, 3, 2, 1],
          tooBigVec: Array.from({ length: 2049 }, (_, i) => i),
          shortNums: [1, 2, 3],
          sevenNums: [1, 2, 3, 4, 5, 6, 7],
          tags: ['c'],
          mixedArr: [true],
          obj: { nested: 'y' },
          mixed: 123,
          alwaysNull: null,
          sym: undefined,
        },
      ],
    });
    expect(yaml).toContain('# No sample documents provided');
    expect(yaml).toContain('"true":');
    expect(yaml).toContain('"weird key": string');
    expect(yaml).toContain('email: string(email)');
    expect(yaml).toContain('uid: string(uuid)');
    expect(yaml).toContain('url: string(url)');
    expect(yaml).toContain('httpUrl: string(url)');
    expect(yaml).toContain('notEmail: string');
    expect(yaml).toContain('notIso: string');
    expect(yaml).toContain('notUuid: string');
    expect(yaml).toContain('iso: timestamp');
    expect(yaml).toContain('jsDate: timestamp');
    expect(yaml).toContain('fsTs: timestamp');
    expect(yaml).toContain('notTs:\n        seconds: int\n        nanoseconds: string');
    expect(yaml).toContain('num: int');
    expect(yaml).toContain('mixedNum: number');
    expect(yaml).toContain('vec: vector(8)');
    expect(yaml).toContain('tooBigVec: number[]');
    expect(yaml).toContain('shortNums: number[]');
    expect(yaml).toContain('sevenNums: number[]');
    expect(yaml).toContain('tags: string[]');
    expect(yaml).toContain('mixedArr: unknown[]');
    expect(yaml).toContain('mixed: unknown');
    expect(yaml).toContain('alwaysNull: unknown | null');
    expect(yaml).toContain('optObj:');
    expect(yaml).toContain('type: object');
    expect(yaml).toContain('optional: true');
    expect(yaml).not.toContain('__proto__');
  });

  it('infers ISO_DATE_RE, UUID_RE, URL_RE, array branches, vector boundaries, undefined, reserved keys, PROTO_KEYS, and object nullability', () => {
    const protoCollection = Object.create(null) as Record<string, readonly Readonly<Record<string, unknown>>[]>;
    const protoDoc = Object.create(null) as Record<string, unknown>;
    const ctorKey = 'constructor';
    const protoKey = 'prototype';
    protoDoc[ctorKey] = 'bad';
    protoDoc[protoKey] = 'bad';
    protoDoc.ok = 'good';
    protoCollection[ctorKey] = [protoDoc];
    protoCollection[protoKey] = [protoDoc];
    protoCollection.valid = [protoDoc];

    const protoYaml = introspectDocuments(protoCollection);
    expect(protoYaml).not.toContain('constructor:');
    expect(protoYaml).not.toContain('prototype:');
    expect(protoYaml).toContain('  valid:\n    fields:\n      ok: string');

    const yaml = introspectDocuments({
      cases: [
        {
          dateOnly: '2026-12-31',
          spaceSeparated: '2026-12-31 10:20:30',
          fractionalPlus: '2026-12-31T10:20:30.123+09:00',
          fractionalMinus: '2026-12-31T10:20:30-0500',
          upperUuid: '123E4567-E89B-42D3-A456-426614174000',
          invalidVersionUuid: '12345678-1234-9234-8234-123456789012',
          upperUrl: 'HTTPS://EXAMPLE.COM',
          ftpUrl: 'ftp://example.com',
          emptyArr: [],
          oneNaN: [1, Number.NaN],
          oneInf: [1, Number.POSITIVE_INFINITY],
          objInArr: [{ a: 1 }],
          arrOfArr: [['a']],
          numArr2D: [[1, 2], [3, 4]],
          alphaNull: ['a', null],
          vec2048: Array.from({ length: 2048 }, (_, i) => i),
          mismatchedVec: [1, 2, 3, 4, 5, 6, 7, 8],
          badSecs: { seconds: 'bad', nanoseconds: 0 },
          alwaysUndef: undefined,
          TRUE: 'v',
          False: 'v',
          NULL: 'v',
          yes: 'v',
          no: 'v',
          on: 'v',
          off: 'v',
          '1abc': 'v',
          'my_field-1': 'v',
          reqNullableObj: { a: 1 },
          optNullableObj: { b: 2 },
        },
        {
          dateOnly: '2026-01-01',
          spaceSeparated: '2026-01-01 00:00:00',
          fractionalPlus: '2026-01-01T00:00:00.5+00:00',
          fractionalMinus: '2026-01-01T00:00:00-0400',
          upperUuid: 'ABCDEF12-3456-4789-ABCD-EF1234567890',
          invalidVersionUuid: '12345678-1234-9234-8234-123456789013',
          upperUrl: 'HTTP://EXAMPLE.ORG',
          ftpUrl: 'ftp://example.org',
          emptyArr: [],
          oneNaN: [2, Number.NaN],
          oneInf: [2, Number.NEGATIVE_INFINITY],
          objInArr: [{ a: 2 }],
          arrOfArr: [['b']],
          numArr2D: [[5, 6]],
          alphaNull: ['b'],
          vec2048: Array.from({ length: 2048 }, (_, i) => i + 1),
          mismatchedVec: [1, 2, 3, 4, 5, 6, 7, 8, 9],
          badSecs: { seconds: 'still-bad', nanoseconds: 1 },
          alwaysUndef: undefined,
          TRUE: 'v2',
          False: 'v2',
          NULL: 'v2',
          yes: 'v2',
          no: 'v2',
          on: 'v2',
          off: 'v2',
          '1abc': 'v2',
          'my_field-1': 'v2',
          reqNullableObj: null,
        },
        {
          dateOnly: '2026-01-02',
          spaceSeparated: '2026-01-02 00:00:00',
          fractionalPlus: '2026-01-02T00:00:00.5+00:00',
          fractionalMinus: '2026-01-02T00:00:00-0400',
          upperUuid: 'ABCDEF12-3456-4789-ABCD-EF1234567891',
          invalidVersionUuid: '12345678-1234-9234-8234-123456789014',
          upperUrl: 'HTTP://EXAMPLE.NET',
          ftpUrl: 'ftp://example.net',
          emptyArr: [],
          oneNaN: [3, Number.NaN],
          oneInf: [3, Number.POSITIVE_INFINITY],
          objInArr: [{ a: 3 }],
          arrOfArr: [['c']],
          numArr2D: [[7, 8]],
          alphaNull: ['c'],
          vec2048: Array.from({ length: 2048 }, (_, i) => i + 2),
          mismatchedVec: [1, 2, 3, 4, 5, 6, 7, 8],
          badSecs: { seconds: 'nope', nanoseconds: 2 },
          alwaysUndef: undefined,
          TRUE: 'v3',
          False: 'v3',
          NULL: 'v3',
          yes: 'v3',
          no: 'v3',
          on: 'v3',
          off: 'v3',
          '1abc': 'v3',
          'my_field-1': 'v3',
          reqNullableObj: { a: 3 },
          optNullableObj: null,
        },
      ],
    });

    expect(yaml).toContain('dateOnly: timestamp');
    expect(yaml).toContain('spaceSeparated: timestamp');
    expect(yaml).toContain('fractionalPlus: timestamp');
    expect(yaml).toContain('fractionalMinus: timestamp');
    expect(yaml).toContain('upperUuid: string(uuid)');
    expect(yaml).toContain('invalidVersionUuid: string');
    expect(yaml).toContain('upperUrl: string(url)');
    expect(yaml).toContain('ftpUrl: string');
    expect(yaml).toContain('emptyArr: unknown[]');
    expect(yaml).toContain('oneNaN: unknown[]');
    expect(yaml).toContain('oneInf: unknown[]');
    expect(yaml).toContain('objInArr: unknown[]');
    expect(yaml).toContain('arrOfArr: unknown[]');
    expect(yaml).toContain('numArr2D: number[][]');
    expect(yaml).toContain('alphaNull: string[]');
    expect(yaml).toContain('vec2048: vector(2048)');
    expect(yaml).toContain('mismatchedVec: number[]');
    expect(yaml).toContain('badSecs:\n        seconds: string\n        nanoseconds: int');
    expect(yaml).toContain('alwaysUndef: unknown?');
    for (const key of ['TRUE', 'False', 'NULL', 'yes', 'no', 'on', 'off', '1abc']) {
      expect(yaml).toContain(`      "${key}": string`);
    }
    expect(yaml).toContain('      my_field-1: string');
    expect(yaml).not.toContain('"my_field-1"');
    expect(yaml).toContain('      reqNullableObj:\n        type: object\n        nullable: true\n        fields:\n          a: int');
    expect(yaml).toContain('      optNullableObj:\n        type: object\n        optional: true\n        nullable: true\n        fields:\n          b: int');
  });
});
