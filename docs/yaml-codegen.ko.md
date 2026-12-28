[English](./yaml-codegen.md)

# YAML 코드 생성

![YAML에서 TypeScript 코드 생성 흐름](./images/yaml-codegen-flow-ko.svg)

[브라우저 플레이그라운드](./playground.ko.md)에서 YAML을 편집하고 생성된 TypeScript를 미리 볼 수 있습니다.

Firestore 모델을 YAML 파일에 한 번 정의하고, 거기서 타입 안전한 `defineModel` 코드를 생성합니다. 생성된 TypeScript는 일반 소스 코드입니다. 런타임에 YAML 파서가 없고, 점 경로(dot-path) 쿼리와 업데이트를 포함한 완전한 정적 타이핑을 제공합니다.

## 개요

모델을 직접 작성하면 스키마, 모델 옵션, 그로부터 파생되는 TypeScript 타입 세 가지를 동기화해야 합니다. YAML 코드 생성은 이 정보를 선언적인 파일 하나에 담습니다.

- **간결한 정의.** 필드 하나가 한 줄입니다. 예를 들어 `email: string(email)`, `tags: string[] = []`처럼 씁니다.
- **정적 타입만 사용.** 출력은 `@blueheartsworkshop/typed-firestore-odm`을 import하는 일반 `.ts` 파일입니다. 점 경로 타이핑(`where('profile.age', '>', 18)`, `update({ 'profile.name': ... })`)은 직접 작성한 모델과 똑같이 동작합니다.
- **런타임 파서 없음.** YAML은 빌드 시점에 CLI 또는 프로그래밍 API가 읽습니다. `yaml` 패키지는 codegen 엔트리포인트와 CLI에 번들되므로 애플리케이션이 이를 로드하지 않습니다.
- **검토 가능한 diff.** 생성 파일에는 `Do not edit manually` 헤더가 붙습니다. `--check`를 쓰면 출력이 오래되었을 때 CI가 실패합니다.

생성된 코드는 출발점입니다. YAML로 표현할 수 없는 런타임 동작, 예를 들어 커스텀 쓰기 규칙은 `.extend({ writeFilters })`로 추가합니다([생성된 모델 확장](#생성된-모델-확장)을 참고하세요).

## CLI 빠른 시작

패키지는 `typed-firestore-odm` 바이너리를 제공합니다.

```sh
# 1. 시작용 파일 작성 (기본: models.yaml; 이미 있으면 --force 없이는 실패)
pnpm exec typed-firestore-odm init

# 2. TypeScript 생성 (기본 출력: 입력 파일 옆의 models.gen.ts)
pnpm exec typed-firestore-odm generate models.yaml -o src/db/models.gen.ts

# Zod 대신 Valibot 사용 (기본: zod)
pnpm exec typed-firestore-odm generate models.yaml -o src/db/models.gen.ts --schema valibot

# YAML을 편집할 때마다 다시 생성
pnpm exec typed-firestore-odm generate models.yaml -o src/db/models.gen.ts --watch

# CI: 출력이 없거나 최신이 아니면 종료 코드 1 (아무것도 쓰지 않음)
pnpm exec typed-firestore-odm generate models.yaml -o src/db/models.gen.ts --check

# Firestore 색인도 함께 작성
pnpm exec typed-firestore-odm generate models.yaml -o src/db/models.gen.ts --indexes firestore.indexes.json
```

| 명령 / 옵션 | 의미 |
| --- | --- |
| `init [path]` | 시작용 YAML 파일을 작성합니다. 기본 경로는 `models.yaml`입니다. `--force`는 기존 파일을 덮어씁니다. |
| `generate <input>` | YAML 파일에서 TypeScript를 생성합니다. |
| `-o, --out <file>` | 출력 파일. 기본값은 입력 경로의 `.yaml`/`.yml`을 `.gen.ts`로 바꾼 경로입니다. |
| `--schema <library>` | `zod`(기본값) 또는 `valibot`. YAML 파일의 `schema:` 키보다 우선합니다. |
| `--indexes <file>` | 모델의 [`indexes`](#색인)로 Firestore 색인 파일도 작성합니다. **파일 전체를 덮어씁니다.** `--watch`, `--check`와 함께 쓸 수 있으며 입력 및 TypeScript 출력과 달라야 합니다. |
| `--watch` | 입력이 바뀌면 다시 생성합니다. 계속 실행되며, YAML 오류는 출력되고 감시는 계속됩니다. |
| `--check` | 출력이 없거나 새로 생성될 내용과 다르면 종료 코드 1로 끝납니다. `--watch`와 함께 쓸 수 없습니다. |
| `-h, --help`, `-v, --version` | 도움말과 버전. |

출력 파일은 내용이 바뀔 때만 다시 씁니다. 따라서 `generate`를 반복 실행해도 불필요하게 파일이 갱신되지 않습니다.

## YAML 문법 레퍼런스

### 파일 형태

파일은 모델 맵만 있는 형태이거나, 선택적 설정을 담은 래퍼 객체 형태입니다.

```yaml
# 기본 형태: 최상위 키가 모두 모델
users:
  fields:
    email: string(email)
```

```yaml
# 래퍼 형태: 파일 단위 옵션이 필요할 때 사용
schema: zod              # zod | valibot (선택)
packageName: '@acme/db'  # 생성 코드의 import 경로 (선택)
types:                   # 재사용 필드 타입 (선택)
  Money: int
models:
  users:
    fields:
      email: string(email)
```

루트에 `models` 키가 있고, `schema`, `packageName`, `types`, `models` 외의 키가 없으면 래퍼 형태로 인식합니다. 기본 형태에서 `types`는 모델 이름으로 읽힙니다. 모델은 최소 하나 있어야 합니다.

### 재사용 타입

`types:`에는 모델에서 재사용할 필드 정의에 이름을 붙입니다. 필드로 쓸 수 있는 것은 무엇이든 정의할 수 있습니다(축약 문자열, 확장 정의, 중첩 객체).

```yaml
types:
  Email: string(email)
  Address:
    city: string
    zip: string?
  Contact:
    type: union
    discriminator: kind
    variants:
      email: { value: Email }
      post: { address: Address }
models:
  users:
    fields:
      email: Email
      addresses: Address[]
      billing: Address?
      contact: { type: Contact, optional: true }
```

- 축약 문법에서 내장 타입처럼 씁니다: `Address?`, `Address[]`, `Address | null`, `record(Address)`, `Email = "a@example.com"`(기본값은 타입과 맞아야 합니다).
- 확장 형태의 `type: <이름>`은 `optional`, `nullable`, `default`, `immutable`, `ignoreOnUpdate`만 받습니다. `max` 같은 타입별 키는 정의 쪽에 둡니다.
- 타입끼리는 순서에 상관없이 참조할 수 있습니다. 순환 참조는 `types.A: circular type reference: A -> B -> A`처럼 경로를 보여 주는 오류가 됩니다.
- 이름은 식별자여야 하며 내장 타입 이름이나 `null`은 쓸 수 없습니다. 사용하지 않는 타입도 검증합니다.
- 생성 코드는 타입을 인라인으로 펼치며, 별도의 TypeScript 타입을 내보내지 않습니다.

### 모델 키

맵의 키가 모델 이름입니다. `name`을 지정하지 않으면 이 키가 Firestore 컬렉션 ID가 됩니다.

| 키 | 타입 | 의미 |
| --- | --- | --- |
| `name` | string | Firestore 컬렉션 ID. 기본값은 맵 키입니다. 비어 있으면 안 되고 `/`를 포함하면 안 됩니다. |
| `fields` | map | 필드 정의. 선택 사항입니다(필드가 없는 모델도 허용됩니다). |
| `archive` / `archiveCollectionName` | string | 소프트 삭제된 문서를 담을 컬렉션 이름. 둘 중 아무 키나 쓸 수 있으며, 둘 다 있으면 `archiveCollectionName`이 우선합니다. |
| `injectId` | boolean | 읽을 때 문서 ID를 `id`로 주입합니다. 기본값은 활성화입니다. [`id` 필드](#id-필드)를 참고하세요. |
| `immutableFields` | string[] | 생성 후 바꿀 수 없는 필드 경로. |
| `ignoreAttributesAtUpdate` | string[] | 업데이트 페이로드에서 조용히 제거되는 필드 경로. |
| `parentalIdField` | string 또는 `false` | 서브컬렉션에서 부모 문서 ID를 저장할 필드 이름. `false`면 비활성화합니다. |
| `validateOnGet` | boolean | 읽을 때 문서를 검증합니다. |
| `validateOnWrite` | boolean | 쓸 때 문서를 검증합니다. |
| `timestamps` | boolean 또는 map | 타임스탬프 처리. `true`/`false`로 켜고 끄거나, map 형태로 `enabled`, `createdAtField`, `updatedAtField`, `archivedAtField`를 설정합니다. |
| `subcollections` | 모델 맵 | 중첩 모델. [서브컬렉션](#서브컬렉션)을 참고하세요. |
| `indexes` | list | 복합 색인 정의. [색인](#색인)을 참고하세요. |

알 수 없는 키는 오류입니다. 예를 들어 `unknown option "fooBar"`가 `models.users.fooBar`처럼 경로와 함께 보고됩니다.

```yaml
models:
  users:
    name: accounts                  # 컬렉션은 "accounts"
    archive: accounts_archive
    timestamps:
      enabled: true
      createdAtField: createdAt
      updatedAtField: updatedAt
      archivedAtField: archivedAt
    immutableFields: [email]
    ignoreAttributesAtUpdate: [role]
    parentalIdField: false
    validateOnGet: false
    validateOnWrite: true
    fields:
      email: string(email)
```

### 필드 축약 문법

문자열로 쓴 필드는 타입 식이며, 뒤에 기본값을 붙일 수 있습니다.

```text
<타입>[?] [| null] [= <기본값>]
```

| 축약 표기 | 생성되는 타입 |
| --- | --- |
| `string` | `string` |
| `string(email)` | 이메일 형식으로 검증되는 `string` (`email`, `url`, `uuid`) |
| `number` | `number`(유한 값) |
| `int` | 정수 `number` |
| `boolean` | `boolean` |
| `date` | `Date` |
| `timestamp` | Firestore `Timestamp` 또는 `Date` (`dateOrTimestampSchema`) |
| `unknown` | `unknown` |
| `enum(admin, member)` | 문자열 리터럴의 유니온 |
| `record(string)` | `Record<string, string>` (`record(...)` 안에는 어떤 값 타입이든 쓸 수 있습니다) |
| `string[]` | `string` 배열 (배열은 중첩됩니다: `int[][]`) |
| `string?` | 선택 필드 |
| `string \| null` | null 허용 필드 |
| `string = "x"` | 기본값 `"x"` |

수식어는 함께 쓸 수 있습니다. `?`와 `| null`은 타입 뒤에서 순서에 상관없이 올 수 있고, `[]`는 바로 앞의 타입에 적용됩니다.

```yaml
fields:
  nickname: string | null           # string 또는 null
  bio: string?                      # 없을 수 있음
  deletedNote: string | null?       # null 허용이면서 선택
  tags: string[] = []               # 배열, 기본값 []
  role: enum(admin, member) = member
  score: int = 0
  locale: string = "en-US"          # 따옴표 기본값
  flag: boolean = true
  count: number = 1.5
  settings: record(boolean)         # 문자열 키, boolean 값 맵
  note: unknown
```

기본값은 리터럴로 해석되며 필드 타입과 맞아야 합니다. 맞지 않으면 파일이 `default ... does not match type "..."` 오류로 실패합니다.

- 단순 단어와 숫자(`member`, `0`, `1.5`, `-2`, `true`, `false`)와 따옴표 문자열(`"x"`, `'x'`)을 허용합니다.
- `null`은 필드가 null 허용일 때만 허용합니다.
- 배열 필드의 빈 배열 기본값은 `[]`로 씁니다.
- `string = 1`과 `enum(true, false) = true`는 각각 문자열 `"1"`, `"true"`가 됩니다. `string`과 `enum` 필드는 항상 리터럴 텍스트를 그대로 유지하기 때문입니다.
- `date`와 `timestamp`는 리터럴 형태가 없으므로 기본값을 가질 수 없습니다.

enum 값은 비어 있지 않은 고유한 스칼라 목록이어야 합니다. 쉼표나 괄호가 들어간 값은 따옴표로 감쌉니다: `enum("a, b", c)`.

### 확장 필드 문법

범위 지정이나 객체처럼 축약 문법으로 부족할 때 확장 형태를 씁니다.

```yaml
fields:
  age:
    type: int
    min: 0
    max: 150
    optional: true
  username:
    type: string
    min: 3
    max: 32
    default: anonymous
  contact:
    type: string
    format: email
  status:
    type: enum
    values: [draft, published]
    default: draft
  tags:
    type: array
    item: string
    max: 10
  scores:
    type: record
    value: number
```

`type`별로 허용되는 키는 다음과 같습니다.

| `type` | 추가 키 |
| --- | --- |
| `string` | `format`(`email`, `url`, `uuid`), `min`, `max` (길이), `trim`, `lowercase`, `uppercase` (boolean), `pattern` (`RegExp` 소스) |
| `number`, `int` | `min`, `max` (값) |
| `boolean`, `date`, `timestamp`, `unknown` | 없음 |
| `enum` | `values` (필수) |
| `array` | `item` (필수, 모든 필드 정의 가능), `min`, `max` (길이) |
| `record` | `value` (필수, 모든 필드 정의 가능) |
| `object` | `fields` (필수) |
| `union` | `discriminator`, `variants` (둘 다 필수) |

모든 확장 필드는 `optional`, `nullable`, `default`, `immutable`, `ignoreOnUpdate`도 받습니다. `min`은 `max`보다 클 수 없습니다.

### 문자열 제약

```yaml
fields:
  handle:
    type: string
    trim: true
    lowercase: true
    min: 3
    pattern: '^[a-z0-9_]+$'   # 슬래시와 플래그 없이
```

`trim`과 `lowercase` / `uppercase`가 먼저 실행되므로 `format`, `min`, `max`, `pattern`은 정규화된 값을 검사합니다. 잘못된 `pattern`은 생성 오류입니다. 정규화는 스키마를 검증하는 곳(`create`, merge가 아닌 `set`, 읽기)에서만 일어나며, `update`와 merge `set`은 입력을 그대로 저장합니다.

### `immutable`과 `ignoreOnUpdate`

`immutableFields` / `ignoreAttributesAtUpdate`에 경로를 나열하는 대신 필드에 직접 표시합니다.

```yaml
fields:
  email:
    type: string
    immutable: true
  profile:
    type: object
    fields:
      score:
        type: int
        ignoreOnUpdate: true     # 경로: profile.score
```

- 표시는 점 경로로 수집해 모델 수준 목록과 중복 없이 합칩니다. 두 목록의 필드는 모두 `set` / `update` 페이로드에서 제거됩니다.
- `object` 필드와 `union` variant 안의 표시는 수집합니다. 배열 원소와 record 값 안의 표시는 정적 경로가 없으므로 무시합니다.
- **`createdAt` 보호 유지:** `immutableFields`를 선언하면 라이브러리 기본값(`['createdAt']`)을 대체합니다. 인라인 `immutable`만 쓰고 타임스탬프가 켜져 있으면 생성기가 `createdAt` 필드(또는 지정한 `createdAtField`)를 자동으로 추가합니다. `immutableFields`를 직접 작성할 때는 직접 포함하세요.

### 판별 유니온

```yaml
fields:
  payment:
    type: union
    discriminator: method
    variants:
      card:
        last4: string
      bank:
        iban: string
        bic: string?
```

각 variant는 필드 맵이며, 판별자는 variant 이름의 리터럴로 추가됩니다. 출력은 Zod이면 `z.discriminatedUnion('method', [...])`, Valibot이면 `v.variant('method', [...])`입니다. variant는 최소 하나 있어야 하고 판별자를 다시 선언할 수 없습니다. 축약 문법은 없으며, 재사용하려면 `types:`에 정의하세요.

### 중첩 객체

확장 객체는 `type: object`와 `fields`를 씁니다.

```yaml
fields:
  profile:
    type: object
    fields:
      displayName: string
      address:
        type: object
        fields:
          city: string
          zip: string?
```

`type` 키가 없는 맵은 객체의 축약 표기입니다. 키가 필드 이름이 됩니다.

```yaml
fields:
  profile:
    displayName: string
    address:
      city: string
      zip: string?
```

두 형태는 같은 객체 타입을 만듭니다. `profile.address.city` 같은 점 경로는 쿼리와 업데이트에서 타입이 지정됩니다.

**`type`이라는 이름의 필드를 조심하세요.** 중첩 맵에 값이 문자열인 `type` 키가 있으면 파서는 이를 타입 키워드로 읽습니다. `type`이라는 필드를 중첩하려면 명시적인 `object` 형태를 쓰세요.

```yaml
fields:
  metadata:
    type: object
    fields:
      type: string
```

### `validateOnUpdate`

`update()`와 merge `set()`의 변경 경로 검증을 옵트인합니다. 생성기는 모델에 대해 `fieldSchemas`(`--lib`에 맞춰 Zod 또는 Valibot)를 출력합니다.

```yaml
users:
  validateOnUpdate: strict      # true | 'strict'
  fields:
    email: string.email
    profile:
      visits: { type: int, min: 0 }
      draft: { type: string, validateOnUpdate: false }   # 제외
    scores: record<number>
```

| 수준 | 값 | 효과 |
| --- | --- | --- |
| 모델 | `true` | 검증 대상 모든 필드 경로의 `fieldSchemas`를 출력합니다. |
| 모델 | `'strict'` | 위와 같고 `unknownUpdatePath: 'error'`도 출력합니다. 항목이 없는 경로를 건드리는 업데이트는 `SchemaValidationError`를 던집니다. |
| 필드 | `false` | 해당 필드와 하위 전체를 `fieldSchemas`에서 제외합니다(`immutable` / `ignoreOnUpdate` 필드는 자동 제외). `'strict'`에서는 그 경로가 알 수 없는 경로로 거부됩니다. |
| 필드 | `true` | 모델에 `validateOnUpdate`가 없을 때 해당 필드만 포함합니다. |

참고:

- 중첩 객체는 점 경로(`profile.visits`), 레코드 필드는 와일드카드 경로(`scores.*`)로 출력되며 판별 유니온은 통째로 유지됩니다.
- 서브컬렉션은 별도 모델이므로 각 서브컬렉션의 `validateOnUpdate`가 해당 생성 모델에 출력됩니다.
- `unknownUpdatePath: 'error'`는 `'strict'`일 때만 출력되며, `true`에서는 기본값(`'allow'`)이 적용됩니다.

### 서브컬렉션

`subcollections`는 각 부모 문서 아래에 저장되는 모델을 선언합니다. 각 서브컬렉션은 전체 모델 문법을 그대로 받습니다.

```yaml
models:
  users:
    timestamps: true
    fields:
      email: string(email)
    subcollections:
      posts:
        fields:
          title: string
          tags: string[] = []
        subcollections:
          comments:
            fields:
              body: string
```

생성되는 이름은 경로에서 만들어집니다. `users` → `Users`, `users.posts` → `UsersPosts`, `users.posts.comments` → `UsersPostsComments`. 하이픈이 있는 키는 PascalCase로 바뀝니다(`user-posts` → `UserPosts`). 두 생성 이름이 충돌하면 생성이 실패합니다.

### 색인

`indexes`는 복합 색인을 모델 옆에 선언합니다. TypeScript 출력은 바뀌지 않습니다.

```yaml
models:
  users:
    fields:
      role: string
      age: int
      tags: string[]
    indexes:
      - [role, age desc]                      # 축약형, COLLECTION 범위
      - fields: [tags array, age]
        queryScope: COLLECTION_GROUP
```

필드는 `"<fieldPath> [asc|desc|array]"` 형식입니다(기본 `asc`, `array`는 array-contains). `queryScope`는 `COLLECTION`(기본) 또는 `COLLECTION_GROUP`입니다. collection group은 모델의 컬렉션 ID이며, 서브컬렉션도 포함하고 동일한 항목은 중복 제거합니다. 필드 경로가 `fields`에 있는지는 검사하지 않습니다. 단일 필드는 Firestore가 자동으로 색인하므로 여기에는 복합 색인을 적으세요.

```sh
pnpm exec typed-firestore-odm generate models.yaml --indexes firestore.indexes.json
```

출력은 `{ "indexes": [...] }`뿐입니다. 대상 파일을 **덮어쓰므로**, 기존 `firestore.indexes.json`의 `fieldOverrides`나 직접 작성한 색인은 사라집니다.

### `id` 필드

`id`는 예약된 이름입니다. `injectId`가 `false`가 아니면 문서 ID가 읽기 결과에 `id`로 주입되고, 쓰기 시에는 검증 전에 제거됩니다. 그래서 파서는 직접 선언한 `id` 필드를 거부합니다.

```yaml
models:
  users:
    fields:
      id: string   # 오류: "id"는 자동으로 주입됩니다. 제거하거나 injectId: false로 설정하세요
```

직접 `id` 필드를 유지하려면 주입을 끕니다.

```yaml
models:
  codes:
    injectId: false
    fields:
      id: string   # 허용: 다른 필드처럼 저장되고 읽힙니다
```

## 생성 결과

`users` 모델에 대해 생성기는 다음을 내보냅니다.

| 내보내기 | 용도 |
| --- | --- |
| `usersSchema` | 문서 필드용 Zod 또는 Valibot 객체 스키마. |
| `usersModel` | 컬렉션 이름, 스키마, 옵션을 담은 `defineModel({...})`. |
| `Users` | 읽기 타입(`ModelGetData`). `injectId: false`가 아니면 `id`를 포함합니다. |
| `UsersCreateInput` | `create`의 입력 타입. |
| `UsersUpdateInput` | `update`의 입력 타입. |
| `models` | 모든 최상위 모델의 맵. `createDatabase`에 사용합니다. |
| `createTypedDatabase(adapter)` | `createDatabase(adapter, models)`의 단축 함수. |

다른 모델과 똑같이 사용합니다.

```ts
import { createAdminAdapter } from '@blueheartsworkshop/typed-firestore-odm/admin';
import { createTypedDatabase } from './db/models.gen';

const db = createTypedDatabase(createAdminAdapter(firestore));

const userDoc = await db.collections.users.create({ email: 'a@example.com' });
const posts = await userDoc.subcollection('posts').getAll();
```

런타임 요구 사항은 스키마 라이브러리에 따라 다릅니다. Zod 출력은 `zod`가, Valibot 출력은 `valibot`이 필요합니다. 타임스탬프 필드는 헬퍼도 가져옵니다. Zod이면 `@blueheartsworkshop/typed-firestore-odm/zod`에서, Valibot이면 코어 엔트리포인트에서 가져옵니다.

## 생성된 모델 확장

생성된 모델은 일반 `defineModel` 결과이므로 `.extend()`를 쓸 수 있습니다. YAML로 표현할 수 없는 런타임 로직, 예를 들어 쓰기 필터를 추가할 때 사용합니다.

```ts
// models.gen.ts는 생성 파일이므로 직접 수정하지 마세요.
import { usersModel } from './models.gen';

export const users = usersModel.extend({
  writeFilters: [
    (data) => {
      if (typeof data.email === 'string') {
        return { ...data, email: data.email.trim().toLowerCase() };
      }
      return data;
    },
  ],
});
```

`writeFilters`는 나가는 문서 데이터와 쓰기 컨텍스트를 받아 저장할 데이터를 반환합니다. `id`를 제거한 뒤, 검증 전에 실행되므로 입력을 정규화하는 데 씁니다. 스키마에 선언되지 않은 필드를 추가하는 데는 쓰지 마세요. 확장한 모델은 직접 관리하는 파일에 두고, 생성된 모델은 그 파일에서 import하세요.

## 프로그래밍 API

CLI가 쓰는 함수들은 `codegen` 엔트리포인트에서도 내보내며, 빌드 스크립트, 테스트 설정, 커스텀 감시 도구에서 유용합니다.

```ts
import {
  generateFromYaml,
  generateIndexesFromYaml,
  generateTypeScript,
  parseModelsYaml,
  YamlModelError,
} from '@blueheartsworkshop/typed-firestore-odm/codegen';
import { readFileSync, writeFileSync } from 'node:fs';

const yaml = readFileSync('models.yaml', 'utf8');

try {
  // 한 단계: YAML 텍스트 입력, TypeScript 소스 출력.
  const code = generateFromYaml(yaml, { schema: 'valibot', sourceFile: 'models.yaml' });
  writeFileSync('src/db/models.gen.ts', code);

  // 모델의 `indexes`로 firestore.indexes.json 텍스트 생성.
  writeFileSync('firestore.indexes.json', generateIndexesFromYaml(yaml));

  // 두 단계: 먼저 파싱된 설정을 확인.
  const config = parseModelsYaml(yaml); // ModelsConfig
  console.log(Object.keys(config.models));
  const code2 = generateTypeScript(config, { packageName: '@acme/db' });
} catch (error) {
  if (error instanceof YamlModelError) {
    console.error(error.path, error.message); // 예: "models.users.fields.age.min"
  }
  throw error;
}
```

| 내보내기 | 시그니처 | 참고 |
| --- | --- | --- |
| `parseModelsYaml` | `(yamlText: string) => ModelsConfig` | 파일을 검증하고 정규화합니다. 실패하면 `YamlModelError`를 던집니다. |
| `generateTypeScript` | `(config: ModelsConfig, options?: GenerateOptions) => string` | 파싱된 설정에서 소스를 생성합니다. |
| `generateFromYaml` | `(yamlText: string, options?: GenerateOptions) => string` | `parseModelsYaml` 다음에 `generateTypeScript`를 실행합니다. |
| `generateFirestoreIndexes` | `(config: ModelsConfig) => FirestoreIndexesConfig` | 파싱된 설정에서 `{ indexes }`를 만듭니다. |
| `generateIndexesFromYaml` | `(yamlText: string) => string` | 같은 결과를 형식화된 JSON 텍스트로 반환합니다. |
| `YamlModelError` | `class extends Error` | 선택적 `path`(예: `models.users.fields.age`)를 가집니다. 메시지는 경로로 시작합니다. |

`GenerateOptions` 필드: `schema`(`'zod' | 'valibot'`), `packageName`(import 경로, 기본값 `@blueheartsworkshop/typed-firestore-odm`), `sourceFile`(헤더 주석에 기록됨). 명시적 옵션은 YAML 파일의 값보다 우선합니다. `ModelsConfig`, `ModelSpec`, `FieldSpec`, `TimestampsSpec`, `SchemaLibrary`, `StringFormat`, `GenerateOptions`, `IndexQueryScope`, `IndexFieldSpec`, `IndexSpec`, `FirestoreIndexField`, `FirestoreIndex`, `FirestoreIndexesConfig` 타입도 함께 내보냅니다.
