import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createMemoryAdapter } from '../../src/adapters/memory';
import { generateTypeScript, parseModelsYaml } from '../../src/codegen';
import { deleteField, increment, serverTimestamp } from '../../src/types/firestore';
import {
  YamlModelError,
  buildModelsFromYaml,
  compileFieldSchema,
  defineDatabaseFromYaml,
  loadDatabaseFromFile,
  seedDatabase,
} from '../../src/yaml';

const validate = (schema: ReturnType<typeof compileFieldSchema>, value: unknown) =>
  schema['~standard'].validate(value) as { value?: unknown; issues?: readonly { message: string; path?: readonly unknown[] }[] };

const USERS = `
users:
  fields:
    name: { type: string, min: 2, max: 20, trim: true }
    email: { type: string, format: email, lowercase: true, trim: true }
    age: { type: int, min: 0, max: 150, optional: true }
    role: enum(admin, member) = member
    tags: string[] = []
`;

describe('runtime field compiler', () => {
  it.each([
    ['{ type: string, immutable: true }', 'ambiguous excluded path'],
    ['string', 'duplicate fieldSchemas path'],
  ])('shares fieldSchemas collision checks with code generation for %s', (nested, message) => {
    const yaml = `
docs:
  validateOnUpdate: true
  fields:
    a:
      b: ${nested}
    'a.b': string
`;
    const expected = `${message} "a.b"`;
    expect(() => generateTypeScript(parseModelsYaml(yaml))).toThrow(expected);
    expect(() => buildModelsFromYaml(yaml)).toThrow(expected);
  });

  it('string transforms, bounds, format and pattern', () => {
    const s = compileFieldSchema({ kind: 'string', trim: true, lowercase: true, format: 'email', max: 20 });
    expect(validate(s, '  A@B.CO ').value).toBe('a@b.co');
    expect(validate(s, 'nope').issues).toHaveLength(1);
    expect(validate(s, 5).issues).toHaveLength(1);
    const p = compileFieldSchema({ kind: 'string', pattern: '^[a-z]+$', min: 2 });
    expect(validate(p, 'abc').value).toBe('abc');
    expect(validate(p, 'A').issues!.length).toBe(2);
    expect(validate(compileFieldSchema({ kind: 'string', format: 'uuid' }), 'x').issues).toBeDefined();
    expect(validate(compileFieldSchema({ kind: 'string', format: 'url' }), 'https://a.io').issues).toBeUndefined();
    expect(validate(compileFieldSchema({ kind: 'string', format: 'url' }), 'nope').issues).toBeDefined();
  });

  it('numbers, ints, enums, refs, booleans', () => {
    expect(validate(compileFieldSchema({ kind: 'number', min: 1 }), 0.5).issues).toBeDefined();
    expect(validate(compileFieldSchema({ kind: 'number' }), Infinity).issues).toBeDefined();
    expect(validate(compileFieldSchema({ kind: 'int', max: 3 }), 1.5).issues).toBeDefined();
    expect(validate(compileFieldSchema({ kind: 'int', max: 3 }), 4).issues).toBeDefined();
    expect(validate(compileFieldSchema({ kind: 'enum', values: ['a', 'b'] }), 'c').issues).toBeDefined();
    expect(validate(compileFieldSchema({ kind: 'ref', target: 'users' }), '').issues).toBeDefined();
    expect(validate(compileFieldSchema({ kind: 'ref', target: 'users' }), 'u1').value).toBe('u1');
    expect(validate(compileFieldSchema({ kind: 'boolean' }), 'x').issues).toBeDefined();
  });

  it('date / timestamp / sentinels', () => {
    const date = compileFieldSchema({ kind: 'date' });
    expect(validate(date, new Date('x')).issues).toBeDefined();
    expect(validate(date, new Date()).issues).toBeUndefined();
    const ts = compileFieldSchema({ kind: 'timestamp' });
    expect(validate(ts, { seconds: 1, nanoseconds: 0 }).issues).toBeUndefined();
    expect(validate(ts, serverTimestamp()).issues).toBeUndefined();
    expect(validate(ts, 'now').issues).toBeDefined();
  });

  it('array / record / object / union with paths', () => {
    const arr = compileFieldSchema({ kind: 'array', item: { kind: 'int' }, min: 1, max: 2 });
    expect(validate(arr, []).issues).toBeDefined();
    expect(validate(arr, [1, 2, 3]).issues).toBeDefined();
    expect(validate(arr, [1, 'x']).issues![0]!.path).toEqual([1]);
    const rec = compileFieldSchema({ kind: 'record', value: { kind: 'int' } });
    expect(validate(rec, { a: 1 }).value).toEqual({ a: 1 });
    expect(validate(rec, { a: 'x' }).issues![0]!.path).toEqual(['a']);
    expect(validate(rec, []).issues).toBeDefined();
    expect(validate(rec, JSON.parse('{"__proto__": 1}')).issues).toBeDefined();
    const obj = compileFieldSchema({ kind: 'object', fields: { a: { kind: 'string' }, b: { kind: 'int', optional: true } } });
    expect(validate(obj, { a: 'x', extra: 1 }).value).toEqual({ a: 'x' });
    expect(validate(obj, { b: 1 }).issues![0]!.path).toEqual(['a']);
    const union = compileFieldSchema({
      kind: 'union', discriminator: 'type',
      variants: { circle: { r: { kind: 'number' } }, sq: { s: { kind: 'number' } } },
    });
    expect(validate(union, { type: 'circle', r: 2, s: 9 }).value).toEqual({ type: 'circle', r: 2 });
    expect(validate(union, { type: 'tri' }).issues).toBeDefined();
  });

  it('nullable / optional / default (defaults are cloned, never shared)', () => {
    const nullable = compileFieldSchema({ kind: 'int', nullable: true, optional: true });
    expect(validate(nullable, null).value).toBeNull();
    expect(validate(nullable, undefined).value).toBeUndefined();
    expect(validate(compileFieldSchema({ kind: 'int' }), undefined).issues).toBeDefined();
    const def = compileFieldSchema({ kind: 'array', item: { kind: 'string' }, default: [] });
    const a = validate(def, undefined).value as string[];
    const b = validate(def, undefined).value as string[];
    a.push('x');
    expect(b).toEqual([]);
  });
});

describe('runtime database CRUD', () => {
  it('validates, transforms and applies defaults without zod', async () => {
    const db = defineDatabaseFromYaml(USERS, createMemoryAdapter());
    const users = db.collections.users as any;
    const doc = await users.create({ name: '  Ann ', email: ' ANN@Example.com ' }, 'u1');
    const got = await doc.get();
    expect(got).toMatchObject({ id: 'u1', name: 'Ann', email: 'ann@example.com', role: 'member', tags: [] });
    expect(got.createdAt).toBeDefined();
    await expect(users.create({ name: 'A', email: 'bad' }, 'u2')).rejects.toThrow();
    await expect(users.create({ name: 'Bob', email: 'b@c.de', age: 200 }, 'u3')).rejects.toThrow();
    await doc.update({ age: 30 });
    expect((await doc.get()).age).toBe(30);
    await doc.delete();
    expect(await doc.get()).toBeUndefined();
  });

  it('readOnly / writeOnly / createOnly / immutable / validateOnUpdate + sentinels', async () => {
    const yaml = `
items:
  validateOnUpdate: strict
  fields:
    title: { type: string, min: 2 }
    score: { type: int, min: 0, validateOnUpdate: true }
    serverNote: { type: string, readOnly: true, optional: true }
    secret: { type: string, writeOnly: true, optional: true }
    owner: { type: string, createOnly: true }
    slug: { type: string, immutable: true, optional: true }
    seen: timestamp?
`;
    const db = defineDatabaseFromYaml(yaml, createMemoryAdapter());
    const items = db.collections.items as any;
    const doc = await items.create({ title: 'Hi', score: 1, secret: 's', owner: 'me', slug: 'a' }, 'i1');
    const got = await doc.get();
    expect(got.secret).toBeUndefined();
    expect(got.owner).toBe('me');
    // readOnly is not accepted on create (stripped)
    const d2 = await items.create({ title: 'Yo', score: 1, owner: 'x', serverNote: 'n' }, 'i2');
    expect((await d2.get()).serverNote).toBeUndefined();
    await doc.update({ score: increment(2), seen: serverTimestamp() });
    const after = await doc.get();
    expect(after.score).toBe(3);
    expect(after.seen).toBeDefined();
    await expect(doc.update({ score: -5 })).rejects.toThrow();
    await doc.update({ seen: deleteField() });
    expect((await doc.get()).seen).toBeUndefined();
    await expect(doc.update({ nonsense: 1 } as any)).rejects.toThrow();
    // set omits createOnly
    await doc.set({ title: 'New', score: 2 });
    // immutable stripped on update
    await doc.update({ slug: 'zzz' } as any).catch(() => undefined);
  });

  it('timestamps, softDelete, scopes', async () => {
    const yaml = `
tasks:
  softDelete: true
  fields:
    title: string
    status: enum(open, done) = open
    priority: int = 1
  scopes:
    open: { where: { status: open } }
    byStatus: { where: { status: $status }, limit: $n }
`;
    const db = defineDatabaseFromYaml(yaml, createMemoryAdapter());
    const tasks = db.collections.tasks as any;
    await tasks.create({ title: 'a' }, 't1');
    await tasks.create({ title: 'b', status: 'done' }, 't2');
    await tasks.create({ title: 'c', status: 'done' }, 't3');
    expect((await tasks.scopes.open().get()).length).toBe(1);
    const done = await tasks.scopes.byStatus({ status: 'done', n: 1 }).get();
    expect(done.length).toBe(1);
    expect(() => tasks.scopes.byStatus({ n: 1 })).toThrow(/missing required parameter "status"/);
    for (const bad of ['abc', NaN, 0, -1, 1.5]) {
      expect(() => tasks.scopes.byStatus({ status: 'done', n: bad })).toThrow(/positive integer/);
    }
    const t1 = tasks.doc('t1');
    await t1.softDelete();
    expect((await tasks.scopes.active().get()).map((d: any) => d.id).sort()).toEqual(['t2', 't3']);
    expect((await tasks.scopes.trashed().get()).map((d: any) => d.id)).toEqual(['t1']);
    await t1.restore();
    expect((await tasks.scopes.active().get()).length).toBe(3);
  });

  it('migrations (rename / default / coerce)', async () => {
    const yaml = `
people:
  schemaVersion: 3
  fields:
    fullName: string
    level: int
    city: string
  migrations:
    - toVersion: 2
      ops:
        - { op: rename, from: name, to: fullName }
        - { op: default, field: city, value: Seoul }
    - toVersion: 3
      ops:
        - { op: coerce, field: level, to: int }
`;
    const adapter = createMemoryAdapter();
    const db = defineDatabaseFromYaml(yaml, adapter);
    const people = db.collections.people as any;
    await adapter.setDocument('people/p1', { name: 'Old', level: '4', schemaVersion: 1 });
    const got = await people.doc('p1').get();
    expect(got).toMatchObject({ fullName: 'Old', level: 4, city: 'Seoul' });
  });

  it('subcollections', async () => {
    const yaml = `
users:
  fields:
    name: string
  subcollections:
    posts:
      fields:
        title: string
        authorId: ref(users)
`;
    const db = defineDatabaseFromYaml(yaml, createMemoryAdapter());
    const user = await (db.collections.users as any).create({ name: 'U' }, 'u1');
    const post = await user.sub.posts.create({ title: 'T', authorId: 'u1' }, 'p1');
    expect((await post.get()).title).toBe('T');
    await expect(user.sub.posts.create({ title: 'T', authorId: '' })).rejects.toThrow();
  });
});

describe('hooks & transforms registry', () => {
  const yaml = `
notes:
  fields:
    text: string
  hooks:
    beforeCreate: [stamp, shout]
  transforms:
    read: [tag]
    create: [trimText]
`;
  it('composes handlers in order', async () => {
    const calls: string[] = [];
    const db = defineDatabaseFromYaml(yaml, createMemoryAdapter(), {
      hooks: {
        stamp: (d: any) => { calls.push('stamp'); return { ...d, text: `${d.text}!` }; },
        shout: (d: any) => { calls.push('shout'); return { ...d, text: d.text.toUpperCase() }; },
      },
      transforms: {
        tag: (d: any) => ({ ...d, text: `[${d.text}]` }),
        trimText: (d: any) => { calls.push('trim'); return { ...d, text: d.text.trim() }; },
      },
    });
    const doc = await (db.collections.notes as any).create({ text: ' hi ' }, 'n1');
    expect((await doc.get()).text).toBe('[HI!]');
    expect(calls).toEqual(['trim', 'stamp', 'shout']);
  });

  it('missing handlers throw YamlModelError at startup', () => {
    expect(() => buildModelsFromYaml(yaml, { transforms: { tag: (d: any) => d, trimText: (d: any) => d } }))
      .toThrow(YamlModelError);
    expect(() => buildModelsFromYaml(yaml, { hooks: { stamp: (d: any) => d, shout: (d: any) => d } }))
      .toThrow(YamlModelError);
    expect(() => buildModelsFromYaml(yaml)).toThrow(YamlModelError);
  });

  it('reports an unsupported hook before looking up its handler', () => {
    expect(() => buildModelsFromYaml(yaml.replace('beforeCreate:', 'afterCreate:')))
      .toThrow('notes.hooks.afterCreate: hook "afterCreate" is not supported');
  });
});

describe('seedDatabase', () => {
  const yaml = `
models:
 users:
  fields:
    name: string
  seeds:
    - { id: u2, data: { name: Two } }
  subcollections:
    posts:
      fields:
        title: string
seeds:
  users:
    - id: u1
      data: { name: One }
      subcollections:
        posts:
          - { id: p1, data: { title: Hello } }
`;
  it('seeds root, model and nested entries', async () => {
    const adapter = createMemoryAdapter();
    const result = await seedDatabase(yaml, adapter);
    expect(result.seeded).toBe(3);
    expect(result.collections).toEqual({ 'users': 2, 'users.posts': 1 });
    const db = defineDatabaseFromYaml(yaml, adapter);
    expect((await (db.collections.users as any).doc('u2').get()).name).toBe('Two');
    expect((await (db.collections.users as any).doc('u1').sub.posts.doc('p1').get()).title).toBe('Hello');
  });

  it('unknown root seed key throws with zero partial writes', async () => {
    const adapter = createMemoryAdapter();
    const bad = yaml.replace('seeds:\n  users:', 'seeds:\n  ghosts:\n    - { id: g1, data: { name: G } }\n  users:');
    expect(bad).not.toBe(yaml);
    await expect(seedDatabase(bad, adapter)).rejects.toThrow(YamlModelError);
    expect((await adapter.getDocument('users/u2')).exists).toBe(false);
    expect((await adapter.getDocument('users/u1')).exists).toBe(false);
  });

  it('create mode refuses to overwrite, set mode overwrites', async () => {
    const adapter = createMemoryAdapter();
    await seedDatabase(yaml, adapter, { mode: 'create' });
    await expect(seedDatabase(yaml, adapter, { mode: 'create' })).rejects.toThrow();
    await expect(seedDatabase(yaml, adapter, { mode: 'set' })).resolves.toMatchObject({ seeded: 3 });
  });
});

describe('loadDatabaseFromFile', () => {
  it('loads include-based and directory-based multi-YAML', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'yaml-rt-'));
    writeFileSync(join(dir, 'a.yaml'), 'include: [b.yaml]\nmodels:\n  users:\n    fields:\n      name: string\n');
    writeFileSync(join(dir, 'b.yaml'), 'models:\n  tags:\n    fields:\n      label: string\n');
    const db = loadDatabaseFromFile(join(dir, 'a.yaml'), createMemoryAdapter());
    expect(Object.keys(db.collections).sort()).toEqual(['tags', 'users']);
    await (db.collections.tags as any).create({ label: 'x' }, 't1');

    const dir2 = join(dir, 'models');
    mkdirSync(dir2);
    writeFileSync(join(dir2, 'one.yaml'), 'models:\n  one:\n    fields:\n      a: string\n');
    writeFileSync(join(dir2, 'two.yml'), 'models:\n  two:\n    fields:\n      b: int\n');
    const db2 = loadDatabaseFromFile(dir2, createMemoryAdapter());
    expect(Object.keys(db2.collections).sort()).toEqual(['one', 'two']);
  });
});
