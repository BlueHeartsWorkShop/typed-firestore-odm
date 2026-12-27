import { getDocumentIdFromPath } from '../types/paths';

export class DocumentNotFoundError extends Error {
  constructor(readonly path: string, readonly id: string = getDocumentIdFromPath(path) ?? '') {
    super(`Document not found: ${path}`);
    this.name = 'DocumentNotFoundError';
  }
}
