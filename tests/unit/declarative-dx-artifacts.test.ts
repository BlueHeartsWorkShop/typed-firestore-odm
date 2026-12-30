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
});
