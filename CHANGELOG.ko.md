# 변경 이력

[English](https://github.com/BlueHeartsWorkShop/typed-firestore-odm/blob/main/CHANGELOG.md)

이 프로젝트의 주요 변경 사항을 기록합니다. 형식은 [Keep a Changelog](https://keepachangelog.com/ko/1.1.0/)를 따르며, 버전은 [Semantic Versioning](https://semver.org/lang/ko/spec/v2.0.0.html)을 준수합니다.

## [1.2.0] - 2026-12-31

### 추가
- **프레임워크 바인딩 안정 키 및 SSR 가드**:
  - 코어 `TypedQuery.toKey()` 추가: 어댑터/소스·모델 식별자, 대상 경로, `collectionGroup` 여부, 부모 ID, soft-delete/archive 모드, 직렬화 제약, `nearest` 스펙을 `snapshotRawKey`로 결합한 결정적 키 생성.
  - `./react`: `documentKey()` 및 `queryKey()` 공개. `useDocument`/`useQuery`가 참조 동일성 대신 논리적 키로 스토어를 메모이제이션해 인라인 `col.doc(id)`·`col.where(...)` 호출 시 불필요한 재구독 방지.
  - `./vue`: `VueStoreOptions.ssr` 및 `isVueSsr()`(`getCurrentInstance()?.isInSSRComponentSetup` 기반, Node 테스트 비파괴) SSR 가드를 추가해 SSR 시 구독 없이 `getServerSnapshot()` 반환. `useReactiveStore`가 `.stop()` 핸들을 포함한 `ReactiveStoreRef` 반환.
  - `./svelte`: 런타임 프레임워크 import 0개를 유지하며 `SvelteStoreOptions.ssr` / `SvelteReadOptions` 추가(`ssr: true`일 때 리스너 없이 `getServerSnapshot()` 방출).
- **`doctor` 복합/벡터 인덱스 엄격 검증 (`./codegen`, CLI)**:
  - `missing-composite-index`가 prefix 필드 종류(`equality` / `array`), `orderBy` 필드 순서 및 정렬 방향(`asc`/`desc`), 부등식 필드 배치까지 엄격히 검증하고 기대 인덱스 형식을 제안.
  - `invalid-vector-config`(error) 규칙 추가: `scope.nearest`가 벡터 필드가 아니거나 Firestore 허용 범위(정수 `1..2048`)를 벗어난 벡터 차원을 감지.
  - `missing-vector-index`가 `vectorConfig`를 생성하지 않는 일반 `asc`/`desc`/`array` 인덱스도 경고하도록 개선, `autoIndexes` 미활성 사전 필터 `nearest` 스코프 경고 추가.
  - `DoctorOptions.sourceFile`을 `DoctorReport.sourceFile` 및 `formatDoctorReport`(텍스트/JSON)에 연결.

### 개선
- **패키징 및 Playground 폴리싱**:
  - `tsdown.config.ts` `neverBundle`에 `'svelte'` 추가.
  - `YamlPlayground.vue` 컴파일을 `baseCompiled`와 `indexesCompiled`로 분리해 `autoIndexes` 토글 시 `indexes` 탭만 재계산.
  - `CHANGELOG.md` 및 `CHANGELOG.ko.md` 하단 compare 링크를 `v1.2.0`까지 최신화.

## [1.1.0] - 2026-12-31

### 추가
- **프레임워크 반응형 바인딩 (`./react`, `./vue`, `./svelte`)**:
  - `@blueheartsworkshop/typed-firestore-odm/react`: React `useSyncExternalStore` 기반 `useReactiveStore`, `useDocument`, `useQuery`, `optionsKey` (StrictMode 안전, 언마운트 시 공유 스토어 `dispose()` 미호출).
  - `@blueheartsworkshop/typed-firestore-odm/vue`: `shallowRef` + `watchEffect(onCleanup)` + `toValue` 기반 `useReactiveStore`, `useDocument`, `useQuery` 컴포저블 (소스 변경·스코프 해제 시 자동 구독 해제).
  - `@blueheartsworkshop/typed-firestore-odm/svelte`: 런타임 프레임워크 import 0개인 Svelte readable 스토어 어댑터(`toSvelteStore`, `documentStore`, `queryStore`, 동기 초기 emit 및 중복 방어 포함).
  - 선택적 `peerDependencies`(`react >= 18`, `vue >= 3.3`, `svelte >= 4`) 추가, 코어 `dependencies`는 `@standard-schema/spec` 단독 유지.
- **CLI `doctor` 명령 (`typed-firestore-odm doctor [input] [--json] [--strict]`)**:
  - 모델·서브컬렉션을 재귀 순회하며 7가지 설정 진단 수행: `missing-security-rules`, `missing-composite-index`, `missing-vector-index`, `unknown-ref-target`, `transitions-without-optimistic-lock`, `invalid-transition-field`, `derive-unknown-source`.
  - `./codegen`에서 `diagnoseModelsConfig`, `diagnoseModelsYaml`, `formatDoctorReport` 프로그래매틱 API 공개.
- **Live Playground 선언형 스위트 확장 (10탭)**:
  - 기존 5종 아티팩트·라이브 샌드박스·Schema Diff에 `firestore.rules.test.ts`, `schema.json`(JSON Schema Draft 2020-12), `openapi.json`(OpenAPI 3.1) 탭 추가.
  - **선언형 스위트 (v1.0)** 프리셋과 `generateIndexesFromYaml(yaml, { autoIndexes })`에 연결된 **자동 인덱스** 토글 추가.

### 개선
- **코어 런타임 Stryker 변이 테스트 및 보강**:
  - `tests/unit/core-mutation-hardening.test.ts` 및 `tests/unit/query-pipeline-hardening.test.ts` 추가(복합 키 검증, `getMany` soft-delete 필터, 컬렉션 쿼리·벡터 위임, `document.transition()`/`merge()`/`sub`, `snapshotRawKey` 특수 타입, 선언형 `QuerySpec.nearest`, `onlyDeleted()` 호환성, `stream()` abort 신호, strict 스키마, union stripping).
  - Stryker 변이 점수: `collection.ts` `61.90%` → **`86.31%`**, `document.ts` `79.20%` → **`80.97%`** (Batch A 전체 **`83.25%`**), `query.ts` `52.96%` → **`55.73%`** (NoCoverage `195` → `99`), `pipeline.ts` **`63.76%`**.

## [1.0.0] - 2026-12-31

### 변경
- **정식 릴리즈 (`v1.0.0` GA)**: 9개 공개 import 엔트리포인트(`core`, `admin`, `web`, `memory`, `zod`, `yaml`, `yaml/runtime`, `vite`, `codegen`) 전반에 대해 공개 API 안정화 및 SemVer 보장을 선언합니다.
- **변이 테스트 기반 품질 보강**: 선언형 모듈 6종 전체의 Stryker 변이 점수가 82%를 상회하도록 단위 테스트 스위트를 보강했습니다(`optimistic-lock.ts` 91.67%, `rules-test.ts` 91.23%, `derive.ts` 90.97%, `introspect.ts` 88.79%, `json-schema.ts` 86.91%, `include.ts` 82.48%).

### 수정
- `resolveDocumentIncludes()`가 `Document.get({ include })`에서도 dot-path 관계 필드(예: `meta.authorId`, `meta.reviewerIds`)를 해석하도록 수정해 `Collection.find({ include })`와 동작을 일치시켰습니다.
- `generateRulesTests()`가 `hasNonePolicy()`를 통해 배열·공백 포함 `none` 읽기 정책(예: `read: ['none']`, `read: ' none '`)도 인식하도록 수정했습니다.

## [0.9.0] - 2026-12-31

### 추가
- **벡터 YAML·인덱스·`QuerySpec` 통합**: `vector(N)` 축약형과 확장형 `{ type: vector, dimension, distanceMeasure? }` 필드, `QuerySpec` 및 파라미터화된 YAML `scopes`의 `nearest`, `firestore.indexes.json`의 `vectorConfig` 생성, `scopes`·벡터 필드 기반 복합/벡터 인덱스 자동 추론(`autoIndexes`, `--auto-indexes`)을 추가했습니다.
- **런타임 관계 및 선언형 `include`**: `ModelOptions.relations`(`RelationDefinition`), YAML `ref(target)` / `ref(target)[]` 자동 연결, 그리고 `getMany` 배치 조회 기반 `Document.get({ include })` / `Collection.find({ ...spec, include })`(관계 프로젝션 및 서브컬렉션 쿼리 지원)를 추가했습니다.
- **선언형 접근 제어 및 Rules 테스트 생성**: 루트 `roles:`와 모델별 `access:` 정책(`public`, `none`, `authenticated`, `owner`, `owner(field)`, `role(...)`, 배열)을 `firestore.rules`로 컴파일하고, `generateRulesTests` / `generateRulesTestsFromYaml`(`--rules-test`)로 `@firebase/rules-unit-testing` Vitest 스캐폴드를 생성합니다.
- **선언형 상태 머신(`transitions`) 및 낙관적 잠금(`optimisticLock`)**: `InvalidTransitionError`, `VersionConflictError`, `doc.transition(field, nextValue, extraPatch?)`, `doc.update/set/merge`의 `{ expectedVersion }`, 자동 `_rev` 스탬핑/증가, YAML `enum.transitions` 검증 및 `firestore.rules` 연동 가드를 추가했습니다.
- **선언형 파생 필드(`computed` / `derive`) 및 복합 문서 키(`key`)**: 쓰기 시점 파생 필드 `derive`(`lowercase`, `uppercase`, `trim`, `slug`, `tokens`, `prefixes`, `concat`), 읽기 전용 가상 필드 `computed`(`compileTemplate`), 결정적 `key` ID 생성(`collection.docByKey(parts)` 및 `collection.create(data)` 자동 키 계산)을 추가했습니다.
- **DX 및 산출물 확장**: `defineSchema` 내부 `transforms`/`scopes` 컨텍스트 타입 추론, `Document` / `Collection` / `TypedQuery` / `CollectionGroup`의 `.store()` 단축 API, `generateJsonSchema` / `generateOpenApi`(`--json-schema`, `--openapi`), `introspectDocuments`(`typed-firestore-odm introspect <json-file>`)를 추가했습니다.
- **검증 스위트 확장**: Firestore Emulator 통합 테스트(`tests/emulator/declarative-emulator.test.ts`, Admin·Web 어댑터), CLI E2E 테스트(`tests/unit/declarative-cli-e2e.test.ts`), 생성 `firestore.rules` 에뮬레이터 컴파일 검증, Stryker 변이 테스트 보강(전체 76.43%, `optimistic-lock.ts` 91.67%, `derive.ts` 90.97%, `json-schema.ts` 86.91%)을 추가했습니다.

### 수정
- `Document.set()` 및 `Document.merge()`가 트랜잭션 내부에서 `{ expectedVersion }` 낙관적 잠금 충돌 검사 및 `_rev` 증가를 수행하도록 수정했습니다(`Document.update()`와 동일 동작).
- `defineDatabaseFromYaml`의 `injectedGetFields()`에 `optimisticLock` 버전 필드(기본 `_rev`)를 자동 포함해 읽기 시 `_rev`가 제거되지 않도록 수정했습니다.
- `applyDerive()`에서 `hasAnySource`가 작업 복사본(`copy ?? data`)을 확인하도록 수정해 앞선 파생 필드를 후속 규칙에서 참조하는 체이닝을 지원했습니다.
- `typed-firestore-odm --help` 출력에 누락된 `introspect <file>` 명령 안내를 추가했습니다.

## [0.8.0] - 2026-12-30

### 추가

- 벡터 검색: `vectorValue` sentinel(`fieldValues`에도 포함), `isVectorValueLike`, `VectorValueLike`·`VectorDistanceMeasure`·`VectorQuerySpec`·`FindNearestOptions` 타입, 그리고 `TypedQuery`, `Collection`, `CollectionGroup`의 `findNearest`를 추가했습니다. `EUCLIDEAN`, `COSINE`, `DOT_PRODUCT` 척도, 사전 필터, `distanceThreshold`, `distanceResultField`를 지원합니다.
- Admin과 Memory 어댑터에 벡터 검색을 추가했습니다(`MemoryVectorValue`, `AdapterCapabilities.supportsVectorSearch`, 선택적 `findNearestCollection` / `findNearestCollectionGroup`). Web 어댑터는 벡터 값을 쓸 수 있으며, `findNearest`는 `UnsupportedOperationError`로 거부됩니다.
- 리액티브 스냅샷 스토어 `createDocumentStore`, `createQueryStore`(`ReactiveStore`, `DocumentStoreState`, `QueryStoreState`)를 추가했습니다. 참조 카운팅 리스너, `getServerSnapshot`, `dispose`를 제공합니다.
- Admin, Web 어댑터의 실시간 구독에 대한 Firestore Emulator 통합 테스트를 추가했습니다.

### 수정

- `typed-firestore-odm validate`가 `--dry-run`, `--mode` 옵션을 무시하지 않고 거부합니다.
- YAML Playground: 다운로드 시 클릭 처리 후에 객체 URL을 해제하고, 샌드박스 모델이 없으면 샌드박스 버튼을 비활성화합니다.
- v0.7.0 문서: API 표에 빠진 `onSnapshot` 행을 추가하고, README의 실시간 구독·Schema Diff 링크를 해당 절로 연결했습니다.

## [0.7.0] - 2026-12-30

### 추가

- Admin, Web, Memory 어댑터에 실시간 구독(`onSnapshot`)을 추가해 `Document`, `Collection`, `CollectionGroup`, `TypedQuery`에서 사용할 수 있습니다(보관 기록은 `archive.query().onSnapshot()`). 쿼리 리스너는 `meta.changes`(`SnapshotChange`: `added` / `modified` / `removed`)를 받고, 소프트 삭제 필터와 읽기 마이그레이션을 적용하며, `Unsubscribe` 함수를 반환합니다.
- `FirestoreAdapter`의 선택적 메서드 `subscribeDocument`, `subscribeCollection`, `subscribeCollectionGroup`과 `AdapterCapabilities.supportsRealtime`을 추가했습니다.
- `@blueheartsworkshop/typed-firestore-odm/codegen`에 선언형 Schema Diff & Migration Planner(`diffModelsConfig`, `diffModelsYaml`, `formatSchemaDiff`)를 추가하고, CLI 명령 `typed-firestore-odm diff <before> <after>`(`--json`, `--markdown`, `--fail-on-breaking`, `--suggest-migrations`)를 추가했습니다.

### 변경

- GitHub Pages YAML Playground를 7개 탭으로 확장했습니다. 아티팩트 5종, 인메모리 `onSnapshot` 기반 라이브 샌드박스, 선택한 프리셋과 실시간으로 비교하는 Schema Diff입니다.

## [0.6.0] - 2026-12-30

### 추가

- `@blueheartsworkshop/typed-firestore-odm/yaml` 및 `@blueheartsworkshop/typed-firestore-odm/yaml/runtime`에 `Register` / `RegisteredModels` 모듈 보강(module augmentation)을 추가해 런타임 스키마 코드 생성 없이도 Prisma/TanStack 수준의 자동 완성과 엄격한 dot-path 타입 추론을 지원합니다.
- Zod·Valibot 의존성이 없는 순수 `.d.ts` 선언 생성기(`generateTypeDeclarations`, `generateTypesFromYaml`)를 `@blueheartsworkshop/typed-firestore-odm/codegen`에 추가하고 CLI 옵션 `--types-only`, `--no-register` 및 `odm.config.yaml`의 `typesOnly` / `typesOut`을 지원합니다.
- `node:fs`와 `yaml` 파서를 전혀 번들하지 않는 브라우저/Edge 안전 순수 런타임 서브패스 `@blueheartsworkshop/typed-firestore-odm/yaml/runtime`(`defineDatabaseFromConfig`, `buildModelsFromConfig`, `deserializeModelsConfig`)을 추가했습니다.
- Vite / Rollup 플러그인 `@blueheartsworkshop/typed-firestore-odm/vite`(`typedFirestoreYaml()`, peer dependency 없음, 빌드 타임 전용)를 추가해 `virtual:typed-firestore-odm/models` 컴파일, HMR, `.d.ts` 자동 방출을 지원합니다.
- [GitHub Pages YAML 플레이그라운드](https://blueheartsworkshop.github.io/typed-firestore-odm/ko/playground)에 실시간 `odm.d.ts` 선언 미리보기를 추가해 5종 아티팩트 플레이그라운드로 업그레이드했습니다.

### 변경

- 영문·한국어 문서 전체(`README`, `docs/architecture`, `docs/comparison`, `docs/playground`, `docs/recipes`, `docs/api`, `docs/yaml-codegen`, 프로덕션 매뉴얼, `llms.txt`, 아키텍처 SVG)와 VitePress 홈·탐색기·다이어그램 컴포넌트를 9개 엔트리포인트 기준 v0.6.0으로 개편했습니다.
- `.github/workflows/release.yml`의 엔트리포인트 스모크 테스트에 `./dist/yaml/runtime.{mjs,cjs}` 및 `./dist/vite/index.{mjs,cjs}`를 추가했습니다.

## [0.5.0] - 2026-12-29

### 추가

- 코어 엔트리포인트의 제로 의존성(`yaml`, `zod`, `firebase-admin`, `firebase` 미포함)을 유지하면서 YAML 모델을 런타임에서 직접 로드하는 `@blueheartsworkshop/typed-firestore-odm/yaml` 서브패스(`defineDatabaseFromYaml`, `loadDatabaseFromFile`, `buildModelsFromYaml`, `seedDatabase`, `compileFieldSchema`, `compileModelSchemas`)를 추가했습니다.
- YAML 모델링 문법을 확장했습니다: 정의된 모델 대상 실존 검증이 포함된 `ref(target)` 관계, 매개변수 스코프(`$param`), 이름 기반 `hooks`/`transforms` 레지스트리, 선언형 `seeds`, 다중 파일 `include`·디렉토리 로딩·`odm.config.yaml`(`loadModels`, `loadModelsFromFile`, `loadModelsFromDir`, `loadOdmConfig`).
- CLI(`typed-firestore-odm`)를 확장했습니다: `init --config`, `generate [input]`, `validate`, `seed --dry-run/--mode`.

### 수정

- YAML shorthand 및 Firestore Security Rules 정규식 처리를 ReDoS로부터 강화했습니다(`shorthand.ts`, `rules.ts`).
- 부분 업데이트(touched-path) 검증에서 Zod v4 `int` / `int32` / `uint32` 포맷을 지원하도록 수정했습니다(`touched-validation.ts`).
- 컨버터 파이프라인의 intersection 필드 제거 시 `versionOverride` 전달 및 union/discriminatedUnion 멤버 해석을 보완하고, `toFirestoreRestore`의 `Timestamp`↔`Date` 호환성을 수정했습니다(`pipeline.ts`).
- VitePress YAML 플레이그라운드가 Node 내장 모듈 없이 브라우저 호환 모듈만 가져오도록 수정해 `pnpm docs:build`가 정상 번들링되도록 했습니다.

### 변경

- 영문·한국어 문서 전체(`README`, `docs/yaml-codegen`, `docs/api`, `docs/architecture`, `docs/recipes`, `docs/testing`, `docs/comparison`, `docs/playground`, VitePress 홈·설정, `llms.txt`)를 `0.5.0` 기준으로 업데이트했습니다.

## [0.4.2] - 2026-12-28

### 수정

- `assertPathSegment`, `assertCollectionPath`, `Document` 생성자, YAML 코드젠 `collectionId()`에서 경로 탐색(`.`, `..`), 널 바이트(`\0`), Firestore 예약 세그먼트(`/^__.*__$/`, `__proto__`·`__name__` 포함)를 거부하도록 강화했습니다.
- `containsSentinel`을 `WeakSet` 기반 반복형 DFS로 전환하고 `MemoryAdapter.cloneValue` 및 `createEncoder`에 순환 참조 가드를 추가해 순환·고심도 입력에서의 스택 오버플로를 방지했습니다.
- `prepareSetWrite`에서 `immutableFields`, `ignoreAttributesAtUpdate`, 주입된 `id` 등 제외 경로를 `options.mergeFields`에서도 제거해 `MemoryAdapter`가 Admin/Web 어댑터와 동일하게 동작하도록 수정했습니다.
- `TypedQuery.paginate()` / `stream()`에 `cursor`가 주어질 때 기존 `startAt`/`startAfter` 경계를 제외하고 `endAt`/`endBefore`만 유지해 Firestore Web SDK의 중복 시작 경계 오류를 방지했습니다.
- 컨버터 transform, `createDatabase`, 어댑터 `aggregateQuery` 맵에서 `__proto__` setter 호출을 피하도록 `setOwnProperty` / `setOwnValue`를 사용했습니다.

### 변경

- `docs/api.md` 및 `docs/api.ko.md`의 `validateOnWrite` 설명과 경로 세그먼트 제약 문서를 최신 동작에 맞게 갱신했습니다.
- `tests/unit/hardening.test.ts`에 5개 수정 사항을 검증하는 회귀 테스트를 추가했습니다(단위 테스트 556/556 통과).

## [0.4.1] - 2026-12-28

### 변경

- 레드팀 및 EGM 감사를 완료했으며 코드·보안·패키징·문서 결함 0건을 확인했습니다.
- npmjs.com 렌더링을 위해 `CHANGELOG.ko.md`의 상대 링크를 절대 GitHub URL로 변경했습니다.

## [0.4.0] - 2026-12-28

### 추가

- `unknownUpdatePath`를 독립 설정해 검증기와 일치하지 않는 부분 업데이트 경로를 통과시키거나 제거하거나 거부합니다.
- `QuerySpec`으로 재사용 가능한 정적 YAML `scopes`를 선언합니다.
- `readOnly`, `writeOnly`, `createOnly`로 `get`, `create`, `set` 스키마를 분리해 생성합니다.
- `index: false`와 `ttl: true`로 단일 필드 색인 제외와 TTL 정책을 생성합니다.
- `--rules` 또는 `generateFirestoreRules`로 Firestore Security Rules를 생성합니다.
- `--fixtures` 또는 `generateFixtures`로 타입 지정 테스트 픽스처 팩토리를 생성합니다.
- 변환 읽기에 `schemaVersion`, `versionField`, `migrations`를 적용합니다. 지원 연산은 `rename`, `copy`, `default`, `coerce`, `drop`입니다.
- `softDelete`를 켜면 `doc.softDelete()`, `doc.restore()`, `active()`, `trashed()`로 원본 문서의 삭제 상태를 관리할 수 있습니다.

## [0.3.0] - 2026-12-28

### 추가

- `ModelOptions`와 `ConverterPipelineOptions`에 `fieldSchemas`, `unknownUpdatePath`(`'allow' | 'strip' | 'error'`, `UnknownUpdatePathMode`)를 통한 런타임 touched-path 부분 업데이트 검증 추가 (`update()`, `bulkUpdate()`, `tx.update()`, `batch.update()`, `merge: true` 또는 `mergeFields`를 사용하는 merge `set()` 적용). 단일 세그먼트 와일드카드 매칭(`'scores.*'`), `FieldValue` 센티널 검증(`increment`, `deleteField`, `serverTimestamp`, `arrayUnion`, `arrayRemove`), `Model.extend()`의 `fieldSchemas` 병합 포함.
- `@blueheartsworkshop/typed-firestore-odm/codegen`에 YAML `validateOnUpdate`(모델/서브컬렉션 수준 `boolean | 'strict'`, 필드 수준 `boolean`, `ValidateOnUpdateSpec`) 추가: `fieldSchemas`를 생성하며(Zod·Valibot 지원, `immutable` / `ignoreOnUpdate` / `validateOnUpdate: false` 하위 필드와 `.default()` 값 제외), `'strict'`는 `unknownUpdatePath: 'error'`를 생성.
- `MemoryAdapter`에 `onNonNumericIncrement` 진단 콜백(`MemoryAdapterOptions`, `NonNumericIncrementInfo`) 추가: `increment()`가 숫자가 아닌 기존 필드를 덮어쓸 때마다 커밋 후 복제된 `previous` 값과 함께 호출.

### 수정

- `mergeFields`를 `writeData`에서 `toFirestoreSet`으로 전달하고, 중복 제거 및 빈 `mergeFields: []` 처리를 일관되게 수정.
- 센티널 검증과 전체 쓰기 플레이스홀더 전반에서 유한하지 않은 `increment(NaN | ±Infinity)` 피연산자를 거부하도록 수정.
- `stripUpdateFields`에서 `setOwnProperty`로 `__proto__` 키를 방어하고, merge가 아닌 `MemoryAdapter.setDocument`가 `increment()` 시 교체된 문서 값을 읽지 않도록 수정.

## [0.2.0] - 2026-12-28

### Added

- Top-down 선언형 스키마 트리 빌더 `defineSchema(tree)`(`SchemaTree`, `SchemaNode`, `SchemaModels`), 프로퍼티 스타일 지연 하위 컬렉션 접근자 `Document.sub`, 중첩 하위 컬렉션까지 재귀 수집하는 `createDatabase`의 `groups`(`CollectAllModels`, 키 충돌 시 더 얕은 레벨 우선) 추가.
- 선언형 `defineModel` 축약형 및 수명주기 확장 추가: `schema`(`schemas: { base }` 축약형), `timestamps: boolean`, `archive`(`archiveCollectionName` 별칭), 필드별 `transforms`, 수명주기 `hooks`, `Collection`·`CollectionGroup`에서 재사용 가능한 이름 붙은 `scopes`.
- `Collection`, `CollectionGroup`, `ArchiveCollection` 전반의 선언형 객체 쿼리(`QuerySpec`, `apply`, `query(spec)`, `find(spec?)`, `findOne(spec?)`, `select` 타입 좁히기 포함)와 `ArchiveCollection` 쿼리·집계·페이지네이션·스트림 단축 메서드 추가.
- 쓰기 및 트랜잭션 편의 헬퍼 추가: `db.batch(callback)` 자동 커밋 오버로드(정상 완료 시 커밋, 예외 시 미커밋), `tx.getOrThrow`, `tx.getMany`, `doc.merge`(`set(data, { merge: true })` 축약형).
- `@blueheartsworkshop/typed-firestore-odm/codegen` 엔트리포인트(`parseModelsYaml`, `generateTypeScript`, `generateFromYaml`, `generateFirestoreIndexes`, `generateIndexesFromYaml`, `YamlModelError`)와 `typed-firestore-odm` CLI(`generate <input>`의 `-o`, `--schema zod|valibot`, `--indexes <path>`, `--watch`, `--check`; `init [path]`)를 통한 YAML → TypeScript 모델 및 `firestore.indexes.json` 코드 생성 추가. 순환 참조 감지가 포함된 재사용 `types:`, `union`(`z.discriminatedUnion` / `v.variant`), 문자열 제약(`trim`, `lowercase`, `uppercase`, `pattern`), 인라인 `immutable` / `ignoreOnUpdate`(타임스탬프 활성 시 기본 `createdAt` 보호 유지), `indexes` 선언을 지원합니다. 자세한 내용은 [docs/yaml-codegen.ko.md](https://github.com/BlueHeartsWorkShop/typed-firestore-odm/blob/main/docs/yaml-codegen.ko.md)를 참고하세요.
- `SchemaSet`, `createModelSchemas`, `ConverterPipeline.toFirestoreCreate`에 `schemas.create` 단계(`create ?? set ?? base` 해석 규칙) 및 `Model.isCreate` 타입 가드 추가.
- `ConverterPipeline` / `defineModel`에 `writeFilters`(`WriteFilter`) 추가: `create`에서는 `id` 제거 후 `validateWrite` 전에, `set` / `update`에서는 보호 필드 제거를 우회하지 못하도록 `stripUpdateFields` 전에 실행.
- 모델 조합 및 바인딩 헬퍼 추가: `model.withSubcollections(subcollections)`, `model.extend(overrides)`(필터 병합, 기본 `['id', 'createdAt']`를 유지한 중복 제거 필드 목록, 서브컬렉션 병합), `model.bind(adapter, path?)`, `BoundModel`.
- `createDatabase(adapter, models)` 및 `Database<TModels>`(`adapter`, `models`, `collections`, `groups`, `archives`, `batch()`, `transaction()`) 추가.
- 엄격한 필드 경로 타입 유틸리티(`FieldPath`, `PathValue`, `NumericFieldPath`, `QueryField`, `WhereValue`, `SelectResult`, `DotUpdateData`, `TypedAggregateFieldSpec`, `TypedAggregateSpec`) 추가 및 `TypedQuery`, `Collection`, `CollectionGroup`, `UpdateData`(`DotUpdateData` 별칭)에 적용.
- `injectId !== false`이고 스키마 출력에 `id`가 없을 때 `ModelGetData<M>`에 `{ readonly id: string }` 자동 교차 적용.
- 신뢰할 수 있는 읽기에서 스키마 검증을 건너뛸 수 있는 `ReadOptions`(`{ validate?: boolean }`) 추가: `Document.get`, `Document.getOrThrow`, `Collection.getAll`, `Collection.getMany`, `CollectionGroup.getAll`, `TypedQuery.get`, `TypedQuery.first`, `TypedQuery.paginate`, `TypedQuery.stream`, `TypedTransaction.get`, `ConverterPipeline.fromFirestoreGet`.
- 어댑터 `getDocuments(paths)` 기반 `Collection.getMany(ids, options?)` 추가 (Admin SDK는 `db.getAll`, Web SDK는 30개 단위 `documentId() in [...]` 청크 쿼리).
- `TypedQuery`, `Collection`, `CollectionGroup`에 서버 집계 메서드 추가: `aggregate(spec)`, `count()`, `sum(field)`, `average(field)` (`aggregateCollection` / `aggregateCollectionGroup` 기반).
- `Collection`에 자동 청킹(배치당 최대 500건) 및 `chunkSize` / `concurrency` 옵션을 지원하는 벌크 쓰기 헬퍼 추가: `bulkCreate`, `bulkUpdate`, `bulkDelete`.
- `TypedQuery`, `Collection`, `CollectionGroup`에 필드 프로젝션 `select(...fields)` 추가 (명시하지 않으면 `validate` 기본값 `false`).
- `TypedQuery`, `Collection`, `CollectionGroup`에 커서 기반 페이지네이션(`paginate`)과 비동기 스트림(`stream`) 추가.
- `ConverterPipeline` 핫패스와 인메모리 `Collection` I/O를 측정하는 Vitest v5 벤치마크 스위트(`pnpm bench`) 추가.
- `@blueheartsworkshop/typed-firestore-odm/memory` 서브패스 export 추가(루트 export는 유지).

### Security

- FieldValue sentinel을 `Symbol.for('typed-firestore-odm.fieldValue')`로 브랜딩해 일반 JSON이 sentinel로 위장할 수 없게 했다.
- 어떤 sentinel placeholder로도 검증되지 않는 쓰기는 미검증 입력을 기록하지 않고 `SchemaValidationError`를 던지며, 스키마가 제거한 key는 복원하지 않는다.

### Fixed

- `Model.extend()`가 `defineModel`과 일관되게 기본 `immutableFields: ['createdAt']` 보호를 유지하도록 수정하고, `injectId !== false`이면서 스키마에 `id`가 없을 때 `fromFirestoreGet`이 검증 후 `id`를 자동 보강하도록 개선.
- merge `set`의 입력 타입을 `ModelMergeSetInput<M>`(점 경로 key 없음)로 바꾸고, 자동 `updatedAt` 필드를 `mergeFields`에 추가.
- `injectId: false`이면 쓰기에서 호출자의 `id`를 유지.
- `paginate()` / `stream()`이 명시한 `orderBy('__name__')` 순서를 유지하고, 빠진 부등식·문서 키 정렬을 추가하며, `limit()` / `limitToLast()`를 거부. 저장해 둔 커서는 첫 페이지부터 다시 생성해야 할 수 있음.
- adapter 동작 일치: Admin `getDocuments()`는 500개 단위로 읽고, Web `getDocuments()`는 경로를 정규화하며 동시성을 20으로 제한. Web 트랜잭션은 `tx.get()` 결과를 `create` 검사에 재사용하고 `code: 'already-exists'`를 보고. 모든 adapter가 마지막 `select()`를 적용하고 빈 `select()`를 지원. Memory는 `!= null`과 반복 커서에서 Firestore와 동일하게 동작.

### Changed

- core를 순환 import와 `core` → `adapters` 런타임 import가 없는 모듈로 분리.

- `ConverterPipeline` 핫패스 최적화: 평면/중첩 제외 경로와 타임스탬프 필드명 사전 계산, 중첩 제외가 없는 경우 `stripUpdateFields` 제로카피 처리, 일반 쓰기 객체에서 깊은 복사를 생략하는 `containsSentinel` 패스트패스.
- 저장소 메타데이터 및 문서 링크를 `BlueHeartsWorkShop/typed-firestore-odm`으로 업데이트.

## [0.1.0] - 2026-12-27

클린룸 방식으로 새로 작성한 첫 릴리스입니다.

### Added

- Standard Schema v1(Zod v4, Valibot, ArkType 등) 기반 `base` / `get` / `set` 스키마를 받는 `defineModel`.
- `Collection`, `Document`, 불변 `TypedQuery` 빌더, 타입 안전 서브컬렉션, `CollectionGroup`.
- `raw`, `get`, `create`, `set`, `update`, `archive` 모드와 복원 변환을 갖춘 컨버터 파이프라인: 읽기 필터, 불변 필드, update 제외 필드, ID·부모 ID 주입, 자동 타임스탬프, 읽기/쓰기 검증.
- 트랜잭션 기반 보관·복원과 영구 삭제(`purge`)를 지원하는 `ArchiveCollection` 소프트 삭제.
- `runTypedTransaction`과 `createTypedBatch`.
- `WithFieldValue` 타입을 지원하는 SDK 독립 필드 값(`serverTimestamp`, `increment`, `arrayUnion`, `arrayRemove`, `deleteField`).
- 어댑터: Firebase Admin SDK(`@blueheartsworkshop/typed-firestore-odm/admin`), Firebase Web SDK(`@blueheartsworkshop/typed-firestore-odm/web`), 인메모리.
- Zod 헬퍼(`@blueheartsworkshop/typed-firestore-odm/zod`).
- ESM·CommonJS 빌드. `firebase-admin`, `firebase`, `zod`는 선택적 peer dependency.

[Unreleased]: https://github.com/BlueHeartsWorkShop/typed-firestore-odm/compare/v1.2.0...HEAD
[1.2.0]: https://github.com/BlueHeartsWorkShop/typed-firestore-odm/compare/v1.1.0...v1.2.0
[1.1.0]: https://github.com/BlueHeartsWorkShop/typed-firestore-odm/compare/v1.0.0...v1.1.0
[1.0.0]: https://github.com/BlueHeartsWorkShop/typed-firestore-odm/compare/v0.9.0...v1.0.0
[0.9.0]: https://github.com/BlueHeartsWorkShop/typed-firestore-odm/compare/v0.8.0...v0.9.0
[0.8.0]: https://github.com/BlueHeartsWorkShop/typed-firestore-odm/compare/v0.7.0...v0.8.0
[0.7.0]: https://github.com/BlueHeartsWorkShop/typed-firestore-odm/compare/v0.6.0...v0.7.0
[0.6.0]: https://github.com/BlueHeartsWorkShop/typed-firestore-odm/compare/v0.5.0...v0.6.0
[0.5.0]: https://github.com/BlueHeartsWorkShop/typed-firestore-odm/compare/v0.4.2...v0.5.0
[0.4.2]: https://github.com/BlueHeartsWorkShop/typed-firestore-odm/compare/v0.4.1...v0.4.2
[0.4.1]: https://github.com/BlueHeartsWorkShop/typed-firestore-odm/compare/v0.4.0...v0.4.1
[0.4.0]: https://github.com/BlueHeartsWorkShop/typed-firestore-odm/compare/v0.3.0...v0.4.0
[0.3.0]: https://github.com/BlueHeartsWorkShop/typed-firestore-odm/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/BlueHeartsWorkShop/typed-firestore-odm/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/BlueHeartsWorkShop/typed-firestore-odm/releases/tag/v0.1.0
