[English](./architecture.md)

# 아키텍처

![아키텍처 개요](./images/architecture-overview-ko.svg)

`typed-firestore-odm`은 작은 adapter 인터페이스 위에 스키마 검증, 데이터 변환, 타입이 지정된 작업을 올린 구조다. core는 Firebase SDK를 import하지 않는다. SDK에 의존하는 코드는 모두 `FirestoreAdapter` 뒤에 있다.

관련 문서: [API 레퍼런스](./api.ko.md) · [컨버터](./converters.ko.md) · [어댑터](./adapters.ko.md) · [릴리스](./releasing.ko.md)

## 계층

```mermaid
flowchart TD
  subgraph Core["ODM core (src/core)"]
    Model --> Collection
    Model --> CollectionGroup
    Model --> ArchiveCollection
    Collection --> Document
    Collection --> TypedQuery
    CollectionGroup --> TypedQuery
    Tx["TypedTransaction / TypedBatch"] --> Document
  end

  Core --> Pipeline["Converter pipeline (src/converters)"]
  Pipeline --> Schema["Standard Schema v1 helpers (src/schema)"]
  Core --> Adapter["FirestoreAdapter (src/adapters/types.ts)"]

  Adapter --> Admin["createAdminAdapter → firebase-admin/firestore"]
  Adapter --> Web["createWebAdapter → firebase/firestore"]
  Adapter --> Memory["createMemoryAdapter → in-process Map"]
```

| 계층 | 소스 | 역할 |
| --- | --- | --- |
| Core | `src/core/` | 모델, 참조, 쿼리, 아카이브, 트랜잭션, 배치 |
| Converter pipeline | `src/converters/` | read filter, 필드 보호, 타임스탬프, 부모 ID, 검증 호출 |
| Schema helpers | `src/schema/` | Standard Schema v1 동기·비동기 검증 |
| Adapter | `src/adapters/` | 읽기, 쓰기, 쿼리, 트랜잭션, `FieldValue` sentinel 인코딩 |
| Types | `src/types/` | sentinel, 스키마 타입 추론, 경로 유틸리티 |
| Zod helpers | `src/zod/` | 선택적 스키마 헬퍼 |

core는 ODM sentinel이 담긴 일반 데이터를 adapter에 넘긴다. adapter는 각 sentinel을 SDK의 네이티브 값으로 바꾼다.

## 모듈 구성

`src/`에는 순환 import가 없으며, `src/core/`는 `src/adapters/`를 런타임에 import하지 않는다(adapter 타입만 사용).

| 모듈 | 내용 |
| --- | --- |
| `core/model-types.ts` | 모델 타입 정의와 추론 |
| `core/errors.ts` | `DocumentNotFoundError` |
| `core/query.ts` | `TypedQuery`, 페이지네이션과 스트리밍 |
| `core/references.ts` | `Collection`, `Document`, `ArchiveCollection` |
| `core/archiving.ts` | 참조와 트랜잭션이 공유하는 트랜잭션 아카이브 절차 |
| `types/object-path.ts` | core와 adapter가 공유하는 필드 경로 읽기·프로젝션 헬퍼 |
| `types/firestore-values.ts` | sentinel과 `TimestampLike` |
| `yaml/runtime-schema.ts` | YAML 필드 스키마를 Standard Schema v1로 컴파일 (`compileFieldSchema`, `compileModelSchemas`, `CompiledModelSchemas`) |
| `yaml/runtime-db.ts` | YAML 런타임 데이터베이스 빌더 및 시더 (`defineDatabaseFromYaml`, `loadDatabaseFromFile`, `buildModelsFromYaml`, `seedDatabase`, `SeedOptions`, `SeedResult`, `HookRegistry`, `TransformRegistry`, `RuntimeYamlOptions`, `LoadedModels`, `OdmConfig`, `FieldSpec`, `ModelSpec`, `ModelsConfig`, `SeedEntry`, `YamlScopeSpec`, `SchemaLibrary`) |

`core/collection.ts`, `core/document.ts`, `core/archive-collection.ts`는 위 모듈을 re-export만 한다.

`codegen/loader.ts`, `codegen/shorthand.ts`, `codegen/yaml-validator.ts` — YAML 코드젠 파이프라인 구성 요소.

## Entrypoint 분리

| Import | 내용 | 런타임 import |
| --- | --- | --- |
| `typed-firestore-odm` | core, types, schema 헬퍼, converters, adapter **타입**, memory adapter, **yaml** | Firebase SDK와 Zod 없음. `yaml` 런타임 패키지는 `./yaml` entrypoint에서만 필요함 (Standard Schema v1로 컴파일) |
| `@blueheartsworkshop/typed-firestore-odm/admin` | `createAdminAdapter` | `firebase-admin/firestore` |
| `@blueheartsworkshop/typed-firestore-odm/web` | `createWebAdapter` | `firebase/firestore` |
| `@blueheartsworkshop/typed-firestore-odm/memory` | `createMemoryAdapter`, `MemoryTimestamp`(루트에서도 export) | Firebase SDK와 Zod 없음 |
| `@blueheartsworkshop/typed-firestore-odm/yaml` | YAML 런타임: `defineDatabaseFromYaml`, `loadDatabaseFromFile`, `buildModelsFromYaml`, `seedDatabase`, 컴파일러 유틸리티 | `yaml` npm 패키지 런타임; YAML을 Standard Schema v1로 컴파일 — `zod`/`valibot` 필요 없음 |

- `firebase-admin`, `firebase` 및 `zod`는 선택적 peer dependency다. import하는 것만 설치하면 된다.
- 루트 entrypoint는 `createAdminAdapter`와 `createWebAdapter`를 re-export **하지 않는다**. 따라서 루트 import만으로는 브라우저 번들에 Admin SDK가 들어가지 않는다.
- 모든 entrypoint는 타입 선언과 함께 ESM과 CommonJS로 배포된다.
- `src/index.ts` / `dist/index.*`는 **100%** `firebase-admin`, `firebase`, `zod`, `yaml` dependencies가-free 상태를 유지한다.

## 읽기 데이터 흐름

```mermaid
sequenceDiagram
  participant App
  participant Doc as Document / TypedQuery
  participant A as Adapter
  participant P as ConverterPipeline
  participant S as Schema (get ?? base)

  App->>Doc: get()
  Doc->>A: getDocument / queryCollection
  A-->>Doc: snapshot
  Doc->>P: fromFirestoreRaw(data)
  Doc->>P: fromFirestoreGet(data, {id, path, parentId})
  P->>P: inject id (unless injectId: false)
  P->>P: apply readFilters in order
  P->>S: validate (unless validateOnGet: false)
  S-->>App: schema output
```

`getRaw()`는 `fromFirestoreRaw`에서 끝난다. 이 메서드는 저장된 데이터를 그대로 반환하므로 `id`도, filter도, 검증도 없다. 없는 문서는 `undefined`가 되거나(`Document`) 결과에서 빠진다(쿼리).

## 쓰기 데이터 흐름

```mermaid
flowchart LR
  create["create()"] --> c1["remove id (unless injectId: false)"] --> c2["validate (create ?? set ?? base)"] --> c3["add createdAt, updatedAt, parentalId"]
  set["set()"] --> s1["remove protected fields"] --> s2["validate, then remove protected fields again"] --> s3["add updatedAt"]
  merge["set(merge) / update()"] --> m1["remove protected fields"] --> s3
  c3 --> enc["Adapter encodes sentinels"]
  s3 --> enc
  enc --> db[(Firestore)]
```

Standard Schema v1에는 부분 검증이 없으므로 `update()`와 merge 쓰기는 **검증하지 않는다**.

archive와 restore는 각각 트랜잭션에서 실행된다.

```mermaid
sequenceDiagram
  participant App
  participant T as Transaction
  participant Src as Source collection
  participant Arc as Archive collection

  App->>T: archive()
  T->>Src: get
  T->>Arc: create (+ archivedAt, updatedAt)
  T->>Src: delete

  App->>T: restore(id, target)
  T->>Arc: get
  T->>Src: create (- archivedAt, + updatedAt)
  T->>Arc: delete
```

옮길 문서가 없으면 `DocumentNotFoundError`가 발생한다. 대상 위치에 문서가 이미 있으면 `create`가 실패하고 아무것도 옮겨지지 않는다.

## 경로 해석과 `parentalId`

경로는 빈 세그먼트를 버리는 `joinPath`로 정규화한다. 모델 이름, 아카이브 컬렉션 이름, 문서 ID는 각각 단일 세그먼트(비어 있지 않고 `/` 없음)여야 한다.

```text
users                                    Collection   parentId: undefined
users/ada                                Document     parentId: undefined
users/ada/posts                          Collection   parentId: "ada"
users/ada/posts/p1                       Document     parentId: "ada"
users/ada/posts/p1/comments              Collection   parentId: "p1"
users/ada/posts/p1/comments/c1           Document     parentId: "p1"
```

- `doc.subcollection(key)`는 `model.subcollections[key]`를 찾아 `<문서 경로>/<자식 모델 name>`을 만든다. 경로에는 key가 아니라 자식의 `name`이 쓰인다.
- `create` 시 바로 위 부모 문서 ID를 `parentalId`에 기록한다(`parentalIdField`로 이름 변경 또는 비활성화 가능). 직접 넘긴 값은 유지한다.
- `set`은 추가하지 않는다. 중첩 문서에 merge가 아닌 `set`을 하면, 데이터에 직접 넣지 않는 한 저장된 `parentalId`가 사라진다.
- 읽을 때 `parentId`는 snapshot 경로에서 구해 `readFilters`에 전달한다. 결과에 자동으로 추가하지는 않는다.
- `CollectionGroup`은 깊이에 상관없이 ID가 `model.name`인 모든 컬렉션을 조회한다. 결과마다 자체 `id`, `path`, `parentId`를 가진다. 우연히 이름이 같은 무관한 컬렉션도 포함된다.

형제 아카이브 경로는 마지막 컬렉션 세그먼트를 바꾼 것이다: `users/ada/posts` → `users/ada/archived_posts`.

## 트랜잭션과 배치의 원자성

| 작업 | Admin | Web | Memory |
| --- | --- | --- | --- |
| 트랜잭션 | 네이티브 | 네이티브. 쓰기는 callback이 반환할 때까지 버퍼링 | 낙관적 동시성, 최대 5회 시도 |
| 배치 | 네이티브 `WriteBatch` | `WriteBatch`, `create`가 있으면 트랜잭션 | 저장소 복사본에 전부 적용하거나 전부 취소 |
| 이미 있는 문서에 `create` | 실패 | 실패 | 실패 |

Web SDK의 트랜잭션과 배치에는 `create`가 없다. 그래서 Web adapter는 다음과 같이 처리한다.

1. 트랜잭션 안에서 모든 `create` 대상을 읽는다.
2. 하나라도 있으면 `Document already exists: <path>`를 던진다.
3. 버퍼링한 쓰기를 모두 적용하며, `create`는 `set`으로 수행한다.

따라서 `create`가 포함된 Web 배치는 서버 연결과 생성 경로에 대한 읽기 권한이 필요하다. [어댑터](./adapters.ko.md)를 참고한다.

모든 typed 트랜잭션에 적용되는 규칙:

- 모든 읽기를 첫 쓰기보다 먼저 한다. `tx.archive()`는 읽은 뒤 쓰므로 둘 다에 해당한다. 다른 읽기를 모두 마친 뒤, 트랜잭션당 최대 한 번 호출한다.
- 경합이 생기면 callback이 두 번 이상 실행될 수 있다. 부수 효과를 넣지 않는다.
- 모든 참조는 트랜잭션·배치와 같은 adapter 인스턴스를 써야 하며, 다르면 `TypeError`가 발생한다.
