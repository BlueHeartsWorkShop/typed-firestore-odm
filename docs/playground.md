---
aside: false
---

[한국어](./playground.ko.md)

# YAML-First Interactive Playground

Edit a single `models.yaml` definition and use **10 tabs** live in your browser: 8 production artifacts (**`models.gen.ts`**, **`odm.d.ts`**, **`firestore.rules`**, **`firestore.rules.test.ts`**, **`firestore.indexes.json`**, **`schema.json`**, **`openapi.json`**, **`fixtures.gen.ts`**), a **Live Sandbox**, and a **Schema Diff**. Everything runs locally — zero server round-trips.

<YamlPlayground locale="en" />

## Declarative Suite Preset & Auto-Indexes

- **Declarative Suite (v1.0) preset**: Preloads `roles`, `access`, `transitions`, `optimisticLock`, `derive`, composite `key`, `vector(384)`, `ref(...)`, `scopes.nearest`, and `seeds` so you can preview every generated artifact side-by-side.
- **Auto-indexes toggle**: Enabled by default; passes `{ autoIndexes: true }` to `generateIndexesFromYaml()` to infer composite and `vectorConfig` indexes directly from `scopes` and `vector` fields.

## Live Sandbox and Schema Diff

- **`live-sandbox`**: Builds an in-memory database from your YAML. Load seeds or create, update, and delete documents in a top-level model, and watch `onSnapshot` report `added` / `modified` / `removed`. Hooks and transforms are replaced with no-ops, and editing the YAML rebuilds the database.
- **`schema.diff.md`**: Compares your YAML with the selected preset, shows breaking and non-breaking changes, and suggests migrations when it can. Review them as described in [Schema Diff & Migration Planner](./yaml-codegen.md#schema-diff).

## Next Steps

- **Zero-codegen static typing (`odm.d.ts`)**: Preview the pure `.d.ts` output (`generateTypesFromYaml` / `--types-only`) that augments `Register` and `virtual:typed-firestore-odm/models` with zero Zod/Valibot dependency.
- **Zero-codegen runtime loading**: Load the same YAML directly at runtime via `@blueheartsworkshop/typed-firestore-odm/yaml` (`defineDatabaseFromYaml` / `loadDatabaseFromFile`), or bundle it for browsers/Edge with `@blueheartsworkshop/typed-firestore-odm/vite` + `./yaml/runtime`.
- **8-artifact CLI generation**: Run `typed-firestore-odm generate --indexes --auto-indexes --rules --rules-test --json-schema --openapi --fixtures` (or `--types-only`), diagnose configs with `typed-firestore-odm doctor`, validate in CI with `typed-firestore-odm validate`, or seed environments with `typed-firestore-odm seed --dry-run`.
- Read the full syntax reference (`ref(target)`, `$param` scopes, `hooks`/`transforms`, `seeds`, multi-file `odm.config.yaml`) in the [YAML-First Guide](./yaml-codegen.md), or browse every exported symbol in the [API Reference](./api.md).

```ts
import { createAdminAdapter } from '@blueheartsworkshop/typed-firestore-odm/admin';
import { loadDatabaseFromFile } from '@blueheartsworkshop/typed-firestore-odm/yaml';

const db = loadDatabaseFromFile('./models.yaml', createAdminAdapter(firestore));
```
