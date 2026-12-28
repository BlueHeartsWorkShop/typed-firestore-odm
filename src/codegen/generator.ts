import { parseIndexField, parseModelsYaml } from './parser';
import { YamlModelError } from './types';
import type {
  FieldSpec,
  FirestoreFieldOverride,
  FirestoreIndex,
  FirestoreIndexesConfig,
  GenerateOptions,
  IndexSpec,
  ModelSpec,
  ModelsConfig,
  SchemaLibrary,
} from './types';

type Fields = Readonly<Record<string, FieldSpec>>;
type Emit = (spec: FieldSpec, indent: string) => string;

const DEFAULT_PACKAGE = '@blueheartsworkshop/typed-firestore-odm';
const IMPORTED_TYPES = ['FirestoreAdapter', 'TimestampLike', 'ModelGetData', 'ModelCreateInput', 'ModelUpdateInput'];
const MODEL_OPTIONS = [
  'archiveCollectionName', 'injectId', 'immutableFields', 'ignoreAttributesAtUpdate',
  'parentalIdField', 'validateOnGet', 'validateOnWrite',
  'schemaVersion', 'versionField', 'migrations', 'softDelete',
] as const;

export const quote = (text: string): string =>
  `'${JSON.stringify(text).slice(1, -1).replace(/\\"/g, '"').replace(/'/g, "\\'")}'`;

export const propertyKey = (key: string): string =>
  /^[\p{ID_Start}$_][\p{ID_Continue}$]*$/u.test(key) ? key : quote(key);

function block(entries: readonly string[], indent: string): string {
  if (entries.length === 0) return '{}';
  return `{\n${entries.map(entry => `${indent}  ${entry},\n`).join('')}${indent}}`;
}

export function literal(value: unknown): string {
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
    case 'string': return [
      'z.string()',
      // Normalization comes first so that the checks see the normalized value.
      spec.trim ? '.trim()' : '',
      spec.lowercase ? '.toLowerCase()' : '',
      spec.uppercase ? '.toUpperCase()' : '',
      spec.format ? `.${spec.format}()` : '',
      bounds(spec.min, spec.max),
      spec.pattern === undefined ? '' : `.regex(new RegExp(${quote(spec.pattern)}))`,
    ].join('');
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
    case 'union':
      return `z.discriminatedUnion(${quote(spec.discriminator)}, ${variants(spec, 'z', zodField, indent)})`;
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
      return pipe('v.string()',
        spec.trim === true && 'v.trim()',
        spec.lowercase === true && 'v.toLowerCase()',
        spec.uppercase === true && 'v.toUpperCase()',
        spec.format !== undefined && `v.${spec.format}()`,
        bound('minLength', spec.min), bound('maxLength', spec.max),
        spec.pattern !== undefined && `v.regex(new RegExp(${quote(spec.pattern)}))`);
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
    case 'union':
      return `v.variant(${quote(spec.discriminator)}, ${variants(spec, 'v', valibotField, indent)})`;
  }
}

function valibotField(spec: FieldSpec, indent: string): string {
  const base = valibotBase(spec, indent);
  const nullable = spec.nullable ? `v.nullable(${base})` : base;
  if (spec.default !== undefined) return `v.optional(${nullable}, ${literal(spec.default)})`;
  return spec.optional ? `v.optional(${nullable})` : nullable;
}

function properties(fields: Fields, emit: Emit, indent: string): string[] {
  return Object.entries(fields).map(([key, spec]) => `${propertyKey(key)}: ${emit(spec, indent)}`);
}

function shape(fields: Fields, emit: Emit, indent: string): string {
  return block(properties(fields, emit, `${indent}  `), indent);
}

function variants(
  spec: Extract<FieldSpec, { kind: 'union' }>,
  namespace: 'z' | 'v',
  emit: Emit,
  indent: string,
): string {
  const objects = Object.entries(spec.variants).map(([tag, fields]) => {
    const entries = [
      `${propertyKey(spec.discriminator)}: ${namespace}.literal(${quote(tag)})`,
      ...properties(fields, emit, `${indent}    `),
    ];
    return `${indent}  ${namespace}.object(${block(entries, `${indent}  `)}),\n`;
  });
  return `[\n${objects.join('')}${indent}]`;
}

/** `['users', 'user-posts']` → `UsersUserPosts` */
export function pascalName(path: readonly string[]): string {
  const name = path
    .flatMap(segment => segment.split(/[^\p{ID_Continue}$]+/u))
    .map(word => word.charAt(0).toUpperCase() + word.slice(1))
    .join('');
  if (name === '') throw new YamlModelError('model key cannot form a TypeScript identifier', path.join('.'));
  return /^[\p{ID_Start}$_]/u.test(name) ? name : `_${name}`;
}

const camelName = (pascal: string): string => pascal.charAt(0).toLowerCase() + pascal.slice(1);

/** Dot-path entries for `fieldSchemas`; records use `*` and unions are kept whole. */
function collectFieldSchemas(model: ModelSpec, excluded: ReadonlySet<string>): Array<[string, FieldSpec]> {
  const out: Array<[string, FieldSpec]> = [];
  const walk = (fields: Fields, prefix: string, active: boolean): void => {
    for (const [key, spec] of Object.entries(fields)) {
      const path = prefix === '' ? key : `${prefix}.${key}`;
      if (spec.validateOnUpdate === false || omittedAt(spec, 'set') || excluded.has(path)) continue;
      const on = active || spec.validateOnUpdate === true;
      if (on) out.push([path, spec]);
      if (spec.kind === 'object') walk(spec.fields, path, on);
      else if (spec.kind === 'record') walk({ '*': spec.value }, path, on);
    }
  };
  walk(model.fields, '', model.validateOnUpdate === true || model.validateOnUpdate === 'strict');
  return out;
}

type Stage = 'get' | 'create' | 'set';

const omittedAt = (spec: FieldSpec, stage: Stage): boolean =>
  stage === 'get' ? spec.writeOnly === true
    : spec.readOnly === true || (stage === 'set' && spec.createOnly === true);

const excludedFromUpdate = (spec: FieldSpec): boolean =>
  spec.immutable === true || spec.ignoreOnUpdate === true || spec.validateOnUpdate === false || omittedAt(spec, 'set');

const hasStageFields = (fields: Fields): boolean => Object.values(fields).some(spec =>
  spec.readOnly === true || spec.writeOnly === true || spec.createOnly === true || hasNestedStageFields(spec));

function hasNestedStageFields(spec: FieldSpec): boolean {
  switch (spec.kind) {
    case 'object': return hasStageFields(spec.fields);
    case 'array': return hasNestedStageFields(spec.item);
    case 'record': return hasNestedStageFields(spec.value);
    case 'union': return Object.values(spec.variants).some(hasStageFields);
    default: return false;
  }
}

/** Project container defaults too, since a schema can return a default without parsing it. */
function stageDefault(spec: FieldSpec, value: unknown): unknown {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return spec.kind === 'array' ? value.map(item => stageDefault(spec.item, item)) : value;
  if (spec.kind === 'record') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, stageDefault(spec.value, item)]));
  }
  const project = (fields: Fields) => Object.fromEntries(
    Object.entries(value).flatMap(([key, item]) => {
      const child = Object.hasOwn(fields, key) ? fields[key] : undefined;
      return child === undefined ? [] : [[key, stageDefault(child, item)]];
    }),
  );
  if (spec.kind === 'object') return project(spec.fields);
  if (spec.kind === 'union') {
    const tag = (value as Record<string, unknown>)[spec.discriminator];
    if (typeof tag === 'string' && Object.hasOwn(spec.variants, tag)) {
      return { [spec.discriminator]: tag, ...project(spec.variants[tag]!) };
    }
  }
  return value;
}

function stageField(spec: FieldSpec, stage: Stage): FieldSpec {
  let staged: FieldSpec;
  switch (spec.kind) {
    case 'object': staged = { ...spec, fields: stageFields(spec.fields, stage) }; break;
    case 'array': staged = { ...spec, item: stageField(spec.item, stage) }; break;
    case 'record': staged = { ...spec, value: stageField(spec.value, stage) }; break;
    case 'union': {
      const variants = Object.fromEntries(
        Object.entries(spec.variants).map(([tag, fields]) => [tag, stageFields(fields, stage)]),
      );
      staged = { ...spec, variants };
      break;
    }
    default: return spec;
  }
  return spec.default === undefined ? staged : { ...staged, default: stageDefault(staged, spec.default) };
}

export function stageFields(fields: Fields, stage: Stage): Fields {
  return Object.fromEntries(
    Object.entries(fields).filter(([, spec]) => !omittedAt(spec, stage)).map(([key, spec]) => [key, stageField(spec, stage)]),
  );
}

/**
 * Spec for a `fieldSchemas` entry: children that `update()` never validates (immutable, ignored or opted out)
 * are removed, and defaults are dropped so that an `undefined` value cannot be rewritten into the default.
 */
function pruneForUpdate(spec: FieldSpec, path: string, excluded: ReadonlySet<string>): FieldSpec {
  const pruned = (spec.default === undefined ? spec : { ...spec, default: undefined }) as FieldSpec;
  const prune = (fields: Fields, prefix: string): Fields => Object.fromEntries(
    Object.entries(fields)
      .filter(([key, child]) => !excludedFromUpdate(child) && !excluded.has(`${prefix}.${key}`))
      .map(([key, child]) => [key, pruneForUpdate(child, `${prefix}.${key}`, excluded)]),
  );
  switch (pruned.kind) {
    case 'object': return { ...pruned, fields: prune(pruned.fields, path) };
    case 'record': return { ...pruned, value: pruneForUpdate(pruned.value, `${path}.*`, excluded) };
    case 'array': return { ...pruned, item: pruneForUpdate(pruned.item, `${path}.*`, excluded) };
    case 'union': {
      const variants = Object.fromEntries(
        Object.entries(pruned.variants).map(([tag, fields]) => [tag, prune(fields, path)]),
      );
      return { ...pruned, variants };
    }
    default: return pruned;
  }
}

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
  const emit = library === 'zod' ? zodField : valibotField;
  const get = model.injectId === false ? '' : `, get: ${getSchema}`;
  let schemas = `{ base: ${id}Schema${get} }`;
  if (hasStageFields(model.fields)) {
    const object = library === 'zod' ? 'z.object' : 'v.object';
    const stages: readonly Stage[] = ['get', 'create', 'set'];
    schemas = block([`base: ${id}Schema`, ...stages.map(stage => {
      const fields = stageFields(model.fields, stage);
      if (stage === 'get' && model.injectId !== false) {
        const { id: _id, ...rest } = fields;
        return `get: ${object}(${shape({ id: { kind: 'string' }, ...rest }, emit, '    ')})`;
      }
      return `${stage}: ${object}(${shape(fields, emit, '    ')})`;
    })], '  ');
  }
  const options = [`name: ${quote(model.name)}`, `schemas: ${schemas}`];
  const excludedPaths = new Set([...(model.immutableFields ?? []), ...(model.ignoreAttributesAtUpdate ?? [])]);
  const fieldSchemas = collectFieldSchemas(model, excludedPaths);
  const unknownUpdatePath = model.unknownUpdatePath ?? (model.validateOnUpdate === 'strict' ? 'error' : undefined);
  if (fieldSchemas.length > 0 || unknownUpdatePath === 'strip' || unknownUpdatePath === 'error') {
    options.push(`fieldSchemas: ${block(fieldSchemas.map(([key, spec]) => `${propertyKey(key)}: ${emit(pruneForUpdate(spec, key, excludedPaths), '    ')}`), '  ')}`);
  }
  if (unknownUpdatePath !== undefined) options.push(`unknownUpdatePath: ${quote(unknownUpdatePath)}`);
  for (const key of MODEL_OPTIONS) {
    if (model[key] !== undefined) options.push(`${key}: ${literal(model[key])}`);
  }
  // The library enables timestamps unless told otherwise, so `false` must be emitted.
  if (model.timestamps !== undefined) {
    const timestamps = typeof model.timestamps === 'boolean' ? { enabled: model.timestamps } : model.timestamps;
    options.push(`timestamps: ${literal(timestamps)}`);
  }
  const scopes = Object.entries(model.scopes ?? {})
    .map(([name, spec]) => `${propertyKey(name)}: (q) => q.apply(${literal(spec)})`);
  if (scopes.length > 0) options.push(`scopes: ${block(scopes, '  ')}`);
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
  if (spec.kind === 'union') {
    return Object.values(spec.variants).some(fields => Object.values(fields).some(usesTimestamp));
  }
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

export function generateFirestoreIndexes(config: ModelsConfig): FirestoreIndexesConfig {
  // Keyed by content: same-named subcollections share a collection group, and Firebase rejects duplicates.
  const indexes = new Map<string, FirestoreIndex>();
  const add = (collectionGroup: string, spec: IndexSpec, path: string): void => {
    const { fields, queryScope = 'COLLECTION' }: Extract<IndexSpec, { fields: unknown }> =
      'fields' in spec ? spec : { fields: spec };
    const index: FirestoreIndex = {
      collectionGroup,
      queryScope,
      fields: fields.map(field => parseIndexField(field, path)),
    };
    indexes.set(JSON.stringify(index), index);
  };
  const overrides = new Map<string, FirestoreFieldOverride>();
  const defaultIndexes: FirestoreFieldOverride['indexes'] = [
    { order: 'ASCENDING', queryScope: 'COLLECTION' },
    { order: 'DESCENDING', queryScope: 'COLLECTION' },
    { arrayConfig: 'CONTAINS', queryScope: 'COLLECTION' },
  ];
  const walkFields = (collectionGroup: string, fields: Fields, prefix: string): void => {
    for (const [key, spec] of Object.entries(fields)) {
      const fieldPath = `${prefix}${key}`;
      if (spec.ttl === true || spec.index === false) {
        const key = JSON.stringify([collectionGroup, fieldPath]);
        const previous = overrides.get(key);
        const ttl = spec.ttl === true || previous?.ttl === true;
        const disabled = spec.index === false || previous?.indexes.length === 0;
        overrides.set(key, {
          collectionGroup,
          fieldPath,
          ...(ttl ? { ttl: true } : {}),
          indexes: disabled ? [] : defaultIndexes,
        });
      }
      // Recurse into union variants for index/ttl overrides
      if (spec.kind === 'object') walkFields(collectionGroup, spec.fields, `${fieldPath}.`);
      else if (spec.kind === 'union') {
        for (const variantFields of Object.values(spec.variants)) {
          walkFields(collectionGroup, variantFields, `${fieldPath}.`);
        }
      }
    }
  };
  const visit = (model: ModelSpec, path: string): void => {
    model.indexes?.forEach((spec, i) => add(model.name, spec, `${path}.indexes.${i}`));
    walkFields(model.name, model.fields, '');
    for (const [key, child] of Object.entries(model.subcollections ?? {})) visit(child, `${path}.subcollections.${key}`);
  };
  for (const [key, model] of Object.entries(config.models)) visit(model, key);
  return overrides.size === 0
    ? { indexes: [...indexes.values()] }
    : { indexes: [...indexes.values()], fieldOverrides: [...overrides.values()] };
}

export function generateIndexesFromYaml(yamlText: string): string {
  return `${JSON.stringify(generateFirestoreIndexes(parseModelsYaml(yamlText)), null, 2)}\n`;
}
