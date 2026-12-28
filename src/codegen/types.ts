export type SchemaLibrary = 'zod' | 'valibot';

export type StringFormat = 'email' | 'url' | 'uuid';

interface FieldModifiers {
  readonly optional?: boolean;
  readonly nullable?: boolean;
  readonly default?: unknown;
  /** Collected into the model's `immutableFields`. */
  readonly immutable?: boolean;
  /** Collected into the model's `ignoreAttributesAtUpdate`. */
  readonly ignoreOnUpdate?: boolean;
  /** Opts this field (and its subtree) in or out of partial-update validation via `fieldSchemas`. */
  readonly validateOnUpdate?: boolean;
}

interface Bounds {
  readonly min?: number;
  readonly max?: number;
}

export type FieldSpec = FieldModifiers &
  (
    | ({
        readonly kind: 'string';
        readonly format?: StringFormat;
        readonly trim?: boolean;
        readonly lowercase?: boolean;
        readonly uppercase?: boolean;
        /** `RegExp` source, without slashes or flags. */
        readonly pattern?: string;
      } & Bounds)
    | ({ readonly kind: 'number' | 'int' } & Bounds)
    | { readonly kind: 'boolean' | 'date' | 'timestamp' | 'unknown' }
    | { readonly kind: 'enum'; readonly values: readonly string[] }
    | ({ readonly kind: 'array'; readonly item: FieldSpec } & Bounds)
    | { readonly kind: 'record'; readonly value: FieldSpec }
    | { readonly kind: 'object'; readonly fields: Readonly<Record<string, FieldSpec>> }
    | {
        readonly kind: 'union';
        readonly discriminator: string;
        /** Discriminator value to the fields of that variant. */
        readonly variants: Readonly<Record<string, Readonly<Record<string, FieldSpec>>>>;
      }
  );

export type IndexQueryScope = 'COLLECTION' | 'COLLECTION_GROUP';

/** `"<fieldPath>"`, optionally followed by `asc` (default), `desc` or `array`. */
export type IndexFieldSpec = string;

export type IndexSpec =
  | readonly IndexFieldSpec[]
  | { readonly fields: readonly IndexFieldSpec[]; readonly queryScope?: IndexQueryScope };

export interface FirestoreIndexField {
  readonly fieldPath: string;
  readonly order?: 'ASCENDING' | 'DESCENDING';
  readonly arrayConfig?: 'CONTAINS';
}

export interface FirestoreIndex {
  readonly collectionGroup: string;
  readonly queryScope: IndexQueryScope;
  readonly fields: readonly FirestoreIndexField[];
}

/** Shape of `firestore.indexes.json`. */
export interface FirestoreIndexesConfig {
  readonly indexes: readonly FirestoreIndex[];
}

export type TimestampsSpec =
  | boolean
  | {
      readonly enabled?: boolean;
      readonly createdAtField?: string;
      readonly updatedAtField?: string;
      readonly archivedAtField?: string;
    };

/** `true` validates touched paths on update; `'strict'` also rejects unknown update paths. */
export type ValidateOnUpdateSpec = boolean | 'strict';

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
  readonly validateOnUpdate?: ValidateOnUpdateSpec;
  readonly timestamps?: TimestampsSpec;
  readonly subcollections?: Readonly<Record<string, ModelSpec>>;
  readonly indexes?: readonly IndexSpec[];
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
