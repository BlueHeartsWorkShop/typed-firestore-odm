[English](./converters.md)

# 컨버터

![ConverterPipeline 읽기/쓰기 모드](./images/converter-pipeline-ko.svg)

모델을 통한 모든 읽기와 쓰기는 모델의 `ConverterPipeline`을 거친다. 관련 문서: [아키텍처](./architecture.ko.md) · [API 레퍼런스](./api.ko.md)

## 모드

`ConverterMode`의 값은 `raw`, `get`, `create`, `set`, `update`, `archive` 여섯 가지다. restore는 일곱 번째 모드가 아니라 별도 메서드 `toFirestoreRestore`다(context에는 `mode: 'create'`를 받는다).

| 모드 | 메서드 | 스키마 | 제거 | 추가 |
| --- | --- | --- | --- | --- |
| `raw` | `fromFirestoreRaw` | — | — | — |
| `get` | `fromFirestoreGet` | `get ?? base` | 스키마가 제거하는 것 | `id` (`injectId !== false`) |
| `create` | `toFirestoreCreate` | `create ?? set ?? base` | `id` (`injectId !== false`) | `createdAt`, `updatedAt`, `parentalId` |
| `set` | `toFirestoreSet` | `set ?? base`(merge 아닐 때만) | 보호 필드 | `updatedAt` |
| `update` | `toFirestoreUpdate` | 검증 안 함 | 보호 필드 | `updatedAt` |
| `archive` | `toFirestoreArchive` | 검증 안 함 | `id` (`injectId !== false`) | `archivedAt`, `updatedAt` |
| restore | `toFirestoreRestore` | 검증 안 함 | `id` (`injectId !== false`), `archivedAt` | `updatedAt` |

"보호 필드"는 `id`, `immutableFields`, `ignoreAttributesAtUpdate`를 말한다.

### `raw`

저장된 데이터를 그대로 반환한다. `getRaw()`가 사용한다.

### `get`

1. 데이터를 복사하고 `id`에 문서 ID를 넣는다. 저장된 `id`는 덮어쓴다(`injectId: false`면 생략).
2. `readFilters`를 순서대로 실행한다.
3. `get ?? base`로 검증한다(`validateOnGet: false` 또는 호출별 `{ validate: false }`면 생략).

결과는 스키마의 **출력**이므로 다음 두 가지에 주의한다.

- 알 수 없는 key를 제거하는 스키마 라이브러리(Zod의 `z.object`가 그렇다)는 `get` 스키마에 선언하지 않은 `id`, 타임스탬프, `parentalId`를 제거한다.
- 저장된 날짜는 SDK `Timestamp` 객체로 돌아오며 `z.date()`는 이를 거부한다. `get` 스키마에서 `timestampSchema()`나 `dateOrTimestampSchema()`로 선언하거나 read filter에서 변환한다.

스키마는 일반 객체를 반환해야 하며, 아니면 `TypeError`가 발생한다.

### `create`

1. ID 주입이 켜져 있으면 입력에서 `id`를 제거한다. `injectId: false`이면 사용자가 전달한 `id`도 일반 필드처럼 필터와 스키마를 거친다.
2. `writeFilters`를 순서대로 실행한다(`id` 제거 후, 검증 전).
3. `create ?? set ?? base`로 검증하고 스키마 출력을 사용한다(transform과 기본값이 적용된다).
4. `createdAt`과 `updatedAt`에 `serverTimestamp()`를 넣는다. 직접 넘긴 값은 덮어쓴다.
5. 중첩 문서에는 필터된 입력과 검증 출력 어느 쪽에도 없을 때 `parentalId`를 추가한다.

### `set`

보호 필드 제거를 우회할 수 없도록 `stripUpdateFields` **전에** `writeFilters`를 순서대로 실행한다. merge가 아닌 `set`은 이후 보호 필드를 제거하고, `set ?? base`로 검증한 뒤, 다시 제거하고, `updatedAt`을 추가한다.

`merge: true`나 `mergeFields`를 쓰면 검증을 생략한다. 입력 타입은 sentinel을 허용하는 중첩 부분 타입 `ModelMergeSetInput<M>`이다. 데이터는 중첩 객체로 전달하고, 점으로 구분한 경로는 `mergeFields` 마스크에 넣는다.

> [!WARNING]
> merge가 아닌 `set`은 문서를 교체하며, `createdAt`은 기본 보호 필드다. 기존 문서를 이렇게 덮어쓰면 **`createdAt`이 사라진다**(직접 넘기지 않은 `parentalId`도 사라진다). 유지하려면 `update`나 merge `set`을 사용한다.

보호 필드는 검증 전에 제거되므로, `id`나 `createdAt`을 *필수*로 요구하는 `set` 스키마는 merge가 아닌 `set`을 거부한다.

`mergeFields`를 쓰면 마스크에 포함된 경로만 기록한다. 자동 타임스탬프가 켜져 있으면 ODM이 설정된 수정 타임스탬프 필드(기본값 `updatedAt`)를 마스크에 추가한다.

### `update`

보호 필드 제거를 우회할 수 없도록 `stripUpdateFields` **전에** `writeFilters`를 순서대로 실행한 뒤, 보호 필드를 제거하고 `updatedAt`을 추가한다. **검증하지 않으므로**, 이후 `get()`이 거부할 데이터도 저장할 수 있다.

### `archive`

저장된 데이터를 복사하고 ID 주입이 켜져 있으면 `id`를 제거한 뒤 `archivedAt`과 `updatedAt`을 넣는다. `createdAt`, `parentalId`를 포함한 다른 필드는 모두 유지한다.

### `restore`

`archivedAt`을 제거하고, ID 주입이 켜져 있으면 `id`도 제거한 뒤 `updatedAt`을 넣는다. `createdAt`은 보존한다. 다시 검증하지 않고 `parentalId`를 다시 계산하지도 않으므로, 다른 부모 아래로 복원하면 이전 값이 남는다.

## Read filter

```ts
type ReadFilter = (data: Record<string, unknown>, context: ReadContext) => Record<string, unknown>;

interface ReadContext {
  readonly id: string;
  readonly path: string;
  readonly parentId?: string | undefined;
}
```

filter는 체이닝된다. 각 filter는 이전 filter의 결과를 받는다. 검증 **전에** 실행되므로 `get` 스키마는 filter를 거친 뒤의 형태를 기술해야 한다.

```ts
import { z } from 'zod';
import { defineModel } from '@blueheartsworkshop/typed-firestore-odm';

const Post = defineModel({
  name: 'posts',
  schemas: {
    base: z.object({ title: z.string() }),
    get: z.object({ id: z.string(), title: z.string(), authorId: z.string().optional(), slug: z.string() }),
  },
  readFilters: [
    (data, { parentId }) => ({ ...data, authorId: parentId }),
    data => ({ ...data, slug: String(data.title).toLowerCase().replaceAll(' ', '-') }),
  ],
});
```

## Write filter

```ts
type WriteFilter = (data: Record<string, unknown>, context: WriteContext) => Record<string, unknown>;

interface WriteContext {
  readonly id?: string | undefined;
  readonly path?: string | undefined;
  readonly parentId?: string | undefined;
  readonly mode: Exclude<ConverterMode, 'raw' | 'get'>;
}
```

write filter는 `create`, `set`, `update`에서 순서대로 체이닝된다. `archive`와 `restore`에서는 실행되지 않는다.

- `create`: `id` 제거 **후**, `validateWrite`(`schemas.create ?? schemas.set ?? schemas.base`) **전**에 실행된다.
- `set`(merge 및 비-merge 모두): 필터가 보호 필드를 우회하지 못하도록 `stripUpdateFields` **전**에 실행된다.
- `update`: 필터가 보호 필드를 우회하지 못하도록 `stripUpdateFields` **전**에 실행된다.

```ts
const User = defineModel({
  name: 'users',
  schemas: { base: userSchema },
  writeFilters: [
    (data, { mode }) => ({
      ...data,
      ...(typeof data.email === 'string' ? { emailLower: data.email.toLowerCase() } : {}),
      ...(mode === 'create' ? { schemaVersion: 1 } : {}),
    }),
  ],
});
```

## 필드 보호

`immutableFields`(기본값 `['id', 'createdAt']`)와 `ignoreAttributesAtUpdate`(기본값 `[]`)는 똑같이 동작한다. 일치하는 key를 `set`과 `update` 데이터에서 조용히 제거한다. `create`에는 영향이 없다.

- **`immutableFields`를 넘기면 기본값을 대체한다.** `createdAt`을 계속 보호하려면 `'createdAt'`을 다시 적는다. `id`는 항상 제거한다.
- 필드의 점 경로가 보호 이름과 **같거나** `<name>.`으로 **시작하면** 제거한다. dot-notation key(`'profile.email'`)로 쓰든 일반 객체로 중첩(`{ profile: { email } }`)하든 경로는 같다.
- 일반 객체 내부만 확인한다. 배열, `Date`, `Uint8Array`, 타임스탬프, `FieldValue` sentinel은 값으로 취급해 들어가지 않는다.
- 제거한 결과 비게 된 부모 객체는 `{}`로 기록되지 않도록 함께 생략한다. 직접 넘긴 빈 객체는 유지한다.
- **핫패스 참고:** 보호 필드에 점 표기법이 없으면 `stripUpdateFields`는 최상위 key만 확인하며, 제외할 key가 없으면 입력 객체를 복사 없이 그대로 반환한다.

`immutableFields: ['createdAt', 'profile.email']`일 때:

| `update` 입력 | 제거 여부 |
| --- | --- |
| `{ 'profile.email': 'x' }` | 제거 |
| `{ 'profile.email.domain': 'x' }` | 제거 |
| `{ 'profile.name': 'x' }` | 유지 |
| `{ profile: { email: 'x', name: 'Ada' } }` | `email`만 제거 |
| `{ profile: { email: 'x' } }` | 제거 — 비게 된 `profile`도 생략 |

`'profile'`을 보호하면 `profile`과 모든 `profile.*` key를 제거한다. 이 기능은 클라이언트 편의 장치이지 보안 경계가 아니다. 불변성은 Firestore Security Rules로 강제한다.

> [!WARNING]
> 제거는 payload를 바꿀 뿐, Firestore의 쓰기 방식은 바꾸지 않는다. 중첩 객체를 넘긴 `update()`는 **해당 map 전체를 교체**하므로 `update({ profile: { name: 'Ada' } })`는 저장된 `profile.email`도 삭제한다. 유지하려면 dot-notation key(`'profile.name'`)나 merge `set`을 사용한다. merge가 아닌 `set`은 문서 전체를 교체한다.

## 타임스탬프

```ts
defineModel({
  name: 'articles',
  schemas,
  timestamps: {
    enabled: true,                 // default
    createdAtField: 'created',     // default 'createdAt'
    updatedAtField: 'modified',    // default 'updatedAt'
    archivedAtField: 'removed',    // default 'archivedAt'
  },
  immutableFields: ['id', 'created'],
});
```

- 이름을 바꾼 `createdAtField`는 자동으로 보호되지 **않는다**. 위 예처럼 `immutableFields`에 추가한다.
- `enabled: false`면 세 타임스탬프를 모두 추가하지 않는다. restore는 여전히 `archivedAtField`를 제거한다.
- 이름을 바꿔도 `ModelArchivedData` 타입의 아카이브 필드는 항상 `archivedAt`이다.

## `parentalIdField`

기본값은 `'parentalId'`다. 문자열을 지정하면 이름이 바뀌고 `false`면 비활성화된다. `create`에서만, 부모가 있는 문서에만, 입력과 스키마 출력 어느 쪽에도 없을 때만 기록한다. 검증 후에 추가하므로 `set` 스키마에 선언할 필요가 없다.

## FieldValue sentinel과 검증

sentinel 팩터리는 반환 객체를 동결하고 `Symbol.for("typed-firestore-odm.fieldValue")`로 브랜딩한다. 일반 JSON에는 이 심벌 키를 담을 수 없으므로 `__odmFieldValue` 문자열이 일치해도 일반 데이터로 처리한다.

`number`를 기대하는 스키마는 `increment(1)`을 거부한다. 그래서 `create`와 merge가 아닌 `set`에서 파이프라인은 먼저 `containsSentinel`로 sentinel 존재 여부를 확인하고, 일반 객체는 깊은 복사 없이 곧바로 검증한다. sentinel이 포함된 경우에는 다음과 같이 처리한다.

1. 입력을 복사하면서 각 sentinel을 일반 객체 복사본으로 바꾸고 경로를 기록한다.
2. 복사본을 검증한다. **성공하면** 원래 sentinel을 스키마 출력에 다시 넣는다.
3. **실패했고** sentinel 경로 밖의 issue가 있으면 `SchemaValidationError`를 던진다.
4. 모든 issue가 sentinel 경로나 그 하위에 있으면, 거부된 sentinel을 placeholder로 바꿔 다시 검증한다.

   | Sentinel | Placeholder |
   | --- | --- |
   | `increment(n)` | `n`, 실패하면 `0` |
   | `arrayUnion(...items)`, `arrayRemove(...items)` | `[...items]` |
   | `serverTimestamp()` | timestamp 형태의 객체, 실패하면 `Date` |
   | `deleteField()` | 해당 key를 제외 |

   성공하면 스키마 출력에 남아 있는 경로에만 원래 sentinel을 복원한다. 다른 필드의 transform, 기본값, coercion이 유지되며 스키마가 제거한 알 수 없는 키는 복원되지 않는다.
5. 어떤 placeholder도 스키마를 통과하지 못하면 `SchemaValidationError`를 던진다.

> [!IMPORTANT]
> placeholder는 Firestore에 저장될 값이 아니므로, sentinel의 결과값에는 스키마 제약이 강제되지 않는다.

`z.instanceof(Timestamp)`나 배열·숫자의 `.min()`처럼 제약이 엄격한 필드에서 sentinel을 쓰려면 타임스탬프 형태의 placeholder를 받는 `timestampSchema()`나 sentinel을 명시적으로 허용하는 `withFieldValueSchema()`를 사용한다. 읽기 스키마를 엄격하게 유지하려면 이 정의를 `schemas.create`나 `schemas.set`에 둔다.

```ts
import { z } from 'zod';
import { withFieldValueSchema } from '@blueheartsworkshop/typed-firestore-odm/zod';

const schema = z.object({
  name: z.string().trim(),
  seenAt: withFieldValueSchema(z.date()),
});
```

`update`와 merge 쓰기는 검증을 생략하므로 sentinel이 그대로 adapter에 전달된다. 파이프라인이 추가하는 타임스탬프는 검증 후에 붙으므로 쓰기를 위해 스키마에 선언할 필요가 없다.
