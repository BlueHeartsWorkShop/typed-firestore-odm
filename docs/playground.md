---
aside: false
---

[한국어](./playground.ko.md)

# YAML-First Interactive Playground

Edit a single `models.yaml` definition and inspect **all 5 production artifacts** live in your browser: **`models.gen.ts`**, **`odm.d.ts`**, **`firestore.rules`**, **`firestore.indexes.json`**, and **`fixtures.gen.ts`**. Everything runs locally with `@blueheartsworkshop/typed-firestore-odm/codegen` — zero server round-trips.

<YamlPlayground locale="en" />

## Next Steps

- **Zero-codegen static typing (`odm.d.ts`)**: Preview the pure `.d.ts` output (`generateTypesFromYaml` / `--types-only`) that augments `Register` and `virtual:typed-firestore-odm/models` with zero Zod/Valibot dependency.
- **Zero-codegen runtime loading**: Load the same YAML directly at runtime via `@blueheartsworkshop/typed-firestore-odm/yaml` (`defineDatabaseFromYaml` / `loadDatabaseFromFile`), or bundle it for browsers/Edge with `@blueheartsworkshop/typed-firestore-odm/vite` + `./yaml/runtime`.
- **5-artifact CLI generation**: Run `typed-firestore-odm generate --indexes --rules --fixtures` (or `--types-only`), validate in CI with `typed-firestore-odm validate`, or seed environments with `typed-firestore-odm seed --dry-run`.
- Read the full syntax reference (`ref(target)`, `$param` scopes, `hooks`/`transforms`, `seeds`, multi-file `odm.config.yaml`) in the [YAML-First Guide](./yaml-codegen.md), or browse every exported symbol in the [API Reference](./api.md).

```ts
import { createAdminAdapter } from '@blueheartsworkshop/typed-firestore-odm/admin';
import { loadDatabaseFromFile } from '@blueheartsworkshop/typed-firestore-odm/yaml';

const db = loadDatabaseFromFile('./models.yaml', createAdminAdapter(firestore));
```
