import {
  assertModelIdentifiers, assertSafeModelKeys, DEFAULT_PACKAGE, literal, pascalName, propertyKey, quote,
  stageFields, usesTimestamp,
} from './generator';
import { parseModelsYaml } from './parser';
import { YamlModelError } from './types';
import type { FieldSpec, ModelSpec, ModelsConfig } from './types';

export interface GenerateTypesOptions {
  readonly packageName?: string;
  readonly sourceFile?: string;
  readonly register?: boolean;
  /** Ambient module names or patterns, such as 'virtual:models' or '*.models.yaml'. */
  readonly moduleSpecifiers?: readonly string[];
}

type Fields = ModelSpec['fields'];
type Direction = 'input' | 'output';

function optional(spec: FieldSpec, direction: Direction): boolean {
  return spec.default === undefined ? spec.optional === true : direction === 'input';
}

function inlineObject(entries: readonly string[]): string {
  return entries.length === 0 ? '{}' : `{ ${entries.join('; ')} }`;
}

function objectMembers(fields: Fields, direction: Direction): string[] {
  return Object.entries(fields).map(([key, spec]) =>
    `${propertyKey(key)}${optional(spec, direction) ? '?' : ''}: ${fieldType(spec, direction)}`,
  );
}

function fieldType(spec: FieldSpec, direction: Direction): string {
  return `${baseFieldType(spec, direction)}${spec.nullable === true ? ' | null' : ''}`;
}

function elementType(spec: FieldSpec, direction: Direction): string {
  return `${fieldType(spec, direction)}${optional(spec, direction) ? ' | undefined' : ''}`;
}

function baseFieldType(spec: FieldSpec, direction: Direction): string {
  switch (spec.kind) {
    case 'string':
    case 'number':
    case 'boolean':
    case 'unknown': return spec.kind;
    case 'int': return 'number';
    case 'ref': return 'string';
    case 'vector': return 'VectorValueLike | readonly number[]';
    case 'date': return 'Date';
    case 'timestamp': return 'Date | TimestampLike';
    case 'enum': return spec.values.map(quote).join(' | ') || 'never';
    case 'array': return `Array<${elementType(spec.item, direction)}>`;
    case 'record': return `Record<string, ${elementType(spec.value, direction)}>`;
    case 'object': return inlineObject(objectMembers(spec.fields, direction));
    case 'union':
      return Object.entries(spec.variants).map(([tag, fields]) =>
        inlineObject([`${propertyKey(spec.discriminator)}: ${quote(tag)}`, ...objectMembers(fields, direction)]),
      ).join(' | ') || 'never';
  }
}

function emitSchema(fields: Fields, injectId = false): string {
  const shape = (direction: Direction): string => {
    const members = objectMembers(fields, direction);
    if (injectId) members.unshift('readonly id: string');
    return inlineObject(members);
  };
  return `StandardSchemaV1<${shape('input')}, ${shape('output')}>`;
}

function emitModel(model: ModelSpec, path: readonly string[], type: string): string {
  const injectId = model.injectId !== false;
  const getFields = stageFields(model.fields, 'get');
  const get = injectId ? Object.fromEntries(Object.entries(getFields).filter(([key]) => key !== 'id')) : getFields;
  const schemas = [
    emitSchema(model.fields), emitSchema(get, injectId),
    emitSchema(stageFields(model.fields, 'set')), emitSchema(stageFields(model.fields, 'create')),
  ];
  const query = `ScopeQuery<${type}Schemas, ${injectId}>`;
  const scopes = Object.entries(model.scopes ?? {}).map(([name, scope]) => {
    const params = (scope.params ?? []).map(param => `readonly ${propertyKey(param)}: unknown`);
    const args = params.length === 0 ? '' : `, params: ${inlineObject(params)}`;
    return `readonly ${propertyKey(name)}: (query: ${query}${args}) => ${query}`;
  });
  const children = Object.keys(model.subcollections ?? {}).map(key =>
    `readonly ${propertyKey(key)}: ${pascalName([...path, key])}Model`,
  );
  return [
    `type ${type}Schemas = SchemaSet<\n  ${schemas.join(',\n  ')}\n>;`,
    `export type ${type}Model = Model<`,
    `  ${quote(model.name)},`,
    `  ${type}Schemas,`,
    `  ${children.length === 0 ? 'Record<string, never>' : inlineObject(children)},`,
    `  ${injectId},`,
    `  ${scopes.length === 0 ? 'Record<never, never>' : inlineObject(scopes)},`,
    `  ${literal(model.softDelete)}`,
    '>;',
    `export type ${type} = ModelGetData<${type}Model>;`,
    `export type ${type}CreateInput = ModelCreateInput<${type}Model>;`,
    `export type ${type}UpdateInput = ModelUpdateInput<${type}Model>;`,
  ].join('\n');
}

function usesVector(spec: FieldSpec): boolean {
  switch (spec.kind) {
    case 'vector': return true;
    case 'array': return usesVector(spec.item);
    case 'record': return usesVector(spec.value);
    case 'object': return Object.values(spec.fields).some(usesVector);
    case 'union': return Object.values(spec.variants).some(fields => Object.values(fields).some(usesVector));
    default: return false;
  }
}

/** Generates type declarations for the library-free YAML runtime loader. */
export function generateTypeDeclarations(config: ModelsConfig, options: GenerateTypesOptions = {}): string {
  assertSafeModelKeys(config.models);
  const packageName = options.packageName ?? config.packageName ?? DEFAULT_PACKAGE;
  if (packageName.trim() === '') throw new YamlModelError('packageName must not be empty');
  const imports = [
    'Database', 'FirestoreAdapter', 'Model', 'ModelCreateInput', 'ModelGetData', 'ModelUpdateInput',
    'SchemaSet', 'ScopeQuery', 'StandardSchemaV1',
  ];
  const names = new Set([...imports, 'TimestampLike', 'VectorValueLike', 'GeneratedModels', 'GeneratedModelMap', 'ModelsConfig', 'RuntimeYamlOptions']);
  const blocks: string[] = [];
  let timestamps = false;
  let vectors = false;
  const visit = (models: ModelsConfig['models'], path: readonly string[]): void => {
    for (const [key, model] of Object.entries(models)) {
      const next = [...path, key];
      visit(model.subcollections ?? {}, next);
      const type = pascalName(next);
      assertModelIdentifiers(type, next, names, ['Model', 'Schemas']);
      timestamps ||= Object.values(model.fields).some(usesTimestamp);
      vectors ||= Object.values(model.fields).some(usesVector);
      blocks.push(emitModel(model, next, type));
    }
  };
  visit(config.models, []);
  if (timestamps) imports.push('TimestampLike');
  if (vectors) imports.push('VectorValueLike');

  const header = [
    '/* eslint-disable */',
    `// Auto-generated by ${DEFAULT_PACKAGE} codegen. Do not edit manually.`,
    ...(options.sourceFile ? [`// Source: ${options.sourceFile.replace(/\s+/g, ' ')}`] : []),
  ];
  const models = Object.keys(config.models).map(key => `  readonly ${propertyKey(key)}: ${pascalName([key])}Model;\n`);
  const declarations = [
    `import type { ${imports.join(', ')} } from ${quote(packageName)};`,
    ...blocks,
    // Extending an object type preserves its implicit index signature and finite keyof.
    `type GeneratedModelMap = {\n${models.join('')}};\nexport interface GeneratedModels extends GeneratedModelMap {}`,
  ];
  const specifiers = [...new Set(options.moduleSpecifiers)];
  for (const specifier of specifiers) {
    if (specifier.trim() === '') throw new YamlModelError('moduleSpecifier must not be empty');
    if (/^\.{1,2}(?:[\\/]|$)/.test(specifier)) {
      throw new YamlModelError('ambient module declarations require a non-relative specifier or a wildcard pattern', specifier);
    }
  }
  const output = [header.join('\n')];
  if (specifiers.length === 0) output.push(...declarations);
  if (options.register !== false && specifiers.length === 0) {
    output.push(`declare module ${quote(`${packageName}/yaml`)} {\n  interface Register { readonly models: GeneratedModels; }\n}`);
  }
  // Module specifiers must be declared from a script to introduce new modules and default exports.
  for (const specifier of specifiers) {
    const body = [
      `import type { ModelsConfig, RuntimeYamlOptions } from ${quote(`${packageName}/yaml/runtime`)};`,
      ...declarations,
      'export const config: ModelsConfig;',
      'export const models: GeneratedModels;',
      'export function createTypedDatabase(adapter: FirestoreAdapter, options?: RuntimeYamlOptions): Database<GeneratedModels>;',
      'export default models;',
    ].join('\n\n').replace(/^(.+)$/gm, '  $1');
    output.push(`declare module ${quote(specifier)} {\n${body}\n}`);
  }
  const registerSpecifier = specifiers.find(specifier => !specifier.includes('*')) ?? specifiers[0];
  if (options.register !== false && registerSpecifier !== undefined) {
    output.push([
      'declare namespace TypedFirestoreOdmYaml {',
      `  interface Register { readonly models: import(${quote(registerSpecifier)}).GeneratedModels; }`,
      '}',
    ].join('\n'));
  }
  return `${output.join('\n\n')}\n`;
}

export function generateTypesFromYaml(yamlText: string, options?: GenerateTypesOptions): string {
  return generateTypeDeclarations(parseModelsYaml(yamlText), options);
}
