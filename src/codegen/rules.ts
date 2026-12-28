import { softDeleteField } from '../converters/soft-delete';
import { setOwnProperty } from '../types/plain-object';
import { pascalName, quote } from './generator';
import { flaggedPaths, parseModelsYaml } from './parser';
import { YamlModelError } from './types';
import type { FieldSpec, ModelSpec, ModelsConfig } from './types';

export interface GenerateRulesOptions {
  readonly sourceFile?: string;
}

type Fields = Readonly<Record<string, FieldSpec>>;

const list = (items: readonly string[]): string => `[${items.map(quote).join(', ')}]`;

function bounds(value: string, { min, max }: { min?: number; max?: number }): string[] {
  return [
    ...(min === undefined ? [] : [`${value} >= ${min}`]),
    ...(max === undefined ? [] : [`${value} <= ${max}`]),
  ];
}

function shape(data: string, fields: Fields): string[] {
  const entries = Object.entries(fields);
  const required = entries.filter(([, spec]) => !spec.optional && !spec.readOnly && spec.default === undefined);
  return [
    `${data}.keys().hasAll(${list(required.map(([key]) => key))})`,
    `${data}.keys().hasOnly(${list(entries.map(([key]) => key))})`,
    ...entries.flatMap(([key, spec]) => {
      const checks = fieldChecks(`${data}[${quote(key)}]`, spec);
      if (checks.length === 0) return [];
      const check = checks.join(' && ');
      return [required.some(([name]) => name === key) ? check : `(!(${quote(key)} in ${data}) || (${check}))`];
    }),
  ];
}

function fieldChecks(value: string, spec: FieldSpec): string[] {
  const checks = baseChecks(value, spec);
  return spec.nullable && checks.length > 0
    ? [`(${value} == null || (${checks.join(' && ')}))`]
    : checks;
}

function baseChecks(value: string, spec: FieldSpec): string[] {
  switch (spec.kind) {
    case 'string':
      return [
        `${value} is string`,
        ...bounds(`${value}.size()`, spec),
        // JavaScript tests for a substring, whereas Rules matches the entire string.
        ...(spec.pattern === undefined ? [] : [`${value}.matches(${quote(`(?s:.*)(?:${spec.pattern})(?s:.*)`)})`]),
      ];
    case 'number':
    case 'int': return [`${value} is ${spec.kind}`, ...bounds(value, spec)];
    case 'boolean': return [`${value} is bool`];
    case 'date':
    case 'timestamp': return [`${value} is timestamp`];
    case 'unknown': return [];
    case 'enum': return [`${value} in ${list(spec.values)}`];
    case 'array': return [`${value} is list`, ...bounds(`${value}.size()`, spec)];
    case 'record': return [`${value} is map`];
    case 'object': return [`${value} is map`, ...shape(value, spec.fields)];
    case 'union': {
      const variants = Object.entries(spec.variants).map(([tag, fields]) => [
        `${value}[${quote(spec.discriminator)}] == ${quote(tag)}`,
        ...shape(value, { [spec.discriminator]: { kind: 'unknown' }, ...fields }),
      ].join(' && '));
      return [
        `${value} is map`,
        `${quote(spec.discriminator)} in ${value}`,
        `((${variants.join(') || (')}))`,
      ];
    }
  }
}

function storedFields(model: ModelSpec, depth: number): Fields {
  const fields = { ...model.fields };
  const timestamps = typeof model.timestamps === 'object' ? model.timestamps : undefined;
  if (model.timestamps !== false && timestamps?.enabled !== false) {
    for (const key of [timestamps?.createdAtField ?? 'createdAt', timestamps?.updatedAtField ?? 'updatedAt']) {
      if (!Object.hasOwn(fields, key)) setOwnProperty(fields, key, { kind: 'timestamp', optional: true });
    }
  }
  const versionField = model.versionField ?? 'schemaVersion';
  if (model.schemaVersion !== undefined && !Object.hasOwn(fields, versionField)) {
    setOwnProperty(fields, versionField, { kind: 'int', optional: true });
  }
  const deletedAt = softDeleteField(model.softDelete);
  if (deletedAt !== undefined && !Object.hasOwn(fields, deletedAt)) {
    setOwnProperty(fields, deletedAt, { kind: 'timestamp', optional: true, nullable: true });
  }
  const parent = model.parentalIdField ?? 'parentalId';
  if (parent !== false && (depth > 1 || model.parentalIdField !== undefined) && !Object.hasOwn(fields, parent)) {
    setOwnProperty(fields, parent, { kind: 'string', optional: true });
  }
  if (model.injectId !== false) delete fields.id;
  return fields;
}

function immutableChecks(model: ModelSpec): string[] {
  const createdAtField = typeof model.timestamps === 'object' && model.timestamps.enabled !== false
    ? model.timestamps.createdAtField ?? 'createdAt'
    : 'createdAt';
  const groups = new Map<string, Set<string>>();
  for (const path of [
    ...(model.immutableFields ?? [createdAtField]),
    ...flaggedPaths(model.fields, 'immutable'),
    ...flaggedPaths(model.fields, 'createOnly'),
  ]) {
    const segments = path.split('.');
    const key = segments.pop()!;
    const parent = segments.join('.');
    if (!groups.has(parent)) groups.set(parent, new Set());
    groups.get(parent)!.add(key);
  }
  return Array.from(groups, ([parent, keys]) => {
    const map = (name: string) => parent === '' ? name : parent.split('.').reduce(
      (data, segment) => `mapOrEmpty(${data}.get(${quote(segment)}, {}))`,
      name,
    );
    return `!${map('after')}.diff(${map('before')}).affectedKeys().hasAny(${list([...keys])})`;
  });
}

function wrapUserExpr(expr: string): string {
  return expr.includes('//') || /[\r\n]/.test(expr) ? `(\n${expr}\n)` : `(${expr})`;
}

export function generateFirestoreRules(config: ModelsConfig, options: GenerateRulesOptions = {}): string {
  const lines = [
    "rules_version = '2';",
    '// Auto-generated by typed-firestore-odm codegen. Do not edit manually.',
    ...(options.sourceFile ? [`// Source: ${options.sourceFile.replace(/\s+/g, ' ')}`] : []),
    'service cloud.firestore {',
    '  match /databases/{database}/documents {',
  ];
  const validators: string[] = [];
  const names = new Set<string>();
  let needsMapHelper = false;

  function matches(models: Readonly<Record<string, ModelSpec>>, path: readonly string[], guards: readonly string[]): string[] {
    const collections = new Set<string>();
    return Object.entries(models).flatMap(([key, model]) => {
      const modelPath = [...path, key];
      if (collections.has(model.name)) {
        throw new YamlModelError(`duplicate Rules match for collection "${model.name}"`, modelPath.join('.'));
      }
      collections.add(model.name);

      const base = pascalName(modelPath).replace(/[^a-zA-Z0-9_]/gu, char => `_${char.codePointAt(0)!.toString(16)}_`);
      let name = base;
      for (let suffix = 2; names.has(name) || names.has(`${name}Update`); suffix++) name = `${base}${suffix}`;
      names.add(name);
      names.add(`${name}Update`);
      const validator = `isValid${name}`;
      const checks = immutableChecks(model);
      needsMapHelper ||= checks.some(check => check.startsWith('!mapOrEmpty'));
      validators.push(
        `    function ${validator}(data) {`,
        `      return ${shape('data', storedFields(model, modelPath.length)).join('\n        && ')};`,
        '    }',
        '',
        `    function ${validator}Update(before, after) {`,
        `      return ${[...checks, `${validator}(after)`].join('\n        && ')};`,
        '    }',
        '',
      );

      const depth = modelPath.length;
      const indent = '  '.repeat(depth + 1);
      const docId = depth === 1 ? 'docId' : `docId${depth}`;
      // Arbitrary Firestore collection IDs can contain punctuation the Rules path grammar reserves.
      const literalPath = /^[A-Za-z_][A-Za-z0-9_-]*$/.test(model.name);
      const collection = literalPath ? model.name : `{collection${depth}}`;
      const matchGuards = literalPath ? guards : [...guards, `collection${depth} == ${quote(model.name)}`];
      const guard = matchGuards.map(check => `${check} && `).join('');
      const rules = model.rules;
      return [
        `${indent}match /${collection}/{${docId}} {`,
        ...(rules === undefined ? [
          `${indent}  // Use ${validator} and ${validator}Update in your write rules.`,
          `${indent}  allow read, write: if false;`,
        ] : [
          `${indent}  allow read: if ${guard}${wrapUserExpr(rules.read ?? 'false')};`,
          `${indent}  allow create: if ${guard}${wrapUserExpr(rules.create ?? rules.write ?? 'false')} && ${validator}(request.resource.data);`,
          `${indent}  allow update: if ${guard}${wrapUserExpr(rules.update ?? rules.write ?? 'false')} && ${validator}Update(resource.data, request.resource.data);`,
          `${indent}  allow delete: if ${guard}${wrapUserExpr(rules.delete ?? rules.write ?? 'false')};`,
        ]),
        ...matches(model.subcollections ?? {}, modelPath, matchGuards),
        `${indent}}`,
      ];
    });
  }

  const blocks = matches(config.models, [], []);
  return [...lines,
    '    // Lists and records are checked as containers. Patterns use RE2 syntax.',
    ...(needsMapHelper ? ['    function mapOrEmpty(value) {', '      return value is map ? value : {};', '    }', ''] : []),
    ...validators, ...blocks, '  }', '}', '',
  ].join('\n');
}

export function generateRulesFromYaml(yaml: string, options?: GenerateRulesOptions): string {
  return generateFirestoreRules(parseModelsYaml(yaml), options);
}
