---
aside: false
---

[English](./playground.md)

# YAML 코드 생성 플레이그라운드

YAML 모델 정의를 편집하면 생성되는 TypeScript가 실시간으로 갱신됩니다. 이 플레이그라운드는 `@blueheartsworkshop/typed-firestore-odm/codegen`과 정확히 동일한 엔진을 브라우저에서 로컬로 실행하며, 서버 왕복이 전혀 없습니다.

<YamlPlayground locale="ko" />

## 다음 단계

- 전체 YAML 문법은 [YAML 코드 생성](./yaml-codegen.ko.md)에서 확인하고, 터미널에서는 `typed-firestore-odm generate` / `validate` / `seed --dry-run` / `odm.config.yaml`로 실행하세요.
- 생성된 `models` 맵을 Admin, Web, 인메모리 어댑터와 함께 `createTypedDatabase`에 전달하세요. 내보내는 모든 심볼과 런타임 요구 사항은 [API 레퍼런스](./api.ko.md)를 참고하세요.
- 제로코드진 런타임 로더: `@blueheartsworkshop/typed-firestore-odm/yaml`에서 `{ defineDatabaseFromYaml, loadDatabaseFromFile }`를 임포트하여 코드 생성 없이 YAML 모델을 직접 실행하세요.

```ts
import { createAdminAdapter } from '@blueheartsworkshop/typed-firestore-odm/admin';
import { createTypedDatabase } from './db/models.gen';

const db = createTypedDatabase(createAdminAdapter(firestore));
```
