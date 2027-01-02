# typed-firestore-odm

[![npm version](https://img.shields.io/npm/v/@blueheartsworkshop/typed-firestore-odm.svg)](https://www.npmjs.com/package/@blueheartsworkshop/typed-firestore-odm)
[![CI](https://github.com/BlueHeartsWorkShop/typed-firestore-odm/actions/workflows/ci.yml/badge.svg)](https://github.com/BlueHeartsWorkShop/typed-firestore-odm/actions/workflows/ci.yml)
[![Docs](https://img.shields.io/badge/Docs-GitHub%20Pages-blue.svg)](https://blueheartsworkshop.github.io/typed-firestore-odm/ko/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.x-3178c6.svg)](https://www.typescriptlang.org/)
[![Node.js >= 20](https://img.shields.io/badge/Node.js-%3E%3D20-339933.svg)](https://nodejs.org/)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://github.com/BlueHeartsWorkShop/typed-firestore-odm/blob/main/LICENSE)

[문서 (KO)](https://blueheartsworkshop.github.io/typed-firestore-odm/ko/) · [Docs (EN)](https://blueheartsworkshop.github.io/typed-firestore-odm/) · [English](https://github.com/BlueHeartsWorkShop/typed-firestore-odm/blob/main/README.md) · [API 레퍼런스](https://github.com/BlueHeartsWorkShop/typed-firestore-odm/blob/main/docs/api.ko.md) · [아키텍처](https://github.com/BlueHeartsWorkShop/typed-firestore-odm/blob/main/docs/architecture.ko.md) · [쿼리와 성능](https://github.com/BlueHeartsWorkShop/typed-firestore-odm/blob/main/docs/queries-and-performance.ko.md) · [트랜잭션과 에러](https://github.com/BlueHeartsWorkShop/typed-firestore-odm/blob/main/docs/transactions-and-errors.ko.md) · [테스트](https://github.com/BlueHeartsWorkShop/typed-firestore-odm/blob/main/docs/testing.ko.md)

**TypeScript를 위한 YAML 우선(YAML-First), Prisma 스타일 Firestore ODM입니다.** `models.yaml`에 모델을 한 번만 선언하면 `@blueheartsworkshop/typed-firestore-odm/yaml`로 코드 생성 없이 바로 실행할 수 있고(Zod·Valibot 불필요), 필요하면 정적 TypeScript, Zod/Valibot 스키마, `firestore.indexes.json`, `firestore.rules`, 테스트 픽스처도 생성할 수 있습니다. 코드를 선호한다면 TypeScript 우선 API에서 [Standard Schema v1](https://standardschema.dev/)(Zod v4, Valibot, ArkType 등)로 데이터를 검증·변환하며, 같은 모델을 Firebase Admin SDK, Firebase Web SDK, 인메모리 어댑터에서 커서 페이지네이션·집계·원자적 트랜잭션과 함께 그대로 사용할 수 있습니다.

## v1.2.0 릴리즈 하이라이트 (2026-12-31)

- **프레임워크 바인딩 안정 키 및 SSR 가드**:
  - 코어 `TypedQuery.toKey()`가 결정적 키를 생성하며, `./react`는 `documentKey()`와 `queryKey()`를 공개하고 `useDocument` / `useQuery`는 논리적 키로 스토어를 메모이제이션합니다.
  - `./vue`: `ssr` 옵션과 SSR 가드(구독 없이 `getServerSnapshot()` 반환)를 추가했고, `useReactiveStore`는 `.stop()`을 포함한 `ReactiveStoreRef`를 반환합니다.
  - `./svelte`: `ssr` 옵션을 추가해, 리스너를 붙이지 않고 `getServerSnapshot()`을 반환합니다.
- **`doctor` 복합/벡터 인덱스 엄격 검증**: `missing-composite-index`가 prefix 필드 종류, `orderBy` 순서와 방향, 부등식 필드 배치를 검사하고, 새 `invalid-vector-config` error 규칙을 추가했으며, `missing-vector-index`는 `vectorConfig`를 생성하지 않는 색인 항목을 경고합니다.

## v1.1.0 릴리즈 하이라이트 (2026-12-31)

- **프레임워크 반응형 바인딩 (`./react`, `./vue`, `./svelte`)**:
  - `@blueheartsworkshop/typed-firestore-odm/react`: `useSyncExternalStore` 기반 `useReactiveStore`, `useDocument`, `useQuery` (StrictMode 안전).
  - `@blueheartsworkshop/typed-firestore-odm/vue`: `shallowRef` + `watchEffect(onCleanup)` + `toValue` 기반 `useReactiveStore`, `useDocument`, `useQuery` 컴포저블.
  - `@blueheartsworkshop/typed-firestore-odm/svelte`: 런타임 import 0개인 `toSvelteStore`, `documentStore`, `queryStore` readable 스토어 어댑터.
  - 모두 선택적 `peerDependencies`이며 코어 `dependencies`는 `@standard-schema/spec` 단독 유지.
- **CLI `doctor` 명령 (`typed-firestore-odm doctor [input] [--json] [--strict]`)**: 모델·서브컬렉션의 7가지 설정 이슈(`missing-security-rules`, `missing-composite-index`, `missing-vector-index`, `unknown-ref-target`, `transitions-without-optimistic-lock`, `invalid-transition-field`, `derive-unknown-source`)를 진단합니다.
- **10탭 Live Playground**: `firestore.rules.test.ts`, `schema.json`(JSON Schema Draft 2020-12), `openapi.json`(OpenAPI 3.1) 탭, **선언형 스위트 (v1.0)** 프리셋, **자동 인덱스** 토글을 추가했습니다.
- **코어 런타임 변이 테스트 보강**: `collection.ts`(`86.31%`), `document.ts`(`80.97%`), `query.ts`, `pipeline.ts` 집중 보강 테스트를 추가했습니다.

## v1.0.0 GA 릴리즈 하이라이트 (2026-12-31)

- **정식 릴리즈 (`v1.0.0` GA)**: 9개 엔트리포인트(`core`, `admin`, `web`, `memory`, `zod`, `yaml`, `yaml/runtime`, `vite`, `codegen`) 전반의 공개 API 안정화 및 SemVer 보장.
- **Stryker 변이 테스트 보강 완료**: 선언형 모듈 6종 전체가 82% 이상 변이 점수를 달성했으며(`optimistic-lock.ts` 91.67%, `rules-test.ts` 91.23%, `derive.ts` 90.97%, `introspect.ts` 88.79%, `json-schema.ts` 86.91%, `include.ts` 82.48%), `Document.get({ include })` dot-path 관계 및 `none` 읽기 정책 엣지케이스를 수정했습니다.
- **벡터 YAML · `QuerySpec.nearest` · `--auto-indexes`**: `vector(N)` 또는 `{ type: vector, dimension, distanceMeasure? }` 선언, `QuerySpec` 및 파라미터화된 YAML `scopes`의 `nearest`, `firestore.indexes.json` `vectorConfig` 출력, `--auto-indexes` 복합/벡터 인덱스 자동 추론을 지원합니다.
- **런타임 관계 및 선언형 `include`**: YAML `ref(target)` / `ref(target)[]` 자동 연결(또는 `ModelOptions.relations`)과 `getMany` 배치 조회 기반 `Document.get({ include })` / `Collection.find({ ...spec, include })`(서브컬렉션 쿼리 및 필드 프로젝션 포함)를 제공합니다.
- **선언형 `roles` + `access` & `--rules-test`**: 루트 `roles:`와 모델별 `access:` 정책(`public`, `none`, `authenticated`, `owner(field)`, `role(...)`)을 `firestore.rules`로 컴파일(Firestore Emulator Rules 컴파일러 검증 완료)하고, `--rules-test`로 `@firebase/rules-unit-testing` Vitest 스캐폴드를 생성합니다.
- **상태 머신(`transitions`) & 낙관적 잠금(`optimisticLock`)**: 원자적 `doc.transition(field, nextValue, extraPatch?)`, `InvalidTransitionError` / `VersionConflictError`, `update`·`set`·`merge` 전반의 `{ expectedVersion }` 검사 및 자동 `_rev` 증가와 `firestore.rules` 연동 가드를 지원합니다.
- **파생/계산 필드(`derive`/`computed`) & 복합 키(`key`)**: 쓰기 시점 `derive`(`lowercase`, `uppercase`, `trim`, `slug`, `tokens`, `prefixes`, `concat`, 체이닝 지원), 읽기 전용 가상 필드 `computed`(`compileTemplate`), `collection.docByKey(parts)` 결정적 ID 생성을 지원합니다.
- **DX 및 산출물 확장**: `defineSchema` 컨텍스트 타입 추론, `Document` / `Collection` / `TypedQuery` / `CollectionGroup`의 `.store()` 단축 API, `--json-schema`(Draft 2020-12), `--openapi`(3.1.0), `typed-firestore-odm introspect <json-file>`을 추가했습니다.

```yaml
roles:
  admin: "request.auth != null && request.auth.token.role == 'admin'"
models:
  orders:
    optimisticLock: true
    key: "${orgId}:${slug}"
    derive:
      slug: { from: title, op: slug }
    access:
      read: authenticated
      create: [authenticated, owner(ownerId)]
      update: [owner(ownerId), role(admin)]
      delete: role(admin)
    fields:
      orgId: string
      ownerId: string
      title: string
      slug: string
      embedding: vector(4)
      status:
        type: enum
        values: [pending, paid, shipped]
        transitions:
          pending: [paid]
          paid: [shipped]
          shipped: []
```

자세한 내용은 [선언형 스위트 API](https://github.com/BlueHeartsWorkShop/typed-firestore-odm/blob/main/docs/api.ko.md#declarative-suite-v090)와 [YAML 선언형 기능](https://github.com/BlueHeartsWorkShop/typed-firestore-odm/blob/main/docs/yaml-codegen.ko.md#declarative-suite-v090)을 참고하세요.

## v0.8.0 릴리즈 하이라이트 (2026-12-30)

- **벡터 검색**: `vectorValue`로 임베딩을 저장하고 `findNearest`(`EUCLIDEAN`, `COSINE`, `DOT_PRODUCT`)로 사전 필터와 함께 검색합니다. Admin과 Memory 어댑터에서 지원하며, Web 어댑터는 벡터를 쓸 수 있지만 검색할 수 없습니다.
- **리액티브 스냅샷 스토어**: `createDocumentStore` / `createQueryStore`는 `useSyncExternalStore`, Vue, 순수 TypeScript에서 쓸 수 있는 참조 카운팅 스토어이며 프레임워크 의존성이 없습니다.

자세한 내용은 [벡터 검색](https://github.com/BlueHeartsWorkShop/typed-firestore-odm/blob/main/docs/api.ko.md#vector-search)과 [리액티브 스냅샷 스토어](https://github.com/BlueHeartsWorkShop/typed-firestore-odm/blob/main/docs/api.ko.md#reactive-stores)를 참고하세요.

## v0.7.0 릴리즈 하이라이트 (2026-12-30)

- **실시간 `onSnapshot`**: Admin, Web, Memory 어댑터에서 문서, 컬렉션, 컬렉션 그룹, 쿼리를 구독하고, 변환된 데이터와 `added` / `modified` / `removed` 변경 내역을 받습니다.
- **Schema Diff CLI**: 두 버전의 YAML 모델을 비교해 호환성을 깨는 변경을 표시하고 마이그레이션을 제안합니다.

```ts
import { z } from 'zod';
import { createMemoryAdapter, defineModel } from '@blueheartsworkshop/typed-firestore-odm';

const User = defineModel({ name: 'users', schema: z.object({ name: z.string(), score: z.number() }), softDelete: true });
const users = User.collection(createMemoryAdapter());

const unsubscribe = users.where('score', '>=', 1).onSnapshot(
  (items, meta) => {
    for (const change of meta.changes) console.log(change.type, change.id, change.doc.name);
  },
  error => console.error(error),
);

await users.create({ name: 'Ada', score: 1 }, 'ada'); // added
await users.doc('ada').softDelete();                  // removed
unsubscribe();
```

```sh
pnpm exec typed-firestore-odm diff models.before.yaml models.yaml --fail-on-breaking --suggest-migrations
```

자세한 내용은 [실시간 구독](https://github.com/BlueHeartsWorkShop/typed-firestore-odm/blob/main/docs/api.ko.md#realtime)과 [Schema Diff](https://github.com/BlueHeartsWorkShop/typed-firestore-odm/blob/main/docs/yaml-codegen.ko.md#schema-diff)를 참고하세요.

## v0.6.0 릴리즈 하이라이트 (2026-12-30)

- **제로-코드젠 정적 타입 (`Register` / `RegisteredModels`)**: `@blueheartsworkshop/typed-firestore-odm/yaml` 또는 `./yaml/runtime`의 `Register`를 모듈 보강해 런타임 스키마 파일 생성 없이도 Prisma/TanStack 수준의 자동 완성과 엄격한 dot-path 타입 추론을 제공합니다.
- **순수 `.d.ts` 생성기 (`--types-only`, `--no-register`)**: Zod·Valibot 의존성 없이 `generateTypeDeclarations` / `generateTypesFromYaml`, CLI `--types-only` / `--no-register`, `odm.config.yaml`의 `typesOnly` / `typesOut`으로 순수 타입 선언을 생성합니다.
- **브라우저/Edge 안전 런타임 (`@blueheartsworkshop/typed-firestore-odm/yaml/runtime`)**: `node:fs`와 `yaml` 파서를 전혀 번들하지 않는 순수 런타임(`defineDatabaseFromConfig`, `buildModelsFromConfig`, `deserializeModelsConfig`)을 제공합니다.
- **Vite / Rollup 플러그인 (`@blueheartsworkshop/typed-firestore-odm/vite`)**: `typedFirestoreYaml()`(peer dependency 없음, 빌드 타임 전용)이 YAML 모델을 `virtual:typed-firestore-odm/models`로 컴파일하고 HMR 갱신 및 `.d.ts` 자동 방출을 처리합니다.
- **5종 아티팩트 브라우저 플레이그라운드**: [GitHub Pages](https://blueheartsworkshop.github.io/typed-firestore-odm/ko/playground)에서 `models.gen.ts`, `odm.d.ts`, `firestore.rules`, `firestore.indexes.json`, `fixtures.gen.ts`를 실시간 미리보기할 수 있습니다.
- **이전 YAML-First 기반 (`v0.5.0`)**: `ref(target)` 관계 검증, `$param` 스코프, 이름 기반 `hooks`/`transforms`, 선언형 `seeds`, 다중 파일 `include` / `odm.config.yaml`, CLI `init --config` / `validate` / `seed --dry-run`.

![아키텍처 개요](https://raw.githubusercontent.com/BlueHeartsWorkShop/typed-firestore-odm/main/docs/images/architecture-overview-ko.svg)

## 엔트리포인트

| Import | 내용 | 필요한 패키지 |
| --- | --- | --- |
| `typed-firestore-odm` | 모델, 컬렉션, 문서, 쿼리, 트랜잭션, 컨버터, 필드 값, 스키마 유틸리티, 메모리 어댑터 | peer dependency 없음 |
| `@blueheartsworkshop/typed-firestore-odm/admin` | `createAdminAdapter` | `firebase-admin` >= 12 |
| `@blueheartsworkshop/typed-firestore-odm/web` | `createWebAdapter` | `firebase` >= 11 |
| `@blueheartsworkshop/typed-firestore-odm/memory` | `createMemoryAdapter`, `MemoryAdapter` | peer dependency 없음 |
| `@blueheartsworkshop/typed-firestore-odm/zod` | `timestampSchema`, `dateOrTimestampSchema`, `fieldValueSchema`, `withFieldValueSchema`, `createModelSchemas` | `zod` |
| `@blueheartsworkshop/typed-firestore-odm/codegen` | `parseModelsYaml`, `generateTypeScript`, `generateFromYaml`, `generateTypeDeclarations`, `generateTypesFromYaml`, `generateFirestoreIndexes`, `generateIndexesFromYaml`, `diffModelsConfig`, `diffModelsYaml`, `formatSchemaDiff`, `YamlModelError` (YAML → TS 모델 & 순수 `.d.ts`, 스키마 비교) | peer dependency 없음 (`yaml`은 번들됨) |
| `@blueheartsworkshop/typed-firestore-odm/yaml` | `defineDatabaseFromYaml`, `loadDatabaseFromFile`, `buildModelsFromYaml`, `seedDatabase`, `loadModels`, `loadOdmConfig`, `Register`, `RegisteredModels` (Node 코드 생성 없는 런타임 YAML ODM) | peer dependency 없음 (`yaml` 번들됨, Zod/Valibot **불필요**) |
| `@blueheartsworkshop/typed-firestore-odm/yaml/runtime` | `defineDatabaseFromConfig`, `buildModelsFromConfig`, `deserializeModelsConfig`, `Register`, `RegisteredModels` (브라우저/Edge 순수 런타임) | peer dependency 없음 (`node:fs`·`yaml` 파서 0KB) |
| `@blueheartsworkshop/typed-firestore-odm/vite` | `typedFirestoreYaml` (Vite / Rollup 플러그인: 가상 YAML 모듈, HMR, `.d.ts` 자동 방출) | peer dependency 없음 (`yaml` 번들됨, 빌드 타임 전용) |
| `@blueheartsworkshop/typed-firestore-odm/react` | `useReactiveStore`, `useDocument`, `useQuery`, `optionsKey` | `react` >= 18 (선택적) |
| `@blueheartsworkshop/typed-firestore-odm/vue` | `useReactiveStore`, `useDocument`, `useQuery` | `vue` >= 3.3 (선택적) |
| `@blueheartsworkshop/typed-firestore-odm/svelte` | `toSvelteStore`, `documentStore`, `queryStore` | `svelte` >= 4 (선택적, 런타임 import 0개) |
| `typed-firestore-odm` (CLI) | `init [--config]`, `generate [input]`, `validate [input]`, `doctor [input] [--json] [--strict]`, `seed [input] --dry-run`, `diff <before> <after>`, `introspect <file>`, `odm.config.yaml` 자동 탐색. `generate`는 `-o`, `--schema`, `--types-only`, `--no-register`, `--import-extension`, `--indexes`, `--auto-indexes`, `--rules`, `--rules-test`, `--json-schema`, `--openapi`, `--fixtures`, `--watch`, `--check` 지원 | peer dependency 없음 |

코어 엔트리포인트는 격리되어 있어 `firebase-admin`, `firebase`, `zod`를 절대 import하지 않습니다. 셋 모두 선택적 peer dependency이므로 사용하는 것만 설치하면 됩니다. 런타임 의존성은 `@standard-schema/spec` 하나뿐입니다.

## 왜 typed-firestore-odm인가요?

| 기능 | 제공 내용 |
| --- | --- |
| YAML 우선 선언형 ODM | Prisma 스타일 `models.yaml` 한 파일에 필드, `ref(...)`, 타임스탬프, soft delete, scope(정적·`$param`), 서브컬렉션, hook, transform, 시드 데이터를 선언 |
| 코드 생성 없는 런타임 | `defineDatabaseFromYaml` / `loadDatabaseFromFile`이 내장 Standard Schema 컴파일러로 모델을 즉시 구성. Zod도 빌드 단계도 필요 없음 |
| 선택적 정적 코드 생성 | `typed-firestore-odm generate`로 TypeScript 타입, Zod/Valibot 스키마, 색인, 보안 규칙, 픽스처 생성 |
| Standard Schema v1 | Zod v4, Valibot, ArkType 등 호환 라이브러리를 자유롭게 사용. 검증은 동기 방식이어야 합니다. |
| 선언형 API | `defineSchema`, `doc.sub`, `find` / `findOne`, scope, transform, hook |
| 컨버터 파이프라인 | 6가지 모드(`raw`, `get`, `create`, `set`, `update`, `archive`)와 복원 변환 |
| 어댑터 | Firebase Admin SDK, Firebase Web SDK, 인메모리 |
| 필드 값 | SDK에 독립적인 `serverTimestamp`, `increment`, `arrayUnion`, `arrayRemove`, `deleteField`, `vectorValue`를 `WithFieldValue`로 타입 지원 |
| 중첩 데이터 | 타입 안전 서브컬렉션과 `CollectionGroup` 쿼리 |
| 원자적 작업 | 트랜잭션 기반 `ArchiveCollection` 보관·복원, 타입 지원 트랜잭션과 배치 |

## 설치

```sh
pnpm add @blueheartsworkshop/typed-firestore-odm zod
pnpm add firebase-admin   # 서버
pnpm add firebase         # 웹 클라이언트
```

Node.js 20 이상이 필요합니다. ESM과 CommonJS 빌드를 모두 제공합니다.

## 빠른 시작

YAML로 시작하거나(권장), 코드를 선호하면 [TypeScript 우선 API](#대안-typescript-우선-definemodel--zodvalibot)를 사용하세요.

### 1단계: `models.yaml` 작성

```yaml
# models.yaml
models:
  users:
    timestamps: true
    softDelete: true
    fields:
      name: string
      email: string(email)
      role: enum(admin, member) = member
      invitedBy: { type: ref, target: users, optional: true }
    scopes:
      admins: { where: { role: admin } }                  # 정적 scope
      byRole: { where: { role: $role }, limit: 20 }       # 매개변수 scope
    subcollections:
      posts:
        fields:
          title: string
          tags: string[] = []
    seeds:
      - id: ada
        data: { name: Ada, email: ada@example.com, role: admin }
        subcollections:
          posts:
            - data: { title: Hello, tags: [intro] }
```

`pnpm exec typed-firestore-odm init`으로 시작 파일을 만들 수 있습니다. 전체 문법은 [YAML 우선 가이드](https://github.com/BlueHeartsWorkShop/typed-firestore-odm/blob/main/docs/yaml-codegen.ko.md)를 참고하세요.

### 2A단계: 코드 생성 없이 바로 실행

```ts
import { createMemoryAdapter } from '@blueheartsworkshop/typed-firestore-odm';
import { loadDatabaseFromFile, loadModels, seedDatabase } from '@blueheartsworkshop/typed-firestore-odm/yaml';

const adapter = createMemoryAdapter();
const db = loadDatabaseFromFile('./models.yaml', adapter); // 또는 defineDatabaseFromYaml(yamlText, adapter)
await seedDatabase(loadModels('./models.yaml').config, adapter);               // `seeds:` 문서를 삽입

const users = db.collections.users;
const grace = await users.create({ name: 'Grace', email: 'grace@example.com' }, 'grace');
const admins = await users.scopes.admins().get();
const members = await users.scopes.byRole({ role: 'member' }).get();
await grace.softDelete();
```

런타임이 YAML 필드를 Standard Schema 검증기로 직접 컴파일합니다. 이 패키지 외에 설치할 것이 없고 생성 단계도 없습니다.

### 2B단계: Vite + 브라우저/Edge 제로-코드젠 (웹·Edge 권장)

```ts
// vite.config.ts
import { defineConfig } from 'vite';
import { typedFirestoreYaml } from '@blueheartsworkshop/typed-firestore-odm/vite';

export default defineConfig({
  plugins: [typedFirestoreYaml({ schema: './models.yaml', typesOut: './src/odm.d.ts' })],
});
```

```ts
// client.ts (node:fs·yaml 파서 0KB, Register 모듈 보강으로 완전한 정적 자동 완성)
import { config } from 'virtual:typed-firestore-odm/models';
import { createWebAdapter } from '@blueheartsworkshop/typed-firestore-odm/web';
import { defineDatabaseFromConfig } from '@blueheartsworkshop/typed-firestore-odm/yaml/runtime';

const db = defineDatabaseFromConfig(config, createWebAdapter(firestore));
const admins = await db.collections.users.scopes.byRole({ role: 'admin' }).get();
```

### 2C단계: 선택 사항 — 정적 TypeScript 코드 생성 (또는 `--types-only`)

```sh
npx typed-firestore-odm generate --types-only -o src/odm.d.ts   # 순수 .d.ts (Register)
npx typed-firestore-odm generate                                 # 전체 models.gen.ts + 아티팩트
```

점 경로 타이핑이 적용된 `defineModel` 코드와 Zod(또는 Valibot) 스키마를 생성하며, `odm.config.yaml`에 설정하면 `firestore.indexes.json`, `firestore.rules`, 테스트 픽스처도 함께 생성합니다.

### 대안: TypeScript 우선 (`defineModel` + Zod/Valibot)

```ts
import { z } from 'zod';
import { createMemoryAdapter, defineModel, increment } from '@blueheartsworkshop/typed-firestore-odm';
import { timestampSchema } from '@blueheartsworkshop/typed-firestore-odm/zod';

const userSchema = z.object({
  name: z.string().trim().min(1),
  score: z.number(),
});

export const User = defineModel({
  name: 'users',
  schemas: {
    base: userSchema,
    // 읽기 스키마: 주입되는 `id`와 타임스탬프를 선언하지 않으면 Zod가 제거합니다.
    get: userSchema.extend({
      id: z.string(),
      createdAt: timestampSchema().optional(),
      updatedAt: timestampSchema().optional(),
    }),
  },
});

const adapter = createMemoryAdapter();
const users = User.collection(adapter);

const ada = await users.create({ name: '  Ada ', score: 1 }, 'ada');
await ada.update({ score: increment(2) });

const data = await ada.getOrThrow(); // { id: 'ada', name: 'Ada', score: 3, createdAt, updatedAt }
const top = await users.where('score', '>=', 1).orderBy('score', 'desc').limit(10).get();
```

### 어댑터 선택

어댑터만 바꾸면 되고 모델은 그대로입니다.

```ts
// 서버
import { initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { createAdminAdapter } from '@blueheartsworkshop/typed-firestore-odm/admin';

initializeApp();
const adapter = createAdminAdapter(getFirestore());
```

```ts
// 웹 클라이언트
import { initializeApp } from 'firebase/app';
import { getFirestore } from 'firebase/firestore';
import { createWebAdapter } from '@blueheartsworkshop/typed-firestore-odm/web';

const app = initializeApp({ projectId: 'your-project-id' /* ...Firebase 설정 */ });
const adapter = createWebAdapter(getFirestore(app));
```

```ts
// 테스트와 로컬 개발
import { createMemoryAdapter } from '@blueheartsworkshop/typed-firestore-odm';

const adapter = createMemoryAdapter();
```

Web SDK에는 네이티브 `create`가 없으므로, 웹 어댑터는 `create()`(및 create를 포함한 배치)를 트랜잭션으로 실행합니다.

### 쓰기 동작

- `create()`는 `create ?? set ?? base`, 전체 `set()`은 `set ?? base` 스키마로 검증합니다. `update()`와 `set(data, { merge: true })`는 부분 데이터를 쓰며 기본적으로 스키마 검증을 **하지 않습니다**. `fieldSchemas`(및 `unknownUpdatePath`) 또는 코드젠의 YAML `validateOnUpdate`로 변경 경로 검증을 옵트인할 수 있습니다. 자세한 내용은 [스키마 및 마이그레이션](https://github.com/BlueHeartsWorkShop/typed-firestore-odm/blob/main/docs/schemas-and-migrations.ko.md)을 참고하세요.
- `createdAt` / `updatedAt`은 자동으로 추가됩니다. `timestamps: false`로 끌 수 있습니다.
- merge 없는 `set()`은 문서를 덮어쓰며 `createdAt`을 유지하지 않습니다. 유지하려면 `update()`나 merge를 사용하세요.

## Valibot (Standard Schema v1)

래퍼나 플러그인 없이 Standard Schema 객체를 그대로 전달합니다.

```ts
import * as v from 'valibot';
import { createMemoryAdapter, defineModel } from '@blueheartsworkshop/typed-firestore-odm';

const tagSchema = v.object({ label: v.pipe(v.string(), v.trim(), v.nonEmpty()) });

const Tag = defineModel({
  name: 'tags',
  schemas: {
    base: tagSchema,
    get: v.object({ ...tagSchema.entries, id: v.string() }),
  },
});

const tags = Tag.collection(createMemoryAdapter());
const tag = await tags.create({ label: ' oss ' });
const data = await tag.get(); // { id, label: 'oss' } | undefined
```

## 선언형 API

### `defineSchema`로 계층 선언

전체 트리를 위에서 아래로 선언합니다. `doc.sub.*`로 따라 내려가며, `db.groups`에는 모든 중첩 서브컬렉션이 포함됩니다.

```ts
import { z } from 'zod';
import { createDatabase, createMemoryAdapter, defineSchema, increment } from '@blueheartsworkshop/typed-firestore-odm';

const models = defineSchema({
  orgs: {
    schema: z.object({ name: z.string() }),
    subcollections: {
      projects: {
        schema: z.object({ title: z.string(), stars: z.number() }),
        archive: 'projects_trash',
        subcollections: {
          tasks: { schema: z.object({ title: z.string(), done: z.boolean() }) },
        },
      },
    },
  },
});

const db = createDatabase(createMemoryAdapter(), models);
const org = await db.collections.orgs.create({ name: 'Acme' }, 'acme');
const project = await org.sub.projects.create({ title: 'Launch', stars: 1 }, 'launch');
await project.sub.tasks.create({ title: 'Ship', done: false }, 't1');
await project.merge({ stars: increment(1) }); // set(data, { merge: true })

const open = await db.groups.tasks.find({ where: { done: false } });
const top = await org.sub.projects.findOne({ where: { stars: { gte: 1 } }, orderBy: { stars: 'desc' } });

// 콜백이 끝나면 커밋합니다. 콜백이 throw하면 아무것도 쓰지 않습니다.
await db.batch(batch => {
  batch.update(project, { stars: increment(1) });
});
```

### 모델 축약형, transform, hook, scope

`schema`는 `schemas: { base }`를 대신하고, `timestamps`는 boolean을 받으며, `archive`는 보관 컬렉션 이름을 지정합니다.

```ts
import { z } from 'zod';
import { createMemoryAdapter, defineModel } from '@blueheartsworkshop/typed-firestore-odm';

const Member = defineModel({
  name: 'members',
  schema: z.object({ email: z.string(), age: z.number(), handle: z.string().optional() }),
  timestamps: true,
  archive: 'members_trash',
  transforms: { email: { write: email => email.trim().toLowerCase() } },
  hooks: { beforeCreate: data => ({ ...data, handle: String(data.email).split('@')[0] }) },
  scopes: {
    adults: query => query.where('age', '>=', 18),
    olderThan: (query, age: number) => query.where('age', '>', age),
  },
});

const members = Member.collection(createMemoryAdapter());
await members.create({ email: ' Ada@Example.com ', age: 36 }, 'ada');
const adults = await members.scopes.adults().orderBy('age').get();
const count = await members.scopes.olderThan(30).count();
```

실행 순서와 제약은 [API 레퍼런스](https://github.com/BlueHeartsWorkShop/typed-firestore-odm/blob/main/docs/api.ko.md#definemodel), 전체 쿼리 문법은 [`QuerySpec`](https://github.com/BlueHeartsWorkShop/typed-firestore-odm/blob/main/docs/api.ko.md#queryspec)을 참고하세요.

## 서브컬렉션과 CollectionGroup

```ts
import { z } from 'zod';
import { createMemoryAdapter, defineModel } from '@blueheartsworkshop/typed-firestore-odm';

const postSchema = z.object({ title: z.string(), rank: z.number() });

const Post = defineModel({
  name: 'posts',
  schemas: { base: postSchema, get: postSchema.extend({ id: z.string() }) },
});

const Author = defineModel({
  name: 'authors',
  schemas: { base: z.object({ name: z.string() }) },
  subcollections: { posts: Post },
});

const adapter = createMemoryAdapter();
const ada = await Author.collection(adapter).create({ name: 'Ada' }, 'ada');

// 경로: authors/ada/posts. `parentalId: 'ada'`가 자동 저장됩니다.
await ada.subcollection('posts').create({ title: 'Hello', rank: 1 });

// 부모와 무관하게 모든 `posts` 컬렉션을 조회합니다.
const ranked = await Post.collectionGroup(adapter).orderBy('rank', 'desc').limit(5).get();
```

컬렉션 ID는 자식 모델의 `name`입니다. 실제 Firestore에서는 필터·정렬이 있는 컬렉션 그룹 쿼리에 색인이 필요할 수 있습니다.

## 보관과 복원 (`ArchiveCollection`)

```ts
import { z } from 'zod';
import { createMemoryAdapter, defineModel } from '@blueheartsworkshop/typed-firestore-odm';

const Note = defineModel({
  name: 'notes',
  schemas: { base: z.object({ body: z.string() }) },
  // archiveCollectionName: 'archived_notes' (기본값: `archived_<name>`)
});

const adapter = createMemoryAdapter();
const notes = Note.collection(adapter);
const archive = Note.archiveCollection(adapter);

const note = await notes.create({ body: 'keep me' }, 'n1');

await note.archive(); // notes/n1 -> archived_notes/n1 원자적 이동, `archivedAt` 추가
const archived = await archive.get('n1'); // { body, archivedAt?, ... } | undefined

await archive.restore('n1', notes); // 원자적으로 되돌리고 `archivedAt` 제거

await note.archive();
await archive.purge('n1'); // 영구 삭제
```

서브컬렉션 문서의 보관소는 같은 부모 아래의 형제 컬렉션입니다. `doc.archiveCollection()` 또는 `collection.archiveCollection()`으로 가져옵니다.

## 트랜잭션과 배치

```ts
import { z } from 'zod';
import {
  createMemoryAdapter,
  createTypedBatch,
  defineModel,
  increment,
  runTypedTransaction,
} from '@blueheartsworkshop/typed-firestore-odm';

const Account = defineModel({
  name: 'accounts',
  schemas: { base: z.object({ balance: z.number() }) },
});

const adapter = createMemoryAdapter();
const accounts = Account.collection(adapter);
const from = await accounts.create({ balance: 100 }, 'from');
const to = await accounts.create({ balance: 0 }, 'to');

await runTypedTransaction(adapter, async tx => {
  const source = await tx.get(from); // 읽기는 쓰기보다 먼저 해야 합니다
  if (!source || source.balance < 30) throw new Error('Insufficient balance');
  tx.update(from, { balance: increment(-30) });
  tx.update(to, { balance: increment(30) });
});

const batch = createTypedBatch(adapter);
batch.create(accounts.doc('new'), { balance: 0 });
batch.delete(to);
await batch.commit();
```

트랜잭션이나 배치에 포함되는 모든 문서는 같은 어댑터 인스턴스를 사용해야 합니다. 트랜잭션에는 `tx.getOrThrow(doc)`와 `tx.getMany(docs)`도 있으며, `db.batch(callback)`은 커밋까지 처리합니다.

## 모델 조합, Database 파사드, 엄격한 필드 경로 타이핑

```ts
import { z } from 'zod';
import { createDatabase, createMemoryAdapter, defineModel, increment } from '@blueheartsworkshop/typed-firestore-odm';

const baseUser = defineModel({
  name: 'users',
  schemas: {
    base: z.object({
      email: z.string().email(),
      profile: z.object({ displayName: z.string(), visits: z.number() }),
    }),
  },
  // create에서는 `id` 제거 후(검증 전), set/update에서는 `stripUpdateFields` 전에 실행됩니다.
  writeFilters: [
    (data, { mode }) => ({
      ...data,
      ...(typeof data.email === 'string' ? { emailLower: data.email.toLowerCase() } : {}),
      ...(mode === 'create' ? { schemaVersion: 1 } : {}),
    }),
  ],
});

const Post = defineModel({
  name: 'posts',
  schemas: { base: z.object({ title: z.string(), views: z.number() }) },
});

// 불변 모델 조합
const User = baseUser.withSubcollections({ posts: Post }).extend({
  immutableFields: ['profile.displayName'],
});

// 단일 공유 어댑터로 모델 묶기
const db = createDatabase(createMemoryAdapter(), { users: User, posts: Post });
const ada = await db.collections.users.create(
  { email: 'Ada@Example.com', profile: { displayName: 'Ada', visits: 1 } },
  'ada',
);

// update, where, select, 숫자 집계의 엄격한 dot-path 타이핑
await ada.update({ 'profile.visits': increment(1) });
const projected = await db.collections.users
  .where('profile.visits', '>=', 1)
  .select('email', 'profile.displayName')
  .get(); // readonly { id: string; email: string; profile: { displayName: string } }[]
const totalVisits = await db.collections.users.sum('profile.visits');
```

## YAML 우선 가이드

YAML 파일에 모델을 정의하면 `/yaml` 엔트리포인트로 바로 실행하거나, 타입이 지정된 `defineModel` 코드를 생성할 수 있습니다. 생성 코드는 런타임에 YAML 파서가 필요하지 않습니다.

```sh
pnpm exec typed-firestore-odm init
pnpm exec typed-firestore-odm validate models.yaml
pnpm exec typed-firestore-odm generate models.yaml -o src/db/models.gen.ts --check
```

```yaml
models:
  users:
    timestamps: true
    fields:
      email: string(email)
      role: enum(admin, member) = member
    subcollections:
      posts:
        fields:
          title: string
          tags: string[] = []
```

YAML은 재사용 `types:`, 판별 `union` 필드, 인라인 `immutable` / `ignoreOnUpdate`, `--indexes`로 `firestore.indexes.json`에 쓰는 `indexes`도 지원합니다.

생성된 모델은 일반 `defineModel` 결과이므로 점 경로 타이핑이 그대로 유지되며, `.extend({ writeFilters })`로 확장할 수 있습니다. 전체 문법은 [YAML 우선 가이드](https://github.com/BlueHeartsWorkShop/typed-firestore-odm/blob/main/docs/yaml-codegen.ko.md)을 참고하세요.

## 성능 및 I/O 기능

```ts
// 신뢰할 수 있는 읽기에서 스키마 검증 생략
const fast = await users.doc('ada').get({ validate: false });
const allFast = await users.getAll({ validate: false });

// 문서 일괄 조회 (Admin: db.getAll, Web: 30개 단위 `in` 쿼리 청크)
const fetched = await users.getMany(['ada', 'grace', 'missing']); // [User, User, undefined]

// 서버 집계 (전체 문서를 내려받지 않고 계산)
const total = await users.count();
const stats = await users.where('score', '>=', 1).aggregate({
  total: { type: 'count' },
  sumScore: { type: 'sum', field: 'score' },
  avgScore: { type: 'average', field: 'score' },
});

// 자동 청킹 벌크 쓰기 (배치당 최대 500건)
await users.bulkCreate(items, { chunkSize: 500, concurrency: 2 });
await users.bulkUpdate([{ id: 'ada', data: { score: increment(1) } }]);
await users.bulkDelete(['old-id-1', 'old-id-2']);

// 필드 프로젝션 (별도 지정이 없으면 `validate: false`가 기본값)
const projected = await users.select('name', 'score').get();

// 커서 페이지네이션과 비동기 스트림
const page = await users.orderBy('score', 'desc').paginate({ pageSize: 25 });
if (page.hasMore) {
  const next = await users.orderBy('score', 'desc').paginate({ pageSize: 25, cursor: page.nextCursor });
}
for await (const user of users.orderBy('score', 'desc').stream({ pageSize: 100 })) {
  console.log(user.name);
}
```

## 성능 및 벤치마크

`pnpm bench`로 측정한 결과입니다(Vitest v5.1.2, Node.js `v26.15.0`, Apple M6 `arm64`). 벤치마크는 `createMemoryAdapter()`와 Zod v4 스키마를 사용한 **인메모리** 측정값이며, 실제 Firestore에서의 네트워크·비용 절감 효과(`getMany` RPC 축소, 서버 `count`/`aggregate`, `select` 페이로드 축소)는 인메모리 수치에 반영되지 않습니다.

### `ConverterPipeline` 핫패스

| 벤치마크 | 처리량 (hz) | 평균 지연 |
| --- | ---: | ---: |
| `toFirestoreUpdate` — 평면 제외 필드 (제로카피 패스트패스) | 6,742,211 | 0.0002 ms |
| `toFirestoreUpdate` — 중첩 제외 필드 (재귀 제거) | 959,459 | 0.0011 ms |
| `toFirestoreCreate` — 일반 객체 (제로카피 검증 경로) | 453,352 | 0.0025 ms |
| `toFirestoreCreate` — `FieldValueSentinel` 포함 객체 | 123,762 | 0.0089 ms |
| `fromFirestoreGet` — `validate: false` | 22,909,170 | < 0.0001 ms |
| `fromFirestoreGet` — `validate: true` (Zod v4) | 3,274,077 | 0.0003 ms |

### `Collection` I/O (인메모리, 200개 문서 시드)

| 벤치마크 | 처리량 (hz) | 평균 지연 |
| --- | ---: | ---: |
| `getAll({ validate: false })` | 2,730 | 0.3769 ms |
| `getAll()` (`validate: true`) | 2,419 | 0.4224 ms |
| `getMany(100 ids)` | 3,903 | 0.5353 ms |
| `Promise.all(100 doc().get())` | 1,187 | 1.2288 ms |
| `count()` | 13,824 | 0.0766 ms |
| `getAll()` (전체 읽기, 집계 비교) | 2,400 | 0.4270 ms |
| `aggregate({ count, sum, avg })` | 1,776 | 0.5735 ms |
| `bulkCreate(1_200 items)` (500건씩 3청크) | 120 | 8.4557 ms |
| `select('name', 'score').get()` | 2,648 | 0.4029 ms |
| `getAll()` (`select` 비교) | 1,516 | 0.6945 ms |

## 문서

| 주제 | 읽는 시점 | English | 한국어 |
| --- | --- | --- | --- |
| Comparison | 기능 및 대안(Raw SDK, Fireorm, Typesaurus) 비교 | [comparison.md](https://github.com/BlueHeartsWorkShop/typed-firestore-odm/blob/main/docs/comparison.md) | [comparison.ko.md](https://github.com/BlueHeartsWorkShop/typed-firestore-odm/blob/main/docs/comparison.ko.md) |
| Interactive YAML Playground | 브라우저에서 YAML을 편집하고 생성되는 TypeScript를 즉시 미리보기 | [Playground (EN)](https://blueheartsworkshop.github.io/typed-firestore-odm/playground) | [플레이그라운드 (KO)](https://blueheartsworkshop.github.io/typed-firestore-odm/ko/playground) |
| API Reference | 전체 API 레퍼런스, 제약 조건, 예외, 트러블슈팅 FAQ | [api.md](https://github.com/BlueHeartsWorkShop/typed-firestore-odm/blob/main/docs/api.md) | [api.ko.md](https://github.com/BlueHeartsWorkShop/typed-firestore-odm/blob/main/docs/api.ko.md) |
| Architecture | 계층 아키텍처, 엔트리포인트 격리, 데이터 흐름 | [architecture.md](https://github.com/BlueHeartsWorkShop/typed-firestore-odm/blob/main/docs/architecture.md) | [architecture.ko.md](https://github.com/BlueHeartsWorkShop/typed-firestore-odm/blob/main/docs/architecture.ko.md) |
| Converters | 6모드 컨버터 파이프라인, 필드 보호, sentinel | [converters.md](https://github.com/BlueHeartsWorkShop/typed-firestore-odm/blob/main/docs/converters.md) | [converters.ko.md](https://github.com/BlueHeartsWorkShop/typed-firestore-odm/blob/main/docs/converters.ko.md) |
| Adapters | Admin, Web, Memory, 커스텀 어댑터 계약 | [adapters.md](https://github.com/BlueHeartsWorkShop/typed-firestore-odm/blob/main/docs/adapters.md) | [adapters.ko.md](https://github.com/BlueHeartsWorkShop/typed-firestore-odm/blob/main/docs/adapters.ko.md) |
| Schemas & Migrations | 스키마 설계, Zod/Valibot, `Timestamp`/`deleteField`, 무중단 마이그레이션 | [schemas-and-migrations.md](https://github.com/BlueHeartsWorkShop/typed-firestore-odm/blob/main/docs/schemas-and-migrations.md) | [schemas-and-migrations.ko.md](https://github.com/BlueHeartsWorkShop/typed-firestore-odm/blob/main/docs/schemas-and-migrations.ko.md) |
| Queries & Performance | 복합 색인, 과금/RPC 비용, 커서 페이지네이션, 스트리밍, 벌크 쓰기 튜닝 | [queries-and-performance.md](https://github.com/BlueHeartsWorkShop/typed-firestore-odm/blob/main/docs/queries-and-performance.md) | [queries-and-performance.ko.md](https://github.com/BlueHeartsWorkShop/typed-firestore-odm/blob/main/docs/queries-and-performance.ko.md) |
| Transactions & Errors | 트랜잭션, 원자성, 에러 카탈로그, 소프트 삭제 복구 | [transactions-and-errors.md](https://github.com/BlueHeartsWorkShop/typed-firestore-odm/blob/main/docs/transactions-and-errors.md) | [transactions-and-errors.ko.md](https://github.com/BlueHeartsWorkShop/typed-firestore-odm/blob/main/docs/transactions-and-errors.ko.md) |
| Testing | Memory vs Emulator 검증 매트릭스, 테스트 격리, 벤치마킹 | [testing.md](https://github.com/BlueHeartsWorkShop/typed-firestore-odm/blob/main/docs/testing.md) | [testing.ko.md](https://github.com/BlueHeartsWorkShop/typed-firestore-odm/blob/main/docs/testing.ko.md) |
| YAML 우선 가이드 | 런타임 YAML 로더, `odm.config.yaml`, `ref`, `$param` scope, hook, 시드, YAML 모델 문법, CLI, 프로그래밍 API | [yaml-codegen.md](https://github.com/BlueHeartsWorkShop/typed-firestore-odm/blob/main/docs/yaml-codegen.md) | [yaml-codegen.ko.md](https://github.com/BlueHeartsWorkShop/typed-firestore-odm/blob/main/docs/yaml-codegen.ko.md) |
| 레시피 | Firestore 작업에 적용할 수 있는 실전 패턴 | [recipes.md](https://github.com/BlueHeartsWorkShop/typed-firestore-odm/blob/main/docs/recipes.md) | [recipes.ko.md](https://github.com/BlueHeartsWorkShop/typed-firestore-odm/blob/main/docs/recipes.ko.md) |
| Releasing | 릴리스 체크리스트, 검증, 이중 언어 문서 정책 | [releasing.md](https://github.com/BlueHeartsWorkShop/typed-firestore-odm/blob/main/docs/releasing.md) | [releasing.ko.md](https://github.com/BlueHeartsWorkShop/typed-firestore-odm/blob/main/docs/releasing.ko.md) |
| Changelog | 버전 변경 이력과 릴리스 노트 | [CHANGELOG.md](https://github.com/BlueHeartsWorkShop/typed-firestore-odm/blob/main/CHANGELOG.md) | [CHANGELOG.ko.md](https://github.com/BlueHeartsWorkShop/typed-firestore-odm/blob/main/CHANGELOG.ko.md) |

## 기여 및 보안

환경 설정과 검증은 [CONTRIBUTING.md](https://github.com/BlueHeartsWorkShop/typed-firestore-odm/blob/main/CONTRIBUTING.md), 취약점 제보와 Firestore 보안 경계는 [SECURITY.md](https://github.com/BlueHeartsWorkShop/typed-firestore-odm/blob/main/SECURITY.md)를 참고하세요.

## 개발과 테스트

```sh
pnpm install
pnpm typecheck            # tsc --noEmit
pnpm build                # ESM + CJS + 타입 선언
pnpm test                 # 단위 테스트
pnpm bench                # Vitest v5 벤치마크 스위트 (인메모리)
pnpm test:emulator:exec   # Firestore Emulator 통합 테스트 (Java 25 필요)
pnpm check:release        # 버전, 변경 이력, 이중 언어 문서, exports 점검
```

## 엔지니어링 노트

설계 배경과 핵심 아키텍처 트레이드오프는 기술 블로그에서 자세히 다룹니다:

- [Firestore 꺼낼 때마다 타입 캐스팅하다 지쳐서 만든 ODM](https://blueheartsworkshop.github.io/notes/typed-firestore-odm.html)

## 라이선스

[MIT](https://github.com/BlueHeartsWorkShop/typed-firestore-odm/blob/main/LICENSE)
