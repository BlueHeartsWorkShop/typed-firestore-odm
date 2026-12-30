import type { FieldPath, SelectResult } from '../types/field-paths';
import { getFieldByPath } from '../types/object-path';
import { joinPath } from '../types/paths';
import { setOwnProperty } from '../types/plain-object';
import type { ReadOptions } from './conversion';
import type { AnyModel, ModelGetData, ModelRelations, ModelSubcollections, RelationDefinition } from './model-types';
import type { QuerySpec } from './query';

export interface RelationIncludeOptions<TTarget extends AnyModel = AnyModel> {
  readonly select?: readonly FieldPath<ModelGetData<TTarget>>[] | undefined;
  readonly validate?: boolean | undefined;
}

export type IncludeRelationOption<TTarget extends AnyModel = AnyModel> =
  | boolean
  | RelationIncludeOptions<TTarget>;

export type IncludeSubcollectionOption<TSub extends AnyModel = AnyModel> =
  | boolean
  | QuerySpec<ModelGetData<TSub>, any>;

type RelationsOf<TModel extends AnyModel> =
  TModel['relations'] extends ModelRelations ? TModel['relations'] : Record<never, never>;

export type IncludeSpec<TModel extends AnyModel> = {
  readonly [K in keyof RelationsOf<TModel>]?:
    RelationsOf<TModel>[K] extends RelationDefinition<infer TTarget>
      ? IncludeRelationOption<TTarget>
      : never;
} & {
  readonly [K in keyof ModelSubcollections<TModel>]?:
    IncludeSubcollectionOption<ModelSubcollections<TModel>[K]>;
} & {
  readonly [key: string]: boolean | RelationIncludeOptions<any> | QuerySpec<any, any> | undefined;
};

type RelationTargetResult<
  TRel extends RelationDefinition,
  TOpt,
> = TRel extends RelationDefinition<infer TTarget>
  ? TOpt extends { readonly select: readonly (infer F extends string)[] }
    ? SelectResult<ModelGetData<TTarget>, F, TTarget['injectId']>
    : ModelGetData<TTarget>
  : unknown;

type IncludedProperties<TModel extends AnyModel, TInclude> = {
  readonly [K in keyof TInclude as TInclude[K] extends false | undefined ? never : K]:
    K extends keyof RelationsOf<TModel>
      ? RelationsOf<TModel>[K] extends RelationDefinition
        ? RelationsOf<TModel>[K]['multiple'] extends true
          ? readonly (RelationTargetResult<RelationsOf<TModel>[K], TInclude[K]> | null)[]
          : RelationTargetResult<RelationsOf<TModel>[K], TInclude[K]> | null
        : unknown
      : K extends keyof ModelSubcollections<TModel>
        ? readonly ModelGetData<ModelSubcollections<TModel>[K]>[]
        : unknown;
};

export type IncludedResult<TBase, TModel extends AnyModel, TInclude> =
  undefined extends TInclude
    ? TBase
    : TBase & IncludedProperties<TModel, TInclude>;

export interface IncludeCollectionHandle {
  getMany(ids: readonly string[], options?: ReadOptions): Promise<readonly unknown[]>;
  find(spec?: QuerySpec<any, any>, options?: ReadOptions): Promise<readonly unknown[]>;
}

export type IncludeCollectionFactory = (targetModel: AnyModel, path?: string) => IncludeCollectionHandle;

function isEnabled(option: unknown): boolean {
  return option !== undefined && option !== false;
}

function asRelationOptions(option: unknown): RelationIncludeOptions | undefined {
  return typeof option === 'object' && option !== null ? (option as RelationIncludeOptions) : undefined;
}

function asQuerySpec(option: unknown): QuerySpec<any, any> {
  return typeof option === 'object' && option !== null ? (option as QuerySpec<any, any>) : {};
}

async function fetchTargetsById(
  createCollection: IncludeCollectionFactory,
  targetModel: AnyModel,
  ids: readonly string[],
  option: unknown,
): Promise<Map<string, unknown>> {
  const uniqueIds = [...new Set(ids.filter((id): id is string => typeof id === 'string' && id.length > 0))];
  const byId = new Map<string, unknown>();
  if (uniqueIds.length === 0) return byId;

  const relOpts = asRelationOptions(option);
  const targetCol = createCollection(targetModel);
  const docs = await targetCol.getMany(uniqueIds, {
    ...(relOpts?.validate !== undefined ? { validate: relOpts.validate } : {}),
  });

  for (let i = 0; i < uniqueIds.length; i++) {
    const id = uniqueIds[i]!;
    const doc = docs[i];
    if (doc === undefined) continue;
    if (relOpts?.select && relOpts.select.length > 0 && typeof doc === 'object' && doc !== null) {
      const projected: Record<string, unknown> = {};
      if (Object.hasOwn(doc, 'id')) {
        setOwnProperty(projected, 'id', (doc as Record<string, unknown>).id);
      }
      for (const field of relOpts.select) {
        const value = field.includes('.')
          ? getFieldByPath(doc as Record<string, unknown>, field)
          : (Object.hasOwn(doc, field) ? (doc as Record<string, unknown>)[field] : undefined);
        if (value !== undefined) {
          setOwnProperty(projected, field, value);
        }
      }
      byId.set(id, projected);
    } else {
      byId.set(id, doc);
    }
  }
  return byId;
}

/**
 * Resolves declarative `include` relations (batched via `getMany`) and subcollections
 * for an array of documents returned from a collection query.
 */
export async function resolveCollectionIncludes<TBase extends object>(
  createCollection: IncludeCollectionFactory,
  model: AnyModel,
  collectionPath: string,
  docs: readonly TBase[],
  include: Record<string, unknown> | undefined,
  readOptions?: ReadOptions,
): Promise<readonly TBase[]> {
  if (include === undefined || docs.length === 0) return docs;
  const entries = Object.entries(include).filter(([, opt]) => isEnabled(opt));
  if (entries.length === 0) return docs;

  const relations = model.relations ?? {};
  const subcollections = model.subcollections ?? {};

  const copies = docs.map(doc => ({ ...doc }) as Record<string, unknown>);

  await Promise.all(entries.map(async ([key, option]) => {
    if (Object.hasOwn(relations, key)) {
      const rel = relations[key]!;
      const targetModel = rel.target();
      const collectedIds: string[] = [];
      for (const doc of copies) {
        const rawVal = rel.field.includes('.') ? getFieldByPath(doc, rel.field) : doc[rel.field];
        if (rel.multiple) {
          if (Array.isArray(rawVal)) {
            for (const item of rawVal) {
              if (typeof item === 'string' && item.length > 0) collectedIds.push(item);
            }
          }
        } else if (typeof rawVal === 'string' && rawVal.length > 0) {
          collectedIds.push(rawVal);
        }
      }
      const byId = await fetchTargetsById(createCollection, targetModel, collectedIds, option);
      for (const doc of copies) {
        const rawVal = rel.field.includes('.') ? getFieldByPath(doc, rel.field) : doc[rel.field];
        if (rel.multiple) {
          const items = Array.isArray(rawVal)
            ? rawVal.map(item => (typeof item === 'string' ? (byId.get(item) ?? null) : null))
            : [];
          setOwnProperty(doc, key, items);
        } else {
          const target = typeof rawVal === 'string' ? (byId.get(rawVal) ?? null) : null;
          setOwnProperty(doc, key, target);
        }
      }
      return;
    }

    if (Object.hasOwn(subcollections, key)) {
      const subModel = subcollections[key]!;
      const spec = asQuerySpec(option);
      await Promise.all(copies.map(async doc => {
        const docId = typeof doc.id === 'string' ? doc.id : undefined;
        if (docId === undefined || docId.length === 0) {
          setOwnProperty(doc, key, []);
          return;
        }
        const subCol = createCollection(subModel, joinPath(collectionPath, docId, subModel.name));
        const items = await subCol.find(spec, readOptions);
        setOwnProperty(doc, key, items);
      }));
    }
  }));

  return copies as readonly TBase[];
}

/**
 * Resolves declarative `include` relations and subcollections for a single document.
 */
export async function resolveDocumentIncludes<TBase extends object>(
  createCollection: IncludeCollectionFactory,
  model: AnyModel,
  docPath: string,
  doc: TBase,
  include: Record<string, unknown> | undefined,
): Promise<TBase> {
  if (include === undefined) return doc;
  const entries = Object.entries(include).filter(([, opt]) => isEnabled(opt));
  if (entries.length === 0) return doc;

  const relations = model.relations ?? {};
  const subcollections = model.subcollections ?? {};
  const copy = { ...doc } as Record<string, unknown>;

  await Promise.all(entries.map(async ([key, option]) => {
    if (Object.hasOwn(relations, key)) {
      const rel = relations[key]!;
      const targetModel = rel.target();
      const rawVal = rel.field.includes('.') ? getFieldByPath(copy, rel.field) : copy[rel.field];
      if (rel.multiple) {
        const ids = Array.isArray(rawVal) ? rawVal.filter((v): v is string => typeof v === 'string') : [];
        const byId = await fetchTargetsById(createCollection, targetModel, ids, option);
        setOwnProperty(copy, key, Array.isArray(rawVal) ? rawVal.map(item => (typeof item === 'string' ? (byId.get(item) ?? null) : null)) : []);
      } else {
        const id = typeof rawVal === 'string' && rawVal.length > 0 ? rawVal : undefined;
        if (id === undefined) {
          setOwnProperty(copy, key, null);
        } else {
          const byId = await fetchTargetsById(createCollection, targetModel, [id], option);
          setOwnProperty(copy, key, byId.get(id) ?? null);
        }
      }
      return;
    }

    if (Object.hasOwn(subcollections, key)) {
      const subModel = subcollections[key]!;
      const spec = asQuerySpec(option);
      const subCol = createCollection(subModel, joinPath(docPath, subModel.name));
      const items = await subCol.find(spec);
      setOwnProperty(copy, key, items);
    }
  }));

  return copy as TBase;
}
