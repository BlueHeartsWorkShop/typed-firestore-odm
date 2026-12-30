[English](./schemas-and-migrations.md)

# 스키마 및 마이그레이션 운영 매뉴얼

이 매뉴얼은 I/O 경계별 문서 형태를 정의하고 이전 버전과 새 버전의 문서가 공존하는 동안 변경을 배포하는 방법을 다룹니다. 예제는 v0.6.0 기준입니다.

[컨버터](./converters.ko.md) · [쿼리 및 성능](./queries-and-performance.ko.md) · [YAML 코드 생성](./yaml-codegen.ko.md)

<ManualDiagram variant="schema-evolution" locale="ko" />

## 1. 스키마 분리 (`base` vs `get` vs `set` vs `create`)

`schemas`에는 `base`가 필요하며, 별도로 지정하지 않은 단계에서 기본 스키마로 사용됩니다. 호출자가 전달하는 데이터와 변환된 문서의 형태가 다르면 스키마를 분리합니다.

### `ConverterPipeline`의 스키마 선택 규칙

| 작업 | 검증 스키마 | 검증 시점 |
| --- | --- | --- |
| 변환 읽기 | `get ?? base` | 마이그레이션, ID 주입, 읽기 필터, 필드 변환, 읽기 훅 이후. |
| 생성 | `create ?? set ?? base` | 쓰기 필터, 필드 변환, `beforeCreate` 이후이며 관리 메타데이터를 추가하기 전. |
| 전체 set | `set ?? base` | 쓰기 필터, 보호 필드 제거, 필드 변환, `beforeSet`, 재제거 이후. 메타데이터를 추가하기 전에 스키마 출력에서도 보호 필드를 제거합니다. |
| Update 또는 merge set | 설정된 경우 `fieldSchemas` | 필터, 변환, 쓰기 훅, 보호 필드 제거를 거친 뒤 남은 변경 경로를 검증합니다. |
| 원시 읽기 | 없음 | 어댑터 스냅샷 데이터를 그대로 반환합니다. |

`fromFirestoreGet`은 설정된 경우 `applyMigrations` 실행 → `injectId: false`가 아니면 스냅샷 ID를 `id`로 주입 → 배열 순서대로 `readFilters` 실행 → 값이 존재하고 `undefined`가 아닌 필드에 `transforms[field].read` 적용 → `hooks.afterRead` 실행 → 검증이 활성화된 경우 `schemas.get ?? schemas.base`로 `validateSchema` 호출 순서로 동작합니다. 검증 출력에서 주입된 ID가 빠지면 복원합니다. 읽기에 명시한 `validate`가 기본 활성화된 `validateOnGet`보다 우선합니다. `validateOnWrite`도 기본으로 활성화됩니다.

### 왜 분리해야 하는가

쓰기 스키마는 사용자 입력에 기본값을 넣거나 정규화할 수 있습니다. 읽기 스키마는 주입된 ID나 저장된 타임스탬프처럼 변환 뒤에 사용할 수 있는 필드를 필수로 지정할 수 있습니다. 전체 문서 스키마의 출력은 일반 객체여야 합니다. 출력 형태가 잘못되면 `TypeError`가 발생하고, Standard Schema 검증 이슈는 `SchemaValidationError`로 전달됩니다. 파이프라인은 동기 검증을 사용합니다.

### 권장 3-스키마 패턴

공통 필드는 `base`, 읽기 메타데이터는 `get`, 쓰기 기본값은 `set`에 둡니다. 이 예제에서 생성에는 `set`이 적용됩니다. 생성 입력에 별도 계약이 필요하면 `create`를 추가합니다.

```ts
import { defineModel } from '@blueheartsworkshop/typed-firestore-odm';
import { timestampSchema } from '@blueheartsworkshop/typed-firestore-odm/zod';
import { z } from 'zod';

const base = z.object({
  displayName: z.string().min(1),
  visits: z.number().int().nonnegative(),
});

const User = defineModel({
  name: 'users',
  schemas: {
    base,
    get: base.extend({
      id: z.string(),
      createdAt: timestampSchema(),
      updatedAt: timestampSchema(),
    }),
    set: base.extend({ visits: base.shape.visits.default(0) }),
  },
});
```

### 읽기·생성·전체 쓰기 스키마 생성

YAML의 `readOnly`는 생성·전체 쓰기 스키마에서 필드를 제외합니다. `writeOnly`는 읽기 스키마에서 제외하며, `createOnly`는 전체 쓰기 스키마에서 제외하고 정적 경로를 불변 보호 대상에 추가합니다. 필드 제외는 해당 스키마 경계에 적용됩니다. 원시 읽기나 검증을 건너뛴 읽기에는 쓰기 전용 필드가 남을 수 있습니다. [필드 접근 수식어](./yaml-codegen.ko.md#필드-접근-수식어)

### 원본 문서의 소프트 삭제

`softDelete: true`는 `deletedAt`을 사용하고 `softDelete: { field: 'removedAt' }`은 마커 이름을 바꿉니다. 생성과 전체 set의 기본 마커 값은 `null`입니다. `doc.softDelete()`와 `doc.restore()`는 `Promise<void>`를 반환하며, 업데이트 파이프라인에서 각각 `serverTimestamp()`와 `null`을 기록합니다. 마커를 업데이트 제외 필드에 넣지 마세요.

::: warning 마커가 없는 이전 문서
기본 쿼리는 마커가 `null`인 문서만 조회합니다. 이전 문서까지 포함하려면 명시적인 `null`을 백필하세요. 단건 읽기와 `getMany()`는 마커가 없는 문서를 활성 상태로 봅니다. 두 형태가 공존하는 동안 읽기 스키마에는 선택적이며 `null`을 허용하는 타임스탬프 필드를 사용하세요.
:::

[소프트 삭제 쿼리 동작](./queries-and-performance.ko.md#정적-스코프와-소프트-삭제-쿼리)

## 2. Zod v4 vs Valibot 선택 기준

두 라이브러리 모두 Standard Schema v1 검증기를 제공합니다. 코어는 두 검증기를 직접 받으며, 선택적 ODM `/zod` 엔트리포인트는 Zod 전용 헬퍼를 제공합니다. 애플리케이션에서 이미 쓰는 스키마 라이브러리를 기준으로 선택하고 실제 빌드에서 번들 크기를 측정하세요.

### Valibot 동등 헬퍼 (Zod 의존성 0)

Valibot 사용자 정의 검증기에서 패키지가 내보내는 구조적 타입 가드를 사용할 수 있습니다.

```ts
import { isTimestampLike, type TimestampLike } from '@blueheartsworkshop/typed-firestore-odm';
import * as v from 'valibot';

const timestamp = v.custom<TimestampLike>(isTimestampLike);
const dateOrTimestamp = v.union([v.date(), timestamp]);
```

## 3. `TimestampLike` vs `Date` 직렬화 규칙

밀리초 정밀도로 충분한 애플리케이션 입력 경계에는 `Date`를 사용하세요. 호출자가 어댑터의 타임스탬프나 나노초 값을 필요로 하면 변환 읽기에 `TimestampLike`를 사용하세요.

### `TimestampLike` 구조 계약

`isTimestampLike(value)`는 숫자 `seconds`와 `nanoseconds`, 호출 가능한 `toDate`와 `toMillis`, 그리고 `isEqual`이 존재할 경우 호출 가능 여부를 확인합니다. 숫자 필드만 담은 JSON 객체는 이 가드를 통과하지 못합니다.

### 어댑터별 왕복(round-trip) 동작

| 어댑터 | 저장된 타임스탬프의 읽기 형태 | 쓰기 경계 |
| --- | --- | --- |
| Admin | Admin SDK 타임스탬프 | ODM이 센티널을 인코딩하고 값 직렬화는 SDK에 맡깁니다. |
| Web | Web SDK 타임스탬프 | ODM이 센티널을 인코딩하고 값 직렬화는 SDK에 맡깁니다. |
| Memory | 서버 타임스탬프와 복제한 timestamp-like 값은 `MemoryTimestamp` | 입력한 `Date`는 `Date`로 복제됩니다. 형태가 중요하면 SDK 어댑터에서도 실제 직렬화를 검증하세요. |

### 권장 날짜 처리 규칙

저장된 타임스탬프에는 `timestampSchema()`, 두 표현을 모두 받는 입력 경계에는 `dateOrTimestampSchema()`를 사용하세요. 화면에 표시할 때는 명시적으로 `Date`로 변환합니다. 페이지 커서는 초와 나노초를 보존하고 디코딩할 때 SDK 타입으로 복원하세요. [커서 직렬화](./queries-and-performance.ko.md#정확한-경계값-동작-및-직렬화)

## 4. `undefined` vs `null` vs `deleteField()` 의미 비교

| 입력 | 쓰기에서의 의미 |
| --- | --- |
| 필드 생략 | 부분 쓰기에서는 기존 값을 유지합니다. 전체 교체에서는 스키마 출력이나 관리 메타데이터가 추가하지 않는 한 사라집니다. |
| `undefined` | 변환 후 SDK의 직렬화 설정을 따릅니다. Memory는 기본으로 `invalid-argument`를 반환합니다. `ignoreUndefinedProperties: true`는 객체 속성을 생략하지만 배열의 undefined 원소는 여전히 거부합니다. |
| `null` | 저장되는 값입니다. 해당 필드의 검증이 활성화되면 검증기가 허용해야 합니다. |
| `deleteField()` | Update 또는 merge set에서 필드 삭제를 요청합니다. 스키마 검증을 통과해도 어댑터의 쓰기 규칙이 적용됩니다. |

### TypeScript 헬퍼 타입 (`src/types/firestore.ts`)

`UpdateData<T>`는 내보내는 `DotUpdateData<T>` 별칭입니다. TypeScript는 컴파일 시점에 필드 경로와 호환되는 센티널 타입을 확인합니다. 런타임 부분 검증은 `fieldSchemas`로 별도 설정합니다.

## 5. 필드 보호 및 중첩 맵 제거

업데이트가 변경할 수 있는 경로를 정의하고, 불변 경로 변경 시도를 어떻게 처리할지 선택하세요.

### 설정 옵션

| 옵션 | 기본값과 효과 |
| --- | --- |
| `immutableFields` | 타임스탬프가 활성화되면 설정된 생성 시각 필드(보통 `createdAt`), 비활성화되면 `[]`입니다. 배열을 지정하면 기본값을 대체합니다. |
| `ignoreAttributesAtUpdate` | 기본값은 `[]`입니다. 제거 대상에 경로를 추가합니다. |
| `injectId` | 기본값은 `true`입니다. 주입된 `id`는 set과 update 페이로드에서 제외됩니다. |
| `onImmutableUpdate` | 기본값은 `'strip'`입니다. `'error'`는 update 파이프라인에서 불변 경로, 하위 경로, 상위 값 교체를 `TypeError`로 거부합니다. Set에서는 제거 동작이 적용됩니다. |

### 정확한 제거 알고리즘 (`stripUpdateFields`)

제외 집합은 정확히 일치하는 경로와 하위 경로를 찾아냅니다. Set은 점 표기 제외 경로의 상위 일반 맵으로 내려가 필드를 제거하고, 제거 때문에 빈 맵이 된 상위 키를 생략할 수 있습니다. 배열, 날짜, 타임스탬프, 센티널은 단일 값으로 처리합니다. Update에서 맵 값은 통째로 교체되므로 제외 경로의 상위 키는 빈 맵을 전달해도 제거됩니다.

<ManualDiagram variant="strip-algorithm" locale="ko" />

### 핵심 엣지 케이스

`immutableFields: ['profile.email']`을 설정한 경우의 결과입니다.

| 입력 또는 작업 | 결과 |
| --- | --- |
| `update({ profile: { city: 'Seoul' } })` | 기본 모드는 `profile`을 생략합니다. 오류 모드는 상위 경로를 `TypeError`로 거부합니다. |
| `update({ 'profile.city': 'Seoul' })` | 허용된 최하위 필드만 업데이트합니다. |
| `set({ profile: { email: 'a@example.com', city: 'Seoul' } }, { merge: true })` | `profile.email`을 제거하고 `profile.city`를 병합합니다. |
| `update({ prefs: { theme: 'light' }, 'prefs.theme': 'dark' })` | 제거 후 두 키가 남으면 `assertNoPathConflicts`에서 `TypeError`가 발생합니다. |

::: warning 전체 교체
전체 set은 저장된 문서를 교체합니다. 전송 데이터에서 보호 필드를 제거하면 저장돼 있던 값도 새 문서에 포함되지 않습니다. 저장된 형제 필드를 유지하려면 허용된 최하위 경로를 업데이트하거나 merge를 사용하세요.
:::

Update는 필터 실행 전 보호 필드를 제거한 입력에서 경로 충돌을 검사합니다. 쓰기 필터 → 필드 변환 전 보호 적용 → 쓰기 변환 → `beforeUpdate` → 최종 보호 및 처리기가 설정된 경우 충돌 재검사 → 변경 경로 검증 → 타임스탬프 추가 순서로 실행합니다. 오류 모드에서는 필터 이전의 불변 경로와 처리기가 새로 추가한 불변 경로도 거부합니다.

## 6. `FieldValueSentinel` 검증 메커니즘

센티널은 서버 연산을 나타냅니다. 검증은 대상 필드 스키마와의 호환성을 확인할 수 있습니다. 예를 들어 `increment()`의 피연산자를 검증해도 저장된 카운터의 타입이나 연산 후 값은 알 수 없습니다.

### 두 가지 실행 경로 (`src/converters/sentinels.ts`의 `validateWrite`)

파이프라인은 전체 문서 검증을 `src/converters/sentinels.ts`의 `validateWrite`에 위임합니다. 센티널이 없으면 원래 입력을 직접 검증합니다. 센티널이 있으면 위치를 기록하고 복사본을 검증하며, 이슈가 센티널 경로에 한정되면 대표값으로 재시도할 수 있습니다. 성공한 출력의 남아 있는 위치에는 실제 센티널을 복원합니다. 해결되지 않은 검증 이슈는 `SchemaValidationError`가 됩니다.

### 스키마 transform과의 상호작용 함정

센티널이 든 컨테이너에 스키마 변환을 적용할 때는 키와 배열 위치를 유지하세요. 복원은 원래 경로를 기준으로 합니다. `/zod`의 `withFieldValueSchema(schema)`는 일반 필드 스키마에 ODM 센티널을 명시적으로 허용합니다. 삭제를 사용할 수 있는 쓰기 형태 등은 어댑터가 계속 검사합니다.

## 6a. 변경 경로 부분 업데이트 검증 (`fieldSchemas`)

| 설정 | 동작 |
| --- | --- |
| `fieldSchemas` | 점 표기 경로를 검증기에 연결합니다. `*`는 한 세그먼트에 대응하며 더 구체적인 패턴이 우선합니다. 검증기는 쓰기에 남은 값을 정규화할 수 있습니다. |
| `unknownUpdatePath` | 기본값은 `'allow'`입니다. `'strip'`은 미등록 변경 경로를 제거하고 `'error'`는 `SchemaValidationError`로 보고합니다. 빈 `fieldSchemas`를 명시해도 정책이 활성화됩니다. `mergeFields`를 명시하면 `'strip'`은 마스크에 있는 미등록 경로를 허용합니다. |
| `validateOnWrite: false` | 변경 경로 및 전체 문서 스키마 검증을 생략합니다. 보호 필드 및 업데이트 충돌 검사는 계속 수행합니다. |

변경 경로 검증은 페이로드에 적용되며 문서를 조회하지 않습니다. 변환된 값을 검증하고 센티널 호환성을 확인합니다. 필드를 삭제할 때는 해당 키의 필수 여부 검사를 건너뛰며, 남은 형제 필드는 계속 검증할 수 있습니다.

### 색인·규칙·픽스처 출력

YAML 코드 생성에서는 `validateOnUpdate`로 변경 경로 검증기를 생성할 수 있습니다. CLI의 `--indexes`, `--rules`, `--fixtures`는 인덱스 구성, Security Rules, 픽스처를 각각 출력합니다. 각 산출물은 적용되는 경계가 다르므로 배포나 테스트에 사용하기 전에 검토하세요. [YAML 코드 생성](./yaml-codegen.ko.md)

## 7. 무중단 스키마 진화 및 마이그레이션

배포 중 여러 저장 버전을 읽을 수 있도록 변환 읽기를 사용하세요. Firestore 쿼리를 이름이 바뀌었거나 새로 인덱싱한 필드로 전환하기 전에 최신 형태를 Firestore에 저장하세요.

### 선언형 마이그레이션

`schemaVersion`은 양의 정수이며 생성과 전체 set에 기록됩니다. `versionField`의 기본값은 `schemaVersion`입니다. `applyMigrations(data, options)`는 `toVersion` 오름차순으로 단계를 실행하며, 각 단계의 `ops`는 배열 순서대로 적용합니다. 저장 버전보다 새로운 단계만 실행하며, 대상 버전이 설정돼 있으면 그 단계까지 적용하고 결과에 대상 버전을 기록합니다. 대상 버전이 없으면 남은 단계를 모두 적용하고 버전 표시는 변경하지 않습니다.

| 연산 | 키 | 효과 |
| --- | --- | --- |
| `rename` | `from`, `to` | 원본 값이 존재하고 대상이 없거나 undefined일 때 이동합니다. |
| `copy` | `from`, `to` | 같은 조건에서 값을 복사합니다. |
| `default` | `field`, `value` | 값이 없거나 undefined일 때 기본값을 넣습니다. |
| `coerce` | `field`, `to` | `'number'`, `'int'`, `'string'`, `'boolean'`, `'date'` 변환을 시도하고 실패하면 원본을 유지합니다. |
| `drop` | `field` | 있는 경로를 삭제합니다. |

중첩 맵에는 점 표기 경로를 사용할 수 있습니다. 버전 필드가 없거나 undefined이면 v1로 해석합니다. 명시적 `null`을 포함해 양의 정수가 아닌 값에는 `RangeError`가 발생합니다. 단계 대상 버전이 중복되면 `RangeError`, 연산 정의가 잘못되면 `TypeError`가 발생합니다.

| `onFutureVersion` | 저장 버전이 대상보다 높은 경우의 변환 읽기 |
| --- | --- |
| `'passthrough'` (기본값) | 마이그레이션을 건너뛰고 변환을 이어갑니다. 검증이 활성화되면 지원되는 스키마 구조에서 알려진 필드를 검증하고 결과에 미래 필드와 저장 버전을 보존합니다. |
| `'readonly'` | 같은 호환 동작을 수행하고 반환 데이터를 깊게 동결합니다. |
| `'error'` | 필터와 검증 전에 `RangeError`를 던집니다. |

### 패턴 A: 지연 마이그레이션 (v1 → v2 → v3)

이 모델은 v1의 `fullName`을 v3의 `displayName`으로 읽고, `visits`가 없는 문서에 기본값을 넣습니다. 생성과 전체 set은 검증 후 v3를 기록합니다.

```ts
import { defineModel } from '@blueheartsworkshop/typed-firestore-odm';
import { z } from 'zod';

const profile = z.object({
  displayName: z.string(),
  visits: z.number().int().nonnegative(),
  schemaVersion: z.number().int().positive().optional(),
});

const Profile = defineModel({
  name: 'profiles',
  schemas: {
    base: profile,
    get: profile.extend({ schemaVersion: z.literal(3) }),
  },
  schemaVersion: 3,
  migrations: [
    { toVersion: 2, ops: [{ op: 'rename', from: 'fullName', to: 'displayName' }] },
    { toVersion: 3, ops: [{ op: 'default', field: 'visits', value: 0 }] },
  ],
});
```

#### 지연 마이그레이션 운영 규칙

- 변환 읽기는 `validate: false`에서도 마이그레이션을 적용합니다. `getRaw()`에서 실제 저장 필드와 버전을 확인할 수 있습니다.
- 읽기 필터가 받는 데이터는 마이그레이션이 끝난 상태입니다. 버전 전환은 `migrations`에 두고 필터는 읽기 정규화에 사용하세요.
- 버전 필드가 없거나 잘못됐거나 대상보다 높은 경우까지 각 저장 버전의 대표 문서를 검증하세요.

### 패턴 B: 배치 백필 마이그레이션 (`stream()` + `bulkUpdate()`)

백필은 새 필드와 버전 마커를 Firestore에 기록합니다. 쓰기로 순회 순서가 달라지지 않도록 문서 키 순서로 읽고, 원시 읽기로 실제 v3 문서와 메모리에서만 v3로 변환된 문서를 구별하세요. 체크포인트는 마이그레이션 대상 문서 밖에 저장하고, 모아 둔 쓰기가 성공한 뒤에만 갱신하세요.

::: warning 동시 쓰기
순회와 후속 벌크 쓰기는 별개 작업입니다. 그 사이에 다른 쓰기 작업이 대상 필드를 바꿀 수 있으면 트랜잭션 안에서 원시 상태를 다시 읽어 패치를 계산하거나 쓰기 시간을 조정하세요. 조건 없는 벌크 업데이트는 더 최근 값을 덮어쓸 수 있습니다.
:::

#### `stream()` + `bulkUpdate()` 단순 백필

다음 예제는 위의 `Profile` 모델, Memory 어댑터, 단일 쓰기 작업을 사용합니다. 마이그레이션한 필드만 쓰고 이전 필드의 제거는 후속 배포로 미룹니다. `bulkUpdate`에는 크기가 제한된 버퍼를 전달하고, `stream`은 한 페이지씩 결과를 가져옵니다.

```ts
import { createMemoryAdapter } from '@blueheartsworkshop/typed-firestore-odm/memory';

const adapter = createMemoryAdapter();
await adapter.createDocument('profiles/ada', { fullName: 'Ada' });
const profiles = Profile.collection(adapter);
let pending: Parameters<typeof profiles.bulkUpdate>[0][number][] = [];

for await (const item of profiles.stream({ pageSize: 100 })) {
  const stored = await profiles.doc(item.id).getRaw();
  if (!stored || (typeof stored.schemaVersion === 'number' && stored.schemaVersion >= 3)) continue;

  pending.push({
    id: item.id,
    data: { displayName: item.displayName, visits: item.visits, schemaVersion: 3 },
  });

  if (pending.length === 100) {
    await profiles.bulkUpdate(pending);
    pending = [];
  }
}
if (pending.length > 0) await profiles.bulkUpdate(pending);
```

### 배포 및 롤백 절차

1. 두 형태를 처리할 수 있는 읽기 코드를 배포하고 롤백 요구사항에 맞는 미래 버전 정책을 확인합니다.
2. 새 쓰기 코드를 배포합니다. 이전 읽기 코드가 운영 중이라면 해당 코드에 필요한 필드를 계속 유지합니다.
3. 제한된 배치로 백필하고 저장된 버전과 필드를 검증합니다. 새 쿼리에 필요한 인덱스가 준비될 때까지 기다립니다.
4. 쿼리를 전환합니다. 롤백 기간이 끝난 뒤 이전 필드를 삭제합니다.

## 8. 스키마 설계 사전 점검 체크리스트

- [ ] `get`, `set`, `create`의 실제 입력 형태와 스키마를 맞추고 변환 출력을 확인합니다.
- [ ] 불변 경로, 상위 맵 교체, 겹치는 업데이트 키를 테스트합니다.
- [ ] 대상 어댑터에서 검증기 및 저장 값과 센티널의 상호작용을 테스트합니다.
- [ ] 프로덕션 쿼리를 전환하기 전에 원시 저장 버전과 필요한 인덱스를 확인합니다.

### 자주 발생하는 안티패턴

| 안티패턴 | 결과 |
| --- | --- |
| 지연 마이그레이션에서만 추가한 필드로 쿼리 | Firestore는 컨버터를 실행하기 전에 저장된 문서로 쿼리를 평가합니다. |
| 자식 하나를 바꾸려고 보호된 맵을 교체 | 부모가 제거되거나 오류가 발생할 수 있습니다. 허용된 최하위 경로를 점 표기로 쓰세요. |
| 일부 청크가 커밋된 뒤 벌크 쓰기 전체 재시도 | 이미 커밋된 부수 효과가 다시 발생할 수 있습니다. 청크 결과를 대조하고 검증한 체크포인트부터 재시도하세요. |
