import { parseModelsYaml } from './parser';
import { YamlModelError } from './types';
import type { FieldSpec, GenerateOptions, ModelSpec, ModelsConfig, SchemaLibrary } from './types';

const DEFAULT_PACKAGE = '@blueheartsworkshop/typed-firestore-odm';
const IMPORTED_TYPES = ['FirestoreAdapter', 'TimestampLike', 'ModelGetData', 'ModelCreateInput', 'ModelUpdateInput'];
const MODEL_OPTIONS = [
  'archiveCollectionName', 'injectId', 'immutableFields', 'ignoreAttributesAtUpdate',
  'parentalIdField', 'validateOnGet', 'validateOnWrite',
] as const;

const quote = (text: string): string =>
  `'${JSON.stringify(text).slice(1, -1).replace(/\\"/g, '"').replace(/'/g, "\\'")}'`;

const propertyKey = (key: string): string =>
  /^[\p{ID_Start}$_][\p{ID_Continue}$]*$/u.test(key) ? key : quote(key);

function block(entries: readonly string[], indent: string): string {
  if (entries.length === 0) return '{}';
  return `{\n${entries.map(entry => `${indent}  ${entry},\n`).join('')}${indent}}`;
}

function literal(value: unknown): string {
  if (typeof value === 'string') return quote(value);
  if (Array.isArray(value)) return `[${value.map(literal).join(', ')}]`;
  if (typeof value !== 'object' || value === null) return String(value);
  const entries = Object.entries(value).map(([key, item]) => `${propertyKey(key)}: ${literal(item)}`);
  return entries.length === 0 ? '{}' : `{ ${entries.join(', ')} }`;
}

function zodBase(spec: FieldSpec, indent: string): string {
  const bounds = (min?: number, max?: number): string =>
    `${min === undefined ? '' : `.min(${min})`}${max === undefined ? '' : `.max(${max})`}`;
  switch (spec.kind) {
    case 'string': return `z.string()${spec.format ? `.${spec.format}()` : ''}${bounds(spec.min, spec.max)}`;
    case 'number': return `z.number()${bounds(spec.min, spec.max)}`;
    case 'int': return `z.number().int()${bounds(spec.min, spec.max)}`;
    case 'boolean': return 'z.boolean()';
    case 'date': return 'z.date()';
    case 'timestamp': return 'dateOrTimestampSchema()';
    case 'unknown': return 'z.unknown()';
    case 'enum': return `z.enum([${spec.values.map(quote).join(', ')}])`;
    case 'array': return `z.array(${zodField(spec.item, indent)})${bounds(spec.min, spec.max)}`;
    case 'record': return `z.record(z.string(), ${zodField(spec.value, indent)})`;
    case 'object': return `z.object(${shape(spec.fields, zodField, indent)})`;
  }
}

function zodField(spec: FieldSpec, indent: string): string {
  const base = `${zodBase(spec, indent)}${spec.nullable ? '.nullable()' : ''}`;
  if (spec.default !== undefined) return `${base}.default(${literal(spec.default)})`;
  return spec.optional ? `${base}.optional()` : base;
}

function valibotBase(spec: FieldSpec, indent: string): string {
  const pipe = (base: string, ...actions: (string | false)[]): string => {
    const used = actions.filter(Boolean);
    return used.length === 0 ? base : `v.pipe(${[base, ...used].join(', ')})`;
  };
  const bound = (action: string, value: number | undefined): string | false =>
    value !== undefined && `v.${action}(${value})`;
  switch (spec.kind) {
    case 'string':
      return pipe('v.string()', spec.format !== undefined && `v.${spec.format}()`,
        bound('minLength', spec.min), bound('maxLength', spec.max));
    case 'number':
    case 'int':
      return pipe('v.number()', spec.kind === 'int' && 'v.integer()',
        bound('minValue', spec.min), bound('maxValue', spec.max));
    case 'boolean': return 'v.boolean()';
    case 'date': return 'v.date()';
    case 'timestamp': return 'timestampSchema()';
    case 'unknown': return 'v.unknown()';
    case 'enum': return `v.picklist([${spec.values.map(quote).join(', ')}])`;
    case 'array':
      return pipe(`v.array(${valibotField(spec.item, indent)})`,
        bound('minLength', spec.min), bound('maxLength', spec.max));
    case 'record': return `v.record(v.string(), ${valibotField(spec.value, indent)})`;
    case 'object': return `v.object(${shape(spec.fields, valibotField, indent)})`;
  }
}

function valibotField(spec: FieldSpec, indent: string): string {
  const base = valibotBase(spec, indent);
  const nullable = spec.nullable ? `v.nullable(${base})` : base;
  if (spec.default !== undefined) return `v.optional(${nullable}, ${literal(spec.default)})`;
  return spec.optional ? `v.optional(${nullable})` : nullable;
}

function shape(
  fields: Readonly<Record<string, FieldSpec>>,
  emit: (spec: FieldSpec, indent: string) => string,
  indent: string,
): string {
  const entries = Object.entries(fields).map(([key, spec]) => `${propertyKey(key)}: ${emit(spec, `${indent}  `)}`);
  return block(entries, indent);
}

/** `['users', 'user-posts']` → `UsersUserPosts` */
function pascalName(path: readonly string[]): string {
  const name = path
    .flatMap(segment => segment.split(/[^\p{ID_Continue}$]+/u))
    .map(word => word.charAt(0).toUpperCase() + word.slice(1))
    .join('');
  if (name === '') throw new YamlModelError('model key cannot form a TypeScript identifier', path.join('.'));
  return /^[\p{ID_Start}$_]/u.test(name) ? name : `_${name}`;
}

const camelName = (pascal: string): string => pascal.charAt(0).toLowerCase() + pascal.slice(1);

function emitModel(model: ModelSpec, path: readonly string[], library: SchemaLibrary): string {
  const type = pascalName(path);
  const id = camelName(type);
  const schema = library === 'zod'
    ? `z.object(${shape(model.fields, zodField, '')})`
    : `v.object(${shape(model.fields, valibotField, '')})`;

  // Object schemas strip unknown keys, so reads need `id` declared or the injected value is lost.
  const getSchema = library === 'zod'
    ? `z.object({ id: z.string(), ...${id}Schema.shape })`
    : `v.object({ id: v.string(), ...${id}Schema.entries })`;
  const schemas = model.injectId === false ? '' : `, get: ${getSchema}`;
  const options = [`name: ${quote(model.name)}`, `schemas: { base: ${id}Schema${schemas} }`];
  for (const key of MODEL_OPTIONS) {
    if (model[key] !== undefined) options.push(`${key}: ${literal(model[key])}`);
  }
  // The library enables timestamps unless told otherwise, so `false` must be emitted.
  if (model.timestamps !== undefined) {
    const timestamps = typeof model.timestamps === 'boolean' ? { enabled: model.timestamps } : model.timestamps;
    options.push(`timestamps: ${literal(timestamps)}`);
  }
  const children = Object.keys(model.subcollections ?? {})
    .map(key => `${propertyKey(key)}: ${camelName(pascalName([...path, key]))}Model`);
  if (children.length > 0) options.push(`subcollections: ${block(children, '  ')}`);

  return [
    `export const ${id}Schema = ${schema};`,
    `export const ${id}Model = defineModel(${block(options, '')});`,
    `export type ${type} = ModelGetData<typeof ${id}Model>;`,
    `export type ${type}CreateInput = ModelCreateInput<typeof ${id}Model>;`,
    `export type ${type}UpdateInput = ModelUpdateInput<typeof ${id}Model>;`,
  ].join('\n');
}

const usesTimestamp = (spec: FieldSpec): boolean => {
  if (spec.kind === 'timestamp') return true;
  if (spec.kind === 'array') return usesTimestamp(spec.item);
  if (spec.kind === 'record') return usesTimestamp(spec.value);
  return spec.kind === 'object' && Object.values(spec.fields).some(usesTimestamp);
};

export function generateTypeScript(config: ModelsConfig, options: GenerateOptions = {}): string {
  const library = options.schema ?? config.schema ?? 'zod';
  const packageName = options.packageName ?? config.packageName ?? DEFAULT_PACKAGE;
  const names = new Set<string>(IMPORTED_TYPES);
  const blocks: string[] = [];
  let timestamps = false;

  // Post-order: subcollection models must be declared before their parents reference them.
  const visit = (model: ModelSpec, path: readonly string[]): void => {
    for (const [key, child] of Object.entries(model.subcollections ?? {})) visit(child, [...path, key]);
    const type = pascalName(path);
    for (const name of [type, `${type}CreateInput`, `${type}UpdateInput`]) {
      if (names.has(name)) throw new YamlModelError(`generated name "${name}" is already taken`, path.join('.'));
      names.add(name);
    }
    timestamps ||= Object.values(model.fields).some(usesTimestamp);
    blocks.push(emitModel(model, path, library));
  };
  for (const [key, model] of Object.entries(config.models)) visit(model, [key]);

  const core = ['createDatabase', 'defineModel'];
  const types = ['FirestoreAdapter', 'ModelCreateInput', 'ModelGetData', 'ModelUpdateInput'];
  const imports: string[] = [];
  let helper = '';
  if (library === 'zod') {
    imports.push("import { z } from 'zod';");
    if (timestamps) imports.push(`import { dateOrTimestampSchema } from ${quote(`${packageName}/zod`)};`);
  } else {
    imports.push("import * as v from 'valibot';");
    if (timestamps) {
      core.push('isTimestampLike');
      types.push('TimestampLike');
      helper = 'const timestampSchema = () => v.union([v.date(), v.custom<TimestampLike>(isTimestampLike)]);';
    }
  }

  const header = [
    '/* eslint-disable */',
    `// Auto-generated by ${DEFAULT_PACKAGE} codegen. Do not edit manually.`,
    ...(options.sourceFile ? [`// Source: ${options.sourceFile.replace(/\s+/g, ' ')}`] : []),
  ];
  const models = Object.keys(config.models)
    .map(key => `${propertyKey(key)}: ${camelName(pascalName([key]))}Model`);

  return `${[
    header.join('\n'),
    [
      `import { ${core.join(', ')} } from ${quote(packageName)};`,
      `import type { ${types.join(', ')} } from ${quote(packageName)};`,
      ...imports,
    ].join('\n'),
    ...(helper ? [helper] : []),
    ...blocks,
    `export const models = ${block(models, '')} as const;`,
    'export function createTypedDatabase(adapter: FirestoreAdapter) {\n  return createDatabase(adapter, models);\n}',
  ].join('\n\n')}\n`;
}

export function generateFromYaml(yamlText: string, options?: GenerateOptions): string {
  return generateTypeScript(parseModelsYaml(yamlText), options);
}
