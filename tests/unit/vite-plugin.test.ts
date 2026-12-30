import { execFileSync } from 'node:child_process';
import {
  existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Plugin as VitestPlugin } from 'vitest/config';
import typedFirestoreYaml, { typedFirestoreYaml as namedPlugin } from '../../src/vite';

const PACKAGE = '@blueheartsworkshop/typed-firestore-odm';
const VIRTUAL = 'virtual:typed-firestore-odm/models';
const RESOLVED = '\0' + VIRTUAL;
const root = fileURLToPath(new URL('../../', import.meta.url));
const USERS = `users:
  fields: { name: string, score: int }
  indexes:
    - fields: [name asc, score desc]
  rules: { read: 'true' }
`;

describe('typedFirestoreYaml Vite/Rollup plugin', () => {
  let dir: string;
  let buildContext: { addWatchFile: ReturnType<typeof vi.fn<(file: string) => void>> };

  beforeEach(() => {
    dir = realpathSync(mkdtempSync(join(tmpdir(), 'odm-vite-')));
    buildContext = { addWatchFile: vi.fn() };
  });

  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  function start(options?: Parameters<typeof typedFirestoreYaml>[0]) {
    const plugin = typedFirestoreYaml(options);
    const vitestPlugin: VitestPlugin = plugin;
    expect(vitestPlugin.name).toBe('typed-firestore-odm:yaml');
    plugin.configResolved({ root: dir });
    plugin.buildStart.call(buildContext);
    return plugin;
  }

  function configureDevServer(plugin: ReturnType<typeof typedFirestoreYaml>, entry?: string) {
    const listeners = new Map<string, (file: string) => void>();
    const watcher = {
      add: vi.fn(),
      on: (event: string, listener: (file: string) => void) => { listeners.set(event, listener); },
    };
    const virtualModule = { id: RESOLVED };
    const yamlModule = { id: entry };
    const invalidateModule = vi.fn();
    const error = vi.fn();
    const send = vi.fn();
    plugin.configureServer({
      watcher, moduleGraph: {
        getModuleById: id => id === RESOLVED ? virtualModule : id === entry ? yamlModule : undefined,
        invalidateModule,
      }, config: { logger: { error } }, ws: { send },
    });
    return { listeners, watcher, virtualModule, yamlModule, invalidateModule, error, send };
  }

  function runModule(code: string, assertions: string): void {
    const scope = join(dir, 'node_modules', '@blueheartsworkshop');
    mkdirSync(scope, { recursive: true });
    symlinkSync(root, join(scope, 'typed-firestore-odm'), 'junction');
    writeFileSync(join(dir, 'generated.mjs'), code);
    writeFileSync(join(dir, 'run.mjs'), `
      import assert from 'node:assert/strict';
      import { createMemoryAdapter } from '${PACKAGE}';
      import models, { models as named, config, createTypedDatabase } from './generated.mjs';
      assert.equal(models, named);
      ${assertions}
    `);
    execFileSync(process.execPath, [join(dir, 'run.mjs')], { stdio: 'pipe' });
  }

  it('uses config from the Vite root, watches included YAML, and only writes changed output', () => {
    expect(typedFirestoreYaml).toBe(namedPlugin);
    writeFileSync(join(dir, 'odm.config.yaml'), 'schema: app.yaml\ntypesOut: generated/schema.d.ts\nindexes: indexes.json\nrules: firestore.rules\n');
    writeFileSync(join(dir, 'app.yaml'), 'include: users.yml\n');
    writeFileSync(join(dir, 'users.yml'), USERS);
    writeFileSync(join(dir, 'models.yaml'), 'ignored: {}');
    const plugin = start();
    const types = join(dir, 'generated/schema.d.ts');
    const declaration = readFileSync(types, 'utf8');
    expect(declaration).toContain("declare module '*/app.yaml'");
    expect(declaration).toContain('export type UsersModel');
    expect(declaration).not.toContain('IgnoredModel');
    expect(JSON.parse(readFileSync(join(dir, 'indexes.json'), 'utf8')).indexes).toMatchObject([{ collectionGroup: 'users' }]);
    expect(readFileSync(join(dir, 'firestore.rules'), 'utf8')).toContain('match /users/{docId}');
    expect(buildContext.addWatchFile.mock.calls.flat().sort()).toEqual(
      ['app.yaml', 'odm.config.yaml', 'users.yml'].map(file => join(dir, file)),
    );
    const crlf = declaration.replace(/\n/g, '\r\n');
    writeFileSync(types, crlf);
    utimesSync(types, 1, 1);
    plugin.buildStart.call(buildContext);
    expect(statSync(types).mtimeMs).toBe(1000);
    expect(readFileSync(types, 'utf8')).toBe(crlf);
  });

  it('resolves the virtual module and canonical entry imports and executes the generated ESM', () => {
    const entry = join(dir, 'models.yml');
    writeFileSync(entry, USERS);
    writeFileSync(join(dir, 'other.yml'), 'other: {}');
    symlinkSync(entry, join(dir, 'alias.yaml'));
    const plugin = start();
    const importer = join(dir, 'src', 'main.ts');
    expect(plugin.resolveId(VIRTUAL)).toBe(RESOLVED);
    expect(plugin.resolveId('../models.yml', importer)).toBe(entry.replace(/\\/g, '/'));
    expect(plugin.resolveId('../alias.yaml', importer)).toBe(entry.replace(/\\/g, '/'));
    expect(plugin.resolveId('/models.yml', importer)).toBe(entry.replace(/\\/g, '/'));
    expect(plugin.resolveId('./other.yml', join(dir, 'index.ts'))).toBeNull();
    expect(plugin.load('other.yml')).toBeNull();
    expect(readFileSync(join(dir, 'models.d.ts'), 'utf8')).toContain("declare module '*/models.yml'");
    const code = plugin.load(RESOLVED)!;
    for (const suffix of ['?import', '?v=1', '?v=1&import#fragment']) {
      expect(plugin.resolveId(VIRTUAL + suffix)).toBe(RESOLVED);
      expect(plugin.resolveId('../models.yml' + suffix, importer + '?source=/nested/file#hash')).toBe(entry);
      expect(plugin.load(RESOLVED + suffix)).toBe(code);
      expect(plugin.load(entry + suffix)).toBe(code);
    }
    for (const suffix of ['?raw', '?v=1&url', '?inline', '?worker', '?sharedworker&inline']) {
      expect(plugin.resolveId(VIRTUAL + suffix)).toBeNull();
      expect(plugin.resolveId('../models.yml' + suffix, importer)).toBeNull();
      expect(plugin.load(RESOLVED + suffix)).toBeNull();
      expect(plugin.load(entry + suffix)).toBeNull();
    }
    expect(plugin.load(plugin.resolveId('../models.yml', importer)!)).toBe(code);
    expect(code).toContain(`from '${PACKAGE}/yaml/runtime'`);
    expect(code).not.toMatch(/node:fs|from ['"]yaml['"]/);
    runModule(code, `
      assert.equal(config.models.users.name, 'users');
      const db = createTypedDatabase(createMemoryAdapter());
      assert.equal(db.models.users, models.users);
      await db.collections.users.create({ name: 'Ada', score: 4 }, 'ada');
      const rows = await db.collections.users.where('score', '>', 0).get();
      assert.deepEqual(rows.map(({ id, name }) => ({ id, name })), [{ id: 'ada', name: 'Ada' }]);
    `);
  });

  it('passes registries through to databases built from the generated module', () => {
    writeFileSync(join(dir, 'models.yaml'), `users:
  hooks: { beforeCreate: prefix }
  transforms: { read: uppercase }
  fields: { name: string }
`);
    runModule(start().load(RESOLVED)!, `
      const db = createTypedDatabase(createMemoryAdapter(), {
        hooks: { prefix: data => ({ ...data, name: 'Hi ' + data.name }) },
        transforms: { uppercase: data => ({ ...data, name: data.name.toUpperCase() }) },
      });
      await db.collections.users.create({ name: 'Ada' }, 'ada');
      assert.equal((await db.collections.users.doc('ada').get()).name, 'HI ADA');
    `);
  });

  it('preserves explicit YAML timestamps and per-field update validation when serializing config', () => {
    writeFileSync(join(dir, 'models.yaml'), `docs:
  fields:
    a:
      b: { type: string, immutable: true }
    'a.c': { type: string, validateOnUpdate: true }
    payload: { type: unknown, default: !!timestamp 2025-01-02 }
`);
    runModule(start().load(RESOLVED)!, `
      assert.ok(config.models.docs.fields.payload.default instanceof Date);
      assert.equal(config.models.docs.fields.payload.default.toISOString(), '2025-01-02T00:00:00.000Z');
      assert.ok(Object.hasOwn(models.docs.options.fieldSchemas, 'a.c'));
    `);
  });

  it('ignores config inputs and outputs when the schema is explicit', () => {
    const config = join(dir, 'odm.config.yaml');
    writeFileSync(config, 'schema: missing.yaml\ntypesOut: custom.d.ts\nindexes: indexes.json\nrules: firestore.rules\n');
    writeFileSync(join(dir, 'explicit.yaml'), USERS);
    const plugin = start({ schema: 'explicit.yaml' });
    expect(readFileSync(join(dir, 'explicit.d.ts'), 'utf8')).toContain('UsersModel');
    for (const file of ['custom.d.ts', 'indexes.json', 'firestore.rules']) {
      expect(existsSync(join(dir, file))).toBe(false);
    }
    const { listeners, watcher, error } = configureDevServer(plugin);
    expect(watcher.add.mock.calls.flat(2)).not.toContain(config);
    writeFileSync(config, 'invalid: [unclosed');
    listeners.get('change')!(config);
    expect(error).not.toHaveBeenCalled();
    expect(start({ schema: 'explicit.yaml' }).load(RESOLVED)).toBe(plugin.load(RESOLVED));
  });

  it('falls back to a models directory only when it contains model YAML files', () => {
    const models = join(dir, 'models');
    writeFileSync(models, USERS);
    expect(() => start()).toThrow(/No schema found/);
    rmSync(models);
    mkdirSync(models);
    mkdirSync(join(models, 'nested.yaml'));
    expect(() => start()).toThrow(/No schema found/);
    writeFileSync(join(models, 'users.YML'), USERS);
    expect(start().load(RESOLVED)).toContain('users');
    expect(readFileSync(join(dir, 'models.d.ts'), 'utf8')).toContain('UsersModel');
    expect(buildContext.addWatchFile).toHaveBeenCalledWith(models);
    writeFileSync(join(dir, 'models.yaml'), 'posts: {}');
    expect(start().load(RESOLVED)).toContain('posts');
    expect(readFileSync(join(dir, 'models.d.ts'), 'utf8')).not.toContain('UsersModel');
  });

  it('regenerates when a YAML file is added through a symlinked schema directory', () => {
    const schema = join(dir, 'schemas');
    mkdirSync(schema);
    writeFileSync(join(schema, 'users.yaml'), USERS);
    symlinkSync(schema, join(dir, 'linked'), 'junction');
    const plugin = start({ schema: 'linked' });
    const { listeners, send } = configureDevServer(plugin);
    const added = join(dir, 'linked', 'posts.yml');
    writeFileSync(added, 'posts: {}');
    listeners.get('add')!(added);
    expect(plugin.load(RESOLVED)).toContain('posts');
    expect(send).toHaveBeenCalledWith({ type: 'full-reload' });
  });

  it('supports directories and overrides for output, imports and registration', () => {
    mkdirSync(join(dir, 'schemas'));
    writeFileSync(join(dir, 'schemas/users.yaml'), USERS);
    writeFileSync(join(dir, 'schemas/posts.yml'), 'posts: {}');
    const plugin = start({
      schema: 'schemas', typesOut: 'out/custom.d.ts', virtualModuleId: 'virtual:custom',
      packageName: 'odm-alias', register: false, indexes: 'out/indexes.json', rules: 'out/firestore.rules',
    });
    expect(plugin.resolveId('virtual:custom')).toBe('\0virtual:custom');
    expect(plugin.resolveId('./schemas/users.yaml', join(dir, 'index.ts'))).toBeNull();
    expect(plugin.load('\0virtual:custom')).toContain("from 'odm-alias/yaml/runtime'");
    const declarations = readFileSync(join(dir, 'out/custom.d.ts'), 'utf8');
    expect(declarations).toContain("declare module 'virtual:custom'");
    expect(declarations).toContain('export type UsersModel');
    expect(declarations).toContain('export type PostsModel');
    expect(declarations).not.toMatch(/\.ya?ml' \{|interface Register/);
    expect(existsSync(join(dir, 'out/indexes.json'))).toBe(true);
    expect(existsSync(join(dir, 'out/firestore.rules'))).toBe(true);
    const defaultTypes = start({ schema: 'schemas', moduleSpecifiers: ['custom:models'] });
    expect(defaultTypes.load(RESOLVED)).not.toBeNull();
    expect(readFileSync(join(dir, 'models.d.ts'), 'utf8')).toContain("declare module 'custom:models'");
  });

  it('watches and regenerates for included files and config edits, recovering from invalid YAML', () => {
    const config = join(dir, 'odm.config.yaml');
    const entry = join(dir, 'models.yaml');
    const include = join(dir, 'users.yml');
    writeFileSync(config, 'schema: models.yaml\n');
    writeFileSync(entry, 'include: users.yml\n');
    writeFileSync(include, USERS);
    const plugin = typedFirestoreYaml();
    plugin.configResolved({ root: dir });

    const { listeners, watcher, virtualModule, yamlModule, invalidateModule, error, send } = configureDevServer(plugin, entry);
    expect(watcher.add).toHaveBeenCalledWith(expect.arrayContaining([config, entry, include]));
    const change = listeners.get('change')!;
    const types = join(dir, 'models.d.ts');
    change(join(dir, 'unrelated.yml'));
    expect(invalidateModule).not.toHaveBeenCalled();

    writeFileSync(include, `# comment only\n${USERS}`);
    change(include);
    expect(invalidateModule).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();

    writeFileSync(include, USERS.replace('name: string', 'fullName: string').replace('name asc', 'fullName asc'));
    change(include);
    expect(readFileSync(types, 'utf8')).toContain('fullName: string');
    expect(plugin.load(RESOLVED)).toContain('fullName');
    expect(invalidateModule.mock.calls).toEqual([[virtualModule], [yamlModule]]);
    expect(send).toHaveBeenCalledWith({ type: 'full-reload' });

    invalidateModule.mockClear();
    writeFileSync(include, 'users: [unclosed');
    expect(() => change(include)).not.toThrow();
    expect(error).toHaveBeenCalledWith(expect.stringContaining('invalid YAML'));
    expect(invalidateModule).not.toHaveBeenCalled();
    expect(readFileSync(types, 'utf8')).toContain('fullName: string');
    expect(plugin.load(RESOLVED)).toContain('fullName');

    writeFileSync(include, USERS);
    change(include);
    expect(readFileSync(types, 'utf8')).not.toContain('fullName');
    const added = join(dir, 'posts.yml');
    writeFileSync(entry, 'include: [users.yml, posts.yml]\n');
    change(entry);
    expect(error).toHaveBeenLastCalledWith(expect.stringContaining('file not found'));
    expect(watcher.add).toHaveBeenLastCalledWith(expect.arrayContaining([added]));
    writeFileSync(added, 'posts: {}');
    listeners.get('add')!(added);
    expect(readFileSync(types, 'utf8')).toContain('export type PostsModel');

    writeFileSync(config, 'schema: posts.yml\ntypesOut: generated/posts.d.ts\n');
    change(config);
    expect(watcher.add).toHaveBeenLastCalledWith(expect.arrayContaining([added, config]));
    expect(plugin.resolveId('./models.yaml', join(dir, 'index.ts'))).toBeNull();
    expect(plugin.resolveId('./posts.yml', join(dir, 'index.ts'))).toBe(added);
    expect(readFileSync(join(dir, 'generated/posts.d.ts'), 'utf8')).toContain('export type PostsModel');
  });

  it('watches canonical config and fallback paths through symlinks', () => {
    const schema = join(dir, 'schemas');
    mkdirSync(schema);
    const fallback = join(schema, 'fallback.yml');
    const config = join(schema, 'config.yml');
    writeFileSync(fallback, USERS);
    symlinkSync(fallback, join(dir, 'models.yaml'));
    const plugin = start();
    const { listeners, watcher } = configureDevServer(plugin);
    const fallbackYml = join(schema, 'secondary.yml');
    writeFileSync(fallbackYml, 'secondary: {}');
    symlinkSync(fallbackYml, join(dir, 'models.yml'));
    listeners.get('add')!(fallbackYml);
    expect(watcher.add).toHaveBeenLastCalledWith(expect.arrayContaining([fallbackYml]));
    writeFileSync(config, 'schema: models.yml\n');
    symlinkSync(config, join(dir, 'odm.config.yaml'));
    listeners.get('add')!(config);
    expect(plugin.load(RESOLVED)).toContain('secondary');
  });

  it('watches a newly included file when its error path has a YAML subpath', () => {
    const entry = join(dir, 'models.yaml');
    const include = join(dir, 'extra.yaml');
    writeFileSync(entry, USERS);
    const plugin = start();
    const { listeners, watcher, error } = configureDevServer(plugin, entry);
    const change = listeners.get('change')!;
    writeFileSync(include, 'include: 123\n');
    writeFileSync(entry, 'include: extra.yaml\nmodels:\n  users: {}\n');
    change(entry);
    expect(error).toHaveBeenLastCalledWith(expect.stringContaining(`${include}: include:`));
    expect(watcher.add).toHaveBeenLastCalledWith(expect.arrayContaining([include]));
    writeFileSync(include, 'posts: {}\n');
    change(include);
    expect(plugin.load(RESOLVED)).toContain('posts');
  });

  it('rejects outputs that would overwrite YAML inputs', () => {
    writeFileSync(join(dir, 'models.yaml'), USERS);
    expect(() => start({ typesOut: 'models.yaml' })).toThrow(/would overwrite the input file/);
    expect(readFileSync(join(dir, 'models.yaml'), 'utf8')).toBe(USERS);
  });

  it('ships a browser-safe runtime dependency graph', () => {
    const visited = new Set<string>();
    const verify = (entry: string) => {
      if (visited.has(entry)) return;
      visited.add(entry);
      const code = readFileSync(entry, 'utf8');
      expect(code).not.toMatch(/node:fs|YAMLParseError/);
      for (const [, specifier] of code.matchAll(/^(?:import|export) [^\n]*?\bfrom ['"]([^'"]+)['"]/gm)) {
        expect(specifier).toMatch(/^\./);
        verify(resolve(dirname(entry), specifier!));
      }
    };
    verify(join(root, 'dist/yaml/runtime.mjs'));
  });

  it('loads and runs both published Vite entrypoints', () => {
    writeFileSync(join(dir, 'models.yaml'), USERS);
    execFileSync(process.execPath, ['--input-type=module', '-e', `
      import assert from 'node:assert/strict';
      import { createRequire } from 'node:module';
      import esm, { typedFirestoreYaml } from './dist/vite/index.mjs';
      const cjs = createRequire(import.meta.url)('./dist/vite/index.cjs');
      assert.equal(esm, typedFirestoreYaml);
      assert.equal(cjs.default, cjs.typedFirestoreYaml);
      for (const factory of [esm, cjs.default]) {
        const plugin = factory();
        plugin.configResolved({ root: process.argv[1] });
        plugin.buildStart.call({ addWatchFile() {} });
        assert.match(plugin.load(plugin.resolveId(${JSON.stringify(VIRTUAL)})), /users/);
      }
    `, dir], { cwd: root, stdio: 'pipe' });
  });
});
