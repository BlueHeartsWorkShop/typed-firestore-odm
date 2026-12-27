import type { AdapterTransaction, FirestoreAdapter } from '../adapters/types';
import { readRaw, writeData } from './conversion';
import type { WriteReference } from './conversion';
import { DocumentNotFoundError } from './errors';

export async function archiveDocumentInTransaction(
  adapter: FirestoreAdapter,
  tx: AdapterTransaction,
  source: WriteReference & { readonly adapter: FirestoreAdapter },
  targetPath: string,
): Promise<void> {
  if (targetPath === source.path) throw new TypeError('Document and archive paths must differ');
  if (source.adapter !== adapter) throw new TypeError('Document and operation must use the same adapter');

  const data = readRaw(source.model, await tx.get(source.path));
  if (data === undefined) throw new DocumentNotFoundError(source.path, source.id);
  tx.create(targetPath, writeData(source, 'archive', data));
  tx.delete(source.path);
}
