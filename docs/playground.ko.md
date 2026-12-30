---
aside: false
---

[English](./playground.md)

# YAML-First 인터랙티브 플레이그라운드

단일 `models.yaml` 정의를 편집하며 브라우저에서 **10개 탭**을 실시간으로 사용할 수 있습니다. 프로덕션 아티팩트 8종(**`models.gen.ts`**, **`odm.d.ts`**, **`firestore.rules`**, **`firestore.rules.test.ts`**, **`firestore.indexes.json`**, **`schema.json`**, **`openapi.json`**, **`fixtures.gen.ts`**)과 **라이브 샌드박스**, **Schema Diff**입니다. 모두 로컬에서 실행되며 서버 왕복이 전혀 없습니다.

<YamlPlayground locale="ko" />

## 선언형 스위트 프리셋 & 자동 인덱스

- **선언형 스위트 (v1.0) 프리셋**: `roles`, `access`, `transitions`, `optimisticLock`, `derive`, 복합 `key`, `vector(384)`, `ref(...)`, `scopes.nearest`, `seeds`를 한 번에 불러와 모든 생성 아티팩트를 나란히 비교할 수 있습니다.
- **자동 인덱스 토글**: 기본 활성화되어 있으며, `generateIndexesFromYaml()`에 `{ autoIndexes: true }`를 전달해 `scopes`와 `vector` 필드에서 복합 인덱스 및 `vectorConfig` 인덱스를 자동 추론합니다.

## 라이브 샌드박스와 Schema Diff

- **`live-sandbox`**: 작성한 YAML로 인메모리 데이터베이스를 만듭니다. 최상위 모델에서 시드를 불러오거나 문서를 생성·수정·삭제하면 `onSnapshot`이 `added` / `modified` / `removed`를 보고합니다. hook과 transform은 아무 동작도 하지 않는 함수로 대체되며, YAML을 편집하면 데이터베이스를 다시 만듭니다.
- **`schema.diff.md`**: 작성한 YAML을 선택한 프리셋과 비교해 breaking·non-breaking 변경을 표시하고, 가능한 경우 마이그레이션을 제안합니다. [Schema Diff & Migration Planner](./yaml-codegen.ko.md#schema-diff)의 안내에 따라 검토하세요.

## 다음 단계

- **제로-코드젠 정적 타입 (`odm.d.ts`)**: Zod·Valibot 없이 `Register`와 `virtual:typed-firestore-odm/models`를 모듈 보강하는 순수 `.d.ts` 출력(`generateTypesFromYaml` / `--types-only`)을 실시간으로 미리 확인할 수 있습니다.
- **코드젠 없는 런타임 직접 로드**: `@blueheartsworkshop/typed-firestore-odm/yaml`(`defineDatabaseFromYaml` / `loadDatabaseFromFile`)으로 같은 YAML을 Node 런타임에서 바로 실행하거나, 브라우저/Edge에서는 `@blueheartsworkshop/typed-firestore-odm/vite` + `./yaml/runtime`으로 번들할 수 있습니다.
- **8종 아티팩트 CLI 생성**: 터미널에서 `typed-firestore-odm generate --indexes --auto-indexes --rules --rules-test --json-schema --openapi --fixtures`(또는 `--types-only`)로 파일을 생성하고, `typed-firestore-odm doctor`로 설정 진단, CI에서는 `typed-firestore-odm validate`, 시딩은 `typed-firestore-odm seed --dry-run`으로 실행하세요.
- `ref(target)`, `$param` 스코프, `hooks`/`transforms`, `seeds`, 멀티파일 `odm.config.yaml` 등 전체 문법은 [YAML-First 가이드](./yaml-codegen.ko.md)에서, 모든 내보내기 심볼은 [API 레퍼런스](./api.ko.md)에서 확인하세요.

```ts
import { createAdminAdapter } from '@blueheartsworkshop/typed-firestore-odm/admin';
import { loadDatabaseFromFile } from '@blueheartsworkshop/typed-firestore-odm/yaml';

const db = loadDatabaseFromFile('./models.yaml', createAdminAdapter(firestore));
```
