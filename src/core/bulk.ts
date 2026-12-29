import type { FirestoreAdapter } from '../adapters/types';
import { assertPathSegment, writeData } from './conversion';
import { PartialBulkWriteError } from './errors';
import type { AnyModel, ModelCreateInput, ModelUpdateInput } from './model-types';
import type { Document } from './document';
import { joinPath } from '../types/paths';

export interface BulkWriteOptions {
  readonly chunkSize?: number | undefined;
  readonly concurrency?: number | undefined;
}

export interface BulkCreateItem<TModel extends AnyModel> {
  readonly id?: string | undefined;
  readonly data: ModelCreateInput<TModel>;
}

export interface BulkUpdateItem<TModel extends AnyModel> {
  readonly id: string;
  readonly data: ModelUpdateInput<TModel>;
}

export interface FailedChunk {
  readonly chunkIndex: number;
  readonly ids: readonly string[];
  readonly error: unknown;
}

const DEFAULT_BULK_CHUNK_SIZE = 500;
const MAX_BULK_CHUNK_SIZE = 500;

export function resolveBulkOptions(
  options?: BulkWriteOptions,
  defaultChunkSize: number = DEFAULT_BULK_CHUNK_SIZE,
  maxChunkSize: number = MAX_BULK_CHUNK_SIZE,
): { chunkSize: number; concurrency: number } {
  const chunkSize = options?.chunkSize ?? defaultChunkSize;
  if (!Number.isInteger(chunkSize) || chunkSize < 1 || chunkSize > maxChunkSize) {
    throw new RangeError(`chunkSize must be an integer between 1 and ${maxChunkSize}`);
  }
  const concurrency = options?.concurrency ?? 1;
  if (!Number.isInteger(concurrency) || concurrency < 1) {
    throw new RangeError('concurrency must be an integer >= 1');
  }
  return { chunkSize, concurrency };
}

function resolveAdapterBatchLimit(adapter: FirestoreAdapter, kind: 'write' | 'create'): number {
  const maxBatchWrites = adapter.capabilities?.maxBatchWrites;
  if (maxBatchWrites !== undefined && (!Number.isInteger(maxBatchWrites) || maxBatchWrites < 1)) {
    throw new RangeError('adapter.capabilities.maxBatchWrites must be a positive integer');
  }
  let limit = maxBatchWrites !== undefined ? Math.min(MAX_BULK_CHUNK_SIZE, maxBatchWrites) : MAX_BULK_CHUNK_SIZE;
  if (kind === 'create') {
    const maxCreate = adapter.capabilities?.maxBatchCreateWrites;
    if (maxCreate !== undefined && (!Number.isInteger(maxCreate) || maxCreate < 1)) {
      throw new RangeError('adapter.capabilities.maxBatchCreateWrites must be a positive integer');
    }
    if (maxCreate !== undefined) limit = Math.min(limit, maxCreate);
  }
  return limit;
}

export async function runChunked<T>(
  items: readonly T[],
  chunkSize: number,
  concurrency: number,
  getId: (item: T) => string,
  worker: (chunk: readonly T[], chunkIndex: number) => Promise<void>,
): Promise<void> {
  if (items.length === 0) return;
  const chunks: (readonly T[])[] = [];
  for (let i = 0; i < items.length; i += chunkSize) {
    chunks.push(items.slice(i, i + chunkSize));
  }

  const succeededByChunk = new Map<number, string[]>();
  const failedChunks: FailedChunk[] = [];
  const attempted = new Set<number>();

  if (concurrency === 1 || chunks.length === 1) {
    for (let chunkIndex = 0; chunkIndex < chunks.length; chunkIndex++) {
      attempted.add(chunkIndex);
      const chunk = chunks[chunkIndex]!;
      const ids = chunk.map(getId);
      try {
        await worker(chunk, chunkIndex);
        succeededByChunk.set(chunkIndex, ids);
      } catch (error) {
        failedChunks.push({ chunkIndex, ids, error });
        break;
      }
    }
  } else {
    let nextIndex = 0;
    let aborted = false;
    const runners = Array.from({ length: Math.min(concurrency, chunks.length) }, async () => {
      while (!aborted && nextIndex < chunks.length) {
        const chunkIndex = nextIndex++;
        attempted.add(chunkIndex);
        const chunk = chunks[chunkIndex]!;
        const ids = chunk.map(getId);
        try {
          await worker(chunk, chunkIndex);
          succeededByChunk.set(chunkIndex, ids);
        } catch (error) {
          aborted = true;
          failedChunks.push({ chunkIndex, ids, error });
          return;
        }
      }
    });
    await Promise.allSettled(runners);
  }

  if (failedChunks.length > 0) {
    failedChunks.sort((a, b) => a.chunkIndex - b.chunkIndex);
    const errors = failedChunks.map(chunk => chunk.error);
    const succeededIds: string[] = [];
    const skippedIds: string[] = [];
    for (let i = 0; i < chunks.length; i++) {
      const ids = succeededByChunk.get(i);
      if (ids !== undefined) {
        succeededIds.push(...ids);
      } else if (!attempted.has(i)) {
        for (const item of chunks[i]!) skippedIds.push(getId(item));
      }
    }
    const totalFailed = failedChunks.reduce((sum, chunk) => sum + chunk.ids.length, 0);
    const skippedSuffix = skippedIds.length > 0 ? `, ${skippedIds.length} skipped` : '';
    throw new PartialBulkWriteError(
      `Bulk write partially failed: ${succeededIds.length} succeeded, ${totalFailed} failed${skippedSuffix} across ${failedChunks.length} chunk(s)`,
      succeededIds,
      failedChunks,
      errors,
      { skippedIds, cause: errors[0] },
    );
  }
}

export async function bulkCreate<TModel extends AnyModel>(
  adapter: FirestoreAdapter,
  createDoc: (id?: string) => Document<TModel>,
  items: readonly BulkCreateItem<TModel>[],
  options?: BulkWriteOptions,
): Promise<readonly Document<TModel>[]> {
  const maxChunkSize = resolveAdapterBatchLimit(adapter, 'create');
  const { chunkSize, concurrency } = resolveBulkOptions(options, maxChunkSize, maxChunkSize);
  if (items.length === 0) return [];
  // Pre-validate and prepare every item BEFORE committing any chunk.
  const prepared = items.map(item => {
    const doc = createDoc(item.id);
    const payload = writeData(doc, 'create', item.data);
    return { doc, payload };
  });
  await runChunked(
    prepared,
    chunkSize,
    concurrency,
    entry => entry.doc.id,
    async chunk => {
      const batch = adapter.createBatch();
      for (const { doc, payload } of chunk) {
        batch.create(doc.path, payload);
      }
      await batch.commit();
    },
  );
  return prepared.map(({ doc }) => doc);
}

export async function bulkUpdate<TModel extends AnyModel>(
  adapter: FirestoreAdapter,
  model: TModel,
  collectionPath: string,
  parentId: string | undefined,
  items: readonly BulkUpdateItem<TModel>[],
  options?: BulkWriteOptions,
): Promise<void> {
  const maxChunkSize = resolveAdapterBatchLimit(adapter, 'write');
  const { chunkSize, concurrency } = resolveBulkOptions(options, maxChunkSize, maxChunkSize);
  if (items.length === 0) return;
  // Pre-validate every ID and payload BEFORE committing any chunk.
  const prepared = items.map(({ id, data }) => {
    assertPathSegment(id, 'Document ID');
    const path = joinPath(collectionPath, id);
    const payload = writeData({ id, path, parentId, model }, 'update', data);
    return { id, path, payload };
  });
  await runChunked(
    prepared,
    chunkSize,
    concurrency,
    entry => entry.id,
    async chunk => {
      const batch = adapter.createBatch();
      for (const { path, payload } of chunk) {
        batch.update(path, payload);
      }
      await batch.commit();
    },
  );
}

export async function bulkDelete(
  adapter: FirestoreAdapter,
  collectionPath: string,
  ids: readonly string[],
  options?: BulkWriteOptions,
): Promise<void> {
  const maxChunkSize = resolveAdapterBatchLimit(adapter, 'write');
  const { chunkSize, concurrency } = resolveBulkOptions(options, maxChunkSize, maxChunkSize);
  if (ids.length === 0) return;
  const prepared = ids.map(id => {
    assertPathSegment(id, 'Document ID');
    return { id, path: joinPath(collectionPath, id) };
  });
  await runChunked(
    prepared,
    chunkSize,
    concurrency,
    entry => entry.id,
    async chunk => {
      const batch = adapter.createBatch();
      for (const { path } of chunk) {
        batch.delete(path);
      }
      await batch.commit();
    },
  );
}
