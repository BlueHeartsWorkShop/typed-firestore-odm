import { isPlainObject, setOwnProperty } from '../types/plain-object';
import { getFieldByPath } from '../types/object-path';

export type DeriveOp = 'lowercase' | 'uppercase' | 'trim' | 'slug' | 'tokens' | 'prefixes' | 'concat';

export interface DeriveSpec {
  readonly from: string | readonly string[];
  readonly op: DeriveOp;
  readonly separator?: string | undefined;
}

export type DeriveMap = Readonly<Record<string, DeriveSpec>>;
export type ComputedMap = Readonly<Record<string, (doc: any) => any>>;

function toSlug(text: string): string {
  return text
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
}

function toTokens(text: string): string[] {
  const parts = text
    .toLowerCase()
    .split(/[^a-z0-9\u00c0-\u024f\u1100-\u11ff\u3130-\u318f\uac00-\ud7af]+/i)
    .filter(Boolean);
  return [...new Set(parts)];
}

function toPrefixes(text: string): string[] {
  const prefixes = new Set<string>();
  for (const token of toTokens(text)) {
    for (let i = 1; i <= Math.min(token.length, 32); i++) {
      prefixes.add(token.slice(0, i));
    }
  }
  return [...prefixes];
}

function computeDerivedValue(spec: DeriveSpec, data: Record<string, unknown>): unknown {
  const sources = typeof spec.from === 'string' ? [spec.from] : spec.from;
  const values = sources.map(path => (Object.hasOwn(data, path) ? data[path] : getFieldByPath(data, path)));
  const sep = spec.separator ?? ' ';
  if (spec.op === 'concat') {
    const parts = values.filter(v => v !== undefined && v !== null).map(v => String(v));
    return parts.join(sep);
  }
  const first = values.find(v => v !== undefined && v !== null);
  if (typeof first !== 'string') return undefined;
  switch (spec.op) {
    case 'lowercase': return first.toLowerCase();
    case 'uppercase': return first.toUpperCase();
    case 'trim': return first.trim();
    case 'slug': return toSlug(first);
    case 'tokens': return toTokens(first);
    case 'prefixes': return toPrefixes(first);
  }
}

/**
 * Evaluates declarative `derive` fields on write payloads.
 * On partial updates (`partial: true`), a derived field is only recomputed if at least
 * one of its source fields is present in the payload.
 */
export function applyDerive(
  data: Record<string, unknown>,
  derive: DeriveMap | undefined,
  partial: boolean,
): Record<string, unknown> {
  if (derive === undefined) return data;
  const entries = Object.entries(derive);
  if (entries.length === 0) return data;

  let copy: Record<string, unknown> | undefined;
  for (const [target, spec] of entries) {
    const current = copy ?? data;
    const sources = typeof spec.from === 'string' ? [spec.from] : spec.from;
    const hasAnySource = sources.some(src =>
      Object.hasOwn(current, src) || (src.includes('.') && getFieldByPath(current, src) !== undefined),
    );
    if (!hasAnySource) continue;
    const derived = computeDerivedValue(spec, current);
    if (derived === undefined) continue;
    if (copy === undefined) copy = { ...data };
    setOwnProperty(copy, target, derived);
  }
  return copy ?? data;
}

/**
 * Evaluates read-only virtual `computed` fields after validation and ID injection.
 */
export function applyComputed(
  data: Record<string, unknown>,
  computed: ComputedMap | undefined,
): Record<string, unknown> {
  if (computed === undefined || !isPlainObject(data)) return data;
  const entries = Object.entries(computed);
  if (entries.length === 0) return data;
  const copy: Record<string, unknown> = { ...data };
  for (const [key, fn] of entries) {
    setOwnProperty(copy, key, fn(copy));
  }
  return copy;
}

/**
 * Compiles a simple `"${fieldA} ${fieldB}"` template into a read-time computed function.
 */
export function compileTemplate(template: string): (doc: Record<string, unknown>) => string {
  return doc => template.replace(/\$\{([A-Za-z_][A-Za-z0-9_.]*)\}/g, (_, path: string) => {
    const value = getFieldByPath(doc, path);
    return value === undefined || value === null ? '' : String(value);
  });
}
