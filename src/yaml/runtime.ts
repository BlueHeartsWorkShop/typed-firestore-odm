import type { FirestoreAdapter } from '../adapters/types';
import { paramName } from '../codegen/model-fields';
import { YamlModelError } from '../codegen/types';
import type { ModelHookName, ModelSpec, ModelTransformStage, ModelsConfig, YamlScopeSpec } from '../codegen/types';
import { compileTemplate } from '../converters/derive';
import type { ReadFilter, WriteFilter } from '../converters/pipeline';
import { createDatabase } from '../core/database';
import type { Database } from '../core/database';
import { Model } from '../core/model';
import type { AnyModel } from '../core/model-types';
import { setOwnProperty } from '../types/plain-object';
import { compileModelSchemas } from './runtime-schema';

declare global {
  namespace TypedFirestoreOdmYaml {
    /** Registration for declaration scripts that also define ambient modules. */
    interface Register {}
  }
}

/** Augment through either YAML entry point to supply the default model types. */
export interface Register extends TypedFirestoreOdmYaml.Register {}

export type RegisteredModels = Register extends { readonly models: infer M extends Record<string, AnyModel> } ? M
  : Register extends { models: infer M extends Record<string, AnyModel> } ? M
    : Record<string, AnyModel>;

export type HookRegistry = Readonly<Record<string, (...args: any[]) => any>>;
export type TransformRegistry = Readonly<Record<string, (...args: any[]) => any>>;

export interface RuntimeYamlOptions {
  readonly hooks?: HookRegistry;
  readonly transforms?: TransformRegistry;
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
      } else if (key === 'where' || key === 'nearest') {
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

function deriveRelationName(fieldName: string, multiple: boolean, used: Set<string>, fields: Record<string, unknown>): string {
  const base = multiple && fieldName.endsWith('Ids') && fieldName.length > 3
    ? `${fieldName.slice(0, -3)}s`
    : !multiple && fieldName.endsWith('Id') && fieldName.length > 2
      ? fieldName.slice(0, -2)
      : fieldName;
  if (base !== fieldName && !used.has(base) && !Object.hasOwn(fields, base)) {
    used.add(base);
    return base;
  }
  used.add(fieldName);
  return fieldName;
}

function resolveTopLevelTargetKey(target: string, config: ModelsConfig): string | undefined {
  if (target.includes('.')) return undefined;
  if (Object.hasOwn(config.models, target)) return target;
  return Object.entries(config.models).find(([, spec]) => spec.name === target)?.[0];
}

function buildModel(
  spec: ModelSpec,
  key: string,
  options: RuntimeYamlOptions | undefined,
  config: ModelsConfig,
  topLevelModels: Record<string, AnyModel>,
): AnyModel {
  const schemas = compileModelSchemas(spec);
  const opts: Record<string, unknown> = {
    name: spec.name,
    schemas: { base: schemas.base, get: schemas.get, create: schemas.create, set: schemas.set },
  };

  for (const field of [
    'archiveCollectionName', 'injectId', 'immutableFields', 'ignoreAttributesAtUpdate', 'parentalIdField',
    'validateOnGet', 'validateOnWrite', 'schemaVersion', 'versionField', 'migrations', 'softDelete', 'timestamps',
    'optimisticLock', 'transitions', 'derive', 'key',
  ] as const) {
    if (spec[field] !== undefined) opts[field] = spec[field];
  }
  if (spec.computed !== undefined && Object.keys(spec.computed).length > 0) {
    const computed: Record<string, (doc: Record<string, unknown>) => string> = {};
    for (const [field, template] of Object.entries(spec.computed)) {
      setOwnProperty(computed, field, compileTemplate(template));
    }
    opts.computed = computed;
  }
  if (Object.keys(schemas.fieldSchemas).length > 0 || schemas.unknownUpdatePath === 'strip' || schemas.unknownUpdatePath === 'error') {
    opts.fieldSchemas = schemas.fieldSchemas;
  }
  if (schemas.unknownUpdatePath !== undefined) opts.unknownUpdatePath = schemas.unknownUpdatePath;

  const scopes: Record<string, unknown> = {};
  for (const [name, scope] of Object.entries(spec.scopes ?? {})) setOwnProperty(scopes, name, buildScope(name, scope));
  if (Object.keys(scopes).length > 0) opts.scopes = scopes;

  const relations: Record<string, unknown> = {};
  const usedRelNames = new Set<string>(Object.keys(spec.subcollections ?? {}));
  for (const [fieldName, fieldSpec] of Object.entries(spec.fields ?? {})) {
    let target: string | undefined;
    let multiple = false;
    if (fieldSpec.kind === 'ref') {
      target = fieldSpec.target;
    } else if (fieldSpec.kind === 'array' && fieldSpec.item.kind === 'ref') {
      target = fieldSpec.item.target;
      multiple = true;
    }
    if (target === undefined) continue;
    const targetKey = resolveTopLevelTargetKey(target, config);
    if (targetKey === undefined) continue;
    const relName = deriveRelationName(fieldName, multiple, usedRelNames, spec.fields);
    setOwnProperty(relations, relName, {
      field: fieldName,
      target: () => topLevelModels[targetKey]!,
      ...(multiple ? { multiple: true } : {}),
    });
  }
  if (Object.keys(relations).length > 0) opts.relations = relations;

  // Hooks: resolve every declared name up front so a missing handler fails at startup.
  const hooks: Record<string, unknown> = {};
  for (const [hook, names] of Object.entries(spec.hooks ?? {}) as Array<[ModelHookName, readonly string[]]>) {
    const path = `${key}.hooks.${hook}`;
    if (!SUPPORTED_HOOKS.includes(hook)) {
      throw new YamlModelError(`hook "${hook}" is not supported by the runtime loader (supported: ${SUPPORTED_HOOKS.join(', ')})`, path);
    }
    const handlers = names.map(name => lookup(options?.hooks, name, 'hook', path));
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
      setOwnProperty(subs, subKey, buildModel(sub, `${key}.${subKey}`, options, config, topLevelModels));
    }
    opts.subcollections = subs;
  }
  return new Model(opts as never) as unknown as AnyModel;
}

export { deserializeModelsConfig } from './config-json';
export type { ModelsConfig } from '../codegen/types';

/** Builds live models from a parsed YAML configuration. */
export function buildModelsFromConfig<TModels extends Record<string, AnyModel> = RegisteredModels>(
  config: ModelsConfig,
  options?: RuntimeYamlOptions,
): TModels {
  const models: Record<string, AnyModel> = {};
  for (const [key, spec] of Object.entries(config.models)) {
    setOwnProperty(models, key, buildModel(spec, key, options, config, models));
  }
  return models as TModels;
}

/** Builds a live database without reading files or parsing YAML. */
export function defineDatabaseFromConfig<TModels extends Record<string, AnyModel> = RegisteredModels>(
  config: ModelsConfig,
  adapter: FirestoreAdapter,
  options?: RuntimeYamlOptions,
): Database<TModels> {
  return createDatabase(adapter, buildModelsFromConfig<TModels>(config, options));
}
