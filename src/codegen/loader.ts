import { readFileSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { parse } from 'yaml';
import { parseModelsObject } from './parser';
import { asMap, isOneOf } from './shorthand';
import type { YamlMap } from './shorthand';
import { YamlModelError } from './types';
import type { ModelsConfig, SchemaLibrary } from './types';

const MAX_INCLUDE_DEPTH = 16;
const MAX_FILES = 128;
const WRAPPER_KEYS = ['schema', 'packageName', 'types', 'roles', 'models', 'seeds', 'include', 'autoIndexes'];
const CONFIG_NAMES = ['odm.config.yaml', 'odm.config.yml'];

export interface LoadedModels {
  readonly config: ModelsConfig;
  /** Every file that contributed to `config` (deduplicated, for `--watch`). */
  readonly files: readonly string[];
}

export interface OdmConfig {
  /** YAML file or models directory, resolved relative to the config file. */
  readonly schema: string;
  readonly out?: string;
  readonly typesOnly?: boolean;
  readonly typesOut?: string;
  readonly schemaLibrary?: SchemaLibrary;
  readonly indexes?: string;
  readonly autoIndexes?: boolean;
  readonly rules?: string;
  readonly rulesTest?: string;
  readonly jsonSchema?: string;
  readonly openapi?: string;
  readonly fixtures?: string;
  readonly importExtension?: '' | '.js' | '.ts';
}

interface Accumulator {
  types: Record<string, unknown>;
  roles: Record<string, unknown>;
  models: Record<string, unknown>;
  seeds: Record<string, unknown>;
  schema?: unknown;
  packageName?: unknown;
  autoIndexes?: unknown;
  typeOrigin: Map<string, string>;
  roleOrigin: Map<string, string>;
  modelOrigin: Map<string, string>;
  seedOrigin: Map<string, string>;
  files: string[];
  seen: Set<string>;
}

const newAccumulator = (): Accumulator => ({
  types: {}, roles: {}, models: {}, seeds: {}, typeOrigin: new Map(), roleOrigin: new Map(), modelOrigin: new Map(), seedOrigin: new Map(), files: [], seen: new Set(),
});

function readYaml(file: string): unknown {
  let text: string;
  try {
    text = readFileSync(file, 'utf8');
  } catch (error) {
    throw new YamlModelError(`cannot read file: ${(error as Error).message}`, file);
  }
  try {
    return parse(text, { maxAliasCount: 50, uniqueKeys: true });
  } catch (error) {
    throw new YamlModelError(`invalid YAML: ${(error as Error).message}`, file);
  }
}

function canonical(file: string): string {
  try {
    return realpathSync(file);
  } catch {
    throw new YamlModelError('file not found', file);
  }
}

function mergeEntries(
  into: Record<string, unknown>,
  origin: Map<string, string>,
  value: unknown,
  label: string,
  file: string,
): void {
  if (value === undefined || value === null) return;
  for (const [key, entry] of Object.entries(asMap(value, `${file}: ${label}`))) {
    const previous = origin.get(key);
    if (previous !== undefined) {
      throw new YamlModelError(`duplicate ${label.replace(/s$/, '')} "${key}" (also defined in ${previous})`, `${file}: ${label}.${key}`);
    }
    origin.set(key, file);
    Object.defineProperty(into, key, { value: entry, enumerable: true, writable: true, configurable: true });
  }
}

function setMeta(acc: Accumulator, key: 'schema' | 'packageName' | 'autoIndexes', value: unknown, file: string): void {
  if (value === undefined) return;
  if (acc[key] !== undefined && acc[key] !== value) {
    throw new YamlModelError(`conflicting "${key}" across files`, `${file}: ${key}`);
  }
  acc[key] = value;
}

function loadInto(acc: Accumulator, file: string, stack: readonly string[]): void {
  const real = canonical(file);
  if (stack.includes(real)) {
    throw new YamlModelError(`circular include: ${[...stack, real].join(' -> ')}`, file);
  }
  if (stack.length >= MAX_INCLUDE_DEPTH) {
    throw new YamlModelError(`include depth exceeds ${MAX_INCLUDE_DEPTH}`, file);
  }
  // A file included twice (diamond) is merged once.
  if (acc.seen.has(real)) return;
  if (acc.seen.size >= MAX_FILES) throw new YamlModelError(`more than ${MAX_FILES} YAML files loaded`, file);
  acc.seen.add(real);
  acc.files.push(real);

  const document = readYaml(real);
  const root = asMap(document ?? {}, real);
  const hasModelsEnvelope = Object.hasOwn(root, 'models') || Object.hasOwn(root, 'types') || Object.hasOwn(root, 'include') || Object.hasOwn(root, 'seeds');
  if (!hasModelsEnvelope) {
    // A bare model map is only valid as the sole definition; treat it as `models`.
    mergeEntries(acc.models, acc.modelOrigin, root, 'models', real);
    return;
  }
  for (const key of Object.keys(root)) {
    if (!WRAPPER_KEYS.includes(key)) throw new YamlModelError(`unknown top-level key "${key}"`, `${real}: ${key}`);
  }

  const { include } = root;
  if (include !== undefined) {
    const list = typeof include === 'string' ? [include] : include;
    if (!Array.isArray(list) || list.some(item => typeof item !== 'string' || item === '')) {
      throw new YamlModelError('expected a path or list of paths', `${real}: include`);
    }
    for (const item of list as string[]) loadInto(acc, resolve(dirname(real), item), [...stack, real]);
  }
  setMeta(acc, 'schema', root.schema, real);
  setMeta(acc, 'packageName', root.packageName, real);
  setMeta(acc, 'autoIndexes', root.autoIndexes, real);
  mergeEntries(acc.types, acc.typeOrigin, root.types, 'types', real);
  mergeEntries(acc.roles, acc.roleOrigin, root.roles, 'roles', real);
  mergeEntries(acc.models, acc.modelOrigin, root.models, 'models', real);
  mergeEntries(acc.seeds, acc.seedOrigin, root.seeds, 'seeds', real);
}

function finish(acc: Accumulator): LoadedModels {
  const envelope: YamlMap = { models: acc.models };
  if (acc.schema !== undefined) envelope.schema = acc.schema;
  if (acc.packageName !== undefined) envelope.packageName = acc.packageName;
  if (acc.autoIndexes !== undefined) envelope.autoIndexes = acc.autoIndexes;
  if (Object.keys(acc.types).length > 0) envelope.types = acc.types;
  if (Object.keys(acc.roles).length > 0) envelope.roles = acc.roles;
  if (Object.keys(acc.seeds).length > 0) envelope.seeds = acc.seeds;
  return { config: parseModelsObject(envelope, true), files: acc.files };
}

/** Loads a YAML file, following its top-level `include` entries, and merges everything into one config. */
export function loadModelsFromFile(entryPath: string): LoadedModels {
  const acc = newAccumulator();
  loadInto(acc, resolve(entryPath), []);
  return finish(acc);
}

export function listModelYamlFiles(dir: string): string[] {
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch (error) {
    throw new YamlModelError(`cannot read directory: ${(error as Error).message}`, dir);
  }
  return names
    .filter(name => !name.startsWith('.') && /\.ya?ml$/i.test(name) && !CONFIG_NAMES.includes(name))
    .filter(name => {
      try {
        return statSync(join(dir, name)).isFile();
      } catch {
        return false;
      }
    })
    .sort();
}

/** Loads every `*.yaml` / `*.yml` file in `dirPath` (except `odm.config.*`) and merges them. */
export function loadModelsFromDir(dirPath: string): LoadedModels {
  const dir = resolve(dirPath);
  const yamlFiles = listModelYamlFiles(dir);
  if (yamlFiles.length === 0) throw new YamlModelError('no YAML files found', dir);
  const acc = newAccumulator();
  for (const name of yamlFiles) loadInto(acc, join(dir, name), []);
  return finish(acc);
}

/** Auto-detects a file or a directory. */
export function loadModels(pathOrDir: string): LoadedModels {
  let stat;
  try {
    stat = statSync(pathOrDir);
  } catch {
    throw new YamlModelError('path not found', pathOrDir);
  }
  return stat.isDirectory() ? loadModelsFromDir(pathOrDir) : loadModelsFromFile(pathOrDir);
}

const CONFIG_KEYS = ['schema', 'out', 'typesOnly', 'typesOut', 'schemaLibrary', 'indexes', 'autoIndexes', 'rules', 'rulesTest', 'jsonSchema', 'openapi', 'fixtures', 'importExtension'];

/** Loads `odm.config.yaml|yml` from a file path, a directory, or the current directory. */
export function loadOdmConfig(configPathOrDir?: string): { config: OdmConfig; configPath: string } | undefined {
  const target = resolve(configPathOrDir ?? process.cwd());
  let configPath: string | undefined;
  let stat;
  try {
    stat = statSync(target);
  } catch {
    if (configPathOrDir !== undefined) throw new YamlModelError('config path not found', target);
    return undefined;
  }
  if (stat.isDirectory()) {
    configPath = CONFIG_NAMES.map(name => join(target, name)).find(file => {
      try {
        return statSync(file).isFile();
      } catch {
        return false;
      }
    });
    if (configPath === undefined) return undefined;
  } else {
    configPath = target;
  }

  const document = readYaml(configPath);
  const map = asMap(document ?? {}, configPath);
  for (const key of Object.keys(map)) {
    if (!CONFIG_KEYS.includes(key)) throw new YamlModelError(`unknown option "${key}"`, `${configPath}: ${key}`);
  }
  const base = dirname(configPath);
  const text = (key: string, required = false): string | undefined => {
    const value = map[key];
    if (value === undefined) {
      if (required) throw new YamlModelError('required', `${configPath}: ${key}`);
      return undefined;
    }
    if (typeof value !== 'string' || value.trim() === '') {
      throw new YamlModelError('expected a non-empty string', `${configPath}: ${key}`);
    }
    return value;
  };
  const schema = resolve(base, text('schema', true)!);
  const typesOnly = map.typesOnly;
  if (typesOnly !== undefined && typeof typesOnly !== 'boolean') {
    throw new YamlModelError('expected a boolean', `${configPath}: typesOnly`);
  }
  const autoIndexes = map.autoIndexes;
  if (autoIndexes !== undefined && typeof autoIndexes !== 'boolean') {
    throw new YamlModelError('expected a boolean', `${configPath}: autoIndexes`);
  }
  const library = map.schemaLibrary;
  if (library !== undefined && !isOneOf(['zod', 'valibot'] as const, library)) {
    throw new YamlModelError('expected "zod" or "valibot"', `${configPath}: schemaLibrary`);
  }
  const ext = map.importExtension;
  if (ext !== undefined && !isOneOf(['', '.js', '.ts'] as const, ext)) {
    throw new YamlModelError('expected "", ".js" or ".ts"', `${configPath}: importExtension`);
  }
  const optionalPath = (key: string): string | undefined => {
    const value = text(key);
    return value === undefined ? undefined : resolve(base, value);
  };
  const config: OdmConfig = {
    schema,
    ...(map.out === undefined ? {} : { out: optionalPath('out')! }),
    ...(typesOnly === undefined ? {} : { typesOnly }),
    ...(map.typesOut === undefined ? {} : { typesOut: optionalPath('typesOut')! }),
    ...(library === undefined ? {} : { schemaLibrary: library }),
    ...(map.indexes === undefined ? {} : { indexes: optionalPath('indexes')! }),
    ...(autoIndexes === undefined ? {} : { autoIndexes }),
    ...(map.rules === undefined ? {} : { rules: optionalPath('rules')! }),
    ...(map.rulesTest === undefined ? {} : { rulesTest: optionalPath('rulesTest')! }),
    ...(map.jsonSchema === undefined ? {} : { jsonSchema: optionalPath('jsonSchema')! }),
    ...(map.openapi === undefined ? {} : { openapi: optionalPath('openapi')! }),
    ...(map.fixtures === undefined ? {} : { fixtures: optionalPath('fixtures')! }),
    ...(ext === undefined ? {} : { importExtension: ext }),
  };
  return { config, configPath };
}
