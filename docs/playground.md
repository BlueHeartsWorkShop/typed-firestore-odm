---
aside: false
---

[한국어](./playground.ko.md)

# YAML Codegen Playground

Edit a YAML model definition and watch the generated TypeScript update live. This playground runs the exact same `@blueheartsworkshop/typed-firestore-odm/codegen` engine locally in your browser, with zero server round-trips.

<YamlPlayground locale="en" />

## Next Steps

- Read the full YAML syntax reference in [YAML Codegen](./yaml-codegen.md), or run the same generator from your terminal with `typed-firestore-odm generate` / `validate` / `seed --dry-run` / `odm.config.yaml`.
- Use the generated `models` map with `createTypedDatabase` and an Admin, Web, or in-memory adapter. See the [API Reference](./api.md) for every exported symbol and runtime requirement.
- Or use the zero-codegen runtime loader: import `{ defineDatabaseFromYaml, loadDatabaseFromFile }` from `@blueheartsworkshop/typed-firestore-odm/yaml` to run YAML models directly without a codegen step.

```ts
import { createAdminAdapter } from '@blueheartsworkshop/typed-firestore-odm/admin';
import { createTypedDatabase } from './db/models.gen';

const db = createTypedDatabase(createAdminAdapter(firestore));
```
