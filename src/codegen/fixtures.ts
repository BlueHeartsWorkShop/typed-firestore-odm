import { softDeleteField } from '../converters/soft-delete';
import { literal, normalizeDefaultValue, pascalName, propertyKey, quote, stageFields } from './generator';
import { parseModelsYaml } from './parser';
import { FORMAT_CHECKS, hasUnsafeQuantifiers } from './shorthand';
import { YamlModelError } from './types';
import type { FieldSpec, ModelSpec, ModelsConfig, StringFormat } from './types';

export interface GenerateFixturesOptions {
  readonly sourceFile?: string;
  readonly modelsImportPath?: string;
}

type Fields = Readonly<Record<string, FieldSpec>>;

const FORMATS: Record<StringFormat, string> = {
  email: 'user@example.com',
  url: 'https://example.com',
  uuid: '00000000-0000-4000-8000-000000000000',
};

const MAX_REPEAT = 64;
const MAX_SAMPLE_LENGTH = 256;
const MAX_CANDIDATES = 64;
const MAX_ARRAY_FIXTURE_LENGTH = 256;
const MAX_FIXTURE_NODES = 4096;
const SAMPLE_CHAR_FALLBACK = 'aA0xX1bB9_- .@/:';

interface FixtureBudget {
  remaining: number;
}

function consumeNodes(budget: FixtureBudget, count: number, path: string): void {
  budget.remaining -= count;
  if (budget.remaining < 0) {
    throw new YamlModelError(
      `fixture expansion exceeds node limit of ${MAX_FIXTURE_NODES}; reduce nested array lengths or supply a default`,
      path,
    );
  }
}

function defaultNodeCost(value: unknown, limit: number, ancestors = new Set<object>()): number {
  if (value === null || typeof value !== 'object') return 1;
  if (limit <= 0 || ancestors.has(value)) return 1;
  ancestors.add(value);
  try {
    let total = 1;
    const children = Array.isArray(value) ? value : Object.values(value);
    for (const child of children) {
      if (total > limit) return limit + 1;
      total += defaultNodeCost(child, limit - total, ancestors);
    }
    return total;
  } finally {
    ancestors.delete(value);
  }
}

function canVaryByIndex(spec: FieldSpec): boolean {
  if (spec.default !== undefined) return false;
  switch (spec.kind) {
    case 'string':
      return spec.pattern === undefined;
    case 'int':
    case 'number':
      return true;
    case 'enum':
      return spec.values.length > 1;
    default:
      return false;
  }
}

/** Parses a single character-class / escape token into one deterministic matching char. */
function sampleCharToken(token: string): string | undefined {
  if (token === '.') return 'a';
  if (token === '\\d') return '0';
  if (token === '\\D') return 'a';
  if (token === '\\w') return 'a';
  if (token === '\\W') return '-';
  if (token === '\\s') return ' ';
  if (token === '\\S') return 'a';
  const escaped = /^\\(?:u([\da-f]{4})|x([\da-f]{2})|(.))$/i.exec(token);
  if (escaped) {
    const [, unicode, hex, char] = escaped;
    return unicode || hex ? String.fromCharCode(parseInt((unicode ?? hex)!, 16)) : char!;
  }
  if (token.startsWith('[')) {
    try {
      const re = new RegExp(`^(?:${token})$`);
      const candidates = [...(token.match(/[a-zA-Z0-9]/g) ?? []), ...SAMPLE_CHAR_FALLBACK];
      for (const ch of candidates) {
        if (re.test(ch)) return ch;
      }
    } catch {
      return undefined;
    }
  }
  return undefined;
}

/**
 * Generates a single strictly bounded deterministic sample for simple regex patterns.
 * Avoids combinatorial expansion / ReDoS risks.
 */
function samplePattern(pattern: string): string[] {
  const tokens = pattern.match(/\[(?:\\.|[^\]\\])*\]|\\(?:u[\da-fA-F]{4}|x[\da-fA-F]{2}|.)|\(\?:|\{\d+(?:,\d*)?\}|./gs) ?? [];
  if (tokens.length > MAX_SAMPLE_LENGTH) return [];

  let result = '';
  let steps = 0;
  let i = 0;
  while (i < tokens.length && steps < MAX_SAMPLE_LENGTH && result.length < MAX_SAMPLE_LENGTH) {
    steps++;
    const token = tokens[i++]!;
    if (token === '^' || token === '$' || token === '\\b' || token === '\\B') continue;
    if (token === '|') break; // Pick the first branch deterministically.
    if (token === '(' || token === '(?:' || token === ')') continue;

    let piece: string;
    if (token === '.' || token.startsWith('[') || token.startsWith('\\')) {
      const sampled = sampleCharToken(token);
      if (sampled === undefined) return [];
      piece = sampled;
    } else {
      piece = token;
    }

    const next = tokens[i];
    if (next !== undefined && /^(?:[?*+]|\{\d)/.test(next)) {
      i++;
      if (tokens[i] === '?') i++;
      let count = 1;
      if (next === '?') count = 0;
      else if (next === '*') count = 0;
      else if (next === '+') count = 1;
      else {
        const match = /^\{(\d+)/.exec(next);
        count = match ? Math.min(Number(match[1]), MAX_REPEAT) : 1;
      }
      const remaining = MAX_SAMPLE_LENGTH - result.length;
      const clamped = piece.length === 0 ? 0 : Math.min(count, Math.floor(remaining / piece.length));
      piece = piece.repeat(clamped);
    }
    result += piece;
  }

  return result.length <= MAX_SAMPLE_LENGTH ? [result] : [];
}

function fixtureString(spec: Extract<FieldSpec, { kind: 'string' }>, path: string): string | null {
  const min = Math.max(0, Math.ceil(spec.min ?? 0));
  const max = Math.floor(spec.max ?? Infinity);
  const canonical = spec.format === undefined ? 'example' : FORMATS[spec.format];
  const candidates: string[] = [canonical];

  if (spec.format === 'email') {
    candidates.push('a@b.co');
    if (min <= MAX_SAMPLE_LENGTH) {
      candidates.push(`${'a'.repeat(Math.max(1, min - 5))}@b.co`);
    }
  } else if (spec.format === 'url') {
    const padLen = Math.min(min, MAX_SAMPLE_LENGTH);
    candidates.push('https://a.co'.padEnd(padLen, '/'), 'http://a.co'.padEnd(padLen, '/'));
  } else if (spec.format === undefined) {
    const length = Math.min(max, Math.max(min, canonical.length));
    if (length >= 0 && length <= MAX_SAMPLE_LENGTH) {
      candidates.push(canonical.slice(0, length).padEnd(length, 'a'));
    }
  }

  if (spec.pattern !== undefined && hasUnsafeQuantifiers(spec.pattern)) {
    throw new YamlModelError(
      'pattern contains potentially unsafe nested or ambiguous quantifiers; supply a default',
      path,
    );
  }
  if (spec.pattern !== undefined) {
    for (const sample of samplePattern(spec.pattern)) {
      if (candidates.length >= MAX_CANDIDATES) break;
      candidates.push(sample);
      if (min > sample.length && min <= MAX_SAMPLE_LENGTH) {
        candidates.push(sample.padEnd(min, sample.at(-1) ?? 'a'));
        candidates.push(sample.padStart(min, sample[0] ?? 'a'));
      }
    }
  }

  const regex = spec.pattern === undefined ? undefined : new RegExp(spec.pattern);
  for (const raw of candidates.slice(0, MAX_CANDIDATES)) {
    let sample = raw;
    if (spec.trim) sample = sample.trim();
    if (spec.lowercase) sample = sample.toLowerCase();
    if (spec.uppercase) sample = sample.toUpperCase();
    if (sample.length < min || sample.length > max) continue;
    if (regex !== undefined && !regex.test(sample)) continue;
    if (spec.format !== undefined && !FORMAT_CHECKS[spec.format].test(sample)) continue;
    return sample;
  }
  if (spec.nullable) return null;
  throw new YamlModelError('could not sample a string matching the constraints; supply a default', path);
}

function fixtureFields(fields: Fields, path: string, budget: FixtureBudget): string[] {
  return Object.entries(fields).map(([key, spec]) =>
    `${propertyKey(key)}: ${fixtureValue(spec, `${path}.${key}`, budget)}`);
}

/** Prefer current, active metadata when those keys are part of the fixture's schema. */
function modelFixtureFields(model: ModelSpec, stage: 'get' | 'create'): Fields {
  const fields = stageFields(model.fields, stage);
  const versionField = model.versionField ?? 'schemaVersion';
  const deletedAt = softDeleteField(model.softDelete);
  return Object.fromEntries(Object.entries(fields).map(([key, spec]) => {
    const version = model.schemaVersion;
    if (key === versionField && version !== undefined &&
        (spec.kind === 'unknown' || ((spec.kind === 'int' || spec.kind === 'number') &&
          version >= (spec.min ?? -Infinity) && version <= (spec.max ?? Infinity)))) {
      return [key, { ...spec, default: version }];
    }
    if (key === deletedAt && (spec.nullable || spec.kind === 'unknown')) {
      return [key, { ...spec, default: null }];
    }
    return [key, spec];
  }));
}

const object = (entries: readonly string[]): string => entries.length === 0 ? '{}' : `{ ${entries.join(', ')} }`;

/** Produces a distinct element for index `i` when feasible without violating constraints. */
function distinctItemValue(spec: FieldSpec, index: number, path: string, budget: FixtureBudget): string {
  if (spec.default !== undefined) {
    const normalized = normalizeDefaultValue(spec, spec.default);
    consumeNodes(budget, defaultNodeCost(normalized, budget.remaining), path);
    return literal(normalized);
  }
  switch (spec.kind) {
    case 'string': {
      if (spec.pattern !== undefined) return fixtureValue(spec, path, budget);
      consumeNodes(budget, 1, path);
      const min = Math.max(0, Math.ceil(spec.min ?? 0));
      const max = Math.floor(spec.max ?? Infinity);
      const normalize = (value: string): string => {
        let out = spec.trim ? value.trim() : value;
        if (spec.lowercase) out = out.toLowerCase();
        if (spec.uppercase) out = out.toUpperCase();
        return out;
      };
      const pickValid = (candidates: readonly string[]): string | undefined => {
        for (const raw of candidates) {
          const value = normalize(raw);
          if (value.length < min || value.length > max) continue;
          if (spec.format !== undefined && !FORMAT_CHECKS[spec.format].test(value)) continue;
          return value;
        }
        return undefined;
      };
      const suffix = String(index + 1);
      let candidates: string[];
      if (spec.format === 'email') {
        candidates = [`user${suffix}@example.com`, `u${suffix}@a.co`];
        if (min <= MAX_SAMPLE_LENGTH) {
          const domain = '@example.com';
          const localLen = Math.max(suffix.length + 1, min - domain.length);
          candidates.push(`u${'a'.repeat(Math.max(0, localLen - suffix.length - 1))}${suffix}${domain}`);
          const shortDomain = '@a.co';
          const shortLocalLen = Math.max(suffix.length, min - shortDomain.length);
          candidates.push(`${'a'.repeat(Math.max(0, shortLocalLen - suffix.length))}${suffix}${shortDomain}`);
        }
      } else if (spec.format === 'url') {
        candidates = [`https://example.com/${suffix}`, `https://a.co/${suffix}`, `http://a.co/${suffix}`];
        if (min <= MAX_SAMPLE_LENGTH) {
          const base = `https://example.com/${suffix}`;
          if (min > base.length) {
            candidates.push(`${base}${'/a'.repeat(Math.ceil((min - base.length) / 2))}`.slice(0, min));
          }
        }
      } else if (spec.format === 'uuid') {
        candidates = [`00000000-0000-4000-8000-${suffix.padStart(12, '0')}`];
      } else {
        candidates = [`example-${suffix}`];
      }
      const chosen = pickValid(candidates);
      if (chosen !== undefined) return literal(chosen);
      return fixtureValue(spec, path, budget);
    }
    case 'int': {
      consumeNodes(budget, 1, path);
      const min = Math.ceil(spec.min ?? -Infinity);
      const max = Math.floor(spec.max ?? Infinity);
      if (min > max) throw new YamlModelError('no integer in the specified bounds', path);
      const base = Math.min(max, Math.max(min, 0));
      const val = base + index <= max ? base + index : base;
      return String(val);
    }
    case 'number': {
      consumeNodes(budget, 1, path);
      const min = spec.min ?? -Infinity;
      const max = spec.max ?? Infinity;
      const base = Math.min(max, Math.max(min, 0));
      const val = base + index <= max ? base + index : base;
      return String(val);
    }
    case 'enum':
      consumeNodes(budget, 1, path);
      return quote(spec.values[index % spec.values.length]!);
    default:
      return fixtureValue(spec, path, budget);
  }
}

function fixtureValue(spec: FieldSpec, path: string, budget: FixtureBudget): string {
  if (spec.default !== undefined) {
    const normalized = normalizeDefaultValue(spec, spec.default);
    consumeNodes(budget, defaultNodeCost(normalized, budget.remaining), path);
    return literal(normalized);
  }
  consumeNodes(budget, 1, path);
  switch (spec.kind) {
    case 'string': return literal(fixtureString(spec, path));
    case 'number': return String(Math.min(spec.max ?? Infinity, Math.max(spec.min ?? -Infinity, 0)));
    case 'int': {
      const min = Math.ceil(spec.min ?? -Infinity);
      const max = Math.floor(spec.max ?? Infinity);
      if (min > max) throw new YamlModelError('no integer in the specified bounds', path);
      return String(Math.min(max, Math.max(min, 0)));
    }
    case 'boolean': return 'false';
    case 'unknown': return 'null';
    case 'ref': return quote(`${spec.target.split('.').pop()}-1`);
    case 'vector': return `Array.from({ length: ${spec.dimension} }, () => 0)`;
    case 'date':
    case 'timestamp': return "new Date('2025-01-01T00:00:00.000Z')";
    case 'enum': return quote(spec.values[0]!);
    case 'array': {
      const count = Math.max(0, Math.ceil(spec.min ?? 0));
      if (count > (spec.max ?? Infinity)) throw new YamlModelError('no array length in the specified bounds', path);
      if (count > MAX_ARRAY_FIXTURE_LENGTH) {
        throw new YamlModelError(
          `array min length ${count} exceeds fixture generation limit of ${MAX_ARRAY_FIXTURE_LENGTH}; supply a default`,
          path,
        );
      }
      if (count === 0) return '[]';
      if (count === 1) return `[${fixtureValue(spec.item, `${path}.item`, budget)}]`;
      if (!canVaryByIndex(spec.item)) {
        const before = budget.remaining;
        const single = fixtureValue(spec.item, `${path}.item`, budget);
        const itemCost = before - budget.remaining;
        consumeNodes(budget, itemCost * (count - 1), path);
        return `Array.from({ length: ${count} }, () => (${single}))`;
      }
      const items = Array.from({ length: count }, (_, i) => distinctItemValue(spec.item, i, `${path}.item`, budget));
      if (items.every(item => item === items[0])) {
        return `Array.from({ length: ${count} }, () => (${items[0]}))`;
      }
      return `[${items.join(', ')}]`;
    }
    case 'record': return object([`example: ${fixtureValue(spec.value, `${path}.value`, budget)}`]);
    case 'object': return object(fixtureFields(spec.fields, path, budget));
    case 'union': {
      const [tag, fields] = Object.entries(spec.variants)[0]!;
      return object([`${propertyKey(spec.discriminator)}: ${quote(tag)}`, ...fixtureFields(fields, `${path}.${tag}`, budget)]);
    }
  }
}

const DEEP_MERGE_HELPER = [
  'function isPlainObject(value: unknown): value is Record<string, unknown> {',
  "  return typeof value === 'object' && value !== null && !Array.isArray(value) && !(value instanceof Date) && Object.getPrototypeOf(value) === Object.prototype;",
  '}',
  '',
  'function deepMerge<T extends Record<string, unknown>>(base: T, overrides?: Record<string, unknown>): T {',
  '  if (!overrides) return base;',
  '  const result: Record<string, unknown> = { ...base };',
  '  for (const [key, value] of Object.entries(overrides)) {',
  "    if (key === '__proto__' || key === 'constructor' || key === 'prototype') continue;",
  '    const existing = result[key];',
  '    result[key] = isPlainObject(existing) && isPlainObject(value)',
  '      ? deepMerge(existing, value)',
  '      : value;',
  '  }',
  '  return result as T;',
  '}',
].join('\n');

export function generateFixtures(config: ModelsConfig, options: GenerateFixturesOptions = {}): string {
  const names = new Set<string>();
  const factories: string[] = [];

  function visit(models: Readonly<Record<string, ModelSpec>>, path: readonly string[]): void {
    for (const [key, model] of Object.entries(models)) {
      const modelPath = [...path, key];
      const name = pascalName(modelPath);
      for (const stage of ['get', 'create'] as const) {
        const type = stage === 'get' ? name : `${name}CreateInput`;
        if (names.has(type)) throw new YamlModelError(`generated name "${type}" is already taken`, modelPath.join('.'));
        names.add(type);
        const budget: FixtureBudget = { remaining: MAX_FIXTURE_NODES };
        const entries = fixtureFields(modelFixtureFields(model, stage), modelPath.join('.'), budget);
        if (stage === 'get' && model.injectId !== false) entries.unshift("id: 'fixture-id'");
        const modelNsType = `Models.${type}`;
        factories.push([
          `export function create${type}Fixture(overrides?: Partial<${modelNsType}>): ${modelNsType} {`,
          `  const fixture: ${modelNsType} = {`,
          ...entries.map(entry => `    ${entry},`),
          '  };',
          '  return deepMerge(fixture, overrides);',
          '}',
        ].join('\n'));
      }
      visit(model.subcollections ?? {}, modelPath);
    }
  }

  visit(config.models, []);
  const header = [
    '/* eslint-disable */',
    '// Auto-generated by typed-firestore-odm codegen. Do not edit manually.',
    ...(options.sourceFile ? [`// Source: ${options.sourceFile.replace(/\s+/g, ' ')}`] : []),
  ];
  const importPath = options.modelsImportPath ?? './models';
  const imports = names.size === 0
    ? []
    : [`import type * as Models from ${quote(importPath)};`];
  const parts = [
    header.join('\n'),
    ...imports,
    ...(factories.length > 0 ? [DEEP_MERGE_HELPER] : []),
    ...factories,
  ];
  return `${parts.join('\n\n')}\n`;
}

export function generateFixturesFromYaml(yaml: string, options?: GenerateFixturesOptions): string {
  return generateFixtures(parseModelsYaml(yaml), options);
}
