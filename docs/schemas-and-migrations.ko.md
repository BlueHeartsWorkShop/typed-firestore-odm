[English](./schemas-and-migrations.md)

# 스키마 및 마이그레이션 운영 매뉴얼

`typed-firestore-odm`에서 Standard Schema v1 모델을 설계하고, 날짜와 `FieldValue` sentinel을 다루며, 필드 보호와 무중단 스키마 진화를 운영하는 매뉴얼이다.

관련 문서: [컨버터](./converters.ko.md) · [API 레퍼런스](./api.ko.md) · [어댑터](./adapters.ko.md) · [트랜잭션 및 에러](./transactions-and-errors.ko.md) · [쿼리 및 성능](./queries-and-performance.ko.md) · [테스트](./testing.ko.md)

---

## 1. 스키마 분리 (`base` vs `get` vs `set` vs `create`)

모든 모델은 [Standard Schema v1](https://standardschema.dev/)을 구현하는 `SchemaSet`을 받는다.

```ts
export interface SchemaSet<
  TBase extends AnyStandardSchema = AnyStandardSchema,
  TGet extends AnyStandardSchema | undefined = TBase,
  TSet extends AnyStandardSchema | undefined = TBase,
  TCreate extends AnyStandardSchema | undefined = TSet,
> {
  readonly base: TBase;
  readonly get?: TGet | undefined;
  readonly set?: TSet | undefined;
  readonly create?: TCreate | undefined;
}
```

### `ConverterPipeline`의 스키마 선택 규칙

| 작업 | 선택 스키마 | 검증 토글 | 실패 동작 |
| --- | --- | --- | --- |
| `get()`, `getOrThrow()`, `getMany()`, `query().get()`, `first()`, `paginate()`, `stream()` | `schemas.get ?? schemas.base` | `validateOnGet !== false` 및 `options?.validate !== false` (`select()` 사용 시 기본값 `false`) | `SchemaValidationError` 발생 (출력이 일반 객체가 아니면 `TypeError`) |
| `getRaw()`, `query().getRaw()`, `archive.get()`, `archive.getAll()` | 없음 | 검증 안 함 | 저장된 데이터 그대로 반환 |
| `create()`, `bulkCreate()`, `tx.create()`, `batch.create()` | `schemas.create ?? schemas.set ?? schemas.base` | `validateOnWrite !== false` | `SchemaValidationError` 발생 (출력이 일반 객체가 아니면 `TypeError`) |
| `set(data)` (merge 아님) | `schemas.set ?? schemas.base` | `validateOnWrite !== false` | `SchemaValidationError` 발생 |
| `set(data, { merge: true })` / `set(data, { mergeFields })` | `fieldSchemas`(변경 경로만) | `fieldSchemas`가 없으면 생략(`validateOnWrite !== false`일 때 동작) | `writeFilters` 실행, 보호 필드 제거 후 `updatedAt` 추가 |
| `update()`, `bulkUpdate()`, `tx.update()`, `batch.update()` | `fieldSchemas`(변경 경로만) | `fieldSchemas`가 없으면 생략(`validateOnWrite !== false`일 때 동작) | `writeFilters` 실행, 보호 필드 제거 후 `updatedAt` 추가 |
| `doc.archive()`, `archiveCollection.restore(id, targetCollection)` | 없음 | 생략 | `id`(restore 시 `archivedAt` 포함) 제거 후 타임스탬프 갱신 |

### 왜 분리해야 하는가

Firestore에서 단일 `base` 스키마가 읽기와 쓰기 양쪽에 모두 맞는 경우는 드물다.

1. **읽기**에는 서버가 주입하는 필드(`id`, `createdAt`, `updatedAt`, `parentalId`)가 포함되며, 날짜는 `Date`가 아니라 SDK `Timestamp` 객체로 반환된다.
2. **쓰기**에서는 보호 필드(`id`, `createdAt`)를 생략해야 한다. `ConverterPipeline`이 `create`에서 `id`를 제거하고, merge가 아닌 `set`에서 검증 *전에* 보호 필드를 제거하기 때문이다. `set` 스키마가 `id`나 `createdAt`을 필수로 요구하면 모든 `create`와 비-merge `set`이 실패한다.
3. **읽기**는 `readFilters` *이후에* 검증하므로 `get`은 filter가 적용된 최종 형태(마이그레이션·계산 필드 포함)를 기술해야 한다.
4. **쓰기**는 `Date`나 `FieldValue` sentinel(`increment(1)`, `serverTimestamp()` 등)을 받을 수 있으며 기본값과 정규화 transform을 적용할 수 있다.

### 권장 3-스키마 패턴

```ts
import { z } from 'zod';
import { defineModel } from '@blueheartsworkshop/typed-firestore-odm';
import { createModelSchemas, dateOrTimestampSchema, timestampSchema } from '@blueheartsworkshop/typed-firestore-odm/zod';

const userBase = z.object({
  email: z.string().email(),
  displayName: z.string().min(1),
  role: z.enum(['member', 'admin']),
  loginCount: z.number().int().nonnegative(),
});

const userGet = userBase.extend({
  id: z.string(),
  createdAt: timestampSchema(),
  updatedAt: timestampSchema(),
  lastLoginAt: timestampSchema().optional(),
  schemaVersion: z.number().int().default(1),
});

const userSet = userBase.extend({
  role: z.enum(['member', 'admin']).default('member'),
  loginCount: z.number().int().nonnegative().default(0),
  lastLoginAt: dateOrTimestampSchema().optional(),
  schemaVersion: z.literal(1).default(1),
});

export const User = defineModel({
  name: 'users',
  schemas: createModelSchemas({
    base: userBase,
    get: userGet,
    set: userSet,
  }),
});
```

> [!IMPORTANT]
> 모든 스키마 단계의 출력은 **일반 객체**(`isPlainObject(value) === true`)여야 한다. 원시값, 배열, `null`, 클래스 인스턴스를 반환하면 `TypeError: A Firestore document schema must return an object`가 발생한다.

> [!NOTE]
> `Model`은 각 단계의 동기 타입 가드 `User.isBase(value)`, `User.isGet(value)`, `User.isSet(value)`, `User.isCreate(value)`도 제공한다. `safeValidateSchema`는 동기 전용이므로 `~standard.validate()`가 Promise/thenable을 반환하는 비동기 스키마를 넘기면 `Error: Schema validation is asynchronous. Use safeValidateSchemaAsync`가 발생한다.
>
> 쓰기 시 정규화, 파생 필드(예: `emailLower`), `schemaVersion` 기록이 필요하면 `readFilters`와 함께 `writeFilters`를 사용한다. `create`에서는 `id` 제거 후 `create ?? set ?? base` 검증 전에 실행되고, `set`과 `update`에서는 보호 필드 제거를 우회하지 못하도록 `stripUpdateFields` 전에 실행된다.

---

### 읽기·생성·전체 쓰기 스키마 생성

YAML에서 `readOnly`는 `get`에만, `writeOnly`는 `create`와 `set`에, `createOnly`는 `get`과 `create`에 필드를 포함합니다. 정적 `createOnly` 경로는 `immutableFields`에 추가됩니다. 부분 쓰기에서도 `readOnly` 필드를 보호하려면 `immutable: true`를 추가하세요. 원시 읽기나 검증을 끈 읽기에서는 `writeOnly` 필드가 노출될 수 있습니다. [YAML 코드 생성](./yaml-codegen.ko.md) 참고.

### 원본 문서의 소프트 삭제

`softDelete: true`는 `deletedAt`을 사용합니다. 사용자 지정 최상위 필드를 쓰려면 `softDelete: { field: 'removedAt' }`으로 설정합니다. 생성과 전체 `set`은 마커의 기본값으로 `null`을 기록하고, 명시한 `null` 이외의 값은 유지합니다. `doc.softDelete()`는 `serverTimestamp()`를, `doc.restore()`는 `null`을 기록합니다. 두 메서드는 `Promise<void>`를 반환하며, 트랜잭션과 타입 지정 배치는 동기 메서드 `softDelete(doc)`, `restore(doc)`로 쓰기를 대기열에 추가합니다.

두 메서드는 쓰기 hook과 타임스탬프 처리를 포함한 업데이트 파이프라인을 사용합니다. 변경 경로 검증에서 마커에 쓰는 `null`과 서버 타임스탬프 센티널은 `unknownUpdatePath: 'error'`에서도 허용됩니다. 마커는 업데이트 제외 목록에 넣지 마세요. 검증된 읽기에서 마커를 반환하려면 `null`과 타임스탬프를 허용하는 필드를 get 스키마에 선언하세요. 마커가 없는 기존 문서를 지원하려면 선택 필드로 선언합니다.

일반 읽기와 쿼리는 두 상태를 모두 포함합니다. 상태별 조회에는 `collection.scopes.active()`(마커가 `null`)와 `collection.scopes.trashed()`(마커가 `null`과 다름)를 사용하세요. 기존 문서를 활성 쿼리에 포함하려면 누락된 마커를 `null`로 백필하세요. [정적 스코프](./yaml-codegen.ko.md) 참고.

---

## 2. Zod v4 vs Valibot 선택 기준

`typed-firestore-odm`의 런타임 의존성은 `@standard-schema/spec`뿐이다. Zod(`@blueheartsworkshop/typed-firestore-odm/zod`)는 선택적 peer dependency(`>=3.24.0 || >=4.0.0`)다.

| 기준 | Zod v4 (`@blueheartsworkshop/typed-firestore-odm/zod`) | Valibot (`valibot` v1+) |
| --- | --- | --- |
| 내장 ODM 헬퍼 | `timestampSchema()`, `dateOrTimestampSchema()`, `fieldValueSchema()`, `withFieldValueSchema()`, `createModelSchemas()` | `v.custom(isTimestampLike)`, `v.union(...)`으로 얇은 헬퍼 작성 |
| 클라이언트 번들 크기 | 상대적으로 큼(메서드 체이닝 API 특성) | 매우 작음(함수형 `v.pipe(...)` 트리 셰이킹 우수) |
| 서버 / Cloud Functions | 기본 선택지로 적합(번들 민감도 낮음) | 콜드 스타트 민감 런타임에서 유리 |
| 알 수 없는 key 처리 | `z.object()`는 기본 제거(유지하려면 `z.looseObject()` / `.passthrough()`) | `v.object()`는 기본 제거(유지하려면 `v.looseObject()`) |
| Transform 및 기본값 | `.transform()`, `.default()`, `.pipe()` | `v.transform()`, `v.optional(schema, defaultVal)`, `v.pipe()` |
| 이슈 형식 (`SchemaValidationError.issues`) | Standard Schema v1 `{ message, path }` 객체(path 세그먼트는 키 또는 인덱스) | Standard Schema v1 `{ message, path }` 객체(path 세그먼트는 `{ type, origin, key, ... }` 객체) |
| 권장 환경 | Admin SDK 백엔드, 기존 Zod 사용 모노레포 | 번들 예산이 엄격한 Web SDK 프론트엔드 |

### Valibot 동등 헬퍼 (Zod 의존성 0)

```ts
import * as v from 'valibot';
import {
  defineModel,
  isFieldValueSentinel,
  isTimestampLike,
  type FieldValueSentinel,
  type TimestampLike,
} from '@blueheartsworkshop/typed-firestore-odm';

const timestampSchema = () =>
  v.custom<TimestampLike>(isTimestampLike, 'Expected a Firestore Timestamp');

const dateOrTimestampSchema = () =>
  v.union([v.date(), timestampSchema()]);

const fieldValueSchema = () =>
  v.custom<FieldValueSentinel>(isFieldValueSentinel, 'Expected a FieldValue sentinel');

const withFieldValueSchema = <T extends v.GenericSchema>(schema: T) =>
  v.union([schema, fieldValueSchema()]);

const orderBase = v.object({
  totalCents: v.pipe(v.number(), v.integer(), v.minValue(0)),
  status: v.picklist(['pending', 'paid', 'cancelled']),
});

export const Order = defineModel({
  name: 'orders',
  schemas: {
    base: orderBase,
    get: v.object({
      ...orderBase.entries,
      id: v.string(),
      createdAt: timestampSchema(),
      updatedAt: timestampSchema(),
    }),
    set: v.object({
      totalCents: withFieldValueSchema(orderBase.entries.totalCents),
      status: v.optional(orderBase.entries.status, 'pending'),
      dueAt: v.optional(dateOrTimestampSchema()),
    }),
  },
});
```

> [!TIP]
> Valibot 전용 웹 번들에서는 `@blueheartsworkshop/typed-firestore-odm/zod`를 import하지 말라. 루트(`typed-firestore-odm`)와 `./zod`를 분리 유지해야 번들러가 클라이언트 청크에 Zod를 끌어오지 않는다.

---

## 3. `TimestampLike` vs `Date` 직렬화 규칙

### `TimestampLike` 구조 계약

`src/types/firestore.ts` 기준:

```ts
export interface TimestampLike {
  readonly seconds: number;
  readonly nanoseconds: number;
  toDate(): Date;
  toMillis(): number;
  isEqual?(other: TimestampLike): boolean;
}

export type DateLike = Date | TimestampLike;
```

`isTimestampLike(value)`는 `value`가 `null`이 아닌 객체이고 다음을 만족하면 `true`를 반환한다.
- `seconds`, `nanoseconds`가 `number`
- `toDate`, `toMillis`가 `function`
- `isEqual` 프로퍼티가 존재한다면 `function`

이 구조적 계약 덕분에 Admin `Timestamp`, Web `Timestamp`, `MemoryTimestamp` 모두 SDK import 없이 호환된다.

### 어댑터별 왕복(round-trip) 동작

| 어댑터 | `Date`로 쓴 값 | 다시 읽을 때 | `serverTimestamp()` 읽을 때 |
| --- | --- | --- | --- |
| Admin (`createAdminAdapter`) | Firestore Timestamp로 저장 | Admin `Timestamp` (`TimestampLike`) | Admin `Timestamp` |
| Web (`createWebAdapter`) | Firestore Timestamp로 저장 | Web `Timestamp` (`TimestampLike`) | Web `Timestamp` |
| Memory (`createMemoryAdapter`) | **`Date`**로 저장·반환 | **`Date`** (`TimestampLike` 아님!) | `MemoryTimestamp` (`TimestampLike`) |

> [!WARNING]
> **테스트 시 주의할 함정:** `createMemoryAdapter()`는 `Date`로 쓴 값을 그대로 `Date`로 돌려주지만, 실제 Firestore SDK는 `Timestamp`를 돌려준다.
> `get` 스키마가 `timestampSchema()`를 요구하는 필드에 `new Date()`를 쓰면 `MemoryAdapter` 단위 테스트가 **검증 실패**한다. 다음 중 하나를 선택한다.
> - `adapter.nowTimestamp()`로 쓰기(테스트에서는 `MemoryTimestamp`, 프로덕션에서는 SDK `Timestamp` 반환)
> - `dateOrTimestampSchema()`(`@blueheartsworkshop/typed-firestore-odm/zod`) 사용
> - `readFilter`에서 `Date`(또는 `TimestampLike`)로 일괄 정규화

### 권장 날짜 처리 규칙

1. **ODM 관리 타임스탬프(`createdAt`, `updatedAt`, `archivedAt`)**: 항상 `serverTimestamp()`로 기록되므로 `MemoryAdapter`에서도 `TimestampLike`로 돌아온다. `get`에서 `timestampSchema()`로 선언한다.
2. **애플리케이션 날짜 필드(`dueAt`, `publishedAt`, `expiresAt`)**:
   - `set`: `dateOrTimestampSchema()`(또는 `Date`만 쓸 경우 `z.date()`) 허용
   - `get`: `dateOrTimestampSchema()`를 사용하고 공용 헬퍼로 변환하거나, `readFilter`에서 일관된 타입으로 정규화한다.

```ts
import { isTimestampLike, type DateLike } from '@blueheartsworkshop/typed-firestore-odm';

export const toDate = (value: DateLike): Date =>
  isTimestampLike(value) ? value.toDate() : value;

export const toMillis = (value: DateLike): number =>
  isTimestampLike(value) ? value.toMillis() : value.getTime();
```

3. **`readFilters`에서 검증 전 `unknown` 값에 바로 `.toDate()` / `.toMillis()`를 호출하지 말라.** 레거시·손상 문서에는 ISO 문자열, epoch 숫자, `Date`가 들어 있을 수 있으므로 반드시 `isTimestampLike(value)`로 먼저 가드한다.

---

## 4. `undefined` vs `null` vs `deleteField()` 의미 비교

Firestore는 필드 부재, `null` 값, 거부되는 `undefined` 값을 명확히 구분한다.

| 값 | `create()` | `set(data)` (merge 아님) | `set(data, { merge: true })` | `update(data)` |
| --- | --- | --- | --- | --- |
| 프로퍼티 **생략** | 필드 없음 | 필드 없음(기존 값 삭제!) | 기존 필드 **유지** | 기존 필드 **유지** |
| `undefined` (own key 존재) | **Admin/Web:** `ignoreUndefinedProperties: true`가 아니면 SDK 거부. **Memory:** `undefined` 저장(오류 없음). Zod `.optional()`도 통과 가능! | `create()`와 동일 | **Admin/Web:** `ignoreUndefinedProperties: true`가 아니면 거부 | **Admin/Web:** `ignoreUndefinedProperties: true`가 아니면 거부 |
| `null` | Firestore `null`로 저장(`where(f, '==', null)` 가능) | Firestore `null`로 저장 | Firestore `null`로 덮어쓰기 | Firestore `null`로 덮어쓰기 |
| `deleteField()` | **신규 문서에는 부적절**(Firestore가 제거하므로 `create`에서 지양) | **실제 Firestore 비-merge `set`에서 불가**(키를 생략할 것) | 저장된 문서에서 해당 필드 **삭제** | 저장된 문서에서 해당 필드 **삭제** |

> [!CAUTION]
> 실제 Firestore SDK(`firebase-admin`, `firebase`)는 기본적으로 `undefined` 값을 거부하지만, `createMemoryAdapter()`는 거부하지 않는다.
> 선택 필드는 `field: undefined`로 할당하지 말고 키 자체를 생략하라(예: `...(bio !== undefined ? { bio } : {})`). 불가피하면 Firestore 초기화에서 `ignoreUndefinedProperties: true`를 설정한다.

### TypeScript 헬퍼 타입 (`src/types/firestore.ts`)

- `ModelCreateInput<M>` = `WithFieldValue<InferCreateInput<M['schemas']>>` 및 `ModelSetInput<M>` = `WithFieldValue<InferSetInput<M['schemas']>>` (`Date`/`TimestampLike` → `| ServerTimestampSentinel`, `number` → `| IncrementSentinel`, 배열 → `| ArrayUnionSentinel | ArrayRemoveSentinel`. `DeleteFieldSentinel`은 포함되지 **않음**)
- `ModelUpdateInput<M>` = `UpdateData<InferSetInput<M['schemas']>>` (`DotUpdateData` 별칭. `PartialWithFieldValue`에 엄격하게 타이핑된 중첩 dot-notation 키와 `DeleteFieldSentinel` 허용)

---

## 5. 필드 보호 및 중첩 맵 제거

`ConverterPipeline`은 **`set`(merge·비-merge 모두)**과 **`update`**에서 보호 필드를 제거한다. `create`에서는 `immutableFields`와 `ignoreAttributesAtUpdate`를 제거하지 않는다(항상 `id`만 제거하고 `timestamps.enabled !== false`이면 `createdAt`/`updatedAt`을 `serverTimestamp()`로 덮어쓴다).

### 설정 옵션

| 옵션 | 기본값 | 동작 |
| --- | --- | --- |
| `immutableFields` | `['id', 'createdAt']` | `set`과 `update`에서 조용히 제거. **옵션을 넘기면 기본값을 대체**하므로 계속 보호하려면 `'createdAt'`을 다시 포함한다. `'id'`는 항상 제거된다. |
| `ignoreAttributesAtUpdate` | `[]` | `set`·`update` 시 `immutableFields`와 동일하게 동작. `readFilters`가 붙인 파생/임시 필드(예: `['slug', 'displayLabel']`) 보호에 적합하다. |

### 정확한 제거 알고리즘 (`stripUpdateFields`)

```mermaid
flowchart TD
  A["stripUpdateFields(data)"] --> B{"excludedSet에 점 표기법 경로가 있는가?"}
  B -- 아니오 --> C["Fast path: 최상위 키만 스캔"]
  C --> D{"제외 대상 키가 있는가?"}
  D -- 아니오 --> E["원본 data 그대로 반환 (zero-copy)"]
  D -- 예 --> F["제외 키를 뺀 새 객체 복사"]
  B -- 예 --> G["재귀 경로: 점 경로(prefix) 추적"]
  G --> H{"isExcludedPath(path)?"}
  H -- 예 --> I["키 제거"]
  H -- 아니오 --> J{"일반 객체 AND !sentinel AND !TimestampLike AND nestedPrefixes.has(path)?"}
  J -- 아니오 --> K["값 그대로 유지 (재귀 안 함)"]
  J -- 예 --> L["하위 맵 재귀 처리"]
  L --> M{"원본이 비어 있지 않은데 제거 후 비었는가?"}
  M -- 예 --> N["부모 키 생략 ({} 덮어쓰기 방지)"]
  M -- 아니오 --> O["중첩 객체 유지"]
```

### 핵심 엣지 케이스

1. **dot-notation과 중첩 객체는 동일 경로로 판정:**
   `immutableFields: ['createdAt', 'profile.email']`일 때:
   - `{ 'profile.email': 'a@b.com' }` → **제거**
   - `{ 'profile.email.domain': 'b.com' }` → **제거**(`<name>.` 접두사 일치)
   - `{ 'profile.name': 'Ada' }` → **유지**
   - `{ profile: { email: 'a@b.com', name: 'Ada' } }` → `{ profile: { name: 'Ada' } }`
2. **제거 후 비게 된 중첩 맵 생략 규칙:**
   - `{ profile: { email: 'a@b.com' } }` → **`{}`** (`profile` 키 자체를 **생략**). 그대로 `{}`를 쓰면 Firestore가 `profile.name` 같은 형제 키까지 모두 덮어쓰기 때문이다.
   - `{ profile: {} }` (호출자가 *명시적으로* 빈 맵을 전달) → `{ profile: {} }`로 **유지**된다.
3. **값 객체는 재귀하지 않음:**
   - `FieldValueSentinel`(`increment`, `serverTimestamp`, `arrayUnion`, `arrayRemove`, `deleteField`), `TimestampLike`, `Date`, `Uint8Array`, 배열은 **원자적 값**으로 취급한다. JS에서 일반 객체처럼 보여도 내부로 진입하지 않는다.
4. **비-merge `set`은 `createdAt`을 지운다:**
   - `createdAt`이 쓰기 전에 제거되므로, 기존 문서에 `doc.set(fullData)`(merge 없음)를 호출하면 **`createdAt`이 삭제된다**(직접 넘기지 않은 `parentalId`도 삭제). 유지하려면 `update()` 또는 `set(..., { merge: true })`를 사용한다.
5. **비-merge `set`의 이중 제거:**
   - `toFirestoreSet`은 검증 *전에* 보호 필드를 제거해 호출자가 넘긴 `id`/`createdAt`이 검증을 망가뜨리지 않게 하고, 검증 *후에* 다시 제거해 스키마 `.default()`가 보호 필드를 재삽입하는 것도 막는다.

> [!NOTE]
> `mergeFields: [...]`를 쓰면 검증을 생략하고 보호 필드를 제거한다. 자동 타임스탬프가 켜져 있으면 ODM이 설정된 수정 타임스탬프 필드(기본값 `updatedAt`)를 `mergeFields`에 추가하므로 직접 나열할 필요가 없다.

---

## 6. `FieldValueSentinel` 검증 메커니즘

쓰기 검증(`create`, 비-merge `set`)에서 스키마가 `increment()`, `serverTimestamp()`, `arrayUnion()`, `arrayRemove()`, `deleteField()`를 직접 허용하지 않더라도 `ConverterPipeline`이 자동으로 처리한다.

### 두 가지 실행 경로 (`src/converters/pipeline.ts`의 `validateWrite`)

1. **Zero-copy fast path (`!containsSentinel(data)`)**:
   - `containsSentinel`이 일반 객체와 배열만 순회한다(`Date`, `Uint8Array`, `TimestampLike`는 내부 진입 안 함).
   - sentinel이 없으면 복사 없이 `safeValidateSchema(schema, data)`를 바로 호출한다.
2. **Sentinel 경로 (`containsSentinel(data) === true`)**:
   - `copyForValidation`으로 데이터를 깊은 복사하며 `path.length > 0` 위치의 모든 sentinel을 `{ path, value }`로 기록한다.
   - `safeValidateSchema(schema, copy)`를 실행한다.
     - **경우 A — 스키마가 sentinel을 허용**(`withFieldValueSchema()`, `fieldValueSchema()` 사용): `restoreSentinels(result.value, sentinels)`로 스키마 출력에 남아 있는 원래 경로에 sentinel을 복원하고 다른 필드의 transform/기본값은 모두 보존한다.
     - **경우 B — sentinel이 아닌 필드에서 검증 실패**: `issue.path`가 어떤 sentinel의 경로 이하(`isAtOrBelow`)에도 속하지 않으면 해당 이슈만 담아 즉시 `SchemaValidationError`를 던진다.
     - **경우 C — sentinel 경로에서만 검증 실패**: Standard Schema v1에는 부분 출력(partial output)이 없으므로 실패한 sentinel을 아래 순서의 플레이스홀더로 치환해 루프 재시도한다.

| Sentinel | 플레이스홀더 시도 순서 | 이유 |
| --- | --- | --- |
| `increment(operand)` | `[operand, 0]` | `z.number()` 통과, 음수·소수일 때 `nonnegative()`/`int()` 대응용 `0` 폴백 |
| `arrayUnion(...elements)` / `arrayRemove(...elements)` | `[copyOf(elements)]` | `z.array(z.string())` 같은 요소 타입 스키마 대응 |
| `serverTimestamp()` | `[{ seconds, nanoseconds, toDate(), toMillis() }, new Date(now)]` | `timestampSchema()` 우선, 그다음 `z.date()` |
| `deleteField()` | `[OMIT]` (부모 맵에서 키 생략, 배열 내부에서는 `undefined`) | `.optional()` 스키마 대응 |

   - 첫 번째로 성공한 재시도 결과에 `restoreSentinels(retry.value, sentinels)`를 적용해 실제 sentinel을 복원한다.
   - **소진 시:** 모든 플레이스홀더를 시도해도 여전히 실패하면(예: `z.number().min(10)`에 `increment(5)`, `z.array(z.string()).min(1)`에 빈 `arrayUnion()`), **`SchemaValidationError`를 던진다**. 검증되지 않은 입력은 기록하지 않는다. 이런 필드에는 `timestampSchema()`나 `withFieldValueSchema()`를 사용한다.
   - ODM 팩터리가 만든 객체만 sentinel로 인정한다. 이 객체에는 일반 JSON으로 위조할 수 없는 `Symbol.for('typed-firestore-odm.fieldValue')` 브랜드가 붙는다.

### 스키마 transform과의 상호작용 함정

| 함정 | 발생하는 일 | 해결책 |
| --- | --- | --- |
| 플레이스홀더 소진 | `validateWrite`가 `SchemaValidationError`를 던지며 아무것도 기록하지 않는다. | sentinel이 들어가는 필드를 `withFieldValueSchema(...)`로 감싸 1차 검증에서 바로 통과시킨다. |
| 루트 레벨의 크로스 필드 `.refine()` / `.superRefine()` | 이슈 경로가 `[]`라서 `nonSentinelIssues`로 분류되어 `SchemaValidationError`를 던진다. | 특정 필드 경로를 지정하거나 refinement 내부에서 `isFieldValueSentinel(val)`을 가드한다. |
| sentinel이 들어 있는 맵/배열의 구조적 transform | `restoreSentinel`은 *원본* `path`를 따라 결과에 sentinel을 재삽입한다. transform이 키 이름을 바꾸거나 키를 제거하면 sentinel은 버려지고(키를 다시 만들지 않는다), 배열을 필터링/재정렬하면 이전 인덱스에 복원된다. | sentinel을 포함하는 컨테이너의 키·인덱스를 유지하고, 구조적 변환은 쓰기 대신 읽기(`readFilters`)에서 수행한다. |
| `.min(1)` 등 제약이 붙은 배열의 `arrayUnion()` | 요소가 제약을 통과하면 transform이 유지되지만, 빈 `arrayUnion()`이 `.min(1)`에 실패하면 `SchemaValidationError`를 던진다. | `withFieldValueSchema()` 사용 또는 요소 타입 명시적 검증. |
| `create()` 내부의 `deleteField()` | 스키마가 있으면 검증 출력에서 해당 키가 빠진다. `create()`와 비-merge `set`에서 `deleteField()`는 의미가 없다. | `deleteField()`는 `update()` 또는 `set(..., { merge: true })`에서만 사용한다. |

---

## 6a. 변경 경로 부분 업데이트 검증 (`fieldSchemas`)

`update()`와 `set(data, { merge: true })` / `set(data, { mergeFields })`는 부분 데이터를 쓰므로 문서 전체 스키마를 실행할 수 없습니다. 점(dot) 경로를 Standard Schema 검증기에 매핑하는 `fieldSchemas`로 옵트인하면, 쓰기가 실제로 건드린 경로만 검증하며 건드리지 않은 필드는 읽지 않습니다.

```ts
const User = defineModel({
  name: 'users',
  schemas: { base: UserSchema },
  fieldSchemas: {
    email: z.string().email(),
    'profile.visits': z.number().int().min(0),
    'scores.*': z.number(),          // 와일드카드: 레코드/맵의 모든 키
  },
  unknownUpdatePath: 'error',        // 'allow'(기본) | 'strip' | 'error'
});

await users.doc('ada').update({ 'profile.visits': increment(1) }); // 센티널을 z.number()와 대조
await users.doc('ada').update({ 'profile.visits': 'x' });           // SchemaValidationError 발생
```

| 옵션 | 값 | 동작 |
| --- | --- | --- |
| `fieldSchemas` | `Record<string, StandardSchema>` | 옵트인. 키는 점 경로이며 `*`는 레코드의 임의 키 하나와 일치합니다. 부모 항목(`profile`)은 쓰기가 값 전체를 교체할 때 전체를 검증하고, 자식 항목(`profile.city`)은 쓰기가 병합될 때 개별 키를 검증·변환합니다. |
| `unknownUpdatePath` | `'allow'`(기본값) \| `'strip'` \| `'error'` | 검증기와 일치하지 않는 변경 경로를 통과시키거나 제거하거나 거부합니다. `fieldSchemas: {}`만 지정해도 정책이 활성화됩니다. `mergeFields`를 쓰면 `'strip'`이 마스크에 지정된 경로를 유지합니다. |

세부 규칙:

- **`FieldValue` 센티널**(`increment`, `serverTimestamp`, `arrayUnion`, `arrayRemove`, `deleteField`)은 `update()`와 merge `set()` 모두에서 그대로 유지되며, 대상 스키마와의 호환성만 검사합니다(예: `z.string()` 필드의 `increment()`는 거부). 일치하는 항목이 없는 경로의 센티널은 `unknownUpdatePath`를 따릅니다.
- **`deleteField()`**는 키를 제거하므로 삭제된 키의 "필수" 이슈는 무시됩니다. 남은 형제 키는 자식 스키마로 계속 검증·변환되며, 부모 스키마가 이미 검증한 형제 키가 알 수 없는 경로로 거부되는 일은 없습니다.
- `fieldSchemas`의 **변환**(`trim()`, 기본값, 강제 변환)은 입력 값을 대체합니다.
- **빈 맵**(`{ profile: {} }`)은 건드린 자식이 없으므로 전체 값으로 검증하거나 `unknownUpdatePath`를 따릅니다.
- `validateOnWrite: false`면 이 검증도 꺼집니다.
- `timestamps`, `immutableFields`, `ignoreAttributesAtUpdate` 필드는 이 단계 전에 제거되어 알 수 없는 경로로 취급되지 않습니다.

> [!WARNING]
> **검증 없는 `update()`와 읽기 측 `{ validate: false }`를 함께 쓰면 손상이 숨겨질 수 있습니다.** `fieldSchemas`가 없으면 `update({ 'profile.visits': increment(1) })`는 검증되지 않으며, Firestore는 기존 값이 숫자가 아니면(레거시 `'42'`) 오류 없이 피연산자 `1`로 덮어씁니다. 이후 `get({ validate: false })`(또는 기본적으로 검증하지 않는 `select()`)로 읽으면 손상된 문서가 아무 오류 없이 통과합니다. `fieldSchemas`(또는 YAML `validateOnUpdate`)를 설정해 잘못된 쓰기를 경계에서 거부하세요. 초기화를 감지하는 회귀 테스트는 [테스트](./testing.md)를 참고하세요.

### 색인·규칙·픽스처 출력

스키마 필드에서 배포용 설정과 테스트 데이터도 생성할 수 있습니다. 단일 필드 색인을 제외하려면 `index: false`, `date` 또는 `timestamp` 필드에 TTL을 적용하려면 `ttl: true`를 설정합니다. CLI의 `--indexes`는 이 설정을 `fieldOverrides`에 기록합니다. `--rules`의 `generateFirestoreRules`는 저장 형태 검증과 모델의 접근 조건을 결합합니다. `--fixtures`의 `generateFixtures`는 get과 create 단계의 팩토리를 각각 생성합니다. [YAML 코드 생성](./yaml-codegen.ko.md)과 [테스팅](./testing.ko.md) 참고.

---

## 7. 무중단 스키마 진화 및 마이그레이션

Firestore는 스키마리스이므로 배포 중 구버전과 신버전 문서가 공존한다. 다음 두 전략을 조합한다.

1. **읽기 시 지연 마이그레이션(Lazy migration)**: `schemaVersion` + `readFilters`로 배포 즉시 무중단 호환성 확보.
2. **배치 백필 마이그레이션(Batch backfill)**: `stream()` + `bulkUpdate()`로 저장 데이터를 일괄 갱신해 신규 필드 쿼리·인덱스 활성화.

### 선언형 마이그레이션

`schemaVersion`에 양의 정수를 설정하면 생성과 전체 `set`에 기록합니다. `versionField`는 저장할 필드 이름이며 기본값은 `schemaVersion`입니다. 변환 읽기는 `validate: false`일 때도 읽기 필터, transform, hook, 검증보다 먼저 대기 중인 `migrations`를 적용합니다. 원시 읽기는 저장된 버전과 필드를 반환합니다. 쿼리에서 새 필드를 사용하려면 백필로 변경 사항을 저장하세요.

```ts
import { defineModel } from '@blueheartsworkshop/typed-firestore-odm';
import { z } from 'zod';

const profileSchema = z.object({
  displayName: z.string(),
  visits: z.number().int(),
});

const Profile = defineModel({
  name: 'profiles',
  schemas: {
    base: profileSchema,
    get: profileSchema.extend({ schemaVersion: z.number().int() }),
  },
  schemaVersion: 2,
  migrations: [{
    toVersion: 2,
    ops: [
      { op: 'rename', from: 'name', to: 'displayName' },
      { op: 'coerce', field: 'visits', to: 'int' },
      { op: 'default', field: 'visits', value: 0 },
      { op: 'drop', field: 'legacyFlag' },
    ],
  }],
});
```

| 연산 | 속성 | 동작 |
| --- | --- | --- |
| `rename` | `from`, `to` | 원본이 존재하고 대상이 없거나 `undefined`이면 값을 이동합니다. |
| `copy` | `from`, `to` | 같은 조건에서 값을 복사합니다. |
| `default` | `field`, `value` | 없거나 `undefined`인 값을 채웁니다. |
| `coerce` | `field`, `to` | 가능하면 `number`, `int`, `string`, `boolean`, `date`로 변환합니다. 변환에 실패하면 기존 값을 유지합니다. |
| `drop` | `field` | 존재하는 필드를 제거합니다. |

`field`, `from`, `to`는 중첩 맵의 점 경로를 지원합니다. 각 단계에는 `toVersion`과 순서대로 적용할 `ops` 목록이 필요합니다. 코어의 `applyMigrations(data, options)`는 복사본에 대상 버전 오름차순으로 단계를 적용합니다. 버전이 없거나 `null`이면 1부터 시작하며, 유효하지 않은 다른 값은 `RangeError`를 발생시킵니다. `schemaVersion`을 지정하면 해당 버전까지 적용하고 결과에 버전을 기록합니다. 이미 더 높은 버전의 문서는 기존 버전과 필드를 유지합니다. 대상 버전을 생략하면 대기 중인 단계를 모두 적용하고 버전 필드는 그대로 둡니다. `Model.extend()`는 마이그레이션 목록을 병합하고 중복 대상 버전을 거부합니다.

### 패턴 A: 지연 마이그레이션 (v1 → v2 → v3)

버전 구분자 없이 데이터를 무조건 변형하지 말라. 순수하고 멱등한 `readFilters`를 구버전에서 신버전 순으로 체이닝해 최신 `get` 스키마 검증 전에 변환한다.

```ts
import { z } from 'zod';
import { defineModel } from '@blueheartsworkshop/typed-firestore-odm';
import { timestampSchema } from '@blueheartsworkshop/typed-firestore-odm/zod';

// 현재 v3 형태:
// - v1: { name: string, active: boolean }
// - v2: name -> { firstName, lastName } 분리
// - v3: active: boolean -> status: 'active' | 'suspended' 교체
const profileBase = z.object({
  schemaVersion: z.literal(3),
  firstName: z.string().min(1),
  lastName: z.string(),
  status: z.enum(['active', 'suspended']),
});

const profileGet = profileBase.extend({
  id: z.string(),
  createdAt: timestampSchema(),
  updatedAt: timestampSchema(),
});

const profileSet = profileBase.extend({
  schemaVersion: z.literal(3).default(3),
});

function migrateV1ToV2(data: Record<string, unknown>): Record<string, unknown> {
  const version = typeof data.schemaVersion === 'number' ? data.schemaVersion : 1;
  if (version >= 2) return data;

  const fullName = typeof data.name === 'string' ? data.name.trim() : '';
  const [firstName = 'Unknown', ...rest] = fullName.split(/\s+/);
  const { name: _oldName, ...withoutName } = data;

  return {
    ...withoutName,
    firstName,
    lastName: rest.join(' '),
    schemaVersion: 2,
  };
}

function migrateV2ToV3(data: Record<string, unknown>): Record<string, unknown> {
  const version = typeof data.schemaVersion === 'number' ? data.schemaVersion : 1;
  if (version >= 3) return data;

  const { active, ...withoutActive } = data;
  return {
    ...withoutActive,
    status: active === false ? 'suspended' : 'active',
    schemaVersion: 3,
  };
}

export const Profile = defineModel({
  name: 'profiles',
  schemas: {
    base: profileBase,
    get: profileGet,
    set: profileSet,
  },
  readFilters: [migrateV1ToV2, migrateV2ToV3],
});
```

#### 지연 마이그레이션 운영 규칙
- **각 단계는 멱등해야 한다** (`if (version >= N) return data`).
- **읽기 측을 먼저 배포**한 뒤 쓰기 측이 v3 문서를 생성하도록 한다(또는 과도기 동안 하위 호환 필드 병행 기록).
- **백필이 끝나기 전까지 v3 전용 필드로 쿼리하지 말라** (`where('status', '==', 'active')`는 해당 필드가 없는 문서를 결과에서 제외한다).

### 패턴 B: 배치 백필 마이그레이션 (`stream()` + `bulkUpdate()`)

손상 문서 하나가 전체 스캔을 멈추지 않도록 `{ validate: false }`(또는 `getRaw()`)로 순회하고, 폐기된 키는 `bulkUpdate()`와 `deleteField()`로 제거한다.

```ts
import { deleteField, type FirestoreAdapter } from '@blueheartsworkshop/typed-firestore-odm';
import { Profile } from './models';

export async function backfillProfilesToV3(
  adapter: FirestoreAdapter,
  options: { dryRun?: boolean; chunkSize?: number; concurrency?: number } = {},
) {
  const { dryRun = true, chunkSize = 250, concurrency = 2 } = options;
  const profiles = Profile.collection(adapter);

  const pending: { id: string; data: Record<string, unknown> }[] = [];
  const failures: { id: string; reason: string }[] = [];
  let scanned = 0;
  let migrated = 0;

  // 단일 손상 문서가 커서를 중단시키지 않도록 검증 없이 순회한다.
  let cursor: readonly unknown[] | undefined;
  while (true) {
    const page = await profiles
      .query()
      .orderBy('__name__', 'asc')
      .paginate({ pageSize: 200, cursor, validate: false });

    for (const doc of page.items) {
      scanned++;
      const raw = doc as Record<string, unknown>;
      const version = typeof raw.schemaVersion === 'number' ? raw.schemaVersion : 1;
      if (version >= 3) continue;

      try {
        const id = String(raw.id);
        const v2 = version < 2
          ? {
              firstName: typeof raw.name === 'string' && raw.name.trim()
                ? raw.name.trim().split(/\s+/)[0]!
                : 'Unknown',
              lastName: typeof raw.name === 'string'
                ? raw.name.trim().split(/\s+/).slice(1).join(' ')
                : '',
            }
          : {};
        const v3 = {
          status: raw.active === false ? 'suspended' : 'active',
        };

        pending.push({
          id,
          data: {
            ...v2,
            ...v3,
            schemaVersion: 3,
            name: deleteField(),
            active: deleteField(),
          },
        });
      } catch (error) {
        failures.push({ id: String(raw.id ?? 'unknown'), reason: String(error) });
      }

      if (pending.length >= chunkSize) {
        if (!dryRun) {
          await profiles.bulkUpdate(pending, { chunkSize, concurrency });
        }
        migrated += pending.length;
        pending.length = 0;
      }
    }

    if (!page.hasMore || page.nextCursor === undefined) break;
    cursor = page.nextCursor;
  }

  if (pending.length > 0) {
    if (!dryRun) {
      await profiles.bulkUpdate(pending, { chunkSize, concurrency });
    }
    migrated += pending.length;
  }

  return { scanned, migrated, failures, dryRun };
}
```

#### `stream()` + `bulkUpdate()` 단순 백필

`deleteField()` 없이 필드 추가/덮어쓰기만 필요하고 `readFilters`가 이미 목표 형태를 만들어 준다면 `stream()`으로 더 간결하게 작성할 수 있다.

```ts
const batch: { id: string; data: { status: 'active' | 'suspended'; schemaVersion: 3 } }[] = [];
for await (const profile of profiles.stream({ pageSize: 200 })) {
  batch.push({
    id: profile.id,
    data: { status: profile.status, schemaVersion: 3 },
  });
  if (batch.length >= 250) {
    await profiles.bulkUpdate(batch, { chunkSize: 250, concurrency: 2 });
    batch.length = 0;
  }
}
if (batch.length > 0) {
  await profiles.bulkUpdate(batch, { chunkSize: 250, concurrency: 2 });
}
```

> [!WARNING]
> **청크 간 비원자성:** `bulkUpdate()`는 청크(`1..500`) 단위로만 원자적 배치를 커밋하며, 컬렉션 전체를 단일 트랜잭션으로 묶지 않는다. 부분 실패 후 안전하게 재실행할 수 있도록 마이그레이션은 반드시 `schemaVersion`으로 멱등하게 작성한다.

> [!IMPORTANT]
> **검증 실패 문서가 있으면 `stream()`이 중단된다.** 복구·백필 실행 중 `validate: true`로 `stream()`을 돌리면 첫 손상 문서에서 `SchemaValidationError`를 던지고 멈추므로 `{ validate: false }` 또는 `getRaw()`를 사용한다.

### 배포 및 롤백 절차

1. **T0 (준비):** `readFilters`(v1 → v2 → v3)와 신규 `get` 스키마를 추가한다. 구버전 인스턴스가 남아 있다면 `set`은 하위 호환(또는 이중 기록)을 유지한다.
2. **T1 (읽기 배포):** 새 버전을 배포하고 로그에서 `SchemaValidationError` 급증이 없는지 확인한다.
3. **T2 (드라이런 백필):** `dryRun: true`로 실행해 `scanned`, `migrated`, `failures`를 점검한다.
4. **T3 (실제 백필):** `dryRun: false`, `chunkSize: 200–500`, 낮은 `concurrency`(`1–4`)로 실행해 쓰기 경합을 피한다.
5. **T4 (검증):** `schemaVersion < 3` 문서 수를 카운트하고 기본 검증으로 샘플 `get()`을 수행한다.
6. **T5 (정리):** 쿼리를 v3 필드로 전환하고, 레거시 문서가 0건임이 확정된 뒤 다음 릴리스에서 구버전 `readFilters`를 제거한다.

---

## 8. 스키마 설계 사전 점검 체크리스트

신규·수정 모델을 배포하기 전에 아래 항목을 확인한다.

- [ ] **스키마 분리 완료:** `get`은 `id`, `createdAt`, `updatedAt`(중첩 문서면 `parentalId`)을 선언하고, `set`은 `id`/`createdAt`을 필수로 요구하지 않는다.
- [ ] **타임스탬프 일관성:** ODM 타임스탬프는 `get`에서 `timestampSchema()`를 쓰고, 앱 날짜는 `dateOrTimestampSchema()`를 쓰거나 `readFilters`에서 정규화한다(`MemoryAdapter`와 실제 Firestore 일치).
- [ ] **`undefined` 쓰기 금지:** 선택 필드는 `undefined`를 할당하지 않고 키를 생략한다. 의도적 빈 값은 `.nullable()`과 `null`을 쓴다.
- [ ] **보호 필드 유지:** `immutableFields`를 커스터마이즈할 때 `'createdAt'` 보호가 필요하면 반드시 목록에 다시 포함한다.
- [ ] **기존 문서에 `doc.set(data)` 오용 금지:** 문서 전체 교체(기존 `createdAt` 및 미전달 `parentalId` 삭제)가 의도된 경우가 아니면 `update()` 또는 `set(..., { merge: true })`를 쓴다.
- [ ] **sentinel 검증 안전성:** 다른 필드의 `.transform()`/`.default()`가 항상 실행되어야 하면 sentinel 대상 필드를 `withFieldValueSchema()`로 감싼다.
- [ ] **구조적 transform 금지:** `FieldValue` sentinel이 포함될 수 있는 객체·배열의 키 이름/인덱스를 바꾸는 transform을 쓰지 않는다.
- [ ] **일반 객체 출력:** 스키마 루트 출력은 항상 일반 객체다(배열·원시값·클래스 금지).
- [ ] **동기 검증 보장:** 스키마에 `async` refinement가 없다(`safeValidateSchema`가 Promise에서 예외를 던짐).
- [ ] **Valibot 번들 오염 방지:** Valibot 전용 프론트엔드는 `@blueheartsworkshop/typed-firestore-odm/zod`를 import하지 않는다.
- [ ] **진화 대비:** 문서에 `schemaVersion`이 있으며 모든 `readFilters` 단계가 순수하고 멱등하다.
- [ ] **손상 문서 복구 경로:** 감사·복구 스크립트는 `getRaw()` 또는 `{ validate: false }`를 사용한다.

### 자주 발생하는 안티패턴

| 안티패턴 | 결과 | 해결책 |
| --- | --- | --- |
| 필수 `id: z.string()`이 있는 단일 `base` 스키마 | 쓰기 검증 전 `id`가 제거되어 모든 `create()` 및 비-merge `set()` 실패 | `base`/`get`/`set` 분리 |
| `get` 스키마에 `z.date()` 사용 | 실제 Firestore에서 실패(`Timestamp`는 `instanceof Date`가 아님) | `timestampSchema()`, `dateOrTimestampSchema()`, 또는 `readFilter` 사용 |
| `'createdAt'`을 빼고 `immutableFields: ['email']` 지정 | `update()` / `set()`에서 `'createdAt'` 보호 해제 | `immutableFields: ['createdAt', 'email']` |
| `create`/`update`에서 `{ nickname: undefined }` 전달 | `MemoryAdapter` 테스트 통과, Admin/Web SDK 런타임 에러 | 키 생략 또는 `null` / `deleteField()` 사용 |
| 비동기 Zod `.refine(async ...)` | `Schema validation is asynchronous. Use safeValidateSchemaAsync` 예외 | 쓰기 전 서비스 코드/트랜잭션에서 비동기 검증 |
| `update()`가 `set` 스키마로 검증된다고 가정 | 잘못된 데이터가 저장되고 이후 `get()`에서 `SchemaValidationError` 발생 | 외부 입력을 `update()` 전 명시적으로 검증 |
| `collection.select('name').get({ validate: true })` | 생략된 필수 필드마다 `SchemaValidationError` 발생 | `validate` 생략(`select()` 사용 시 기본 `false`) 또는 `getRaw()` 사용 |
