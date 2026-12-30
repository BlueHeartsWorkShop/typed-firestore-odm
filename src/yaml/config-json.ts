import {
  explicitIgnoreAttributesAtUpdateOf, explicitIgnoreMap, explicitImmutableFieldsOf, explicitImmutableMap,
} from '../codegen/model-fields';
import type { ModelSpec, ModelsConfig } from '../codegen/types';

type TaggedValue =
  | ['date', string | null]
  | ['negative-zero']
  | ['model', ModelSpec, readonly string[] | null, readonly string[] | null];

/** Retains values and explicit field paths that ordinary JSON would lose. */
export function serializeModelsConfig(config: ModelsConfig): { json: string; tag?: string } {
  const plain = JSON.stringify(config);
  let tag = '$typedFirestoreOdm';
  while (plain.includes(tag)) tag += '$';

  let tagged = false;
  const json = JSON.stringify(config, function (this: Record<string, unknown>, key, value: unknown): unknown {
    const original = this[key];
    let replacement: TaggedValue;
    if (original instanceof Date) {
      replacement = ['date', original.toJSON()];
    } else if (Object.is(original, -0)) {
      replacement = ['negative-zero'];
    } else if (typeof value === 'object' && value !== null) {
      const model = value as ModelSpec;
      const immutable = explicitImmutableFieldsOf(model);
      const ignored = explicitIgnoreAttributesAtUpdateOf(model);
      if (immutable === undefined && ignored === undefined) return value;
      replacement = ['model', { ...model }, immutable ?? null, ignored ?? null];
    } else {
      return value;
    }
    tagged = true;
    return { [tag]: replacement };
  });
  return tagged ? { json, tag } : { json };
}

/** @internal Restores a config serialized by the build plugin. */
export function deserializeModelsConfig(json: string, tag: string): ModelsConfig {
  return JSON.parse(json, (_key, value: unknown): unknown => {
    if (typeof value !== 'object' || value === null || !Object.hasOwn(value, tag)) return value;
    const record = (value as Record<string, TaggedValue>)[tag]!;
    if (record[0] === 'date') return new Date(record[1] ?? NaN);
    if (record[0] === 'negative-zero') return -0;
    const [, model, immutable, ignored] = record;
    if (immutable !== null) explicitImmutableMap.set(model, immutable);
    if (ignored !== null) explicitIgnoreMap.set(model, ignored);
    return model;
  }) as ModelsConfig;
}
