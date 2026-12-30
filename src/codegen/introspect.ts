import { isPlainObject } from '../types/plain-object';

export type SampleDocumentsByCollection = Readonly<Record<string, readonly Readonly<Record<string, unknown>>[]>>;

interface FieldSummary {
  types: Set<string>;
  present: number;
  nullable: boolean;
  vectorDims: Set<number>;
  nestedDocs: Record<string, unknown>[];
  arrayItems: unknown[];
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const URL_RE = /^https?:\/\/[^\s/$.?#].[^\s]*$/i;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function classifyScalar(value: unknown, summary: FieldSummary): void {
  if (value === null) {
    summary.nullable = true;
    return;
  }
  if (value === undefined) return;
  if (value instanceof Date) {
    summary.types.add('timestamp');
    return;
  }
  if (typeof value === 'string') {
    if (ISO_DATE_RE.test(value)) summary.types.add('timestamp');
    else if (EMAIL_RE.test(value)) summary.types.add('string(email)');
    else if (UUID_RE.test(value)) summary.types.add('string(uuid)');
    else if (URL_RE.test(value)) summary.types.add('string(url)');
    else summary.types.add('string');
    return;
  }
  if (typeof value === 'number') {
    summary.types.add(Number.isInteger(value) ? 'int' : 'number');
    return;
  }
  if (typeof value === 'boolean') {
    summary.types.add('boolean');
    return;
  }
  if (Array.isArray(value)) {
    if (value.length > 0 && value.every(v => typeof v === 'number' && Number.isFinite(v))) {
      summary.types.add('vector_or_number_array');
      summary.vectorDims.add(value.length);
    } else {
      summary.types.add('array');
      for (const item of value) summary.arrayItems.push(item);
    }
    return;
  }
  if (isPlainObject(value)) {
    if (typeof value.seconds === 'number' && typeof value.nanoseconds === 'number') {
      summary.types.add('timestamp');
    } else {
      summary.types.add('object');
      summary.nestedDocs.push(value);
    }
    return;
  }
  summary.types.add('unknown');
}

const YAML_IDENT_RE = /^[A-Za-z_][A-Za-z0-9_-]*$/;
const PROTO_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const YAML_RESERVED = new Set(['true', 'false', 'null', 'yes', 'no', 'on', 'off']);

function yamlKey(key: string): string {
  return YAML_IDENT_RE.test(key) && !YAML_RESERVED.has(key.toLowerCase()) ? key : JSON.stringify(key);
}

function inferTypeString(summary: FieldSummary, totalDocs: number): string {
  const { types, nullable, vectorDims, arrayItems } = summary;
  let base: string;
  if (types.size === 0) {
    base = 'unknown';
  } else if (types.size === 1) {
    const only = [...types][0]!;
    if (only === 'vector_or_number_array') {
      if (vectorDims.size === 1) {
        const dim = [...vectorDims][0]!;
        base = dim >= 8 && dim <= 2048 ? `vector(${dim})` : 'number[]';
      } else {
        base = 'number[]';
      }
    } else if (only === 'array') {
      const itemSummary: FieldSummary = {
        types: new Set(), present: 0, nullable: false, vectorDims: new Set(), nestedDocs: [], arrayItems: [],
      };
      for (const item of arrayItems) classifyScalar(item, itemSummary);
      const itemType = itemSummary.types.size === 1 && [...itemSummary.types][0] !== 'object' && [...itemSummary.types][0] !== 'array'
        ? ([...itemSummary.types][0] === 'vector_or_number_array' ? 'number[]' : [...itemSummary.types][0]!)
        : 'unknown';
      base = `${itemType}[]`;
    } else {
      base = only;
    }
  } else if (types.size === 2 && types.has('int') && types.has('number')) {
    base = 'number';
  } else {
    base = 'unknown';
  }
  const optional = summary.present < totalDocs ? '?' : '';
  const nullSuffix = nullable ? ' | null' : '';
  return `${base}${nullSuffix}${optional}`;
}

function emitFieldsYaml(docs: readonly Readonly<Record<string, unknown>>[], indent: string): string[] {
  const summaries = new Map<string, FieldSummary>();
  for (const doc of docs) {
    for (const [key, value] of Object.entries(doc)) {
      if (key === 'id' || PROTO_KEYS.has(key)) continue;
      let summary = summaries.get(key);
      if (summary === undefined) {
        summary = {
          types: new Set(), present: 0, nullable: false, vectorDims: new Set(), nestedDocs: [], arrayItems: [],
        };
        summaries.set(key, summary);
      }
      if (value !== undefined) summary.present++;
      classifyScalar(value, summary);
    }
  }
  const lines: string[] = [];
  for (const [key, summary] of summaries) {
    const safeKey = yamlKey(key);
    if (summary.types.size === 1 && summary.types.has('object') && summary.nestedDocs.length > 0 && !summary.nullable && summary.present === docs.length) {
      lines.push(`${indent}${safeKey}:`);
      lines.push(...emitFieldsYaml(summary.nestedDocs, `${indent}  `));
    } else if (summary.types.size === 1 && summary.types.has('object') && summary.nestedDocs.length > 0) {
      lines.push(`${indent}${safeKey}:`);
      lines.push(`${indent}  type: object`);
      if (summary.present < docs.length) lines.push(`${indent}  optional: true`);
      if (summary.nullable) lines.push(`${indent}  nullable: true`);
      lines.push(`${indent}  fields:`);
      lines.push(...emitFieldsYaml(summary.nestedDocs, `${indent}    `));
    } else {
      lines.push(`${indent}${safeKey}: ${inferTypeString(summary, docs.length)}`);
    }
  }
  return lines;
}

/**
 * Infers a draft `models.yaml` string from sample Firestore documents keyed by collection name.
 */
export function introspectDocuments(collections: SampleDocumentsByCollection): string {
  const lines: string[] = ['models:'];
  for (const [name, docs] of Object.entries(collections)) {
    if (PROTO_KEYS.has(name)) continue;
    lines.push(`  ${yamlKey(name)}:`);
    lines.push('    fields:');
    if (docs.length === 0) {
      lines.push('      # No sample documents provided');
    } else {
      lines.push(...emitFieldsYaml(docs, '      '));
    }
  }
  return `${lines.join('\n')}\n`;
}
