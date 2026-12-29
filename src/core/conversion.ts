import type { DocumentSnapshotLike, SetOptions } from '../adapters/types';
import type { WriteContext } from '../converters/pipeline';
import { serverTimestamp } from '../types/firestore-values';
import { assertPathSegment, getDocumentParentId, splitPath } from '../types/paths';
export { assertPathSegment };
import type { AnyModel, BoundScopes, ModelGetData, ModelScopes, ModelUpdateInput } from './model-types';

export function bindScopes<M extends AnyModel>(
  scopes: ModelScopes | undefined,
  createQuery: () => unknown,
): BoundScopes<NonNullable<M['scopes']>> {
  return Object.fromEntries(Object.entries(scopes ?? {}).map(([name, scope]) => [
    name,
    (...args: unknown[]) => scope(createQuery(), ...args),
  ])) as unknown as BoundScopes<NonNullable<M['scopes']>>;
}

export function siblingCollectionPath(path: string, name: string): string {
  return [...splitPath(path).slice(0, -1), name].join('/');
}

export interface ReadOptions {
  readonly validate?: boolean | undefined;
  readonly includeDeleted?: boolean | undefined;
}

export function readRaw(model: AnyModel, snapshot: DocumentSnapshotLike): Record<string, unknown> | undefined {
  const data = snapshot.exists ? snapshot.data() : undefined;
  return data === undefined ? undefined : model.pipeline.fromFirestoreRaw(data);
}

export function readModel<M extends AnyModel>(
  model: M,
  snapshot: DocumentSnapshotLike,
  options?: ReadOptions,
  knownParentId?: string | null,
): ModelGetData<M> | undefined {
  return readModelData(model, snapshot, snapshot.exists ? snapshot.data() : undefined, options, knownParentId);
}

export function readModelData<M extends AnyModel>(
  model: M,
  snapshot: DocumentSnapshotLike,
  data: Record<string, unknown> | undefined,
  options?: ReadOptions,
  knownParentId?: string | null,
): ModelGetData<M> | undefined {
  if (data === undefined) return undefined;

  const { id, path } = snapshot;
  // null identifies a known top-level collection without parsing the snapshot path.
  const parentId = knownParentId === undefined ? getDocumentParentId(path) : knownParentId ?? undefined;
  return model.pipeline.fromFirestoreGet(data, { id, path, parentId }, options) as ModelGetData<M>;
}

export type WriteReference = {
  readonly id: string;
  readonly path: string;
  readonly parentId: string | undefined;
  readonly model: AnyModel;
};

export function softDeleteUpdate<M extends AnyModel>(model: M, operation: 'softDelete' | 'restore'): ModelUpdateInput<M> {
  const { deletedAtField } = model.pipeline;
  if (deletedAtField === undefined) {
    throw new Error(`Cannot ${operation} a document: softDelete is not enabled on model "${model.name}"`);
  }
  return { [deletedAtField]: operation === 'softDelete' ? serverTimestamp() : null } as ModelUpdateInput<M>;
}

export function writeData(
  { id, path, parentId, model }: WriteReference,
  mode: WriteContext['mode'],
  data: unknown,
  options?: SetOptions,
): Record<string, unknown> {
  const input = data as Record<string, unknown>;
  const context = { id, path, parentId, mode };
  switch (mode) {
    case 'create': return model.pipeline.toFirestoreCreate(input, context);
    case 'set': return model.pipeline.toFirestoreSet(input, context, {
      merge: options?.merge,
      mergeFields: options?.mergeFields,
    });
    case 'update': return model.pipeline.toFirestoreUpdate(input, context);
    case 'archive': return model.pipeline.toFirestoreArchive(input, context);
  }
}

export type MergeSetOptions = SetOptions & ({ readonly merge: true } | { readonly mergeFields: readonly string[] });

export function prepareSetWrite(reference: WriteReference, input: unknown, options?: SetOptions) {
  const data = writeData(reference, 'set', input, options);
  const mergeFields = options?.mergeFields;
  if (mergeFields !== undefined) {
    const { pipeline } = reference.model;
    const filtered = mergeFields.filter(
      field => !pipeline.isExcludedPath(field) && !pipeline.isExcludedAncestorPath(field),
    );
    const { updatedAtField } = pipeline;
    const nextMergeFields = pipeline.autoTimestamps &&
      Object.hasOwn(data, updatedAtField) &&
      !filtered.includes(updatedAtField)
      ? [...filtered, updatedAtField]
      : filtered;
    if (mergeFields.length > 0 && nextMergeFields.length === 0) {
      return { data: {}, options: { merge: true } };
    }
    if (nextMergeFields.length !== mergeFields.length ||
        nextMergeFields.some((field, index) => field !== mergeFields[index])) {
      return { data, options: { ...options, mergeFields: nextMergeFields } };
    }
  }
  return { data, options };
}
