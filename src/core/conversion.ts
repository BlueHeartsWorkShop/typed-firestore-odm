import type { DocumentSnapshotLike, SetOptions } from '../adapters/types';
import type { WriteContext } from '../converters/pipeline';
import { getParentCollectionPath, getParentDocumentId, splitPath } from '../types/paths';
import type { AnyModel, ModelGetData } from './model';

export function assertPathSegment(value: string, label: string): void {
  if (value.length === 0 || value.includes('/')) {
    throw new TypeError(`${label} must be a single Firestore path segment`);
  }
}

export function siblingCollectionPath(path: string, name: string): string {
  return [...splitPath(path).slice(0, -1), name].join('/');
}

export interface ReadOptions {
  readonly validate?: boolean | undefined;
}

export function readRaw(model: AnyModel, snapshot: DocumentSnapshotLike): Record<string, unknown> | undefined {
  const data = snapshot.exists ? snapshot.data() : undefined;
  return data === undefined ? undefined : model.pipeline.fromFirestoreRaw(data);
}

export function readModel<M extends AnyModel>(
  model: M,
  snapshot: DocumentSnapshotLike,
  options?: ReadOptions,
): ModelGetData<M> | undefined {
  const data = readRaw(model, snapshot);
  if (data === undefined) return undefined;

  const { id, path } = snapshot;
  const parentId = getParentDocumentId(getParentCollectionPath(path) ?? '');
  return model.pipeline.fromFirestoreGet(data, { id, path, parentId }, options) as ModelGetData<M>;
}

type WriteReference = {
  readonly id: string;
  readonly path: string;
  readonly parentId: string | undefined;
  readonly model: AnyModel;
};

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
      merge: options?.merge === true || options?.mergeFields !== undefined,
    });
    case 'update': return model.pipeline.toFirestoreUpdate(input, context);
    case 'archive': return model.pipeline.toFirestoreArchive(input, context);
  }
}
