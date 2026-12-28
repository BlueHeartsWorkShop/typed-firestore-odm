import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { runCli } from '../../src/cli';
import {
  generateFirestoreIndexes, generateFromYaml, generateIndexesFromYaml, parseModelsYaml, YamlModelError,
} from '../../src/codegen';
import type { SchemaLibrary } from '../../src/codegen';
import { createMemoryAdapter } from '../../src';

const root = fileURLToPath(new URL('../../', import.meta.url));

const FIXTURE = `
users:
  archive: users_archive
  timestamps: true
  immutableFields: [createdAt]
  fields:
    email: string(email)
    site: string(url)?
    ref: string(uuid) | null
    nickname: { type: string, min: 1, max: 20, default: "it's" }
    age: int = 3
    score: { type: number, min: 0, max: 1.5, optional: true }
    active: boolean = true
    born: date?
    createdAt: timestamp?
    updatedAt: timestamp?
    extra: unknown
    role: enum(admin, member) = member
    tags: string[] = []
    matrix: int[][]
    counts: record(int)
    "display-name": string?
    profile:
      bio: string | null = null
      type: { type: enum, values: [a, b] }
    links:
      type: array
      max: 3
      item: { type: object, fields: { href: string(url), label: "string?" } }
    flags: { type: record, value: boolean, default: { beta: false } }
  subcollections:
    posts:
      timestamps: false
      injectId: false
      parentalIdField: false
      validateOnGet: true
      fields:
        title: string
        history: timestamp[]
`;

const field = (type: string) => parseModelsYaml(`m: { fields: { f: ${JSON.stringify(type)} } }`).models.m?.fields.f;

function errorPath(yaml: string): string | undefined {
  try {
    parseModelsYaml(yaml);
  } catch (error) {
    expect(error).toBeInstanceOf(YamlModelError);
    return (error as YamlModelError).path;
  }
  throw new Error(`expected ${yaml} to fail`);
}

describe('parseModelsYaml', () => {
  it('parses shorthand types, modifiers and defaults', () => {
    expect(field('string')).toEqual({ kind: 'string' });
    expect(field('string(email)?')).toEqual({ kind: 'string', format: 'email', optional: true });
    expect(field('int | null = null')).toEqual({ kind: 'int', nullable: true, default: null });
    expect(field('number = -1.5')).toEqual({ kind: 'number', default: -1.5 });
    expect(field('boolean = false')).toEqual({ kind: 'boolean', default: false });
    expect(field('string = "a=b"')).toEqual({ kind: 'string', default: 'a=b' });
    expect(field('enum(true, false) = true')).toEqual({ kind: 'enum', values: ['true', 'false'], default: 'true' });
    expect(field('string[][]?')).toEqual({
      kind: 'array', optional: true, item: { kind: 'array', item: { kind: 'string' } },
    });
    expect(field('record(int[])')).toEqual({ kind: 'record', value: { kind: 'array', item: { kind: 'int' } } });
    expect(field('timestamp[] = []')).toEqual({ kind: 'array', item: { kind: 'timestamp' }, default: [] });
  });

  it('parses expanded syntax, nested maps, model options and subcollections', () => {
    const users = parseModelsYaml(FIXTURE).models.users!;
    expect(users).toMatchObject({ name: 'users', archiveCollectionName: 'users_archive', timestamps: true });
    expect(users.fields.profile).toEqual({
      kind: 'object',
      fields: {
        bio: { kind: 'string', nullable: true, default: null },
        type: { kind: 'enum', values: ['a', 'b'] },
      },
    });
    expect(users.fields.links).toMatchObject({ kind: 'array', max: 3, item: { kind: 'object' } });
    expect(users.subcollections?.posts).toMatchObject({
      name: 'posts', injectId: false, parentalIdField: false, timestamps: false, validateOnGet: true,
    });
  });

  it('accepts a models wrapper with generator settings', () => {
    expect(parseModelsYaml('schema: valibot\nmodels:\n  a: { name: coll }')).toEqual({
      schema: 'valibot', models: { a: { name: 'coll', fields: {} } },
    });
  });

  it.each([
    ['[]', '<root>'],
    ['{}', '<root>'],
    ['a:', 'a'],
    ['a: { nope: 1 }', 'a.nope'],
    ['a: { fields: { f: strin } }', 'a.fields.f'],
    ['a: { fields: { f: string(phone) } }', 'a.fields.f'],
    ['a: { fields: { f: "enum()" } }', 'a.fields.f'],
    ['a: { fields: { f: "int = x" } }', 'a.fields.f'],
    ['a: { fields: { f: "timestamp = now" } }', 'a.fields.f'],
    ['a: { fields: { f: "enum(x, y) = z" } }', 'a.fields.f'],
    ['a: { fields: { f: { type: array } } }', 'a.fields.f.item'],
    ['a: { fields: { f: { type: string, mni: 1 } } }', 'a.fields.f.mni'],
    ['a: { fields: { f: { type: string, min: 2, max: 1 } } }', 'a.fields.f'],
    ['a: { fields: { f: { type: int, default: 1.5 } } }', 'a.fields.f.default'],
    ['models: { a: { injectId: "no" } }', 'models.a.injectId'],
    ['a: { fields: { id: string } }', 'a.fields.id'],
    ['a: { subcollections: { b: { fields: { o: { x: 1 } } } } }', 'a.subcollections.b.fields.o.x'],
  ])('reports the path of %s', (yaml, path) => {
    expect(errorPath(yaml)).toBe(path);
  });

  it('wraps YAML syntax errors', () => {
    expect(() => parseModelsYaml('a: [')).toThrow(YamlModelError);
  });
});

describe('generateFromYaml', () => {
  it('emits zod schemas with subcollections before parents', () => {
    const code = generateFromYaml(FIXTURE);
    expect(code.startsWith(
      '/* eslint-disable */\n// Auto-generated by @blueheartsworkshop/typed-firestore-odm codegen. Do not edit manually.\n',
    )).toBe(true);
    expect(code).toContain("import { dateOrTimestampSchema } from '@blueheartsworkshop/typed-firestore-odm/zod';");
    expect(code).toContain('email: z.string().email(),');
    expect(code).toContain('schemas: { base: usersSchema, get: z.object({ id: z.string(), ...usersSchema.shape }) },');
    expect(code).toContain('schemas: { base: usersPostsSchema },');
    expect(code).toContain("nickname: z.string().min(1).max(20).default('it\\'s'),");
    expect(code).toContain("role: z.enum(['admin', 'member']).default('member'),");
    expect(code).toContain('counts: z.record(z.string(), z.number().int()),');
    expect(code).toContain("'display-name': z.string().optional(),");
    expect(code).toContain('timestamps: { enabled: false },');
    expect(code).toContain('export type UsersPostsUpdateInput = ModelUpdateInput<typeof usersPostsModel>;');
    expect(code.indexOf('usersPostsModel = ')).toBeLessThan(code.indexOf('usersModel = '));
    expect(code).toContain('export const models = {\n  users: usersModel,\n} as const;');
    expect(code).toContain('return createDatabase(adapter, models);');
  });

  it('emits valibot schemas', () => {
    const code = generateFromYaml(FIXTURE, { schema: 'valibot', packageName: 'pkg' });
    expect(code).toContain("import * as v from 'valibot';");
    expect(code).toContain("import { createDatabase, defineModel, isTimestampLike } from 'pkg';");
    expect(code).toContain('const timestampSchema = () => v.union([v.date(), v.custom<TimestampLike>(isTimestampLike)]);');
    expect(code).toContain('email: v.pipe(v.string(), v.email()),');
    expect(code).toContain('age: v.optional(v.pipe(v.number(), v.integer()), 3),');
    expect(code).toContain('ref: v.nullable(v.pipe(v.string(), v.uuid())),');
    expect(code).toContain("role: v.optional(v.picklist(['admin', 'member']), 'member'),");
    expect(code).not.toContain('z.');
  });

  it.each(['zod', 'valibot'] as const)('omits %s timestamp helpers when unused', schema => {
    const code = generateFromYaml('a: { fields: { f: string } }', { schema });
    expect(code).not.toMatch(/TimestampLike|timestampSchema|TimestampSchema/);
  });

  it('rejects colliding generated names', () => {
    expect(() => generateFromYaml('a: { subcollections: { b: {} } }\naB: {}')).toThrow(/already taken/);
  });
});

describe('generated code at runtime', () => {
  // Inside the project so that 'zod' and 'valibot' resolve, but outside node_modules
  // so that both tsc and vite treat the generated file as source.
  let dir: string;
  beforeAll(() => {
    dir = mkdtempSync(join(root, 'tests/.codegen-'));
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  const source = join(root, 'src');

  it.each(['zod', 'valibot'] as SchemaLibrary[])('type-checks and works with %s', async schema => {
    const file = join(dir, `${schema}.gen.ts`);
    // Import the sources directly so the test does not depend on a prior build.
    const code = generateFromYaml(FIXTURE, { schema, packageName: source })
      .replaceAll(`'${source}/zod'`, `'${source}/zod/index'`)
      .replaceAll(`'${source}'`, `'${source}/index'`);
    writeFileSync(file, code);
    const tsconfig = join(dir, `tsconfig.${schema}.json`);
    writeFileSync(tsconfig, JSON.stringify({
      extends: join(root, 'tsconfig.json'), compilerOptions: { noEmit: true }, include: [], files: [file],
    }));
    try {
      execFileSync(join(root, 'node_modules/.bin/tsc'), ['-p', tsconfig], { encoding: 'utf8' });
    } catch (error) {
      throw new Error((error as { stdout: string }).stdout);
    }

    const generated = await import(/* @vite-ignore */ file);
    const db = generated.createTypedDatabase(createMemoryAdapter());
    await db.collections.users.doc('u1').create({
      email: 'a@example.com', ref: null, extra: 1, matrix: [[1]], counts: { x: 1 }, profile: { type: 'a' }, links: [],
    });
    const user = await db.collections.users.doc('u1').get();
    expect(user).toMatchObject({ id: 'u1', role: 'member', tags: [], age: 3, flags: { beta: false } });
    await expect(db.collections.users.doc('u2').create({ email: 'nope' })).rejects.toThrow();
  }, 60_000);
});

describe('runCli', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'codegen-cli-'));
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
    rmSync(dir, { recursive: true, force: true });
  });

  it('init refuses to overwrite without --force', () => {
    const file = join(dir, 'nested/models.yaml');
    expect(runCli(['init', file])).toBe(0);
    writeFileSync(file, 'mine');
    expect(runCli(['init', file])).toBe(1);
    expect(readFileSync(file, 'utf8')).toBe('mine');
    expect(runCli(['init', file, '--force'])).toBe(0);
    expect(parseModelsYaml(readFileSync(file, 'utf8')).models.users).toBeDefined();
  });

  it('generates and checks the default output', () => {
    const input = join(dir, 'models.yml');
    const out = join(dir, 'models.gen.ts');
    runCli(['init', input]);
    expect(runCli(['generate', input, '--check'])).toBe(1);
    expect(runCli(['generate', input])).toBe(0);
    expect(readFileSync(out, 'utf8')).toContain('// Source: models.yml');
    expect(runCli(['generate', input, '--check'])).toBe(0);
    expect(runCli(['generate', input, '--check', '--schema', 'valibot'])).toBe(1);
  });

  it('honours --out and --schema', () => {
    const input = join(dir, 'models.yaml');
    const out = join(dir, 'out/db.ts');
    runCli(['init', input]);
    expect(runCli(['generate', input, '-o', out, '--schema', 'valibot'])).toBe(0);
    expect(readFileSync(out, 'utf8')).toContain("from 'valibot'");
  });

  it.each([
    [['generate']],
    [['generate', 'missing.yaml']],
    [['generate', 'a.yaml', '--schema', 'joi']],
    [['generate', 'a.yaml', '--check', '--watch']],
    [['generate', 'a.gen.ts', '--out', 'a.gen.ts']],
    [['generate', 'a.yaml', '--bogus']],
    [['bogus']],
  ])('fails on %j', argv => {
    expect(runCli(argv)).toBe(1);
  });

  it('prints help and version', () => {
    expect(runCli(['--help'])).toBe(0);
    expect(runCli(['-v'])).toBe(0);
    expect(console.log).toHaveBeenLastCalledWith(expect.stringMatching(/^\d+\.\d+\.\d+/));
  });
});

// ---------------------------------------------------------------------------
// Declarative YAML features
// ---------------------------------------------------------------------------

const parsedModel = (yaml: string) => parseModelsYaml(yaml).models.m!;

function errorOf(yaml: string): YamlModelError {
  try {
    parseModelsYaml(yaml);
  } catch (error) {
    expect(error).toBeInstanceOf(YamlModelError);
    return error as YamlModelError;
  }
  throw new Error(`expected ${yaml} to fail`);
}

const typed = (types: string, type: string) =>
  parseModelsYaml(`types: ${types}\nmodels: { m: { fields: { f: ${type} } } }`).models.m!.fields.f;

describe('YAML reusable types', () => {
  const TYPES = '{ Money: { amount: int, unit: "Unit?" }, Unit: "enum(krw, usd)" }';
  const money = {
    kind: 'object',
    fields: { amount: { kind: 'int' }, unit: { kind: 'enum', values: ['krw', 'usd'], optional: true } },
  };

  it.each([
    ['Money', money],
    ['"Money?"', { ...money, optional: true }],
    ['"Money | null"', { ...money, nullable: true }],
    ['"Money[]"', { kind: 'array', item: money }],
    ['"record(Money)"', { kind: 'record', value: money }],
    ['{ type: Money }', money],
    ['{ type: Money, optional: true, nullable: true }', { ...money, optional: true, nullable: true }],
    ['{ type: Money, default: { amount: 1 } }', { ...money, default: { amount: 1 } }],
    ['{ type: array, item: { type: Money } }', { kind: 'array', item: money }],
    ['"Unit = usd"', { kind: 'enum', values: ['krw', 'usd'], default: 'usd' }],
  ])('resolves %s, referencing types declared later', (type, expected) => {
    expect(typed(TYPES, type)).toEqual(expected);
  });

  it('keeps one use of a type from affecting another', () => {
    const { fields } = parseModelsYaml(
      'types: { Name: string }\nmodels: { m: { fields: { a: "Name?", b: Name } } }',
    ).models.m!;
    expect(fields.a).toEqual({ kind: 'string', optional: true });
    expect(fields.b).toEqual({ kind: 'string' });
  });

  it.each([
    ['{ A: A }', 'A -> A'],
    ['{ A: B, B: A }', 'A -> B -> A'],
    ['{ Node: { next: "Node?" } }', 'Node -> Node'],
    ['{ Tree: { type: array, item: { type: Tree } } }', 'Tree -> Tree'],
    ['{ A: "record(B)", B: "A[]" }', 'A -> B -> A'],
    ['{ U: { type: union, discriminator: k, variants: { a: { child: U } } } }', 'U -> U'],
  ])('rejects the circular reference in %s', (types, cycle) => {
    const error = errorOf(`types: ${types}\nmodels: { m: {} }`);
    expect(error.message).toContain(`circular type reference: ${cycle}`);
    expect(error.path).toMatch(/^types\./);
  });

  it.each([
    ['{ Bad: strin }', '{}', 'types.Bad'],
    ['{ string: int }', '{}', 'types.string'],
    ['{ "null": int }', '{}', 'types.null'],
    ['{ union: int }', '{}', 'types.union'],
    ['{ my-type: int }', '{}', 'types.my-type'],
    ['{ U: "enum(a)" }', '{ fields: { f: "U = b" } }', 'm.fields.f'],
    ['{ M: int }', '{ fields: { f: { type: M, min: 1 } } }', 'm.fields.f.min'],
    ['{ M: int }', '{ fields: { f: { type: M, default: x } } }', 'm.fields.f.default'],
  ])('reports types %s with model %s', (types, model, path) => {
    expect(errorOf(`types: ${types}\nmodels: { m: ${model} }`).path).toContain(path);
  });
});

describe('YAML immutable and ignoreOnUpdate flags', () => {
  const FIELDS = [
    '    owner: { type: string, immutable: true }',
    '    hits: { type: int, ignoreOnUpdate: true }',
    '    profile:',
    '      type: object',
    '      fields:',
    '        handle: { type: string, immutable: true }',
    '        seen: { type: int, ignoreOnUpdate: true }',
    '    deep:',
    '      er:',
    '        born: { type: string, immutable: true }',
    '    choice:',
    '      type: union',
    '      discriminator: kind',
    '      variants:',
    '        a: { pinned: { type: string, immutable: true } }',
  ].join('\n');
  const flagged = ['owner', 'profile.handle', 'deep.er.born', 'choice.pinned'];
  const withOptions = (options: string) => parsedModel(`m:\n  ${options}\n  fields:\n${FIELDS}`);

  it('collects nested dot paths and preserves the default createdAt', () => {
    const model = parsedModel(`m:\n  fields:\n${FIELDS}`);
    expect(model.immutableFields).toEqual(['createdAt', ...flagged]);
    expect(model.ignoreAttributesAtUpdate).toEqual(['hits', 'profile.seen']);
  });

  it.each(['timestamps: true', 'timestamps: {}', 'timestamps: { enabled: true }'])('adds createdAt with %s', options => {
    expect(withOptions(options).immutableFields).toEqual(['createdAt', ...flagged]);
  });

  it.each(['timestamps: false', 'timestamps: { enabled: false }'])('does not add createdAt with %s', options => {
    expect(withOptions(options).immutableFields).toEqual(flagged);
  });

  it('uses a custom createdAt field name', () => {
    expect(withOptions('timestamps: { createdAtField: made }').immutableFields).toEqual(['made', ...flagged]);
  });

  it('respects explicit immutableFields without adding createdAt, and deduplicates', () => {
    expect(withOptions('immutableFields: [x, owner]').immutableFields)
      .toEqual(['x', 'owner', ...flagged.slice(1)]);
    expect(withOptions('immutableFields: []').immutableFields).toEqual(flagged);
    expect(withOptions('ignoreAttributesAtUpdate: [z, hits]').ignoreAttributesAtUpdate)
      .toEqual(['z', 'hits', 'profile.seen']);
  });

  it('leaves immutableFields unset when nothing is flagged immutable', () => {
    const model = parsedModel('m: { fields: { a: { type: int, ignoreOnUpdate: true }, b: { type: int, immutable: false } } }');
    expect(model.immutableFields).toBeUndefined();
    expect(model.ignoreAttributesAtUpdate).toEqual(['a']);
    expect(generateFromYaml('m: { fields: { a: int } }')).not.toMatch(/immutableFields|ignoreAttributesAtUpdate/);
  });

  it('has no static path for array items and record values', () => {
    const model = parsedModel([
      'm:',
      '  fields:',
      '    list: { type: array, item: { type: string, immutable: true } }',
      '    map: { type: record, value: { type: string, ignoreOnUpdate: true } }',
    ].join('\n'));
    expect(model.immutableFields).toBeUndefined();
    expect(model.ignoreAttributesAtUpdate).toBeUndefined();
  });

  it('collects flags from named types and subcollections', () => {
    const config = parseModelsYaml([
      'types: { Id: { type: string, immutable: true } }',
      'models:',
      '  m:',
      '    fields: { ref: Id }',
      '    subcollections:',
      '      c: { fields: { other: { type: Id } } }',
    ].join('\n'));
    expect(config.models.m!.immutableFields).toEqual(['createdAt', 'ref']);
    expect(config.models.m!.subcollections!.c!.immutableFields).toEqual(['createdAt', 'other']);
  });

  it('emits both lists and rejects non-boolean flags', () => {
    const code = generateFromYaml('m: { fields: { a: { type: int, immutable: true }, b: { type: int, ignoreOnUpdate: true } } }');
    expect(code).toContain("immutableFields: ['createdAt', 'a'],");
    expect(code).toContain("ignoreAttributesAtUpdate: ['b'],");
    expect(errorOf('m: { fields: { a: { type: int, immutable: yes } } }').path).toBe('m.fields.a.immutable');
    expect(errorOf('m: { fields: { a: { type: int, ignoreOnUpdate: 1 } } }').path).toBe('m.fields.a.ignoreOnUpdate');
  });
});

describe('YAML string constraints and unions', () => {
  it('parses string constraints', () => {
    const yaml = String.raw`m: { fields: { f: { type: string, trim: true, lowercase: true, uppercase: false, pattern: '^\d+$' } } }`;
    expect(parsedModel(yaml).fields.f)
      .toEqual({ kind: 'string', trim: true, lowercase: true, uppercase: false, pattern: String.raw`^\d+$` });
  });

  it.each([
    ['{ type: string, pattern: "[" }', 'm.fields.f.pattern'],
    ['{ type: string, pattern: 1 }', 'm.fields.f.pattern'],
    ['{ type: string, trim: yes }', 'm.fields.f.trim'],
    ['{ type: int, trim: true }', 'm.fields.f.trim'],
    ['{ type: union, variants: { a: {} } }', 'm.fields.f.discriminator'],
    ['{ type: union, discriminator: "", variants: { a: {} } }', 'm.fields.f.discriminator'],
    ['{ type: union, discriminator: k }', 'm.fields.f.variants'],
    ['{ type: union, discriminator: k, variants: {} }', 'm.fields.f.variants'],
    ['{ type: union, discriminator: k, variants: { a: 1 } }', 'm.fields.f.variants.a'],
    ['{ type: union, discriminator: k, variants: { a: { k: string } } }', 'm.fields.f.variants.a.k'],
    ['{ type: union, discriminator: k, variants: { a: {} }, default: { k: b } }', 'm.fields.f.default'],
  ])('rejects %s', (field, path) => {
    expect(errorOf(`m: { fields: { f: ${field} } }`).path).toBe(path);
  });

  it('explains pattern and union errors', () => {
    expect(errorOf('m: { fields: { f: { type: string, pattern: "(" } } }').message).toContain('invalid pattern');
    expect(errorOf('m: { fields: { f: { type: union, discriminator: k, variants: {} } } }').message)
      .toContain('at least one variant');
    expect(errorOf('m: { fields: { f: { type: union, discriminator: k, variants: { a: { k: int } } } } }').message)
      .toContain('redeclare the discriminator');
  });

  const UNION = 'm: { fields: { f: { type: union, discriminator: k, variants: { a: { at: timestamp }, b: {} } } } }';

  it('emits discriminated unions, including helpers used only inside a variant', () => {
    const zod = generateFromYaml(UNION);
    expect(zod).toContain("f: z.discriminatedUnion('k', [");
    expect(zod).toContain("k: z.literal('a'),");
    expect(zod).toContain("k: z.literal('b'),");
    expect(zod).toContain('dateOrTimestampSchema');
    const valibot = generateFromYaml(UNION, { schema: 'valibot' });
    expect(valibot).toContain("f: v.variant('k', [");
    expect(valibot).toContain("k: v.literal('a'),");
    expect(valibot).toContain('const timestampSchema');
  });
});

describe('generated declarative code at runtime', () => {
  const SOURCE = [
    'types:',
    '  Money: { amount: int, currency: "enum(KRW, USD) = KRW" }',
    String.raw`  Zip: { type: string, pattern: '^\d{5}$' }`,
    'models:',
    '  orders:',
    '    fields:',
    '      owner: { type: string, immutable: true }',
    '      views: { type: int, default: 0, ignoreOnUpdate: true }',
    '      total: Money',
    '      refunds: Money[]',
    '      shipTo: { type: object, optional: true, fields: { zip: Zip } }',
    "      slug: { type: string, trim: true, lowercase: true, min: 2, pattern: '^[a-z-]+$' }",
    '      code: { type: string, trim: true, uppercase: true }',
    '      payment:',
    '        type: union',
    '        discriminator: method',
    '        variants:',
    String.raw`          card: { last4: { type: string, pattern: '^\d{4}$' } }`,
    '          cash: { received: Money }',
  ].join('\n');

  let dir: string;
  beforeAll(() => {
    dir = mkdtempSync(join(root, 'tests/.codegen-'));
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('emits string constraints in normalization-first order', () => {
    const zod = generateFromYaml(SOURCE);
    expect(zod).toContain("slug: z.string().trim().toLowerCase().min(2).regex(new RegExp('^[a-z-]+$')),");
    expect(zod).toContain('code: z.string().trim().toUpperCase(),');
    expect(zod).toContain(String.raw`regex(new RegExp('^\\d{5}$'))`);
    const valibot = generateFromYaml(SOURCE, { schema: 'valibot' });
    expect(valibot).toContain(
      "slug: v.pipe(v.string(), v.trim(), v.toLowerCase(), v.minLength(2), v.regex(new RegExp('^[a-z-]+$'))),",
    );
    expect(valibot).toContain('code: v.pipe(v.string(), v.trim(), v.toUpperCase()),');
  });

  it.each(['zod', 'valibot'] as SchemaLibrary[])('type-checks and validates with %s', async schema => {
    const source = join(root, 'src');
    const file = join(dir, `${schema}.gen.ts`);
    const code = generateFromYaml(SOURCE, { schema, packageName: source })
      .replaceAll(`'${source}/zod'`, `'${source}/zod/index'`)
      .replaceAll(`'${source}'`, `'${source}/index'`);
    writeFileSync(file, code);
    const tsconfig = join(dir, `tsconfig.${schema}.json`);
    writeFileSync(tsconfig, JSON.stringify({
      extends: join(root, 'tsconfig.json'), compilerOptions: { noEmit: true }, include: [], files: [file],
    }));
    try {
      execFileSync(join(root, 'node_modules/.bin/tsc'), ['-p', tsconfig], { encoding: 'utf8' });
    } catch (error) {
      throw new Error((error as { stdout: string }).stdout);
    }

    const generated = await import(/* @vite-ignore */ file);
    const orders = generated.createTypedDatabase(createMemoryAdapter()).collections.orders;
    const valid = {
      owner: 'ada',
      total: { amount: 5 },
      refunds: [],
      slug: '  My-Slug ',
      code: ' ab ',
      payment: { method: 'card', last4: '1234' },
    };
    await orders.doc('ok').create(valid);
    const stored = await orders.doc('ok').getRaw();
    expect(stored).toMatchObject({
      slug: 'my-slug', code: 'AB', views: 0, total: { amount: 5, currency: 'KRW' }, payment: valid.payment,
    });
    await orders.doc('cash').create({ ...valid, payment: { method: 'cash', received: { amount: 1 } } });

    const invalid = [
      { slug: 'a1' },
      { slug: ' a ' },
      { shipTo: { zip: 'abcde' } },
      { total: { amount: 1.5 } },
      { payment: { method: 'card', last4: '12' } },
      { payment: { method: 'cash' } },
      { payment: { method: 'wire' } },
    ];
    for (const [index, override] of invalid.entries()) {
      await expect(orders.doc(`bad${index}`).create({ ...valid, ...override }), JSON.stringify(override))
        .rejects.toThrow();
    }

    await orders.doc('ok').update({ owner: 'eve', views: 9, code: 'next', createdAt: new Date(0) });
    const updated = await orders.doc('ok').getRaw();
    expect(updated).toMatchObject({ owner: 'ada', views: 0, code: 'next' });
    expect(updated.createdAt).toEqual(stored.createdAt);
  }, 60_000);
});

const INDEXED = [
  'users:',
  '  name: people',
  '  indexes:',
  '    - [role, createdAt desc]',
  '    - { fields: [tags array, name asc], queryScope: COLLECTION_GROUP }',
  '    - { fields: [score] }',
  '  subcollections:',
  '    posts:',
  '      indexes: [[title, rank desc]]',
  'teams:',
  '  subcollections:',
  '    posts:',
  '      indexes: [[title asc, rank desc]]',
].join('\n');

const asc = (fieldPath: string) => ({ fieldPath, order: 'ASCENDING' });
const desc = (fieldPath: string) => ({ fieldPath, order: 'DESCENDING' });

describe('YAML indexes', () => {
  const expected = {
    indexes: [
      { collectionGroup: 'people', queryScope: 'COLLECTION', fields: [asc('role'), desc('createdAt')] },
      {
        collectionGroup: 'people',
        queryScope: 'COLLECTION_GROUP',
        fields: [{ fieldPath: 'tags', arrayConfig: 'CONTAINS' }, asc('name')],
      },
      { collectionGroup: 'people', queryScope: 'COLLECTION', fields: [asc('score')] },
      { collectionGroup: 'posts', queryScope: 'COLLECTION', fields: [asc('title'), desc('rank')] },
    ],
  };

  it('parses array and object shorthand', () => {
    expect(parseModelsYaml(INDEXED).models.users!.indexes).toEqual([
      ['role', 'createdAt desc'],
      { fields: ['tags array', 'name asc'], queryScope: 'COLLECTION_GROUP' },
      { fields: ['score'] },
    ]);
  });

  it('generates deduplicated firestore.indexes.json using collection names', () => {
    expect(generateFirestoreIndexes(parseModelsYaml(INDEXED))).toEqual(expected);
    const text = generateIndexesFromYaml(INDEXED);
    expect(text.endsWith('\n')).toBe(true);
    expect(JSON.parse(text)).toEqual(expected);
  });

  it('yields an empty list without indexes and keeps them out of the TypeScript', () => {
    expect(generateFirestoreIndexes(parseModelsYaml('m: {}'))).toEqual({ indexes: [] });
    expect(generateFirestoreIndexes(parseModelsYaml('m: { indexes: [] }'))).toEqual({ indexes: [] });
    expect(generateFromYaml(INDEXED)).not.toContain('indexes:');
  });

  it.each([
    ['{}', 'm.indexes'],
    ['[1]', 'm.indexes.0'],
    ['[[]]', 'm.indexes.0'],
    ['[[1]]', 'm.indexes.0'],
    ['[[a up]]', 'm.indexes.0.0'],
    ['[[a asc b]]', 'm.indexes.0.0'],
    ['[{ queryScope: COLLECTION }]', 'm.indexes.0.fields'],
    ['[{ fields: [a], queryScope: ALL }]', 'm.indexes.0.queryScope'],
    ['[{ fields: [a], nope: 1 }]', 'm.indexes.0.nope'],
  ])('rejects indexes: %s', (indexes, path) => {
    expect(errorOf(`m: { indexes: ${indexes} }`).path).toBe(path);
  });
});

describe('runCli --indexes', () => {
  let dir: string;
  let input: string;
  let out: string;
  let indexes: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'codegen-indexes-'));
    input = join(dir, 'models.yaml');
    out = join(dir, 'models.gen.ts');
    indexes = join(dir, 'firebase/firestore.indexes.json');
    writeFileSync(input, INDEXED);
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
    rmSync(dir, { recursive: true, force: true });
  });

  it('writes the indexes alongside the TypeScript output', () => {
    expect(runCli(['generate', input, '--indexes', indexes])).toBe(0);
    expect(readFileSync(indexes, 'utf8')).toBe(generateIndexesFromYaml(INDEXED));
    expect(readFileSync(out, 'utf8')).toContain('usersModel');
  });

  it('writes no index file without the flag', () => {
    expect(runCli(['generate', input])).toBe(0);
    expect(() => readFileSync(indexes)).toThrow();
  });

  it('checks every output without writing', () => {
    expect(runCli(['generate', input, '--indexes', indexes, '--check'])).toBe(1);
    expect(console.error).toHaveBeenCalledTimes(2);
    expect(() => readFileSync(indexes)).toThrow();
    expect(() => readFileSync(out)).toThrow();

    runCli(['generate', input, '--indexes', indexes]);
    expect(runCli(['generate', input, '--indexes', indexes, '--check'])).toBe(0);
    writeFileSync(indexes, '{}\n');
    expect(runCli(['generate', input, '--indexes', indexes, '--check'])).toBe(1);
    expect(readFileSync(indexes, 'utf8')).toBe('{}\n');
  });

  it('refuses to overwrite the input or the TypeScript output', () => {
    expect(runCli(['generate', input, '--indexes', input])).toBe(1);
    expect(runCli(['generate', input, '--indexes', out])).toBe(1);
    expect(readFileSync(input, 'utf8')).toBe(INDEXED);
    expect(() => readFileSync(out)).toThrow();
  });

  it('writes nothing when the input is invalid', () => {
    writeFileSync(input, 'm: { indexes: [[a up]] }');
    expect(runCli(['generate', input, '--indexes', indexes])).toBe(1);
    expect(() => readFileSync(indexes)).toThrow();
    expect(() => readFileSync(out)).toThrow();
  });
});

describe('YAML validateOnUpdate', () => {
  const MODEL = (head: string) => [
    'models:',
    '  users:',
    ...(head ? [`    ${head}`] : []),
    '    fields:',
    '      name: string',
    '      secret: { type: string, validateOnUpdate: false }',
    '      profile:',
    '        type: object',
    '        fields:',
    '          visits: int',
    '          note: { type: string, validateOnUpdate: false }',
    '      scores: { type: record, value: int }',
    '      tags: { type: record, value: { type: object, fields: { a: int } } }',
    '      pay: { type: union, discriminator: k, variants: { x: { n: int } } }',
  ].join('\n');

  it.each(['zod', 'valibot'] as SchemaLibrary[])('model-level true with %s', schema => {
    const code = generateFromYaml(MODEL('validateOnUpdate: true'), { schema });
    const int = schema === 'zod' ? 'z.number().int()' : 'v.pipe(v.number(), v.integer())';
    expect(code).toContain('fieldSchemas: {');
    expect(code).toContain(`'profile.visits': ${int},`);
    expect(code).toContain(`'scores.*': ${int},`);
    expect(code).toContain("'tags.*':");
    expect(code).toContain(`'tags.*.a': ${int},`);
    expect(code).toMatch(/\n {2}pay: /);
    expect(code).not.toContain("'pay.");
    expect(code.slice(code.indexOf('fieldSchemas:'))).not.toMatch(/\n {2}secret:/);
    expect(code).not.toContain("'profile.note'");
    expect(code).not.toContain('unknownUpdatePath');
  });

  it('strict emits unknownUpdatePath, even with no fields', () => {
    const code = generateFromYaml(MODEL('validateOnUpdate: strict'));
    expect(code).toContain("unknownUpdatePath: 'error'");
    expect(code).toContain('fieldSchemas: {');
    expect(generateFromYaml('models:\n  m:\n    validateOnUpdate: strict\n    fields: {}'))
      .toMatch(/fieldSchemas: \{\},\n\s+unknownUpdatePath: 'error'/);
  });

  it('field-level true without a model flag emits only opted-in paths', () => {
    const yaml = [
      'models:',
      '  m:',
      '    fields:',
      '      a: string',
      '      o: { type: object, fields: { x: { type: int, validateOnUpdate: true }, y: int } }',
      '      r: { type: record, value: { type: int, validateOnUpdate: true } }',
      '      s: { type: object, validateOnUpdate: true, fields: { p: int, q: { type: int, validateOnUpdate: false } } }',
    ].join('\n');
    const code = generateFromYaml(yaml);
    expect(code).toContain("'o.x':");
    expect(code).toContain("'r.*':");
    expect(code).toContain("'s.p':");
    expect(code).not.toContain("'o.y'");
    expect(code).not.toContain("'s.q'");
    expect(code).not.toContain('unknownUpdatePath');
    expect(generateFromYaml('models:\n  m:\n    validateOnUpdate: false\n    fields: { a: string }'))
      .not.toContain('fieldSchemas');
  });

  it('applies to subcollections', () => {
    const yaml = [
      'models:',
      '  a:',
      '    fields: { n: string }',
      '    subcollections:',
      '      b:',
      '        validateOnUpdate: true',
      '        fields: { m: int }',
      '      c:',
      '        validateOnUpdate: strict',
      '        fields: { k: int }',
    ].join('\n');
    const config = parseModelsYaml(yaml);
    expect(config.models.a!.subcollections!.b!.validateOnUpdate).toBe(true);
    expect(config.models.a!.subcollections!.c!.validateOnUpdate).toBe('strict');
    const code = generateFromYaml(yaml);
    expect(code.match(/fieldSchemas: \{/g)).toHaveLength(2);
    expect(code.match(/unknownUpdatePath: 'error'/g)).toHaveLength(1);
  });

  it('rejects invalid values', () => {
    expect(errorOf('models:\n  m:\n    validateOnUpdate: loose\n    fields: {}').path).toBe('models.m.validateOnUpdate');
    expect(errorOf('models:\n  m:\n    validateOnUpdate: 1\n    fields: {}').path).toBe('models.m.validateOnUpdate');
    expect(errorOf('models:\n  m:\n    fields: { f: { type: int, validateOnUpdate: strict } }').path)
      .toBe('models.m.fields.f.validateOnUpdate');
    expect(errorOf(
      'models:\n  m:\n    subcollections:\n      s:\n        validateOnUpdate: nope\n        fields: {}',
    ).path).toBe('models.m.subcollections.s.validateOnUpdate');
  });

  it.each(['zod', 'valibot'] as SchemaLibrary[])('type-checks with %s', schema => {
    const dir = mkdtempSync(join(root, 'tests/.codegen-'));
    try {
      const source = join(root, 'src');
      const file = join(dir, `${schema}.gen.ts`);
      writeFileSync(file, generateFromYaml(MODEL('validateOnUpdate: strict'), { schema, packageName: source })
        .replaceAll(`'${source}/zod'`, `'${source}/zod/index'`)
        .replaceAll(`'${source}'`, `'${source}/index'`));
      const tsconfig = join(dir, 'tsconfig.json');
      writeFileSync(tsconfig, JSON.stringify({
        extends: join(root, 'tsconfig.json'), compilerOptions: { noEmit: true }, include: [], files: [file],
      }));
      try {
        execFileSync(join(root, 'node_modules/.bin/tsc'), ['-p', tsconfig], { encoding: 'utf8' });
      } catch (error) {
        throw new Error((error as { stdout: string }).stdout);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);
});

describe('YAML validateOnUpdate fieldSchemas pruning', () => {
  const yaml = [
    'models:',
    '  users:',
    '    validateOnUpdate: true',
    '    fields:',
    '      profile:',
    '        type: object',
    '        fields:',
    '          handle: { type: string, immutable: true }',
    '          ignored: { type: string, ignoreOnUpdate: true }',
    '          raw: { type: string, validateOnUpdate: false }',
    '          visits: { type: int, default: 0 }',
    '          note: { type: string, optional: true }',
    '      role: { type: string, default: "user" }',
  ].join('\n');

  it.each(['zod', 'valibot'] as SchemaLibrary[])('omits excluded children and defaults with %s', schema => {
    const code = generateFromYaml(yaml, { schema });
    const fieldSchemas = code.slice(code.indexOf('fieldSchemas:'), code.indexOf('}),\n', code.indexOf('fieldSchemas:')));
    for (const key of ['handle', 'ignored', 'raw']) expect(fieldSchemas).not.toContain(key);
    expect(fieldSchemas).toContain('visits');
    expect(fieldSchemas).toContain('note');
    expect(fieldSchemas).not.toMatch(/default\(|v\.optional\([^\n]*, (0|'user')\)/);
    // The create schema keeps its defaults and required keys.
    expect(code).toMatch(schema === 'zod' ? /usersSchema = z\.object[\s\S]*handle: z\.string\(\)/ : /usersSchema = v\.object[\s\S]*handle: v\.string\(\)/);
    if (schema === 'zod') expect(code).toContain('.default(0)');
  });

  it('keeps defaults out of runtime updates and does not require excluded children', () => {
    const code = generateFromYaml(yaml);
    expect(code.slice(code.indexOf('fieldSchemas:'))).toMatch(/fieldSchemas: \{\n {4}profile: /);
    expect(code).toMatch(/\n {4}role: z\.string\(\),\n {2}\},/);
  });

  it('emits defaulted fields without default/optional and rejects update undefined', () => {
    const code = generateFromYaml([
      'models:', '  c:', '    validateOnUpdate: true', '    fields:',
      '      count: { type: int, default: 0 }',
    ].join('\n'));
    const fs = code.slice(code.indexOf('fieldSchemas:'));
    expect(fs).toMatch(/count: z\.number\(\)\.int\(\),/);
    expect(fs.slice(0, fs.indexOf('});'))).not.toMatch(/default\(|optional\(/);
  });

  it('prunes defaults and excluded fields from union variants', () => {
    const code = generateFromYaml([
      'models:', '  c:', '    validateOnUpdate: true', '    fields:',
      '      shape:', '        type: union', '        discriminator: kind', '        variants:',
      '          circle:', '            r: { type: int, default: 1 }', '            id: { type: string, immutable: true }',
    ].join('\n'));
    const fs = code.slice(code.indexOf('fieldSchemas:'));
    expect(fs).toContain('r: z.number().int()');
    expect(fs).not.toMatch(/default\(|id: z/);
  });

  it('prunes model-level immutableFields children from parent object schemas', () => {
    const code = generateFromYaml([
      'models:', '  c:', '    validateOnUpdate: true', '    immutableFields: [profile.handle]', '    fields:',
      '      profile:', '        type: object', '        fields:',
      '          handle: { type: string }', '          city: { type: string }',
    ].join('\n'));
    const fs = code.slice(code.indexOf('fieldSchemas:'));
    expect(fs).toContain('city: z.string()');
    expect(fs).not.toContain('handle: z');
    expect(fs).not.toContain("'profile.handle': z");
  });

  it('emits a closing brace indented like subcollections', () => {
    const code = generateFromYaml(yaml);
    expect(code).toMatch(/\n {2}fieldSchemas: \{\n {4}[^\n]+\n(?: {4}[^\n]+\n)* {2}\},\n/);
  });

  it('parses CRLF-free source: parser module has no stray carriage returns', () => {
    const source = readFileSync(fileURLToPath(new URL('../../src/codegen/parser.ts', import.meta.url)), 'utf8');
    expect(source).not.toMatch(/\r(?!\n)/);
  });
});

describe('YAML unknownUpdatePath', () => {
  it.each(['allow', 'strip', 'error'] as const)('emits standalone %s', mode => {
    const yaml = `m: { unknownUpdatePath: ${mode}, fields: { name: string } }`;
    expect(parsedModel(yaml).unknownUpdatePath).toBe(mode);
    const code = generateFromYaml(yaml);
    expect(code).toContain(`unknownUpdatePath: '${mode}'`);
    expect(code.includes('fieldSchemas: {}')).toBe(mode !== 'allow');
  });

  it.each(['allow', 'strip', 'discard', 'false'])('rejects an invalid strict combination with %s', mode => {
    expect(errorPath(`m: { validateOnUpdate: strict, unknownUpdatePath: ${mode} }`)).toBe('m.unknownUpdatePath');
  });

  it('accepts error with strict validation and rejects unknown modes without strict validation', () => {
    expect(parsedModel('m: { validateOnUpdate: strict, unknownUpdatePath: error }').unknownUpdatePath).toBe('error');
    expect(errorPath('m: { unknownUpdatePath: discard }')).toBe('m.unknownUpdatePath');
  });
});

describe('YAML static scopes', () => {
  it('parses operators and both QuerySpec orderBy forms', () => {
    expect(parsedModel(`
m:
  scopes:
    advanced:
      where:
        a: { eq: { a: 1 }, ne: null }
        b: { lt: 9, lte: 8, gt: 0, gte: 1 }
        c: { in: [1, 2], notIn: [3] }
        d: { arrayContains: 1, arrayContainsAny: [2, 3] }
        e: true
      orderBy: [{ field: a }, { field: b, direction: desc }]
      select: [a, b]
      limit: 2
    mapping:
      orderBy: { a: desc, b: asc }
      limitToLast: 1
`).scopes).toEqual({
      advanced: {
        where: {
          a: { eq: { a: 1 }, ne: null }, b: { lt: 9, lte: 8, gt: 0, gte: 1 },
          c: { in: [1, 2], notIn: [3] }, d: { arrayContains: 1, arrayContainsAny: [2, 3] }, e: true,
        },
        orderBy: [{ field: 'a' }, { field: 'b', direction: 'desc' }],
        select: ['a', 'b'],
        limit: 2,
      },
      mapping: { orderBy: { a: 'desc', b: 'asc' }, limitToLast: 1 },
    });
  });

  it.each([
    ['{ startAt: [1] }', 'startAt'],
    ['{ where: [1] }', 'where'],
    ['{ where: { score: { between: [1, 2] } } }', 'where.score.between'],
    ['{ where: { score: { in: 1 } } }', 'where.score.in'],
    ['{ where: { score: { arrayContainsAny: [] } } }', 'where.score.arrayContainsAny'],
    ['{ where: { score: &loop [*loop] } }', 'where.score.0'],
    ['{ orderBy: score }', 'orderBy'],
    ['{ orderBy: { score: descending } }', 'orderBy.score'],
    ['{ orderBy: [{ field: score, direction: up }] }', 'orderBy.0.direction'],
    ['{ orderBy: [{ direction: asc }] }', 'orderBy.0.field'],
    ['{ orderBy: [{ field: score, extra: true }] }', 'orderBy.0.extra'],
    ['{ select: [] }', 'select'],
    ['{ select: [1] }', 'select'],
    ['{ select: [""] }', 'select.0'],
    ['{ limit: 0 }', 'limit'],
    ['{ limitToLast: 1.5 }', 'limitToLast'],
    ['{ limit: "1" }', 'limit'],
  ])('rejects invalid scope %s', (scope, path) => {
    expect(errorPath(`m: { scopes: { invalid: ${scope} } }`)).toBe(`m.scopes.invalid.${path}`);
  });
});

describe('YAML stage modifiers', () => {
  it.each(['readOnly, writeOnly', 'readOnly, createOnly', 'writeOnly, createOnly'])('rejects %s', flags => {
    const modifiers = flags.split(', ').map(flag => `${flag}: true`).join(', ');
    expect(errorPath(`m: { fields: { f: { type: string, ${modifiers} } } }`)).toBe('m.fields.f');
  });

  it('checks inherited stage modifiers and validates boolean values', () => {
    expect(errorPath(`
types: { Secret: { type: string, writeOnly: true } }
models: { m: { fields: { f: { type: Secret, readOnly: true } } } }
`)).toBe('models.m.fields.f');
    expect(errorPath('m: { fields: { f: { type: string, readOnly: yes } } }')).toBe('m.fields.f.readOnly');
  });

  it('collects createOnly paths alongside declared and flagged immutable fields', () => {
    const fields = '{ serial: { type: string, immutable: true }, data: { issued: { type: string, createOnly: true } } }';
    expect(parsedModel(`m: { fields: ${fields} }`).immutableFields).toEqual(['createdAt', 'serial', 'data.issued']);
    expect(parsedModel(`m: { timestamps: false, fields: ${fields} }`).immutableFields).toEqual(['serial', 'data.issued']);
    expect(parsedModel(`m: { immutableFields: [data.issued], fields: ${fields} }`).immutableFields)
      .toEqual(['data.issued', 'serial']);
  });

  it.each(['zod', 'valibot'] as const)('keeps legacy output when stage flags are false with %s', schema => {
    const legacy = generateFromYaml('m: { fields: { f: { type: string } } }', { schema });
    expect(generateFromYaml(
      'm: { fields: { f: { type: string, readOnly: false, writeOnly: false, createOnly: false } } }',
      { schema },
    )).toBe(legacy);
    expect(legacy).not.toContain('create:');
    expect(legacy).not.toContain('set:');
  });
});

describe('generated YAML Group 1 code', () => {
  const YAML = `
models:
  accounts:
    validateOnUpdate: true
    unknownUpdatePath: strip
    fields:
      rank: int
      issued: { type: string, createOnly: true }
      secret: { type: string, writeOnly: true }
      status: { type: string, readOnly: true, default: ready }
      settings:
        type: object
        fields:
          label: string
          memo: { type: string, optional: true, writeOnly: true }
          proof: { type: string, optional: true, createOnly: true }
          internal: { type: string, optional: true, readOnly: true }
        default: { label: default, memo: hidden, proof: issued, internal: admin }
      entries:
        type: array
        item: { type: object, fields: { value: string, token: { type: string, writeOnly: true } } }
        default: [{ value: public, token: hidden }]
    scopes:
      top-ranked:
        where: { rank: { gte: 1 } }
        orderBy: { rank: desc }
        select: [rank]
        limit: 1
    subcollections:
      events:
        injectId: false
        timestamps: false
        fields:
          seq: int
          key: { type: string, writeOnly: true }
        scopes:
          latest:
            orderBy: [{ field: seq, direction: asc }]
            limitToLast: 1
  guarded: { unknownUpdatePath: error, timestamps: false, fields: { name: string } }
  stripped: { unknownUpdatePath: strip, timestamps: false, fields: { name: string } }
  permissive: { unknownUpdatePath: allow, timestamps: false, fields: { name: string } }
`;

  it.each(['zod', 'valibot'] as const)('type-checks and executes with %s', async schema => {
    const dir = mkdtempSync(join(root, 'tests/.codegen-'));
    try {
      const source = join(root, 'src');
      const file = join(dir, 'models.gen.ts');
      const code = generateFromYaml(YAML, { schema, packageName: source }).replaceAll(`'${source}'`, `'${source}/index'`);
      writeFileSync(file, code);
      const assertions = join(dir, 'assertions.ts');
      writeFileSync(assertions, `
import type { Accounts, AccountsCreateInput, AccountsEvents, AccountsUpdateInput } from './models.gen';
import { createTypedDatabase } from './models.gen';
import type { FirestoreAdapter } from '${source}/index';

declare const adapter: FirestoreAdapter;
declare const account: Accounts;
declare const event: AccountsEvents;
const accounts = createTypedDatabase(adapter).collections.accounts;
const id: string = account.id;
const issued: string = account.issued;
const status: string = account.status;
// @ts-expect-error writeOnly is absent from reads
account.secret;
// @ts-expect-error nested writeOnly is absent from reads
account.entries[0]?.token;
// @ts-expect-error injectId is false
event.id;
const input: AccountsCreateInput = { rank: 1, issued: 'once', secret: 'key' };
// @ts-expect-error readOnly is absent from create input
input.status;
const patch: AccountsUpdateInput = { secret: 'key' };
// @ts-expect-error createOnly is absent from update input
patch.issued;
accounts.doc().set({ rank: 2, secret: 'key' });
// @ts-expect-error createOnly is absent from set input
accounts.doc().set({ rank: 2, secret: 'key', issued: 'twice' });
async function checkScope() {
  const [row] = await accounts.scopes['top-ranked']().get();
  if (row) {
    const rank: number = row.rank;
    // @ts-expect-error projection only selects rank
    row.status;
  }
  // @ts-expect-error static scopes take no arguments
  accounts.scopes['top-ranked'](1);
}
`);
      const tsconfig = join(dir, 'tsconfig.json');
      writeFileSync(tsconfig, JSON.stringify({
        extends: join(root, 'tsconfig.json'), compilerOptions: { noEmit: true }, include: [], files: [file, assertions],
      }));
      try {
        execFileSync(join(root, 'node_modules/.bin/tsc'), ['-p', tsconfig], { encoding: 'utf8' });
      } catch (error) {
        throw new Error((error as { stdout: string }).stdout);
      }

      const generated = await import(/* @vite-ignore */ file);
      const { collections } = generated.createTypedDatabase(createMemoryAdapter());
      const first = collections.accounts.doc('first');
      const second = collections.accounts.doc('second');
      await first.create({ rank: 1, issued: 'once', secret: 'key', status: 'spoofed' });
      await second.create({ rank: 2, issued: 'also once', secret: 'other' });
      const created = await first.getRaw();
      expect(created).toMatchObject({
        issued: 'once', secret: 'key', settings: { label: 'default', memo: 'hidden', proof: 'issued' },
      });
      expect(created).not.toHaveProperty('status');
      expect(created.settings).not.toHaveProperty('internal');
      expect(await first.get()).toEqual({
        id: 'first', rank: 1, issued: 'once', status: 'ready',
        settings: { label: 'default', proof: 'issued' }, entries: [{ value: 'public' }],
      });

      const fieldSchemas = generated.accountsModel.options.fieldSchemas;
      expect(Object.keys(fieldSchemas)).toEqual(['rank', 'secret', 'settings', 'settings.label', 'settings.memo', 'entries']);
      await first.update({ issued: 'twice', 'settings.proof': 'changed', status: 'spoofed', secret: 'new' });
      const updated = await first.getRaw();
      expect(updated).toMatchObject({ issued: 'once', secret: 'new', settings: { proof: 'issued' } });
      expect(updated).not.toHaveProperty('status');
      expect(updated.createdAt).toEqual(created.createdAt);
      expect(await collections.accounts.scopes['top-ranked']().get()).toEqual([{ rank: 2, id: 'second' }]);

      await first.set({ rank: 3, issued: 'twice', secret: 'new', status: 'spoofed' });
      const replaced = await first.getRaw();
      expect(replaced.settings).toEqual({ label: 'default', memo: 'hidden' });
      expect(replaced).not.toHaveProperty('issued');
      expect(replaced).not.toHaveProperty('status');

      const events = first.subcollection('events');
      await events.doc('e1').create({ seq: 1, key: 'one' });
      await events.doc('e2').create({ seq: 2, key: 'two' });
      expect(await events.scopes.latest().get()).toEqual([{ seq: 2 }]);

      for (const name of ['guarded', 'stripped', 'permissive']) {
        await collections[name].doc('one').create({ name: 'before' });
      }
      await expect(collections.guarded.doc('one').update({ name: 'after' })).rejects.toThrow('Unknown update path');
      await collections.stripped.doc('one').update({ name: 'after' });
      await collections.permissive.doc('one').update({ name: 'after' });
      expect(await collections.stripped.doc('one').getRaw()).toEqual({ name: 'before' });
      expect(await collections.permissive.doc('one').getRaw()).toEqual({ name: 'after' });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);
});

describe('YAML single-field index overrides', () => {
  it('merges overrides across union variants and accepts static fields named item and value', () => {
    const yaml = `
m:
  fields:
    item: { type: string, index: false }
    value: { type: date, index: false }
    choice:
      type: union
      discriminator: kind
      variants:
        first:
          meta: { expiresAt: { type: date, ttl: true } }
        second:
          meta: { expiresAt: { type: date, index: false } }
`;
    expect(generateFirestoreIndexes(parseModelsYaml(yaml)).fieldOverrides).toEqual([
      { collectionGroup: 'm', fieldPath: 'item', indexes: [] },
      { collectionGroup: 'm', fieldPath: 'value', indexes: [] },
      { collectionGroup: 'm', fieldPath: 'choice.meta.expiresAt', ttl: true, indexes: [] },
    ]);
  });

  it.each([
    ['array', 'item', 'index', 'false'],
    ['array', 'item', 'ttl', 'true'],
    ['record', 'value', 'index', 'false'],
    ['record', 'value', 'ttl', 'true'],
  ])('rejects %s %s with %s: %s', (type, child, option, value) => {
    const inline = `m: { fields: { f: { type: ${type}, ${child}: { type: date, ${option}: ${value} } } } }`;
    expect(errorPath(inline)).toBe(`m.fields.f.${child}.${option}`);
    const shorthand = type === 'array' ? 'Timed[]' : 'record(Timed)';
    const named = `types: { Timed: { type: date, ${option}: ${value} } }\nmodels: { m: { fields: { f: '${shorthand}' } } }`;
    expect(errorPath(named)).toBe(`models.m.fields.f.${child}.${option}`);
  });
  it('combines TTL and index exemptions across nested fields and shared collection groups', () => {
    const yaml = `
types: { Expiry: date }
models:
  users:
    name: people
    indexes: [[name, rank desc]]
    fields:
      name: { type: string, index: false }
      metadata:
        expiry: { type: Expiry, ttl: true }
      disabled: { type: date, ttl: true, index: false }
      untouched: { type: int, ttl: false, index: true }
    subcollections:
      posts:
        fields:
          expiry: { type: timestamp, ttl: true }
          title: { type: string, index: false }
  teams:
    subcollections:
      posts:
        fields:
          expiry: { type: timestamp, index: false }
          title: { type: string, index: false }
`;
    const expected = {
      indexes: [{ collectionGroup: 'people', queryScope: 'COLLECTION', fields: [asc('name'), desc('rank')] }],
      fieldOverrides: [
        { collectionGroup: 'people', fieldPath: 'name', indexes: [] },
        { collectionGroup: 'people', fieldPath: 'metadata.expiry', ttl: true, indexes: [
          { order: 'ASCENDING', queryScope: 'COLLECTION' },
          { order: 'DESCENDING', queryScope: 'COLLECTION' },
          { arrayConfig: 'CONTAINS', queryScope: 'COLLECTION' },
        ] },
        { collectionGroup: 'people', fieldPath: 'disabled', ttl: true, indexes: [] },
        { collectionGroup: 'posts', fieldPath: 'expiry', ttl: true, indexes: [] },
        { collectionGroup: 'posts', fieldPath: 'title', indexes: [] },
      ],
    };
    expect(generateFirestoreIndexes(parseModelsYaml(yaml))).toEqual(expected);
    expect(JSON.parse(generateIndexesFromYaml(yaml))).toEqual(expected);
  });

  it.each([
    ['type: string, ttl: true', 'ttl'],
    ['type: timestamp, ttl: yes', 'ttl'],
    ['type: string, index: off', 'index'],
  ])('rejects invalid field options %s', (options, key) => {
    expect(errorPath(`m: { fields: { f: { ${options} } } }`)).toBe(`m.fields.f.${key}`);
  });

  it('omits fieldOverrides without TTL or index exemptions', () => {
    expect(generateIndexesFromYaml('m: { fields: { f: { type: string, index: true, ttl: false } } }'))
      .toBe('{\n  "indexes": []\n}\n');
  });
});

describe('YAML metadata fields and literals', () => {
  it.each(['', ' ', '__proto__', 'constructor', 'prototype'])('rejects reserved or empty metadata field %j', value => {
    const field = JSON.stringify(value);
    for (const [option, path] of [
      [`versionField: ${field}`, 'versionField'],
      [`softDelete: { enabled: false, field: ${field} }`, 'softDelete.field'],
      [`timestamps: { createdAtField: ${field} }`, 'timestamps.createdAtField'],
      [`timestamps: { updatedAtField: ${field} }`, 'timestamps.updatedAtField'],
      [`parentalIdField: ${field}`, 'parentalIdField'],
    ]) {
      expect(errorPath(`m: { ${option} }`)).toBe(`m.${path}`);
    }
  });

  it.each(['"."', '"nested.field"', 'null', '12'])('rejects non-field version and soft-delete names %s', value => {
    expect(errorPath(`m: { versionField: ${value} }`)).toBe('m.versionField');
    expect(errorPath(`m: { softDelete: { field: ${value} } }`)).toBe('m.softDelete.field');
  });

  it.each(['.nan', '.inf', '-.inf'])('rejects non-finite numbers in nested literals (%s)', value => {
    const migration = `m: { migrations: [{ toVersion: 2, ops: [{ op: default, field: a, value: { x: [${value}] } }] }] }`;
    const scope = `m: { scopes: { sample: { where: { a: { eq: [${value}] } } } } }`;
    expect(errorOf(migration)).toMatchObject({ path: 'm.migrations.0.ops.0.value.x.0', message: /finite number/ });
    expect(errorOf(scope)).toMatchObject({ path: 'm.scopes.sample.where.a.eq.0', message: /finite number/ });
  });

  it('accepts finite numeric migration defaults', () => {
    const model = parsedModel('m: { migrations: [{ toVersion: 2, ops: [{ op: default, field: a, value: { x: [-1.5, 0, 2] } }] }] }');
    expect(model.migrations?.[0]?.ops[0]).toEqual({ op: 'default', field: 'a', value: { x: [-1.5, 0, 2] } });
  });
});
