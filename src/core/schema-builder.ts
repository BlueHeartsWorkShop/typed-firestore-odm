import type { FieldTransform } from '../converters/pipeline';
import type { SoftDeleteConfig } from '../converters/soft-delete';
import type { AnyStandardSchema, SchemaSet } from '../types/schema';
import { defineModel } from './model';
import type { ModelFieldTransforms, Model, ModelOptions } from './model';
import type { AnyModel, ModelScopes, ScopeDefinitions } from './model-types';

type NodeBaseSchemas<TNode> =
  TNode extends { readonly schema: infer TBase extends AnyStandardSchema }
    ? { readonly base: TBase }
    : TNode extends { readonly schemas: infer TSchemas extends SchemaSet }
      ? TSchemas
      : SchemaSet;

type ContextualizedNode<TNode> =
  TNode extends AnyModel
    ? TNode
    : Omit<TNode, 'transforms' | 'scopes'> & {
        readonly transforms?: ModelFieldTransforms<NodeBaseSchemas<TNode>> | undefined;
        readonly scopes?: ScopeDefinitions<
          NodeBaseSchemas<TNode>,
          TNode extends { readonly injectId: infer TInjectId extends boolean } ? TInjectId : true
        > & ModelScopes;
      };

interface SchemaNodeBaseConfig extends Omit<
  ModelOptions<string, SchemaSet>,
  'name' | 'schemas' | 'subcollections' | 'injectId' | 'transforms' | 'scopes'
> {
  /** Collection name. Defaults to the key of the node. */
  readonly name?: string | undefined;
  readonly injectId?: boolean | undefined;
  readonly transforms?: Readonly<Record<string, FieldTransform | undefined>> | undefined;
  readonly scopes?: ModelScopes | undefined;
  readonly subcollections?: SchemaTree | undefined;
}

/** A declarative model definition, written with either `schema` or `schemas`. */
export type SchemaNodeConfig = SchemaNodeBaseConfig & (
  | { readonly schema: AnyStandardSchema; readonly schemas?: never }
  | { readonly schemas: SchemaSet; readonly schema?: never }
);

/** An existing model, which is used as is, or a declarative definition. */
export type SchemaNode = AnyModel | SchemaNodeConfig;

export interface SchemaTree {
  readonly [key: string]: SchemaNode;
}

type NodeSchemas<TNode> =
  TNode extends { readonly schema: infer TBase extends AnyStandardSchema }
    ? { readonly base: TBase }
    : TNode extends { readonly schemas: infer TSchemas extends SchemaSet }
      ? TSchemas
      : never;

type AsModels<T> = T extends Record<string, AnyModel> ? T : never;

/** The model that a single `defineSchema` node resolves to. */
export type SchemaNodeModel<TNode, TKey extends string> =
  TNode extends AnyModel
    ? TNode
    : Model<
      TNode extends { readonly name: infer TName extends string } ? TName : TKey,
      NodeSchemas<TNode>,
      TNode extends { readonly subcollections: infer TTree extends SchemaTree }
        ? AsModels<SchemaModels<TTree>>
        : Record<string, never>,
      TNode extends { readonly injectId: infer TInjectId extends boolean } ? TInjectId : true,
      TNode extends { readonly scopes: infer TScopes extends ModelScopes } ? TScopes : Record<never, never>,
      TNode extends { readonly softDelete: infer TSoftDelete extends SoftDeleteConfig } ? TSoftDelete : undefined
    >;

export type SchemaModels<TTree extends SchemaTree> = {
  readonly [K in keyof TTree & string]: SchemaNodeModel<TTree[K], K>;
};

function isModel(node: SchemaNode): node is AnyModel {
  return 'pipeline' in node;
}

function buildModel(key: string, node: SchemaNode): AnyModel {
  if (isModel(node)) return node;
  const { name, subcollections, ...options } = node;
  return defineModel({
    ...options,
    name: name ?? key,
    ...(subcollections === undefined ? {} : { subcollections: buildModels(subcollections) }),
  } as any);
}

function buildModels(tree: SchemaTree): Record<string, AnyModel> {
  return Object.fromEntries(Object.entries(tree).map(([key, node]) => [key, buildModel(key, node)]));
}

/**
 * Declares a collection hierarchy top-down. Every node becomes a model, and
 * `subcollections` are built before their parent.
 */
export function defineSchema<const TTree extends SchemaTree>(
  tree: TTree & { readonly [K in keyof TTree]: ContextualizedNode<TTree[K]> },
): SchemaModels<TTree> {
  return buildModels(tree) as unknown as SchemaModels<TTree>;
}
