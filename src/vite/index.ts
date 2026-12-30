import { existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, resolve, sep } from 'node:path';
import { generateTypeDeclarations } from '../codegen/dts';
import { DEFAULT_PACKAGE, generateFirestoreIndexes, quote } from '../codegen/generator';
import { listModelYamlFiles, loadModels, loadOdmConfig } from '../codegen/loader';
import { assertDistinctOutputs, readIfExists, resolveExistingPath } from '../codegen/output-files';
import { generateFirestoreRules } from '../codegen/rules';
import { YamlModelError } from '../codegen/types';
import type { ModelSpec, ModelsConfig } from '../codegen/types';
import { serializeModelsConfig } from '../yaml/config-json';

export interface TypedFirestoreYamlPluginOptions {
  readonly schema?: string;
  readonly typesOut?: string;
  readonly register?: boolean;
  readonly packageName?: string;
  readonly moduleSpecifiers?: readonly string[];
  readonly virtualModuleId?: string;
  readonly indexes?: string;
  readonly rules?: string;
}

interface WatchContext {
  addWatchFile(file: string): void;
}

interface DevServerLike<Module> {
  watcher: {
    add(paths: string[]): unknown;
    on(event: 'change' | 'add' | 'unlink', listener: (path: string) => void): unknown;
  };
  moduleGraph: {
    getModuleById(id: string): Module | undefined;
    invalidateModule(module: Module): void;
  };
  config: { logger: { error(message: string): void } };
  ws?: { send(payload: { type: 'full-reload' }): void };
}

export interface VitePluginLike {
  name: string;
  enforce: 'pre';
  configResolved(config: { root: string }): void;
  buildStart(this: WatchContext): void;
  resolveId(source: string, importer?: string): string | null;
  load(id: string): string | null;
  configureServer<Module>(server: DevServerLike<Module>): void;
}

const YAML_FILE = /\.ya?ml$/i;
const ASSET_QUERY = /(?:^|&)(?:raw|url|inline|worker|sharedworker)(?:[=&]|$)/;
const vitePath = (path: string): string => path.split(sep).join('/');

function moduleId(id: string): string | undefined {
  const withoutHash = id.split('#', 1)[0]!;
  const queryStart = withoutHash.indexOf('?');
  if (queryStart === -1) return withoutHash;
  return ASSET_QUERY.test(withoutHash.slice(queryStart + 1)) ? undefined : withoutHash.slice(0, queryStart);
}

function requiresRegistry(models: Readonly<Record<string, ModelSpec>>): boolean {
  return Object.values(models).some(model =>
    Object.keys(model.hooks ?? {}).length > 0 || Object.keys(model.transforms ?? {}).length > 0 ||
    (model.subcollections !== undefined && requiresRegistry(model.subcollections)),
  );
}

function moduleSource(config: ModelsConfig, packageName: string): string {
  const models = requiresRegistry(config.models)
    // Delay creation of the default models so consumers may supply registries to createTypedDatabase.
    ? `let defaultModels;
export const models = Object.defineProperties({}, Object.fromEntries(Object.keys(config.models).map(key => [
  key, { enumerable: true, get: () => (defaultModels ??= buildModelsFromConfig(config))[key] },
])));`
    : 'export const models = buildModelsFromConfig(config);';
  const { json, tag } = serializeModelsConfig(config);
  const runtimeImports = tag === undefined ? 'buildModelsFromConfig' : 'buildModelsFromConfig, deserializeModelsConfig';
  const configExpression = tag === undefined
    ? `JSON.parse(${quote(json)})`
    : `deserializeModelsConfig(${quote(json)}, ${quote(tag)})`;
  return `import { createDatabase } from ${quote(packageName)};
import { ${runtimeImports} } from ${quote(`${packageName}/yaml/runtime`)};

export const config = ${configExpression};
${models}
export function createTypedDatabase(adapter, options) {
  return createDatabase(adapter, options === undefined ? models : buildModelsFromConfig(config, options));
}
export default models;
`;
}

export function typedFirestoreYaml(options: TypedFirestoreYamlPluginOptions = {}): VitePluginLike {
  const virtualId = options.virtualModuleId ?? 'virtual:typed-firestore-odm/models';
  const resolvedVirtualId = `\0${virtualId}`;
  let root = process.cwd();
  let current: { entry: string | undefined; code: string } | undefined;
  let watched = new Set<string>();
  let schemaDir: string | undefined;
  let logDevError: ((error: unknown) => void) | undefined;

  const configFiles = () => ['odm.config.yaml', 'odm.config.yml'].map(file => resolve(root, file));
  const fallbackSchemas = () => ['models.yaml', 'models.yml'].map(file => resolve(root, file));
  const fallbackDir = () => resolve(root, 'models');

  function regenerate(): void {
    const odm = options.schema === undefined ? loadOdmConfig(root) : undefined;
    let schema = options.schema ?? odm?.config.schema ?? fallbackSchemas().find(file => existsSync(file));
    if (schema === undefined) {
      const dir = fallbackDir();
      if (statSync(dir, { throwIfNoEntry: false })?.isDirectory() && listModelYamlFiles(dir).length > 0) schema = dir;
    }
    if (schema === undefined) throw new Error('No schema found. Set schema or add odm.config.yaml, models.yaml, models.yml, or YAML files in models/.');
    const selected = resolve(root, schema);
    const input = resolveExistingPath(selected);
    watched.add(selected);
    watched.add(input);
    const isDir = statSync(input).isDirectory();
    schemaDir = isDir ? input : undefined;
    const loaded = loadModels(input);
    watched = new Set([...loaded.files, selected, input, ...(odm ? [odm.configPath] : [])]);
    const sourceFile = basename(schema);
    const entry = isDir ? undefined : vitePath(input);
    const packageName = options.packageName ?? DEFAULT_PACKAGE;
    const moduleSpecifiers = options.moduleSpecifiers ?? (isDir ? [virtualId] : [`*/${sourceFile}`, virtualId]);
    const typesOut = resolve(root, options.typesOut ?? odm?.config.typesOut ??
      (isDir ? 'models.d.ts' : `${sourceFile.replace(YAML_FILE, '')}.d.ts`));
    const indexes = options.indexes === undefined ? odm?.config.indexes : resolve(root, options.indexes);
    const rules = options.rules === undefined ? odm?.config.rules : resolve(root, options.rules);
    assertDistinctOutputs([...watched, ...configFiles()], [typesOut, indexes, rules]);
    const outputs: [string, string][] = [[typesOut, generateTypeDeclarations(loaded.config, {
      sourceFile, packageName, moduleSpecifiers, register: options.register ?? true,
    })]];
    if (indexes !== undefined) outputs.push([indexes, `${JSON.stringify(generateFirestoreIndexes(loaded.config), null, 2)}\n`]);
    if (rules !== undefined) outputs.push([rules, generateFirestoreRules(loaded.config, { sourceFile })]);
    const code = moduleSource(loaded.config, packageName);
    for (const [file, content] of outputs) {
      if (readIfExists(file)?.replace(/\r\n/g, '\n') === content) continue;
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, content);
    }
    current = { entry, code };
  }

  function refresh(): void {
    try {
      regenerate();
    } catch (error) {
      if (logDevError === undefined) throw error;
      if (error instanceof YamlModelError && error.path !== undefined) {
        const file = error.path.replace(/: .*$/s, '');
        if (isAbsolute(file) && YAML_FILE.test(file)) {
          watched.add(file);
          watched.add(resolveExistingPath(file));
        }
      }
      logDevError(error);
    }
  }

  return {
    name: 'typed-firestore-odm:yaml',
    enforce: 'pre',
    configResolved(config) {
      root = config.root;
    },
    buildStart() {
      refresh();
      for (const file of watched) this.addWatchFile(file);
      if (schemaDir !== undefined) this.addWatchFile(schemaDir);
    },
    resolveId(source, importer) {
      const id = moduleId(source);
      if (id === undefined) return null;
      source = id;
      if (source === virtualId) return resolvedVirtualId;
      const entry = current?.entry;
      if (entry === undefined || !YAML_FILE.test(source)) return null;
      importer = importer?.split(/[?#]/, 1)[0];
      const from = importer === undefined || !isAbsolute(importer) ? root : dirname(importer);
      const candidate = vitePath(resolveExistingPath(isAbsolute(source) ? source : resolve(from, source)));
      if (candidate === entry) return entry;
      // In Vite, a leading slash can be relative to the project root.
      if (source.startsWith('/') && vitePath(resolveExistingPath(resolve(root, `.${source}`))) === entry) return entry;
      return null;
    },
    load(id) {
      const cleanId = moduleId(id);
      if (cleanId !== undefined && (cleanId === resolvedVirtualId || cleanId === current?.entry)) return current?.code ?? null;
      return null;
    },
    configureServer(server) {
      logDevError = error => server.config.logger.error(`[typed-firestore-odm] ${String(error)}`);
      const autoFiles = () => options.schema === undefined ? [...configFiles(), ...fallbackSchemas()] : [];
      const watchFiles = () => {
        const paths = [...watched, ...autoFiles(), ...(schemaDir === undefined ? [] : [schemaDir])];
        if (options.schema === undefined) paths.push(fallbackDir());
        return server.watcher.add([...new Set([...paths, ...paths.map(resolveExistingPath)])]);
      };
      const onChange = (path: string) => {
        const file = resolve(path);
        const realFile = resolveExistingPath(file);
        const parent = resolveExistingPath(dirname(file));
        if (!watched.has(file) && !watched.has(realFile) && !autoFiles().some(input => resolveExistingPath(input) === realFile) &&
            !(YAML_FILE.test(file) && (parent === schemaDir ||
              (options.schema === undefined && parent === resolveExistingPath(fallbackDir()))))) return;
        const before = current;
        refresh();
        watchFiles();
        if (current?.code === before?.code && current?.entry === before?.entry) return;
        let invalidated = false;
        for (const id of new Set([resolvedVirtualId, before?.entry, current?.entry])) {
          if (id === undefined) continue;
          const module = server.moduleGraph.getModuleById(id);
          if (module === undefined) continue;
          server.moduleGraph.invalidateModule(module);
          invalidated = true;
        }
        if (invalidated) server.ws?.send({ type: 'full-reload' });
      };
      if (current === undefined) refresh();
      watchFiles();
      server.watcher.on('change', onChange);
      server.watcher.on('add', onChange);
      server.watcher.on('unlink', onChange);
    },
  };
}

export default typedFirestoreYaml;
