export function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

export function isSafeFieldName(value: unknown): value is string {
  return typeof value === 'string' && value.trim() !== '' &&
    value !== '__proto__' && value !== 'constructor' && value !== 'prototype';
}

export function isSafeTopLevelFieldName(value: unknown): value is string {
  return isSafeFieldName(value) && !value.includes('.');
}

/** Assign an own property without invoking the prototype setter. */
export function setOwnProperty(target: Record<string, unknown>, key: string, value: unknown): void {
  if (key === '__proto__') {
    Object.defineProperty(target, key, { value, enumerable: true, writable: true, configurable: true });
  } else {
    target[key] = value;
  }
}
