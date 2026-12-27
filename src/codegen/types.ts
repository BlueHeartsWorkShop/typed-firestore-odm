export type SchemaLibrary = 'zod' | 'valibot';

export type StringFormat = 'email' | 'url' | 'uuid';

interface FieldModifiers {
  readonly optional?: boolean;
  readonly nullable?: boolean;
  readonly default?: unknown;
}

interface Bounds {
  readonly min?: number;
  readonly max?: number;
}

export type FieldSpec = FieldModifiers &
  (
    | ({ readonly kind: 'string'; readonly format?: StringFormat } & Bounds)
    | ({ readonly kind: 'number' | 'int' } & Bounds)
    | { readonly kind: 'boolean' | 'date' | 'timestamp' | 'unknown' }
    | { readonly kind: 'enum'; readonly values: readonly string[] }
    | ({ readonly kind: 'array'; readonly item: FieldSpec } & Bounds)
    | { readonly kind: 'record'; readonly value: FieldSpec }
    | { readonly kind: 'object'; readonly fields: Readonly<Record<string, FieldSpec>> }
  );

export type TimestampsSpec =
  | boolean
  | {
      readonly enabled?: boolean;
      readonly createdAtField?: string;
      readonly updatedAtField?: string;
      readonly archivedAtField?: string;
    };

export interface ModelSpec {
  /** Firestore collection ID. Defaults to the model's key in YAML. */
  readonly name: string;
  readonly fields: Readonly<Record<string, FieldSpec>>;
  readonly archiveCollectionName?: string;
  readonly injectId?: boolean;
  readonly immutableFields?: readonly string[];
  readonly ignoreAttributesAtUpdate?: readonly string[];
  readonly parentalIdField?: string | false;
  readonly validateOnGet?: boolean;
  readonly validateOnWrite?: boolean;
  readonly timestamps?: TimestampsSpec;
  readonly subcollections?: Readonly<Record<string, ModelSpec>>;
}

export interface ModelsConfig {
  readonly schema?: SchemaLibrary;
  readonly packageName?: string;
  readonly models: Readonly<Record<string, ModelSpec>>;
}

export interface GenerateOptions {
  readonly schema?: SchemaLibrary;
  readonly packageName?: string;
  /** Recorded in the generated header. */
  readonly sourceFile?: string;
}

export class YamlModelError extends Error {
  readonly path?: string;

  constructor(message: string, path?: string) {
    super(path === undefined ? message : `${path}: ${message}`);
    this.name = 'YamlModelError';
    if (path !== undefined) this.path = path;
  }
}
