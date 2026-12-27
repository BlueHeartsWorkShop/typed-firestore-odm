import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { runCli } from '../../src/cli';
import { generateFromYaml, parseModelsYaml, YamlModelError } from '../../src/codegen';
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
