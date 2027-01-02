[한국어](./yaml-codegen.ko.md)

# YAML-First Guide

<GuideDiagram variant="yaml-pipeline" locale="en" />

Define your Firestore models once in a declarative YAML file, then either execute them immediately through the [runtime loader](#runtime-yaml-direct-loader) (zero codegen) or compile them into typed `defineModel` TypeScript, `firestore.rules`, `firestore.indexes.json`, and test fixtures.

Related: [Playground](./playground.md) · [Architecture](./architecture.md) · [Converters](./converters.md) · [Schemas & Migrations](./schemas-and-migrations.md) · [API Reference](./api.md)

::: tip Choose Your Path (Shared Parser & Cross-Model Validator)
- **Path A — Runtime Loader (`@blueheartsworkshop/typed-firestore-odm/yaml`)**: Load YAML strings or files directly with `defineDatabaseFromYaml` / `loadDatabaseFromFile`. Compiles each field into a native Standard Schema v1 validator — **no Zod, Valibot, or build step required**.
  - **Static typing options** include the [Vite / Rollup plugin](#vite-rollup-yaml) and [Node / CLI declaration generation](#node-cli-types-only). Both provide compile-time types and IDE dot-path autocomplete without generating runtime `.ts` files.
- **Path B — Static Codegen (`typed-firestore-odm generate` / `./codegen`)**: Emits plain TypeScript (`models.gen.ts`), `firestore.rules`, `firestore.indexes.json`, and `fixtures.gen.ts`. Zero `yaml` runtime dependency, full IDE dot-path autocomplete, and `--check` CI drift protection.
- Try the [interactive browser playground](./playground.md) to edit YAML live and inspect generated TypeScript.
:::

## Overview

Hand-writing a model means keeping three things in sync: the schema, the model options, and the TypeScript types derived from them. YAML codegen keeps that information in one declarative file:

- **Concise definitions.** A field is one line, such as `email: string(email)` or `tags: string[] = []`.
- **Static types only.** The output is ordinary `.ts` that imports `@blueheartsworkshop/typed-firestore-odm`. Dot-path typing (`where('profile.age', '>', 18)`, `update({ 'profile.name': ... })`) works exactly as it does for hand-written models.
- **No runtime parser.** YAML is read at build time by the CLI or the programmatic API. The `yaml` package is bundled into the codegen entrypoint and the CLI, so your application never loads it.
- **Reviewable diffs.** The generated file carries a `Do not edit manually` header. `--check` makes CI fail when the output is stale.

Generated code is a starting point. Runtime behavior that a YAML file cannot express, such as custom write rules, belongs in `.extend({ writeFilters })` (see [Extending generated models](#extending-generated-models)).

## CLI Quick Start

The package ships a `typed-firestore-odm` binary.

```sh
# 1. Write a starter file (default: models.yaml; fails if it exists unless --force)
pnpm exec typed-firestore-odm init

# 2. Generate TypeScript (default output: models.gen.ts next to the input)
pnpm exec typed-firestore-odm generate models.yaml -o src/db/models.gen.ts

# Generate only type declarations for the runtime loader
pnpm exec typed-firestore-odm generate --types-only

# Use Valibot instead of Zod (default: zod)
pnpm exec typed-firestore-odm generate models.yaml -o src/db/models.gen.ts --schema valibot

# Regenerate on every save while you edit the YAML
pnpm exec typed-firestore-odm generate models.yaml -o src/db/models.gen.ts --watch

# CI: exit 1 if the output is missing or out of date (writes nothing)
pnpm exec typed-firestore-odm generate models.yaml -o src/db/models.gen.ts --check

# Also generate indexes, rules, and test fixtures
pnpm exec typed-firestore-odm generate models.yaml -o src/db/models.gen.ts --indexes firestore.indexes.json \
  --rules firestore.rules --fixtures src/db/models.fixtures.ts --import-extension .js
```

| Command / option | Meaning |
| --- | --- |
| `init [path] [--config]` | Write a starter YAML file. Default path `models.yaml`. `--force` overwrites an existing file. `--config` also writes `odm.config.yaml`. |
| `generate [input]` | Generate TypeScript from a YAML file or directory. Without `input`, discovers `odm.config.yaml`, then `models.yaml` or `models.yml`. |
| `validate [input]` | Validate the YAML without writing files. |
| `seed [input] [--dry-run] [--mode <set\|create>]` | Validate YAML [`seeds`](#seed-data-seeds) using `createMemoryAdapter()` only. The command never writes to live Firestore or the Firestore Emulator. |
| `-o, --out <file>` | Output file. Default: the input path with `.yaml`/`.yml` replaced by `.gen.ts`. |
| `--types-only` | Emit declarations instead of runtime TypeScript. Defaults to the input basename with a `.d.ts` extension, or `models.d.ts` for a directory. Override with `-o` or `typesOut`. |
| `--no-register` | Omit `Register` module augmentation in declaration-only mode. |
| `--schema <library>` | `zod` (default) or `valibot`. Overrides a `schema:` key in the YAML file. |
| `--import-extension <extension>` | Extension for model imports in generated fixtures. Use `''` for no extension, `'.js'`, or `'.ts'`. |
| `--indexes <file>` | Also write Firestore indexes from the models' [`indexes`](#indexes). The **whole file is replaced**. Works with `--watch` and `--check`; All input and output paths must be distinct. |
| `--rules <path>` | Also write Firestore Security Rules from the models' [`rules`](#rules). The **whole file is replaced**. Works with `--watch` and `--check`; All input and output paths must be distinct. |
| `--fixtures <path>` | Also write TypeScript test fixture factories from the models. Works with `--watch` and `--check`; All input and output paths must be distinct. |
| `--watch` | Regenerate when the input changes. Keeps running; a YAML error is printed and the watcher continues. |
| `--check` | Exit 1 if the output is missing or differs from what would be generated. Cannot be combined with `--watch`. |
| `-h, --help`, `-v, --version` | Help and version. |

The output file is only rewritten when its content changes, so running `generate` repeatedly does not touch timestamps unnecessarily.

## Runtime YAML Direct Loader

Import from `@blueheartsworkshop/typed-firestore-odm/yaml` to run YAML **without a codegen step**. The entrypoint bundles `yaml` and compiles each field into a native [Standard Schema v1](https://standardschema.dev/) validator, so neither Zod nor Valibot is required. Both workflows below work with defaults and give you full compile-time model, read, and write types and dot-path autocomplete without generating runtime `.ts` files.

### Vite / Rollup {#vite-rollup-yaml}

Add `typedFirestoreYaml()` to `plugins` in `vite.config.ts`. For Rollup, add the same function to its `plugins` array.

```ts
import { defineConfig } from 'vite';
import { typedFirestoreYaml } from '@blueheartsworkshop/typed-firestore-odm/vite';

export default defineConfig({
  plugins: [typedFirestoreYaml()],
});
```

The plugin auto-discovers `odm.config.yaml` (or `odm.config.yml`), `models.yaml`, `models.yml`, or `./models`, in that order. It generates `models.d.ts` when you build or start the dev server and updates it when the schema changes. For other YAML filenames, the default declaration name follows the input basename. With a single YAML entry file, import it directly.

```ts
import { createTypedDatabase, models } from './models.yaml';
```

The virtual module also works for every schema source, including directory inputs.

```ts
import { createTypedDatabase, models } from 'virtual:typed-firestore-odm/models';
```

The plugin parses YAML at build time and builds models in the application via `@blueheartsworkshop/typed-firestore-odm/yaml/runtime`. This works in browsers and Edge runtimes with 0 KB of YAML parser code and no `node:fs` dependency. For monorepos or TypeScript projects with multiple schemas, use `typedFirestoreYaml({ register: false })` to disable project-wide `Register` augmentation while keeping typed YAML and virtual module imports.

### Node / CLI `--types-only` {#node-cli-types-only}

For direct YAML loading in Node, add `typed-firestore-odm generate --types-only` to a `package.json` script such as `prepare`, or add `--watch` during development. With default options this emits only `models.d.ts`, with no runtime `.gen.ts` file or Zod or Valibot dependency. Set `typesOnly: true` in [`odm.config.yaml`](#multi-yaml-splitting-and-odmconfigyaml) to make this the default, and use `typesOut` to set the declaration path.

When the generated declaration is included in the same TypeScript project as your application, automatic `Register` module augmentation gives `loadDatabaseFromFile`, `defineDatabaseFromYaml`, and `buildModelsFromYaml` the schema's types. Those defaults apply regardless of the path or YAML text you pass, so load the schema that produced the declaration. For monorepos or other projects with multiple schemas in a single TypeScript project, use `--no-register` and pass each declaration's exported `GeneratedModels` as the type argument to the corresponding loader call.

```ts
import { createMemoryAdapter } from '@blueheartsworkshop/typed-firestore-odm';
import {
  buildModelsFromYaml,
  defineDatabaseFromYaml,
  loadDatabaseFromFile,
  seedDatabase,
} from '@blueheartsworkshop/typed-firestore-odm/yaml';

const adapter = createMemoryAdapter();

// From YAML text
const db = defineDatabaseFromYaml(yamlText, adapter);

// From a file, or a directory / odm.config.yaml-driven multi-file setup
const db2 = loadDatabaseFromFile('./models.yaml', adapter);

// Only the models (use with createDatabase, or share across adapters)
const models = buildModelsFromYaml(yamlText);

await db.collections.users.create({ name: 'Ada', email: 'ada@example.com' }, 'ada');
const ada = await db.collections.users.doc('ada').getOrThrow();
```

| Export | Purpose |
| --- | --- |
| `defineDatabaseFromYaml(source, adapter, options?)` | Parse YAML text (or a `ModelsConfig`) and return a `createDatabase` database bound to `adapter`; collections live on `db.collections.<name>`. |
| `loadDatabaseFromFile(path, adapter, options?)` | Same, reading a YAML file or models directory. |
| `buildModelsFromYaml(source, options?)` | Build the model map without binding an adapter. |
| `seedDatabase(source, adapter, { mode })` | Write the YAML [`seeds`](#seed-data-seeds). `source` is YAML text or a parsed `ModelsConfig` (for a file, pass `loadModels('./models.yaml').config`). |
| `loadModels(pathOrDir)` | Load and merge YAML files (resolves `include`) into a parsed `ModelsConfig`. |
| `loadOdmConfig(pathOrDir?)` | Find and read [`odm.config.yaml`](#multi-yaml-splitting-and-odmconfigyaml). |

The optional `options` (`{ hooks, transforms }`) bind named [hooks and transforms](#hooks-and-transforms-registry).

## Multi-YAML Splitting and `odm.config.yaml`

Split large schemas across files with `include`, or point the loader at a directory:

```yaml
# models.yaml
include:
  - ./models/users.yaml
  - ./models/billing.yaml
types:
  Money: int
```

```ts
import { loadModels } from '@blueheartsworkshop/typed-firestore-odm/yaml';

const { config, files } = loadModels('./models'); // every .yaml/.yml in the directory, or one entry file
```

Each included file is a bare model map or a wrapper object (`models`, `types`, `seeds`, `schema`, `packageName`, `include`). Duplicate model, type, or seed keys across files are an error.

`odm.config.yaml` ties input and generated outputs together so `generate`, `validate`, and `seed` need no arguments. It is discovered automatically from the current directory (`odm.config.yml` also works):

```yaml
# odm.config.yaml
schema: ./models            # YAML file or models directory (relative to this file)
out: src/db/models.gen.ts
schemaLibrary: zod          # zod | valibot
indexes: firestore.indexes.json
rules: firestore.rules
fixtures: src/db/models.fixtures.ts
importExtension: ''         # '' | '.js' | '.ts' for generated relative imports
```

Only `schema` is required. `pnpm exec typed-firestore-odm init --config` writes a starter `odm.config.yaml`.

For declaration-only generation, set `typesOnly: true` and optionally `typesOut: src/db/models.d.ts`. In this mode, `typesOut` takes the place of `out`, and `fixtures` must be omitted.

## CLI Reference

| Command | Meaning |
| --- | --- |
| `init [path] [--config] [--force]` | Write a starter `models.yaml`; with `--config`, also write `odm.config.yaml`. |
| `generate [input]` | Generate TypeScript (and indexes, rules, fixtures). Without `input`, discovers `odm.config.yaml`, then `models.yaml` or `models.yml`. Available options are `-o`, `--schema`, `--types-only`, `--no-register`, `--import-extension`, `--indexes`, `--auto-indexes`, `--rules`, `--rules-test`, `--json-schema`, `--openapi`, `--fixtures`, `--watch`, `--check`. |
| `validate [input]` | Parse and validate the YAML (including `include`s) without writing files. Exits 1 on error. |
| `seed [input] [--dry-run] [--mode <set\|create>]` | Validate seeds using `createMemoryAdapter()` only. The command never writes to live Firestore or the Firestore Emulator. The default mode is `set`. With `--dry-run`, the CLI reports the validated document and collection counts. |
| `diff <before> <after> [--json\|--markdown] [--fail-on-breaking] [--suggest-migrations]` | Compare two model files or directories. See [Schema Diff & Migration Planner](#schema-diff). |

## YAML Syntax Reference

### File shape

A file is either a bare map of models, or a wrapper object with optional settings:

```yaml
# Bare form: every top-level key is a model
users:
  fields:
    email: string(email)
```

```yaml
# Wrapper form: use when you need the file-level options
schema: zod              # zod | valibot (optional)
packageName: '@acme/db'  # import source for generated code (optional)
types:                   # reusable field types (optional)
  Money: int
models:
  users:
    fields:
      email: string(email)
```

The wrapper form supports the root keys `schema`, `packageName`, `types`, `models`, `include`, and `seeds`. `include` requires file-based loading. In the bare form, `types` would be read as a model name. At least one model is required.

### Reusable types

`types:` names field definitions that models can reuse. A definition may be anything a field can be: a shorthand string, an expanded definition, or a nested object.

```yaml
types:
  Email: string(email)
  Address:
    city: string
    zip: string?
  Contact:
    type: union
    discriminator: kind
    variants:
      email: { value: Email }
      post: { address: Address }
models:
  users:
    fields:
      email: Email
      addresses: Address[]
      billing: Address?
      contact: { type: Contact, optional: true }
```

- Use a type name like any built-in one in the shorthand: `Address?`, `Address[]`, `Address | null`, `record(Address)`, `Email = "a@example.com"` (the default must match the type).
- In the expanded form, `type: <Name>` accepts only `optional`, `nullable`, `default`, `immutable`, `ignoreOnUpdate`, `validateOnUpdate`, `readOnly`, `writeOnly`, `createOnly`, `index`, and `ttl`; type-specific keys such as `max` belong in the definition.
- Types may reference each other in any order. A cycle is an error that shows the chain, for example `types.A: circular type reference: A -> B -> A`.
- A name must be an identifier and cannot be a built-in type name or `null`. Unused types are validated too.
- Generated code inlines each type; no separate TypeScript type is exported for it.

### Model keys

The map key is the model name. It becomes the Firestore collection ID unless `name` is set.

| Key | Type | Meaning |
| --- | --- | --- |
| `name` | string | Firestore collection ID. Defaults to the map key. Must be non-empty and must not contain `/`. |
| `fields` | map | Field definitions. Optional (a model with no fields is allowed). |
| `archive` / `archiveCollectionName` | string | Collection name for archived documents. Either key works; `archiveCollectionName` takes precedence if both are set. |
| `injectId` | boolean | Inject the document ID as `id` on read. Default: enabled. See [The `id` field](#the-id-field). |
| `immutableFields` | string[] | Field paths that cannot change after creation. |
| `ignoreAttributesAtUpdate` | string[] | Field paths silently dropped from update payloads. |
| `parentalIdField` | string or `false` | Name of the field that stores the parent document ID for subcollections. `false` disables it. |
| `validateOnGet` | boolean | Validate documents when read. |
| `validateOnWrite` | boolean | Validate documents when written. |
| `timestamps` | boolean or map | Timestamp handling. `true`/`false` enable or disable it; the map form sets `enabled`, `createdAtField`, `updatedAtField`, and `archivedAtField`. |
| `validateOnUpdate` | boolean / strict | Touched-path schema generation. |
| `unknownUpdatePath` | allow / strip / error | Policy for unmatched touched paths. |
| `scopes` | map | Named static query constraints. |
| `schemaVersion` | integer | Current version to stamp on full writes and converted reads. |
| `versionField` | string | Version field name. Defaults to `schemaVersion`. |
| `migrations` | list | Ordered migration steps. |
| `softDelete` | boolean / map | In-place soft deletion with a configurable marker field. |
| `hooks` | map | Lifecycle hook names mapped to lists of handler names. See [Hooks and transforms registry](#hooks-and-transforms-registry). |
| `transforms` | map | Transform stages mapped to lists of handler names. See [Hooks and transforms registry](#hooks-and-transforms-registry). |
| `seeds` | list | Seed entries for this model. See [Seed data](#seed-data-seeds). |
| `rules` | map | Authorization expressions used by `--rules`. |
| `subcollections` | map of models | Nested models. See [Subcollections](#subcollections). |
| `indexes` | list | Composite index definitions. See [Indexes](#indexes). |

Unknown keys are an error. For example, `unknown option "fooBar"` is reported with its path, such as `models.users.fooBar`.

```yaml
models:
  users:
    name: accounts                  # collection is "accounts"
    archive: accounts_archive
    timestamps:
      enabled: true
      createdAtField: createdAt
      updatedAtField: updatedAt
      archivedAtField: archivedAt
    immutableFields: [email]
    ignoreAttributesAtUpdate: [role]
    parentalIdField: false
    validateOnGet: false
    validateOnWrite: true
    fields:
      email: string(email)
```

### Field shorthand

A field written as a string is a type expression, optionally followed by a default:

```text
<type>[?] [| null] [= <default>]
```

| Shorthand | Generated type |
| --- | --- |
| `string` | `string` |
| `string(email)` | `string` validated as an email (`email`, `url`, or `uuid`) |
| `number` | `number` (finite) |
| `int` | integer `number` |
| `boolean` | `boolean` |
| `date` | `Date` |
| `timestamp` | Firestore `Timestamp` or `Date` (`dateOrTimestampSchema`) |
| `unknown` | `unknown` |
| `ref(users)` | Non-empty `string` referencing the `users` model |
| `enum(admin, member)` | union of string literals |
| `record(string)` | `Record<string, string>` (any value type is allowed inside `record(...)`) |
| `string[]` | array of `string` (arrays nest: `int[][]`) |
| `string?` | optional field |
| `string \| null` | nullable field |
| `string = "x"` | default value `"x"` |

Modifiers can be combined. `?` and `| null` may appear in either order after the type, and `[]` applies to the type before it:

```yaml
fields:
  nickname: string | null           # string or null
  bio: string?                      # may be missing
  deletedNote: string | null?       # nullable and optional
  tags: string[] = []               # array, defaults to []
  role: enum(admin, member) = member
  score: int = 0
  locale: string = "en-US"          # quoted default
  flag: boolean = true
  count: number = 1.5
  settings: record(boolean)         # map of string to boolean
  note: unknown
```

Defaults are parsed as literals and must match the field type, otherwise the file fails with `default ... does not match type "..."`:

- Bare words and numbers (`member`, `0`, `1.5`, `-2`, `true`, `false`) and quoted strings (`"x"`, `'x'`) are accepted.
- `null` is accepted only when the field is nullable.
- `[]` is accepted as the empty array default for array fields.
- `string = 1` and `enum(true, false) = true` produce the string `"1"` and `"true"` because `string` and `enum` fields always keep literal text.
- `date` and `timestamp` have no literal form, so they cannot take a default.

Enum values must be a non-empty list of unique scalars. Quote a value that contains a comma or parenthesis: `enum("a, b", c)`.

### Expanded field syntax

Use the expanded form when the shorthand is not enough, for bounds or for objects:

```yaml
fields:
  age:
    type: int
    min: 0
    max: 150
    optional: true
  username:
    type: string
    min: 3
    max: 32
    default: anonymous
  contact:
    type: string
    format: email
  status:
    type: enum
    values: [draft, published]
    default: draft
  tags:
    type: array
    item: string
    max: 10
  scores:
    type: record
    value: number
```

Keys allowed per type:

| `type` | Extra keys |
| --- | --- |
| `string` | `format` (`email`, `url`, `uuid`), `min`, `max` (length), `trim`, `lowercase`, `uppercase` (booleans), `pattern` (`RegExp` source) |
| `number`, `int` | `min`, `max` (value) |
| `boolean`, `date`, `timestamp`, `unknown` | none |
| `enum` | `values` (required) |
| `ref` | `target` (required, dotted model path) |
| `array` | `item` (required, any field definition), `min`, `max` (length) |
| `record` | `value` (required, any field definition) |
| `object` | `fields` (required) |
| `union` | `discriminator`, `variants` (both required) |

Common expanded-field options are `optional`, `nullable`, `default`, `immutable`, `ignoreOnUpdate`, `validateOnUpdate`, `readOnly`, `writeOnly`, `createOnly`, `index`, and `ttl`. `min` must not be greater than `max`.

### String constraints

```yaml
fields:
  handle:
    type: string
    trim: true
    lowercase: true
    min: 3
    pattern: '^[a-z0-9_]+$'   # no slashes or flags
```

`trim` and `lowercase` / `uppercase` run first, so `format`, `min`, `max`, and `pattern` check the normalized value. An invalid `pattern` fails generation. Normalization runs during schema validation, including partial writes with matching `fieldSchemas` entries.

### `immutable` and `ignoreOnUpdate`

Flag a field inline instead of listing its path in `immutableFields` / `ignoreAttributesAtUpdate`:

```yaml
fields:
  email:
    type: string
    immutable: true
  profile:
    type: object
    fields:
      score:
        type: int
        ignoreOnUpdate: true     # path: profile.score
```

- Flags are collected as dot paths and merged, without duplicates, with the model-level lists. Both lists are stripped from `set` / `update` payloads.
- Flags inside `object` fields and `union` variants are collected. Flags inside array items and record values are ignored, because those have no static path.
- **`createdAt` stays protected:** declaring `immutableFields` replaces the library default (`['createdAt']`). When you only use inline `immutable` flags and timestamps are enabled, the generator adds the `createdAt` field (or your `createdAtField`) for you. If you write `immutableFields` yourself, include it.

### Discriminated unions

```yaml
fields:
  payment:
    type: union
    discriminator: method
    variants:
      card:
        last4: string
      bank:
        iban: string
        bic: string?
```

Each variant is a map of fields; the discriminator is added as a literal of the variant name. The output is `z.discriminatedUnion('method', [...])` for Zod and `v.variant('method', [...])` for Valibot. At least one variant is required, and a variant cannot redeclare the discriminator. There is no shorthand; define the union under `types:` to reuse it.

### Nested objects

An expanded object uses `type: object` with `fields`:

```yaml
fields:
  profile:
    type: object
    fields:
      displayName: string
      address:
        type: object
        fields:
          city: string
          zip: string?
```

A map without a `type` key is shorthand for an object. Its keys are field names:

```yaml
fields:
  profile:
    displayName: string
    address:
      city: string
      zip: string?
```

Both forms produce the same object type. Dot-paths such as `profile.address.city` are typed in queries and updates.

**Watch out for a field named `type`.** If a nested map contains a key `type` whose value is a string, the parser reads it as a type keyword. To nest a field called `type`, use the explicit `object` form:

```yaml
fields:
  metadata:
    type: object
    fields:
      type: string
```

### `validateOnUpdate`

Opt in to touched-path validation for `update()` and merge `set()`. The generator emits `fieldSchemas` (Zod or Valibot, matching `--schema`) for the model.

```yaml
users:
  validateOnUpdate: strict      # true | 'strict'
  fields:
    email: string(email)
    profile:
      visits: { type: int, min: 0 }
      draft: { type: string, validateOnUpdate: false }   # opt out
    scores: record(number)
```

| Level | Value | Effect |
| --- | --- | --- |
| Model | `true` | Emits `fieldSchemas` for eligible field paths when there are any. |
| Model | `'strict'` | Same, plus `unknownUpdatePath: 'error'`: updates touching a path with no entry throw `SchemaValidationError`. |
| Field | `false` | Excludes that field and its subtree from `fieldSchemas` (like `immutable` / `ignoreOnUpdate` fields, which are excluded automatically). Under `'strict'`, that path is then rejected as unknown, so also opt it out of updates in your code. |
| Field | `true` | Re-includes a field under a model that does not set `validateOnUpdate`. |

Notes:

- Nested objects emit dot paths (`profile.visits`); record fields emit wildcard paths (`scores.*`); discriminated unions are kept whole.
- Subcollections are separate models: each subcollection's own `validateOnUpdate` is emitted for its generated model.
- Without an explicit policy, `strict` emits `unknownUpdatePath: 'error'` and `true` uses the default `'allow'`.

### Standalone `unknownUpdatePath`

Set `allow` (default), `strip`, or `error` independently of `validateOnUpdate`. They pass through, remove, or reject unmatched touched paths with `SchemaValidationError`, respectively. With `mergeFields`, `strip` preserves explicitly masked paths. `validateOnWrite: false` bypasses touched-path validation.

```yaml
users:
  unknownUpdatePath: error
  fields:
    email: { type: string, format: email, validateOnUpdate: true }
```

Here, `email` is validated and other touched paths are rejected. With no field validators, `strip` and `error` still generate `fieldSchemas: {}` to activate the policy. `validateOnUpdate: strict` implies `error` and rejects a conflicting policy.

### Field access modifiers

| Expanded field option | `get` | `create` | `set` |
| --- | --- | --- | --- |
| `readOnly: true` | ✓ | | |
| `writeOnly: true` | | ✓ | ✓ |
| `createOnly: true` | ✓ | ✓ | |

```yaml
users:
  fields:
    displayName: string
    score: { type: int, optional: true, readOnly: true }
    secret: { type: string, writeOnly: true }
    signupSource: { type: string, createOnly: true }
```

The modifiers are mutually exclusive and generate separate stage schemas alongside the full `base` schema. The generator collects statically addressable `createOnly` paths into `immutableFields`, so partial writes strip those paths. For equivalent protection on a `readOnly` field, declare `immutable: true` as well. Read projection happens during schema validation, so raw reads and reads with validation disabled can expose `writeOnly` fields. Use Firestore Security Rules and document boundaries for access control.

### Subcollections

```yaml
models:
  users:
    timestamps: true
    fields:
      email: string(email)
    subcollections:
      posts:
        fields:
          title: string
          tags: string[] = []
        subcollections:
          comments:
            fields:
              body: string
```

Generated names come from the path: `users` → `Users`, `users.posts` → `UsersPosts`, `users.posts.comments` → `UsersPostsComments`. Keys with hyphens are converted to PascalCase (`user-posts` → `UserPosts`). Generation fails if two generated names collide.

### Indexes

`indexes` declares composite indexes next to the model. It does not change the TypeScript output.

```yaml
models:
  users:
    fields:
      role: string
      age: int
      tags: string[]
    indexes:
      - [role, age desc]                      # shorthand, COLLECTION scope
      - fields: [tags array, age]
        queryScope: COLLECTION_GROUP
```

A field is `"<fieldPath> [asc|desc|array]"` (default `asc`; `array` means array-contains). `queryScope` is `COLLECTION` (default) or `COLLECTION_GROUP`. The collection group is the model's collection ID, subcollections are included, and identical entries are deduplicated. Field paths are not checked against `fields`. Firestore indexes single fields automatically, so list composite indexes here.

```sh
pnpm exec typed-firestore-odm generate models.yaml --indexes firestore.indexes.json
```

The CLI rewrites the target file with the generated composite indexes and any field overrides. Keep every managed entry in YAML.

### Single-field index overrides and TTL

```yaml
sessions:
  fields:
    payload: { type: string, index: false }
    expiresAt: { type: timestamp, ttl: true, index: false }
```

`index: false` emits `indexes: []` for that field in `fieldOverrides`. `ttl: true` emits a TTL policy for a `date` or `timestamp` field. TTL alone emits the default collection-scope ascending, descending, and array indexes. Combine the flags to enable TTL and exempt the field from single-field indexing. Overrides use the collection ID and a static dotted field path. Array items and record values cannot define these overrides.

### Static scopes

```yaml
users:
  fields:
    role: string
    age: int
  scopes:
    adultMembers:
      where: { role: member, age: { gte: 18 } }
      orderBy: [{ field: age, direction: asc }]
      limit: 20
```

`where` accepts equality values or operator maps using `eq`, `ne`, `lt`, `lte`, `gt`, `gte`, `in`, `notIn`, `arrayContains`, and `arrayContainsAny`. `orderBy` also accepts a field-to-direction map, such as `{ age: asc }`. Other keys are `select` (a non-empty list of paths), `limit`, and `limitToLast` (positive integers).

Each scope name is kept as written. Codegen emits a callback that applies the static `QuerySpec` to a fresh query. Call it on a collection or collection group and chain ordinary query builders.

```ts
import { usersModel } from './models.gen';

const users = usersModel.collection(adapter);
await users.scopes.adultMembers().get();
```

### Declarative migrations and soft delete

```yaml
users:
  schemaVersion: 2
  versionField: schemaVersion
  migrations:
    - toVersion: 2
      ops:
        - { op: rename, from: name, to: displayName }
        - { op: default, field: role, value: member }
  softDelete: { field: deletedAt }
  fields:
    displayName: string
    role: string
    schemaVersion: { type: int, readOnly: true }
    deletedAt: { type: timestamp, nullable: true, optional: true, readOnly: true }
```

Migration targets must be positive, strictly ascending, and at most `schemaVersion` when it is set. The supported ops are `rename`, `copy`, `default`, `coerce`, and `drop`. Converted reads apply pending steps in memory. Creates and full sets stamp the configured version.

`softDelete: true` uses `deletedAt`; the map form accepts `field` and `enabled`. Call `doc.softDelete()` or `doc.restore()` and query with `scopes.active()` or `scopes.trashed()`. Declare metadata in the read schema if it should appear on validated reads. See [Schemas & Migrations](./schemas-and-migrations.md).

### Rules

```yaml
users:
  fields:
    displayName: string
  rules:
    read: 'request.auth != null && request.auth.uid == docId'
    write: 'request.auth != null && request.auth.uid == docId'
    delete: 'false'
```

Use Firestore Rules expressions. Missing `read` defaults to `false`. Each of `create`, `update`, and `delete` falls back to `write`, then to `false`. Models without `rules` generate deny-all matches. Create and update expressions are combined with generated stored-data validators; updates also protect immutable and `createOnly` paths. Validators account for auto-managed metadata, and check lists and records as containers. Firestore evaluates patterns using RE2.

### Generated fixtures

The `--fixtures` option emits `createUsersFixture(overrides?)` and `createUsersCreateInputFixture(overrides?)` for a model keyed `users`. The factories use the respective get and create stages and accept shallow overrides. CLI generation derives the fixture's type import from the TypeScript output path. See [Testing](./testing.md) for examples.

### The `id` field

`id` is reserved when `injectId` is any value other than `false`. The ODM injects the document ID as `id` on reads and removes it before validating writes. In this case, the parser rejects an explicit `id` field.

```yaml
models:
  users:
    fields:
      id: string   # error: "id" is injected automatically; remove it or set injectId: false
```

To keep your own `id` field, disable injection:

```yaml
models:
  codes:
    injectId: false
    fields:
      id: string   # allowed: the field is stored and read like any other
```

### Relations (`ref`)

```yaml
models:
  users:
    fields:
      name: string
    subcollections:
      posts:
        fields:
          title: string
  comments:
    fields:
      authorId: ref(users)             # reference to a users document
      postId: ref(users.posts)         # reference into a subcollection model
      reviewerId: { type: ref, target: users, optional: true }
```

`ref(target)` targets a model by its dotted path (`users`, `users.posts`). The expanded form accepts the usual modifiers such as `optional` and `nullable`. An unknown target fails validation with the field path.

### Parameterized scopes (`$param`)

A scope becomes a function when `where` values, `limit`, or `limitToLast` use `$name` placeholders. Parameter names are collected automatically; declare `params` to fix their order or document them.

```yaml
users:
  fields: { role: string, age: int }
  scopes:
    byRole:
      where: { role: $role, age: { gte: $minAge } }
      limit: $max
      params: [role, minAge, max]    # optional; defaults to the placeholders found
```

```ts
await users.scopes.byRole({ role: 'member', minAge: 18, max: 20 }).get();
```

The runtime loader and generated code expose the same call shape. Static scopes remain zero-argument.

### Hooks and transforms registry

YAML lists handler **names**; you bind the functions at runtime.

```yaml
users:
  fields: { email: string }
  hooks:
    beforeCreate: [audit]
    beforeUpdate: [touch]
  transforms:
    write: [lowercaseEmail]
```

Hook names: `beforeCreate`, `afterCreate`, `beforeSet`, `afterSet`, `beforeUpdate`, `afterUpdate`, `beforeDelete`, `afterDelete`, `beforeArchive`, `afterArchive`. The **runtime loader** runs the synchronous pipeline hooks `beforeCreate`, `beforeSet`, and `beforeUpdate`; any other hook name throws `YamlModelError` at startup rather than being silently ignored. Transform stages: `read`, `write`, `create`, `set`, `update`. All hook and transform handlers must be synchronous; a handler that returns a Promise throws `YamlModelError`.

```ts
const db = loadDatabaseFromFile('./models.yaml', adapter, {
  hooks: {
    audit: ctx => console.log('creating', ctx),
    touch: ctx => console.log('updating', ctx),
  },
  transforms: {
    lowercaseEmail: data => ({ ...data, email: String(data.email).toLowerCase() }),
  },
});
```

A name that is missing from the registry fails when the models are built.

### Seed data (`seeds`)

Seeds can be declared per model or at the file root (keyed by model). Entries have an optional `id`, a `data` map, and nested `subcollections`.

```yaml
models:
  users:
    fields: { name: string }
    subcollections:
      posts:
        fields: { title: string }
    seeds:
      - id: ada
        data: { name: Ada }
        subcollections:
          posts:
            - data: { title: Hello }
seeds:                      # root-level form: keyed by model
  users:
    - id: grace
      data: { name: Grace }
```

```ts
import { createAdminAdapter } from '@blueheartsworkshop/typed-firestore-odm/admin';
import { loadModels, seedDatabase } from '@blueheartsworkshop/typed-firestore-odm/yaml';

const { config } = loadModels('./models.yaml'); // or pass YAML text directly
await seedDatabase(config, createAdminAdapter(db)); // idempotent upsert (default mode: 'set')
// await seedDatabase(config, createAdminAdapter(db), { mode: 'create' }); // fail if a document already exists
```

`typed-firestore-odm seed` validates seeds against a fresh `createMemoryAdapter()` with or without `--dry-run`. It never writes to live Firestore or the Firestore Emulator. Use `--mode <set|create>` to select the write mode for the in-memory run. To seed live Firestore or the Firestore Emulator, call `seedDatabase(config, createAdminAdapter(db))` with a Firestore instance connected to that target.

```sh
# Validate seeds in memory using the default set mode
pnpm exec typed-firestore-odm seed models.yaml --mode set

# Validate seeds in memory using create mode
pnpm exec typed-firestore-odm seed models.yaml --dry-run --mode create
```

Seed values are validated against the model schemas. Entries without an `id` get an auto-generated ID.

## Generated Output

For a model `users`, the generator emits:

| Export | Purpose |
| --- | --- |
| `usersSchema` | The Zod or Valibot object schema for the document fields. |
| `usersModel` | `defineModel({...})` with the collection name, schemas, and options. |
| `Users` | Read type (`ModelGetData`), including `id` unless `injectId: false`. |
| `UsersCreateInput` | Input type for `create`. |
| `UsersUpdateInput` | Input type for `update`. |
| `models` | Map of all top-level models, used for `createDatabase`. |
| `createTypedDatabase(adapter)` | Shortcut for `createDatabase(adapter, models)`. |

Use it like any other model:

```ts
import { createAdminAdapter } from '@blueheartsworkshop/typed-firestore-odm/admin';
import { createTypedDatabase } from './db/models.gen';

const db = createTypedDatabase(createAdminAdapter(firestore));

const userDoc = await db.collections.users.create({ email: 'a@example.com' });
const posts = await userDoc.subcollection('posts').getAll();
```

Runtime requirements depend on the schema library: the Zod output needs `zod`; the Valibot output needs `valibot`. Timestamp fields also import helpers from `@blueheartsworkshop/typed-firestore-odm/zod` (Zod) or from the core entrypoint (Valibot).

## Extending Generated Models

Generated models are plain `defineModel` results, so `.extend()` works on them. Use it to add runtime logic that YAML cannot express, such as write filters:

```ts
// models.gen.ts is generated; do not edit it.
import { usersModel } from './models.gen';

export const users = usersModel.extend({
  writeFilters: [
    (data) => {
      if (typeof data.email === 'string') {
        return { ...data, email: data.email.trim().toLowerCase() };
      }
      return data;
    },
  ],
});
```

`writeFilters` receive the outgoing document data and a write context, and return the data to write. They run after `id` is stripped and before validation, so they can normalize input but should not add fields the schema does not declare. Put the extended model in a file you own, and import the generated model from there.

## Schema Diff & Migration Planner (`diff`) {#schema-diff}

Compare two versions of your models before you deploy. Each input is a YAML file or a models directory.

```sh
# Keep the previous version around, for example from your main branch
git show main:models.yaml > models.before.yaml

pnpm exec typed-firestore-odm diff models.before.yaml models.yaml
pnpm exec typed-firestore-odm diff models.before.yaml models.yaml --markdown --suggest-migrations
pnpm exec typed-firestore-odm diff models.before.yaml models.yaml --fail-on-breaking
```

| Flag | Meaning |
| --- | --- |
| `--json` | Print the whole `SchemaDiffReport` as JSON. Cannot be combined with `--markdown`. |
| `--markdown` | Print the report as Markdown. |
| `--fail-on-breaking` | Exit 1 when there is a breaking change. Input and usage errors also exit 1. |
| `--suggest-migrations` | Append the suggested migrations YAML to text or Markdown output. No effect with `--json`, which already includes it. |

For example, removing `users.name` and adding a required `users.displayName: string` prints:

```text
2 breaking, 0 non-breaking change(s)

[breaking] users.displayName: Field added
[breaking] users.name: Field removed
```

**Breaking changes** include removed models, subcollections, fields, union variants, enum values, and indexes; added required fields (no default and not `readOnly`); type, discriminator, and `ref` target changes; a field that stops accepting `null` or becomes required without a default; newly immutable fields; a lowered `schemaVersion`; and any change to `rules` or `softDelete`.

::: warning Limits
The diff does not compare every option. Changes to bounds and string constraints (`min`, `max`, `format`, `pattern`), defaults, collection `name`, or `timestamps` are not reported, so a clean result is not a guarantee of compatibility.
:::

### Suggested migrations

Suggestions are keyed by dotted model path and use `default`, `drop`, and `coerce` operations. Review them before use:

- A renamed field looks like a removal plus an addition, so the suggestion **drops the old data**. Replace those operations with `rename`.
- `default` values are placeholders such as `""`, `0`, or `false`.
- Array items, record values, and union variants need hand-written migrations.
- `toVersion` is `after`'s `schemaVersion` when it is already higher than `before`'s, or `before`'s `schemaVersion + 1` otherwise (missing versions default to `1`). Copy the steps into the model's `migrations` and set its `schemaVersion` to at least that number.

### Diff API

```ts
import { diffModelsYaml, formatSchemaDiff } from '@blueheartsworkshop/typed-firestore-odm/codegen';

const report = diffModelsYaml(beforeYaml, afterYaml);
console.log(formatSchemaDiff(report, { format: 'markdown' }));
if (report.hasBreaking) console.log(report.suggestedMigrationsYaml);
```

`diffModelsConfig(before, after)` does the same for parsed `ModelsConfig` objects, such as `loadModels(path).config`. The diff functions themselves use no Node.js APIs. See the [API reference](./api.md#schema-diff) for the report types.

## Programmatic API

The same functions the CLI uses are exported from the `codegen` entrypoint, which is useful in build scripts, test setup, or a custom watcher:

```ts
import {
  generateFromYaml,
  generateIndexesFromYaml,
  generateTypeScript,
  parseModelsYaml,
  YamlModelError,
} from '@blueheartsworkshop/typed-firestore-odm/codegen';
import { readFileSync, writeFileSync } from 'node:fs';

const yaml = readFileSync('models.yaml', 'utf8');

try {
  // One step: YAML text in, TypeScript source out.
  const code = generateFromYaml(yaml, { schema: 'valibot', sourceFile: 'models.yaml' });
  writeFileSync('src/db/models.gen.ts', code);

  // firestore.indexes.json text from the models' `indexes`.
  writeFileSync('firestore.indexes.json', generateIndexesFromYaml(yaml));

  // Two steps: inspect the parsed config first.
  const config = parseModelsYaml(yaml); // ModelsConfig
  console.log(Object.keys(config.models));
  const code2 = generateTypeScript(config, { packageName: '@acme/db' });
} catch (error) {
  if (error instanceof YamlModelError) {
    console.error(error.path, error.message); // e.g. "models.users.fields.age.min"
  }
  throw error;
}
```

| Export | Signature | Notes |
| --- | --- | --- |
| `parseModelsYaml` | `(yamlText: string) => ModelsConfig` | Validates and normalizes the file. Throws `YamlModelError`. |
| `generateTypeScript` | `(config: ModelsConfig, options?: GenerateOptions) => string` | Generates source from a parsed config. |
| `generateFromYaml` | `(yamlText: string, options?: GenerateOptions) => string` | `parseModelsYaml` followed by `generateTypeScript`. |
| `generateFirestoreIndexes` | `(config: ModelsConfig) => FirestoreIndexesConfig` | Builds `{ indexes, fieldOverrides? }` from a parsed config. |
| `generateIndexesFromYaml` | `(yamlText: string) => string` | The same as formatted JSON text. |
| `generateFirestoreRules` | `(config: ModelsConfig, options?: GenerateRulesOptions) => string` | Firestore Rules source. |
| `generateRulesFromYaml` | `(yamlText: string, options?: GenerateRulesOptions) => string` | Parse YAML and generate rules. |
| `generateFixtures` | `(config: ModelsConfig, options?: GenerateFixturesOptions) => string` | TypeScript fixture factories. |
| `generateFixturesFromYaml` | `(yamlText: string, options?: GenerateFixturesOptions) => string` | Parse YAML and generate fixtures. |
| `YamlModelError` | `class extends Error` | Has an optional `path` (for example `models.users.fields.age`). The message is prefixed with the path. |

`GenerateOptions` fields: `schema` (`'zod' | 'valibot'`), `packageName` (import source; default `@blueheartsworkshop/typed-firestore-odm`), and `sourceFile` (recorded in the header comment). Explicit options override the values in the YAML file. Types `ModelsConfig`, `ModelSpec`, `FieldSpec`, `TimestampsSpec`, `SchemaLibrary`, `StringFormat`, `GenerateOptions`, `IndexQueryScope`, `IndexFieldSpec`, `IndexSpec`, `FirestoreIndexField`, `FirestoreIndex`, and `FirestoreIndexesConfig` are also exported.

Both rules and fixture generation options accept `sourceFile`. `GenerateFixturesOptions.modelsImportPath` overrides the fixture type import (default `./models`).

## Declarative suite (v0.9.0) {#declarative-suite-v090}

v0.9.0 expands YAML-First modeling across indexing, security rules, state machines, derived data, and external API artifacts:

- **Vector fields & `--auto-indexes`**: Declare `vector(N)` or `{ type: vector, dimension: N, distanceMeasure?: 'COSINE' | 'EUCLIDEAN' | 'DOT_PRODUCT' }`, define `nearest` in `scopes`, and pass `--auto-indexes` to emit both composite indexes and `vectorConfig` entries in `firestore.indexes.json`.
- **Roles & access policies (`--rules-test`)**: Declare top-level `roles:` CEL expressions and model-level `access:` rules (`public`, `none`, `authenticated`, `owner`, `owner(field)`, `role(name)`, or arrays). Generate matching Vitest suites with `--rules-test rules.test.ts`.
- **State `transitions` & `optimisticLock`**: Declare `transitions:` inside `enum` fields and `optimisticLock: true` (or `{ field: 'ver' }`). Both the runtime (`doc.transition()`, `expectedVersion` on `update`/`set`/`merge`) and generated `firestore.rules` enforce them.
- **Derived/computed fields & composite `key`**: Declare `derive:`, `computed:` templates (`"${name} (@${handle})"`), and `key:` templates (`"${orgId}:${slug}"`).
- **JSON Schema, OpenAPI & `introspect`**:

```sh
typed-firestore-odm generate models.yaml \
  --auto-indexes --indexes firestore.indexes.json \
  --rules firestore.rules --rules-test rules.test.ts \
  --json-schema schema.json --openapi openapi.json \
  -o models.gen.ts

typed-firestore-odm introspect sample.json -o models.yaml
```
