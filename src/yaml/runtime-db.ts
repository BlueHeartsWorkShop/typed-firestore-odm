import type { FirestoreAdapter } from '../adapters/types';
import { loadModels } from '../codegen/loader';
import { parseModelsYaml } from '../codegen/parser';
import { YamlModelError } from '../codegen/types';
import type { ModelsConfig, SeedEntry } from '../codegen/types';
import type { Database } from '../core/database';
import type { AnyModel } from '../core/model-types';
import { buildModelsFromConfig, defineDatabaseFromConfig } from './runtime';
import type { RegisteredModels, RuntimeYamlOptions } from './runtime';

export { buildModelsFromConfig, defineDatabaseFromConfig } from './runtime';
export type { HookRegistry, TransformRegistry, Register, RegisteredModels, RuntimeYamlOptions } from './runtime';

export interface SeedOptions extends RuntimeYamlOptions {
  readonly mode?: 'set' | 'create';
}

export interface SeedResult {
  readonly seeded: number;
  readonly collections: Readonly<Record<string, number>>;
}

function resolveConfig(source: string | ModelsConfig): ModelsConfig {
  return typeof source === 'string' ? parseModelsYaml(source) : source;
}

/** Builds live `Model` instances (keyed by YAML model key) straight from YAML text or a parsed config. */
export function buildModelsFromYaml<TModels extends Record<string, AnyModel> = RegisteredModels>(
  source: string | ModelsConfig,
  options?: RuntimeYamlOptions,
): TModels {
  return buildModelsFromConfig<TModels>(resolveConfig(source), options);
}

/** Builds the models and returns a live `Database` (`db.collections.users`, `db.models`, …). */
export function defineDatabaseFromYaml<TModels extends Record<string, AnyModel> = RegisteredModels>(
  source: string | ModelsConfig,
  adapter: FirestoreAdapter,
  options?: RuntimeYamlOptions,
): Database<TModels> {
  return defineDatabaseFromConfig<TModels>(resolveConfig(source), adapter, options);
}

/** Loads a YAML file (with `include`s) or a directory of YAML files and builds a live `Database`. */
export function loadDatabaseFromFile<TModels extends Record<string, AnyModel> = RegisteredModels>(
  pathOrDir: string,
  adapter: FirestoreAdapter,
  options?: RuntimeYamlOptions,
): Database<TModels> {
  return defineDatabaseFromYaml<TModels>(loadModels(pathOrDir).config, adapter, options);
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
  const db = defineDatabaseFromYaml<Record<string, AnyModel>>(config, adapter, options);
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
