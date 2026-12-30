---
aside: false
---

[English](./playground.md)

# YAML-First 인터랙티브 플레이그라운드

단일 `models.yaml` 정의를 편집하면 브라우저에서 **5종의 프로덕션 아티팩트**(**`models.gen.ts`**, **`odm.d.ts`**, **`firestore.rules`**, **`firestore.indexes.json`**, **`fixtures.gen.ts`**)가 실시간으로 생성됩니다. `@blueheartsworkshop/typed-firestore-odm/codegen` 엔진이 로컬 브라우저에서 직접 실행되며 서버 왕복이 전혀 없습니다.

<YamlPlayground locale="ko" />

## 다음 단계

- **제로-코드젠 정적 타입 (`odm.d.ts`)**: Zod·Valibot 없이 `Register`와 `virtual:typed-firestore-odm/models`를 모듈 보강하는 순수 `.d.ts` 출력(`generateTypesFromYaml` / `--types-only`)을 실시간으로 미리 확인할 수 있습니다.
- **코드젠 없는 런타임 직접 로드**: `@blueheartsworkshop/typed-firestore-odm/yaml`(`defineDatabaseFromYaml` / `loadDatabaseFromFile`)으로 같은 YAML을 Node 런타임에서 바로 실행하거나, 브라우저/Edge에서는 `@blueheartsworkshop/typed-firestore-odm/vite` + `./yaml/runtime`으로 번들할 수 있습니다.
- **5종 아티팩트 CLI 생성**: 터미널에서 `typed-firestore-odm generate --indexes --rules --fixtures`(또는 `--types-only`)로 파일을 생성하고, CI에서는 `typed-firestore-odm validate`, 시딩은 `typed-firestore-odm seed --dry-run`으로 실행하세요.
- `ref(target)`, `$param` 스코프, `hooks`/`transforms`, `seeds`, 멀티파일 `odm.config.yaml` 등 전체 문법은 [YAML-First 가이드](./yaml-codegen.ko.md)에서, 모든 내보내기 심볼은 [API 레퍼런스](./api.ko.md)에서 확인하세요.

```ts
import { createAdminAdapter } from '@blueheartsworkshop/typed-firestore-odm/admin';
import { loadDatabaseFromFile } from '@blueheartsworkshop/typed-firestore-odm/yaml';

const db = loadDatabaseFromFile('./models.yaml', createAdminAdapter(firestore));
```
