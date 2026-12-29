[English](./api.md)

# API 레퍼런스

entrypoint별로 정리했다. 각 섹션은 시그니처, 파라미터 제약 및 기본값, 예외 매트릭스, I/O·RPC 비용, 엣지 케이스를 함께 다룬다.

관련 문서: [아키텍처](./architecture.ko.md) · [컨버터](./converters.ko.md) · [어댑터](./adapters.ko.md) · [스키마와 마이그레이션](./schemas-and-migrations.ko.md) · [쿼리와 성능](./queries-and-performance.ko.md) · [트랜잭션과 에러](./transactions-and-errors.ko.md) · [테스트](./testing.ko.md) · [릴리스](./releasing.ko.md)

## 빠른 이동

- [`typed-firestore-odm`](#typed-firestore-odm)
  - [`defineModel`](#definemodel) · [`defineSchema`](#defineschema) · [`Model`](#model) · [`BoundModel`](#boundmodel) · [`createDatabase`](#createdatabase) · [`Collection`](#collection) · [`TypedQuery`](#typedquery) · [`CollectionGroup`](#collectiongroup) · [`Document`](#document) · [`DocumentNotFoundError`](#documentnotfounderror) · [`ArchiveCollection`](#archivecollection)
  - [트랜잭션과 배치](#트랜잭션과-배치) · [컨버터 파이프라인](#컨버터-파이프라인) · [Standard Schema 헬퍼](#standard-schema-헬퍼) · [FieldValue sentinel](#fieldvalue-sentinel) · [타입 유틸리티](#타입-유틸리티) · [경로 유틸리티](#경로-유틸리티) · [Memory adapter](#memory-adapter) · [Adapter 타입](#adapter-타입)
- [`@blueheartsworkshop/typed-firestore-odm/admin`](#typed-firestore-odmadmin)
- [`@blueheartsworkshop/typed-firestore-odm/web`](#typed-firestore-odmweb)
- [`@blueheartsworkshop/typed-firestore-odm/zod`](#typed-firestore-odmzod)
- [`@blueheartsworkshop/typed-firestore-odm/yaml`](#typed-firestore-odmyaml)
- [`@blueheartsworkshop/typed-firestore-odm/codegen`](#typed-firestore-odmcodegen)
- [트러블슈팅 FAQ](#트러블슈팅-faq)

## `@blueheartsworkshop/typed-firestore-odm/yaml`

YAML-first declarative ODM 설정. YAML 텍스트나 파일부터 모델, 컬렉션, 데이터베이스를 정의합니다. 각 섹션은 시그니처, 파라미터 제약 및 기본값, 예외 매트릭스, I/O·RPC 비용, 엣지 케이스를 함께 다룹니다.

### 빠른 이동

- [`@blueheartsworkshop/typed-firestore-odm/yaml`](#yaml-section)
  - [`defineDatabaseFromYaml`](#definedatabasefromyaml) · [`loadDatabaseFromFile`](#loaddatabasefromfile) · [`buildModelsFromYaml`](#buildmodelsfromyaml) · [`seedDatabase`](#seeddatabase)
  - [compileFieldSchema / compileModelSchemas](#compilefieldschema-compilemodelschemas)
  - [로더/파서 유틸리티](#로더파서-유틸리티)
  - [타입](#타입)

### 시그니처는 가독성을 위해 줄여 썼다. 여기서 `M`은 모델 타입, `Data`는 `Record<string, unknown>`이다.

#### `defineDatabaseFromYaml`

```ts
function defineDatabaseFromYaml(
  yamlOrModels: string | ModelsConfig,
  adapter: FirestoreAdapter,
  options?: RuntimeYamlOptions,
): Database<Record<string, AnyModel>>;
```

모델을 빌드하고 `db.collections.users`, `db.models`, …와 같은 라이브 `Database`를 반환합니다.

| 파라미터 | 타입 | 기본값 | 제약 / 비고 |
| --- | --- | --- | --- |
| `yamlOrModels` | `string \| ModelsConfig` | — | YAML 텍스트 문자열이나 파싱된 `ModelsConfig` 객체 |
| `adapter` | `FirestoreAdapter` | 필수 | 공유 어댑터 인스턴스 |
| `options` | `RuntimeYamlOptions` | `{}` | 훅과 변환 레지스트리 |

#### `loadDatabaseFromFile`

```ts
function loadDatabaseFromFile(
  inputPath: string,
  adapter: FirestoreAdapter,
  options?: RuntimeYamlOptions,
): Database<Record<string, AnyModel>>;
```

YAML 파일( `include` 포함)이나 디렉토리의 YAML 파일을 로드하고 라이브 `Database`를 빌드합니다.

| 파라미터 | 타입 | 기본값 | 제약 / 비고 |
| --- | --- | --- | --- |
| `inputPath` | `string` | — | YAML 파일 또는 디렉토리 경로 |
| `adapter` | `FirestoreAdapter` | 필수 | 공유 어댑터 인스턴스 |
| `options` | `RuntimeYamlOptions` | `{}` | 훅과 변환 레지스트리 |

#### `buildModelsFromYaml`

```ts
function buildModelsFromYaml(
  yamlOrModels: string | ModelsConfig,
  options?: RuntimeYamlOptions,
): Record<string, AnyModel>;
```

YAML 텍스트나 파싱된 설정으로부터 라이브 `Model` 인스턴스를 빌드합니다.

| 파라미터 | 타입 | 기본값 | 제약 / 비고 |
| --- | --- | --- | --- |
| `yamlOrModels` | `string \| ModelsConfig` | — | YAML 텍스트 문자열이나 파싱된 `ModelsConfig` 객체 |
| `options` | `RuntimeYamlOptions` | `{}` | 훅과 변환 레지스트리 |

#### `seedDatabase`

```ts
function seedDatabase(
  source: string | ModelsConfig,
  adapter: FirestoreAdapter,
  options?: SeedOptions,
): Promise<SeedResult>;
```

루트 수준 `seeds`와 모델 수준 `seeds`(중첩 `subcollections` 포함)를 어댑터에 씁니다.

| 파라미터 | 타입 | 기본값 | 제약 / 비고 |
| --- | --- | --- | --- |
| `source` | `string \| ModelsConfig` | — | YAML 텍스트 문자열이나 파싱된 `ModelsConfig` 객체 |
| `adapter` | `FirestoreAdapter` | 필수 | 공유 어댑터 인스턴스 |
| `options` | `SeedOptions` | `{}` | `mode`: `'set'` 또는 `'create'` |

| 반환 값 | 타입 | 비고 |
| --- | --- | --- |
| `seeded` | `number` | 성공적으로 시드된 문서 수 |
| `collections` | `Readonly<Record<string, number>>` | 컬렉션별 카운트 |

#### `compileFieldSchema` / `compileModelSchemas`

```ts
function compileFieldSchema(spec: FieldSpec): StandardSchemaV1<unknown, unknown>;
function compileModelSchemas(model: ModelSpec): CompiledModelSchemas;
```

| 반환 값 | 타입 | 비고 |
| --- | --- | --- |
| `compileFieldSchema(spec)` | `CompiledModelSchemas` | `base`, `get`, `create`, `set` 스키마와 `fieldSchemas`, `unknownUpdatePath`가 포함된 컴파일된 스키마 |
| `compileModelSchemas(modelSpec)` | `CompiledModelSchemas` | 위와 동일, `ModelSpec`으로부터 빌드됨 |

#### 로더/파서 유틸리티

`@blueheartsworkshop/typed-firestore-odm/codegen`에서 re-export:

| 함수 | 시그니처 | 비고 |
| --- | --- | --- |
| `loadModels` | `(pathOrDir: string) => LoadedModels` | 파일이나 디렉토리를 자동 감지. `*.yaml` / `*.yml` 파일 로드 |
| `loadModelsFromFile` | `(entryPath: string) => LoadedModels` | `include`를 따라 단일 YAML 파일 로드 |
| `loadModelsFromDir` | `(dirPath: string) => LoadedModels` | 디렉토리의 모든 `*.yaml` / `*.yml` 파일 로드 |
| `loadOdmConfig` | `(configPathOrDir?: string) => { config: OdmConfig; configPath: string } \| undefined` | `odm.config.yaml|yml`을 파일 경로, 디렉토리, 또는 CWD에서 로드 |
| `parseModelsYaml` | `(yamlText: string) => ModelsConfig` | YAML 텍스트를 검증하고 정규화한 `ModelsConfig`로 변환 |
| `YamlModelError` | `class extends Error` | 선택적 `path`. 메시지는 경로로 시작한다. |

#### 타입

| 타입 | 비고 |
| --- | --- |
| `HookRegistry` | `Readonly<Record<string, (...args: any[]) => any>>` — 선언된 훅 이름과 핸들러 매핑 |
| `TransformRegistry` | `Readonly<Record<string, (...args: any[]) => any>>` — 선언된 변환 이름과 핸들러 매핑 |
| `RuntimeYamlOptions` | `{ readonly hooks?: HookRegistry; readonly transforms?: TransformRegistry }` — YAML 빌드 함수에 전달되는 옵션 |
| `LoadedModels` | `{ readonly config: ModelsConfig; readonly files: readonly string[] }` — 로드된 설정과 소스 파일 목록 |
| `OdmConfig` | `{ readonly schema: string; readonly out?: string; readonly schemaLibrary?: SchemaLibrary; readonly indexes?: string; readonly rules?: string; readonly fixtures?: string; readonly importExtension?: '' | '.js' | '.ts' }` — `odm.config.yaml`로부터의 ODM 설정 |
| `FieldSpec` | `FieldModifiers & (string \| number \| boolean \| date \| timestamp \| unknown \| enum \| ref \| array \| object \| union)` — 개별 YAML 필드 지정 |
| `ModelSpec` | 전체 모델 지정 (코젠 `types.ts`의 모든 필드 참조) — 컬렉션 ID, 필드, 아카이브, injectId, 스코프, 훅, 변환, 씨드 등 |
| `ModelsConfig` | `{ readonly schema?: SchemaLibrary; readonly packageName?: string; readonly models: Readonly<Record<string, ModelSpec>>; readonly seeds?: Readonly<Record<string, readonly SeedEntry[]>> }` — 로드된 YAML 파일로부터 병합된 설정 |
| `SeedEntry` | `{ readonly id?: string; readonly data: Readonly<Record<string, unknown>>; readonly subcollections?: Readonly<Record<string, readonly SeedEntry[]>> }` — 시드 문서 항목 |
| `YamlScopeSpec` | YAML 스코프를 위한 파라미터화된 쿼리 스펙. `$name` 플레이스홀더는 스펙으로부터 자동 수집됨 |
| `SchemaLibrary` | `'zod' \mid 'valibot'` — 코젠 시점에 사용되는 스키마 라이브러리 |

> **참고:** `./yaml`은 런타임에 `yaml` npm 패키지를 요구합니다. YAML 스키마를 Standard Schema v1로 직접 컴파일하며, **런타임에 `zod` 또는 `valibot`이 필요하지 않습니다**. 런타임은 전적으로 Standard Schema v1 검증을 사용합니다.

---

## `@blueheartsworkshop/typed-firestore-odm/codegen`

빌드 시점 YAML → TypeScript 생성. [YAML 코드 생성](./yaml-codegen.ko.md)을 참고한다.

| Export | 시그니처 | 비고 |
| --- | --- | --- |
| `parseModelsYaml` | `(yamlText: string) => ModelsConfig` | 검증 및 정규화. `YamlModelError` 던짐 |
| `generateTypeScript` | `(config: ModelsConfig, options?: GenerateOptions) => string` | TypeScript 소스 |
| `generateFromYaml` | `(yamlText: string, options?: GenerateOptions) => string` | 파싱 후 생성 |
| `generateFirestoreIndexes` | `(config: ModelsConfig) => FirestoreIndexesConfig` | 모든 모델의 `indexes`(서브컬렉션 포함)에서 `{ indexes, fieldOverrides? }` 생성. 동일한 항목은 중복 제거 |
| `generateIndexesFromYaml` | `(yamlText: string) => string` | `firestore.indexes.json` 형식의 서식화된 텍스트와 동일한 결과 |
| `generateFirestoreRules` | `(config: ModelsConfig, options?: GenerateRulesOptions) => string` | Firestore Rules 소스. |
| `generateRulesFromYaml` | `(yamlText: string, options?: GenerateRulesOptions) => string` | YAML 파싱 후 규칙 생성. |
| `generateFixtures` | `(config: ModelsConfig, options?: GenerateFixturesOptions) => string` | TypeScript 픽스처 팩토리. |
| `generateFixturesFromYaml` | `(yamlText: string, options?: GenerateFixturesOptions) => string` | YAML 파싱 후 픽스처 생성. |
| `YamlModelError` | `class extends Error` | 선택적 `path`. 메시지는 경로로 시작한다. |

타입: `SchemaLibrary`, `StringFormat`, `FieldSpec`, `TimestampsSpec`, `ModelSpec`, `ModelRulesSpec`, `ModelsConfig`, `GenerateOptions`, `IndexQueryScope`, `IndexFieldSpec`, `IndexSpec`, `FirestoreIndexField`, `FirestoreIndex`, `FirestoreFieldOverride`, `FirestoreFieldOverrideIndex`, `FirestoreIndexesConfig`, `ModelRulesSpec`, `YamlScopeSpec`, `GenerateRulesOptions`, `GenerateFixturesOptions`, `ModelHooksSpec`, `ModelTransformsSpec`, `SeedEntry`, `ref(target)`, `$param` scopes.

- 새_multi-YAML 로더: `loadModels`, `loadModelsFromFile`, `loadModelsFromDir`, `loadOdmConfig`
- 새 YAML 타입: `ModelHooksSpec`, `ModelTransformsSpec`, `SeedEntry`, `ref(target)`, `$param` scopes

---

## `@blueheartsworkshop/typed-firestore-odm/memory`

```ts
// import { createMemoryAdapter } from '@blueheartsworkshop/typed-firestore-odm/memory';  // 또는 '@blueheartsworkshop/typed-firestore-odm'
function createMemoryAdapter(options?: MemoryAdapterOptions): MemoryAdapter;
```

- `kind`: `'memory'`. 인메모리 Map 기반 영속성.
- 루트 `@blueheartsworkshop/typed-firestore-odm`에서 `createMemoryAdapter`로 export됨.
- Firebase SDK 의존성 없음, Zod 의존성 없음.

### 빠른 이동

- [`typed-firestore-odm`](#typed-firestore-odm)
  - [`defineModel`](#definemodel) · [`defineSchema`](#defineschema) · [`Model`](#model) · [`BoundModel`](#boundmodel) · [`createDatabase`](#createdatabase) · [`Collection`](#collection) · [`TypedQuery`](#typedquery) · [`CollectionGroup`](#collectiongroup) · [`Document`](#document) · [`DocumentNotFoundError`](#documentnotfounderror) · [`ArchiveCollection`](#archivecollection)
  - [트랜잭션과 배치](#트랜잭션과-배치) · [컨버터 파이프라인](#컨버터-파이프라인) · [Standard Schema 헬퍼](#standard-schema-헬퍼) · [FieldValue sentinel](#fieldvalue-sentinel) · [타입 유틸리티](#타입-유틸리티) · [경로 유틸리티](#경로-유틸리티) · [Memory adapter](#memory-adapter) · [Adapter 타입](#adapter-타입)
- [`@blueheartsworkshop/typed-firestore-odm/admin`](#typed-firestore-odmadmin)
- [`@blueheartsworkshop/typed-firestore-odm/web`](#typed-firestore-odmweb)
- [`@blueheartsworkshop/typed-firestore-odm/zod`](#typed-firestore-odmzod)
- [`@blueheartsworkshop/typed-firestore-odm/yaml`](#typed-firestore-odmyaml)
- [`@blueheartsworkshop/typed-firestore-odm/codegen`](#typed-firestore-odmcodegen)
- [트러블슈팅 FAQ](#트러블슈팅-faq)

읽기 쉽도록 시그니처는 줄여 썼다. 여기서 `M`은 모델 타입, `Data`는 `Record<string, unknown>`이다.

---

## `typed-firestore-odm`

### `defineModel`

```ts
// 축약형: `schema: X`는 `schemas: { base: X }`와 같다
function defineModel(options: ModelShorthandOptions<TName, TBase, TSubcollections, TInjectId, TScopes> & { readonly softDelete?: TSoftDelete | undefined }):
  Model<TName, { readonly base: TBase }, TSubcollections, TInjectId, TScopes, TSoftDelete>;

// 전체형
function defineModel(options: ModelOptions<TName, TSchemas, TSubcollections, TInjectId, TScopes> & { readonly softDelete?: TSoftDelete | undefined }):
  Model<TName, TSchemas, TSubcollections, TInjectId, TScopes, TSoftDelete>;
```

#### 파라미터 제약 및 기본값

| 옵션 | 타입 | 기본값 | 제약 / 비고 |
| --- | --- | --- | --- |
| `name` | `string` | 필수 | 비어 있지 않은 단일 경로 세그먼트 (`/`·`\0` 불가, `.`·`..` 불가, `/^__.*__$/` 예약어 불가) |
| `schemas` | `SchemaSet` | `schema`가 없으면 필수 | `{ base, get?, set?, create? }` Standard Schema v1 객체. 검증은 **동기 방식**이어야 함 |
| `schema` | Standard Schema v1 | — | `schemas: { base: schema }`의 축약형. `schemas`와 함께 쓸 수 없음 |
| `archiveCollectionName` | `string` | `` `archived_${name}` `` | 비어 있지 않은 단일 경로 세그먼트 (`/`·`\0` 불가, `.`·`..` 불가, `/^__.*__$/` 예약어 불가) |
| `archive` | `string` | — | `archiveCollectionName`의 별칭. 둘 다 있으면 `archiveCollectionName`이 우선 |
| `subcollections` | `Record<string, AnyModel>` | `{}` | key로 접근하는 자식 모델. 컬렉션 ID는 자식 `model.name` |
| `readFilters` | `readonly ReadFilter[]` | `undefined` | `fromFirestoreGet`에서 `id` 주입 후, 검증 전에 순서대로 적용 |
| `writeFilters` | `readonly WriteFilter[]` | `undefined` | `create`(`id` 제거 후, 검증 전), `set`, `update`(`stripUpdateFields` 전)에서 순서대로 적용 |
| `immutableFields` | `readonly string[]` | `['createdAt']` | `set` / `update`에서 제거(중첩 제거를 위한 dot path 지원). `injectId !== false`이면 `id`도 제거 |
| `ignoreAttributesAtUpdate` | `readonly string[]` | `[]` | `set` / `update`에서 추가로 제거(dot path 지원) |
| `injectId` | `boolean` | `true` | `fromFirestoreGet`에서 문서 ID를 `id`로 주입. `injectId !== false`일 때 `ModelGetData<M>`이 `{ readonly id: string }`을 자동 교차 |
| `timestamps` | `boolean \| { enabled?, createdAtField?, updatedAtField?, archivedAtField? }` | 활성 | `true` / `false`는 `{ enabled: true }` / `{ enabled: false }`의 축약형. 기본 필드명: `'createdAt'`, `'updatedAt'`, `'archivedAt'`. [컨버터](./converters.ko.md#타임스탬프) 참고 |
| `parentalIdField` | `string \| false` | `'parentalId'` | `parentId !== undefined`이고 입력·검증 출력 모두에 없을 때만 `create`에서 기록 |
| `validateOnGet` | `boolean` | `true` | 기본 읽기 검증 여부(호출별 `{ validate }` 또는 `select()`로 덮어씀) |
| `validateOnWrite` | `boolean` | `true` | `create`(`create ?? set ?? base`), merge가 아닌 `set`(`set ?? base`), 그리고 `update` / merge `set`의 `fieldSchemas` 검증을 제어 (`false`면 모두 비활성화) |
| `transforms` | `{ [field]?: { read?, write? } }` | `undefined` | **최상위** 필드 단위 변환. [transform과 hook](#transform과-hook) 참고 |
| `hooks` | `{ beforeCreate?, beforeSet?, beforeUpdate?, afterRead? }` | `undefined` | 라이프사이클 hook. [transform과 hook](#transform과-hook) 참고 |
| `scopes` | `Record<string, (query, ...args) => TypedQuery>` | `{}` | 이름 붙인 쿼리 조각. `collection.scopes` / `group.scopes`로 노출. [scope](#scope) 참고 |
| `unknownUpdatePath` | `'allow' \| 'strip' \| 'error'` | `'allow'` | `fieldSchemas`가 활성화된 경우 변경된 경로가 `fieldSchemas` 항목과 매칭되지 않을 때 처리하는 방식. 기본값은 `'allow'`입니다. [스키마 및 마이그레이션](./schemas-and-migrations.ko.md) 참고 |
| `fieldSchemas` | `Readonly<Record<string, AnyStandardSchema>>` | `undefined` | 부분 쓰기의 변경 경로 검증기 |
| `schemaVersion` | `number` | `undefined` | 생성, 전체 set, 마이그레이션을 거친 읽기에 기록할 현재 버전 |
| `versionField` | `string` | `'schemaVersion'` | 최상위 버전 필드 |
| `migrations` | `readonly MigrationStep[]` | `undefined` | `toVersion`과 `ops`를 포함하는 읽기 시 적용 단계 |
| `softDelete` | `SoftDeleteConfig` | `undefined` | boolean 또는 `{ enabled?, field? }`. `true`는 `deletedAt` 사용 |

> **참고:** `injectId !== false`이면 `immutableFields`를 `[]`로 지정해도 `'id'`는 `set` / `update`에서 제거된다.

#### 예외 매트릭스

| 에러 | 발생 조건 |
| --- | --- |
| `TypeError` | `name`이 비어 있거나, `/`·`\0`를 포함하거나, `.`·`..`이거나, `/^__.*__$/` 예약어임 |
| `TypeError` | `archiveCollectionName`이 비어 있거나, `/`·`\0`를 포함하거나, `.`·`..`이거나, `/^__.*__$/` 예약어임 |

#### I/O 및 비용

순수 인메모리 설정. **Firestore RPC 0회.**

#### 엣지 케이스

- Zod `z.object(...)` 스키마를 쓸 때 `createdAt`, `updatedAt`, `parentalId`를 `schemas.get`(또는 `schemas.base`)에 선언하지 않으면 읽기 시 조용히 제거된다. 주입한 `id`는 스키마 출력에 없으면 검증 후 다시 붙인다. `schema` 축약형을 쓸 때는 그 스키마 하나에 해당 필드를 optional로 선언한다.
- `archiveCollectionName` 기본값은 모델 생성 시점에 결정되며, `Model` 속성은 `readonly`이므로 이후에 `name`을 바꿀 수 없다.

```ts
import { z } from 'zod';
import { createMemoryAdapter, defineModel } from '@blueheartsworkshop/typed-firestore-odm';
import { timestampSchema } from '@blueheartsworkshop/typed-firestore-odm/zod';

const userFields = z.object({ name: z.string().min(1), age: z.number() });

const User = defineModel({
  name: 'users',
  schemas: {
    base: userFields,
    get: userFields.extend({
      id: z.string(),
      createdAt: timestampSchema(),
      updatedAt: timestampSchema(),
    }),
  },
});

const users = User.collection(createMemoryAdapter());
await users.create({ name: 'Ada', age: 36 }, 'ada');
const ada = await users.doc('ada').get();
```

#### transform과 hook

```ts
interface FieldTransform<TValue> {
  read?(value: any, context: ReadContext): any;
  write?(value: TValue, context: WriteContext): any;
}

interface LifecycleHooks {
  beforeCreate?: WriteFilter;
  beforeSet?: WriteFilter;    // merge `set` / `merge()`에도 적용
  beforeUpdate?: WriteFilter;
  afterRead?: ReadFilter;
}
```

| 방향 | 순서 |
| --- | --- |
| 쓰기(`create`, `set`, `update`) | `writeFilters` → `transforms.write` → `beforeCreate` / `beforeSet` / `beforeUpdate` → 제외 필드 제거와 검증 |
| 읽기 | `id` 주입 → `readFilters` → `transforms.read` → `afterRead` → 검증 |

- `create`에서는 쓰기 단계 전에 `id`를 제거한다.
- `transforms`는 최상위 key에만 적용한다. `update()`의 점 경로 key(`'profile.name'`)는 변환하지 않는다.
- `write`는 `undefined`와 FieldValue sentinel을 건너뛰고, `read`는 없거나 `undefined`인 값을 건너뛴다.
- 검증은 변환된 값에 대해 실행하므로 해당 방향의 스키마를 만족해야 한다(변환이 타입을 바꾸면 `get` / `set` 스키마를 나눈다).
- 쿼리 값(`where`, cursor)은 **변환하지 않는다**. 저장된 형태의 값을 전달한다.
- `getRaw()`, `archive`, `restore`는 transform과 hook을 실행하지 않는다.
- filter와 hook은 동기 함수이며 사용할 데이터 객체를 반환한다.

#### scope

각 scope는 첫 번째 인자로 새 쿼리를 받아 쿼리를 반환한다. 나머지 인자는 호출자에게 노출된다.

YAML 코드젠은 정적 `QuerySpec`마다 `query.apply(spec)`를 호출하는 스코프 콜백을 생성합니다. `softDelete`를 켜면 컬렉션과 컬렉션 그룹에 인자가 없는 `active()`와 `trashed()` 스코프가 생깁니다. 각각 지정한 마커에 `== null`과 `!= null` 조건을 적용합니다. 이름이 같은 사용자 정의 스코프가 우선합니다.

```ts
const Member = defineModel({
  name: 'members',
  schema: z.object({ email: z.string(), age: z.number(), createdAt: timestampSchema().optional() }),
  timestamps: true,
  archive: 'members_trash',
  softDelete: true,
  transforms: { email: { write: email => email.trim().toLowerCase() } },
  hooks: { beforeCreate: data => ({ ...data, age: data.age ?? 0 }) },
  scopes: {
    adults: query => query.where('age', '>=', 18),
    olderThan: (query, age: number) => query.where('age', '>', age),
  },
});

const members = Member.collection(createMemoryAdapter());
await members.scopes.adults().orderBy('age').get();
await members.scopes.olderThan(30).count();
await members.scopes.active().get();
await members.scopes.trashed().get();
```

scope의 결과는 일반 `TypedQuery`이므로 builder와 종결 메서드를 이어서 호출할 수 있다. scope끼리는 체이닝할 수 없고, `ArchiveCollection`에는 `scopes`가 없다.

---

### 선언형 마이그레이션

`applyMigrations(data: Readonly<Record<string, unknown>>, options: MigrationOptions): Record<string, unknown>`는 대기 중인 단계를 복사본에 적용합니다. `MigrationOptions`는 선택 속성 `schemaVersion`, `versionField`, `migrations`를 받습니다. `MigrationStep`에는 `toVersion`과 `ops: readonly MigrationOp[]`가 있습니다. `MigrationOp`는 `rename`, `copy`, `default`, `coerce`, `drop`을 지원합니다. `CoerceTarget`은 `'number' | 'int' | 'string' | 'boolean' | 'date'`입니다. 버전이나 마이그레이션 단계가 설정되면 변환 읽기에서 파이프라인이 이 함수를 호출합니다. [스키마 및 마이그레이션](./schemas-and-migrations.ko.md) 참고.

---

### `defineSchema`

컬렉션 계층을 위에서 아래로 선언한다. 모든 노드는 `Model`이 되며, `subcollections`는 부모보다 먼저 만들어진다.

```ts
function defineSchema<const TTree extends SchemaTree>(tree: TTree): SchemaModels<TTree>;

interface SchemaTree { readonly [key: string]: SchemaNode }
type SchemaNode = AnyModel | SchemaNodeConfig;
```

- `SchemaNodeConfig`는 `schema` **또는** `schemas`와 그 밖의 `defineModel` 옵션을 받는다. `name`은 선택이며 기본값은 노드 key이고, `subcollections`는 중첩 `SchemaTree`다.
- 노드에 기존 `Model`을 넣으면 그대로 사용한다.
- `SchemaModels<TTree>`는 key별 모델 타입 맵이므로 결과를 `createDatabase`에 그대로 전달할 수 있다.
- `defineSchema` 안에서는 `transforms` 값과 `scopes`의 `query` 인자에 문맥 타입이 적용되지 않는다(`any`). 따라서 `scopes` 호출 결과의 타입이 사라진다. 타입이 지정된 scope나 transform이 필요하면 해당 노드를 `defineModel`로 만들어 트리에 넣는다.
- 순수 인메모리 구성이며 **Firestore RPC 0회**다. 예외는 `defineModel`과 같다.

```ts
const models = defineSchema({
  orgs: {
    schema: z.object({ name: z.string() }),
    subcollections: {
      projects: {
        schema: z.object({ title: z.string() }),
        subcollections: { tasks: { schema: z.object({ title: z.string(), done: z.boolean() }) } },
      },
    },
  },
});

const db = createDatabase(createMemoryAdapter(), models);
await db.collections.orgs.doc('acme').sub.projects.doc('p1').sub.tasks.create({ title: 'Ship', done: false });
const open = await db.groups.tasks.find({ where: { done: false } });
```

---

### `Model`

| 멤버 | 타입 / 반환 | 비고 |
| --- | --- | --- |
| `name` | `TName` | 읽기 전용 컬렉션 ID |
| `schemas` | `TSchemas` | 읽기 전용 `{ base, get?, set?, create? }` |
| `pipeline` | `ConverterPipeline<TSchemas>` | 읽기 전용 파이프라인 인스턴스 |
| `archiveCollectionName` | `string` | 읽기 전용 아카이브 컬렉션 ID |
| `subcollections` | `TSubcollections` | 읽기 전용 자식 모델 맵 |
| `injectId` | `TInjectId` | `id` 주입 제어 읽기 전용 플래그(기본값 `true`) |
| `scopes` | `ModelScopeSet<TSchemas, TInjectId, TScopes, TSoftDelete>` | 읽기 전용 scope 정의(기본값 `{}`) |
| `isBase(value)` | `value is InferSchemaInput<TSchemas['base']>` | `base` 스키마 입력의 동기 type guard |
| `isGet(value)` | `value is InferGetInput<TSchemas>` | `get ?? base` 스키마 입력의 동기 type guard |
| `isSet(value)` | `value is InferSetInput<TSchemas>` | `set ?? base` 스키마 입력의 동기 type guard |
| `isCreate(value)` | `value is InferCreateInput<TSchemas>` | `create ?? set ?? base` 스키마 입력의 동기 type guard |
| `withSubcollections(subcollections)` | `Model<TName, TSchemas, MergeSubcollections<TSubcollections, TExtra>, TInjectId, TScopes, TSoftDelete>` | 서브컬렉션을 추가·덮어쓴 새 `Model` 반환 |
| `extend(overrides)` | `Model<TNextName, TNextSchemas, MergeSubcollections<…>, TNextInjectId, MergeScopes<…>, TNextSoftDelete>` | `readFilters`/`writeFilters`(이어 붙임), `immutableFields`(중복 제거, 기본 `['createdAt']` 유지), `ignoreAttributesAtUpdate`(중복 제거), `subcollections`, `transforms`(필드별), `hooks`(hook별), `scopes`(이름별), `migrations`(추가, 대상 버전 중복 거부)를 병합한 새 `Model` 반환. `schema` 축약형이 아닌 `schemas`를 받음 |
| `collection(adapter, path = name)` | `Collection<this>` | `joinPath`로 `path` 정규화 |
| `collectionGroup(adapter)` | `CollectionGroup<this>` | `collectionId = name` 범위 |
| `archiveCollection(adapter, path = archiveCollectionName)` | `ArchiveCollection<this>` | 기본값은 **최상위** 아카이브 컬렉션 |
| `bind(adapter, path = name)` | `BoundModel<this>` | `adapter`(및 선택적 `path`)를 한 번 바인딩해 `BoundModel` 반환 |

#### 예외 매트릭스

| 에러 | 발생 조건 |
| --- | --- |
| `Error` | `isBase` / `isGet` / `isSet` / `isCreate` 호출 시 대상 스키마가 Promise / thenable을 반환함 |

#### I/O 및 비용

모든 `Model` 멤버와 팩토리 메서드는 동기이며 **Firestore RPC 0회**다.

#### 엣지 케이스

- `model.archiveCollection(adapter)`는 **최상위** 아카이브 컬렉션(`archived_<name>`)을 가리킨다. 서브컬렉션 문서는 같은 부모 아래의 형제 컬렉션을 쓰도록 `collection.archiveCollection()` 또는 `document.archiveCollection()`을 사용한다.
- `isBase`, `isGet`, `isSet`, `isCreate`는 동기 검증을 실행하며, 실패 시 `SchemaValidationError`를 던지지 않고 `false`를 반환한다.
- `model.extend(overrides)`는 원본 모델을 변경하지 않고 병합된 옵션으로 새 `Model` 인스턴스를 만든다. `overrides.immutableFields`를 넘기면 기존 보호 필드를 버리지 않고 기존 값(또는 기본값 `['createdAt']`)과 병합한다.

---

### `BoundModel`

`model.bind(adapter, path?)`의 반환 타입으로, 호출마다 `adapter`를 반복 전달하지 않도록 묶어 둔 헬퍼다.

```ts
interface BoundModel<TModel extends AnyModel> {
  readonly model: TModel;
  readonly adapter: FirestoreAdapter;
  readonly collection: Collection<TModel>;
  doc(id?: string): Document<TModel>;
  collectionGroup(): CollectionGroup<TModel>;
  archiveCollection(path?: string): ArchiveCollection<TModel>;
}
```

- 인자 없이 `archiveCollection()`을 호출하면 `collection.archiveCollection()`(같은 부모 아래 형제 아카이브)에 위임한다. `path`를 명시하면 `model.archiveCollection(adapter, path)`에 위임한다.
- 순수 인메모리 래퍼이며 **Firestore RPC 0회**다.

---

### `createDatabase`

여러 모델을 단일 `FirestoreAdapter` 인스턴스 아래 묶어 컬렉션, 컬렉션 그룹, 아카이브, 배치, 트랜잭션을 하나의 타입 안전 인터페이스로 제공한다.

```ts
function createDatabase<const TModels extends Record<string, AnyModel>>(
  adapter: FirestoreAdapter,
  models: TModels,
): Database<TModels>;

interface Database<TModels extends Record<string, AnyModel>> {
  readonly adapter: FirestoreAdapter;
  readonly models: TModels;
  readonly collections: DatabaseCollections<TModels>;
  readonly groups: DatabaseGroups<TModels>;
  readonly archives: DatabaseArchives<TModels>;
  batch(callback: (batch: TypedBatch) => void | Promise<void>): Promise<void>;
  batch(): TypedBatch;
  transaction<T>(callback: (tx: TypedTransaction) => T | Promise<T>): Promise<T>;
}
```

| 멤버 | 타입 | 비고 |
| --- | --- | --- |
| `adapter` | `FirestoreAdapter` | 공유 어댑터 인스턴스 |
| `models` | `TModels` | `createDatabase`에 전달한 원본 모델 맵 |
| `collections` | `{ readonly [K in keyof TModels]: Collection<TModels[K]> }` | 모델 key별 사전 생성된 `Collection` |
| `groups` | `DatabaseGroups<TModels>` | 모델 key와 **모든 중첩 서브컬렉션 key**별 `CollectionGroup`(`CollectAllModels<TModels>`) |
| `archives` | `{ readonly [K in keyof TModels]: ArchiveCollection<TModels[K]> }` | 모델 key별 사전 생성된 최상위 `ArchiveCollection` |
| `batch()` | `TypedBatch` | `createTypedBatch(adapter)` 단축 메서드. `commit()`은 직접 호출 |
| `batch(callback)` | `Promise<void>` | 동기·비동기 콜백을 실행한 뒤 커밋. 콜백이 throw하거나 reject하면 아무것도 커밋하지 않음 |
| `transaction(callback)` | `Promise<T>` | `runTypedTransaction(adapter, callback)` 단축 메서드 |

순수 인메모리 구성이며 **Firestore RPC 0회**다.

`collections`와 `archives`에는 전달한 key만 있다. `groups`는 중첩 `subcollections`까지 수집한다.

- key가 겹치면 더 얕은 단계가 우선한다. 즉 최상위 key가 같은 이름의 서브컬렉션보다 우선한다.
- `CollectAllModels`의 타입은 서브컬렉션 5단계까지만 추적한다. 런타임에는 모든 단계를 등록한다.
- 서브컬렉션 타입이 `Record<string, AnyModel>`뿐인 모델은 타입이 지정된 key를 만들지 않는다.

```ts
import { createDatabase, createMemoryAdapter } from '@blueheartsworkshop/typed-firestore-odm';

const db = createDatabase(createMemoryAdapter(), { users: User, posts: Post });
await db.collections.users.create({ name: 'Ada', age: 36 }, 'ada');
const allPosts = await db.groups.posts.getAll();
await db.batch(batch => batch.delete(db.collections.posts.doc('old')));
await db.transaction(async tx => {
  const user = await tx.get(db.collections.users.doc('ada'));
  if (user) tx.update(db.collections.users.doc('ada'), { age: user.age + 1 });
});
```

---

### `Collection`

속성: `path`(`joinPath`로 정규화), `parentId`(`string | undefined`), `model`, `adapter`.

| 메서드 | 반환 | I/O 및 비용 |
| --- | --- | --- |
| `doc(id?)` | `Document<M>` | **RPC 0회.** 생략 시 클라이언트에서 ID 생성 |
| `create(data, id?)` | `Promise<Document<M>>` | Admin: 쓰기 1회 · Web: 트랜잭션 1회(읽기 1 + 쓰기 1) |
| `getMany(ids, options?)` | `Promise<readonly (ModelGetData<M> \| undefined)[]>` | `[]` → **RPC 0회**. Admin: `db.getAll` 1회 · Web: `ceil(uniqueIds / 30)`개의 `in` 쿼리 |
| `getAll(options?)` | `Promise<readonly ModelGetData<M>[]>` | 쿼리 RPC 1회. 문서당 읽기 1회 과금(빈 컬렉션도 Firestore는 최소 1회) |
| `query(spec?)` | `TypedQuery<M>` | 종결 메서드 호출 전까지 **RPC 0회**. `spec`은 [`QuerySpec`](#queryspec) |
| `find(spec?, options?)` | `Promise<readonly T[]>` | `query(spec).get(options)`. 쿼리 RPC 1회 |
| `findOne(spec?, options?)` | `Promise<T \| undefined>` | `query(spec).first(options)`. 쿼리 RPC 1회 |
| `scopes` | `BoundScopes<M['scopes']>` | **RPC 0회.** 호출할 때마다 이 컬렉션의 새 쿼리에서 시작. [scope](#scope) 참고 |
| `where<P, Op>(field, op, value)` | `TypedQuery<M>` | 종결 메서드 호출 전까지 **RPC 0회**. `field`는 `QueryField<ModelGetData<M>>`, `value`는 `WhereValue<..., Op>` |
| `orderBy(field, direction?)` | `TypedQuery<M>` | 종결 메서드 호출 전까지 **RPC 0회**. `field`는 `QueryField<ModelGetData<M>>` |
| `select<const Fields>(...fields)` | `TypedQuery<M, SelectResult<ModelGetData<M>, Fields[number]>>` | 종결 메서드 호출 전까지 **RPC 0회**. 결과 타입을 좁히고 `validate` 기본값은 `false` |
| `limit(count)` | `TypedQuery<M>` | 종결 메서드 호출 전까지 **RPC 0회** |
| `aggregate<TSpec>(spec)` / `count()` / `sum(field)` / `average(field)` | 서버 집계 Promise | 집계 RPC 1회(`spec`: `TypedAggregateSpec<ModelGetData<M>>`, `sum`/`average` `field`: `NumericFieldPath<ModelGetData<M>>`) |
| `paginate(options)` | `Promise<PageResult<ModelGetData<M>>>` | `limit(pageSize + 1)` 쿼리 RPC 1회 |
| `stream(options?)` | `AsyncGenerator<ModelGetData<M>>` | 페이지당 `paginate` RPC 1회(기본 `pageSize = 100`) |
| `bulkCreate(items, options?)` | `Promise<readonly Document<M>[]>` | `[]` → **RPC 0회**. `ceil(items.length / chunkSize)`회 배치 커밋(Web은 청크마다 트랜잭션으로 승격) |
| `bulkUpdate(items, options?)` | `Promise<void>` | `[]` → **RPC 0회**. `ceil(items.length / chunkSize)`회 배치 커밋 |
| `bulkDelete(ids, options?)` | `Promise<void>` | `[]` → **RPC 0회**. `ceil(ids.length / chunkSize)`회 배치 커밋 |
| `archiveCollection()` | `ArchiveCollection<M>` | **RPC 0회.** 같은 부모 아래 형제 컬렉션 |

#### 파라미터 제약 및 기본값

| 타입 / 옵션 | 필드 | 타입 | 기본값 | 제약 |
| --- | --- | --- | --- | --- |
| `ReadOptions` | `validate` | `boolean \| undefined` | `model.validateOnGet` (`true`) | 명시한 `true` / `false`가 모델 기본값보다 우선 |
| `BulkWriteOptions` | `chunkSize` | `number \| undefined` | `500` | 정수 `1..500` |
| `BulkWriteOptions` | `concurrency` | `number \| undefined` | `1` | 정수 `>= 1` |
| `BulkCreateItem<M>` | `id` | `string \| undefined` | 자동 생성 | 지정 시 비어 있지 않고 `/` 없음 |
| `BulkCreateItem<M>` | `data` | `ModelCreateInput<M>` | 필수 | `validateOnWrite !== false`이면 `create ?? set ?? base`로 검증 |
| `BulkUpdateItem<M>` | `id` | `string` | 필수 | 비어 있지 않고 `/` 없음 |
| `BulkUpdateItem<M>` | `data` | `ModelUpdateInput<M>` | 필수 | 스키마 검증 없음. 제외 필드는 제거 |

#### 예외 매트릭스

| 메서드 | 에러 | 발생 조건 |
| --- | --- | --- |
| `doc`, `create`, `getMany`, `bulk*` | `TypeError` | 전달한 문서 ID가 비어 있거나 `/`를 포함함(`assertPathSegment`) |
| `bulkCreate`, `bulkUpdate`, `bulkDelete` | `RangeError` | `chunkSize`가 `1..500` 정수가 아니거나 `concurrency`가 `>= 1` 정수가 아님(**빈 배열이어도 검사함**) |
| `create`, `bulkCreate` | `SchemaValidationError` | 입력이 `set ?? base` 스키마 검증에 실패함 |
| `create`, `bulkCreate` | `TypeError` | 스키마가 plain object가 아닌 값을 반환함 |
| `create`, `bulkCreate` | `Error` | 비동기 스키마, 또는 문서가 이미 존재함(Admin/Web 어댑터 에러, Memory/Web `Error`) |
| `getMany`, `getAll` | `SchemaValidationError` | 조회된 문서 중 하나라도 `get ?? base` 검증에 실패함(전체 호출 실패) |
| `bulkUpdate` | 어댑터 / Firestore 에러 | 대상 문서가 존재하지 않음(Firestore `NOT_FOUND`, Memory `Error`) |

#### 엣지 케이스

- **빈 입력 no-op:** `getMany([])`는 `[]`, `bulkCreate([])`는 `[]`, `bulkUpdate([])`와 `bulkDelete([])`는 **RPC 0회**로 즉시 완료된다. 다만 `bulk*`는 빈 배열이어도 `chunkSize`와 `concurrency`를 먼저 검증한다.
- **`getMany` 순서와 중복:** 입력 순서를 유지하며, 같은 ID가 여러 번 있으면 스냅샷을 반복해 넣고, 없는 위치에는 `undefined`를 반환한다. Web에서는 `in` 쿼리 전에 중복 ID를 제거한다.
- **청크 간 부분 커밋:** `bulkCreate`, `bulkUpdate`, `bulkDelete`는 각 청크를 독립 커밋한다. `N`번째 청크가 실패하면(`bulkCreate` 워커 안의 `SchemaValidationError` 포함) `1..N-1`번째 청크는 커밋된 채로 남는다.
- **`bulkCreate` 반환 순서:** ID를 자동 생성하거나 `concurrency > 1`이어도 입력 순서대로 `Document<M>[]`를 반환한다.
- **Web `bulkCreate` 읽기 비용:** Web SDK에는 네이티브 `create`가 없으므로 각 청크가 `runTransaction` 안에서 실행되어 쓰기 전 모든 항목의 존재 여부를 읽는다. [쿼리와 성능](./queries-and-performance.ko.md)을 참고한다.

---

### `TypedQuery`

```ts
class TypedQuery<
  TModel extends AnyModel,
  TResult = ModelGetData<TModel>,
  TQuery = ModelGetData<TModel>,
  TRaw = Record<string, unknown>,
  TProjection = TQuery,
>
```

불변 객체다. 각 builder는 제약 조건을 추가한 새 `TypedQuery`를 반환한다. `TQuery`는 전체 모델 쿼리 타입(`ModelGetData<M>`)을 추적하고, `TResult`는 출력 형태(`select()` 호출 시 `SelectResult<TQuery, Fields[number]>`로 축소)를 추적한다.

#### Builders

| Builder | 시그니처 / 허용 값 | 제약 / 비고 |
| --- | --- | --- |
| `apply(spec)` | `spec: QuerySpec<TQuery, TSelect>` | [`QuerySpec`](#queryspec)의 모든 절을 추가. `spec.select`가 있으면 결과 타입을 좁힘 |
| `where<P extends QueryField<TQuery>, Op extends WhereFilterOp>(field, op, value)` | `op`: `< <= == != >= > array-contains in array-contains-any not-in` | `TQuery` 기준 엄격한 필드 경로 타이핑. `value`는 `WhereValue<P extends '__name__' ? string : PathValue<TQuery, P>, Op>` |
| `orderBy(field, direction?)` | `field: QueryField<TQuery>`, `direction?: 'asc' \| 'desc'`(SDK 기본 `'asc'`) | Firestore에서는 다중 필드·필터 정렬 시 색인이 필요함 |
| `select<const Fields extends readonly FieldPath<TQuery>[]>(...fields)` | 반환: `TypedQuery<TModel, SelectResult<TQuery, Fields[number]>, TQuery>` | `{ validate }`를 명시하지 않으면 `validate`를 자동으로 `false`로 설정 |
| `limit(count)` | `count: number` | 0 이상 정수(Memory는 위반 시 `Error('Invalid query limit')`) |
| `limitToLast(count)` | `count: number` | 최소 1개 이상의 `orderBy` 필요 |
| `startAt(...values)` / `startAfter(...values)` | snapshot이 아닌 cursor **값** | `orderBy` 개수·순서와 일치해야 함(Memory는 초과 시 `Error('Too many cursor values')`) |
| `endAt(...values)` / `endBefore(...values)` | snapshot이 아닌 cursor **값** | `startAt` / `startAfter`와 동일 |

#### `QuerySpec`

builder의 선언형 표현이며 `query(spec)`, `find`, `findOne`, `apply`가 받는다.

```ts
interface QuerySpec<T, TSelect> {
  where?: WhereSpec<T>;
  orderBy?: OrderBySpec<T>;      // { age: 'desc' } 또는 [{ field: 'age', direction: 'desc' }]
  select?: TSelect;              // readonly FieldPath<T>[]
  limit?: number;
  limitToLast?: number;
  startAt?: readonly unknown[];
  startAfter?: readonly unknown[];
  endAt?: readonly unknown[];
  endBefore?: readonly unknown[];
}
```

```ts
await users.find({
  where: { name: { in: ['Ada', 'Grace'] }, age: { gte: 18, lt: 65 } },
  orderBy: { age: 'desc' },
  select: ['name', 'age'],
  limit: 10,
});
const ada = await users.findOne({ where: { name: 'Ada' } });
```

- `where`의 일반 값은 `==`를 뜻한다. **모든** key가 연산자인 plain object는 연산자 맵이다. Firestore 연산자(`'=='`, `'>='`, `'in'`, …) 또는 별칭 `eq`, `ne`, `lt`, `lte`, `gt`, `gte`, `notIn`, `arrayContains`, `arrayContainsAny`를 쓴다. key가 모두 연산자처럼 보이는 맵 필드를 비교하려면 `{ '==': value }`로 쓴다.
- 값이 `undefined`인 필드나 연산자는 비교하지 않고 **건너뛴다**. 선택 필터에는 편리하지만, ID나 테넌트 값이 `undefined`이면 쿼리 범위가 넓어진다.
- `orderBy` 객체 형태는 key 순서가 정렬 우선순위이며, 방향이 `undefined`인 key는 건너뛴다. 배열 형태는 `direction`을 생략하면 SDK 기본값을 쓴다.
- 각 절은 대응하는 체이닝 호출과 똑같이 추가되므로 Firestore 제약과 색인 요구 사항도 같다.

#### 종결 메서드

| 종결 메서드 | 반환 | 기본값 / 동작 | I/O 및 비용 |
| --- | --- | --- | --- |
| `get(options?)` | `Promise<readonly TResult[]>` | 변환·검증(`select()` 사용 시 `options.validate`가 `undefined`이면 자동 비활성) | 쿼리 RPC 1회 |
| `getRaw()` | `Promise<readonly Record<string, unknown>[]>` | `pipeline.fromFirestoreRaw(data)`만 실행. `id`, `readFilters`, 검증 없음 | 쿼리 RPC 1회 |
| `first(options?)` | `Promise<TResult \| undefined>` | 일반 쿼리에 `limit(1)` 적용 | 쿼리 RPC 1회 |
| `aggregate<TSpec extends TypedAggregateSpec<TQuery>>(spec)` | `Promise<AggregateResult<TSpec>>` | 실행 전 `select` 제약 제거. `sum`/`average`는 `NumericFieldPath<TQuery>`만 허용 | 집계 RPC 1회 |
| `count()` | `Promise<number>` | 빈 결과셋에서 `0` 반환 | 집계 RPC 1회 |
| `sum(field)` | `Promise<number>` | `field: NumericFieldPath<TQuery>`. 빈 결과셋 또는 숫자 필드 없음 시 `0` 반환 | 집계 RPC 1회 |
| `average(field)` | `Promise<number \| null>` | `field: NumericFieldPath<TQuery>`. 빈 결과셋 또는 숫자 필드 없음 시 `null` 반환 | 집계 RPC 1회 |
| `paginate(options)` | `Promise<PageResult<TResult>>` | 마지막 정렬 필드가 `__name__`이 아니면 추가 | `limit(pageSize + 1)` 쿼리 RPC 1회 |
| `stream(options?)` | `AsyncGenerator<TResult>` | 기본 `pageSize = 100`으로 `paginate` 반복 | 페이지당 RPC 1회. `break` 시 즉시 중단 |

#### 파라미터 제약 및 기본값

| 타입 / 옵션 | 필드 | 타입 | 기본값 | 제약 |
| --- | --- | --- | --- | --- |
| `PaginateOptions` | `pageSize` | `number` | 필수 | 정수 `>= 1` |
| `PaginateOptions` | `cursor` | `readonly unknown[] \| undefined` | `undefined` | 같은 쿼리의 `nextCursor`를 전달 |
| `PaginateOptions` | `validate` | `boolean \| undefined` | `select()` 사용 시 `false`, 아니면 `model.validateOnGet` | 명시한 값이 우선 |
| `StreamOptions` | `pageSize` | `number \| undefined` | `100` | 정수 `>= 1`(첫 페이지 요청 시점에 지연 검사) |
| `StreamOptions` | `validate` | `boolean \| undefined` | `paginate`와 동일 | 명시한 값이 우선 |
| `TypedAggregateSpec<T>` | `[key]` | `{ type: 'count' } \| { type: 'sum'; field: NumericFieldPath<T> } \| { type: 'average'; field: NumericFieldPath<T> }` | 필수 | 결과 key가 spec key와 일치 |

#### 예외 매트릭스

| 에러 | 발생 조건 |
| --- | --- |
| `RangeError` | `paginate` 또는 `stream`의 `pageSize`가 `>= 1`인 정수가 아님(`pageSize must be an integer >= 1`) |
| `Error` | `paginate()` 또는 `stream()`에 `limit()`이나 `limitToLast()`가 있거나 마지막 `select()`에 `__name__` 외의 정렬 필드가 빠짐 |
| `SchemaValidationError` | `get()`, `first()`, `paginate()`, `stream()`에서 문서 하나라도 `get ?? base` 검증에 실패함 |
| `TypeError` | 스키마가 plain object가 아닌 값을 반환함 |
| `Error` | 읽기 검증 중 비동기 스키마 |
| `Error` | Memory adapter: `orderBy` 없는 `limitToLast`, 잘못된 limit(`< 0` 또는 비정수), 너무 많은 cursor 값 |
| 어댑터 / Firestore 에러 | 복합·컬렉션 그룹 색인 누락(`FAILED_PRECONDITION`), 잘못된 부등호 + `orderBy` 조합, `orderBy` 없는 `limitToLast` |

#### 엣지 케이스

- **`select()` 자동 비활성:** `select('name')` 호출 시 `{ validate }`를 생략하면 부분 프로젝션이 필수 필드 검증에 걸리지 않도록 `validate: false`를 자동 적용한다. `select('name').get({ validate: true })`처럼 명시하면 검증이 켜지며, 빠진 필드가 `get ?? base`에서 optional이 아니면 실패한다.
- **Web `select()` 비용:** Web SDK에는 서버 프로젝션이 없으므로 `createWebAdapter`는 전체 문서를 내려받은 뒤 `projectFields`로 클라이언트에서 추려낸다. 과금은 Admin과 Web 모두 문서당 읽기 1회다.
- `.limit(5).first()`는 `limit(1)`로 실행한다. `.limitToLast(3).first()`는 마지막 세 문서 중 정렬상 첫 문서를 반환한다.
- **검증 실패 시 쿼리 전체 실패:** 50개 중 1개 문서만 검증에 실패해도 `get()`은 `SchemaValidationError`로 전체 실패한다.
- **빈 집계 결과:** `count()`는 `0`, `sum(field)`는 `0`, `average(field)`는 `null`을 반환한다. Memory에서는 숫자가 아니거나 유한하지 않은 값(`NaN` / `Infinity`)을 `sum`과 `average`에서 제외한다.
- `paginate()`는 빠진 부등식 필드를 이름순으로 정렬 목록에 추가하고 `__name__`으로 동률을 구분한다. 자동 추가 필드는 마지막 정렬 방향을 따르고 `select()`와 커서에도 포함된다.
- **`Collection` vs `CollectionGroup`의 `'__name__'` cursor:** `Collection`은 `lastSnapshot.id`, `CollectionGroup`은 `lastSnapshot.path`를 사용한다.

---

### `CollectionGroup`

속성: `collectionId`(`model.name`과 같음), `model`, `adapter`.

메서드: `query(spec?)`, `find(spec?, options?)`, `findOne(spec?, options?)`, `scopes`, `where<P, Op>(field, op, value)`, `orderBy(field, direction?)`, `select<const Fields>(...fields)`, `limit(count)`, `getAll(options?)`, `aggregate<TSpec>(spec)`, `count()`, `sum(field)`, `average(field)`, `paginate(options)`, `stream(options?)`.

`Collection` 및 `TypedQuery`와 동일한 엄격한 필드 경로 타이핑(`QueryField`, `WhereValue`, `SelectResult`, `TypedAggregateSpec`, `NumericFieldPath`)을 사용한다.

- `limitToLast`, `startAt`, `startAfter`, `endAt`, `endBefore`, `first`, `getRaw`는 `.query()`를 거쳐 사용한다.
- 단일 문서·쓰기 메서드(`doc`, `create`, `getMany`, `bulk*`, `archiveCollection`)는 의도적으로 제공하지 않는다.

#### I/O 및 비용

`Collection` / `TypedQuery`와 동일한 메서드별 RPC 구조를 가지며, 모든 부모 경로 아래 마지막 세그먼트가 `collectionId`인 컬렉션을 대상으로 스캔한다.

#### 엣지 케이스

- **기본 cursor 형식:** `CollectionGroup.query()`는 `isCollectionGroup = true`로 생성되므로, 명시적 `orderBy`가 없을 때 `paginate()` / `stream()`의 `nextCursor`는 `id`(`['p1']`)가 아니라 **전체 문서 `path`**(예: `['authors/ada/posts/p1']`)를 담는다.
- **Firestore 색인 범위:** 필터·정렬이 있는 `CollectionGroup` 쿼리는 단일 컬렉션 복합 색인과 별도로 **collection group 범위 색인**이 필요하다.
- **Memory 매칭 방식:** 문서 경로의 뒤에서 두 번째 세그먼트가 `collectionId`와 일치하는지 검사한다(`parts.at(-2) === scope`).

---

### `Document`

속성: `id`, `path`(`joinPath`로 정규화), `parentId`(`string | undefined`), `model`, `adapter`.

| 메서드 | 동작 | I/O 및 비용 |
| --- | --- | --- |
| `get(options?)` | 변환된 데이터 또는 `undefined` | 읽기 RPC 1회 |
| `getRaw()` | `fromFirestoreRaw`를 거친 저장 데이터 또는 `undefined` | 읽기 RPC 1회 |
| `getOrThrow(options?)` | 변환된 데이터. 없으면 `DocumentNotFoundError` | 읽기 RPC 1회 |
| `exists()` | `snapshot.exists` (`boolean`) 반환 | 읽기 RPC 1회(Firestore에서 전체 문서 읽기 과금) |
| `create(data)` | `create ?? set ?? base` 검증, 타임스탬프·`parentalId` 추가. 있으면 실패 | Admin: 쓰기 1회 · Web: 트랜잭션 1회(읽기 1 + 쓰기 1) |
| `set(data)` | 문서 전체 덮어쓰기. `set ?? base` 검증, 제외 필드 이중 제거, `updatedAt` 설정 | 쓰기 RPC 1회 |
| `set(data, { merge: true })` | 부분 병합. `fieldSchemas` 설정 시 변경 경로 검증, 제외 필드 제거, `updatedAt` 설정 | 쓰기 RPC 1회 |
| `set(data, { mergeFields })` | 지정 필드 병합. `fieldSchemas` 설정 시 변경 경로 검증, 제외 필드 제거, `updatedAt` 설정 | 쓰기 RPC 1회 |
| `merge(data)` | `set(data, { merge: true })`의 축약형 | 쓰기 RPC 1회 |
| `update(data)` | 부분 갱신. `fieldSchemas` 설정 시 변경 경로 검증, 제외 필드 제거, `updatedAt` 설정. 없으면 실패 | 쓰기 RPC 1회 |
| `softDelete()` / `restore()` | 소프트 삭제 필드를 각각 서버 타임스탬프 또는 `null`로 갱신. 기능을 비활성화한 모델에서는 실패 | 쓰기 RPC 1회 |
| `delete()` | 문서 삭제(없어도 성공하는 멱등 연산) | 쓰기 RPC 1회 |
| `archive(archiveCollection?)` | `archiveCollection.archiveDocument(this)`로 위임 | 트랜잭션 1회(읽기 1 + 생성 1 + 삭제 1) |
| `subcollection(key)` | 자식 `Collection<ModelSubcollections<M>[K]>` | **RPC 0회** |
| `sub` | `DocumentSubcollections<M>`: 속성 방식 접근. `doc.sub.tasks`는 `doc.subcollection('tasks')`와 같음 | **RPC 0회** |
| `archiveCollection()` | 같은 부모 아래 형제 `ArchiveCollection<M>` | **RPC 0회** |

#### 파라미터 제약 및 기본값

- 생성자 `path`: `joinPath(path)`로 정규화되며 `getDocumentIdFromPath(path)`가 비어 있지 않도록 짝수 개(`>= 2`) 세그먼트여야 한다.
- `set(data, options)`: `merge: true` 또는 `mergeFields`가 정의되어 있으면 `ConverterPipeline.toFirestoreSet`은 merge 모드(검증 생략)로 동작한다. 둘 다 넘기면 `mergeFields`가 우선한다. 병합 데이터의 타입은 점 경로 key가 없는 `ModelMergeSetInput<M>`이다. 데이터는 중첩 객체로 전달하고, 점으로 구분한 경로는 `mergeFields` 마스크에만 넣는다. 자동 타임스탬프가 켜져 있으면 ODM이 설정된 수정 타임스탬프 필드(기본값 `updatedAt`)를 마스크에 추가하며, 트랜잭션·배치 쓰기에도 적용된다. `injectId: false`이면 `id`는 일반 필드이므로 쓰기에서 유지된다.
- `archive(archiveCollection)`: 기본값은 `this.archiveCollection()`.

#### 예외 매트릭스

| 메서드 | 에러 | 발생 조건 |
| --- | --- | --- |
| 생성자 | `TypeError` | `path`가 비어 있거나 세그먼트 수가 홀수(`Invalid Firestore document path: ...`) |
| `getOrThrow` | `DocumentNotFoundError` | 문서가 존재하지 않음 |
| `get`, `getOrThrow` | `SchemaValidationError` | 저장 데이터가 `get ?? base` 검증에 실패함 |
| `create`, 비-merge `set` | `SchemaValidationError` | 입력이 `set ?? base` 검증에 실패함 |
| `create`, 비-merge `set`, `get`, `getOrThrow` | `TypeError` | 스키마가 plain object가 아닌 값을 반환함 |
| `create`, 비-merge `set`, `get`, `getOrThrow` | `Error` | 비동기 스키마 |
| `create` | 어댑터 에러 | 문서가 이미 존재함 |
| `update` | 어댑터 에러 | 문서가 존재하지 않음 |
| `archive` | `DocumentNotFoundError` / `TypeError` | 원본 문서 없음, 어댑터 불일치, 아카이브 경로와 문서 경로 동일 |
| `subcollection` | `TypeError` | `key`가 `model.subcollections`의 own property가 아님(`Unknown subcollection: ...`) |

#### 엣지 케이스

- **비-merge `set()`은 `createdAt`을 보존하지 않는다:** 문서 전체를 덮어쓰고 `updatedAt`만 찍으므로, `createdAt`을 유지하려면 `update()`나 `set(data, { merge: true })`를 사용한다.
- **`sub`의 없는 key:** `doc.sub.unknown`은 `undefined`이고 타입 오류다. `subcollection('unknown')`은 `TypeError`를 던진다.
- **Memory `mergeFields` 검사:** `mergeFields`에 적은 필드가 `data`에서 `undefined`이면 `MemoryAdapter`는 `Error('Missing merge field: ...')`를 던진다.
- **`exists()` 비용:** Firestore SDK에는 무료 존재 확인 API가 없으므로 `exists()`는 전체 문서 읽기로 과금된다.

---

### `DocumentNotFoundError`

```ts
class DocumentNotFoundError extends Error {
  constructor(readonly path: string, readonly id: string = getDocumentIdFromPath(path) ?? '');
  readonly path: string;
  readonly id: string;
}
```

- `name`은 `'DocumentNotFoundError'`.
- 메시지는 `` `Document not found: ${path}` ``.
- `Document.getOrThrow()`, `ArchiveCollection.restore()`, `TypedTransaction.getOrThrow()`, `TypedTransaction.archive()`(`Document.archive()`·`ArchiveCollection.archiveDocument()` 내부 포함)에서 발생한다.

---

### `ArchiveCollection`

속성: `path`(`joinPath`로 정규화), `parentId`(`string | undefined`), `model`, `adapter`.

| 메서드 | 동작 | I/O 및 비용 |
| --- | --- | --- |
| `doc(id)` | 아카이브 내부의 `Document<M>` | **RPC 0회** |
| `get(id)` / `getRaw(id)` | 저장된 **원본** 데이터 또는 `undefined` | 읽기 RPC 1회 |
| `getAll()` | 전체 기록의 **원본** 데이터 | 쿼리 RPC 1회 |
| `query(spec?)` | `archivedAt` 등 아카이브 필드로 조회한다. `get()`, `first()`, `paginate()`는 모델 변환을 적용한다. `getRaw()`는 선택한 저장 필드 타입을 반환한다. | 종결 전 **RPC 0회** |
| `find(spec?, options?)` / `findOne(spec?, options?)` | 모델 변환을 적용하는 `query(spec).get(options)` / `.first(options)`. `spec`은 `ModelArchivedData<M>` 기준으로 타입 지정 | 쿼리 RPC 1회 |
| `where`, `orderBy`, `select`, `limit` | `query()`의 같은 builder 단축 메서드 | 종결 전 **RPC 0회** |
| `aggregate`, `count`, `sum`, `average`, `paginate`, `stream` | `TypedQuery`와 동일 | `TypedQuery`와 동일 |
| `archiveDocument(sourceDoc)` | `runTypedTransaction(this.adapter, tx => tx.archive(sourceDoc, this))` | 트랜잭션 1회(읽기 1 + 생성 1 + 삭제 1) |
| `restore(id, targetCollection)` | 트랜잭션으로 복원하고 복원된 `Document<M>` 반환 | 트랜잭션 1회(읽기 1 + 생성 1 + 삭제 1) |
| `purge(id)` | 아카이브 기록 영구 삭제(멱등) | 쓰기 RPC 1회 |

#### 예외 매트릭스

| 메서드 | 에러 | 발생 조건 |
| --- | --- | --- |
| `doc`, `get`, `getRaw`, `restore`, `purge` | `TypeError` | `id`가 비어 있거나 `/`를 포함함 |
| `archiveDocument` | `TypeError` | `sourceDoc.adapter !== this.adapter` 또는 아카이브 경로와 `sourceDoc.path` 동일 |
| `archiveDocument` | `DocumentNotFoundError` | 원본 문서가 존재하지 않음 |
| `restore` | `TypeError` | `targetCollection.adapter !== this.adapter` 또는 `source.path === target.path` |
| `restore` | `DocumentNotFoundError` | 아카이브 기록이 존재하지 않음 |
| `restore` | 어댑터 에러 | 대상 문서가 이미 존재함(`tx.create` 사용) |

#### 엣지 케이스

- **`get()` / `getAll()`은 변환하지 않는다:** 반환 타입은 `ModelArchivedData<M>`이지만 내부적으로 `getRaw()`를 호출하므로 검증, `readFilters`, `id` 주입을 하지 않는다.
- **`query().get()`은 변환한다:** `archive.get(id)`와 달리 `archive.query().get()`은 `fromFirestoreGet`과 `get ?? base` 검증을 실행한다. 아카이브 문서에 필수 필드가 없거나 스키마에 없는 `archivedAt`이 있다면 `{ validate: false }`를 넘겨야 한다.
- **spec의 `select`:** `query(spec)`, `find`, `findOne`은 `.select()`처럼 결과 타입을 선택한 필드로 좁히고(`id`가 있으면 유지) 검증을 자동으로 끈다.
- **`restore()`는 `set` 검증을 하지 않는다:** `pipeline.toFirestoreRestore`로 `archivedAtField`(`injectId: false`가 아니면 `id`도)를 제거하고 `updatedAt`만 갱신하며, 기존 `createdAt`과 저장 필드를 유지한다.

---

### 트랜잭션과 배치

```ts
function runTypedTransaction<T>(
  adapter: FirestoreAdapter,
  fn: (tx: TypedTransaction) => T | Promise<T>,
): Promise<T>;

function createTypedBatch(adapter: FirestoreAdapter): TypedBatch;

const transaction: { run: typeof runTypedTransaction; batch: typeof createTypedBatch };
```

| 메서드 | `TypedTransaction` | `TypedBatch` | 동기 / 비동기 |
| --- | :---: | :---: | --- |
| `create(doc, data)` | ✓ | ✓ | 동기(대기열) |
| `set(doc, data, options?)` | ✓ | ✓ | 동기(대기열) |
| `update(doc, data)` | ✓ | ✓ | 동기(대기열) |
| `softDelete(doc)` / `restore(doc)` | ✓ | ✓ | 동기(대기열에 추가) |
| `delete(doc)` | ✓ | ✓ | 동기(대기열) |
| `get(doc, options?)` / `getRaw(doc)` | ✓ | | 비동기(Promise) |
| `getOrThrow(doc, options?)` | ✓ | | 비동기(Promise. 없으면 `DocumentNotFoundError`로 reject) |
| `getMany(docs, options?)` | ✓ | | 비동기(Promise. 문서당 트랜잭션 읽기 1회, 입력 순서 유지, 없으면 `undefined`) |
| `archive(doc, archiveCollection?)` | ✓ | | 비동기(Promise: 읽기 후 쓰기 대기열 추가) |
| `commit()` | | ✓ | 비동기(Promise) |

#### 파라미터 제약 및 기본값

- 트랜잭션·배치에 넘기는 모든 문서·아카이브 컬렉션은 정확히 같은 `adapter` 인스턴스(`===`)여야 한다.
- Firestore는 `TypedBatch` 커밋당 최대 **500건 쓰기**를 제한한다. `TypedBatch`는 자동 청킹하지 않으므로 500건을 넘기면 `Collection.bulk*`를 사용한다.
- `MemoryAdapter.runTransaction`은 동시 쓰기 충돌 시 최대 **5회** 재시도한다.

#### 예외 매트릭스

| 에러 | 발생 조건 |
| --- | --- |
| `TypeError` | `doc.adapter !== txAdapter` 또는 `archiveCollection.adapter !== txAdapter` |
| `TypeError` | `tx.archive(doc, archive)`에서 `archive.doc(doc.id).path === doc.path` |
| `DocumentNotFoundError` | `tx.archive(doc)` 또는 `tx.getOrThrow(doc)` 호출 시 `doc`이 없음 |
| `SchemaValidationError` | `create` / 비-merge `set`이 `set ?? base`에 실패하거나 `tx.get`이 `get ?? base`에 실패함 |
| `Error` | 쓰기 대기열 추가 후 `tx.get` / `tx.getOrThrow` / `tx.getMany` / `tx.getRaw` / `tx.archive` 호출(`Transaction reads must precede writes`) |
| `Error` | 이미 커밋된 `TypedBatch`에 쓰기 메서드 또는 `commit()` 재호출(`Batch has already been committed`) |
| `Error` | `MemoryAdapter`: 충돌 재시도 5회 초과(`Transaction conflicted with concurrent writes`) |

#### 엣지 케이스

- **`create()`를 포함한 Web `TypedBatch`:** 배치에 `create()`가 하나라도 있으면 `createWebAdapter`는 존재 여부 선검사를 위해 전체 배치를 `runTransaction`으로 실행한다(추가 읽기와 경합 재시도 가능).
- **트랜잭션 콜백 순수성:** 경합 시 Firestore가 `fn`을 여러 번 재실행할 수 있으므로 `fn` 안에서 외부 상태를 변경하지 않는다. [트랜잭션과 에러](./transactions-and-errors.ko.md)를 참고한다.

```ts
const doc = users.doc('ada');

await runTypedTransaction(users.adapter, async tx => {
  const user = await tx.get(doc);
  if (user) tx.update(doc, { age: user.age + 1 });
});

const batch = createTypedBatch(users.adapter);
batch.create(users.doc('grace'), { name: 'Grace', age: 40 });
batch.delete(doc);
await batch.commit();
```

---

### 컨버터 파이프라인

```ts
class ConverterPipeline<TSchemas extends SchemaSet = SchemaSet> {
  constructor(options?: ConverterPipelineOptions<TSchemas>);
  fromFirestoreRaw(data: Data): Data;
  fromFirestoreGet(data: Data, context: ReadContext, options?: { validate?: boolean }): Data;
  toFirestoreCreate(data: Data, context: WriteContext): Data;
  toFirestoreSet(data: Data, context: WriteContext, options?: { merge?: boolean }): Data;
  toFirestoreUpdate(data: Data, context: WriteContext): Data;
  toFirestoreArchive(data: Data, context: WriteContext): Data;
  toFirestoreRestore(data: Data, context: WriteContext): Data;
}

function createConverterPipeline(options?: ConverterPipelineOptions): ConverterPipeline;
const pipeline: ConverterPipeline; // default options, no schemas
```

| 메서드 | 제외 필드 제거 | 타임스탬프 추가 | 검증 | 비고 |
| --- | :---: | :---: | :---: | --- |
| `fromFirestoreRaw` | — | — | — | `data` 그대로 반환 |
| `fromFirestoreGet` | — | — | `get ?? base`(활성 시) | `id` 주입(`injectId !== false`), `readFilters` 실행 |
| `toFirestoreCreate` | `id`만(`injectId !== false`) | `createdAt`, `updatedAt` | `create ?? set ?? base`(활성 시) | `id` 제거 후, 검증 전 `writeFilters` 실행. 중첩 문서이고 없으면 `parentalId` 추가 |
| `toFirestoreSet` (`merge: false`) | 검증 전후 모두 | `updatedAt` | `set ?? base`(활성 시) | `stripUpdateFields` 전 `writeFilters` 실행. `createdAt`은 추가하지 **않음** |
| `toFirestoreSet` (`merge: true`) | 예 | `updatedAt` | — | `stripUpdateFields` 전 `writeFilters` 실행. 스키마 검증 생략 |
| `toFirestoreUpdate` | 예 | `updatedAt` | — | `stripUpdateFields` 전 `writeFilters` 실행. 중첩 제외가 없으면 제로카피 패스트패스 |
| `toFirestoreArchive` | `id`만(`injectId !== false`) | `archivedAt`, `updatedAt` | — | 나머지 필드 원문 유지 |
| `toFirestoreRestore` | `id`(`injectId !== false`), `archivedAtField` | `updatedAt` | — | 나머지 필드(`createdAt` 포함) 유지 |

#### 예외 매트릭스

| 에러 | 발생 조건 |
| --- | --- |
| `SchemaValidationError` | 쓰기(어떤 sentinel placeholder도 스키마를 통과하지 못하는 경우 포함) 또는 읽기에서 스키마 검증 실패 |
| `TypeError` | 스키마가 plain object가 아닌 값을 반환함(`A Firestore document schema must return an object`) |
| `Error` | 비동기 스키마 |

#### 엣지 케이스

- **쓰기 시 sentinel placeholder 재시도:** `data`에 `FieldValueSentinel`이 있고 스키마가 거부하면, 파이프라인은 placeholder(`increment` → `[operand, 0]`, `arrayUnion`/`arrayRemove` → `[elements]`, `serverTimestamp` → `[TimestampLike, Date]`, `deleteField` key는 검증용 복사본에서 제외)로 재시도한다. 성공하면 스키마 출력에 남아 있는 경로에만 sentinel을 복원하므로, 스키마가 제거한 key는 되살아나지 않는다. 어떤 placeholder도 스키마를 통과하지 못하면 `SchemaValidationError`를 던지며, 검증되지 않은 입력은 기록하지 않는다. placeholder는 Firestore에 저장될 값의 제약을 강제하지 않는다. 엄격한 제약이 필요하면 타임스탬프 필드에는 `timestampSchema()`를, sentinel을 명시적으로 허용하려면 `withFieldValueSchema()`를 사용한다.
- **중첩 제외 후 빈 객체 제거:** dot-path 제외로 중첩 map의 모든 key가 사라지면, 기존 map을 `{}`로 덮어쓰지 않도록 부모 key도 함께 드롭한다. sentinel과 `TimestampLike`는 map으로 순회하지 않고 원자 값으로 취급한다.
- **I/O 및 비용:** 순수 CPU. **Firestore RPC 0회.**

`ConverterPipelineOptions`는 `transforms`, `hooks`, boolean `timestamps`도 받는다. 위 표의 "`writeFilters` 실행"은 `writeFilters`, `transforms.write`, 해당 쓰기 hook 순서를 뜻하고, 읽기는 `readFilters`, `transforms.read`, `hooks.afterRead` 순서다. [transform과 hook](#transform과-hook) 참고.

타입: `ConverterMode`, `ReadContext`, `WriteContext`, `ReadFilter`, `WriteFilter`, `ConverterPipelineOptions`, `FieldTransform`, `LifecycleHooks`, `TimestampOptions`. [컨버터](./converters.ko.md)를 참고한다.

---

#### 부분 업데이트 검증 옵션

```ts
type UnknownUpdatePathMode = 'allow' | 'strip' | 'error';

interface ConverterPipelineOptions {
  // ...기존 옵션
  fieldSchemas?: Readonly<Record<string, AnyStandardSchema>>; // 점 경로, `*`는 레코드의 임의 키
  unknownUpdatePath?: UnknownUpdatePathMode;               // 기본 'allow', fieldSchemas 필요
}
```

- `fieldSchemas`는 `update()`와 merge `set()`을 변경 경로 검증에 옵트인시킵니다(`defineModel`에서도 받으며 `extend` 시 병합). 센티널은 유지되고 대상 스키마와 대조되며 실패 시 `SchemaValidationError`가 발생합니다.
- `UnknownUpdatePathMode`: `'allow'`는 일치하지 않는 변경 경로를 통과, `'strip'`은 제거, `'error'`는 `Unknown update path: <path>`를 던집니다.
- `validateOnWrite: false`면 비활성화됩니다. [스키마 및 마이그레이션](./schemas-and-migrations.ko.md)을 참고하세요.

### Standard Schema 헬퍼

| Export | 동작 | 예외 |
| --- | --- | --- |
| `validateSchema(schema, value, { schemaName? })` | 출력 반환 | 이슈 시 `SchemaValidationError`, 비동기 스키마 시 일반 `Error` |
| `safeValidateSchema(schema, value)` | `{ success: true, value }` 또는 `{ success: false, issues }` | 비동기 스키마 시 일반 `Error` |
| `validateSchemaAsync(schema, value, { schemaName? })` | `validateSchema`의 Promise 버전 | 이슈 시 `SchemaValidationError` |
| `safeValidateSchemaAsync(schema, value)` | `safeValidateSchema`의 Promise 버전 | 검증 이슈로 throw하지 않음 |
| `createTypeGuard(schema)` | `(value: unknown) => value is InferSchemaInput<S>` | 비동기 스키마 시 일반 `Error` |
| `isStandardSchema(value)` | `value['~standard'].validate`가 함수이면 `true` | 없음 |
| `isBaseSchema` | `isStandardSchema`의 별칭 | 없음 |
| `SchemaValidationError` | `readonly issues`, `readonly schemaName`을 가진 `Error` | — |
| `ValidationResult<T>` | 판별 유니온 결과 타입 | — |

`SchemaValidationError.message`는 이슈 메시지를 `'; '`로 이어 붙이며, 비어 있으면 `'Schema validation failed'`를 쓴다. 모델과 `ConverterPipeline`은 동기 검증만 사용한다.

---

### FieldValue sentinel

| 함수 | 효과 | 엣지 케이스 |
| --- | --- | --- |
| `serverTimestamp()` | 서버 쓰기 시각 | Memory adapter에서는 `MemoryTimestamp.now()`로 치환 |
| `increment(n)` | 원자적 숫자 덧셈 | Memory에서는 기존 값이 없거나 숫자가 아니면 `0`으로 취급(`n` 저장) |
| `arrayUnion(...elements)` | 없는 원소만 추가 | Memory에서는 구조적 깊은 비교 수행 |
| `arrayRemove(...elements)` | 일치하는 원소 모두 제거 | Memory에서는 구조적 깊은 비교 수행 |
| `deleteField()` | 필드 삭제 | `update()`·merge `set()` 전용(Firestore는 `create()`·비-merge `set()`에서 거부) |

헬퍼: `fieldValues`(다섯 함수를 묶은 객체), `isFieldValueSentinel(value)`, `isTimestampLike(value)`(숫자 `seconds`/`nanoseconds`, 함수 `toDate`/`toMillis`, 선택적 함수 `isEqual` 검사).

타입: `FieldValueSentinel`, `FieldValueKind`, `ServerTimestampSentinel`, `IncrementSentinel`, `ArrayUnionSentinel<T>`, `ArrayRemoveSentinel<T>`, `DeleteFieldSentinel`, `TimestampLike`, `DateLike`.

팩터리는 `Symbol.for('typed-firestore-odm.fieldValue')`로 브랜딩한 동결 객체를 반환하며, `isFieldValueSentinel`은 이 브랜드를 요구한다. `__odmFieldValue` 문자열만 일치하는 일반 객체나 파싱한 JSON은 일반 데이터다.

같은 모델 코드가 Admin, Web, Memory 어댑터에서 똑같이 동작하도록 SDK 전용 `FieldValue` 객체 대신 이 sentinel을 사용한다.

---

### 타입 유틸리티

| 타입 | 의미 |
| --- | --- |
| `WithFieldValue<T>` | `Date`, `TimestampLike`, `number`, 배열, 중첩 객체에 맞는 sentinel을 허용한 `T` |
| `PartialWithFieldValue<T>` | deep partial. `deleteField()`도 허용 |
| `DotUpdateData<T>` | `PartialWithFieldValue<T>`에 중첩 dot-path key(`Exclude<FieldPath<T>, keyof T>`)를 더해 `PartialWithFieldValue<PathValue<T, P>> \| DeleteFieldSentinel` 허용 |
| `UpdateData<T>` | `DotUpdateData<T>`의 별칭 |
| `FieldPath<T, D = 5>` | 깊이 `D`까지 `T`의 점 표기법 필드 경로 유니온(`Date`, `TimestampLike`, `Uint8Array`, 배열, 함수, sentinel은 리프로 취급) |
| `PathValue<T, P>` | `T`에서 dot-path `P`의 값 타입(상위 optional/nullable의 `undefined`/`null` 전파) |
| `NumericFieldPath<T>` | non-nullish 값 타입이 `number`에 할당 가능한 `FieldPath<T>`의 부분집합 |
| `QueryField<T>` | `FieldPath<T> \| '__name__'` |
| `WhereValue<V, Op>` | 연산자별 `where()` 값 타입(`in`/`not-in` → 배열, `array-contains` → 원소, `array-contains-any` → 원소 배열) |
| `SelectResult<T, F>` | 선택한 필드 경로 `F`로 좁혀진 프로젝션 타입(`T`에 `id`가 있으면 유지) |
| `TypedAggregateFieldSpec<T>` / `TypedAggregateSpec<T>` | `sum`/`average`를 `NumericFieldPath<T>`로 제한한 집계 스펙 |
| `SchemaSet<TBase, TGet, TSet, TCreate>` | `{ base, get?, set?, create? }` |
| `InferSchemaInput<S>` / `InferSchemaOutput<S>` | 스키마 입력 / 출력 |
| `InferBaseData<TSchemas>` | `base` 출력 |
| `InferGetInput<TSchemas>` / `InferGetData<TSchemas>` | `get ?? base` 입력 / 출력 |
| `InferSetInput<TSchemas>` / `InferSetOutput<TSchemas>` | `set ?? base` 입력 / 출력 |
| `InferCreateInput<TSchemas>` / `InferCreateOutput<TSchemas>` | `create ?? set ?? base` 입력 / 출력 |
| `ModelGetData<M>` | `get()`의 결과. `injectId !== false`이고 스키마 출력에 `id`가 없으면 `{ readonly id: string }`을 자동 교차 |
| `ModelSetInput<M>` | `WithFieldValue<InferSetInput<M['schemas']>>` |
| `ModelCreateInput<M>` | `WithFieldValue<InferCreateInput<M['schemas']>>` |
| `ModelMergeSetInput<M>` | merge `set`의 입력: `PartialWithFieldValue<InferSetInput<M['schemas']>>`(중첩 객체, 점 경로 key 없음) |
| `ModelUpdateInput<M>` | `update`의 입력(`UpdateData<InferSetInput<M['schemas']>>`, 점 경로 허용) |
| `ModelArchivedData<M>` | `InferBaseData<M['schemas']> & { archivedAt?: TimestampLike }`. `injectId: false`가 아니면 `id`를 제외 |
| `ModelSubcollections<M>` | 선언한 자식 모델 |
| `DocumentSubcollections<M>` | `document.sub`의 타입 |
| `CollectAllModels<TModels>` | 전달한 모델과 중첩 서브컬렉션 모델(최대 5단계)을 선언한 key로 모은 타입 |
| `SchemaModels<TTree>` / `SchemaNodeModel<TNode, TKey>` | `defineSchema`가 만드는 모델 타입 |
| `QuerySpec<T, TSelect>` / `WhereSpec<T>` / `OrderBySpec<T>` | 선언형 쿼리 타입 |
| `BoundScopes<TScopes>` | 첫 번째 쿼리 인자가 적용된 scope 함수 타입 |

그 밖의 export 타입: `AnyModel`, `ModelOptions`, `ModelShorthandOptions`, `ModelExtendOptions`, `ModelFieldTransforms`, `ModelScope`, `ModelScopes`, `ScopeDefinitions`, `ScopeQuery`, `SchemaTree`, `SchemaNode`, `SchemaNodeConfig`, `WhereFieldValue`, `WhereOperatorMap`, `QuerySpecResult`, `QuerySpecRaw`, `BoundModel`, `Database`, `DatabaseCollections`, `DatabaseGroups`, `DatabaseArchives`, `AnyStandardSchema`, `BaseSchema`, `GetSchema`, `SetSchema`, `CreateSchema`, `StandardSchemaV1`, `WhereFilterOp`, `OrderByDirection`, `DocumentIdMeta`, `TimestampsMeta`, `ParentalMeta`, `ArchiveMeta`, `JoinPath<A, B>`, `IsLeafValue<T>`.

---

### 경로 유틸리티

| 함수 | 예 → 결과 | 엣지 케이스 |
| --- | --- | --- |
| `splitPath(path)` | `'a//b/'` → `['a', 'b']` | 빈 세그먼트 제거 |
| `joinPath(...segments)` | `('users/', '/ada')` → `'users/ada'` | 슬래시 정규화 |
| `getDocumentIdFromPath(path)` | `'users/ada'` → `'ada'` | 홀수 세그먼트(컬렉션 경로)에서는 `''` 반환 |
| `getCollectionNameFromPath(path)` | `'users/ada/posts/p1'` → `'posts'` | 빈 경로에서는 `''` 반환 |
| `getParentDocumentId(collectionPath)` | `'users/ada/posts'` → `'ada'` | **컬렉션** 경로를 기대. 최상위 컬렉션은 `undefined` |
| `getParentCollectionPath(docPath)` | `'users/ada/posts/p1'` → `'users/ada/posts'` | 세그먼트 2개 미만이면 `''` 반환 |

---

### Memory adapter

```ts
// import { createMemoryAdapter } from '@blueheartsworkshop/typed-firestore-odm/memory';  // 또는 '@blueheartsworkshop/typed-firestore-odm'
function createMemoryAdapter(options?: MemoryAdapterOptions): MemoryAdapter;

interface MemoryAdapter extends FirestoreAdapter {
  readonly kind: 'memory';
  clear(): void;
  dump(): Map<string, Record<string, unknown>>; // copy, keyed by document path
}

class MemoryTimestamp implements TimestampLike {
  constructor(seconds: number, nanoseconds: number);
  static now(): MemoryTimestamp;
  toDate(): Date;
  toMillis(): number;
  isEqual(other: TimestampLike): boolean;
}
```

#### `MemoryAdapterOptions` 및 `NonNumericIncrementInfo`

```ts
interface MemoryAdapterOptions {
  // increment()가 숫자가 아닌 기존 값을 만났을 때 호출됩니다. 쓰기는 Firestore 의미론
  // (피연산자가 값을 대체)을 그대로 따르며, 필드가 없을 때는 호출되지 않습니다.
  onNonNumericIncrement?: (info: NonNumericIncrementInfo) => void;
}

interface NonNumericIncrementInfo {
  readonly path: string;     // 문서 경로
  readonly field: string;    // 필드의 점 경로
  readonly previous: unknown; // 저장돼 있던 숫자가 아닌 값
  readonly operand: number;
}
```

#### 동작 동등성 비교

| 항목 | Memory adapter | 실제 Firestore (Admin / Web) |
| --- | --- | --- |
| 복합·컬렉션 그룹 색인 | **검사하지 않음** | 필수(`FAILED_PRECONDITION`) |
| `getDocuments` / `getMany` | 즉시 Map 조회 | Admin: `db.getAll` · Web: 30개 단위 `in` 쿼리 청크 |
| `select()` | 클라이언트 `projectFields` | Admin: 서버 측 · Web: 클라이언트 `projectFields` |
| `create` / `bulkCreate` | 원자적 Map 검사 | Admin: 네이티브 `create` · Web: `runTransaction` 래핑 |
| 트랜잭션 재시도 한도 | 최대 5회 후 `Error` | SDK 자체 백오프·재시도 |
| `null`이 포함된 쿼리 조건 | `!= null`은 존재하는 필드의 `null` 이외 값과 일치. `null`을 포함한 `not-in` 조건에는 일치하는 문서가 없음 | Firestore 백엔드가 평가 |
| `orderBy` 필드 누락 문서 | 결과에서 제외 | 결과에서 제외 |
| `sum` / `average`의 비유한 수 | 무시 | 서버 집계 규칙 |

---

### 코드젠 타입

```ts
// YAML `validateOnUpdate` (모델 수준: true | 'strict', 필드 수준: boolean)
type ValidateOnUpdateSpec = boolean | 'strict';
```

`true`는 검증 대상 경로의 검증기를 출력합니다. `'strict'`는 `unknownUpdatePath: 'error'`도 출력합니다. 필드 수준 `false`는 해당 필드를 제외합니다. [YAML 코드젠](./yaml-codegen.ko.md)을 참고하세요.

### Adapter 타입

타입 전용 export: `FirestoreAdapter`(별칭 `Adapter`), `AdapterTransaction`, `AdapterBatch`, `DocumentSnapshotLike`, `QueryConstraintSpec`, `AggregateFieldSpec`, `AggregateSpec`, `AggregateResult`, `SetOptions`. [어댑터](./adapters.ko.md#커스텀-adapter)를 참고한다.

---

## `@blueheartsworkshop/typed-firestore-odm/admin`

```ts
import { getFirestore } from 'firebase-admin/firestore';
import { createAdminAdapter } from '@blueheartsworkshop/typed-firestore-odm/admin';

const adapter = createAdminAdapter(getFirestore());
```

- 시그니처: `createAdminAdapter(db: Firestore): FirestoreAdapter`.
- peer dependency `firebase-admin >= 12` 필요.
- `kind`: `'admin'`. 네이티브 `db.getAll()`(경로 500개 단위 청크), 네이티브 `doc.create()`, 서버 측 `.select()`, `AggregateField`, `Timestamp.now()`를 사용한다.

---

## `@blueheartsworkshop/typed-firestore-odm/web`

```ts
import { getFirestore } from 'firebase/firestore';
import { createWebAdapter } from '@blueheartsworkshop/typed-firestore-odm/web';

const adapter = createWebAdapter(getFirestore(app));
```

- 시그니처: `createWebAdapter(db: Firestore): FirestoreAdapter`.
- peer dependency `firebase >= 11` 필요.
- `kind`: `'web'`. 주요 차이점:
  - `getDocuments`는 경로를 정규화해 컬렉션별로 그룹화하고 ID 중복을 제거한 뒤, 최대 **30개 ID** 단위 `where(documentId(), 'in', chunk)` 쿼리를 동시에 최대 **20개**씩 실행한다.
  - `createDocument`와 `create`가 하나라도 포함된 `createBatch()`는 존재 여부 선검사를 위해 `runTransaction` 안에서 실행된다.
  - `select()`는 전체 문서를 내려받은 뒤 `projectFields`로 클라이언트에서 필드를 추려낸다.

---

## `@blueheartsworkshop/typed-firestore-odm/zod`

peer dependency `zod >= 3.24.0 || >= 4.0.0` 필요.

| Export | 허용 값 / 반환 | 비고 |
| --- | --- | --- |
| `timestampSchema()` | 모든 `TimestampLike`(Admin, Web, `MemoryTimestamp`) | `isTimestampLike` 기반 커스텀 Zod 스키마 |
| `dateOrTimestampSchema()` | `Date` 또는 `TimestampLike` | `z.union([z.date(), timestampSchema()])` |
| `fieldValueSchema()` | 모든 ODM `FieldValueSentinel` | `isFieldValueSentinel` 기반 커스텀 Zod 스키마 |
| `withFieldValueSchema(schema)` | `schema` 또는 모든 ODM sentinel | 스키마 출력 타입을 sentinel까지 확장 |
| `createModelSchemas({ base, get?, set?, create? })` | 타입 지정 `SchemaSet<TBase, TGet, TSet, TCreate>` | `undefined`인 `get` / `set` / `create` key 생략 |

```ts
import { z } from 'zod';
import { createModelSchemas, dateOrTimestampSchema, timestampSchema } from '@blueheartsworkshop/typed-firestore-odm/zod';

const base = z.object({ title: z.string(), publishedAt: dateOrTimestampSchema().optional() });

const schemas = createModelSchemas({
  base,
  get: base.extend({ id: z.string(), createdAt: timestampSchema() }),
});
```

sentinel은 쓰기 검증 시 `ConverterPipeline`이 이미 처리하므로, 모델에 sentinel을 전달하려는 목적만이라면 대개 `withFieldValueSchema`가 필요 없다. 어떤 placeholder도 통과할 수 없는 제약(예: 숫자·배열의 `.min()`)에는 필요하며, 없으면 쓰기가 `SchemaValidationError`를 던진다.

---

## `@blueheartsworkshop/typed-firestore-odm/codegen`

빌드 시점의 YAML → TypeScript 생성 기능이다. [YAML 코드 생성](./yaml-codegen.ko.md)을 참고한다.

| Export | 시그니처 | 비고 |
| --- | --- | --- |
| `parseModelsYaml` | `(yamlText: string) => ModelsConfig` | 검증·정규화. 실패 시 `YamlModelError` |
| `generateTypeScript` | `(config: ModelsConfig, options?: GenerateOptions) => string` | TypeScript 소스 |
| `generateFromYaml` | `(yamlText: string, options?: GenerateOptions) => string` | 파싱 후 생성 |
| `generateFirestoreIndexes` | `(config: ModelsConfig) => FirestoreIndexesConfig` | 서브컬렉션을 포함한 모든 모델의 `indexes`로 `{ indexes, fieldOverrides? }` 생성. 동일한 항목은 중복 제거 |
| `generateIndexesFromYaml` | `(yamlText: string) => string` | 같은 결과를 `firestore.indexes.json` 형식의 텍스트로 반환 |
| `generateFirestoreRules` | `(config: ModelsConfig, options?: GenerateRulesOptions) => string` | Firestore Rules 소스. |
| `generateRulesFromYaml` | `(yamlText: string, options?: GenerateRulesOptions) => string` | YAML 파싱 후 규칙 생성. |
| `generateFixtures` | `(config: ModelsConfig, options?: GenerateFixturesOptions) => string` | TypeScript 픽스처 팩토리. |
| `generateFixturesFromYaml` | `(yamlText: string, options?: GenerateFixturesOptions) => string` | YAML 파싱 후 픽스처 생성. |
| `YamlModelError` | `class extends Error` | 선택적 `path`. 메시지는 경로로 시작 |

타입: `SchemaLibrary`, `StringFormat`, `FieldSpec`, `TimestampsSpec`, `ModelSpec`, `ModelsConfig`, `GenerateOptions`, `IndexQueryScope`, `IndexFieldSpec`, `IndexSpec`, `FirestoreIndexField`, `FirestoreIndex`, `FirestoreFieldOverride`, `FirestoreFieldOverrideIndex`, `FirestoreIndexesConfig`, `ModelRulesSpec`, `YamlScopeSpec`, `GenerateRulesOptions`, `GenerateFixturesOptions`.

---

## 트러블슈팅 FAQ

### 1. 읽기 시 레거시 문서에서 `SchemaValidationError` 발생

- **증상:** 오래된 문서 단 하나에 새로 추가한 필드가 없을 뿐인데 `getAll()`, `getMany()`, `query.get()`이 `SchemaValidationError`로 실패한다.
- **원인:** 읽기 검증은 반환된 모든 스냅샷에 적용되며, 하나라도 실패하면 전체 호출이 실패한다.
- **해결:** 전환 기간에는 `schemas.get`에서 신규 필드를 optional/default로 두고, 점검·백필 스크립트에는 `{ validate: false }`를 넘기며, 무중단 마이그레이션을 수행한다. [스키마와 마이그레이션](./schemas-and-migrations.ko.md) 참고.

### 2. `select()`가 부분 데이터를 반환하거나 `{ validate: true }`에서 실패

- **증상:** 선택하지 않은 필드가 비어 있거나, `.select('name').get({ validate: true })`가 `SchemaValidationError`를 던진다.
- **원인:** `select()`는 `options.validate`가 생략되면 의도적으로 검증을 자동 비활성화한다. `{ validate: true }`를 명시하면 부분 객체에 `get ?? base` 검증을 강제한다.
- **해결:** 프로젝션에서는 `validate`를 생략(또는 `false`)하고, 필요하면 `safeValidateSchema`로 프로젝션 전용 스키마를 검증한다. Web 어댑터에서는 `select()`가 전체 문서를 내려받은 뒤 클라이언트에서 추려낸다는 점도 유의한다. [쿼리와 성능](./queries-and-performance.ko.md) 참고.

### 3. Web `create()` / `bulkCreate()` 경합 또는 `Document already exists`

- **증상:** Web 어댑터에서 동시 쓰기가 많을 때 반복 재시도하거나 `ABORTED`, `Error: Document already exists: <path>`가 발생한다.
- **원인:** Web SDK에는 네이티브 `create()`가 없어 `createWebAdapter`가 `createDocument()`와 `create`가 포함된 `TypedBatch`를 `runTransaction`으로 감싸 존재 여부를 먼저 읽는다.
- **해결:** `bulkCreate`의 `concurrency`를 낮추거나, 멱등 덮어쓰기가 가능하면 `set(data)`를 쓰거나, 대량 삽입은 서버(Admin 어댑터)에서 실행한다. [어댑터](./adapters.ko.md) 및 [트랜잭션과 에러](./transactions-and-errors.ko.md) 참고.

### 4. `MemoryAdapter`에서는 통과하지만 Firestore에서 `FAILED_PRECONDITION` 발생

- **증상:** `createMemoryAdapter()` 단위 테스트는 통과하는데 운영/에뮬레이터에서 `The query requires an index` 에러가 난다.
- **원인:** `MemoryAdapter`는 인메모리로 필터·정렬을 계산하며 복합·컬렉션 그룹 색인 정의를 검사하지 않는다.
- **해결:** Firestore Emulator 통합 테스트를 실행하고 `firestore.indexes.json`에 필요한 색인을 선언한다(컬렉션 그룹 색인은 단일 컬렉션 색인과 범위가 별도다). [쿼리와 성능](./queries-and-performance.ko.md) 및 [테스트](./testing.ko.md) 참고.

### 5. `undefined` 필드 거부 또는 `mergeFields` 누락 필드 에러

- **증상:** Firestore SDK가 `undefined` 값을 거부하거나 `MemoryAdapter`가 `Error: Missing merge field: <field>`를 던진다.
- **원인:** SDK에서 `ignoreUndefinedProperties`를 켜지 않으면 `undefined`는 금지되며, `MemoryAdapter`는 `mergeFields`에 적힌 필드가 `data`에서 `undefined`이면 거부한다.
- **해결:** 선택적 key를 생략하거나 `deleteField()`(`update()`·merge `set()` 전용)를 사용한다. `mergeFields`에 나열한 모든 key는 페이로드에 명시적으로 포함해야 한다. [스키마와 마이그레이션](./schemas-and-migrations.ko.md) 참고.

### 6. `paginate()` / `stream()` 커서 형식 변경

`nextCursor`에는 정렬 값과 문서 키가 포함된다. 같은 쿼리에서 받은 값을 그대로 전달한다. 새 정렬이 커서 필드를 추가하면 이전 버전에서 저장한 커서는 첫 페이지부터 다시 생성한다.

### 7. `Transaction reads must precede writes` 또는 어댑터 불일치 `TypeError`

- **증상:** 트랜잭션에서 `Error: Transaction reads must precede writes` 또는 `TypeError: Document and operation must use the same adapter`가 발생한다.
- **원인:** 쓰기를 대기열에 넣은 뒤 `tx.get()`, `tx.getRaw()`, 또는 내부에서 읽는 `tx.archive()`를 호출하면 읽기-선행 규칙을 위반한다. 다른 `create*Adapter()` 인스턴스로 만든 `Document`를 넘기면 엄격한 `===` 검사에서 실패한다.
- **해결:** 모든 `tx.get()` / `tx.getRaw()`를 쓰기 전에 끝내고, 연관 컬렉션·모델은 하나의 어댑터 인스턴스를 공유한다. [트랜잭션과 에러](./transactions-and-errors.ko.md) 참고.

### 8. `set()` 후 `createdAt` 소실 또는 `ArchiveCollection.query().get()` 검증 실패

- **증상:** `doc.set(data)` 호출 뒤 `createdAt`이 사라지거나, `archive.get(id)`는 되는데 `archive.query().get()`에서 `SchemaValidationError`가 난다.
- **원인:** 비-merge `set()`은 문서를 통째로 덮어쓰며 `updatedAt`만 기록한다. `archive.get(id)`·`archive.getAll()`은 검증 없이 원본을 반환하지만 `archive.query().get()`은 `fromFirestoreGet`과 `get ?? base` 검증을 실행한다.
- **해결:** `createdAt`을 유지하려면 `doc.update()`나 `doc.set(data, { merge: true })`를 사용한다. `archive.query().get()`은 아카이브 문서가 활성 `get` 스키마와 다르면 `{ validate: false }`를 넘기거나 `getRaw()`를 사용한다. [컨버터](./converters.ko.md) 및 [트랜잭션과 에러](./transactions-and-errors.ko.md) 참고.
