[English](./api.md)

# API 레퍼런스 {#api-레퍼런스}

이 문서는 `@blueheartsworkshop/typed-firestore-odm` v1.1.0의 공개 API를 다룹니다. 열두 import 엔트리포인트는 각각 ESM·CommonJS 빌드와 대응하는 TypeScript 선언을 제공합니다.

<ReferenceDiagram variant="api-entrypoints" locale="ko" />

| 엔트리포인트 | 용도 | 런타임 |
| --- | --- | --- |
| [`@blueheartsworkshop/typed-firestore-odm`](#typed-firestore-odm) | 모델, 참조, 쿼리, 컨버터, 오류, Memory | SDK 독립 코어 |
| [`@blueheartsworkshop/typed-firestore-odm/admin`](#typed-firestore-odmadmin) | `createAdminAdapter` | `firebase-admin >= 12` |
| [`@blueheartsworkshop/typed-firestore-odm/web`](#typed-firestore-odmweb) | `createWebAdapter` | `firebase >= 11` |
| [`@blueheartsworkshop/typed-firestore-odm/memory`](#typed-firestore-odmmemory) | `createMemoryAdapter`, `MemoryTimestamp` | 프로세스 내 저장소 |
| [`@blueheartsworkshop/typed-firestore-odm/zod`](#typed-firestore-odmzod) | Zod 스키마 헬퍼 | `zod >= 3.24.0` |
| [`@blueheartsworkshop/typed-firestore-odm/yaml`](#yaml-section) | 런타임 YAML 모델 및 시딩 | Node.js 파일 로더, 번들에 포함된 YAML 파서 |
| [`@blueheartsworkshop/typed-firestore-odm/yaml/runtime`](#yaml-runtime) | 파싱된 설정에서 모델 및 데이터베이스 구성 | 브라우저·Edge·Node.js |
| [`@blueheartsworkshop/typed-firestore-odm/vite`](#vite-plugin) | YAML import 및 타입 선언 생성 | Vite / Rollup 빌드 환경 |
| [`@blueheartsworkshop/typed-firestore-odm/codegen`](#typed-firestore-odmcodegen) | YAML 파싱 및 산출물 생성 | Node.js 파일 로더, 번들에 포함된 YAML 파서 |
| [`@blueheartsworkshop/typed-firestore-odm/react`](#framework-bindings-v110) | `useReactiveStore`, `useDocument`, `useQuery` | `react >= 18` (선택적 peer) |
| [`@blueheartsworkshop/typed-firestore-odm/vue`](#framework-bindings-v110) | `useReactiveStore`, `useDocument`, `useQuery` | `vue >= 3.3` (선택적 peer) |
| [`@blueheartsworkshop/typed-firestore-odm/svelte`](#framework-bindings-v110) | `toSvelteStore`, `documentStore`, `queryStore` | `svelte >= 4` (선택적 peer, 런타임 import 0개) |

`typed-firestore-odm` CLI 실행 파일은 [YAML-First 가이드](./yaml-codegen.ko.md)를 참고하세요.

가독성을 위해 일부 제네릭 기본값과 한정자를 생략합니다. `M`은 모델이고 `Data`는 `Record<string, unknown>`입니다.

## `@blueheartsworkshop/typed-firestore-odm` {#typed-firestore-odm}

### `defineModel`

```ts
function defineModel(options: ModelShorthandOptions<TName, TBase, TSubcollections, TInjectId, TScopes> & { readonly softDelete?: TSoftDelete | undefined }):
  Model<TName, { readonly base: TBase }, TSubcollections, TInjectId, TScopes, TSoftDelete>;

function defineModel(options: ModelOptions<TName, TSchemas, TSubcollections, TInjectId, TScopes> & { readonly softDelete?: TSoftDelete | undefined }):
  Model<TName, TSchemas, TSubcollections, TInjectId, TScopes, TSoftDelete>;
```

#### 파라미터 제약 및 기본값 {#파라미터-제약-및-기본값}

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
| `immutableFields` | `readonly string[]` | 타임스탬프 활성 시 생성 타임스탬프 필드, 그 외에는 `[]` | set과 update에서 제외합니다. 점 표기 경로를 지원합니다. |
| `ignoreAttributesAtUpdate` | `readonly string[]` | `[]` | `set` / `update`에서 추가로 제거(dot path 지원) |
| `injectId` | `boolean` | `true` | `fromFirestoreGet`에서 문서 ID를 `id`로 주입. `injectId !== false`일 때 `ModelGetData<M>`이 `{ readonly id: string }`을 자동 교차 |
| `timestamps` | `boolean \| TimestampOptions` | 활성 | 기본 필드명은 `createdAt`, `updatedAt`, `archivedAt`입니다. |
| `parentalIdField` | `string \| false` | `'parentalId'` | 생성 시 부모 ID가 있고 검증 결과의 필드 값이 `undefined`이면 부모 ID를 기록합니다. |
| `validateOnGet` | `boolean` | `true` | 기본 읽기 검증 여부(호출별 `{ validate }` 또는 `select()`로 덮어씀) |
| `validateOnWrite` | `boolean` | `true` | `create`(`create ?? set ?? base`), merge가 아닌 `set`(`set ?? base`), 그리고 `update` / merge `set`의 `fieldSchemas` 검증을 제어 (`false`면 모두 비활성화) |
| `transforms` | `{ [field]?: { read?, write? } }` | `undefined` | **최상위** 필드 단위 변환. [transform과 hook](#transform과-hook) 참고 |
| `hooks` | `{ beforeCreate?, beforeSet?, beforeUpdate?, afterRead? }` | `undefined` | 라이프사이클 hook. [transform과 hook](#transform과-hook) 참고 |
| `scopes` | `Record<string, (query, ...args) => TypedQuery>` | `{}` | 이름 붙인 쿼리 조각. `collection.scopes` / `group.scopes`로 노출. [scope](#scope) 참고 |
| `unknownUpdatePath` | `UnknownUpdatePathMode` | `'allow'` | `fieldSchemas` 설정 시 매칭되지 않는 경로의 처리 정책입니다. |
| `fieldSchemas` | `Readonly<Record<string, AnyStandardSchema>>` | `undefined` | 부분 쓰기의 변경 경로 검증기 |
| `onImmutableUpdate` | `ImmutableUpdateMode` | `'strip'` | `'error'`를 지정하면 불변 경로의 업데이트를 거부합니다. |
| `schemaVersion` | `number` | `undefined` | 생성, 전체 set, 마이그레이션을 거친 읽기에 기록할 현재 버전 |
| `versionField` | `string` | `'schemaVersion'` | 최상위 버전 필드 |
| `migrations` | `readonly MigrationStep[]` | `undefined` | `toVersion`과 `ops`를 포함하는 읽기 시 적용 단계 |
| `onFutureVersion` | `FutureVersionMode` | `'passthrough'` | 저장된 버전이 `schemaVersion`보다 높은 문서의 처리 정책입니다. |
| `softDelete` | `SoftDeleteConfig` | `undefined` | boolean 또는 `{ enabled?, field? }`. `true`는 `deletedAt` 사용 |

::: tip
`injectId !== false`이면 `immutableFields`를 `[]`로 지정해도 `'id'`는 `set` / `update`에서 제거된다.
:::

#### 예외 매트릭스 {#예외-매트릭스}

| 에러 | 발생 조건 |
| --- | --- |
| `TypeError` | `name`이 비어 있거나, `/`·`\0`를 포함하거나, `.`·`..`이거나, `/^__.*__$/` 예약어임 |
| `TypeError` | `archiveCollectionName`이 비어 있거나, `/`·`\0`를 포함하거나, `.`·`..`이거나, `/^__.*__$/` 예약어임 |
| `RangeError` | 잘못된 메타데이터 필드명, 필드명 충돌 또는 잘못된 마이그레이션 설정입니다. |

#### I/O 및 비용 {#i-o-및-비용}

모델 생성은 Firestore RPC를 호출하지 않습니다. 이 절의 예제는 아래 import와 모델을 사용합니다.

#### 엣지 케이스 {#엣지-케이스}

- Zod `z.object(...)` 스키마를 쓸 때 `createdAt`, `updatedAt`, `parentalId`를 `schemas.get`(또는 `schemas.base`)에 선언하지 않으면 읽기 시 조용히 제거된다. 주입한 `id`는 스키마 출력에 없으면 검증 후 다시 붙인다. `schema` 축약형을 쓸 때는 그 스키마 하나에 해당 필드를 optional로 선언한다.
- `archiveCollectionName` 기본값은 모델 생성 시점에 결정되며, `Model` 속성은 `readonly`이므로 이후에 `name`을 바꿀 수 없다.

```ts
import { z } from 'zod';
import { createDatabase, createMemoryAdapter, createTypedBatch, defineModel, defineSchema, runTypedTransaction } from '@blueheartsworkshop/typed-firestore-odm';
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

#### transform과 hook {#transform과-hook}

```ts
interface FieldTransform<TValue = any> {
  read?(value: any, context: ReadContext): any;
  write?(value: TValue, context: WriteContext): any;
}

interface LifecycleHooks {
  readonly beforeCreate?: WriteFilter | undefined;
  readonly beforeSet?: WriteFilter | undefined;
  readonly beforeUpdate?: WriteFilter | undefined;
  readonly afterRead?: ReadFilter | undefined;
}
```

| 방향 | 순서 |
| --- | --- |
| 읽기 | 마이그레이션 → ID 주입 → `readFilters` → 읽기 transform → `afterRead` → 검증 |
| 쓰기 | `writeFilters` → set/update의 transform 전 필드 보호 → 쓰기 transform → 해당 hook → set/update의 필드 보호 → 검증 |

생성 시에는 필터 적용 전과 검증 후에 주입 대상 ID를 제거합니다. transform은 최상위 필드에 적용되며 누락된 필드나 `undefined` 값은 건너뜁니다. 쓰기 transform은 ODM sentinel도 건너뜁니다. 필터와 hook은 동기적으로 실행되며 사용할 객체를 반환합니다. 읽기와 쓰기의 표현이 다르면 스키마를 분리합니다. 쿼리 피연산자에는 저장된 표현을 사용합니다. 원본 읽기, 아카이브 이동 및 복원은 이 필터, transform, hook을 건너뜁니다.

#### scope {#scope}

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

### 선언형 마이그레이션 {#선언형-마이그레이션}

`applyMigrations(data: Readonly<Data>, options: MigrationOptions, compiled?: CompiledMigrations): Data`는 복사본에 미적용 단계를 버전 순서대로 실행합니다. 버전이 없거나 `undefined`이면 1부터 시작합니다. `onFutureVersion`에는 `'passthrough'`(기본값), `'error'`(거부), `'readonly'`(결과 동결)를 지정할 수 있습니다.

| export | 계약 |
| --- | --- |
| `MigrationOptions` | 선택 필드 `schemaVersion: number`, `versionField: string`, `migrations: readonly MigrationStep[]`, `onFutureVersion: FutureVersionMode` |
| `MigrationStep` / `MigrationOp` | `{ toVersion: number; ops: readonly MigrationOp[] }`. 연산은 `rename`, `copy`, `default`, `coerce`, `drop`입니다 |
| `CoerceTarget` | `'number'`, `'int'`, `'string'`, `'boolean'`, `'date'` 중 하나 |
| `compileMigrations(steps?, schemaVersion?, options?)` | 재사용할 `CompiledMigrations` 계획을 구성합니다. 옵션은 `Pick<MigrationOptions, 'versionField' \| 'onFutureVersion'>`입니다 |
| `assertSchemaVersion(version, versionField?)` / `assertMigrations(steps)` | 버전 설정과 마이그레이션 단계를 각각 검증합니다 |
| `deepFreeze<T>(value, seen?)` | 지원하는 값의 깊게 동결된 복제본을 반환합니다. 순환 추적에 `WeakMap<object, unknown>`을 선택적으로 받습니다 |

[선언형 마이그레이션 가이드](./schemas-and-migrations.ko.md)

### `defineSchema` {#defineschema}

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

const orgDb = createDatabase(createMemoryAdapter(), models);
await orgDb.collections.orgs.doc('acme').sub.projects.doc('p1').sub.tasks.create({ title: 'Ship', done: false });
const open = await orgDb.groups.tasks.find({ where: { done: false } });
```

### `Model` {#model}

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
| `extend(overrides)` | 병합된 타입을 가진 새 `Model` | `ModelExtendOptions`를 받습니다. 필터와 마이그레이션 단계를 이어 붙이고, 서브컬렉션·transform·hook·scope·필드 스키마·타임스탬프 설정을 병합하며, 제외 필드의 중복을 제거합니다. |
| `collection(adapter, path = name)` | `Collection<this>` | `joinPath`로 `path` 정규화 |
| `collectionGroup(adapter)` | `CollectionGroup<this>` | `collectionId = name` 범위 |
| `archiveCollection(adapter, path = archiveCollectionName)` | `ArchiveCollection<this>` | 기본값은 **최상위** 아카이브 컬렉션 |
| `bind(adapter, path = name)` | `BoundModel<this>` | `adapter`(및 선택적 `path`)를 한 번 바인딩해 `BoundModel` 반환 |

#### 예외 매트릭스 {#예외-매트릭스-1}

| 에러 | 발생 조건 |
| --- | --- |
| `Error` | `isBase` / `isGet` / `isSet` / `isCreate` 호출 시 대상 스키마가 Promise / thenable을 반환함 |

#### I/O 및 비용 {#i-o-및-비용-1}

모든 `Model` 멤버와 팩토리 메서드는 동기이며 **Firestore RPC 0회**다.

#### 엣지 케이스 {#엣지-케이스-1}

- `model.archiveCollection(adapter)`는 **최상위** 아카이브 컬렉션(`archived_<name>`)을 가리킨다. 서브컬렉션 문서는 같은 부모 아래의 형제 컬렉션을 쓰도록 `collection.archiveCollection()` 또는 `document.archiveCollection()`을 사용한다.
- `isBase`, `isGet`, `isSet`, `isCreate`는 동기 검증을 실행하며, 실패 시 `SchemaValidationError`를 던지지 않고 `false`를 반환한다.
- `extend()`에서 스키마를 교체하려면 `schemas`를 전달합니다. 비어 있지 않은 `immutableFields`로 기존 보호 필드를 추가합니다. 기본 모델에서 목록을 생략했다면 적용 중인 생성 타임스탬프 필드가 포함됩니다. 빈 배열을 넘기면 목록을 비웁니다.

### `BoundModel` {#boundmodel}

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

### `createDatabase` {#createdatabase}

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

- 서로 다른 모델 인스턴스가 그룹 키나 컬렉션 ID를 공유하면 생성 시 오류가 발생합니다. 같은 부모 아래에서 원본 컬렉션과 아카이브 컬렉션의 이름이 충돌해도 오류가 발생합니다.
- `CollectAllModels`의 타입은 서브컬렉션 8단계까지만 추적한다. 런타임에는 모든 단계를 등록한다.
- 서브컬렉션 타입이 `Record<string, AnyModel>`뿐인 모델은 타입이 지정된 key를 만들지 않는다.

```ts
const Post = defineModel({ name: 'posts', schema: z.object({ title: z.string() }) });
const db = createDatabase(createMemoryAdapter(), { users: User, posts: Post });
await db.collections.users.create({ name: 'Ada', age: 36 }, 'ada');
const allPosts = await db.groups.posts.getAll();
await db.batch(batch => batch.delete(db.collections.posts.doc('old')));
await db.transaction(async tx => {
  const user = await tx.get(db.collections.users.doc('ada'));
  if (user) tx.update(db.collections.users.doc('ada'), { age: user.age + 1 });
});
```

### `Collection` {#collection}

속성: `path`(`joinPath`로 정규화), `parentId`(`string | undefined`), `model`, `adapter`.

| 메서드 | 반환 | I/O 및 비용 |
| --- | --- | --- |
| `doc(id?)` | `Document<M>` | **RPC 0회.** 생략 시 클라이언트에서 ID 생성 |
| `create(data, id?)` | `Promise<Document<M>>` | Admin: 쓰기 1회 · Web: 트랜잭션 1회(읽기 1 + 쓰기 1) |
| `getMany(ids, options?)` | `Promise<readonly (ModelGetData<M> \| undefined)[]>` | Admin은 500개씩 `getAll`을 호출합니다. Web은 기본적으로 `getDoc`을 개별 호출하며 `inQuery` 방식을 선택할 수 있습니다. |
| `getAll(options?)` | `Promise<readonly ModelGetData<M>[]>` | 쿼리 RPC 1회. 문서당 읽기 1회 과금(빈 컬렉션도 Firestore는 최소 1회) |
| `query(spec?)` | `TypedQuery<M>` | 종결 메서드 호출 전까지 **RPC 0회**. `spec`은 [`QuerySpec`](#queryspec) |
| `includeDeleted()` / `onlyDeleted()` | `TypedQuery<M>` | `TypedQuery`와 동일한 소프트 삭제 모드입니다. |
| `find(spec?, options?)` | `Promise<readonly T[]>` | `query(spec).get(options)`. 쿼리 RPC 1회 |
| `findOne(spec?, options?)` | `Promise<T \| undefined>` | `query(spec).first(options)`. 쿼리 RPC 1회 |
| `scopes` | `BoundScopes<M['scopes']>` | **RPC 0회.** 호출할 때마다 이 컬렉션의 새 쿼리에서 시작. [scope](#scope) 참고 |
| `where<P, Op>(field, op, value)` | `TypedQuery<M>` | 종결 메서드 호출 전까지 **RPC 0회**. `field`는 `QueryField<ModelGetData<M>>`, `value`는 `WhereValue<..., Op>` |
| `orderBy(field, direction?)` | `TypedQuery<M>` | 종결 메서드 호출 전까지 **RPC 0회**. `field`는 `QueryField<ModelGetData<M>>` |
| `select<const Fields>(...fields)` | `TypedQuery<M, SelectResult<ModelGetData<M>, Fields[number]>>` | 종결 메서드 호출 전까지 **RPC 0회**. 결과 타입을 좁히고 `validate` 기본값은 `false` |
| `limit(count)` | `TypedQuery<M>` | 종결 메서드 호출 전까지 **RPC 0회** |
| `aggregate<TSpec>(spec)` / `count()` / `sum(field)` / `average(field)` | 서버 집계 Promise | 집계 RPC 1회(`spec`: `TypedAggregateSpec<ModelGetData<M>>`, `sum`/`average` `field`: `NumericFieldPath<ModelGetData<M>>`) |
| `paginate(options)` | `Promise<PageResult<ModelGetData<M>>>` | `limit(pageSize + 1)` 쿼리 RPC 1회 |
| `stream(options?)` | `AsyncGenerator<ModelGetData<M>, void, void>` | 페이지당 `paginate` RPC 1회(기본 `pageSize = 100`) |
| `onSnapshot(onNext, onError?, options?)` | `Unsubscribe` | 활성 쿼리의 실시간 리스너. Firestore에서는 최초 결과와 이후 변경이 읽기로 과금됩니다. [실시간 구독](#realtime) 참고 |
| `findNearest(field, queryVector, options)` | `Promise<readonly ModelGetData<M>[]>` | 벡터 쿼리 RPC 1회. [벡터 검색](#vector-search) 참고 |
| `bulkCreate(items, options?)` | `Promise<readonly Document<M>[]>` | `[]` → **RPC 0회**. `ceil(items.length / chunkSize)`회 배치 커밋(Web은 청크마다 트랜잭션으로 승격) |
| `bulkUpdate(items, options?)` | `Promise<void>` | `[]` → **RPC 0회**. `ceil(items.length / chunkSize)`회 배치 커밋 |
| `bulkDelete(ids, options?)` | `Promise<void>` | `[]` → **RPC 0회**. `ceil(ids.length / chunkSize)`회 배치 커밋 |
| `archiveCollection()` | `ArchiveCollection<M>` | **RPC 0회.** 같은 부모 아래 형제 컬렉션 |

#### 파라미터 제약 및 기본값 {#파라미터-제약-및-기본값-1}

| 타입 / 옵션 | 필드 | 타입 | 기본값 | 제약 |
| --- | --- | --- | --- | --- |
| `ReadOptions` | `validate` | `boolean \| undefined` | `validateOnGet`(기본 `true`) | 명시한 값이 모델 또는 프로젝션의 기본값보다 우선합니다. |
| `ReadOptions` | `includeDeleted` | `boolean \| undefined` | 활성 문서 읽기는 `false` | 소프트 삭제된 문서를 포함합니다. 아카이브 문서 참조는 기본적으로 포함합니다. |
| `BulkWriteOptions` | `chunkSize` | `number \| undefined` | 최대 500인 어댑터 한도 | 어댑터 한도 이하의 양의 정수입니다. Web 생성에는 기본 20개 한도가 적용됩니다. |
| `BulkWriteOptions` | `concurrency` | `number \| undefined` | `1` | 정수 `>= 1` |
| `BulkCreateItem<M>` | `id` | `string \| undefined` | 자동 생성 | 지정하면 `assertPathSegment`를 통과해야 합니다. |
| `BulkCreateItem<M>` | `data` | `ModelCreateInput<M>` | 필수 | `validateOnWrite !== false`이면 `create ?? set ?? base`로 검증 |
| `BulkUpdateItem<M>` | `id` | `string` | 필수 | `assertPathSegment`를 통과해야 합니다. |
| `BulkUpdateItem<M>` | `data` | `ModelUpdateInput<M>` | 필수 | `update()`와 동일한 필드 보호 및 변경 경로 검증을 적용합니다. |

#### 예외 매트릭스 {#예외-매트릭스-2}

| 오류 | 조건 |
| --- | --- |
| `TypeError` | ID가 `assertPathSegment`를 통과하지 못했거나 스키마가 일반 객체 이외의 값을 반환했습니다. |
| `RangeError` | 일괄 쓰기 옵션이 허용 범위를 벗어났습니다. 입력이 비어 있어도 옵션을 검사합니다. |
| `SchemaValidationError` | `create` 또는 `bulkCreate`의 `create ?? set ?? base` 검증, `bulkUpdate`의 변경 경로 검증 또는 변환 읽기의 `get ?? base` 검증이 실패했습니다. |
| `DocumentAlreadyExistsError` | 단건 `create`의 대상 문서가 이미 존재합니다. |
| `PartialBulkWriteError` | 하나 이상의 청크가 실패했습니다. 원래의 검증 또는 어댑터 오류는 `failedChunks`에서 확인합니다. |

#### 엣지 케이스 {#엣지-케이스-2}

- **빈 입력 no-op:** `getMany([])`는 `[]`, `bulkCreate([])`는 `[]`, `bulkUpdate([])`와 `bulkDelete([])`는 **RPC 0회**로 즉시 완료된다. 다만 `bulk*`는 빈 배열이어도 `chunkSize`와 `concurrency`를 먼저 검증한다.
- **`getMany` 순서와 중복:** 입력 순서를 유지하며, 같은 ID가 여러 번 있으면 스냅샷을 반복해 넣고, 없는 위치에는 `undefined`를 반환한다. Web은 읽기 전에 경로의 중복을 제거합니다.
- 청크를 커밋하기 전에 입력을 변환합니다. 청크마다 독립적으로 커밋합니다. 실패 후 대기 중인 청크는 건너뛰며, 이미 실행 중인 청크는 커밋될 수 있습니다.
- **`bulkCreate` 반환 순서:** ID를 자동 생성하거나 `concurrency > 1`이어도 입력 순서대로 `Document<M>[]`를 반환한다.
- **Web `bulkCreate` 읽기 비용:** Web SDK에는 네이티브 `create`가 없으므로 각 청크가 `runTransaction` 안에서 실행되어 쓰기 전 모든 항목의 존재 여부를 읽는다. [쿼리와 성능](./queries-and-performance.ko.md)을 참고한다.

### `TypedQuery` {#typedquery}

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

#### 빌더 메서드 {#builders}

| Builder | 시그니처 / 허용 값 | 제약 / 비고 |
| --- | --- | --- |
| `apply(spec)` | `spec: QuerySpec<TQuery, TSelect>` | [`QuerySpec`](#queryspec)의 모든 절을 추가. `spec.select`가 있으면 결과 타입을 좁힘 |
| `includeDeleted()` / `onlyDeleted()` | `SoftDeleteMode`는 `'active'`, `'include'`, `'only'` 중 하나 | 활성 쿼리는 기본적으로 삭제 표시 필드에 `== null`을 적용합니다. 포함 모드는 암시적 필터를 생략합니다. 삭제 전용 모드는 삭제된 문서를 조회하며 충돌하는 null 전용 필터를 거부합니다. |
| `where<P extends QueryField<TQuery>, Op extends WhereFilterOp>(field, op, value)` | `op`: `< <= == != >= > array-contains in array-contains-any not-in` | `TQuery` 기준 엄격한 필드 경로 타이핑. `value`는 `WhereValue<P extends '__name__' ? string : PathValue<TQuery, P>, Op>` |
| `orderBy(field, direction?)` | `field: QueryField<TQuery>`, `direction?: 'asc' \| 'desc'`(SDK 기본 `'asc'`) | Firestore에서는 다중 필드·필터 정렬 시 색인이 필요함 |
| `select<const Fields extends readonly FieldPath<TQuery>[]>(...fields)` | 반환: `TypedQuery<TModel, SelectResult<TQuery, Fields[number]>, TQuery>` | `{ validate }`를 명시하지 않으면 `validate`를 자동으로 `false`로 설정 |
| `limit(count)` | `count: number` | 0 이상 정수(Memory는 위반 시 `QueryConstraintError`) |
| `limitToLast(count)` | `count: number` | 최소 1개 이상의 `orderBy` 필요 |
| `startAt(...values)` / `startAfter(...values)` | snapshot이 아닌 cursor **값** | `orderBy` 개수·순서와 일치해야 함(Memory는 초과 시 `QueryConstraintError`) |
| `endAt(...values)` / `endBefore(...values)` | snapshot이 아닌 cursor **값** | `startAt` / `startAfter`와 동일 |

#### `QuerySpec`

builder의 선언형 표현이며 `query(spec)`, `find`, `findOne`, `apply`가 받는다.

```ts
interface QuerySpec<T, TSelect extends readonly FieldPath<T>[] | undefined = undefined> {
  readonly where?: WhereSpec<T> | undefined;
  readonly orderBy?: OrderBySpec<T> | undefined;
  readonly select?: TSelect | undefined;
  readonly limit?: number | undefined;
  readonly limitToLast?: number | undefined;
  readonly startAt?: readonly unknown[] | undefined;
  readonly startAfter?: readonly unknown[] | undefined;
  readonly endAt?: readonly unknown[] | undefined;
  readonly endBefore?: readonly unknown[] | undefined;
}
```

```ts
await users.find({
  where: { name: { in: ['Ada', 'Grace'] }, age: { gte: 18, lt: 65 } },
  orderBy: { age: 'desc' },
  select: ['name', 'age'],
  limit: 10,
});
const match = await users.findOne({ where: { name: 'Ada' } });
```

- `where`의 일반 값은 `==`를 뜻한다. **모든** key가 연산자인 plain object는 연산자 맵이다. Firestore 연산자(`'=='`, `'>='`, `'in'`, …) 또는 별칭 `eq`, `ne`, `lt`, `lte`, `gt`, `gte`, `notIn`, `arrayContains`, `arrayContainsAny`를 쓴다. key가 모두 연산자처럼 보이는 맵 필드를 비교하려면 `{ '==': value }`로 쓴다.
- 값이 `undefined`인 필드나 연산자는 비교하지 않고 **건너뛴다**. 선택 필터에는 편리하지만, ID나 테넌트 값이 `undefined`이면 쿼리 범위가 넓어진다.
- `orderBy` 객체 형태는 key 순서가 정렬 우선순위이며, 방향이 `undefined`인 key는 건너뛴다. 배열 형태는 `direction`을 생략하면 SDK 기본값을 쓴다.
- 각 절은 대응하는 체이닝 호출과 똑같이 추가되므로 Firestore 제약과 색인 요구 사항도 같다.

#### 종결 메서드 {#종결-메서드}

| 종결 메서드 | 반환 | 기본값 / 동작 | I/O 및 비용 |
| --- | --- | --- | --- |
| `get(options?)` | `Promise<readonly TResult[]>` | 변환·검증(`select()` 사용 시 `options.validate`가 `undefined`이면 자동 비활성) | 쿼리 RPC 1회 |
| `getRaw()` | `Promise<readonly TRaw[]>` | `pipeline.fromFirestoreRaw(data)`만 실행. `id`, `readFilters`, 검증 없음 | 쿼리 RPC 1회 |
| `first(options?)` | `Promise<TResult \| undefined>` | 일반 쿼리에 `limit(1)` 적용 | 쿼리 RPC 1회 |
| `aggregate<TSpec extends TypedAggregateSpec<TQuery>>(spec)` | `Promise<AggregateResult<TSpec>>` | 집계 시 어댑터가 `select` 제약 생략. `sum`/`average`는 `NumericFieldPath<TQuery>`만 허용 | 집계 RPC 1회 |
| `count()` | `Promise<number>` | 빈 결과셋에서 `0` 반환 | 집계 RPC 1회 |
| `sum(field)` | `Promise<number>` | `field: NumericFieldPath<TQuery>`. 빈 결과셋 또는 숫자 필드 없음 시 `0` 반환 | 집계 RPC 1회 |
| `average(field)` | `Promise<number \| null>` | `field: NumericFieldPath<TQuery>`. 빈 결과셋 또는 숫자 필드 없음 시 `null` 반환 | 집계 RPC 1회 |
| `paginate(options)` | `Promise<PageResult<TResult>>` | 마지막 정렬 필드가 `__name__`이 아니면 추가 | `limit(pageSize + 1)` 쿼리 RPC 1회 |
| `stream(options?)` | `AsyncGenerator<TResult, void, void>` | 기본 `pageSize = 100`으로 `paginate` 반복 | 페이지당 RPC 1회. `break` 시 즉시 중단 |
| `onSnapshot(onNext, onError?, options?)` | `Unsubscribe` | 변환된 `TResult` 항목으로 `onNext(items, meta)` 호출. [실시간 구독](#realtime) 참고 | 실시간 리스너. 최초 결과와 변경분이 읽기로 과금 |
| `findNearest(field, queryVector, options)` | `Promise<readonly TResult[]>` | 쿼리의 필터를 적용한 뒤 벡터 거리로 순위를 매김. [벡터 검색](#vector-search) 참고 | 벡터 쿼리 RPC 1회 |

#### 파라미터 제약 및 기본값 {#파라미터-제약-및-기본값-2}

| 타입 / 옵션 | 필드 | 타입 | 기본값 | 제약 |
| --- | --- | --- | --- | --- |
| `PaginateOptions` | `pageSize` | `number` | 필수 | 정수 `>= 1` |
| `PaginateOptions` | `cursor` | `readonly unknown[] \| undefined` | `undefined` | 같은 쿼리의 `nextCursor`를 전달 |
| `PaginateOptions` | `validate` | `boolean \| undefined` | `select()` 사용 시 `false`, 아니면 `model.validateOnGet` | 명시한 값이 우선 |
| `StreamOptions` | `pageSize` | `number \| undefined` | `100` | 정수 `>= 1`(첫 페이지 요청 시점에 지연 검사) |
| `StreamOptions` | `validate` | `boolean \| undefined` | `paginate`와 동일 | 명시한 값이 우선 |
| `StreamOptions` | `signal` | `AbortSignal` | — | 페이지 읽기 전후와 각 항목을 반환하기 전에 취소를 검사합니다. |
| `StreamOptions` | `maxPages` / `maxItems` | `number` | 제한 없음 | 음이 아닌 정수입니다. 0이면 페이지를 읽기 전에 종료합니다. |
| `TypedAggregateSpec<T>` | `[key]` | `{ type: 'count' } \| { type: 'sum'; field: NumericFieldPath<T> } \| { type: 'average'; field: NumericFieldPath<T> }` | 필수 | 결과 key가 spec key와 일치 |

`PageResult<T>`에는 `items: readonly T[]`, `nextCursor: readonly unknown[] | undefined`, `hasMore: boolean`이 있습니다. 페이지네이션과 스트리밍에서 삭제된 문서를 조회하려면 종결 메서드를 호출하기 전에 쿼리에서 `includeDeleted()` 또는 `onlyDeleted()`를 선택합니다.

#### 예외 매트릭스 {#예외-매트릭스-3}

| 에러 | 발생 조건 |
| --- | --- |
| `RangeError` | `paginate` 또는 `stream`의 `pageSize`가 `>= 1`인 정수가 아님(`pageSize must be an integer >= 1`) |
| `Error` | `paginate()` 또는 `stream()`에 `limit()`이나 `limitToLast()`가 있거나 마지막 `select()`에 `__name__` 외의 정렬 필드가 빠짐 |
| `SchemaValidationError` | `get()`, `first()`, `paginate()`, `stream()`에서 문서 하나라도 `get ?? base` 검증에 실패함 |
| `TypeError` | 스키마가 plain object가 아닌 값을 반환함 |
| `Error` | 읽기 검증 중 비동기 스키마 |
| `QueryConstraintError` | 잘못된 제한값, `limitToLast`의 정렬 누락, 커서 값 초과 또는 소프트 삭제 필터 충돌입니다. |
| `OdmError` | Firestore 색인 누락 등 SDK 오류입니다. 정규화된 `code`와 원래 오류인 `cause`를 확인합니다. |

#### 엣지 케이스 {#엣지-케이스-3}

- **`select()` 자동 비활성:** `select('name')` 호출 시 `{ validate }`를 생략하면 부분 프로젝션이 필수 필드 검증에 걸리지 않도록 `validate: false`를 자동 적용한다. `select('name').get({ validate: true })`처럼 명시하면 검증이 켜지며, 빠진 필드가 `get ?? base`에서 optional이 아니면 실패한다.
- **Web `select()` 비용:** Web SDK에는 서버 프로젝션이 없으므로 `createWebAdapter`는 전체 문서를 내려받은 뒤 `projectFields`로 클라이언트에서 추려낸다. 과금은 Admin과 Web 모두 문서당 읽기 1회다.
- `.limit(5).first()`는 `limit(1)`로 실행한다. `.limitToLast(3).first()`는 마지막 세 문서 중 정렬상 첫 문서를 반환한다.
- **검증 실패 시 쿼리 전체 실패:** 50개 중 1개 문서만 검증에 실패해도 `get()`은 `SchemaValidationError`로 전체 실패한다.
- **빈 집계 결과:** `count()`는 `0`, `sum(field)`는 `0`, `average(field)`는 `null`을 반환한다. Memory에서는 숫자가 아닌 값은 `sum`과 `average`에서 제외하지만, 유한하지 않은 수(`NaN` / `Infinity`)는 합계와 개수에 그대로 포함된다.
- `paginate()`는 빠진 부등식 필드를 이름순으로 정렬 목록에 추가하고 `__name__`으로 동률을 구분한다. 자동 추가 필드는 마지막 정렬 방향을 따르고 `select()`와 커서에도 포함된다.
- **`Collection` vs `CollectionGroup`의 `'__name__'` cursor:** `Collection`은 `lastSnapshot.id`, `CollectionGroup`은 `lastSnapshot.path`를 사용한다.

### 실시간 구독 (`onSnapshot`) {#realtime}

```ts
type Unsubscribe = () => void;
type SnapshotErrorHandler = (error: unknown) => void;

// Document
onSnapshot(
  onNext: (data: ModelGetData<M> | undefined) => void,
  onError?: SnapshotErrorHandler,
  options?: ReadOptions,
): Unsubscribe;

// Collection, CollectionGroup, TypedQuery (TResult는 쿼리의 결과 타입)
onSnapshot(
  onNext: (items: readonly TResult[], meta: QuerySnapshotMeta<TResult>) => void,
  onError?: SnapshotErrorHandler,
  options?: ReadOptions,
): Unsubscribe;

type SnapshotChangeType = 'added' | 'modified' | 'removed';

interface SnapshotChange<T> {
  readonly type: SnapshotChangeType;
  readonly doc: T;
  readonly id: string;
  readonly oldIndex: number; // 'added'면 -1
  readonly newIndex: number; // 'removed'면 -1
}

interface QuerySnapshotMeta<T> {
  readonly size: number;
  readonly empty: boolean;
  readonly changes: readonly SnapshotChange<T>[];
}
```

`ArchiveCollection`에는 자체 `onSnapshot` 메서드가 없습니다. `archive.query().onSnapshot(...)`처럼 쿼리를 통해 구독하세요.

- **최초 결과:** 리스너는 먼저 현재 상태를 받습니다. 쿼리의 첫 결과에서는 모든 항목이 `added`입니다.
- **변경 내역:** ODM이 연속한 결과를 문서 경로 기준으로 비교합니다. `removed` 항목이 먼저 오며 이전 데이터를 담습니다. `modified`는 저장 데이터가 바뀐 경우이며, 위치만 바뀐 것은 보고하지 않습니다.
- **읽기 동작:** 결과에는 일반 읽기와 같은 변환, 마이그레이션, 소프트 삭제 표시 정책이 적용됩니다. 문서 리스너는 없거나 소프트 삭제된 문서에 대해 `undefined`를 받습니다. 소프트 삭제한 문서는 활성 쿼리에서 `removed`로 빠집니다.
- **오류:** 변환·검증 오류는 `onError`로 전달되고 해당 결과는 건너뜁니다. `onError`는 항상 전달하세요. 없으면 오류가 어댑터 콜백 안에서 던져지며, Memory 어댑터는 이를 버립니다.
- **`select()`:** Admin과 Web 리스너는 전체 문서를 받아 로컬에서 프로젝션하므로, 선택하지 않은 필드만 바뀌어도 `changes`가 빈 `onNext`가 호출될 수 있습니다.
- **지원 여부:** 대응하는 `subscribe*` 메서드가 없는 어댑터에서 `onSnapshot`을 호출하면 `UnsupportedOperationError`를 던집니다.

```ts
const stopList = users.where('age', '>=', 18).onSnapshot(
  (items, meta) => console.log(meta.size, meta.changes.map(change => change.type)),
  error => console.error(error),
);
const stopDoc = users.doc('ada').onSnapshot(user => console.log(user?.name), error => console.error(error));

stopList();
stopDoc();
```

### 벡터 검색 (`findNearest`) {#vector-search}

```ts
type VectorDistanceMeasure = 'EUCLIDEAN' | 'COSINE' | 'DOT_PRODUCT';

interface VectorValueLike {
  toArray(): number[];
  isEqual?(other: VectorValueLike): boolean;
}

interface FindNearestOptions extends ReadOptions {
  readonly limit: number;
  readonly distanceMeasure: VectorDistanceMeasure;
  readonly distanceResultField?: string | undefined;
  readonly distanceThreshold?: number | undefined;
}

// TypedQuery, Collection, CollectionGroup
findNearest(
  field: FieldPath<ModelGetData<M>> | string,
  queryVector: readonly number[] | VectorValueLike,
  options: FindNearestOptions,
): Promise<readonly TResult[]>;
```

`vectorValue(numbers)`로 임베딩을 저장하고 `findNearest`로 검색합니다. `field`는 벡터를 저장한 필드이며, `queryVector`는 숫자 배열 또는 벡터 값입니다. `isVectorValueLike(value)`는 저장된 벡터(`MemoryVectorValue` 또는 SDK 벡터 값)를 판별합니다.

| 옵션 | 제약 / 동작 |
| --- | --- |
| `limit` | 필수. 1 이상 1000 이하의 정수 |
| `distanceMeasure` | `EUCLIDEAN`과 `COSINE`은 거리가 작은 순, `DOT_PRODUCT`는 값이 큰 순으로 반환 |
| `distanceThreshold` | 유한한 수. `EUCLIDEAN` / `COSINE`에서는 상한, `DOT_PRODUCT`에서는 하한 |
| `distanceResultField` | 계산한 거리를 이 이름으로 각 결과에 추가. 스키마에 선언하지 않아도 유지(정적 결과 타입에는 포함되지 않음) |
| `validate`, `includeDeleted` | 다른 읽기와 동일(`ReadOptions`) |

- **스키마:** 벡터 필드는 `number[]`가 아니라 벡터 값으로 읽힙니다. `z.custom<VectorValueLike>(isVectorValueLike)`처럼 `VectorValueLike`를 받는 스키마로 선언하세요.
- **사전 필터:** `findNearest` 앞에 `where()`를 연결합니다: `posts.where('category', '==', 'news').findNearest(...)`. 활성 쿼리의 소프트 삭제 필터도 적용됩니다.
- **지원 여부:** Admin과 Memory 어댑터(`capabilities.supportsVectorSearch`). Web 어댑터는 벡터 값을 쓸 수 있지만 `findNearest`는 `UnsupportedOperationError`로 거부됩니다.
- **오류:** `vectorValue()`는 빈 배열이나 유한하지 않은 값이 있으면 `RangeError`를 던집니다. `findNearest`는 잘못된 필드, 쿼리 벡터, `limit`, 거리 척도, 임계값에 대해 `QueryConstraintError`로 거부됩니다.
- **Firestore 요구 사항:** 실제 Firestore에는 벡터 색인이 필요하며, 필터를 함께 쓰면 복합 벡터 색인이 필요합니다. Memory 어댑터는 색인이 필요 없습니다. 정확한 거리를 계산하고, 필드가 같은 차원의 벡터가 아닌 문서는 건너뛰며, 동률은 문서 경로로 정렬합니다. Memory에서 영벡터의 `COSINE` 거리는 `1`입니다.

### 리액티브 스냅샷 스토어 {#reactive-stores}

```ts
function createDocumentStore<M extends AnyModel>(
  doc: Document<M>,
  options?: ReadOptions,
): ReactiveStore<DocumentStoreState<ModelGetData<M>>>;

function createQueryStore(
  query: TypedQuery<M, TResult>,
  options?: ReadOptions,
): ReactiveStore<QueryStoreState<TResult>>;

interface ReactiveStore<TState> {
  subscribe(listener: () => void): Unsubscribe;
  getSnapshot(): TState;
  getServerSnapshot(): TState;
  dispose(): void;
}

interface DocumentStoreState<T> {
  readonly data: T | undefined;
  readonly loading: boolean;
  readonly error: unknown;
}

interface QueryStoreState<T> {
  readonly data: readonly T[];
  readonly meta: QuerySnapshotMeta<T>;
  readonly loading: boolean;
  readonly error: unknown;
}
```

스토어는 `onSnapshot`을 `useSyncExternalStore` 같은 API가 기대하는 형태로 감싸며, 프레임워크 의존성이 없습니다. `createQueryStore`에는 `TypedQuery`를 전달하세요(컬렉션 전체는 `collection.query()`).

- **초기 상태:** `loading: true`이며 `data`는 `undefined`(문서) 또는 `[]`(쿼리)입니다. `getServerSnapshot()`은 항상 이 상태를 반환합니다.
- **참조 카운팅:** 첫 `subscribe`가 리스너 하나를 연결하고 모든 구독자가 공유합니다. 마지막 구독자가 해제되면 리스너를 분리합니다. 다시 `subscribe`하면 재연결하며, 새 데이터가 올 때까지 마지막 상태를 유지합니다.
- **안정적인 스냅샷:** 다음 결과가 오기 전까지 `getSnapshot()`은 같은 동결 객체를 반환합니다.
- **오류:** 실시간을 지원하지 않는 어댑터를 포함해 리스너 오류가 나면 `error`를 설정하고 `loading: false`로 바꾸며 이전 데이터는 유지합니다. 다음 결과가 정상 도착하면 `error`가 지워집니다.
- **`dispose()`:** 리스너를 분리하고 모든 구독자를 영구히 제거합니다. 이후의 `subscribe` 호출은 아무 동작도 하지 않습니다.

React, Vue, 바닐라 TypeScript 사용법은 [레시피 14](./recipes.ko.md#reactive-stores)를 참고하세요.

### `CollectionGroup` {#collectiongroup}

속성: `collectionId`(`model.name`과 같음), `model`, `adapter`.

메서드: `query(spec?)`, `find(spec?, options?)`, `findOne(spec?, options?)`, `includeDeleted()`, `onlyDeleted()`, `scopes`, `where<P, Op>(field, op, value)`, `orderBy(field, direction?)`, `select<const Fields>(...fields)`, `limit(count)`, `getAll(options?)`, `aggregate<TSpec>(spec)`, `count()`, `sum(field)`, `average(field)`, `paginate(options)`, `stream(options?)`, [`onSnapshot(onNext, onError?, options?)`](#realtime), [`findNearest(field, queryVector, options)`](#vector-search).

`Collection` 및 `TypedQuery`와 동일한 엄격한 필드 경로 타이핑(`QueryField`, `WhereValue`, `SelectResult`, `TypedAggregateSpec`, `NumericFieldPath`)을 사용한다.

- `limitToLast`, `startAt`, `startAfter`, `endAt`, `endBefore`, `first`, `getRaw`는 `.query()`를 거쳐 사용한다.
- 단일 문서·쓰기 메서드(`doc`, `create`, `getMany`, `bulk*`, `archiveCollection`)는 의도적으로 제공하지 않는다.

#### I/O 및 비용 {#i-o-및-비용-2}

`Collection` / `TypedQuery`와 동일한 메서드별 RPC 구조를 가지며, 모든 부모 경로 아래 마지막 세그먼트가 `collectionId`인 컬렉션을 대상으로 스캔한다.

#### 엣지 케이스 {#엣지-케이스-4}

- **기본 cursor 형식:** `CollectionGroup.query()`는 `isCollectionGroup = true`로 생성되므로, 명시적 `orderBy`가 없을 때 `paginate()` / `stream()`의 `nextCursor`는 `id`(`['p1']`)가 아니라 **전체 문서 `path`**(예: `['authors/ada/posts/p1']`)를 담는다.
- **Firestore 색인 범위:** 필터·정렬이 있는 `CollectionGroup` 쿼리는 단일 컬렉션 복합 색인과 별도로 **collection group 범위 색인**이 필요하다.
- **Memory 매칭 방식:** 문서 경로의 뒤에서 두 번째 세그먼트가 `collectionId`와 일치하는지 검사한다(`parts.at(-2) === scope`).

### `Document` {#document}

속성은 `id`, 정규화된 `path`, `parentId`, `model`, `adapter`, `defaultIncludeDeleted`(기본값 `false`)입니다.

| 메서드 | 동작 | I/O 및 비용 |
| --- | --- | --- |
| `get(options?)` | 변환된 데이터 또는 `undefined` | 읽기 RPC 1회 |
| `getRaw()` | `fromFirestoreRaw`를 거친 저장 데이터 또는 `undefined` | 읽기 RPC 1회 |
| `getOrThrow(options?)` | 변환된 데이터. 없으면 `DocumentNotFoundError` | 읽기 RPC 1회 |
| `exists(options?)` | `get()`와 동일한 소프트 삭제 표시 정책으로 존재 여부를 확인합니다. `Pick<ReadOptions, 'includeDeleted'>`를 받습니다. | 읽기 RPC 1회(Firestore에서 전체 문서 읽기 과금) |
| `onSnapshot(onNext, onError?, options?)` | 변경마다 `onNext(data \| undefined)` 호출, `Unsubscribe` 반환. [실시간 구독](#realtime) 참고 | 실시간 리스너 |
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

#### 파라미터 제약 및 기본값 {#파라미터-제약-및-기본값-3}

- 생성자 `path`: `joinPath(path)`로 정규화되며 `getDocumentIdFromPath(path)`가 비어 있지 않도록 짝수 개(`>= 2`) 세그먼트여야 한다.
- `set(data, options)`: `merge: true` 또는 `mergeFields`가 정의되어 있으면 `ConverterPipeline.toFirestoreSet`은 merge 모드로 동작하며 활성화된 경우 변경 경로를 검증한다. 둘 다 넘기면 `mergeFields`가 우선한다. 병합 데이터의 타입은 점 경로 key가 없는 `ModelMergeSetInput<M>`이다. 데이터는 중첩 객체로 전달하고, 점으로 구분한 경로는 `mergeFields` 마스크에만 넣는다. 자동 타임스탬프가 켜져 있으면 ODM이 설정된 수정 타임스탬프 필드(기본값 `updatedAt`)를 마스크에 추가하며, 트랜잭션·배치 쓰기에도 적용된다. `injectId: false`이면 `id`는 일반 필드이므로 쓰기에서 유지된다.
- `archive(archiveCollection)`: 기본값은 `this.archiveCollection()`.

#### 예외 매트릭스 {#예외-매트릭스-4}

| 메서드 | 에러 | 발생 조건 |
| --- | --- | --- |
| 생성자 | `TypeError` | `path`가 비어 있거나 세그먼트 수가 홀수(`Invalid Firestore document path: ...`) |
| `getOrThrow` | `DocumentNotFoundError` | 문서가 존재하지 않음 |
| `get`, `getOrThrow` | `SchemaValidationError` | 저장 데이터가 `get ?? base` 검증에 실패함 |
| `create`, 비-merge `set` | `SchemaValidationError` | 생성은 `create ?? set ?? base`, 전체 set은 `set ?? base`를 사용합니다. |
| `create`, 비-merge `set`, `get`, `getOrThrow` | `TypeError` | 스키마가 plain object가 아닌 값을 반환함 |
| `create`, 비-merge `set`, `get`, `getOrThrow` | `Error` | 비동기 스키마 |
| `create` | `DocumentAlreadyExistsError` | 문서가 이미 존재함 |
| `update` | `DocumentNotFoundError` | 문서가 존재하지 않음 |
| `archive` | `DocumentNotFoundError` / `TypeError` | 원본 문서 없음, 어댑터 불일치, 아카이브 경로와 문서 경로 동일 |
| `subcollection` | `TypeError` | `key`가 `model.subcollections`의 own property가 아님(`Unknown subcollection: ...`) |

#### 엣지 케이스 {#엣지-케이스-5}

- **비-merge `set()`은 `createdAt`을 보존하지 않는다:** 문서 전체를 덮어쓰고 `updatedAt`만 찍으므로, `createdAt`을 유지하려면 `update()`나 `set(data, { merge: true })`를 사용한다.
- **`sub`의 없는 key:** `doc.sub.unknown`은 `undefined`이고 타입 오류다. `subcollection('unknown')`은 `TypeError`를 던진다.
- **Memory `mergeFields` 검사:** `mergeFields`에 적은 필드가 `data`에서 `undefined`이면 `MemoryAdapter`는 쓰기를 거부한다.
- **`exists()` 비용:** Firestore SDK에는 무료 존재 확인 API가 없으므로 `exists()`는 전체 문서 읽기로 과금된다.

### 오류 {#오류}

#### ODM 오류 클래스 {#documentnotfounderror}

`OdmError(code: OdmErrorCode, message: string, options?: OdmErrorOptions)`는 `Error`를 상속합니다. 옵션은 `operation?: string`, `path?: string`, `model?: string`, `retryable?: boolean`, `cause?: unknown`입니다. `retryable`의 기본값은 `false`입니다. 아래 클래스는 모두 `OdmError`를 상속합니다.

| 클래스 | 코드 | 생성자 매개변수 | 의미 |
| --- | --- | --- | --- |
| `DocumentNotFoundError` | `not-found` | `path: string, id?: string, options?: OdmErrorOptions` | 문서가 없거나 변환 읽기에서 소프트 삭제된 문서가 제외됐습니다. |
| `DocumentAlreadyExistsError` | `already-exists` | `path: string, id?: string, options?: OdmErrorOptions` | 생성 사전조건을 충족하지 못했습니다. |
| `TransactionConflictError` | `transaction-conflict` | `message?: string, options?: OdmErrorOptions` | 트랜잭션이 충돌했습니다. 기본적으로 재시도 가능합니다. |
| `QueryConstraintError` | `query-constraint` | `message: string, options?: OdmErrorOptions` | 쿼리 제약이 잘못됐거나 배치 한도를 넘었습니다. |
| `InvalidPathError` | `invalid-path` | `message: string, options?: OdmErrorOptions` | 어댑터가 잘못된 경로를 보고했습니다. |
| `PartialBulkWriteError` | `partial-bulk-write` | `message: string, succeededIds: readonly string[], failedChunks: readonly FailedBulkWriteChunk[], errors: readonly unknown[], options?: PartialBulkWriteErrorOptions` | 일괄 작업에서 하나 이상의 청크가 실패했습니다. |
| `PermissionDeniedError` | `permission-denied` | `message?: string, options?: OdmErrorOptions` | 권한 또는 인증 오류입니다. |
| `QuotaExceededError` | `quota-exceeded` | `message?: string, options?: OdmErrorOptions` | 리소스 한도를 초과했습니다. 기본적으로 재시도 가능합니다. |
| `UnsupportedOperationError` | `unsupported-operation` | `message: string, options?: OdmErrorOptions` | 어댑터에서 지원하지 않는 작업입니다. |
| `MigrationError` | `migration-error` | `message: string, options?: OdmErrorOptions` | 마이그레이션 실패를 나타내는 공개 오류 클래스입니다. 마이그레이션 헬퍼 자체는 `RangeError` 또는 `Error`를 던질 수 있습니다. |

문서 오류 클래스에는 `path`와 `id`가 있습니다. `id`를 생략하면 최종 경로에서 추출합니다. `OdmErrorCode`에는 `unavailable`, `deadline-exceeded`, `invalid-argument`, `internal`도 포함됩니다.

`FailedBulkWriteChunk`와 `FailedChunk`에는 모두 `chunkIndex`, `ids`, `error`가 있습니다. `PartialBulkWriteErrorOptions`는 `OdmErrorOptions`에 `skippedIds?: readonly string[]`를 추가합니다. 오류 객체는 `succeededIds`, `failedChunks`, `skippedIds`, `errors`를 제공하며, 성공한 청크는 커밋된 상태로 남습니다.

`SchemaValidationError(issues, schemaName?)`는 별도로 `Error`를 상속합니다. 검증과 SDK 오류 정규화는 [트랜잭션과 오류](./transactions-and-errors.ko.md)를 참고하세요.

### `ArchiveCollection` {#archivecollection}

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
| `archiveDocument(sourceDoc)` | 저장된 문서를 아카이브로 원자적으로 이동합니다. | 읽기 1회와 쓰기 2회를 수행하는 트랜잭션 1회. |
| `restore(id, targetCollection, options?)` | 복원된 `Document<M>`을 반환합니다. `ArchiveRestoreOptions`를 받습니다. | 읽기 1회와 쓰기 2회를 수행하는 트랜잭션 1회. |
| `purge(id)` | 아카이브 기록 영구 삭제(멱등) | 쓰기 RPC 1회 |

#### 예외 매트릭스 {#예외-매트릭스-5}

| 메서드 | 에러 | 발생 조건 |
| --- | --- | --- |
| `doc`, `get`, `getRaw`, `restore`, `purge` | `TypeError` | `id`가 비어 있거나 `/`를 포함함 |
| `archiveDocument` | `TypeError` | `sourceDoc.adapter !== this.adapter` 또는 아카이브 경로와 `sourceDoc.path` 동일 |
| `archiveDocument` | `DocumentNotFoundError` | 원본 문서가 존재하지 않음 |
| `restore` | `TypeError` | `targetCollection.adapter !== this.adapter` 또는 `source.path === target.path` |
| `restore` | `DocumentNotFoundError` | 아카이브 기록이 존재하지 않음 |
| `restore` | `DocumentAlreadyExistsError` | 대상이 존재하고 `conflict`가 `'fail'`입니다. |

#### 엣지 케이스 {#엣지-케이스-6}

- **`get()` / `getAll()`은 변환하지 않는다:** 반환 타입은 `ModelArchivedData<M>`이지만 내부적으로 `getRaw()`를 호출하므로 검증, `readFilters`, `id` 주입을 하지 않는다.
- **아카이브 변환 쿼리:** `archive.query().get()`은 읽기 변환을 적용하며 기본적으로 검증을 생략합니다. `get ?? base`로 검증하려면 `{ validate: true }`를 전달합니다.
- **spec의 `select`:** `query(spec)`, `find`, `findOne`은 `.select()`처럼 결과 타입을 선택한 필드로 좁히고(`id`가 있으면 유지) 검증을 자동으로 끈다.
- **복원 기본값:** `ArchiveRestoreOptions`는 선택적 boolean `migrate`와 `validate`(둘 다 기본 `true`), 그리고 `conflict: 'fail' | 'overwrite'`(기본 `'fail'`)를 받습니다. 복원은 마이그레이션과 `set ?? base` 검증을 실행하고 삭제 표시를 제거합니다. 타임스탬프가 활성화되면 수정 시간을 갱신합니다. `'overwrite'`는 대상 문서를 통째로 교체합니다.

### 트랜잭션과 배치 {#트랜잭션과-배치}

```ts
function runTypedTransaction<T>(
  adapter: FirestoreAdapter,
  fn: (tx: TypedTransaction) => T | Promise<T>,
): Promise<T>;

function createTypedBatch(adapter: FirestoreAdapter): TypedBatch;

class TypedTransaction {
  constructor(adapter: FirestoreAdapter, tx: AdapterTransaction);
}

class TypedBatch {
  constructor(adapter: FirestoreAdapter, batch?: AdapterBatch);
}

const transaction: { readonly run: typeof runTypedTransaction; readonly batch: typeof createTypedBatch };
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

#### 파라미터 제약 및 기본값 {#파라미터-제약-및-기본값-4}

- 트랜잭션·배치에 넘기는 모든 문서·아카이브 컬렉션은 정확히 같은 `adapter` 인스턴스(`===`)여야 한다.
- Firestore는 `TypedBatch` 커밋당 최대 **500건 쓰기**를 제한한다. `TypedBatch`는 자동 청킹하지 않으므로 500건을 넘기면 `Collection.bulk*`를 사용한다.
- `MemoryAdapter.runTransaction`은 동시 쓰기 충돌 시 최초 실행을 포함해 최대 **5회** 시도합니다.

#### 예외 매트릭스 {#예외-매트릭스-6}

| 에러 | 발생 조건 |
| --- | --- |
| `TypeError` | `doc.adapter !== txAdapter` 또는 `archiveCollection.adapter !== txAdapter` |
| `TypeError` | `tx.archive(doc, archive)`에서 `archive.doc(doc.id).path === doc.path` |
| `DocumentNotFoundError` | `tx.archive(doc)` 또는 `tx.getOrThrow(doc)` 호출 시 `doc`이 없음 |
| `SchemaValidationError` | `create` / 비-merge `set`의 쓰기 스키마 검증이 실패하거나 `tx.get`이 `get ?? base`에 실패함 |
| `OdmError` (`invalid-argument`) | 쓰기 대기열 추가 후 `tx.get` / `tx.getOrThrow` / `tx.getMany` / `tx.getRaw` / `tx.archive` 호출(`Transaction reads must precede writes`) |
| `OdmError` (`invalid-argument`) | 이미 커밋된 `TypedBatch`에 쓰기 메서드 또는 `commit()` 재호출(`Batch has already been committed`) |
| `TransactionConflictError` | Memory 트랜잭션이 다섯 번째 시도까지 충돌합니다. |

#### 엣지 케이스 {#엣지-케이스-7}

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

### 컨버터 파이프라인 {#컨버터-파이프라인}

```ts
class ConverterPipeline<TSchemas extends SchemaSet = SchemaSet> {
  constructor(options?: ConverterPipelineOptions<TSchemas>);
  readonly autoTimestamps: boolean;
  readonly createdAtField: string;
  readonly updatedAtField: string;
  readonly archivedAtField: string;
  readonly deletedAtField: string | undefined;
  fromFirestoreRaw(data: Data): Data;
  fromFirestoreGet(data: Data, context: ReadContext, options?: { readonly validate?: boolean | undefined }): Data;
  toFirestoreCreate(data: Data, context: WriteContext): Data;
  toFirestoreSet(data: Data, context: WriteContext, options?: SetOptions): Data;
  toFirestoreUpdate(data: Data, context: WriteContext): Data;
  toFirestoreArchive(data: Data, context: WriteContext): Data;
  toFirestoreRestore(data: Data, context: WriteContext, options?: RestoreOptions): Data;
  isExcludedPath(path: string): boolean;
  isExcludedAncestorPath(path: string): boolean;
  isImmutableAncestorPath(path: string): boolean;
}

function createConverterPipeline<TSchemas extends SchemaSet = SchemaSet>(
  options?: ConverterPipelineOptions<TSchemas>,
): ConverterPipeline<TSchemas>;
const pipeline: ConverterPipeline; // default options, no schemas
```

| 메서드 | 제외 필드 제거 | 타임스탬프 추가 | 검증 | 비고 |
| --- | :---: | :---: | :---: | --- |
| `fromFirestoreRaw` | — | — | — | `data` 그대로 반환 |
| `fromFirestoreGet` | — | — | `get ?? base`(활성 시) | `id` 주입(`injectId !== false`), `readFilters` 실행 |
| `toFirestoreCreate` | `id`만(`injectId !== false`) | `createdAt`, `updatedAt` | `create ?? set ?? base`(활성 시) | `id` 제거 후, 검증 전 `writeFilters` 실행. 중첩 문서이고 없으면 `parentalId` 추가 |
| `toFirestoreSet` (`merge: false`) | 검증 전후 모두 | `updatedAt` | `set ?? base`(활성 시) | `stripUpdateFields` 전 `writeFilters` 실행. `createdAt`은 추가하지 **않음** |
| `toFirestoreSet`(병합) | 예 | `updatedAt` | `fieldSchemas`(활성 시) | `merge: true` 또는 `mergeFields` 마스크를 지정하면 부분 쓰기가 활성화됩니다. |
| `toFirestoreUpdate` | 예 | `updatedAt` | `fieldSchemas`(활성 시) | `onImmutableUpdate`를 적용하고 충돌하는 경로를 검사합니다. |
| `toFirestoreArchive` | `id`만(`injectId !== false`) | `archivedAt`, `updatedAt` | — | 나머지 필드 원문 유지 |
| `toFirestoreRestore` | 주입 대상 ID, 관리되는 아카이브·소프트 삭제 표시 | `updatedAt` | 선택적 `set ?? base` | 파이프라인 직접 호출 시 `RestoreOptions`(`migrate?: boolean`, `validate?: boolean`)로 활성화합니다. |

#### 예외 매트릭스 {#예외-매트릭스-7}

| 에러 | 발생 조건 |
| --- | --- |
| `SchemaValidationError` | 쓰기(어떤 sentinel placeholder도 스키마를 통과하지 못하는 경우 포함) 또는 읽기에서 스키마 검증 실패 |
| `TypeError` | 스키마가 plain object가 아닌 값을 반환함(`A Firestore document schema must return an object`) |
| `Error` | 비동기 스키마 |

#### 엣지 케이스 {#엣지-케이스-8}

- **쓰기 시 sentinel placeholder 재시도:** `data`에 `FieldValueSentinel`이 있고 스키마가 거부하면, 파이프라인은 placeholder(`increment` → `[operand, 0]`, `arrayUnion`/`arrayRemove` → `[elements]`, `serverTimestamp` → `[TimestampLike, Date]`, `deleteField` key는 검증용 복사본에서 제외)로 재시도한다. 성공하면 스키마 출력에 남아 있는 경로에만 sentinel을 복원하므로, 스키마가 제거한 key는 되살아나지 않는다. 어떤 placeholder도 스키마를 통과하지 못하면 `SchemaValidationError`를 던지며, 검증되지 않은 입력은 기록하지 않는다. placeholder는 Firestore에 저장될 값의 제약을 강제하지 않는다. 엄격한 제약이 필요하면 타임스탬프 필드에는 `timestampSchema()`를, sentinel을 명시적으로 허용하려면 `withFieldValueSchema()`를 사용한다.
- **중첩 제외 후 빈 객체 제거:** dot-path 제외로 중첩 map의 모든 key가 사라지면, 기존 map을 `{}`로 덮어쓰지 않도록 부모 key도 함께 드롭한다. sentinel과 `TimestampLike`는 map으로 순회하지 않고 원자 값으로 취급한다.
- **I/O 및 비용:** 순수 CPU. **Firestore RPC 0회.**

`ConverterPipelineOptions`는 [`defineModel`](#definemodel)의 변환 옵션을 공유합니다. `ReadContext`는 문서 `id`, `path`, 선택적 `parentId`를 제공합니다. `WriteContext`에는 선택적 `id`, `path`, `parentId`와 필수 `mode`(`create`, `set`, `update`, `archive`)가 있습니다. `ReadFilter`와 `WriteFilter`는 `(data, context)`를 받고 `Data`를 반환합니다. [transform과 hook](#transform과-hook)을 참고하세요.

타입: `ConverterMode`, `ReadContext`, `WriteContext`, `ReadFilter`, `WriteFilter`, `ConverterPipelineOptions`, `FieldTransform`, `LifecycleHooks`, `TimestampOptions`. [컨버터](./converters.ko.md)를 참고한다.

#### 부분 업데이트 검증 옵션 {#부분-업데이트-검증-옵션}

```ts
type UnknownUpdatePathMode = 'allow' | 'strip' | 'error';
type ImmutableUpdateMode = 'strip' | 'error';

interface ConverterPipelineOptions {
  readonly fieldSchemas?: Readonly<Record<string, AnyStandardSchema>> | undefined;
  readonly unknownUpdatePath?: UnknownUpdatePathMode | undefined;
  readonly onImmutableUpdate?: ImmutableUpdateMode | undefined;
}
```

- `fieldSchemas`는 update와 merge set에서 변경된 경로만 검증합니다. 경로는 점 표기법과 레코드 키 하나에 대응하는 `*`를 지원합니다. 검증 시 호환되는 sentinel은 유지합니다.
- `unknownUpdatePath`는 일치하는 스키마가 없는 변경 경로를 허용하거나 제거하거나 거부합니다. `onImmutableUpdate: 'error'`는 `update()`에서 불변 경로 쓰기를 거부합니다. 기본값 `'strip'`은 제외 필드를 제거합니다.
- `validateOnWrite: false`면 비활성화됩니다. [스키마 및 마이그레이션](./schemas-and-migrations.ko.md)을 참고하세요.

### Standard Schema 헬퍼 {#standard-schema-헬퍼}

| Export | 동작 | 예외 |
| --- | --- | --- |
| `validateSchema(schema, value, { schemaName? })` | 출력 반환 | 이슈 시 `SchemaValidationError`, 비동기 스키마 시 일반 `Error` |
| `safeValidateSchema(schema, value)` | `{ success: true, value }` 또는 `{ success: false, issues }` | 비동기 스키마 시 일반 `Error` |
| `validateSchemaAsync(schema, value, { schemaName? })` | `validateSchema`의 Promise 버전 | 이슈 시 `SchemaValidationError` |
| `safeValidateSchemaAsync(schema, value)` | `safeValidateSchema`의 Promise 버전 | 검증 이슈로 throw하지 않음 |
| `createTypeGuard(schema)` | `(value: unknown) => value is InferSchemaInput<S>` | 비동기 스키마 시 일반 `Error` |
| `isStandardSchema(value)` | `~standard.version === 1`과 호출 가능한 `~standard.validate`를 검사 | — |
| `isBaseSchema` | `isStandardSchema`의 별칭 | 없음 |
| `SchemaValidationError` | `readonly issues`, `readonly schemaName`을 가진 `Error` | — |
| `ValidationResult<T>` | 판별 유니온 결과 타입 | — |

`SchemaValidationError.message`는 이슈 메시지를 `'; '`로 이어 붙이며, 비어 있으면 `'Schema validation failed'`를 쓴다. 모델과 `ConverterPipeline`은 동기 검증만 사용한다.

### FieldValue sentinel {#fieldvalue-sentinel}

| 함수 | 효과 | 엣지 케이스 |
| --- | --- | --- |
| `serverTimestamp()` | 서버 쓰기 시각 | Memory adapter에서는 `MemoryTimestamp.now()`로 치환 |
| `increment(n)` | 원자적 숫자 덧셈 | Memory에서는 기존 값이 없거나 숫자가 아니면 `0`으로 취급(`n` 저장) |
| `arrayUnion(...elements)` | 없는 원소만 추가 | Memory에서는 구조적 깊은 비교 수행 |
| `arrayRemove(...elements)` | 일치하는 원소 모두 제거 | Memory에서는 구조적 깊은 비교 수행 |
| `deleteField()` | 필드 삭제 | `update()`·merge `set()` 전용(Firestore는 `create()`·비-merge `set()`에서 거부) |
| `vectorValue(values)` | [벡터 검색](#vector-search)용 임베딩 벡터 저장 | 빈 배열이나 유한하지 않은 값이 있으면 `RangeError`. `number[]`를 기대하는 스키마는 거부 |

헬퍼: `fieldValues`(여섯 함수를 묶은 객체), `isFieldValueSentinel(value)`, `isTimestampLike(value)`(숫자 `seconds`/`nanoseconds`, 함수 `toDate`/`toMillis`, 선택적 함수 `isEqual` 검사), `isVectorValueLike(value)`.

타입: `FieldValueSentinel`, `FieldValueKind`, `ServerTimestampSentinel`, `IncrementSentinel`, `ArrayUnionSentinel<T>`, `ArrayRemoveSentinel<T>`, `DeleteFieldSentinel`, `VectorValueSentinel`, `TimestampLike`, `DateLike`, `VectorValueLike`, `VectorDistanceMeasure`.

팩터리는 `Symbol.for('typed-firestore-odm.fieldValue')`로 브랜딩한 동결 객체를 반환하며, `isFieldValueSentinel`은 이 브랜드를 요구한다. `__odmFieldValue` 문자열만 일치하는 일반 객체나 파싱한 JSON은 일반 데이터다.

같은 모델 코드가 Admin, Web, Memory 어댑터에서 똑같이 동작하도록 SDK 전용 `FieldValue` 객체 대신 이 sentinel을 사용한다.

### 타입 유틸리티 {#타입-유틸리티}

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
| `CollectAllModels<TModels>` | 전달한 모델과 중첩 서브컬렉션 모델(최대 8단계)을 선언한 key로 모은 타입 |
| `SchemaModels<TTree>` / `SchemaNodeModel<TNode, TKey>` | `defineSchema`가 만드는 모델 타입 |
| `QuerySpec<T, TSelect>` / `WhereSpec<T>` / `OrderBySpec<T>` | 선언형 쿼리 타입 |
| `BoundScopes<TScopes>` | 첫 번째 쿼리 인자가 적용된 scope 함수 타입 |

그 밖의 export 타입: `AnyModel`, `ModelOptions`, `ModelShorthandOptions`, `ModelExtendOptions`, `ModelFieldTransforms`, `ModelScope`, `ModelScopes`, `ScopeDefinitions`, `ScopeQuery`, `SchemaTree`, `SchemaNode`, `SchemaNodeConfig`, `WhereFieldValue`, `WhereOperatorMap`, `QuerySpecResult`, `QuerySpecRaw`, `BoundModel`, `Database`, `DatabaseCollections`, `DatabaseGroups`, `DatabaseArchives`, `AnyStandardSchema`, `BaseSchema`, `GetSchema`, `SetSchema`, `CreateSchema`, `StandardSchemaV1`, `WhereFilterOp`, `OrderByDirection`, `DocumentIdMeta`, `TimestampsMeta`, `ParentalMeta`, `ArchiveMeta`, `JoinPath<A, B>`, `IsLeafValue<T>`.

`GeoPointLike`와 `DocumentReferenceLike`는 SDK와 호환되는 값의 구조를 정의합니다. `ArchiveQuery<M>`는 아카이브 필드에 특화된 `TypedQuery`입니다. `softDeleteField(config: SoftDeleteConfig | undefined)`는 삭제 표시 필드명을 반환하며 비활성 상태에서는 `undefined`를 반환합니다.

### 경로 유틸리티 {#경로-유틸리티}

| 함수 | 예 → 결과 | 엣지 케이스 |
| --- | --- | --- |
| `splitPath(path)` | `'a//b/'` → `['a', 'b']` | 빈 세그먼트 제거 |
| `joinPath(...segments)` | `('users/', '/ada')` → `'users/ada'` | 슬래시 정규화 |
| `isValidPathSegment(segment)` | `'ada'` → `true` | Firestore 세그먼트 제약을 적용합니다. |
| `assertPathSegment(value, label)` | `('..', 'Document ID')` → 오류 | 잘못된 세그먼트에는 `TypeError`를 던집니다. |
| `assertCollectionPath(path)` | `'/orgs/acme/tasks/'` → `'orgs/acme/tasks'` | 유효한 세그먼트가 홀수 개여야 합니다. |
| `getDocumentParentId(documentPath)` | `'orgs/acme/tasks/t1'` → `'acme'` | 최상위 문서는 `undefined`를 반환합니다. |
| `getDocumentIdFromPath(path)` | `'users/ada'` → `'ada'` | 홀수 세그먼트(컬렉션 경로)에서는 `''` 반환 |
| `getCollectionNameFromPath(path)` | `'users/ada/posts/p1'` → `'posts'` | 빈 경로에서는 `''` 반환 |
| `getParentDocumentId(collectionPath)` | `'users/ada/posts'` → `'ada'` | **컬렉션** 경로를 기대. 최상위 컬렉션은 `undefined` |
| `getParentCollectionPath(docPath)` | `'users/ada/posts/p1'` → `'users/ada/posts'` | 세그먼트 2개 미만이면 `''` 반환 |

### Adapter 타입 {#adapter-타입}

| 타입 | 계약 |
| --- | --- |
| `FirestoreAdapter` / `Adapter` | 공통 어댑터 인터페이스와 별칭입니다. 문서 읽기와 쓰기, 컬렉션 및 그룹 쿼리와 집계, 배치, 트랜잭션, 값 인코딩, 타임스탬프를 제공합니다. |
| `AdapterCapabilities` | `supportsBatchCreate`, `supportsServerProjection`, `supportsBatchGet`, `maxBatchWrites`, 선택적 `maxBatchCreateWrites`, `supportsRealtime`(Admin, Web, Memory는 `true`), `supportsVectorSearch`(Admin, Memory는 `true`, Web은 `false`). |
| `DocumentSnapshotListener` / `QuerySnapshotListener` | `(snapshot: DocumentSnapshotLike) => void` / `(snapshots: readonly DocumentSnapshotLike[]) => void`. `FirestoreAdapter`의 선택적 메서드 `subscribeDocument`, `subscribeCollection`, `subscribeCollectionGroup`이 사용합니다. |
| `Unsubscribe` / `SnapshotErrorHandler` | `() => void` / `(error: unknown) => void`. [실시간 구독](#realtime)을 참고하세요. |
| `AdapterTransaction` / `AdapterBatch` | 트랜잭션은 `get`과 쓰기 예약을, 배치는 쓰기 예약과 `commit(): Promise<void>`를 제공합니다. |
| `DocumentSnapshotLike<T>` | `id`, `path`, `exists`, `data(): T \| undefined`. |
| `QueryConstraintSpec` | `where`, `orderBy`, `limit`, `limitToLast`, 네 가지 커서 제약, `select`의 판별 유니언입니다. |
| `VectorQuerySpec` | `vectorField`, `queryVector`, `limit`, `distanceMeasure`와 선택적 `distanceResultField`, `distanceThreshold`. `FirestoreAdapter`의 선택적 메서드 `findNearestCollection`, `findNearestCollectionGroup`이 사용합니다. |
| `AggregateFieldSpec` / `AggregateSpec` / `AggregateResult` | 카운트·합계·평균의 필드 기술자, 키별 요청과 결과입니다. 평균은 `null`일 수 있습니다. |
| `SetOptions` | 선택적 `merge: boolean`, `mergeFields: readonly string[]`. |
| `OdmObserver` | 선택적 콜백 `onOperation(event: OdmOperationEvent): void`, `onRetry(event: OdmRetryEvent): void`. 관측 콜백이 던진 예외는 무시합니다. |
| `OdmOperationEvent` | `adapter`, `operation`, `durationMs`, `ok`, 선택적 `path`, `model`, `docCount`, `error`. |
| `OdmRetryEvent` | `adapter`, `operation`, `attempt`, `maxAttempts`, `error`, 선택적 `path`, `model`. |

[커스텀 어댑터](./adapters.ko.md)

## `@blueheartsworkshop/typed-firestore-odm/admin` {#typed-firestore-odmadmin}

```ts
function createAdminAdapter(db: Firestore, options?: AdminAdapterOptions): FirestoreAdapter;

interface AdminAdapterOptions {
  readonly observer?: OdmObserver | undefined;
}
```

`Firestore` 인수는 `firebase-admin/firestore`에서 가져옵니다. Admin은 네이티브 문서 생성, 서버 측 프로젝션, 경로 최대 500개 단위의 `getAll`을 사용합니다.

## `@blueheartsworkshop/typed-firestore-odm/web` {#typed-firestore-odmweb}

```ts
function createWebAdapter(db: Firestore, options?: WebAdapterOptions): FirestoreAdapter;

interface WebAdapterOptions {
  readonly batchGetStrategy?: 'getDoc' | 'inQuery' | undefined;
  readonly maxBatchCreateWrites?: number | undefined;
  readonly observer?: OdmObserver | undefined;
}
```

`Firestore` 인수는 `firebase/firestore`에서 가져옵니다.

| 옵션 | 기본값 | 동작 |
| --- | --- | --- |
| `batchGetStrategy` | `'getDoc'` | 고유 경로를 개별 조회합니다. `'inQuery'`는 컬렉션별로 ID를 묶어 쿼리당 최대 30개를 조회합니다. 두 방식 모두 요청을 최대 20개씩 동시에 수행하며 결과를 입력 순서대로 구성합니다. |
| `maxBatchCreateWrites` | `20` | 양의 정수입니다. 생성이 포함된 배치에서 생성 쓰기 건수와 존재 여부 사전 확인에 필요한 고유 읽기 건수를 각각 제한합니다. |
| `observer` | — | 어댑터가 발행하는 작업 및 재시도 이벤트를 받습니다. |

단건 생성은 트랜잭션을 사용합니다. 생성이 포함된 배치도 트랜잭션을 사용하며, 나머지 배치는 SDK 쓰기 배치를 사용합니다. Web은 전체 문서를 내려받은 뒤 로컬에서 프로젝션을 적용합니다.

## `@blueheartsworkshop/typed-firestore-odm/memory` {#typed-firestore-odmmemory}

### Memory adapter {#memory-adapter}

루트 엔트리포인트에서도 동일한 여섯 export를 사용할 수 있습니다. `clear()`는 저장소를 비우고 `dump()`는 문서 경로를 키로 하는 복제된 스냅샷을 반환합니다.

```ts
function createMemoryAdapter(options?: MemoryAdapterOptions): MemoryAdapter;

interface MemoryAdapter extends FirestoreAdapter {
  readonly kind: 'memory';
  clear(): void;
  dump(): Map<string, Record<string, unknown>>;
}

class MemoryTimestamp implements TimestampLike {
  constructor(readonly seconds: number, readonly nanoseconds: number);
  static now(): MemoryTimestamp;
  toDate(): Date;
  toMillis(): number;
  isEqual(other: TimestampLike): boolean;
}

class MemoryVectorValue implements VectorValueLike {
  constructor(values: readonly number[]);
  toArray(): number[];
  isEqual(other: VectorValueLike): boolean;
}
```

#### `MemoryAdapterOptions` 및 `NonNumericIncrementInfo` {#memoryadapteroptions-및-nonnumericincrementinfo}

```ts
interface MemoryAdapterOptions {
  readonly onNonNumericIncrement?: ((info: NonNumericIncrementInfo) => void) | undefined;
  readonly observer?: OdmObserver | undefined;
  readonly ignoreUndefinedProperties?: boolean | undefined;
}

interface NonNumericIncrementInfo {
  readonly path: string;
  readonly field: string;
  readonly previous: unknown;
  readonly operand: number;
}
```

`onNonNumericIncrement`는 피연산자로 교체되는 기존의 숫자가 아닌 값을 관측합니다. 값이 누락된 경우에는 호출되지 않습니다. `ignoreUndefinedProperties: true`는 값이 `undefined`인 객체 속성을 생략합니다. 기본값은 이를 거부하며, 배열의 `undefined` 요소는 두 모드에서 모두 거부합니다.

#### 동작 동등성 비교 {#동작-동등성-비교}

| 항목 | Memory adapter | 실제 Firestore (Admin / Web) |
| --- | --- | --- |
| 복합·컬렉션 그룹 색인 | **검사하지 않음** | 필수(`FAILED_PRECONDITION`) |
| `getDocuments` / `getMany` | 즉시 Map 조회 | Admin: `db.getAll` · Web: 기본 `getDoc` 또는 선택적 `inQuery` |
| `select()` | 클라이언트 `projectFields` | Admin: 서버 측 · Web: 클라이언트 `projectFields` |
| `create` / `bulkCreate` | 원자적 Map 검사 | Admin: 네이티브 `create` · Web: `runTransaction` 래핑 |
| 트랜잭션 재시도 한도 | 최대 5회 시도 후 `TransactionConflictError` | SDK 자체 백오프·재시도 |
| `null`이 포함된 쿼리 조건 | `!= null`은 존재하는 필드의 `null` 이외 값과 일치. `null`을 포함한 `not-in` 조건에는 일치하는 문서가 없음 | Firestore 백엔드가 평가 |
| `orderBy` 필드 누락 문서 | 결과에서 제외 | 결과에서 제외 |
| `sum` / `average`의 비유한 수 | 포함 (`typeof === 'number'`, 비숫자는 제외) | 서버 집계 규칙 |

## `@blueheartsworkshop/typed-firestore-odm/zod` {#typed-firestore-odmzod}

peer dependency `zod >= 3.24.0` 필요.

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

`ConverterPipeline`은 쓰기 검증 시 placeholder를 이용하는 대체 경로를 포함해 ODM sentinel을 처리합니다. 스키마 자체가 sentinel을 직접 허용해야 하는 경우 `withFieldValueSchema`를 사용하세요.

## `@blueheartsworkshop/typed-firestore-odm/yaml` {#yaml-section}

Standard Schema v1 검증기로 YAML에서 런타임 모델을 구축합니다. 배포된 엔트리포인트에 YAML 파서가 포함됩니다. 런타임 모델 컴파일에 Zod나 Valibot이 필요하지 않습니다.

### 런타임 모델 및 데이터베이스 함수 {#런타임-모델-및-데이터베이스-함수}

```ts
function buildModelsFromYaml<M extends Record<string, AnyModel> = RegisteredModels>(
  source: string | ModelsConfig,
  options?: RuntimeYamlOptions,
): M;

function defineDatabaseFromYaml<M extends Record<string, AnyModel> = RegisteredModels>(
  source: string | ModelsConfig,
  adapter: FirestoreAdapter,
  options?: RuntimeYamlOptions,
): Database<M>;

function loadDatabaseFromFile<M extends Record<string, AnyModel> = RegisteredModels>(
  pathOrDir: string,
  adapter: FirestoreAdapter,
  options?: RuntimeYamlOptions,
): Database<M>;

function seedDatabase(
  source: string | ModelsConfig,
  adapter: FirestoreAdapter,
  options?: SeedOptions,
): Promise<SeedResult>;

function compileFieldSchema(spec: FieldSpec): StandardSchemaV1<unknown, unknown>;
function compileModelSchemas(model: ModelSpec): CompiledModelSchemas;
```

| export | 런타임 동작 |
| --- | --- |
| `buildModelsFromYaml` | YAML 모델 키를 기준으로 모델을 반환합니다. 문자열 입력은 YAML 본문입니다. |
| `defineDatabaseFromYaml` | 런타임 모델을 공통 어댑터에 바인딩합니다. |
| `loadDatabaseFromFile` | include가 있는 파일 또는 디렉터리를 읽고 모델을 바인딩합니다. |
| `seedDatabase` | 루트 및 모델 수준 시드 항목을 쓰고 중첩 시드 서브컬렉션을 순회합니다. 쓰기는 순차 실행됩니다. |
| `compileFieldSchema` / `compileModelSchemas` | Standard Schema 검증기 하나 또는 모델 단계별 검증기 네 개와 `fieldSchemas`, `unknownUpdatePath`를 컴파일합니다. |

### 옵션 및 공용 타입 {#옵션-및-공용-타입}

```ts
type HookRegistry = Readonly<Record<string, (...args: any[]) => any>>;
type TransformRegistry = Readonly<Record<string, (...args: any[]) => any>>;

interface RuntimeYamlOptions {
  readonly hooks?: HookRegistry;
  readonly transforms?: TransformRegistry;
}

interface SeedOptions extends RuntimeYamlOptions {
  readonly mode?: 'set' | 'create';
}

interface SeedResult {
  readonly seeded: number;
  readonly collections: Readonly<Record<string, number>>;
}
```

레지스트리는 YAML에 선언된 핸들러 이름을 찾아 실행 함수에 연결합니다. 시드 모드의 기본값은 `'set'`(전체 교체)입니다. `'create'`는 각 문서가 없어야 성공합니다. `SeedResult.collections`는 모델 키 또는 `users.posts` 같은 점 표기 서브컬렉션 키별 쓰기 건수를 집계합니다.

`CompiledModelSchemas`를 export하며 `loadModels`, `loadModelsFromFile`, `loadModelsFromDir`, `loadOdmConfig`, `parseModelsYaml`, `YamlModelError`, `LoadedModels`, `OdmConfig`, `FieldSpec`, `ModelSpec`, `ModelsConfig`, `SeedEntry`, `YamlScopeSpec`, `SchemaLibrary`를 다시 export합니다. [로더 및 파서 시그니처](#yaml-loaders)를 참고하세요.

## `@blueheartsworkshop/typed-firestore-odm/yaml/runtime` {#yaml-runtime}

YAML 파서나 `node:fs` 없이, 파싱된 `ModelsConfig`에서 모델이나 데이터베이스를 구성합니다.

- `buildModelsFromConfig(config, options?)`는 모델 맵을 반환합니다.
- `defineDatabaseFromConfig(config, adapter, options?)`는 모델을 어댑터에 연결합니다.
- `Register`는 선언 보강으로 모델 맵을 등록하는 인터페이스입니다. `RegisteredModels`는 등록된 모델 맵을 나타내며, 등록이 없으면 `Record<string, AnyModel>`이 됩니다.

## `@blueheartsworkshop/typed-firestore-odm/vite` {#vite-plugin}

`typedFirestoreYaml(options?)`는 YAML import와 가상 모듈을 제공하고 타입 선언을 생성하는 Vite / Rollup 플러그인입니다. [YAML-First 가이드](./yaml-codegen.ko.md#vite-rollup-yaml)를 참고하세요.

## `@blueheartsworkshop/typed-firestore-odm/codegen` {#typed-firestore-odmcodegen}

YAML에서 TypeScript, Firestore 색인 및 규칙, TypeScript 픽스처를 생성합니다.

### 로더 및 파서 {#yaml-loaders}

```ts
function loadModels(pathOrDir: string): LoadedModels;
function loadModelsFromFile(entryPath: string): LoadedModels;
function loadModelsFromDir(dirPath: string): LoadedModels;
function loadOdmConfig(configPathOrDir?: string): { config: OdmConfig; configPath: string } | undefined;
function parseModelsYaml(yamlText: string): ModelsConfig;
function parseModelsObject(document: unknown, forceWrapped?: boolean): ModelsConfig;

class YamlModelError extends Error {
  constructor(message: string, path?: string);
  readonly path?: string;
}

interface LoadedModels {
  readonly config: ModelsConfig;
  readonly files: readonly string[];
}

interface OdmConfig {
  readonly schema: string;
  readonly out?: string;
  readonly schemaLibrary?: SchemaLibrary;
  readonly indexes?: string;
  readonly rules?: string;
  readonly fixtures?: string;
  readonly importExtension?: '' | '.js' | '.ts';
}
```

`loadModels`는 입력이 파일인지 디렉터리인지 감지합니다. 파일 로더는 include를 따라갑니다. `loadOdmConfig()`는 현재 작업 디렉터리에서 `odm.config.yaml` 또는 `odm.config.yml`을 찾으며 설정에 있는 경로는 해당 파일 기준으로 해석합니다. `parseModelsObject`는 파싱된 데이터를 받으며 `forceWrapped` 기본값은 `false`입니다. `YamlModelError`에 경로를 전달하면 메시지 앞에 경로를 붙입니다.

### 생성기 및 옵션 {#생성기-및-옵션}

```ts
function generateTypeScript(config: ModelsConfig, options?: GenerateOptions): string;
function generateFromYaml(yamlText: string, options?: GenerateOptions): string;
function generateTypeDeclarations(config: ModelsConfig, options?: GenerateTypesOptions): string;
function generateTypesFromYaml(yamlText: string, options?: GenerateTypesOptions): string;
function generateFirestoreIndexes(config: ModelsConfig): FirestoreIndexesConfig;
function generateIndexesFromYaml(yamlText: string): string;
function generateFirestoreRules(config: ModelsConfig, options?: GenerateRulesOptions): string;
function generateRulesFromYaml(yaml: string, options?: GenerateRulesOptions): string;
function validateRuleExpr(expr: string, path: string): void;
function generateFixtures(config: ModelsConfig, options?: GenerateFixturesOptions): string;
function generateFixturesFromYaml(yaml: string, options?: GenerateFixturesOptions): string;

interface GenerateOptions {
  readonly schema?: SchemaLibrary;
  readonly packageName?: string;
  readonly sourceFile?: string;
}

interface GenerateRulesOptions {
  readonly sourceFile?: string;
}

interface GenerateFixturesOptions {
  readonly sourceFile?: string;
  readonly modelsImportPath?: string;
}
```

`FromYaml` 함수는 산출물을 생성하기 전에 텍스트를 파싱합니다. `generateIndexesFromYaml`은 포맷된 JSON 텍스트를 반환합니다. `validateRuleExpr`는 잘못된 규칙 표현식에 대해 `YamlModelError`를 던집니다. `GenerateOptions`로 스키마 라이브러리 또는 생성된 패키지 import를 재정의할 수 있으며 `sourceFile`은 생성 결과에 입력 파일을 표시합니다. 픽스처 import 기본값은 `./models`입니다.

| 타입 분류 | export |
| --- | --- |
| 스키마 및 설정 | `SchemaLibrary`, `StringFormat`, `FieldSpec`, `TimestampsSpec`, `ModelSpec`, `ModelsConfig`, `SeedEntry` |
| 모델 동작 | `ModelRulesSpec`, `YamlScopeSpec`, `ModelHookName`, `ModelHooksSpec`, `ModelTransformStage`, `ModelTransformsSpec` |
| 색인 선언 | `IndexQueryScope`, `IndexFieldSpec`, `IndexSpec` |
| 생성된 색인 JSON | `FirestoreIndexField`, `FirestoreIndex`, `FirestoreFieldOverride`, `FirestoreFieldOverrideIndex`, `FirestoreIndexesConfig` |

`SchemaLibrary`는 `'zod' | 'valibot'`입니다. `ModelSpec`에서 `validateOnUpdate: true`는 대상 경로의 검증기를 생성하며 `'strict'`는 `unknownUpdatePath: 'error'`도 생성합니다. 필드 수준에 `false`를 지정하면 해당 필드를 제외합니다. [YAML 코드 생성](./yaml-codegen.ko.md)을 참고하세요.

### 스키마 비교 {#schema-diff}

```ts
function diffModelsConfig(before: ModelsConfig, after: ModelsConfig): SchemaDiffReport;
function diffModelsYaml(beforeYaml: string, afterYaml: string): SchemaDiffReport;
function formatSchemaDiff(report: SchemaDiffReport, options?: { readonly format?: 'text' | 'markdown' }): string;

type SchemaChangeSeverity = 'breaking' | 'non-breaking';

type SchemaChangeKind =
  | 'model_added' | 'model_removed' | 'subcollection_added' | 'subcollection_removed'
  | 'field_added' | 'field_removed' | 'field_type_changed'
  | 'field_nullability_changed' | 'field_optionality_changed'
  | 'enum_values_added' | 'enum_values_removed' | 'ref_target_changed'
  | 'immutable_changed' | 'index_added' | 'index_removed'
  | 'rules_changed' | 'soft_delete_changed' | 'schema_version_changed';

interface SchemaChange {
  readonly kind: SchemaChangeKind;
  readonly severity: SchemaChangeSeverity;
  readonly path: string;
  readonly message: string;
  readonly before?: unknown;
  readonly after?: unknown;
}

interface SchemaDiffReport {
  readonly changes: readonly SchemaChange[];
  readonly breakingCount: number;
  readonly nonBreakingCount: number;
  readonly hasBreaking: boolean;
  readonly suggestedMigrations: Readonly<Record<string, readonly MigrationStep[]>>;
  readonly suggestedMigrationsYaml: string;
}
```

`diffModelsYaml`은 YAML 텍스트를 받으며 입력이 잘못되면 `YamlModelError`를 던집니다. `formatSchemaDiff`의 기본 형식은 `'text'`입니다. 분류 기준과 한계는 [Schema Diff & Migration Planner](./yaml-codegen.ko.md#schema-diff)를 참고하세요.

## 선언형 스위트 (v0.9.0) {#declarative-suite-v090}

| API | 설명 |
| --- | --- |
| `ModelOptions.relations` | 관계 정의 맵(`{ field, target: () => Model, multiple? }`). YAML `ref(target)` 및 `ref(target)[]`에 자동 연결됩니다. |
| `Document.get({ include })` / `Collection.find({ ...spec, include })` | `getMany` 배치 기반 관계 조회(선택적 `select` 프로젝션 지원) 및 서브컬렉션 쿼리 로딩. |
| `ModelOptions.optimisticLock` | `boolean \| { enabled?: boolean; field?: string }`(기본 필드 `_rev`). `create` 시 `1`로 스탬핑하고 쓰기 시 증가합니다. |
| `Document.update/set/merge(data, { expectedVersion })` | 트랜잭션 기반 버전 검사. 불일치 시 `VersionConflictError`, 문서 없음 시 `DocumentNotFoundError`를 던집니다. |
| `ModelOptions.transitions` / `Document.transition(field, nextValue, extraPatch?)` | 트랜잭션 내에서 허용된 enum 상태 전이를 원자적으로 검증하며, 거부 시 `InvalidTransitionError`를 던집니다. |
| `ModelOptions.derive` / `applyDerive(data, derive, partial)` | 쓰기 시점 파생 필드(`lowercase`, `uppercase`, `trim`, `slug`, `tokens`, `prefixes`, `concat`). dot-notation 및 체이닝을 지원합니다. |
| `ModelOptions.computed` / `applyComputed` / `compileTemplate` | 검증 및 ID 주입 이후 계산되는 읽기 전용 가상 필드. |
| `ModelOptions.key` / `Collection.docByKey(parts)` | `create()` 시 결정적 복합 문서 ID를 생성하고 `docByKey()`로 직접 조회합니다. |
| `QuerySpec.nearest` | `Collection.find()` 및 파라미터화된 YAML `scopes`에서 사용하는 벡터 유사도 검색 명세. |
| `.store(options?)` | `Document`, `Collection`, `TypedQuery`, `CollectionGroup`에서 `ReactiveStore`를 반환하는 단축 메서드. |
| `defineSchema(definitions)` | `transforms`·`scopes` 컨텍스트 타입 추론을 제공하는 모델 맵 정의 헬퍼. |
| `generateRulesTests` / `generateRulesTestsFromYaml` | `@firebase/rules-unit-testing` Vitest 스캐폴드 생성(`--rules-test`). |
| `generateJsonSchema` / `generateJsonSchemaFromYaml` | JSON Schema Draft 2020-12 문서 생성(`--json-schema`). |
| `generateOpenApi` / `generateOpenApiFromYaml` | OpenAPI 3.1.0 문서 생성(`--openapi`). |
| `introspectDocuments(samples)` | 샘플 JSON 문서에서 시작용 `models.yaml` 추론(`typed-firestore-odm introspect <file>`). |

## 프레임워크 바인딩 및 CLI `doctor` (v1.1.0) {#framework-bindings-v110}

| 엔트리포인트 / API | 설명 |
| --- | --- |
| `@blueheartsworkshop/typed-firestore-odm/react` | `useReactiveStore(store)`, `useDocument(doc, options?)`, `useQuery(query, options?)`, `documentKey(doc)`, `queryKey(query)`, `optionsKey(options?)`. `useSyncExternalStore` + 안정 키 메모이제이션 기반, StrictMode 안전. |
| `@blueheartsworkshop/typed-firestore-odm/vue` | `useReactiveStore(storeSource, options?)`는 `ReactiveStoreRef<T>`(`ShallowRef<T \| undefined>` + `stop()`) 반환, `useDocument(docSource, options?)`·`useQuery(querySource, options?)`는 `shallowRef` 상태와 `stop()` 반환. `{ ssr?: boolean }`(Vue `isInSSRComponentSetup` 자동 감지) 시 구독 없이 `getServerSnapshot()` 사용. |
| `@blueheartsworkshop/typed-firestore-odm/svelte` | `toSvelteStore(store, options?)`, `documentStore(doc, options?)`, `queryStore(query, options?)`. 런타임 프레임워크 import 0개, 동기 초기 emit 및 `{ ssr?: boolean }` `getServerSnapshot()` 가드 지원. |
| `diagnoseModelsConfig(config, options?)` (`./codegen`) | 모델·서브컬렉션 전반에 8가지 진단 규칙(`missing-security-rules`, 엄격한 `missing-composite-index`, `missing-vector-index`, `invalid-vector-config`, `unknown-ref-target`, `transitions-without-optimistic-lock`, `invalid-transition-field`, `derive-unknown-source`)을 실행해 `DoctorReport`(`options.sourceFile` 포함) 반환. |
| `diagnoseModelsYaml(yamlText, options?)` (`./codegen`) | YAML 파싱 후 `DoctorReport`(`options.sourceFile` 포함) 반환. |
| `formatDoctorReport(report, { format?: 'text' \| 'json' })` (`./codegen`) | `DoctorReport`(`sourceFile` 포함)를 텍스트 또는 JSON 형식으로 포맷(`typed-firestore-odm doctor`). |

## 관련 매뉴얼 {#관련-매뉴얼}

- [아키텍처](./architecture.ko.md)
- [컨버터](./converters.ko.md)
- [어댑터](./adapters.ko.md)
- [스키마와 마이그레이션](./schemas-and-migrations.ko.md)
- [쿼리와 성능](./queries-and-performance.ko.md)
- [트랜잭션과 오류](./transactions-and-errors.ko.md)
- [테스트와 벤치마크](./testing.ko.md)
- [릴리스](./releasing.ko.md)
