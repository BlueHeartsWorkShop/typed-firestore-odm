import { isFieldValueSentinel } from '../types/firestore';
import { isPlainObject } from '../types/plain-object';
import type { AdapterBatch, SetOptions } from './types';

export { getFieldByPath, projectFields } from '../types/object-path';

type DocumentData = Record<string, unknown>;

export type Write =
  | { readonly type: 'create' | 'update'; readonly path: string; readonly data: DocumentData }
  | { readonly type: 'set'; readonly path: string; readonly data: DocumentData; readonly options: SetOptions | undefined }
  | { readonly type: 'delete'; readonly path: string };

export function queueWrites(
  writes: Write[],
  prepare: (data: DocumentData) => DocumentData,
  checkOpen: () => void = () => {},
): Omit<AdapterBatch, 'commit'> {
  return {
    create(path, data) {
      checkOpen();
      writes.push({ type: 'create', path, data: prepare(data) });
    },
    set(path, data, options) {
      checkOpen();
      writes.push({ type: 'set', path, data: prepare(data), options: normalizeSetOptions(options) });
    },
    update(path, data) {
      checkOpen();
      writes.push({ type: 'update', path, data: prepare(data) });
    },
    delete(path) {
      checkOpen();
      writes.push({ type: 'delete', path });
    },
  };
}

export function normalizeSetOptions(options: SetOptions | undefined) {
  if (options?.mergeFields !== undefined) return { mergeFields: [...options.mergeFields] };
  return { merge: options?.merge ?? false };
}

interface FieldTransforms {
  serverTimestamp(): unknown;
  increment(operand: number): unknown;
  arrayUnion(...elements: unknown[]): unknown;
  arrayRemove(...elements: unknown[]): unknown;
  deleteField(): unknown;
}

export function createEncoder(transforms: FieldTransforms) {
  function encodeValue(value: unknown): unknown {
    if (isFieldValueSentinel(value)) {
      switch (value.__odmFieldValue) {
        case 'serverTimestamp': return transforms.serverTimestamp();
        case 'increment': return transforms.increment(value.operand);
        case 'arrayUnion': return transforms.arrayUnion(...value.elements.map(encodeValue));
        case 'arrayRemove': return transforms.arrayRemove(...value.elements.map(encodeValue));
        case 'deleteField': return transforms.deleteField();
      }
    }
    if (Array.isArray(value)) return value.map(encodeValue);
    return isPlainObject(value) ? encodeData(value) : value;
  }

  function encodeData(data: DocumentData): DocumentData {
    const encoded: DocumentData = {};
    for (const key of Object.keys(data)) {
      const value = encodeValue(data[key]);
      if (key === '__proto__') {
        Object.defineProperty(encoded, key, { value, enumerable: true, writable: true, configurable: true });
      } else {
        encoded[key] = value;
      }
    }
    return encoded;
  }

  return { encodeValue, encodeData };
}
