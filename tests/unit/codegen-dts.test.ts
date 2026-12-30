import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { generateTypeDeclarations, generateTypesFromYaml, parseModelsYaml } from '../../src/codegen';
import { typedFirestoreYaml } from '../../src/vite';

const PACKAGE = '@blueheartsworkshop/typed-firestore-odm';
const VIRTUAL = 'virtual:typed-firestore-odm/models';
const root = fileURLToPath(new URL('../../', import.meta.url));
const YAML = `
users:
  softDelete: true
  fields:
    name: string
    ratio: number
    visits: int
    enabled: boolean
    joined: date
    lastSeen: timestamp
    parent: ref(users)
    payload: unknown
    role: enum(admin, member) = member
    tags: string[]
    scores: { type: record, value: int }
    profile:
      city: string
    payment:
      type: union
      discriminator: kind
      variants:
        cash: { change: number }
        card: { lastFour: string }
    display: { type: string, readOnly: true }
    secret: { type: string, writeOnly: true }
    invitation: { type: string, createOnly: true }
    bio: { type: string, optional: true, nullable: true }
  scopes:
    admins: { where: { role: admin } }
    byCity: { where: { profile.city: $city }, limit: $count }
  subcollections:
    notes:
      injectId: false
      fields:
        text: string
`;

describe('YAML type declarations', () => {
  it('represents every field kind and nested model', () => {
    const declarations = generateTypesFromYaml(YAML, { sourceFile: 'models.yaml' });
    expect(declarations).toBe(generateTypeDeclarations(parseModelsYaml(YAML), { sourceFile: 'models.yaml' }));
    for (const part of [
      'name: string', 'ratio: number', 'visits: number', 'enabled: boolean', 'joined: Date',
      'lastSeen: Date | TimestampLike', 'parent: string', 'payload: unknown', "role: 'admin' | 'member'",
      'tags: Array<string>', 'scores: Record<string, number>', 'profile: { city: string }',
      "payment: { kind: 'cash'; change: number } | { kind: 'card'; lastFour: string }",
      'readonly notes: UsersNotesModel', 'readonly users: UsersModel', "  'notes',\n  UsersNotesSchemas,\n  Record<string, never>,\n  false,",
    ]) expect(declarations).toContain(part);
    expect(declarations).toContain('// Source: models.yaml');
  });

  it('preserves field modifiers in the base, get, set and create schemas', () => {
    const declarations = generateTypesFromYaml(YAML);
    const schemas = declarations.split('type UsersSchemas = SchemaSet<\n')[1]!.split('\n>;')[0]!.split('\n');
    const [base, get, set, create] = schemas;
    expect(base).toContain('display: string; secret: string; invitation: string; bio?: string | null');
    expect(get).toContain('readonly id: string');
    expect(get).toContain('display: string; invitation: string; bio?: string | null');
    expect(get).not.toContain('secret:');
    expect(set).toContain('secret: string; bio?: string | null');
    expect(set).not.toMatch(/display:|invitation:/);
    expect(create).toContain('secret: string; invitation: string; bio?: string | null');
    expect(create).not.toContain('display:');
    for (const schema of schemas) {
      expect(schema).toContain("role?: 'admin' | 'member'");
      expect(schema).toContain("role: 'admin' | 'member'");
    }
  });

  it('preserves optional record values in both input and output schemas', () => {
    const declarations = generateTypesFromYaml(`
users:
  fields:
    scores: { type: record, value: { type: int, optional: true } }
`);
    const schemas = declarations.split('type UsersSchemas = SchemaSet<\n')[1]!.split('\n>;')[0]!;
    for (const schema of schemas.split('\n')) {
      expect(schema.match(/scores: Record<string, number \| undefined>/g)).toHaveLength(2);
    }
  });

  it('declares scopes, soft deletion, Register, and both import styles', () => {
    const declarations = generateTypesFromYaml(YAML);
    expect(declarations).toContain('readonly admins: (query: ScopeQuery<UsersSchemas, true>) =>');
    expect(declarations).toContain('params: { readonly city: unknown; readonly count: unknown }');
    expect(declarations).toMatch(/\n  true\n>;/);
    expect(declarations).toContain(`declare module '${PACKAGE}/yaml'`);
    const ambient = generateTypesFromYaml(YAML, {
      packageName: 'custom-package', moduleSpecifiers: ['*/models.yaml', VIRTUAL, VIRTUAL],
    });
    expect(ambient.match(new RegExp(`declare module '${VIRTUAL}'`, 'g'))).toHaveLength(1);
    expect(ambient).toContain("declare module '*/models.yaml'");
    expect(ambient).toContain('export const config: ModelsConfig;');
    expect(ambient).toContain('createTypedDatabase(adapter: FirestoreAdapter, options?: RuntimeYamlOptions): Database<GeneratedModels>;');
    expect(ambient).toContain('export default models;');
    expect(ambient).toContain("from 'custom-package/yaml/runtime'");
    expect(ambient).toContain('declare namespace TypedFirestoreOdmYaml');
    expect(ambient).toContain(`interface Register { readonly models: import('${VIRTUAL}').GeneratedModels; }`);
    expect(generateTypesFromYaml(YAML, { moduleSpecifiers: ['*/models.yaml'] }))
      .toContain("interface Register { readonly models: import('*/models.yaml').GeneratedModels; }");
    expect(generateTypesFromYaml(YAML, { register: false, moduleSpecifiers: [VIRTUAL] })).not.toContain('interface Register');
    expect(generateTypesFromYaml(YAML, { register: false })).not.toContain('interface Register');
  });

  it.each(['', ' \t'])('rejects empty package names and module specifiers (%j)', (empty) => {
    expect(() => generateTypesFromYaml(YAML, { packageName: empty })).toThrow(/packageName must not be empty/);
    expect(() => generateTypeDeclarations({ models: {}, packageName: empty })).toThrow(/packageName must not be empty/);
    expect(() => generateTypesFromYaml(YAML, { moduleSpecifiers: [VIRTUAL, empty] })).toThrow(/moduleSpecifier must not be empty/);
  });

  it('rejects generated name collisions, unsafe keys and relative ambient module names', () => {
    expect(() => generateTypesFromYaml('users: {}\nUsers: {}')).toThrow(/already taken/);
    expect(() => generateTypesFromYaml('date: {}')).toThrow(/reserved built-in type/);
    expect(() => generateTypeDeclarations({ models: {
      users: { name: 'users', fields: { nested: { kind: 'object', fields: { constructor: { kind: 'string' as const } } } } },
    } })).toThrow(/unsafe field name "constructor"/);
    expect(() => generateTypesFromYaml(YAML, { moduleSpecifiers: ['./models.yaml'] })).toThrow(/non-relative specifier/);
  });

  it('typechecks loaded, parsed and imported models with tsc', () => {
    const dir = mkdtempSync(join(tmpdir(), 'odm-declaration-types-'));
    const declaration = join(dir, 'models.d.ts');
    const consumer = join(dir, 'consumer.ts');
    try {
      const scope = join(dir, 'node_modules', '@blueheartsworkshop');
      mkdirSync(scope, { recursive: true });
      symlinkSync(root, join(scope, 'typed-firestore-odm'), 'junction');
      writeFileSync(join(dir, 'package.json'), '{"type":"module"}');
      writeFileSync(join(dir, 'models.yaml'), YAML);
      const tsconfig = join(dir, 'tsconfig.json');
      writeFileSync(tsconfig, JSON.stringify({
        extends: join(root, 'tsconfig.json'),
        compilerOptions: { skipLibCheck: false },
        include: [],
        files: [declaration, consumer],
      }));
      const plugin = typedFirestoreYaml();
      plugin.configResolved({ root: dir });
      plugin.buildStart.call({ addWatchFile() {} });

      const imports = `
        import { createMemoryAdapter } from '${PACKAGE}';
        import { defineDatabaseFromYaml, loadDatabaseFromFile } from '${PACKAGE}/yaml';
        import { defineDatabaseFromConfig } from '${PACKAGE}/yaml/runtime';
      `;
      const queries = (expression: string) => `
        {
          const { users } = ${expression}.collections;
          users.where('name', '==', 'Ada');
          users.where('profile.city', '==', 'Seoul');
          users.scopes.admins().where('visits', '>', 1);
          users.scopes.byCity({ city: 'Seoul', count: 3 });
          users.scopes.active();
          users.scopes.trashed();
          users.doc('ada').subcollection('notes').where('text', '==', 'hello');
          // @ts-expect-error misspelled field
          users.where('naem', '==', 'Ada');
          // @ts-expect-error misspelled dot path
          users.where('profile.ctiy', '==', 'Seoul');
          // @ts-expect-error patch paths are checked too
          users.doc('ada').update({ 'profile.ctiy': 'Seoul' });
          // @ts-expect-error a parameter is required
          users.scopes.byCity({ city: 'Seoul' });
          // @ts-expect-error injectId is disabled on notes
          users.doc('ada').subcollection('notes').where('id', '==', 'a');
        }
      `;
      const loaderQueries = queries('loadDatabaseFromFile("models.yaml", createMemoryAdapter())') +
        queries('defineDatabaseFromYaml("", createMemoryAdapter())');
      const check = (contents: string) => {
        writeFileSync(consumer, imports + contents);
        expect(execFileSync(process.execPath, [join(root, 'node_modules/typescript/bin/tsc'), '--noEmit', '-p', tsconfig], {
          encoding: 'utf8', stdio: 'pipe',
        })).toBe('');
      };
      check(`
        import models, { config, createTypedDatabase } from '${VIRTUAL}';
        import yamlModels, { createTypedDatabase as createDirectDatabase } from './models.yaml';
        models.users.scopes.admins;
        yamlModels.users.scopes.admins;
        ${loaderQueries}
        ${queries('defineDatabaseFromConfig(config, createMemoryAdapter())')}
        ${queries('createTypedDatabase(createMemoryAdapter(), { hooks: {}, transforms: {} })')}
        ${queries('createDirectDatabase(createMemoryAdapter())')}
      `);
      const registered = generateTypesFromYaml(YAML);
      for (const entry of ['/yaml', '/yaml/runtime']) {
        writeFileSync(declaration, registered.replace(`'${PACKAGE}/yaml'`, `'${PACKAGE}${entry}'`));
        check(`import type { ModelsConfig } from '${PACKAGE}/yaml/runtime';
          declare const config: ModelsConfig;
          ${loaderQueries}
          ${queries('defineDatabaseFromConfig(config, createMemoryAdapter())')}
        `);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 45_000);
});
