import { softDeleteField } from '../converters/soft-delete';
import { literal, pascalName, propertyKey, quote, stageFields } from './generator';
import { parseModelsYaml } from './parser';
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

const FORMAT_CHECKS: Record<StringFormat, RegExp> = {
  email: /^[a-z0-9_+-]+(?:\.[a-z0-9_+-]+)*@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}$/i,
  url: /^https?:\/\/[a-z0-9-]+(?:\.[a-z0-9-]+)+(?:[/:?#].*)?$/i,
  uuid: /^[\da-f]{8}-[\da-f]{4}-[1-8][\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i,
};

const SAMPLE_CHARS = 'aA0xX1bB9_- .@/:';

function repeatOptions(sample: string, quantifier: string, minLength: number): string[] {
  const [, lower, comma, upper] = /^\{(\d+)(?:(,)(\d*))?\}$/.exec(quantifier) ?? [];
  const min = lower === undefined ? Number(quantifier === '+') : Number(lower);
  const max = lower === undefined ? (quantifier === '?' ? 1 : Infinity)
    : comma === undefined ? min : upper === '' ? Infinity : Number(upper);
  const target = Math.min(max, Math.max(min, Math.ceil(minLength / sample.length)));
  const counts = [...new Set([min, Math.min(max, min + 1), target])];
  return counts.flatMap(count => count <= 10_000 ? [sample.repeat(count)] : []);
}

/** Samples common regex constructs. Candidates are always checked against the original regex. */
function patternSamples(pattern: string, minLength: number): string[] {
  const tokens = pattern.match(/\[(?:\\.|[^\]\\])*\]|\\(?:u[\da-fA-F]{4}|x[\da-fA-F]{2}|.)|\(\?:|\{\d+(?:,\d*)?\}|./gs) ?? [];
  let index = 0;

  function alternatives(): string[] {
    const choices: string[] = [];
    let sequence = [''];
    while (index < tokens.length) {
      const token = tokens[index++]!;
      if (token === ')') break;
      if (token === '|') {
        choices.push(...sequence);
        sequence = [''];
        continue;
      }

      let samples: string[];
      if (token === '(' || token === '(?:') samples = alternatives();
      else if (token === '^' || token === '$' || token === '\\b' || token === '\\B') continue;
      else if (token === '.' || token.startsWith('[') || token.startsWith('\\')) {
        const re = new RegExp(`^(?:${token})$`);
        const characters = [...new Set([...(token.match(/[a-zA-Z0-9]/g) ?? []), ...SAMPLE_CHARS])];
        // Decode escaped literals as well as representative members of character classes.
        const escaped = /^\\(?:u([\da-f]{4})|x([\da-f]{2})|([^dDsSwW]))$/i.exec(token);
        if (escaped) {
          const [, unicode, hex, char] = escaped;
          characters.unshift(unicode || hex ? String.fromCharCode(parseInt((unicode ?? hex)!, 16)) : char!);
        }
        samples = characters.filter(char => re.test(char)).slice(0, 4);
      } else samples = [token];

      const next = tokens[index];
      if (next !== undefined && /^(?:[?*+]|\{\d)/.test(next)) {
        index++;
        if (tokens[index] === '?') index++;
        samples = samples.flatMap(sample => sample === '' ? [''] : repeatOptions(sample, next, minLength));
      }
      sequence = sequence.flatMap(prefix => samples.map(sample => prefix + sample)).slice(0, 64);
    }
    return [...choices, ...sequence];
  }

  return alternatives();
}

function fixtureString(spec: Extract<FieldSpec, { kind: 'string' }>, path: string): string | null {
  const min = Math.max(0, Math.ceil(spec.min ?? 0));
  const max = Math.floor(spec.max ?? Infinity);
  const canonical = spec.format === undefined ? 'example' : FORMATS[spec.format];
  const samples = [canonical];
  if (spec.format === 'email') samples.push('a@b.co', `${'a'.repeat(Math.max(1, min - 5))}@b.co`);
  else if (spec.format === 'url') samples.push('https://a.co'.padEnd(min, '/'), 'http://a.co'.padEnd(min, '/'));
  else if (spec.format === undefined) {
    const length = Math.min(max, Math.max(min, canonical.length));
    if (length >= 0) samples.push(canonical.slice(0, length).padEnd(length, 'a'));
  }

  const regex = spec.pattern === undefined ? undefined : new RegExp(spec.pattern);
  if (spec.pattern !== undefined) {
    samples.push(...patternSamples(spec.pattern, min).flatMap(sample => [
      sample, sample.padEnd(min, sample.at(-1) ?? 'a'), sample.padStart(min, sample[0] ?? 'a'),
    ]));
  }
  for (let sample of samples) {
    if (spec.trim) sample = sample.trim();
    if (spec.lowercase) sample = sample.toLowerCase();
    if (spec.uppercase) sample = sample.toUpperCase();
    if (sample.length < min || sample.length > max || regex?.test(sample) === false) continue;
    if (spec.format === undefined || FORMAT_CHECKS[spec.format].test(sample)) return sample;
  }
  if (spec.nullable) return null;
  throw new YamlModelError('could not sample a string matching the constraints; supply a default', path);
}

function fixtureFields(fields: Fields, path: string): string[] {
  return Object.entries(fields).map(([key, spec]) =>
    `${propertyKey(key)}: ${fixtureValue(spec, `${path}.${key}`)}`);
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

function fixtureValue(spec: FieldSpec, path: string): string {
  if (spec.default !== undefined) return literal(spec.default);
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
    case 'date':
    case 'timestamp': return "new Date('2025-01-01T00:00:00.000Z')";
    case 'enum': return quote(spec.values[0]!);
    case 'array': {
      const count = Math.max(0, Math.ceil(spec.min ?? 0));
      if (count > (spec.max ?? Infinity)) throw new YamlModelError('no array length in the specified bounds', path);
      if (count === 0) return '[]';
      const item = fixtureValue(spec.item, `${path}.item`);
      return count === 1 ? `[${item}]` : `Array.from({ length: ${count} }, () => (${item}))`;
    }
    case 'record': return object([`example: ${fixtureValue(spec.value, `${path}.value`)}`]);
    case 'object': return object(fixtureFields(spec.fields, path));
    case 'union': {
      const [tag, fields] = Object.entries(spec.variants)[0]!;
      return object([`${propertyKey(spec.discriminator)}: ${quote(tag)}`, ...fixtureFields(fields, `${path}.${tag}`)]);
    }
  }
}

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
        const entries = fixtureFields(modelFixtureFields(model, stage), modelPath.join('.'));
        if (stage === 'get' && model.injectId !== false) entries.unshift("id: 'fixture-id'");
        const modelNsType = `Models.${type}`;
        factories.push([
          `export function create${type}Fixture(overrides?: Partial<${modelNsType}>): ${modelNsType} {`,
          `  const fixture: ${modelNsType} = {`,
          ...entries.map(entry => `    ${entry},`),
          '  };',
          '  return Object.assign(fixture, overrides);',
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
  return `${[header.join('\n'), ...imports, ...factories].join('\n\n')}\n`;
}

export function generateFixturesFromYaml(yaml: string, options?: GenerateFixturesOptions): string {
  return generateFixtures(parseModelsYaml(yaml), options);
}
