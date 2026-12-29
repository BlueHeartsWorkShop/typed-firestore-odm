import type { FirestoreAdapter } from '../adapters/types';
import { loadModels } from '../codegen/loader';
import { parseModelsYaml } from '../codegen/parser';
import { paramName } from '../codegen/yaml-validator';
import { YamlModelError } from '../codegen/types';
import type { ModelHookName, ModelSpec, ModelTransformStage, ModelsConfig, SeedEntry, YamlScopeSpec } from '../codegen/types';
import type { ReadFilter, WriteFilter } from '../converters/pipeline';
import { createDatabase } from '../core/database';
import type { Database } from '../core/database';
import { Model } from '../core/model';
import type { AnyModel } from '../core/model-types';
import { setOwnProperty } from '../types/plain-object';
import { compileModelSchemas } from './runtime-schema';

export type HookRegistry = Readonly<Record<string, (...args: any[]) => any>>;
export type TransformRegistry = Readonly<Record<string, (...args: any[]) => any>>;

export interface RuntimeYamlOptions {
  readonly hooks?: HookRegistry;
  readonly transforms?: TransformRegistry;
}

export interface SeedOptions extends RuntimeYamlOptions {
  readonly mode?: 'set' | 'create';
}

export interface SeedResult {
  readonly seeded: number;
  readonly collections: Readonly<Record<string, number>>;
}

type Handler = (...args: any[]) => any;

const SUPPORTED_HOOKS: readonly ModelHookName[] = ['beforeCreate', 'beforeSet', 'beforeUpdate'];

function lookup(registry: Readonly<Record<string, Handler>> | undefined, name: string, kind: string, path: string): Handler {
  const handler = registry !== undefined && Object.hasOwn(registry, name) ? registry[name] : undefined;
  if (typeof handler !== 'function') {
    throw new YamlModelError(`${kind} "${name}" is declared in YAML but missing from the ${kind} registry`, path);
  }
  return handler;
}

/** Pipes `data` through each handler in order; a handler returning `undefined` keeps the previous value. */
function compose(handlers: readonly Handler[], what: string): (data: any, context: any) => any {
  return (data, context) => {
    let current = data;
    for (const handler of handlers) {
      const next = handler(current, context);
      if (typeof next === 'object' && next !== null && typeof (next as { then?: unknown }).then === 'function') {
        throw new YamlModelError(`${what} handlers must be synchronous (got a Promise)`);
      }
      if (next !== undefined) current = next;
    }
    return current;
  };
}

function resolveParams(value: unknown, params: Readonly<Record<string, unknown>>, scope: string): unknown {
  const name = paramName(value);
  if (name !== undefined) {
    if (!Object.hasOwn(params, name) || params[name] === undefined) {
      throw new Error(`Scope "${scope}" is missing required parameter "${name}"`);
    }
    return params[name];
  }
  if (Array.isArray(value)) return value.map(item => resolveParams(item, params, scope));
  if (value !== null && typeof value === 'object' && !(value instanceof Date)) {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) setOwnProperty(out, key, resolveParams(item, params, scope));
    return out;
  }
  return value;
}

function buildScope(name: string, spec: YamlScopeSpec): (query: any, params?: any) => any {
  const { params: declared, ...rest } = spec;
  if (declared === undefined || declared.length === 0) {
    return (query: any) => query.apply(rest);
  }
  return (query: any, params: Readonly<Record<string, unknown>> = {}) => {
    const resolved: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(rest)) {
      if (key === 'limit' || key === 'limitToLast') {
        if (paramName(value) === undefined) {
          resolved[key] = value;
        } else {
          const raw = resolveParams(value, params, name);
          const n = Number(raw);
          if (!Number.isInteger(n) || n <= 0) {
            throw new Error(`Scope "${name}" parameter for "${key}" must be a positive integer (got ${String(raw)})`);
          }
          resolved[key] = n;
        }
      } else if (key === 'where') {
        resolved[key] = resolveParams(value, params, name);
      } else {
        resolved[key] = value;
      }
    }
    for (const param of declared) {
      if (!Object.hasOwn(params, param) || params[param] === undefined) {
        throw new Error(`Scope "${name}" is missing required parameter "${param}"`);
      }
    }
    return query.apply(resolved);
  };
}

function buildModel(spec: ModelSpec, key: string, options: RuntimeYamlOptions | undefined): AnyModel {
  const schemas = compileModelSchemas(spec);
  const opts: Record<string, unknown> = {
    name: spec.name,
    schemas: { base: schemas.base, get: schemas.get, create: schemas.create, set: schemas.set },
  };

  for (const field of [
    'archiveCollectionName', 'injectId', 'immutableFields', 'ignoreAttributesAtUpdate', 'parentalIdField',
    'validateOnGet', 'validateOnWrite', 'schemaVersion', 'versionField', 'migrations', 'softDelete', 'timestamps',
  ] as const) {
    if (spec[field] !== undefined) opts[field] = spec[field];
  }
  if (Object.keys(schemas.fieldSchemas).length > 0 || schemas.unknownUpdatePath === 'strip' || schemas.unknownUpdatePath === 'error') {
    opts.fieldSchemas = schemas.fieldSchemas;
  }
  if (schemas.unknownUpdatePath !== undefined) opts.unknownUpdatePath = schemas.unknownUpdatePath;

  const scopes: Record<string, unknown> = {};
  for (const [name, scope] of Object.entries(spec.scopes ?? {})) setOwnProperty(scopes, name, buildScope(name, scope));
  if (Object.keys(scopes).length > 0) opts.scopes = scopes;

  // Hooks: resolve every declared name up front so a missing handler fails at startup.
  const hooks: Record<string, unknown> = {};
  for (const [hook, names] of Object.entries(spec.hooks ?? {}) as Array<[ModelHookName, readonly string[]]>) {
    const path = `${key}.hooks.${hook}`;
    const handlers = names.map(name => lookup(options?.hooks, name, 'hook', path));
    if (!SUPPORTED_HOOKS.includes(hook)) {
      throw new YamlModelError(`hook "${hook}" is not supported by the runtime loader (supported: ${SUPPORTED_HOOKS.join(', ')})`, path);
    }
    hooks[hook] = compose(handlers, hook);
  }
  if (Object.keys(hooks).length > 0) opts.hooks = hooks;

  // Transforms: whole-document filters per stage.
  const readFilters: ReadFilter[] = [];
  const writeFilters: WriteFilter[] = [];
  for (const [stage, names] of Object.entries(spec.transforms ?? {}) as Array<[ModelTransformStage, readonly string[]]>) {
    const handlers = names.map(name => lookup(options?.transforms, name, 'transform', `${key}.transforms.${stage}`));
    const run = compose(handlers, `transform ${stage}`);
    if (stage === 'read') {
      readFilters.push(run as ReadFilter);
    } else {
      writeFilters.push(((data, context) => {
        const { mode } = context;
        return stage === 'write' ? (mode === 'archive' ? data : run(data, context)) : mode === stage ? run(data, context) : data;
      }) as WriteFilter);
    }
  }
  if (readFilters.length > 0) opts.readFilters = readFilters;
  if (writeFilters.length > 0) opts.writeFilters = writeFilters;

  if (spec.subcollections !== undefined && Object.keys(spec.subcollections).length > 0) {
    const subs: Record<string, AnyModel> = {};
    for (const [subKey, sub] of Object.entries(spec.subcollections)) {
      setOwnProperty(subs, subKey, buildModel(sub, `${key}.${subKey}`, options));
    }
    opts.subcollections = subs;
  }
  return new Model(opts as never) as unknown as AnyModel;
}

function resolveConfig(source: string | ModelsConfig): ModelsConfig {
  return typeof source === 'string' ? parseModelsYaml(source) : source;
}

/** Builds live `Model` instances (keyed by YAML model key) straight from YAML text or a parsed config. */
export function buildModelsFromYaml(
  source: string | ModelsConfig,
  options?: RuntimeYamlOptions,
): Record<string, AnyModel> {
  const config = resolveConfig(source);
  const models: Record<string, AnyModel> = {};
  for (const [key, spec] of Object.entries(config.models)) setOwnProperty(models, key, buildModel(spec, key, options));
  return models;
}

/** Builds the models and returns a live `Database` (`db.collections.users`, `db.models`, …). */
export function defineDatabaseFromYaml(
  source: string | ModelsConfig,
  adapter: FirestoreAdapter,
  options?: RuntimeYamlOptions,
): Database<Record<string, AnyModel>> {
  return createDatabase(adapter, buildModelsFromYaml(source, options));
}

/** Loads a YAML file (with `include`s) or a directory of YAML files and builds a live `Database`. */
export function loadDatabaseFromFile(
  pathOrDir: string,
  adapter: FirestoreAdapter,
  options?: RuntimeYamlOptions,
): Database<Record<string, AnyModel>> {
  return defineDatabaseFromYaml(loadModels(pathOrDir).config, adapter, options);
}

/** Writes root-level `seeds` and model-level `seeds` (with nested `subcollections`) into the adapter. */
export async function seedDatabase(
  source: string | ModelsConfig,
  adapter: FirestoreAdapter,
  options?: SeedOptions,
): Promise<SeedResult> {
  const config = resolveConfig(source);
  for (const key of Object.keys(config.seeds ?? {})) {
    if (!Object.hasOwn(config.models, key)) throw new YamlModelError(`seeds reference unknown model "${key}"`, `seeds.${key}`);
  }
  const db = defineDatabaseFromYaml(config, adapter, options);
  const mode = options?.mode ?? 'set';
  const collections: Record<string, number> = {};
  let seeded = 0;

  const seedEntries = async (col: any, label: string, entries: readonly SeedEntry[]): Promise<void> => {
    for (const entry of entries) {
      let doc: any;
      if (mode === 'create') {
        doc = await col.create(entry.data, entry.id);
      } else {
        doc = col.doc(entry.id);
        await doc.set(entry.data);
      }
      seeded++;
      collections[label] = (collections[label] ?? 0) + 1;
      for (const [subKey, subEntries] of Object.entries(entry.subcollections ?? {})) {
        await seedEntries(doc.subcollection(subKey), `${label}.${subKey}`, subEntries);
      }
    }
  };

  for (const [key, spec] of Object.entries(config.models)) {
    const col = (db.collections as Record<string, unknown>)[key];
    const entries = [...(config.seeds?.[key] ?? []), ...(spec.seeds ?? [])];
    if (entries.length > 0) await seedEntries(col, key, entries);
  }
  return { seeded, collections };
}
