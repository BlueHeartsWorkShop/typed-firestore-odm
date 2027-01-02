[English](./yaml-codegen.md)

# YAML-First 가이드

<GuideDiagram variant="yaml-pipeline" locale="ko" />

선언적 YAML 파일에 Firestore 모델을 한 번만 정의하면, [런타임 로더](#런타임-yaml-직접-로더)로 코드 생성 없이 즉시 실행하거나 타입 안전한 `defineModel` TypeScript, 순수 `.d.ts`(`--types-only`), `firestore.rules`, `firestore.indexes.json`, 테스트 픽스처 5종 아티팩트로 컴파일할 수 있습니다.

관련 문서: [플레이그라운드](./playground.ko.md) · [아키텍처](./architecture.ko.md) · [컨버터](./converters.ko.md) · [스키마와 마이그레이션](./schemas-and-migrations.ko.md) · [API 레퍼런스](./api.ko.md)

::: tip 실행 경로 선택 (공통 파서 및 교차 모델 검증기 공유)
- **경로 A — 런타임 로더 (`@blueheartsworkshop/typed-firestore-odm/yaml`)**: `defineDatabaseFromYaml` / `loadDatabaseFromFile`로 YAML 문자열·파일을 즉시 로드합니다. 각 필드를 네이티브 Standard Schema v1 검증기로 직접 컴파일하므로 **Zod·Valibot이나 빌드 단계가 필요 없습니다**.
  - **정적 타입 선택지**는 [Vite / Rollup 플러그인](#vite-rollup-yaml)과 [Node / CLI 선언 생성](#node-cli-types-only)입니다. 두 방식 모두 런타임 `.ts` 파일 생성 없이 컴파일 타임 타입 검사와 IDE 점 경로 자동완성을 제공합니다.
- **경로 B — 정적 코드 생성 (`typed-firestore-odm generate` / `./codegen`)**: 일반 TypeScript(`models.gen.ts`), `firestore.rules`, `firestore.indexes.json`, `fixtures.gen.ts`를 한 번에 생성합니다. 런타임 `yaml` 의존성 제로, 완전한 IDE 점 경로 자동완성, `--check` CI 드리프트 방지를 제공합니다.
- [인터랙티브 브라우저 플레이그라운드](./playground.ko.md)에서 YAML을 실시간 편집하고 생성된 TypeScript를 바로 확인해 보세요.
:::

## 개요

모델을 직접 작성하면 스키마, 모델 옵션, 그로부터 파생되는 TypeScript 타입 세 가지를 동기화해야 합니다. YAML 코드 생성은 이 정보를 선언적인 파일 하나에 담습니다.

- **간결한 정의.** 필드 하나가 한 줄입니다. 예를 들어 `email: string(email)`, `tags: string[] = []`처럼 씁니다.
- **정적 타입만 사용.** 출력은 `@blueheartsworkshop/typed-firestore-odm`을 import하는 일반 `.ts` 파일입니다. 점 경로 타이핑(`where('profile.age', '>', 18)`, `update({ 'profile.name': ... })`)은 직접 작성한 모델과 똑같이 동작합니다.
- **런타임 파서 없음.** YAML은 빌드 시점에 CLI 또는 프로그래밍 API가 읽습니다. `yaml` 패키지는 codegen 엔트리포인트와 CLI에 번들되므로 애플리케이션이 이를 로드하지 않습니다.
- **검토 가능한 diff.** 생성 파일에는 `Do not edit manually` 헤더가 붙습니다. `--check`를 쓰면 출력이 오래되었을 때 CI가 실패합니다.

생성된 코드는 출발점입니다. YAML로 표현할 수 없는 런타임 동작, 예를 들어 커스텀 쓰기 규칙은 `.extend({ writeFilters })`로 추가합니다([생성된 모델 확장](#생성된-모델-확장)을 참고하세요).

## CLI 빠른 시작

패키지는 `typed-firestore-odm` 바이너리를 제공합니다.

```sh
# 1. 시작용 파일 작성 (기본: models.yaml; 이미 있으면 --force 없이는 실패)
pnpm exec typed-firestore-odm init

# 2. TypeScript 생성 (기본 출력: 입력 파일 옆의 models.gen.ts)
pnpm exec typed-firestore-odm generate models.yaml -o src/db/models.gen.ts

# 런타임 로더용 타입 선언만 생성
pnpm exec typed-firestore-odm generate --types-only

# Zod 대신 Valibot 사용 (기본: zod)
pnpm exec typed-firestore-odm generate models.yaml -o src/db/models.gen.ts --schema valibot

# YAML을 편집할 때마다 다시 생성
pnpm exec typed-firestore-odm generate models.yaml -o src/db/models.gen.ts --watch

# CI: 출력이 없거나 최신이 아니면 종료 코드 1 (아무것도 쓰지 않음)
pnpm exec typed-firestore-odm generate models.yaml -o src/db/models.gen.ts --check

# 색인, 보안 규칙, 테스트 픽스처도 생성
pnpm exec typed-firestore-odm generate models.yaml -o src/db/models.gen.ts --indexes firestore.indexes.json \
  --rules firestore.rules --fixtures src/db/models.fixtures.ts --import-extension .js
```

| 명령 / 옵션 | 의미 |
| --- | --- |
| `init [path] [--config]` | 시작용 YAML 파일을 작성합니다. 기본 경로는 `models.yaml`입니다. `--force`는 기존 파일을 덮어쓰고, `--config`는 `odm.config.yaml`도 작성합니다. |
| `generate [input]` | YAML 파일 또는 디렉터리에서 TypeScript를 생성합니다. `input`이 없으면 `odm.config.yaml`, `models.yaml`, `models.yml` 순서로 탐색합니다. |
| `validate [input]` | 파일을 쓰지 않고 YAML을 검증합니다. |
| `seed [input] [--dry-run] [--mode <set\|create>]` | `createMemoryAdapter()`에서만 YAML [`seeds`](#시드-데이터-seeds)를 검증합니다. 실제 Firestore나 Firestore Emulator에는 쓰지 않습니다. |
| `-o, --out <file>` | 출력 파일. 기본값은 입력 경로의 `.yaml`/`.yml`을 `.gen.ts`로 바꾼 경로입니다. |
| `--types-only` | 런타임 TypeScript 대신 선언을 생성합니다. 기본 출력은 입력 파일과 이름이 같은 `.d.ts` 또는 디렉터리 입력의 경우 `models.d.ts`입니다. `-o` 또는 `typesOut`으로 바꿀 수 있습니다. |
| `--no-register` | 타입 선언 모드에서 `Register` 모듈 보강을 생략합니다. |
| `--schema <library>` | `zod`(기본값) 또는 `valibot`. YAML 파일의 `schema:` 키보다 우선합니다. |
| `--import-extension <extension>` | 생성된 픽스처에서 모델을 import할 때 사용할 확장자입니다. 확장자를 생략하려면 `''`를 사용하고, 확장자를 붙이려면 `'.js'` 또는 `'.ts'`를 사용합니다. |
| `--indexes <file>` | 모델의 [`indexes`](#색인)로 Firestore 색인 파일도 작성합니다. **파일 전체를 덮어씁니다.** `--watch`, `--check`와 함께 쓸 수 있으며 입력 및 TypeScript 출력과 달라야 합니다. |
| `--rules <path>` | 모델의 [`rules`](#rules)를 firestore.rules 파일로 작성합니다. **파일 전체를 덮어씁니다.** `--watch`, `--check`와 함께 쓸 수 있으며 입력 및 TypeScript 출력과 달라야 합니다. |
| `--fixtures <path>` | 모델에서 TypeScript 테스트 픽스처 팩토리를 함께 생성합니다. `--watch`, `--check`와 함께 쓸 수 있으며 입력 및 다른 출력 경로와 달라야 합니다. |
| `--watch` | 입력이 바뀌면 다시 생성합니다. 계속 실행되며, YAML 오류는 출력되고 감시는 계속됩니다. |
| `--check` | 출력이 없거나 새로 생성될 내용과 다르면 종료 코드 1로 끝납니다. `--watch`와 함께 쓸 수 없습니다. |
| `-h, --help`, `-v, --version` | 도움말과 버전. |

출력 파일은 내용이 바뀔 때만 다시 씁니다. 따라서 `generate`를 반복 실행해도 불필요하게 파일이 갱신되지 않습니다.

## 런타임 YAML 직접 로더

`@blueheartsworkshop/typed-firestore-odm/yaml`에서 import하면 **코드 생성 단계 없이** YAML을 바로 실행할 수 있습니다. 이 엔트리포인트는 `yaml`을 번들하고 각 필드를 네이티브 [Standard Schema v1](https://standardschema.dev/) 검증기로 컴파일하므로 Zod도 Valibot도 필요 없습니다. 다음 두 가지 기본 설정으로 런타임 `.ts` 파일을 생성하지 않고도 모델, 읽기·쓰기 데이터, 중첩 필드에 대한 컴파일 타임 타입 검사와 점 경로 자동완성을 사용할 수 있습니다.

### Vite / Rollup {#vite-rollup-yaml}

`vite.config.ts`의 `plugins`에 `typedFirestoreYaml()`을 추가합니다. Rollup에서도 `plugins`에 같은 함수를 추가합니다.

```ts
import { defineConfig } from 'vite';
import { typedFirestoreYaml } from '@blueheartsworkshop/typed-firestore-odm/vite';

export default defineConfig({
  plugins: [typedFirestoreYaml()],
});
```

플러그인은 `odm.config.yaml`(또는 `odm.config.yml`), `models.yaml`, `models.yml`, `./models`를 순서대로 자동 탐색합니다. 빌드나 개발 서버 시작 시 `models.d.ts`를 생성하고 스키마가 바뀌면 갱신합니다. YAML 파일명이 다르면 기본 선언 파일명도 그에 맞춰 바뀝니다. 단일 파일을 입력으로 쓸 때는 다음과 같이 직접 import할 수 있습니다.

```ts
import { createTypedDatabase, models } from './models.yaml';
```

디렉터리 입력을 포함한 모든 구성에서 가상 모듈을 사용할 수 있습니다.

```ts
import { createTypedDatabase, models } from 'virtual:typed-firestore-odm/models';
```

플러그인은 빌드 시점에 YAML을 파싱하고, 애플리케이션에서는 `@blueheartsworkshop/typed-firestore-odm/yaml/runtime`으로 모델을 구성합니다. 브라우저와 Edge에서도 동작하며, 런타임 번들에서 YAML 파서가 차지하는 용량은 0 KB이며 `node:fs` 의존성도 없습니다. 한 TypeScript 프로젝트에 서로 다른 스키마가 있다면(예를 들어 모노레포), `typedFirestoreYaml({ register: false })`로 프로젝트 전역 `Register` 보강을 끌 수 있습니다. YAML과 가상 모듈의 import 타입은 그대로 제공됩니다.

### Node / CLI `--types-only` {#node-cli-types-only}

Node에서 YAML을 직접 로드하려면 `package.json`의 `prepare` 스크립트 등에 `typed-firestore-odm generate --types-only`를 추가하거나, 개발 중에 `--watch`를 붙여 실행하세요. 기본 구성에서는 `models.d.ts`만 생성하며, 런타임 `.gen.ts` 파일이나 Zod·Valibot이 필요하지 않습니다. [`odm.config.yaml`](#다중-yaml-분할과-odmconfigyaml)에서 `typesOnly: true`로 선언 모드를 기본값으로 지정하고, `typesOut`으로 선언 파일 경로를 지정할 수 있습니다.

생성된 선언이 호출 코드와 같은 TypeScript 프로젝트에 포함되면, 자동 `Register` 모듈 보강으로 `loadDatabaseFromFile`, `defineDatabaseFromYaml`, `buildModelsFromYaml`에 스키마 타입이 적용됩니다. 이 기본 타입은 전달한 파일 경로나 YAML 텍스트와 무관하므로, 호출 시 선언을 생성한 스키마와 일치하는 입력을 사용하세요. 모노레포 등에서 한 TypeScript 프로젝트가 여러 스키마를 사용한다면 `--no-register`로 보강을 생략하고 각 선언에서 내보내는 `GeneratedModels`를 해당 로더 호출의 타입 인자로 전달하세요.

```ts
import { createMemoryAdapter } from '@blueheartsworkshop/typed-firestore-odm';
import {
  buildModelsFromYaml,
  defineDatabaseFromYaml,
  loadDatabaseFromFile,
  seedDatabase,
} from '@blueheartsworkshop/typed-firestore-odm/yaml';

const adapter = createMemoryAdapter();

// YAML 텍스트에서
const db = defineDatabaseFromYaml(yamlText, adapter);

// 파일, 디렉터리 또는 odm.config.yaml 기반 다중 파일 구성에서
const db2 = loadDatabaseFromFile('./models.yaml', adapter);

// 모델만 생성 (createDatabase와 함께 쓰거나 여러 어댑터에서 공유)
const models = buildModelsFromYaml(yamlText);

await db.collections.users.create({ name: 'Ada', email: 'ada@example.com' }, 'ada');
const ada = await db.collections.users.doc('ada').getOrThrow();
```

| Export | 용도 |
| --- | --- |
| `defineDatabaseFromYaml(source, adapter, options?)` | YAML 텍스트(또는 `ModelsConfig`)를 파싱해 `adapter`에 연결된 `createDatabase` 데이터베이스를 반환합니다. 컬렉션은 `db.collections.<name>`에 있습니다. |
| `loadDatabaseFromFile(path, adapter, options?)` | 같은 동작이며 YAML 파일 또는 모델 디렉터리를 읽습니다. |
| `buildModelsFromYaml(source, options?)` | 어댑터 연결 없이 모델 맵만 생성합니다. |
| `seedDatabase(source, adapter, { mode })` | YAML [`seeds`](#시드-데이터-seeds)를 기록합니다. `source`는 YAML 텍스트 또는 파싱된 `ModelsConfig`입니다(파일은 `loadModels('./models.yaml').config`를 전달). |
| `loadModels(pathOrDir)` | YAML 파일을 읽어 병합(`include` 처리)하고 파싱된 `ModelsConfig`를 반환합니다. |
| `loadOdmConfig(pathOrDir?)` | [`odm.config.yaml`](#다중-yaml-분할과-odmconfigyaml)을 찾아 읽습니다. |

선택 인자 `options`(`{ hooks, transforms }`)로 이름 기반 [hook과 transform](#hook과-transform-레지스트리)을 바인딩합니다.

## 다중 YAML 분할과 `odm.config.yaml`

큰 스키마는 `include`로 여러 파일에 나누거나, 로더에 디렉터리를 지정할 수 있습니다.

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

const { config, files } = loadModels('./models'); // 디렉터리의 모든 .yaml/.yml 또는 단일 진입 파일
```

포함되는 각 파일은 기본 모델 맵이거나 래퍼 객체(`models`, `types`, `seeds`, `schema`, `packageName`, `include`)입니다. 파일 간에 모델, 타입, 시드 키가 중복되면 오류입니다.

`odm.config.yaml`은 입력과 생성 출력을 묶어 `generate`, `validate`, `seed`를 인자 없이 실행하게 해 줍니다. 현재 디렉터리에서 자동 탐색됩니다(`odm.config.yml`도 가능).

```yaml
# odm.config.yaml
schema: ./models            # YAML 파일 또는 모델 디렉터리 (이 파일 기준 상대 경로)
out: src/db/models.gen.ts
schemaLibrary: zod          # zod | valibot
indexes: firestore.indexes.json
rules: firestore.rules
fixtures: src/db/models.fixtures.ts
importExtension: ''         # 생성된 상대 import의 확장자: '' | '.js' | '.ts'
```

`schema`만 필수입니다. `pnpm exec typed-firestore-odm init --config`로 시작용 `odm.config.yaml`을 만들 수 있습니다.

타입 선언만 생성하는 구성에서는 `typesOnly: true`와 선택 키 `typesOut: src/db/models.d.ts`를 사용하세요. 이 모드에서는 `typesOut`이 `out`을 대신하고 `fixtures`는 생략해야 합니다.

## CLI 레퍼런스

| 명령 | 의미 |
| --- | --- |
| `init [path] [--config] [--force]` | 시작용 `models.yaml`을 작성합니다. `--config`를 쓰면 `odm.config.yaml`도 작성합니다. |
| `generate [input]` | TypeScript(및 색인, 규칙, 픽스처)를 생성합니다. `input`이 없으면 `odm.config.yaml`, `models.yaml`, `models.yml` 순서로 탐색합니다. 사용할 수 있는 옵션은 `-o`, `--schema`, `--types-only`, `--no-register`, `--import-extension`, `--indexes`, `--auto-indexes`, `--rules`, `--rules-test`, `--json-schema`, `--openapi`, `--fixtures`, `--watch`, `--check`입니다. |
| `validate [input]` | 파일을 쓰지 않고 YAML(`include` 포함)을 파싱·검증합니다. 오류 시 종료 코드 1. |
| `seed [input] [--dry-run] [--mode <set\|create>]` | `createMemoryAdapter()`에서만 시드를 검증합니다. 실제 Firestore나 Firestore Emulator에는 쓰지 않습니다. 기본 모드는 `set`입니다. `--dry-run`을 사용하면 CLI가 검증한 문서 수와 컬렉션 수를 출력합니다. |
| `diff <before> <after> [--json\|--markdown] [--fail-on-breaking] [--suggest-migrations]` | 두 모델 파일 또는 디렉터리를 비교합니다. [Schema Diff & Migration Planner](#schema-diff)를 참고하세요. |

## YAML 문법 레퍼런스

### 파일 형태

파일은 모델 맵만 있는 형태이거나, 선택적 설정을 담은 래퍼 객체 형태입니다.

```yaml
# 기본 형태: 최상위 키가 모두 모델
users:
  fields:
    email: string(email)
```

```yaml
# 래퍼 형태: 파일 단위 옵션이 필요할 때 사용
schema: zod              # zod | valibot (선택)
packageName: '@acme/db'  # 생성 코드의 import 경로 (선택)
types:                   # 재사용 필드 타입 (선택)
  Money: int
models:
  users:
    fields:
      email: string(email)
```

래퍼 형태에서는 루트 키로 `schema`, `packageName`, `types`, `models`, `include`, `seeds`를 지원합니다. `include`를 사용하려면 파일에서 로드해야 합니다. 기본 형태에서 `types`는 모델 이름으로 읽힙니다. 모델은 최소 하나 있어야 합니다.

### 재사용 타입

`types:`에는 모델에서 재사용할 필드 정의에 이름을 붙입니다. 필드로 쓸 수 있는 것은 무엇이든 정의할 수 있습니다(축약 문자열, 확장 정의, 중첩 객체).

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

- 축약 문법에서 내장 타입처럼 씁니다: `Address?`, `Address[]`, `Address | null`, `record(Address)`, `Email = "a@example.com"`(기본값은 타입과 맞아야 합니다).
- 확장 형태의 `type: <이름>`은 `optional`, `nullable`, `default`, `immutable`, `ignoreOnUpdate`, `validateOnUpdate`, `readOnly`, `writeOnly`, `createOnly`, `index`, `ttl`을 받습니다. `max` 같은 타입별 키는 정의 쪽에 둡니다.
- 타입끼리는 순서에 상관없이 참조할 수 있습니다. 순환 참조는 `types.A: circular type reference: A -> B -> A`처럼 경로를 보여 주는 오류가 됩니다.
- 이름은 식별자여야 하며 내장 타입 이름이나 `null`은 쓸 수 없습니다. 사용하지 않는 타입도 검증합니다.
- 생성 코드는 타입을 인라인으로 펼치며, 별도의 TypeScript 타입을 내보내지 않습니다.

### 모델 키

맵의 키가 모델 이름입니다. `name`을 지정하지 않으면 이 키가 Firestore 컬렉션 ID가 됩니다.

| 키 | 타입 | 의미 |
| --- | --- | --- |
| `name` | string | Firestore 컬렉션 ID. 기본값은 맵 키입니다. 비어 있으면 안 되고 `/`를 포함하면 안 됩니다. |
| `fields` | map | 필드 정의. 선택 사항입니다(필드가 없는 모델도 허용됩니다). |
| `archive` / `archiveCollectionName` | string | 보관된 문서를 담을 컬렉션 이름. 둘 중 아무 키나 쓸 수 있으며, 둘 다 있으면 `archiveCollectionName`이 우선합니다. |
| `injectId` | boolean | 읽을 때 문서 ID를 `id`로 주입합니다. 기본값은 활성화입니다. [`id` 필드](#id-필드)를 참고하세요. |
| `immutableFields` | string[] | 생성 후 바꿀 수 없는 필드 경로. |
| `ignoreAttributesAtUpdate` | string[] | 업데이트 페이로드에서 조용히 제거되는 필드 경로. |
| `parentalIdField` | string 또는 `false` | 서브컬렉션에서 부모 문서 ID를 저장할 필드 이름. `false`면 비활성화합니다. |
| `validateOnGet` | boolean | 읽을 때 문서를 검증합니다. |
| `validateOnWrite` | boolean | 쓸 때 문서를 검증합니다. |
| `timestamps` | boolean 또는 map | 타임스탬프 처리. `true`/`false`로 켜고 끄거나, map 형태로 `enabled`, `createdAtField`, `updatedAtField`, `archivedAtField`를 설정합니다. |
| `validateOnUpdate` | boolean / strict | 변경 경로 검증 스키마 생성. |
| `unknownUpdatePath` | allow / strip / error | 검증기와 일치하지 않는 변경 경로 처리 정책. |
| `scopes` | map | 이름을 붙인 정적 쿼리 제약. |
| `schemaVersion` | integer | 전체 쓰기와 변환 읽기에 기록할 현재 버전. |
| `versionField` | string | 버전 필드 이름. 기본값은 `schemaVersion`. |
| `migrations` | list | 순서대로 적용할 마이그레이션 단계. |
| `softDelete` | boolean / map | 지정한 필드로 원본 문서에 소프트 삭제 표시. |
| `hooks` | map | 라이프사이클 훅 이름을 핸들러 이름 목록에 매핑합니다. [Hook과 transform 레지스트리](#hook과-transform-레지스트리)를 참고하세요. |
| `transforms` | map | 변환 단계를 핸들러 이름 목록에 매핑합니다. [Hook과 transform 레지스트리](#hook과-transform-레지스트리)를 참고하세요. |
| `seeds` | list | 이 모델의 시드 항목입니다. [시드 데이터](#시드-데이터-seeds)를 참고하세요. |
| `rules` | map | `--rules` 생성에 쓰이는 접근 조건. |
| `subcollections` | 모델 맵 | 중첩 모델. [서브컬렉션](#서브컬렉션)을 참고하세요. |
| `indexes` | list | 복합 색인 정의. [색인](#색인)을 참고하세요. |

알 수 없는 키는 오류입니다. 예를 들어 `unknown option "fooBar"`가 `models.users.fooBar`처럼 경로와 함께 보고됩니다.

```yaml
models:
  users:
    name: accounts                  # 컬렉션은 "accounts"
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

### 필드 축약 문법

문자열로 쓴 필드는 타입 식이며, 뒤에 기본값을 붙일 수 있습니다.

```text
<타입>[?] [| null] [= <기본값>]
```

| 축약 표기 | 생성되는 타입 |
| --- | --- |
| `string` | `string` |
| `string(email)` | 이메일 형식으로 검증되는 `string` (`email`, `url`, `uuid`) |
| `number` | `number`(유한 값) |
| `int` | 정수 `number` |
| `boolean` | `boolean` |
| `date` | `Date` |
| `timestamp` | Firestore `Timestamp` 또는 `Date` (`dateOrTimestampSchema`) |
| `unknown` | `unknown` |
| `ref(users)` | `users` 모델을 참조하는 비어 있지 않은 `string` |
| `enum(admin, member)` | 문자열 리터럴의 유니온 |
| `record(string)` | `Record<string, string>` (`record(...)` 안에는 어떤 값 타입이든 쓸 수 있습니다) |
| `string[]` | `string` 배열 (배열은 중첩됩니다: `int[][]`) |
| `string?` | 선택 필드 |
| `string \| null` | null 허용 필드 |
| `string = "x"` | 기본값 `"x"` |

수식어는 함께 쓸 수 있습니다. `?`와 `| null`은 타입 뒤에서 순서에 상관없이 올 수 있고, `[]`는 바로 앞의 타입에 적용됩니다.

```yaml
fields:
  nickname: string | null           # string 또는 null
  bio: string?                      # 없을 수 있음
  deletedNote: string | null?       # null 허용이면서 선택
  tags: string[] = []               # 배열, 기본값 []
  role: enum(admin, member) = member
  score: int = 0
  locale: string = "en-US"          # 따옴표 기본값
  flag: boolean = true
  count: number = 1.5
  settings: record(boolean)         # 문자열 키, boolean 값 맵
  note: unknown
```

기본값은 리터럴로 해석되며 필드 타입과 맞아야 합니다. 맞지 않으면 파일이 `default ... does not match type "..."` 오류로 실패합니다.

- 단순 단어와 숫자(`member`, `0`, `1.5`, `-2`, `true`, `false`)와 따옴표 문자열(`"x"`, `'x'`)을 허용합니다.
- `null`은 필드가 null 허용일 때만 허용합니다.
- 배열 필드의 빈 배열 기본값은 `[]`로 씁니다.
- `string = 1`과 `enum(true, false) = true`는 각각 문자열 `"1"`, `"true"`가 됩니다. `string`과 `enum` 필드는 항상 리터럴 텍스트를 그대로 유지하기 때문입니다.
- `date`와 `timestamp`는 리터럴 형태가 없으므로 기본값을 가질 수 없습니다.

enum 값은 비어 있지 않은 고유한 스칼라 목록이어야 합니다. 쉼표나 괄호가 들어간 값은 따옴표로 감쌉니다: `enum("a, b", c)`.

### 확장 필드 문법

범위 지정이나 객체처럼 축약 문법으로 부족할 때 확장 형태를 씁니다.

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

`type`별로 허용되는 키는 다음과 같습니다.

| `type` | 추가 키 |
| --- | --- |
| `string` | `format`(`email`, `url`, `uuid`), `min`, `max` (길이), `trim`, `lowercase`, `uppercase` (boolean), `pattern` (`RegExp` 소스) |
| `number`, `int` | `min`, `max` (값) |
| `boolean`, `date`, `timestamp`, `unknown` | 없음 |
| `enum` | `values` (필수) |
| `ref` | `target` (필수, 점 표기법으로 지정한 모델 경로) |
| `array` | `item` (필수, 모든 필드 정의 가능), `min`, `max` (길이) |
| `record` | `value` (필수, 모든 필드 정의 가능) |
| `object` | `fields` (필수) |
| `union` | `discriminator`, `variants` (둘 다 필수) |

모든 확장 필드의 공통 옵션은 `optional`, `nullable`, `default`, `immutable`, `ignoreOnUpdate`, `validateOnUpdate`, `readOnly`, `writeOnly`, `createOnly`, `index`, `ttl`입니다. `min`은 `max`보다 클 수 없습니다.

### 문자열 제약

```yaml
fields:
  handle:
    type: string
    trim: true
    lowercase: true
    min: 3
    pattern: '^[a-z0-9_]+$'   # 슬래시와 플래그 없이
```

`trim`과 `lowercase` / `uppercase`가 먼저 실행되므로 `format`, `min`, `max`, `pattern`은 정규화된 값을 검사합니다. 잘못된 `pattern`은 생성 오류입니다. 정규화는 스키마 검증 중에 실행됩니다. 부분 쓰기에서도 일치하는 `fieldSchemas` 항목이 있으면 적용됩니다.

### `immutable`과 `ignoreOnUpdate`

`immutableFields` / `ignoreAttributesAtUpdate`에 경로를 나열하는 대신 필드에 직접 표시합니다.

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
        ignoreOnUpdate: true     # 경로: profile.score
```

- 표시는 점 경로로 수집해 모델 수준 목록과 중복 없이 합칩니다. 두 목록의 필드는 모두 `set` / `update` 페이로드에서 제거됩니다.
- `object` 필드와 `union` variant 안의 표시는 수집합니다. 배열 원소와 record 값 안의 표시는 정적 경로가 없으므로 무시합니다.
- **`createdAt` 보호 유지:** `immutableFields`를 선언하면 라이브러리 기본값(`['createdAt']`)을 대체합니다. 인라인 `immutable`만 쓰고 타임스탬프가 켜져 있으면 생성기가 `createdAt` 필드(또는 지정한 `createdAtField`)를 자동으로 추가합니다. `immutableFields`를 직접 작성할 때는 직접 포함하세요.

### 판별 유니온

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

각 variant는 필드 맵이며, 판별자는 variant 이름의 리터럴로 추가됩니다. 출력은 Zod이면 `z.discriminatedUnion('method', [...])`, Valibot이면 `v.variant('method', [...])`입니다. variant는 최소 하나 있어야 하고 판별자를 다시 선언할 수 없습니다. 축약 문법은 없으며, 재사용하려면 `types:`에 정의하세요.

### 중첩 객체

확장 객체는 `type: object`와 `fields`를 씁니다.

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

`type` 키가 없는 맵은 객체의 축약 표기입니다. 키가 필드 이름이 됩니다.

```yaml
fields:
  profile:
    displayName: string
    address:
      city: string
      zip: string?
```

두 형태는 같은 객체 타입을 만듭니다. `profile.address.city` 같은 점 경로는 쿼리와 업데이트에서 타입이 지정됩니다.

**`type`이라는 이름의 필드를 조심하세요.** 중첩 맵에 값이 문자열인 `type` 키가 있으면 파서는 이를 타입 키워드로 읽습니다. `type`이라는 필드를 중첩하려면 명시적인 `object` 형태를 쓰세요.

```yaml
fields:
  metadata:
    type: object
    fields:
      type: string
```

### `validateOnUpdate`

`update()`와 merge `set()`의 변경 경로 검증을 옵트인합니다. 생성기는 모델에 대해 `fieldSchemas`(`--schema`에 맞춰 Zod 또는 Valibot)를 출력합니다.

```yaml
users:
  validateOnUpdate: strict      # true | 'strict'
  fields:
    email: string(email)
    profile:
      visits: { type: int, min: 0 }
      draft: { type: string, validateOnUpdate: false }   # 제외
    scores: record(number)
```

| 수준 | 값 | 효과 |
| --- | --- | --- |
| 모델 | `true` | 검증 대상 경로가 있으면 `fieldSchemas`를 출력합니다. |
| 모델 | `'strict'` | 위와 같고 `unknownUpdatePath: 'error'`도 출력합니다. 항목이 없는 경로를 건드리는 업데이트는 `SchemaValidationError`를 던집니다. |
| 필드 | `false` | 해당 필드와 하위 전체를 `fieldSchemas`에서 제외합니다(`immutable` / `ignoreOnUpdate` 필드는 자동 제외). `'strict'`에서는 그 경로가 알 수 없는 경로로 거부됩니다. |
| 필드 | `true` | 모델에 `validateOnUpdate`가 없을 때 해당 필드만 포함합니다. |

참고:

- 중첩 객체는 점 경로(`profile.visits`), 레코드 필드는 와일드카드 경로(`scores.*`)로 출력되며 판별 유니온은 통째로 유지됩니다.
- 서브컬렉션은 별도 모델이므로 각 서브컬렉션의 `validateOnUpdate`가 해당 생성 모델에 출력됩니다.
- 정책을 생략하면 `strict`는 `unknownUpdatePath: 'error'`를 생성하고 `true`는 기본값 `'allow'`를 사용합니다.

### 독립 옵션 `unknownUpdatePath`

`validateOnUpdate`와 별도로 `allow`(기본값), `strip`, `error`를 지정할 수 있습니다. 검증기가 없는 변경 경로를 각각 통과시키거나 제거하거나 `SchemaValidationError`로 거부합니다. `mergeFields`를 지정한 쓰기에서는 `strip`이 마스크에 명시된 경로를 유지합니다. `validateOnWrite: false`는 변경 경로 검증을 건너뜁니다.

```yaml
users:
  unknownUpdatePath: error
  fields:
    email: { type: string, format: email, validateOnUpdate: true }
```

이 예제는 `email`을 검증하고 다른 변경 경로를 거부합니다. 필드 검증기가 없어도 `strip`과 `error`는 정책을 활성화할 `fieldSchemas: {}`를 생성합니다. `validateOnUpdate: strict`는 `error`를 적용하며 충돌하는 설정을 거부합니다.

### 필드 접근 수식어

| 확장 필드 옵션 | `get` | `create` | `set` |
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

세 수식어는 한 필드에 하나만 사용할 수 있습니다. 코드젠은 전체 `base` 스키마와 별도로 단계별 스키마를 생성합니다. 정적 경로가 있는 `createOnly` 필드는 `immutableFields`에 추가되어 부분 쓰기에서 제거됩니다. `readOnly` 필드에 같은 보호가 필요하면 `immutable: true`도 선언하세요. 읽기에서 필드를 제거하는 작업은 스키마 검증 중에 수행되므로 원시 읽기나 검증을 끈 읽기에서는 `writeOnly` 필드도 노출될 수 있습니다. 접근 제어에는 Firestore Security Rules와 문서 분리를 사용하세요.

### 서브컬렉션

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

생성되는 이름은 경로에서 만들어집니다. `users` → `Users`, `users.posts` → `UsersPosts`, `users.posts.comments` → `UsersPostsComments`. 하이픈이 있는 키는 PascalCase로 바뀝니다(`user-posts` → `UserPosts`). 두 생성 이름이 충돌하면 생성이 실패합니다.

### 색인

`indexes`는 복합 색인을 모델 옆에 선언합니다. TypeScript 출력은 바뀌지 않습니다.

```yaml
models:
  users:
    fields:
      role: string
      age: int
      tags: string[]
    indexes:
      - [role, age desc]                      # 축약형, COLLECTION 범위
      - fields: [tags array, age]
        queryScope: COLLECTION_GROUP
```

필드는 `"<fieldPath> [asc|desc|array]"` 형식입니다(기본 `asc`, `array`는 array-contains). `queryScope`는 `COLLECTION`(기본) 또는 `COLLECTION_GROUP`입니다. collection group은 모델의 컬렉션 ID이며, 서브컬렉션도 포함하고 동일한 항목은 중복 제거합니다. 필드 경로가 `fields`에 있는지는 검사하지 않습니다. 단일 필드는 Firestore가 자동으로 색인하므로 여기에는 복합 색인을 적으세요.

```sh
pnpm exec typed-firestore-odm generate models.yaml --indexes firestore.indexes.json
```

CLI는 생성한 복합 색인과 필드 재정의로 대상 파일을 덮어씁니다. 관리할 항목은 YAML에 모두 선언하세요.

### 단일 필드 색인 재정의와 TTL

```yaml
sessions:
  fields:
    payload: { type: string, index: false }
    expiresAt: { type: timestamp, ttl: true, index: false }
```

`index: false`는 `fieldOverrides` 항목에 `indexes: []`를 생성합니다. `ttl: true`는 `date` 또는 `timestamp` 필드에 TTL 정책을 생성합니다. TTL만 설정하면 컬렉션 범위의 기본 오름차순, 내림차순, 배열 색인이 생성됩니다. 두 옵션을 함께 쓰면 TTL을 설정하고 단일 필드 색인에서 제외합니다. 재정의에는 컬렉션 ID와 정적 점 경로를 사용합니다. 배열 원소와 레코드 값에는 이 옵션을 지정할 수 없습니다.

### 정적 스코프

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

`where`에는 일치시킬 값이나 `eq`, `ne`, `lt`, `lte`, `gt`, `gte`, `in`, `notIn`, `arrayContains`, `arrayContainsAny` 연산자 맵을 사용합니다. `orderBy`에는 `{ age: asc }`처럼 필드와 방향을 짝지은 맵도 쓸 수 있습니다. `select`는 비어 있지 않은 경로 목록이며, `limit`과 `limitToLast`는 양의 정수입니다.

스코프 이름은 YAML에 적은 그대로 사용합니다. 코드젠은 새 쿼리에 정적 `QuerySpec`을 적용하는 콜백을 생성합니다. 컬렉션이나 컬렉션 그룹에서 스코프를 호출하고 일반 쿼리 빌더를 이어서 사용하세요.

```ts
import { usersModel } from './models.gen';

const users = usersModel.collection(adapter);
await users.scopes.adultMembers().get();
```

### 선언형 마이그레이션과 소프트 삭제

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

마이그레이션 대상 버전은 양의 정수여야 하며 오름차순으로 선언해야 합니다. `schemaVersion`을 지정했다면 대상 버전은 그 이하여야 합니다. 연산은 `rename`, `copy`, `default`, `coerce`, `drop`을 지원합니다. 변환 읽기는 대기 중인 단계를 메모리에서 적용하며, 생성과 전체 `set`에는 설정한 버전이 기록됩니다.

`softDelete: true`는 `deletedAt`을 사용하며 맵 형태는 `field`와 `enabled`를 받습니다. `doc.softDelete()`와 `doc.restore()`로 상태를 바꾸고 `scopes.active()`와 `scopes.trashed()`로 조회합니다. 검증된 읽기 결과에 메타데이터가 필요하면 읽기 스키마에 선언하세요. [스키마 및 마이그레이션](./schemas-and-migrations.ko.md) 참고.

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

Firestore Rules 표현식을 사용합니다. `read`의 기본값은 `false`입니다. `create`, `update`, `delete`를 생략하면 `write`를 사용하고, 이 값도 없으면 `false`를 적용합니다. `rules`가 없는 모델의 match는 모든 접근을 거부합니다. 생성과 업데이트 조건에는 저장 형태 검증기가 추가되며, 업데이트에서는 불변 경로와 `createOnly` 경로도 보호합니다. 검증기는 자동 관리 메타데이터를 고려하며, 목록과 레코드는 컨테이너 단위로 검사합니다. Firestore 패턴에는 RE2 문법을 사용합니다.

### 테스트 픽스처 생성

모델 키가 `users`라면 `--fixtures`는 `createUsersFixture(overrides?)`와 `createUsersCreateInputFixture(overrides?)`를 생성합니다. 팩토리는 각각 get과 create 단계에 대응하며 얕은 덮어쓰기를 지원합니다. CLI는 TypeScript 출력 경로에 맞춰 픽스처의 타입 import 경로를 계산합니다. 예제는 [테스팅](./testing.ko.md)을 참고하세요.

### `id` 필드

`id`는 예약된 이름입니다. `injectId`가 `false`가 아니면 문서 ID가 읽기 결과에 `id`로 주입되고, 쓰기 시에는 검증 전에 제거됩니다. 그래서 파서는 직접 선언한 `id` 필드를 거부합니다.

```yaml
models:
  users:
    fields:
      id: string   # 오류: "id"는 자동으로 주입됩니다. 제거하거나 injectId: false로 설정하세요
```

직접 `id` 필드를 유지하려면 주입을 끕니다.

```yaml
models:
  codes:
    injectId: false
    fields:
      id: string   # 허용: 다른 필드처럼 저장되고 읽힙니다
```

### 관계 (`ref`)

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
      authorId: ref(users)             # users 문서 참조
      postId: ref(users.posts)         # 서브컬렉션 모델 참조
      reviewerId: { type: ref, target: users, optional: true }
```

`ref(target)`은 점 경로(`users`, `users.posts`)로 모델을 지정합니다. 확장 형태는 `optional`, `nullable` 같은 일반 수식어를 받습니다. 알 수 없는 대상은 필드 경로와 함께 검증 오류가 됩니다.

### 매개변수 scope (`$param`)

`where` 값, `limit`, `limitToLast`에 `$name` 자리표시자를 쓰면 scope가 함수가 됩니다. 매개변수 이름은 자동 수집되며, 순서를 고정하거나 문서화하려면 `params`를 선언하세요.

```yaml
users:
  fields: { role: string, age: int }
  scopes:
    byRole:
      where: { role: $role, age: { gte: $minAge } }
      limit: $max
      params: [role, minAge, max]    # 선택 사항. 생략하면 발견된 자리표시자 사용
```

```ts
await users.scopes.byRole({ role: 'member', minAge: 18, max: 20 }).get();
```

런타임 로더와 생성 코드는 같은 호출 형태를 제공합니다. 정적 scope는 인자 없이 호출합니다.

### Hook과 transform 레지스트리

YAML에는 핸들러 **이름**만 나열하고, 함수는 런타임에 바인딩합니다.

```yaml
users:
  fields: { email: string }
  hooks:
    beforeCreate: [audit]
    beforeUpdate: [touch]
  transforms:
    write: [lowercaseEmail]
```

Hook 이름: `beforeCreate`, `afterCreate`, `beforeSet`, `afterSet`, `beforeUpdate`, `afterUpdate`, `beforeDelete`, `afterDelete`, `beforeArchive`, `afterArchive`. **런타임 로더**는 동기 파이프라인 hook인 `beforeCreate`, `beforeSet`, `beforeUpdate`만 실행하며, 그 외 hook 이름은 조용히 무시하지 않고 시작 시 `YamlModelError`를 던집니다. Transform 단계: `read`, `write`, `create`, `set`, `update`. 모든 hook·transform 핸들러는 동기 함수여야 하며, Promise를 반환하면 `YamlModelError`가 발생합니다.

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

레지스트리에 없는 이름은 모델을 만들 때 실패합니다.

### 시드 데이터 (`seeds`)

시드는 모델별 또는 파일 루트(모델 키 기준)에 선언할 수 있습니다. 항목은 선택적 `id`, `data` 맵, 중첩 `subcollections`로 구성됩니다.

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
seeds:                      # 루트 형태: 모델 키 기준
  users:
    - id: grace
      data: { name: Grace }
```

```ts
import { createAdminAdapter } from '@blueheartsworkshop/typed-firestore-odm/admin';
import { loadModels, seedDatabase } from '@blueheartsworkshop/typed-firestore-odm/yaml';

const { config } = loadModels('./models.yaml'); // 또는 YAML 텍스트를 직접 전달
await seedDatabase(config, createAdminAdapter(db)); // 멱등 upsert (기본 모드: 'set')
// await seedDatabase(config, createAdminAdapter(db), { mode: 'create' }); // 문서가 이미 있으면 실패
```

`typed-firestore-odm seed`는 `--dry-run` 사용 여부와 관계없이 매번 새 `createMemoryAdapter()`에서 시드를 검증합니다. 실제 Firestore나 Firestore Emulator에는 쓰지 않습니다. `--mode <set|create>`로 메모리에서 실행할 쓰기 모드를 선택할 수 있습니다. 실제 Firestore 또는 Firestore Emulator에 시드 데이터를 쓰려면 해당 대상에 연결된 Firestore 인스턴스로 `seedDatabase(config, createAdminAdapter(db))`를 호출하세요.

```sh
# 기본 set 모드로 메모리에서 시드 검증
pnpm exec typed-firestore-odm seed models.yaml --mode set

# create 모드로 메모리에서 시드 검증
pnpm exec typed-firestore-odm seed models.yaml --dry-run --mode create
```

시드 값은 모델 스키마로 검증됩니다. `id`가 없는 항목은 ID가 자동 생성됩니다.

## 생성 결과

`users` 모델에 대해 생성기는 다음을 내보냅니다.

| 내보내기 | 용도 |
| --- | --- |
| `usersSchema` | 문서 필드용 Zod 또는 Valibot 객체 스키마. |
| `usersModel` | 컬렉션 이름, 스키마, 옵션을 담은 `defineModel({...})`. |
| `Users` | 읽기 타입(`ModelGetData`). `injectId: false`가 아니면 `id`를 포함합니다. |
| `UsersCreateInput` | `create`의 입력 타입. |
| `UsersUpdateInput` | `update`의 입력 타입. |
| `models` | 모든 최상위 모델의 맵. `createDatabase`에 사용합니다. |
| `createTypedDatabase(adapter)` | `createDatabase(adapter, models)`의 단축 함수. |

다른 모델과 똑같이 사용합니다.

```ts
import { createAdminAdapter } from '@blueheartsworkshop/typed-firestore-odm/admin';
import { createTypedDatabase } from './db/models.gen';

const db = createTypedDatabase(createAdminAdapter(firestore));

const userDoc = await db.collections.users.create({ email: 'a@example.com' });
const posts = await userDoc.subcollection('posts').getAll();
```

런타임 요구 사항은 스키마 라이브러리에 따라 다릅니다. Zod 출력은 `zod`가, Valibot 출력은 `valibot`이 필요합니다. 타임스탬프 필드는 헬퍼도 가져옵니다. Zod이면 `@blueheartsworkshop/typed-firestore-odm/zod`에서, Valibot이면 코어 엔트리포인트에서 가져옵니다.

## 생성된 모델 확장

생성된 모델은 일반 `defineModel` 결과이므로 `.extend()`를 쓸 수 있습니다. YAML로 표현할 수 없는 런타임 로직, 예를 들어 쓰기 필터를 추가할 때 사용합니다.

```ts
// models.gen.ts는 생성 파일이므로 직접 수정하지 마세요.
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

`writeFilters`는 나가는 문서 데이터와 쓰기 컨텍스트를 받아 저장할 데이터를 반환합니다. `id`를 제거한 뒤, 검증 전에 실행되므로 입력을 정규화하는 데 씁니다. 스키마에 선언되지 않은 필드를 추가하는 데는 쓰지 마세요. 확장한 모델은 직접 관리하는 파일에 두고, 생성된 모델은 그 파일에서 import하세요.

## Schema Diff & Migration Planner (`diff`) {#schema-diff}

배포 전에 두 버전의 모델을 비교합니다. 각 입력은 YAML 파일 또는 모델 디렉터리입니다.

```sh
# 이전 버전을 준비합니다. 예: main 브랜치에서 가져오기
git show main:models.yaml > models.before.yaml

pnpm exec typed-firestore-odm diff models.before.yaml models.yaml
pnpm exec typed-firestore-odm diff models.before.yaml models.yaml --markdown --suggest-migrations
pnpm exec typed-firestore-odm diff models.before.yaml models.yaml --fail-on-breaking
```

| 옵션 | 의미 |
| --- | --- |
| `--json` | `SchemaDiffReport` 전체를 JSON으로 출력합니다. `--markdown`과 함께 쓸 수 없습니다. |
| `--markdown` | 보고서를 Markdown으로 출력합니다. |
| `--fail-on-breaking` | 호환성을 깨는 변경이 있으면 종료 코드 1로 끝냅니다. 입력·사용법 오류도 1입니다. |
| `--suggest-migrations` | 텍스트 또는 Markdown 출력 뒤에 제안 마이그레이션 YAML을 덧붙입니다. `--json`에는 이미 포함되므로 효과가 없습니다. |

예를 들어 `users.name`을 제거하고 필수 필드 `users.displayName: string`을 추가하면 다음과 같이 출력합니다.

```text
2 breaking, 0 non-breaking change(s)

[breaking] users.displayName: Field added
[breaking] users.name: Field removed
```

**호환성을 깨는(breaking) 변경**에는 모델·서브컬렉션·필드·union variant·enum 값·색인의 제거, 필수 필드 추가(기본값이 없고 `readOnly`가 아님), 타입·판별자·`ref` 대상 변경, `null`을 더 이상 허용하지 않거나 기본값 없이 필수가 된 필드, 새로 불변이 된 필드, 낮아진 `schemaVersion`, `rules`나 `softDelete`의 모든 변경이 포함됩니다.

::: warning 한계
모든 옵션을 비교하지는 않습니다. 범위·문자열 제약(`min`, `max`, `format`, `pattern`), 기본값, 컬렉션 `name`, `timestamps`의 변경은 보고하지 않으므로, 결과에 breaking 변경이 없어도 호환성이 보장되는 것은 아닙니다.
:::

### 제안 마이그레이션

제안은 점 표기 모델 경로를 키로 하며 `default`, `drop`, `coerce` 연산을 사용합니다. 적용하기 전에 검토하세요.

- 필드 이름 변경은 제거와 추가로 보이므로, 제안을 그대로 적용하면 **기존 데이터가 삭제됩니다**. 해당 연산을 `rename`으로 바꾸세요.
- `default` 값은 `""`, `0`, `false` 같은 임시 값입니다.
- 배열 원소, record 값, union variant는 마이그레이션을 직접 작성해야 합니다.
- `toVersion`은 `after`의 `schemaVersion`이 `before`보다 이미 크면 그 값을, 그렇지 않으면 `before`의 `schemaVersion + 1`을 사용합니다(누락된 버전은 `1`로 간주). 단계를 모델의 `migrations`에 옮기고 `schemaVersion`을 그 이상으로 설정하세요.

### Diff API

```ts
import { diffModelsYaml, formatSchemaDiff } from '@blueheartsworkshop/typed-firestore-odm/codegen';

const report = diffModelsYaml(beforeYaml, afterYaml);
console.log(formatSchemaDiff(report, { format: 'markdown' }));
if (report.hasBreaking) console.log(report.suggestedMigrationsYaml);
```

`diffModelsConfig(before, after)`는 `loadModels(path).config`처럼 파싱된 `ModelsConfig` 객체를 비교합니다. diff 함수 자체는 Node.js API를 사용하지 않습니다. 보고서 타입은 [API 레퍼런스](./api.ko.md#schema-diff)를 참고하세요.

## 프로그래밍 API

CLI가 쓰는 함수들은 `codegen` 엔트리포인트에서도 내보내며, 빌드 스크립트, 테스트 설정, 커스텀 감시 도구에서 유용합니다.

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
  // 한 단계: YAML 텍스트 입력, TypeScript 소스 출력.
  const code = generateFromYaml(yaml, { schema: 'valibot', sourceFile: 'models.yaml' });
  writeFileSync('src/db/models.gen.ts', code);

  // 모델의 `indexes`로 firestore.indexes.json 텍스트 생성.
  writeFileSync('firestore.indexes.json', generateIndexesFromYaml(yaml));

  // 두 단계: 먼저 파싱된 설정을 확인.
  const config = parseModelsYaml(yaml); // ModelsConfig
  console.log(Object.keys(config.models));
  const code2 = generateTypeScript(config, { packageName: '@acme/db' });
} catch (error) {
  if (error instanceof YamlModelError) {
    console.error(error.path, error.message); // 예: "models.users.fields.age.min"
  }
  throw error;
}
```

| 내보내기 | 시그니처 | 참고 |
| --- | --- | --- |
| `parseModelsYaml` | `(yamlText: string) => ModelsConfig` | 파일을 검증하고 정규화합니다. 실패하면 `YamlModelError`를 던집니다. |
| `generateTypeScript` | `(config: ModelsConfig, options?: GenerateOptions) => string` | 파싱된 설정에서 소스를 생성합니다. |
| `generateFromYaml` | `(yamlText: string, options?: GenerateOptions) => string` | `parseModelsYaml` 다음에 `generateTypeScript`를 실행합니다. |
| `generateFirestoreIndexes` | `(config: ModelsConfig) => FirestoreIndexesConfig` | 파싱된 설정에서 `{ indexes, fieldOverrides? }`를 만듭니다. |
| `generateIndexesFromYaml` | `(yamlText: string) => string` | 같은 결과를 형식화된 JSON 텍스트로 반환합니다. |
| `generateFirestoreRules` | `(config: ModelsConfig, options?: GenerateRulesOptions) => string` | Firestore Rules 소스. |
| `generateRulesFromYaml` | `(yamlText: string, options?: GenerateRulesOptions) => string` | YAML 파싱 후 규칙 생성. |
| `generateFixtures` | `(config: ModelsConfig, options?: GenerateFixturesOptions) => string` | TypeScript 픽스처 팩토리. |
| `generateFixturesFromYaml` | `(yamlText: string, options?: GenerateFixturesOptions) => string` | YAML 파싱 후 픽스처 생성. |
| `YamlModelError` | `class extends Error` | 선택적 `path`(예: `models.users.fields.age`)를 가집니다. 메시지는 경로로 시작합니다. |

`GenerateOptions` 필드: `schema`(`'zod' | 'valibot'`), `packageName`(import 경로, 기본값 `@blueheartsworkshop/typed-firestore-odm`), `sourceFile`(헤더 주석에 기록됨). 명시적 옵션은 YAML 파일의 값보다 우선합니다. `ModelsConfig`, `ModelSpec`, `FieldSpec`, `TimestampsSpec`, `SchemaLibrary`, `StringFormat`, `GenerateOptions`, `IndexQueryScope`, `IndexFieldSpec`, `IndexSpec`, `FirestoreIndexField`, `FirestoreIndex`, `FirestoreIndexesConfig` 타입도 함께 내보냅니다.

규칙과 픽스처 생성 옵션은 모두 `sourceFile`을 받습니다. `GenerateFixturesOptions.modelsImportPath`로 픽스처의 타입 import 경로를 바꿀 수 있습니다(기본값 `./models`).

## 선언형 스위트 (v0.9.0) {#declarative-suite-v090}

v0.9.0은 인덱스·보안 규칙·상태 머신·파생 데이터·외부 API 산출물 전반으로 YAML-First 모델링을 확장합니다:

- **벡터 필드 및 `--auto-indexes`**: `vector(N)` 또는 `{ type: vector, dimension: N, distanceMeasure?: 'COSINE' | 'EUCLIDEAN' | 'DOT_PRODUCT' }`를 선언하고, `scopes`에 `nearest`를 정의한 뒤 `--auto-indexes`를 넘기면 복합 인덱스와 `vectorConfig` 항목이 `firestore.indexes.json`에 자동 생성됩니다.
- **역할·접근 제어(`--rules-test`)**: 루트 `roles:` CEL 표현식과 모델별 `access:` 정책(`public`, `none`, `authenticated`, `owner`, `owner(field)`, `role(name)` 또는 배열)을 선언하고 `--rules-test rules.test.ts`로 Vitest 테스트 스캐폴드를 생성합니다.
- **상태 `transitions` 및 `optimisticLock`**: `enum` 필드의 `transitions:`와 `optimisticLock: true`(또는 `{ field: 'ver' }`)를 선언하면 런타임(`doc.transition()`, `update`/`set`/`merge`의 `expectedVersion`)과 생성된 `firestore.rules`가 함께 강제합니다.
- **파생/계산 필드 및 복합 `key`**: `derive:`, `computed:` 템플릿(`"${name} (@${handle})"`), `key:` 템플릿(`"${orgId}:${slug}"`)을 선언할 수 있습니다.
- **JSON Schema, OpenAPI 및 `introspect`**:

```sh
typed-firestore-odm generate models.yaml \
  --auto-indexes --indexes firestore.indexes.json \
  --rules firestore.rules --rules-test rules.test.ts \
  --json-schema schema.json --openapi openapi.json \
  -o models.gen.ts

typed-firestore-odm introspect sample.json -o models.yaml
```
