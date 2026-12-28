[한국어](./yaml-codegen.ko.md)

# YAML Codegen

![YAML to TypeScript codegen flow](./images/yaml-codegen-flow-en.svg)

Try the [interactive browser playground](./playground.md) to edit YAML and preview generated TypeScript.

Define your Firestore models once in a YAML file and generate typed `defineModel` code from it. The generated TypeScript is plain source: it has no YAML parser at runtime and gets full static typing, including strict dot-path queries and updates.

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

# Use Valibot instead of Zod (default: zod)
pnpm exec typed-firestore-odm generate models.yaml -o src/db/models.gen.ts --schema valibot

# Regenerate on every save while you edit the YAML
pnpm exec typed-firestore-odm generate models.yaml -o src/db/models.gen.ts --watch

# CI: exit 1 if the output is missing or out of date (writes nothing)
pnpm exec typed-firestore-odm generate models.yaml -o src/db/models.gen.ts --check
```

| Command / option | Meaning |
| --- | --- |
| `init [path]` | Write a starter YAML file. Default path `models.yaml`. `--force` overwrites an existing file. |
| `generate <input>` | Generate TypeScript from a YAML file. |
| `-o, --out <file>` | Output file. Default: the input path with `.yaml`/`.yml` replaced by `.gen.ts`. |
| `--schema <library>` | `zod` (default) or `valibot`. Overrides a `schema:` key in the YAML file. |
| `--watch` | Regenerate when the input changes. Keeps running; a YAML error is printed and the watcher continues. |
| `--check` | Exit 1 if the output is missing or differs from what would be generated. Cannot be combined with `--watch`. |
| `-h, --help`, `-v, --version` | Help and version. |

The output file is only rewritten when its content changes, so running `generate` repeatedly does not touch timestamps unnecessarily.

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
models:
  users:
    fields:
      email: string(email)
```

The wrapper form is recognized when the root has a `models` key and no keys other than `schema`, `packageName`, and `models`. At least one model is required.

### Model keys

The map key is the model name. It becomes the Firestore collection ID unless `name` is set.

| Key | Type | Meaning |
| --- | --- | --- |
| `name` | string | Firestore collection ID. Defaults to the map key. Must be non-empty and must not contain `/`. |
| `fields` | map | Field definitions. Optional (a model with no fields is allowed). |
| `archive` / `archiveCollectionName` | string | Collection name for soft-deleted documents. Either key works; `archiveCollectionName` takes precedence if both are set. |
| `injectId` | boolean | Inject the document ID as `id` on read. Default: enabled. See [The `id` field](#the-id-field). |
| `immutableFields` | string[] | Field paths that cannot change after creation. |
| `ignoreAttributesAtUpdate` | string[] | Field paths silently dropped from update payloads. |
| `parentalIdField` | string or `false` | Name of the field that stores the parent document ID for subcollections. `false` disables it. |
| `validateOnGet` | boolean | Validate documents when read. |
| `validateOnWrite` | boolean | Validate documents when written. |
| `timestamps` | boolean or map | Timestamp handling. `true`/`false` enable or disable it; the map form sets `enabled`, `createdAtField`, `updatedAtField`, and `archivedAtField`. |
| `subcollections` | map of models | Nested models. See [Subcollections](#subcollections). |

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
| `string` | `format` (`email`, `url`, `uuid`), `min`, `max` (length) |
| `number`, `int` | `min`, `max` (value) |
| `boolean`, `date`, `timestamp`, `unknown` | none |
| `enum` | `values` (required) |
| `array` | `item` (required, any field definition), `min`, `max` (length) |
| `record` | `value` (required, any field definition) |
| `object` | `fields` (required) |

Every expanded field also accepts `optional`, `nullable`, and `default`. `min` must not be greater than `max`.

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

### Subcollections

`subcollections` declares models stored under each parent document. Each subcollection accepts the full model syntax:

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

### The `id` field

`id` is reserved. When `injectId` is not `false`, the document ID is injected into reads as `id` and stripped before validation on writes. The parser therefore rejects a declared `id` field:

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

## Programmatic API

The same functions the CLI uses are exported from the `codegen` entrypoint, which is useful in build scripts, test setup, or a custom watcher:

```ts
import {
  generateFromYaml,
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
| `YamlModelError` | `class extends Error` | Has an optional `path` (for example `models.users.fields.age`). The message is prefixed with the path. |

`GenerateOptions` fields: `schema` (`'zod' | 'valibot'`), `packageName` (import source; default `@blueheartsworkshop/typed-firestore-odm`), and `sourceFile` (recorded in the header comment). Explicit options override the values in the YAML file. Types `ModelsConfig`, `ModelSpec`, `FieldSpec`, `TimestampsSpec`, `SchemaLibrary`, `StringFormat`, and `GenerateOptions` are also exported.
