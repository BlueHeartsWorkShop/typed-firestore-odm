[English](./converters.md)

# 컨버터

<GuideDiagram variant="converter-pipeline" locale="ko" />

모델을 통한 모든 읽기와 쓰기는 반드시 해당 모델의 `ConverterPipeline`을 거친다. 파이프라인은 Firestore 스냅샷과 애플리케이션 모델 사이에서 데이터 형식을 맞추며 스키마 검증, 필드 보호, 타임스탬프, 필터, 변환을 적용한다.

관련 문서 — [아키텍처](./architecture.ko.md) · [API 레퍼런스](./api.ko.md)

## 6가지 모드

`ConverterMode`의 값은 `raw`, `get`, `create`, `set`, `update`, `archive` 여섯 가지다. 문서 복원(`restore`)은 별도 메서드인 `toFirestoreRestore`로 처리한다. 이 메서드는 실행 컨텍스트에서 `mode: 'create'`를 전달받으며 `RestoreOptions`를 받는다.

| 모드 | 메서드 | 스키마 | 제거하는 필드 | 추가하는 필드 |
| --- | --- | --- | --- | --- |
| `raw` | `fromFirestoreRaw` | — | — | — |
| `get` | `fromFirestoreGet` | `get ?? base` | 스키마가 제거하는 필드 | `id` (`injectId !== false`) |
| `create` | `toFirestoreCreate` | `create ?? set ?? base` | `id` (`injectId !== false`) | `createdAt`, `updatedAt`, `parentalId` |
| `set` | `toFirestoreSet` | `set ?? base` (병합하지 않을 때만) | 보호 필드 | `updatedAt` |
| `update` | `toFirestoreUpdate` | 변경 경로 검증 (`fieldSchemas`) | 보호 필드 | `updatedAt` |
| `archive` | `toFirestoreArchive` | 검증하지 않음 | `id` (`injectId !== false`) | `archivedAt`, `updatedAt` |
| 복원 | `toFirestoreRestore` | 선택 사항 (`options.validate ? (set ?? base) : none`) | `id` (`injectId !== false`), `archivedAt` | `updatedAt`, 기존 `createdAt` / `parentalId` 유지 |

보호 필드에는 ID 주입이 활성화된 경우의 `id`와 `immutableFields`, `ignoreAttributesAtUpdate`에 지정된 필드가 포함된다.

---

### `raw`

데이터베이스에 저장된 데이터를 그대로 반환한다. ID 주입, 읽기 필터, 변환, 마이그레이션을 모두 생략한다. `getRaw()`가 이 모드를 사용한다.

---

### `get`

Firestore에서 문서를 읽어 애플리케이션 모델 형식으로 변환한다.

1. **마이그레이션** — 스키마 버전이나 마이그레이션이 설정되어 있으면 `applyMigrations`를 호출해 필요한 마이그레이션을 메모리에서 실행한다.
2. **ID 주입** — 문서에 `id`를 주입한다(`injectId: false`이면 생략).
3. **읽기 필터** — `readFilters`를 순서대로 실행한다.
4. **필드 변환** — 값이 있는 각 설정 필드에 `transforms[field].read`를 적용한다.
5. **라이프사이클 훅** — `hooks.afterRead`를 실행한다.
6. **검증** — 스키마가 있고 검증이 활성화되어 있으면 `schemas.get ?? schemas.base`로 `validateSchema`를 호출한다. 호출 시 `{ validate: false }`를 전달하면 검증을 생략한다. 호출 옵션에서 `validate`를 생략하면 `validateOnGet` 설정을 따른다.

::: info 스키마 출력과 SDK 타임스탬프
검증 결과로 스키마의 출력을 사용하므로 다음 사항에 유의한다.

- Zod의 `z.object`처럼 선언되지 않은 키를 제거하는 객체 스키마는 스키마에 명시하지 않은 타임스탬프와 `parentalId`를 제거한다. ID 주입이 활성화되어 있으면 스키마 출력에서 빠진 `id`를 파이프라인이 복원한다.
- 저장된 날짜는 SDK의 `Timestamp` 객체로 반환되며 `z.date()`는 이 객체를 허용하지 않는다. `get` 스키마에서 `timestampSchema()` 또는 `dateOrTimestampSchema()`로 선언하거나 읽기 필터에서 변환한다.
- 스키마는 일반 객체를 반환해야 한다. 다른 값을 반환하면 `TypeError`가 발생한다.
:::

---

### `create`

Firestore에 삽입할 새 문서를 준비한다.

1. **ID 제거** — ID 주입이 활성화되어 있으면(`injectId !== false`) 입력에서 `id`를 제거한다. `injectId: false`이면 호출자가 전달한 `id`도 쓰기 필터와 스키마 검증을 거친다.
2. **쓰기 필터, 변환, 훅** — `writeFilters`를 순서대로 실행한 뒤 `transforms[field].write`와 `hooks.beforeCreate`를 실행한다.
3. **검증** — `create ?? set ?? base`로 검증한 뒤 변환과 기본값이 적용된 스키마 출력을 사용한다.
4. **타임스탬프와 부모 ID** — `createdAt`과 `updatedAt`을 `serverTimestamp()`로 덮어쓴다. 중첩 문서의 경우 필터를 거친 입력과 검증 결과 양쪽에 `parentalId`가 없으면 이 필드를 주입한다.

---

### `set`

문서를 쓰거나 교체한다.

- **쓰기 필터와 필드 보호** — `writeFilters`를 실행하고 보호 필드를 제거한 뒤 `transforms[field].write`와 `hooks.beforeSet`을 실행한다. 훅이 끝나면 보호 필드를 다시 제거한다.
- **병합하지 않는 `set`** — `set ?? base`로 검증한 뒤 스키마 출력에서도 보호 필드를 제거한다. 그런 다음 타임스탬프, 소프트 삭제, 버전 설정을 적용한다.
- **병합 쓰기(`merge: true` 또는 `mergeFields`)** — `mergeFields`에서 보호 경로를 제외하고, `fieldSchemas`가 설정되어 있으면 변경 경로를 검증한다. 쓰기 데이터 타입은 sentinel을 허용하는 중첩 부분 입력 타입인 `ModelMergeSetInput<M>`이다.

::: warning 덮어쓸 때의 `createdAt`
병합하지 않는 `set`은 문서 전체를 교체한다. `createdAt`은 기본 보호 필드이므로 이 방식으로 기존 문서를 덮어쓰면 **기존 `createdAt`이 사라진다**. `parentalId`도 직접 전달하지 않으면 사라진다. 두 필드를 보존하려면 `update()` 또는 병합 `set`을 사용한다.
:::

---

### `update`

문서의 일부를 업데이트한다.

1. **입력 검사** — `onImmutableUpdate: 'error'`이면 불변 경로가 포함된 입력을 거부한다. 보호 필드를 제외한 입력에 `assertNoPathConflicts`를 실행한다.
2. **쓰기 필터, 필드 보호, 변환, 훅** — `writeFilters`를 실행하고 `'error'` 모드에서 불변 경로를 다시 검사한 뒤 `immutableFields`와 `ignoreAttributesAtUpdate`에 해당하는 경로를 제거한다. 이어서 `transforms[field].write`와 `hooks.beforeUpdate`를 실행한다.
3. **최종 필드 보호** — 쓰기 필터·변환·훅을 실행한 경우 `'error'` 모드에서 불변 경로를 다시 검사한다. 보호 필드를 다시 제거하고, 쓰기 필터·변환·훅을 실행한 경우 경로 충돌도 다시 검사한다.
4. **변경 경로 검증과 타임스탬프** — `fieldSchemas`가 설정되어 있으면 변경 경로를 검증하고, 자동 타임스탬프가 활성화되어 있으면 `updatedAt`을 추가한다.

---

### `archive`와 `restore`

- **`archive`** — 저장된 데이터를 복사하고 주입된 `id`를 제거한 뒤 `serverTimestamp()`로 `archivedAt`과 `updatedAt`을 설정한다. `createdAt`과 `parentalId`는 보존한다.
- **`restore`** — `archivedAt`과 주입된 `id`를 제거하고 `updatedAt`을 추가한다. `createdAt`은 보존하며, 옵션에 따라 마이그레이션(`options.migrate`) 또는 검증(`options.validate`)을 수행한다.

---

## 읽기 필터

```ts
type ReadFilter = (data: Record<string, unknown>, context: ReadContext) => Record<string, unknown>;

interface ReadContext {
  readonly id: string;
  readonly path: string;
  readonly parentId?: string | undefined;
}
```

읽기 필터는 순서대로 연결되며 각 필터는 직전 필터의 결과를 받는다. 읽기 필터는 검증 **전에** 실행되므로 `get` 스키마는 필터를 모두 거친 데이터 형식과 일치해야 한다.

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

---

## 쓰기 필터와 라이프사이클 훅

```ts
type WriteFilter = (data: Record<string, unknown>, context: WriteContext) => Record<string, unknown>;

interface WriteContext {
  readonly id?: string | undefined;
  readonly path?: string | undefined;
  readonly parentId?: string | undefined;
  readonly mode: Exclude<ConverterMode, 'raw' | 'get'>;
}
```

쓰기 필터는 `create`, `set`, `update`에서 순서대로 실행된다. `archive`와 `restore`에서는 실행되지 않는다. 라이프사이클 훅(`beforeCreate`, `beforeSet`, `beforeUpdate`, `afterRead`)은 파이프라인에서 각각 정해진 시점에 실행된다.

`transforms`는 필드별 맵(`Record<fieldName, { read?, write? }>`)이다. 각 필드에 `transforms[field].read`와 `transforms[field].write` 콜백을 각각 정의할 수 있다.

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

---

## 필드 보호와 `immutableFields`

`immutableFields`(기본값 `['id', 'createdAt']`)와 `ignoreAttributesAtUpdate`(기본값 `[]`)는 `set`과 `update`에 전달된 데이터에서 일치하는 키를 별도 오류 없이 제거한다. `create`에는 영향을 주지 않는다.

- **기본 목록 대체** — `immutableFields`를 지정하면 기본 목록을 대체한다. `createdAt`을 계속 보호하려면 목록에 `'createdAt'`을 명시한다. ID 주입이 켜져 있으면 `id`는 항상 보호된다.
- **점 표기법과 중첩 객체** — 필드의 점 표기 경로가 보호 필드 이름과 **같거나** `<name>.`으로 **시작하면** 해당 필드를 제거한다. 점 표기 키(`'profile.email'`)와 중첩된 일반 객체(`{ profile: { email } }`)에 동일하게 적용된다.
- **자주 실행되는 경로의 복사 생략** — 보호 필드에 점 표기법을 사용한 항목이 없으면 `stripUpdateFields`는 최상위 키를 확인한다. 제외할 키가 없으면 입력 객체를 복사하지 않고 그대로 반환한다.

::: warning 중첩 맵 교체
보호 필드 제거는 쓰기 대상 데이터에만 적용되며, 맵을 기록하는 Firestore의 방식은 그대로 적용된다. `update()`에 중첩 객체를 전달하면 **해당 맵 전체가 교체**되므로 `update({ profile: { name: 'Ada' } })`는 저장된 `profile.email`을 삭제한다. 같은 맵의 다른 필드를 보존하려면 점 표기 키(`'profile.name'`)나 병합 `set`을 사용한다.
:::

---

## 부분 업데이트와 변경 경로 검증 (`fieldSchemas`)

<GuideDiagram variant="touched-validation" locale="ko" />

부분 업데이트(`update()`)나 병합 `set`에서는 필수 필드가 빠질 수 있어 일반적인 문서 전체 검증이 실패한다. ODM은 다음 세 단계로 데이터를 보호하고 검증한다.

1. **1단계 — 경로 충돌 감지(`assertNoPathConflicts`)** — Firestore 쓰기에서 문제가 생기지 않도록 상위 경로와 하위 경로가 겹치는 키를 거부한다. 예를 들어 `{ a: { b: 1 }, 'a.b': 2 }`는 경로가 겹친다.
2. **2단계 — 보호 필드 처리** — 불변 필드와 업데이트에서 무시하도록 설정된 필드를 제거하거나 거부한다(`onImmutableUpdate: 'strip' | 'error'`).
3. **3단계 — 변경 경로 검증(`fieldSchemas`)** — 업데이트에 포함된 점 표기 경로만 등록된 필드 스키마로 검증한다. `'scores.*'`처럼 경로의 한 구간에 대응하는 와일드카드도 지원한다. 일치하는 스키마가 없는 경로는 `unknownUpdatePath` 설정(`'allow'`, `'strip'`, `'error'`)에 따라 처리한다.

---

## 타임스탬프와 `parentalIdField`

- **타임스탬프** — `timestamps: { enabled: true, createdAtField: 'createdAt', updatedAtField: 'updatedAt', archivedAtField: 'archivedAt' }`로 설정한다. `enabled: false`이면 타임스탬프를 자동으로 추가하지 않는다. 이 경우에도 `restore`는 `archivedAtField`를 제거한다.
- **`parentalIdField`** — 기본값은 `'parentalId'`다. `create()`로 하위 컬렉션에 문서를 만들 때 부모 문서의 ID를 자동으로 기록한다.

---

## FieldValue sentinel과 검증

sentinel 팩터리(`serverTimestamp()`, `increment()`, `arrayUnion()`, `arrayRemove()`, `deleteField()`)는 동결된 객체를 반환하며, 이 객체에는 `Symbol.for("typed-firestore-odm.fieldValue")`로 식별 표시가 되어 있다.

`create` 또는 병합하지 않는 `set`에 전달된 데이터에 sentinel이 있으면 다음과 같이 처리한다.

1. 파이프라인은 입력을 복사하면서 타입 검사를 통과할 수 있도록 sentinel을 일반 객체 형태의 임시 복사본으로 바꾼다.
2. 검증에 성공하면 스키마 출력에 원래 sentinel을 복원한다.
3. 검증 오류가 sentinel 경로에서만 발생하면 스키마에 유효한 임시 값(`0`, `[items]`, `Date` 등)으로 다시 검증한다. 이렇게 하면 변환과 기본값을 적용하면서 sentinel의 실제 결과값은 검증에서 제외할 수 있다.

::: tip 엄격한 스키마에서 sentinel 사용
`z.instanceof(Timestamp)`나 `.min()`처럼 엄격한 제약이 있는 경우에는 `timestampSchema()`를 사용하거나 `withFieldValueSchema()`로 sentinel을 명시적으로 허용한다.
:::
