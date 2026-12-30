import type { QuerySpec } from '../core/query';
import type { MigrationStep } from '../converters/migrations';
import type { SoftDeleteConfig } from '../converters/soft-delete';
import type { VectorDistanceMeasure } from '../types/firestore';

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
  /** Present in `get` only; excluded from `create`/`set` and partial-update validation. */
  readonly readOnly?: boolean;
  /** Accepted by `create`/`set`; omitted from `get`. */
  readonly writeOnly?: boolean;
  /** Present in `get`/`create`; omitted from `set`. Collected into `immutableFields`. */
  readonly createOnly?: boolean;
  /** `false` emits a `firestore.indexes.json` field override that disables single-field indexes. */
  readonly index?: boolean;
  /** Emits a TTL field override (`timestamp`/`date` fields only). */
  readonly ttl?: boolean;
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
    | {
        readonly kind: 'enum';
        readonly values: readonly string[];
        readonly transitions?: Readonly<Record<string, readonly string[]>>;
      }
    /** Reference to a document ID in another collection (dot-separated collection path, e.g. `users.posts`). */
    | { readonly kind: 'ref'; readonly target: string }
    | ({ readonly kind: 'array'; readonly item: FieldSpec } & Bounds)
    | { readonly kind: 'record'; readonly value: FieldSpec }
    | { readonly kind: 'object'; readonly fields: Readonly<Record<string, FieldSpec>> }
    | {
        readonly kind: 'union';
        readonly discriminator: string;
        /** Discriminator value to the fields of that variant. */
        readonly variants: Readonly<Record<string, Readonly<Record<string, FieldSpec>>>>;
      }
    | { readonly kind: 'vector'; readonly dimension: number; readonly distanceMeasure?: VectorDistanceMeasure }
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
  readonly vectorConfig?: { readonly dimension: number; readonly flat: Record<string, never> };
}

export interface FirestoreIndex {
  readonly collectionGroup: string;
  readonly queryScope: IndexQueryScope;
  readonly fields: readonly FirestoreIndexField[];
}

export interface FirestoreFieldOverrideIndex {
  readonly order?: 'ASCENDING' | 'DESCENDING';
  readonly arrayConfig?: 'CONTAINS';
  readonly queryScope: IndexQueryScope;
}

export interface FirestoreFieldOverride {
  readonly collectionGroup: string;
  readonly fieldPath: string;
  readonly ttl?: boolean;
  readonly indexes: readonly FirestoreFieldOverrideIndex[];
}

/** Shape of `firestore.indexes.json`. */
export interface FirestoreIndexesConfig {
  readonly indexes: readonly FirestoreIndex[];
  readonly fieldOverrides?: readonly FirestoreFieldOverride[];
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

/**
 * `QuerySpec` subset usable from YAML. Where values (and `limit`/`limitToLast`) may be `"$name"` placeholders,
 * which turn the scope into a function of `params`.
 */
export interface YamlScopeSpec
  extends Omit<
    Pick<QuerySpec<Record<string, unknown>, readonly string[]>, 'where' | 'orderBy' | 'select' | 'limit' | 'limitToLast'>,
    'limit' | 'limitToLast'
  > {
  readonly limit?: number | string;
  readonly limitToLast?: number | string;
  /** Parameter names of a parameterized scope; auto-collected from `$name` placeholders when omitted. */
  readonly params?: readonly string[];
  /** Optional nearest-neighbor search configuration. */
  readonly nearest?: YamlNearestSpec;
}

export interface YamlNearestSpec {
  readonly field: string;
  readonly queryVector: readonly number[] | string;
  readonly limit: number | string;
  readonly distanceMeasure: VectorDistanceMeasure | string;
  readonly distanceResultField?: string;
  readonly distanceThreshold?: number | string;
}

export type ModelHookName =
  | 'beforeCreate' | 'afterCreate'
  | 'beforeSet' | 'afterSet'
  | 'beforeUpdate' | 'afterUpdate'
  | 'beforeDelete' | 'afterDelete'
  | 'beforeArchive' | 'afterArchive';
/** Hook name to registry keys of handlers. */
export type ModelHooksSpec = Readonly<Partial<Record<ModelHookName, readonly string[]>>>;

export type ModelTransformStage = 'read' | 'write' | 'create' | 'set' | 'update';
/** Stage to registry keys of transform handlers. */
export type ModelTransformsSpec = Readonly<Partial<Record<ModelTransformStage, readonly string[]>>>;

export interface SeedEntry {
  readonly id?: string;
  readonly data: Readonly<Record<string, unknown>>;
  readonly subcollections?: Readonly<Record<string, readonly SeedEntry[]>>;
}

export type OptimisticLockConfig =
  | boolean
  | {
      readonly enabled?: boolean;
      readonly field?: string;
    };

export type TransitionMap = Readonly<Record<string, Readonly<Record<string, readonly string[]>>>>;

export type AccessPolicy = string | readonly string[];

export interface ModelAccessSpec {
  readonly read?: AccessPolicy;
  readonly write?: AccessPolicy;
  readonly create?: AccessPolicy;
  readonly update?: AccessPolicy;
  readonly delete?: AccessPolicy;
}

export interface ModelRulesSpec {
  readonly read?: string;
  readonly write?: string;
  readonly create?: string;
  readonly update?: string;
  readonly delete?: string;
}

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
  readonly unknownUpdatePath?: 'allow' | 'strip' | 'error';
  readonly scopes?: Readonly<Record<string, YamlScopeSpec>>;
  readonly timestamps?: TimestampsSpec;
  readonly schemaVersion?: number;
  readonly versionField?: string;
  readonly migrations?: readonly MigrationStep[];
  readonly softDelete?: SoftDeleteConfig;
  readonly optimisticLock?: OptimisticLockConfig;
  readonly transitions?: TransitionMap;
  readonly computed?: Readonly<Record<string, string>>;
  readonly derive?: Readonly<Record<string, {
    readonly from: string | readonly string[];
    readonly op: 'lowercase' | 'uppercase' | 'trim' | 'slug' | 'tokens' | 'prefixes' | 'concat';
    readonly separator?: string;
  }>>;
  readonly key?: string | readonly string[];
  readonly subcollections?: Readonly<Record<string, ModelSpec>>;
  readonly indexes?: readonly IndexSpec[];
  readonly rules?: ModelRulesSpec;
  readonly access?: ModelAccessSpec;
  readonly hooks?: ModelHooksSpec;
  readonly transforms?: ModelTransformsSpec;
  readonly seeds?: readonly SeedEntry[];
}

export interface ModelsConfig {
  readonly schema?: SchemaLibrary;
  readonly packageName?: string;
  readonly roles?: Readonly<Record<string, string>>;
  readonly models: Readonly<Record<string, ModelSpec>>;
  /** Seed documents keyed by model key. */
  readonly seeds?: Readonly<Record<string, readonly SeedEntry[]>>;
  /** When true, automatically derive composite and vector indexes from scopes and vector fields. */
  readonly autoIndexes?: boolean;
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
