[English](./architecture.md)

# 아키텍처

![아키텍처 개요](./images/architecture-overview-ko.svg)

`typed-firestore-odm`은 최소한의 `FirestoreAdapter` 계약 위에 스키마 검증, 6-모드 데이터 변환, 선언형 YAML 모델링, 타입 안전 Firestore 연산을 쌓아 올린 구조다. 코어는 **Firebase SDK, Zod, Valibot, `yaml`을 절대 import하지 않으며**, 모든 런타임 의존성은 전용 서브패스 엔트리포인트 뒤로 격리되어 있다.

관련 문서: [컨버터](./converters.ko.md) · [어댑터](./adapters.ko.md) · [YAML-First 가이드](./yaml-codegen.ko.md) · [트랜잭션과 에러](./transactions-and-errors.ko.md) · [API 레퍼런스](./api.ko.md)

::: tip 핵심 아키텍처 불변식 (Architectural Invariants)
1. **제로 SDK 코어**: `src/index.ts`(`dist/index.*`)는 `@standard-schema/spec`(타입 명세) 외 어떤 런타임 의존성도 갖지 않는다. 브라우저 번들에서 루트 패키지를 import해도 `firebase-admin`, `zod`, `yaml`이 유입될 수 없다.
2. **경계 전용 검증**: 데이터는 읽기·쓰기 경계에서만 Standard Schema v1(`Zod v4`, `Valibot`, `ArkType` 또는 YAML 컴파일 스키마)으로 검증하며 내부 핫패스의 불필요한 복사를 배제한다.
3. **SDK 독립 Sentinel**: 코어는 순수 객체 형태의 ODM sentinel(`serverTimestamp()`, `increment()`, `arrayUnion()`, `arrayRemove()`, `deleteField()`)을 생성하고, 각 어댑터가 I/O 경계에서 네이티브 SDK 값으로 인코딩한다.
4. **어댑터 간 완전 동등성**: 모델, 쿼리, 트랜잭션, 배치, 소프트 삭제, 벌크 청킹이 Admin SDK, Web SDK, `MemoryAdapter` 전반에서 동일한 의미론으로 동작한다.
:::

<ArchitectureExplorer locale="ko" />

## 1. 계층 아키텍처 및 의존성 그래프

`src/` 내부의 모든 모듈은 **순환 import 0개**를 유지하며 위에서 아래로 단방향으로 흐른다. `src/core/`는 `src/adapters/types.ts`의 TypeScript 타입만 참조하며 어떤 어댑터 구현체도 런타임에 import하지 않는다.

```mermaid
flowchart TD
  subgraph Authoring["01 · 모델 선언 및 스키마 계층"]
    DM["defineModel() + Standard Schema v1"]
    YR["./yaml 런타임 로더 (compileModelSchemas)"]
    CG["./codegen + CLI (4종 아티팩트 컴파일러)"]
  end

  subgraph Core["02 · 제로 의존성 코어 (src/core)"]
    DB["Database / Model"] --> Col["Collection / Document"]
    DB --> CGp["CollectionGroup"]
    DB --> Arc["ArchiveCollection"]
    Col --> Q["TypedQuery (커서 페이지네이션 & 스트림)"]
    CGp --> Q
    Tx["TypedTransaction / TypedBatch"] --> Col
    Bulk["Bulk 엔진 (500-op 자동 청킹)"] --> Tx
  end

  subgraph Pipeline["03 · 6-모드 컨버터 및 스키마 계층"]
    CP["ConverterPipeline (src/converters)"]
    Mig["읽기 마이그레이션 & SoftDelete"]
    TP["Touched-Path & 불변 필드 가드"]
    SS["Standard Schema v1 헬퍼 (src/schema)"]
    CP --> Mig
    CP --> TP
    CP --> SS
  end

  subgraph Adapters["04 · 어댑터 계약 및 교체 가능한 백엔드"]
    IF["FirestoreAdapter (src/adapters/types.ts)"]
    Admin["./admin → firebase-admin/firestore"]
    Web["./web → firebase/firestore"]
    Mem["./memory → 인프로세스 Map"]
    IF --> Admin
    IF --> Web
    IF --> Mem
  end

  DM --> DB
  YR --> DB
  CG -. "TS · Rules · Indexes · Fixtures 생성" .-> DM
  Core --> CP
  Core --> IF
```

| 계층 | 디렉터리 | 핵심 책임 | 런타임 의존성 |
| --- | --- | --- | --- |
| 모델 선언 (TS) | `src/core/model.ts`, `src/zod/` | `defineModel()`, `createDatabase()`, 선택적 Zod `timestampSchema()` | 없음 (`./zod`만 `zod` 사용) |
| 모델 선언 (YAML) | `src/yaml/`, `src/codegen/`, `src/cli/` | 런타임 YAML→Schema v1 컴파일러, 정적 4종 아티팩트 코드젠, CLI (`init`, `generate`, `validate`, `seed`) | `yaml` (`./yaml`, `./codegen`, CLI에만 격리) |
| 코어 | `src/core/` | 모델, 참조, 쿼리, 커서 페이지네이션, 스트리밍, 아카이브, 트랜잭션, 배치, 청킹 벌크 쓰기 | 없음 |
| 컨버터 파이프라인 | `src/converters/` | 6-모드 변환, 읽기 마이그레이션, 소프트 삭제, touched-path 검증, 보호 필드 제거, sentinel 처리 | 없음 |
| 스키마 헬퍼 | `src/schema/` | Standard Schema v1 동기·비동기 검증 및 `SchemaValidationError` | `@standard-schema/spec` |
| 어댑터 계층 | `src/adapters/` | CRUD, 쿼리 실행, `getMany`, `count`/`aggregate`, 트랜잭션, 배치, sentinel 인코딩 | `firebase-admin` (`./admin`) 또는 `firebase` (`./web`) |
| 공용 타입 | `src/types/` | 엄격한 dot-path 타입, `FieldPath`, `TimestampLike`, 프로토타입 안전 속성 헬퍼, 경로 정규화 | 없음 |

## 2. 7개 엔트리포인트 격리 및 트리 쉐이킹

패키지는 **7개의 독립 서브패스 엔트리포인트**(ESM + CJS 듀얼 빌드 및 `.d.mts`/`.d.cts` 타입 선언)와 `typed-firestore-odm` CLI 바이너리를 제공한다. `package.json`에 `"sideEffects": ["./dist/cli.mjs"]`가 선언되어 번들러가 미사용 코드를 공격적으로 트리 쉐이킹할 수 있다.

| 엔트리포인트 | 제공 기능 | 런타임 import | 대상 환경 |
| --- | --- | --- | --- |
| `@blueheartsworkshop/typed-firestore-odm` | 코어, 타입, 스키마 헬퍼, `ConverterPipeline`, 어댑터 **타입**, `createMemoryAdapter`, `MemoryTimestamp`, sentinel | `@standard-schema/spec` 단독 (Firebase·Zod·`yaml` 없음) | Node.js, Browser, Edge |
| `@blueheartsworkshop/typed-firestore-odm/admin` | `createAdminAdapter` | `firebase-admin/firestore` | Node.js 서버 / Cloud Functions |
| `@blueheartsworkshop/typed-firestore-odm/web` | `createWebAdapter` | `firebase/firestore` | 브라우저 / Web 클라이언트 |
| `@blueheartsworkshop/typed-firestore-odm/memory` | `createMemoryAdapter`, `MemoryTimestamp` (루트에서도 re-export) | 없음 | 유닛 테스트, 로컬 개발, CI |
| `@blueheartsworkshop/typed-firestore-odm/yaml` | `defineDatabaseFromYaml`, `loadDatabaseFromFile`, `buildModelsFromYaml`, `seedDatabase`, `compileFieldSchema`, `compileModelSchemas`, YAML 로더 | `yaml` (`zod`/`valibot` 불필요) | Node.js 및 브라우저(문자열 API) |
| `@blueheartsworkshop/typed-firestore-odm/codegen` | `generateFromYaml`, `generateTypeScript`, `generateRulesFromYaml`, `generateIndexesFromYaml`, `generateFixturesFromYaml`, `loadOdmConfig` | `yaml` | Node.js, 빌드 스크립트, CI |
| `@blueheartsworkshop/typed-firestore-odm/zod` | `timestampSchema` 및 Zod 헬퍼 | `zod` | Node.js, 브라우저 |
| `typed-firestore-odm` (CLI 바이너리) | `init`, `generate`, `validate`, `seed` (`./dist/cli.mjs`) | `yaml` + Node 내장 모듈 | 로컬 개발 및 CI 파이프라인 |

::: info 왜 루트에서 Admin/Web 어댑터를 re-export하지 않는가
`firebase-admin`, `firebase`, `zod`, `valibot`은 모두 선택적 `peerDependencies`다. 루트 엔트리포인트가 `createAdminAdapter`나 `createWebAdapter`를 re-export하지 않으므로, 브라우저 번들이 루트와 `./web`을 import하더라도 `firebase-admin`이나 Node 내장 모듈이 번들에 섞여 들어갈 수 없다.
:::

## 3. YAML-First 이중 경로 아키텍처 (v0.5.0)

`v0.5.0`에서는 단일 선언형 YAML 소스(`models.yaml`, 디렉터리 로드, 또는 `include`를 포함한 `odm.config.yaml`)가 **두 개의 상호 보완적 실행 경로**로 연결된다. 두 경로는 동일한 파서, 단축 문법(shorthand) 해석기, 교차 모델 검증기(`src/codegen/parser.ts`, `loader.ts`, `shorthand.ts`, `yaml-validator.ts`)를 공유한다.

```mermaid
flowchart LR
  YAML["models.yaml / odm.config.yaml\n(fields, ref(), $param scopes, rules, indexes, seeds)"]
  Parse["공유 로더 및 검증기\n(loader.ts · shorthand.ts · yaml-validator.ts)"]

  YAML --> Parse

  subgraph PathA["Path A · Zero-Codegen 런타임 (./yaml)"]
    Comp["compileModelSchemas()\n→ Standard Schema v1"]
    RDB["defineDatabaseFromYaml()\n+ HookRegistry / TransformRegistry"]
    Seed["seedDatabase()\n(Memory / Emulator / Live)"]
    Comp --> RDB --> Seed
  end

  subgraph PathB["Path B · 정적 4종 아티팩트 CLI (./codegen)"]
    TS["models.gen.ts\n(Zod v4 / Valibot + defineModel)"]
    Rules["firestore.rules\n(필드 및 접근 제어 규칙)"]
    Idx["firestore.indexes.json\n(복합 색인 + 예외 + TTL)"]
    Fix["fixtures.gen.ts\n(타입 안전 테스트 팩토리)"]
  end

  Parse --> Comp
  Parse --> TS
  Parse --> Rules
  Parse --> Idx
  Parse --> Fix
```

| 비교 항목 | Path A: 런타임 로더 (`./yaml`) | Path B: 정적 코드젠 (`./codegen` / CLI) |
| --- | --- | --- |
| 빌드·코드젠 단계 | 없음 — 런타임에 YAML을 직접 로드 | 개발/CI 시 `typed-firestore-odm generate` 실행 |
| 검증 엔진 | 내장 컴파일러(`compileFieldSchema`)가 Standard Schema v1을 직접 생성 | 네이티브 `Zod v4` 또는 `Valibot` 스키마 코드 생성 |
| TypeScript 자동완성 | 런타임 기반 (`LoadedModels` + 타입 레지스트리) | 모든 필드와 dot-path에 대한 완전한 정적 IDE 자동완성 |
| Security Rules & Indexes | 런타임 생성 없음 | `--rules --indexes --fixtures`로 드리프트 0% 동시 생성 |
| 추가 런타임 의존성 | `yaml` 단독 (`zod`/`valibot` 불필요) | `zod` 또는 `valibot` (런타임 `yaml` 불필요) |
| 적합한 시나리오 | 빠른 프로토타이핑, 동적 스키마 서비스, 최소 의존성 운영 | 엄격한 정적 타입과 Rules/Indexes CI 게이트가 필요한 프로덕션 팀 |

## 4. 모듈 구성 및 의존성 규칙

각 소스 디렉터리는 명확하고 검증 가능한 단일 경계를 담당한다.

| 모듈 | 주요 파일 | 구성 요소 및 불변식 |
| --- | --- | --- |
| `src/core/` | `database.ts`, `model.ts`, `model-types.ts`, `schema-builder.ts` | `defineModel`, `createDatabase`, 모델 타입 추론, 타입 지정 컬렉션·서브컬렉션 레지스트리 |
| `src/core/` | `references.ts`, `collection-group.ts`, `query.ts`, `archiving.ts` | `Collection`, `Document`, `ArchiveCollection`, `CollectionGroup`, `TypedQuery`(커서 페이지네이션, `stream()`, `getMany`, `count`/`aggregate`), 트랜잭션 아카이브·복원 |
| `src/core/` | `transaction.ts`, `bulk.ts`, `conversion.ts`, `errors.ts` | `TypedTransaction`, `TypedBatch`, 500-op 청킹 벌크 라이터(`PartialBulkWriteError`), 경로·세그먼트 검증, `DocumentNotFoundError` |
| `src/converters/` | `pipeline.ts`, `migrations.ts`, `soft-delete.ts`, `sentinels.ts`, `touched-validation.ts` | 6-모드 `ConverterPipeline`, 선언형 읽기 마이그레이션, 인플레이스 소프트 삭제(`active()`/`trashed()`), sentinel 인식 검증, touched-path 부분 업데이트 엔진 |
| `src/schema/` | `standard-schema.ts` | Standard Schema v1 동기·비동기 실행 (`validateSchema`, `safeValidateSchema`, `SchemaValidationError`) |
| `src/adapters/` | `types.ts`, `shared.ts`, `admin.ts`, `web.ts`, `memory.ts` | `FirestoreAdapter` 계약, 반복형 sentinel 인코더(`createEncoder`), Admin·Web·Memory 구현체 |
| `src/types/` | `field-paths.ts`, `firestore-values.ts`, `firestore.ts`, `object-path.ts`, `paths.ts`, `plain-object.ts`, `schema.ts` | 엄격한 dot-path 타입, sentinel 타입, `TimestampLike`, `joinPath`, 프로토타입 안전 속성 유틸리티 |
| `src/yaml/` | `runtime-schema.ts`, `runtime-db.ts` | `compileFieldSchema`, `compileModelSchemas`, `defineDatabaseFromYaml`, `loadDatabaseFromFile`, `buildModelsFromYaml`, `seedDatabase` |
| `src/codegen/` | `loader.ts`, `parser.ts`, `shorthand.ts`, `yaml-validator.ts`, `generator.ts`, `rules.ts`, `fixtures.ts`, `types.ts` | 다중 파일 `include` 및 `odm.config.yaml` 로더, ReDoS 하드닝 단축 문법 파서, `ref(target)`·`$param` 검증기, 4종 아티팩트 생성기 |
| `src/cli/` | `index.ts` | `typed-firestore-odm` CLI 진입점 (`init`, `generate`, `validate`, `seed`) |
| `src/zod/` | `index.ts` | 선택적 Zod 헬퍼 (`timestampSchema`) |

`core/collection.ts`, `core/document.ts`, `core/archive-collection.ts`는 부모-자식 참조 클래스 간 순환 import를 막기 위해 `core/references.ts`를 얇게 re-export하는 파사드다.

## 5. 6-모드 컨버터 파이프라인

애플리케이션 코드와 `FirestoreAdapter` 사이를 오가는 모든 데이터는 `ConverterPipeline`을 통과하며, 연산 성격에 따라 6개 모드(`raw`, `get`, `create`, `set`, `update`, `archive`)로 분기된다.

### 읽기 데이터 흐름 (`raw` vs `get`)

```mermaid
sequenceDiagram
  participant App
  participant Doc as Document / TypedQuery
  participant A as FirestoreAdapter
  participant P as ConverterPipeline
  participant M as Migrations & Filters
  participant S as Standard Schema v1

  App->>Doc: get() / getRaw()
  Doc->>A: getDocument / queryCollection
  A-->>Doc: DocumentSnapshotLike
  alt getRaw() — mode: raw
    Doc->>P: fromFirestoreRaw(data)
    P-->>App: 저장된 원본 객체 (id 주입·마이그레이션·검증 생략)
  else get() / query — mode: get
    Doc->>P: fromFirestoreGet(data, { id, path, parentId })
    P->>P: id 주입 (injectId: false 제외)
    P->>M: 선언형 마이그레이션 적용 (schemaVersion)
    M->>M: readFilters → transforms.read → hooks.afterRead
    M->>S: (schemas.get ?? schemas.base) 검증
    S-->>App: 검증된 출력 객체
  end
```

- `getRaw()`는 `fromFirestoreRaw`에서 즉시 종료되므로 스키마 검증 오버헤드 없이 레거시 문서를 점검하거나 마이그레이션 단계를 디버깅할 때 유용하다.
- 존재하지 않는 문서는 `Document.get()`에서 `undefined`를 반환하고(`getOrThrow()`는 `DocumentNotFoundError`), 쿼리 결과에서는 제외된다.
- 선언형 `migrations`(`rename`, `copy`, `default`, `coerce`, `drop`)는 메모리에서 버전 순으로 적용되며 읽기 중 숨겨진 쓰기를 발생시키지 않는다.

### 쓰기 데이터 흐름 (`create`, `set`, `update`, merge)

```mermaid
flowchart LR
  create["create()"] --> c1["id 제거 (injectId: false 제외)"] --> c2["beforeCreate → writeFilters → transforms.write"] --> c3["검증 (create ?? set ?? base)"] --> c4["createdAt, updatedAt, parentalId 주입"]

  set["set() (전체 교체)"] --> s1["1차 보호 필드 제거"] --> s2["beforeSet → writeFilters → transforms.write"] --> s3["검증 (set ?? base) → 2차 제거"] --> s4["updatedAt 주입"]

  merge["set(merge) / update()"] --> m1["assertNoPathConflicts() + 불변 정책"] --> m2["beforeUpdate → writeFilters → transforms.write"] --> m3["touched-path fieldSchemas 검증 + mergeFields 필터링"] --> s4

  c4 --> enc["Adapter가 ODM sentinel 인코딩\n(반복형 WeakSet DFS)"]
  s4 --> enc
  enc --> db[("Firestore / Memory")]
```

::: warning 부분 업데이트 및 merge 의미론
Standard Schema v1에는 부분 객체(partial object) 검증 프로토콜이 없다. `update()`와 merge `set()`에서 안전성을 포기하지 않기 위해 파이프라인은 3중 방어막을 적용한다.
1. **경로 충돌 차단 (`assertNoPathConflicts`)**: `{ a: { b: 1 }, 'a.b': 2 }`처럼 조상-후손이 겹치는 페이로드를 즉시 거부한다.
2. **불변·보호 필드 방어**: `immutableFields`와 `ignoreAttributesAtUpdate`에 속한 필드를 제거하거나 거부(`onImmutableUpdate: 'strip' | 'error'`)하며, `options.mergeFields`에서도 보호 필드를 필터링해 Admin·Web·Memory 동작을 일치시킨다.
3. **Touched-path 검증 (`fieldSchemas`)**: 페이로드에 실제로 포함된 dot-path(단일 세그먼트 와일드카드 `'scores.*'` 포함)만 골라 검증하며 `unknownUpdatePath: 'allow' | 'strip' | 'error'`와 Zod v4 `int` / `int32` / `uint32` 포맷을 지원한다.
:::

### 아카이브 및 복원 흐름 (`archive` 모드)

`archive()`와 `restore()`는 단일 트랜잭션 내에서 실행되므로 이동 도중 문서가 중복되거나 유실되지 않는다.

```mermaid
sequenceDiagram
  participant App
  participant T as TypedTransaction
  participant Src as 원본 컬렉션
  participant Arc as 형제 아카이브 컬렉션

  App->>T: doc.archive()
  T->>Src: get(sourcePath)
  alt 문서 없음
    T-->>App: DocumentNotFoundError 발생
  else 문서 존재
    T->>Arc: create(archivePath, data + archivedAt + updatedAt)
    T->>Src: delete(sourcePath)
  end

  App->>T: archive.restore(id, target, { migrate, validate })
  T->>Arc: get(archivePath)
  T->>Src: create(targetPath, data - archivedAt + updatedAt)
  T->>Arc: delete(archivePath)
```

- 대상 경로에 문서가 이미 존재하면 `create`가 원자적으로 실패하며 원본 문서는 그대로 유지된다.
- 컬렉션을 이동하지 않고 제자리에서 논리 삭제하려면 `softDelete`(`doc.softDelete()`, `doc.restore()`, `active()` / `trashed()` 스코프)를 사용한다.

## 6. 경로 해석, 서브컬렉션 및 `parentalId`

모든 경로는 빈 세그먼트를 제거하는 `joinPath`로 정규화한다. 컬렉션 이름, 아카이브 이름, 문서 ID는 각각 검증된 단일 세그먼트(비어 있지 않고 `/`, `.`, `..`, `\0`, `/^__.*__$/` 예약어 금지)여야 한다.

```text
users                                    Collection   parentId: undefined
users/ada                                Document     parentId: undefined
users/ada/posts                          Collection   parentId: "ada"
users/ada/posts/p1                       Document     parentId: "ada"
users/ada/posts/p1/comments              Collection   parentId: "p1"
users/ada/posts/p1/comments/c1           Document     parentId: "p1"
```

- **서브컬렉션 해석**: `doc.subcollection(key)`는 `model.subcollections[key]`를 조회해 `<문서 경로>/<child.name>`을 구성한다. Firestore 경로에는 TypeScript 프로퍼티 key가 아니라 자식 모델의 `name`이 쓰인다.
- **`parentalId` 생명주기**:
  - `create()` 시 바로 위 부모 문서 ID가 `parentalId`에 자동 기록된다(`parentalIdField`로 이름 변경 또는 비활성화 가능). 직접 전달한 값은 유지된다.
  - 비-merge `set()`은 `parentalId`를 자동 재주입하지 않으므로, 중첩 문서를 전체 교체할 때는 페이로드에 포함해야 한다.
  - `get()` 시에는 스냅샷 경로에서 `parentId`를 계산해 `ReadContext`로 `readFilters`, `transforms.read`, `hooks.afterRead`에 전달한다.
- **`CollectionGroup` 범위**: 깊이와 무관하게 ID가 `model.name`인 모든 컬렉션을 조회한다. 각 결과는 자체 `id`, `path`, 계산된 `parentId`를 가지며, 우연히 이름이 같은 무관한 컬렉션도 함께 포함될 수 있다.
- **형제 아카이브 경로**: 마지막 컬렉션 세그먼트만 치환한다(`users/ada/posts` → `users/ada/archived_posts`).

## 7. 트랜잭션, 배치 및 청킹 벌크 엔진

### 어댑터 동시성·원자성 매트릭스

| 작업 | Admin (`./admin`) | Web (`./web`) | Memory (`./memory`) |
| --- | --- | --- | --- |
| 트랜잭션 | 네이티브 Firestore 트랜잭션 | 네이티브 트랜잭션; 콜백 반환 전까지 쓰기 버퍼링 | 낙관적 동시성 제어, 최대 5회 재시도 |
| 배치 | 네이티브 `WriteBatch` | 네이티브 `WriteBatch`; `create()`가 포함되면 트랜잭션으로 자동 승격 | 저장소 스냅샷 복사본 기반 All-or-Nothing 커밋 |
| 기존 문서에 `create` | 원자적 실패 | 원자적 실패 (`Document already exists: <path>`) | 원자적 실패 |
| `getMany` | 네이티브 `firestore.getAll(...)` | 병렬 `getDoc(...)` 팬아웃 | 인메모리 Map 동기 조회 |
| `count` / `aggregate` | 네이티브 서버 집계 | 네이티브 서버 집계 | 일치 문서 대상 인프로세스 계산 |

#### Web 배치에 `create()`가 포함될 때 트랜잭션으로 승격되는 이유

Firebase Web SDK의 `Transaction`과 `WriteBatch`에는 `create()` 메서드가 없다. Admin SDK와 동일한 의미론을 유지하기 위해 Web 어댑터는 다음 절차를 수행한다.

1. Firestore 트랜잭션 안에서 모든 `create` 대상 경로를 먼저 읽는다.
2. 하나라도 이미 존재하면 `Document already exists: <path>`를 던진다.
3. 버퍼링된 모든 쓰기를 커밋하며 각 `create`는 트랜잭션 내 `set`으로 적용한다.

따라서 `create()`가 포함된 Web 배치는 활성 서버 연결과 대상 경로에 대한 읽기 권한이 필요하다. 자세한 내용은 [어댑터](./adapters.ko.md)를 참고한다.

#### 모든 typed 트랜잭션의 공통 규칙

- 모든 읽기를 첫 쓰기보다 먼저 수행한다. `tx.archive()`는 읽은 뒤 쓰므로 둘 다에 해당하며, 다른 모든 읽기를 마친 뒤 트랜잭션당 최대 한 번 호출해야 한다.
- 경합 시 콜백이 여러 번 재실행될 수 있으므로 부수 효과가 없는 멱등 로직으로 작성한다.
- 트랜잭션·배치에 참여하는 모든 참조는 **동일한 `FirestoreAdapter` 인스턴스**를 사용해야 하며, 서로 다른 어댑터를 섞으면 `TypeError`가 발생한다.

### 청킹 벌크 쓰기 엔진 (`src/core/bulk.ts`)

Firestore는 단일 배치당 쓰기 횟수를 500회로 제한한다. 벌크 엔진(`bulkCreate`, `bulkSet`, `bulkUpdate`, `bulkDelete`)은 대량 작업을 안전하게 분할 처리한다.

- **어댑터 인식 청크 크기**: `resolveAdapterBatchLimit()`가 `chunkSize`를 `Math.min(500, adapter.capabilities.maxBatchWrites)`(생성 작업은 `maxBatchCreateWrites`까지 반영)로 자동 제한한다.
- **제한된 동시성**: 기본은 순차 실행(`concurrency: 1`)이며 필요 시 최대 `concurrency`개 워커로 병렬 처리한다.
- **결정론적 부분 실패 보고**: 특정 청크가 실패하면 아직 시작되지 않은 청크를 중단하고, `PartialBulkWriteError`에 `succeededIds`, `failedChunks`(인덱스·ID·에러), `skippedIds`를 정확히 담아 멱등 재시도를 지원한다.

## 8. 보안 및 프로덕션 하드닝 경계

코어와 코드젠의 모든 비신뢰 입력 경계는 명시적으로 하드닝되어 있으며 회귀 테스트(`tests/unit/hardening.test.ts`)로 검증된다.

| 위협 벡터 | 방어 메커니즘 | 적용 위치 |
| --- | --- | --- |
| 경로 순회 및 예약 세그먼트 | `.`, `..`, 빈 세그먼트, NULL 바이트(`\0`), Firestore 예약어 `/^__.*__$/`(`__proto__`, `__name__`) 즉시 거부 | `src/core/conversion.ts`, `src/core/references.ts`, `src/codegen/` |
| 프로토타입 오염 | `Object.defineProperty` 기반 `setOwnProperty` / `setOwnValue` 및 `isSafeTopLevelFieldName`을 변환·`createDatabase`·집계 맵 전반에 적용 | `src/types/plain-object.ts`, `src/converters/`, `src/adapters/` |
| 순환 참조·깊은 중첩 입력 | `containsSentinel`의 반복형 `WeakSet` DFS와 `createEncoder`·`MemoryAdapter.cloneValue`의 조상 순환 감지 | `src/adapters/shared.ts`, `src/adapters/memory.ts` |
| YAML / Security Rules ReDoS | 단축 문법 파서 및 Firestore Rules 표현식 검증기에서 백트래킹 폭발 정규식 제거 | `src/codegen/shorthand.ts`, `src/codegen/rules.ts` |
| `mergeFields`를 통한 불변 필드 우회 | 보호 필드 2중 제거(검증 전·후) 및 `options.mergeFields`에서 보호 경로 자동 필터링 | `src/converters/pipeline.ts`, `src/converters/touched-validation.ts` |
| 페이지네이션 중복 시작 경계 | `paginate()` / `stream()`에 커서가 전달되면 기존 `startAt`/`startAfter`를 제거하고 `endAt`/`endBefore`만 보존 | `src/core/query.ts` |

## 9. 아키텍처 트레이드오프 (설계 결정)

| 설계 선택 | 채택 이유 | 감수한 트레이드오프 |
| --- | --- | --- |
| **직접 SDK 래핑 대신 어댑터 인터페이스** | 코어를 100% SDK 독립으로 유지하고 밀리초 단위 인메모리 테스트와 브라우저 번들 보호를 달성 | `FirestoreAdapter`에 없는 SDK 전용 기능은 하위 네이티브 Firestore 인스턴스로 탈출해 호출해야 함 |
| **자체 DSL 대신 Standard Schema v1 채택** | Zod v4, Valibot, ArkType을 어댑터 보일러플레이트나 버전 종속 없이 그대로 연결 | Standard Schema v1에 부분 검증이 없어 `update()`를 위해 `fieldSchemas` touched-path 엔진을 별도 구현 |
| **YAML 이중 경로 (`./yaml` + `./codegen`)** | 코드젠 없는 런타임으로 빠르게 시작하고, 스키마 재작성 없이 정적 TypeScript + Rules + Indexes로 확장 가능 | 런타임 컴파일러와 정적 생성기의 동등성을 유지하기 위해 공용 파서·검증기 불변식을 엄격히 관리 |
| **Web 어댑터의 트랜잭션 `create()` 에뮬레이션** | 모든 환경에서 Admin SDK와 완전히 동일한 strict create-only 의미론 보장 | `create()`가 포함된 Web 배치는 온라인 연결과 대상 경로에 대한 읽기 권한이 필요 |
