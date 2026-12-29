import { isPlainObject } from './plain-object';

type DocumentData = Record<string, unknown>;

function getNestedField(data: DocumentData, keys: readonly string[]): unknown {
  let current: unknown = data;
  for (const key of keys) {
    if (!isPlainObject(current) || !Object.hasOwn(current, key)) return undefined;
    current = current[key];
  }
  return current;
}

export function getFieldByPath(data: DocumentData, field: string): unknown {
  if (!field.includes('.')) return Object.hasOwn(data, field) ? data[field] : undefined;
  return getNestedField(data, field.split('.'));
}

export function projectFields(data: DocumentData, fields: readonly string[]): DocumentData {
  const result: DocumentData = {};
  const selected = new Set(fields);
  for (const field of fields) {
    if (field.includes('.')) {
      const parts = field.split('.');
      let covered = false;
      for (let i = 1; i < parts.length && !covered; i++) covered = selected.has(parts.slice(0, i).join('.'));
      if (covered) continue;
    }
    if (!field.includes('.')) {
      const value = Object.hasOwn(data, field) ? data[field] : undefined;
      if (field !== '' && value !== undefined) {
        Object.defineProperty(result, field, { value, enumerable: true, writable: true, configurable: true });
      }
      continue;
    }
    const keys = field.split('.');
    const value = getNestedField(data, keys);
    if (value === undefined) continue;
    const last = keys.pop();
    if (last === undefined || last === '' || keys.includes('')) continue;
    let parent = result;
    let conflict = false;
    for (const key of keys) {
      if (!Object.hasOwn(parent, key)) {
        const child: DocumentData = {};
        Object.defineProperty(parent, key, { value: child, enumerable: true, writable: true, configurable: true });
        parent = child;
      } else {
        const existing = parent[key];
        if (isPlainObject(existing)) {
          parent = existing;
        } else {
          conflict = true;
          break;
        }
      }
    }
    if (!conflict) {
      Object.defineProperty(parent, last, { value, enumerable: true, writable: true, configurable: true });
    }
  }
  return result;
}
