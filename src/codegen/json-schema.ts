import { parseModelsYaml } from './parser';
import type { FieldSpec, ModelSpec, ModelsConfig } from './types';

export interface GenerateJsonSchemaOptions {
  readonly title?: string;
}

export interface GenerateOpenApiOptions {
  readonly title?: string;
  readonly version?: string;
  readonly description?: string;
}

type JsonSchemaObject = Record<string, unknown>;

function fieldToJsonSchema(spec: FieldSpec): JsonSchemaObject {
  let schema: JsonSchemaObject;
  switch (spec.kind) {
    case 'string': {
      schema = { type: 'string' };
      if (spec.format === 'email' || spec.format === 'uuid') schema.format = spec.format;
      else if (spec.format === 'url') schema.format = 'uri';
      if (spec.min !== undefined) schema.minLength = spec.min;
      if (spec.max !== undefined) schema.maxLength = spec.max;
      if (spec.pattern !== undefined) schema.pattern = spec.pattern;
      break;
    }
    case 'number':
      schema = { type: 'number' };
      if (spec.min !== undefined) schema.minimum = spec.min;
      if (spec.max !== undefined) schema.maximum = spec.max;
      break;
    case 'int':
      schema = { type: 'integer' };
      if (spec.min !== undefined) schema.minimum = spec.min;
      if (spec.max !== undefined) schema.maximum = spec.max;
      break;
    case 'boolean':
      schema = { type: 'boolean' };
      break;
    case 'date':
    case 'timestamp':
      schema = { type: 'string', format: 'date-time' };
      break;
    case 'unknown':
      schema = {};
      break;
    case 'ref':
      schema = { type: 'string', minLength: 1, description: `Reference to ${spec.target}` };
      break;
    case 'vector':
      schema = {
        type: 'array',
        items: { type: 'number' },
        minItems: spec.dimension,
        maxItems: spec.dimension,
      };
      break;
    case 'enum':
      schema = { type: 'string', enum: [...spec.values] };
      break;
    case 'array':
      schema = { type: 'array', items: fieldToJsonSchema(spec.item) };
      if (spec.min !== undefined) schema.minItems = spec.min;
      if (spec.max !== undefined) schema.maxItems = spec.max;
      break;
    case 'record':
      schema = { type: 'object', additionalProperties: fieldToJsonSchema(spec.value) };
      break;
    case 'object':
      schema = fieldsToJsonSchema(spec.fields);
      break;
    case 'union': {
      const variants = Object.entries(spec.variants).map(([tag, fields]) =>
        fieldsToJsonSchema({
          [spec.discriminator]: { kind: 'enum', values: [tag] },
          ...fields,
        }),
      );
      schema = { oneOf: variants };
      break;
    }
  }

  if (spec.nullable) {
    if (Array.isArray(schema.enum) && !schema.enum.includes(null)) {
      schema.enum = [...schema.enum, null];
    }
    if (typeof schema.type === 'string') {
      schema.type = [schema.type, 'null'];
    } else if (spec.kind !== 'unknown') {
      schema = { anyOf: [schema, { type: 'null' }] };
    }
  }
  if (spec.default !== undefined) schema.default = spec.default;
  return schema;
}

function fieldsToJsonSchema(fields: Readonly<Record<string, FieldSpec>>, injectId = false): JsonSchemaObject {
  const properties: Record<string, JsonSchemaObject> = {};
  const required: string[] = [];
  if (injectId) {
    properties.id = { type: 'string' };
    required.push('id');
  }
  for (const [key, spec] of Object.entries(fields)) {
    properties[key] = fieldToJsonSchema(spec);
    if (!spec.optional && spec.default === undefined) {
      required.push(key);
    }
  }
  const out: JsonSchemaObject = { type: 'object', properties };
  if (required.length > 0) out.required = required;
  return out;
}

function collectDefs(models: Readonly<Record<string, ModelSpec>>, defs: Record<string, JsonSchemaObject>, prefix = ''): void {
  for (const [key, model] of Object.entries(models)) {
    const defName = prefix === '' ? key : `${prefix}_${key}`;
    defs[defName] = fieldsToJsonSchema(model.fields, model.injectId !== false);
    if (model.subcollections !== undefined) {
      collectDefs(model.subcollections, defs, defName);
    }
  }
}

/**
 * Generates a JSON Schema Draft 2020-12 document with all models under `$defs`.
 */
export function generateJsonSchema(config: ModelsConfig, options: GenerateJsonSchemaOptions = {}): JsonSchemaObject {
  const defs: Record<string, JsonSchemaObject> = {};
  collectDefs(config.models, defs);
  return {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    ...(options.title ? { title: options.title } : {}),
    $defs: defs,
  };
}

export function generateJsonSchemaFromYaml(yamlText: string, options?: GenerateJsonSchemaOptions): string {
  return `${JSON.stringify(generateJsonSchema(parseModelsYaml(yamlText), options), null, 2)}\n`;
}

/**
 * Generates an OpenAPI 3.1 document with all models under `components.schemas`.
 */
export function generateOpenApi(config: ModelsConfig, options: GenerateOpenApiOptions = {}): JsonSchemaObject {
  const schemas: Record<string, JsonSchemaObject> = {};
  collectDefs(config.models, schemas);
  return {
    openapi: '3.1.0',
    info: {
      title: options.title ?? 'Firestore ODM API',
      version: options.version ?? '1.0.0',
      ...(options.description ? { description: options.description } : {}),
    },
    paths: {},
    components: { schemas },
  };
}

export function generateOpenApiFromYaml(yamlText: string, options?: GenerateOpenApiOptions): string {
  return `${JSON.stringify(generateOpenApi(parseModelsYaml(yamlText), options), null, 2)}\n`;
}
