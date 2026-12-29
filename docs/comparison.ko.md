[English](./comparison.md)

# 비교 가이드

이 가이드는 `@blueheartsworkshop/typed-firestore-odm`을 직접 Firebase SDK 사용, Fireorm, Typesaurus와 비교하여 일상적인 Firestore 개발에 가장 큰 영향을 주는 역량을 정리합니다. 하나의 도구가 모든 프로젝트에 맞는다고 주장하기보다 프로젝트에 맞는 계층을 선택하도록 돕는 것이 목적입니다. 비교는 패키지 기능과 측정된 v0.2.0 산출물 크기를 기준으로 하며 애플리케이션 성능 벤치마크가 아닙니다.

![Firestore 접근 방식 및 typed-firestore-odm 기능 비교](./images/comparison-matrix-ko.svg)

관련 문서: [아키텍처](./architecture.ko.md) · [컨버터](./converters.ko.md) · [어댑터](./adapters.ko.md) · [YAML 코드 생성](./yaml-codegen.ko.md) · [플레이그라운드](./playground.ko.md)

## 범위와 방법론

- `typed-firestore-odm` 관련 주장은 이 저장소의 v0.2.0과 문서([아키텍처](./architecture.ko.md), [컨버터](./converters.ko.md), [어댑터](./adapters.ko.md), [YAML 코드 생성](./yaml-codegen.ko.md))를 근거로 합니다.
- Raw SDK, Fireorm, Typesaurus는 기능 수준에서 요약했습니다. 이 프로젝트들은 독립적으로 발전하므로 선택 전에 현재 문서와 버전을 확인하세요. 이 가이드에서는 경쟁 라이브러리의 벤치마크나 번들 크기를 측정하지 않았습니다.
- "엄격한 점 경로 타이핑"은 `where`, `orderBy`, `select`, `update`에 전달하는 필드 경로(중첩 경로 포함)를 컴파일 타임에 검사하는 것을 뜻합니다.
- 빌드 크기는 아래에 나열한 v0.2.0 출력의 gzip 측정값입니다. 번들러, tree shaking, peer dependency(예: `firebase-admin`, `zod`)에 따라 최종 애플리케이션 크기는 달라집니다.

## `typed-firestore-odm`을 선택해야 할 때

`typed-firestore-odm`은 Firestore 인스턴스 위에 올리는 스키마 우선 계층입니다. 검증, 타입이 지정된 쿼리, 런타임 전반에서 공유하는 하나의 모델 정의가 필요한 팀에 적합합니다. 모든 Firestore 클라이언트 기능을 대체하는 도구는 아니므로, 아래 표에는 Raw SDK나 다른 라이브러리가 더 나은 주 선택지인 경우도 포함했습니다.

| 사용 사례 | 적합도 | 이유 |
| --- | --- | --- |
| Admin, Web, 테스트에서 모델 공유 | **매우 적합** | 하나의 `defineModel`이 `createAdminAdapter`, `createWebAdapter`, `createMemoryAdapter`에서 동작하며 어댑터만 바꾸면 됩니다. [어댑터](./adapters.ko.md)를 참고하세요. |
| 특정 검증기 종속 없이 런타임 읽기/쓰기 검증 | **매우 적합** | Standard Schema v1은 Zod v4, Valibot, ArkType 및 이를 따르는 스키마를 지원합니다. `create`와 비-merge `set`은 쓰기 시 검증되고 읽기는 기본으로 검증됩니다. |
| 쿼리, 프로젝션, 업데이트의 엄격한 중첩 필드 경로 | **매우 적합** | `where`, `orderBy`, `select`, `update`가 `'profile.visits'` 같은 타입 지정 점 경로를 받으며 하위 컬렉션과 컬렉션 그룹도 지원합니다. |
| 일관된 쓰기 수명주기(타임스탬프, 변환, 훅, 불변 필드, 소프트 삭제) | **매우 적합** | 6모드 컨버터 파이프라인(`raw`, `get`, `create`, `set`, `update`, `archive`)과 `restore`, `transforms`, `hooks`, `readFilters`/`writeFilters`, `immutableFields`, `ignoreAttributesAtUpdate`가 문서 규칙을 한곳에 모읍니다. [컨버터](./converters.ko.md)를 참고하세요. |
| Top-down 선언형 스키마, 쿼리, 배치/트랜잭션 편의성 | **매우 적합** | `defineSchema`로 중첩 계층을 한 번에 선언하고, `doc.sub.*`로 하위 컬렉션을 탐색하며, `db.groups.*`가 중첩 컬렉션 그룹을 재귀 수집합니다. `find`/`findOne`/`query(spec)`와 `scopes`가 기존 체이닝 쿼리 빌더를 보완합니다. |
| TypeScript와 Firestore 인덱스를 생성하는 선언적 모델 카탈로그 | **매우 적합** | `typed-firestore-odm init` / `generate`가 YAML(`types:`, `union`, 문자열 제약, 인라인 `immutable`/`ignoreOnUpdate`, `indexes`)을 일반 `defineModel` 코드와 `firestore.indexes.json`(`--indexes`)으로 변환합니다. `--watch`는 로컬 편집을 지원하고 `--check`는 CI에서 최신 상태를 강제합니다. [YAML 코드 생성](./yaml-codegen.ko.md)을 참고하세요. |
| 모델과 쿼리를 위한 빠른 네트워크 없는 단위 테스트 | **매우 적합** | `createMemoryAdapter()`는 에뮬레이터 없이 프로세스 안에서 모델을 실행합니다. 쿼리 의미가 근사된 test double이므로 실제 SDK 동작은 에뮬레이터 테스트로 검증하세요. |
| Zero-codegen 런타임 YAML 로딩 | **매우 적합** | `@blueheartsworkshop/typed-firestore-odm/yaml`을 임포트하여 codegen 단계 없이 런타임에 모델·컬렉션·seeds·hooks·transforms를 로드합니다. `yaml` 패키지는 코드젠 엔트리포인트에 번들되며 각 필드를 네이티브 Standard Schema v1 검증기로 컴파일합니다. |
| 실시간 `onSnapshot` 리스너 | **Raw Web/Admin SDK와 함께 사용** | `typed-firestore-odm`은 리스너나 스냅샷 API를 제공하지 않습니다. 같은 `Firestore` 인스턴스에서 Raw `onSnapshot` 호출을 유지하고 타입 지정 쓰기/쿼리에 ODM을 사용하세요. 둘은 같은 문서에서 공존할 수 있습니다. |
| 오프라인 IndexedDB 영속성 및 오프라인 우선 클라이언트 쓰기 | **Raw Web SDK와 함께 사용** | ODM은 오프라인 캐시 제어를 제공하지 않으며 Web `create()`는 서버 연결이 필요한 트랜잭션에서 실행됩니다. 오프라인 영속성, 로컬 캐시 동작, 리스너 기반 UI는 Web SDK의 책임으로 남습니다. |
| 클래스, 데코레이터, class-validator 기반의 Admin 전용 앱 | **Fireorm 고려** | Fireorm의 클래스/데코레이터 모델이 기존 클래스 기반 도메인 계층에 더 잘 맞을 수 있습니다. 데코레이터보다 스키마 우선 Standard Schema 모델과 컨버터 파이프라인이 중요할 때 이 ODM을 선택하세요. |
| 작은 스크립트 또는 일회성 프로토타입 | **Raw SDK가 보통 더 단순** | 공유 스키마나 런타임 간 요구사항이 없는 단일 스크립트라면 직접 SDK 호출이 모델 계층과 추가 개념을 피할 수 있습니다. |
| 기존 Typesaurus 코드베이스 | **유지 또는 점진적 마이그레이션 고려** | 타입 지정 컬렉션이 이미 요구사항을 충족한다면 마이그레이션 비용이 발생합니다. Standard Schema 검증, Admin/Web/Memory 통합 어댑터, 컨버터 수명주기 기능, YAML 코드 생성이 필요할 때 이 ODM을 검토하세요. |

> [!NOTE]
> 실시간 리스너와 오프라인 영속성은 빠진 설정 플래그가 아니라 현재 ODM 추상화의 범위 밖입니다. 이런 기능이 필요한 팀은 리스너와 오프라인 흐름에 Raw SDK 코드를 유지하면서 쓰기와 타입 지정 읽기에 ODM을 도입할 수 있습니다. [마이그레이션 및 공존 참고](#마이그레이션-및-공존-참고) 섹션을 참고하세요.

## 기능 및 생태계 비교

아래 매트릭스는 기본 내장 기능을 비교합니다. "수동"은 Raw SDK나 헬퍼 코드로 해당 동작을 구현할 수 있지만 라이브러리가 일급 기능으로 제공하지 않는다는 뜻입니다.

| 역량 | `@blueheartsworkshop/typed-firestore-odm` | Raw Firebase SDK (Admin / Web + `withConverter`) | Fireorm | Typesaurus |
| --- | --- | --- | --- | --- |
| 런타임 검증 | Standard Schema v1: Zod/Valibot/ArkType 또는 이를 따르는 모든 스키마; `create`, 비-merge `set`, 읽기를 검증합니다(`update`는 검증하지 않습니다). | 컨버터나 쓰기 헬퍼 내부의 수동 검증; `withConverter`는 직접 연결했을 때만 `toFirestore`/`fromFirestore`를 실행합니다. | 클래스에 종속된 검증(class-validator 방식); Standard Schema v1이 아닙니다. | 스키마 우선 TypeScript 타입; 내장 Standard Schema 런타임 검증 계층이 없습니다. |
| SDK 이식성 | 하나의 `FirestoreAdapter` 계약 뒤에 Admin + Web + Memory 어댑터 통합; 모델을 런타임 간 그대로 사용합니다. | Admin과 Web SDK는 별도 API이며 내장 인메모리 어댑터가 없습니다. | Admin 중심(Firebase Admin SDK); 통합 Web/Memory 어댑터 계약이 없습니다. | SDK별 바인딩; 통합 어댑터 계약과 내장 메모리 어댑터가 없습니다. |
| 엄격한 점 경로 타이핑 (`where`, `orderBy`, `select`, `update`) | 중첩 점 경로와 하위 컬렉션/컬렉션 그룹을 포함해 엄격하게 타입이 지정된 경로. | 필드 경로는 일반 문자열(`'profile.visits'`)이며 문서 형태에 대한 컴파일 타임 검사가 없습니다. | 엔티티/쿼리에 대한 기본 필드 타이핑; 중첩 업데이트와 프로젝션의 경로 안전성이 제한적입니다. | 쿼리와 컬렉션 타이핑; 업데이트/프로젝션의 점 경로 지원이 부분적입니다. |
| 선언형 스키마 및 하위 컬렉션 계층 | `defineSchema` top-down 트리, `defineModel` 축약형(`schema`, `timestamps: boolean`, `archive`), 읽기 시 `id` 자동 보강, 프로퍼티 스타일 `doc.sub.*`, 중첩 하위 컬렉션까지 재귀 수집하는 `db.groups`. | 하위 컬렉션마다 `collection()`/`doc()` 경로 조합과 컨버터 연결을 수동 작성. | 데코레이터 기반 엔티티(`@Collection`, `@SubCollection`); 클래스 계층 필수. | 타입이 지정된 하위 컬렉션을 포함한 선언형 스키마 트리(`schema(...)`); Standard Schema 런타임 검증 계층 없음. |
| 선언형 쿼리 및 이름 붙은 스코프 | 체이닝 빌더와 함께 객체 스타일 `find`/`findOne`/`query(spec)` 지원, 재사용 가능한 모델 `scopes`, `ArchiveCollection` 쿼리 단축 메서드 제공. | 명령형 체이닝(`query()`/`where()`/`orderBy()`)만 제공; 재사용 필터는 수동 헬퍼로 작성. | 리포지토리 기반 체이닝 쿼리 빌더; 선언형 객체 쿼리 스펙 없음. | 함수형 쿼리 빌더(`query`, `where`, `order`); 재사용 가능한 모델 `scopes` 없음. |
| 컨버터 파이프라인, 변환·훅 및 쓰기 편의성 | 6개 모드(`raw`, `get`, `create`, `set`, `update`, `archive`)와 `restore`; `transforms`, `hooks`, `readFilters`/`writeFilters`, `immutableFields`, `ignoreAttributesAtUpdate`, `db.batch(fn)` 자동 커밋, `tx.getOrThrow`/`tx.getMany`, `doc.merge`. | `FirestoreDataConverter`의 두 메서드(`toFirestore`, `fromFirestore`); 아카이브, 필드 보호, 변환, 배치 자동 커밋은 수동입니다. | 엔티티 수명주기 훅과 선택적 소프트 삭제 지원; 6모드 컨버터 파이프라인이 없습니다. | 스키마/타입 계층에서 컨버터식 매핑; 아카이브, 필드 보호, 복원은 수동입니다. |
| YAML → TS 및 `firestore.indexes.json` 코드 생성 | `typed-firestore-odm` CLI: `init`, `generate`, `--watch`, `--check`, `--indexes`(`firestore.indexes.json` 생성), `types:`·`union`·문자열 제약·인라인 `immutable`/`ignoreOnUpdate` 지원; 생성된 코드에는 런타임 YAML 파서가 없습니다. | 미포함; 모델, 컨버터, `firestore.indexes.json`을 직접 작성합니다. | 미포함; 데코레이터/클래스가 기준입니다. | 미포함; TypeScript 스키마가 기준입니다. |
| 런타임 의존성 및 번들 크기 | 런타임에는 `@standard-schema/spec`만 사용; peer SDK(`firebase-admin`, `firebase`, `zod`)는 선택 사항입니다. 측정된 v0.2.0 ESM 엔트리 크기는 아래와 같습니다. | 추가 ODM 런타임 없음; Firebase SDK와 선택한 검증 라이브러리를 번들합니다. | Firebase Admin SDK와 클래스 기반 검증 스택이 필요합니다(현재 버전의 의존성을 확인하세요). | 자체 core/schema 패키지와 Firebase SDK가 필요합니다(현재 버전의 의존성을 확인하세요). 크기는 여기서 측정하지 않았습니다. |

### 그 밖의 Firestore 생태계 도구

Fireorm과 Typesaurus 외에도 서로 다른 관점에서 타입 안전한 Firebase 데이터 접근을 해결하는 프로젝트들이 있습니다.

| 프로젝트 | 주요 접근 방식 | `typed-firestore-odm`과의 차이점 |
| --- | --- | --- |
| **Fireschema** | 커스텀 스키마 DSL로 TypeScript 타입과 `firestore.rules`를 생성. | TS 타입과 함께 Security Rules 생성에 초점을 둡니다. Standard Schema v1 런타임 검증 계층, 6모드 컨버터 파이프라인, Admin/Web/Memory 통합 어댑터는 제공하지 않습니다. |
| **FirelordJS / Firelord** | Firebase Admin·Web SDK 위에서 엄격한 타입 레벨 래퍼 제공. | 런타임 오버헤드 없는 컴파일 타임 경로·연산자 타이핑에 집중합니다. 런타임 스키마 검증, 컨버터 수명주기(`transforms`/`hooks`/`archive`), 인메모리 어댑터는 포함하지 않습니다. |
| **Firebase Data Connect** | 관리형 PostgreSQL + GraphQL 백엔드 및 타입 안전 SDK 자동 생성. | Firestore NoSQL이 아닌 관계형 SQL 워크로드를 대상으로 합니다. 관계형 스키마와 SQL 쿼리가 필요하면 Data Connect를, Firestore를 유지하면서 타입 안전성과 검증을 얻으려면 `typed-firestore-odm`을 선택하세요. |

### 측정된 빌드 크기 (v0.2.0)

아래 빌드 크기는 측정된 v0.2.0 ESM 출력입니다. 각 엔트리포인트의 ODM 코드를 포함하지만 `firebase-admin`, `firebase`, `zod` 같은 선택적 peer dependency는 제외합니다.

| 엔트리포인트 | ESM 출력 | Raw | Gzip |
| --- | --- | ---: | ---: |
| 코어 (`typed-firestore-odm`) | `dist/index.mjs` | 50.26 kB | 11.57 kB |
| Admin 어댑터 (`@blueheartsworkshop/typed-firestore-odm/admin`) | `dist/adapters/admin.mjs` | 4.64 kB | 1.45 kB |
| Web 어댑터 (`@blueheartsworkshop/typed-firestore-odm/web`) | `dist/adapters/web.mjs` | 8.17 kB | 2.48 kB |
| Memory 어댑터 (`@blueheartsworkshop/typed-firestore-odm/memory`) | `dist/adapters/memory.mjs` | 15.44 kB | 4.48 kB |
| Zod 헬퍼 (`@blueheartsworkshop/typed-firestore-odm/zod`) | `dist/zod/index.mjs` | 0.79 kB | 0.35 kB |

코어 엔트리포인트는 Firebase SDK나 Zod에 런타임 의존성이 없으며 `@standard-schema/spec`이 유일한 런타임 의존성입니다. Web 어댑터는 별도 엔트리포인트에 있어 Admin SDK가 브라우저 번들에 포함되지 않습니다([아키텍처](./architecture.ko.md)와 [어댑터](./adapters.ko.md) 참고). 경쟁 라이브러리의 번들 크기는 같은 조건에서 측정하지 않았으므로 기재하지 않았습니다.

## 나란히 비교하는 코드

모든 예제의 작업은 같습니다. `posts` 하위 컬렉션을 가진 `users` 모델을 정의하고, Zod로 쓰기를 검증하고, `profile.visits`를 원자적으로 증가시키고, 중첩 경로와 정렬을 사용해 사용자를 쿼리합니다. 간결함을 위해 Admin SDK를 사용하며, ODM 버전은 Web이나 메모리용 어댑터만 바꾸면 됩니다.

### Raw Firebase SDK

Raw SDK에서는 스키마 검증을 수동 `FirestoreDataConverter`에 두고, 필드 경로는 문자열이며, 업데이트는 컨버터를 거치지 않습니다.

```ts
import { FieldValue, getFirestore, type FirestoreDataConverter } from 'firebase-admin/firestore';
import { z } from 'zod';

const userSchema = z.object({
  email: z.string().email(),
  profile: z.object({
    displayName: z.string().min(1),
    visits: z.number().int().nonnegative(),
  }),
});
const postSchema = z.object({
  title: z.string().min(1),
  likes: z.number().int().nonnegative(),
});

type User = z.infer<typeof userSchema>;
type Post = z.infer<typeof postSchema>;

const userConverter: FirestoreDataConverter<User> = {
  toFirestore: user => userSchema.parse(user),
  fromFirestore: snapshot => userSchema.parse(snapshot.data()),
};
const postConverter: FirestoreDataConverter<Post> = {
  toFirestore: post => postSchema.parse(post),
  fromFirestore: snapshot => postSchema.parse(snapshot.data()),
};

const db = getFirestore();
const users = db.collection('users').withConverter(userConverter);
const posts = users.doc('ada').collection('posts').withConverter(postConverter);

await users.doc('ada').set({
  email: 'ada@example.com',
  profile: { displayName: 'Ada', visits: 0 },
});
await posts.doc().set({ title: 'Hello', likes: 0 });

// `update`는 컨버터를 우회하며, 점 경로는 검사되지 않는 문자열입니다.
await users.doc('ada').update({ 'profile.visits': FieldValue.increment(1) });

// 프로젝션 쿼리는 전체 문서 컨버터를 우회하므로 결과는 타입 없는 DocumentData입니다.
const activeUsers = await db
  .collection('users')
  .where('profile.visits', '>=', 1)
  .orderBy('profile.visits', 'desc')
  .select('email', 'profile.displayName')
  .get();
```

### typed-firestore-odm (TypeScript)

```ts
import { z } from 'zod';
import { createDatabase, defineSchema, increment } from '@blueheartsworkshop/typed-firestore-odm';
import { createAdminAdapter } from '@blueheartsworkshop/typed-firestore-odm/admin';
import { getFirestore } from 'firebase-admin/firestore';

const models = defineSchema({
  users: {
    schema: z.object({
      email: z.string().email(),
      profile: z.object({
        displayName: z.string().min(1),
        visits: z.number().int().nonnegative(),
      }),
    }),
    subcollections: {
      posts: {
        schema: z.object({
          title: z.string().min(1),
          likes: z.number().int().nonnegative(),
        }),
      },
    },
  },
});

const db = createDatabase(createAdminAdapter(getFirestore()), models);
const users = db.collections.users;
const ada = await users.create(
  { email: 'ada@example.com', profile: { displayName: 'Ada', visits: 0 } },
  'ada',
);
await ada.sub.posts.create({ title: 'Hello', likes: 0 });

// 검증된 입력, 타입이 있는 sentinel 필드, 엄격한 점 경로.
await ada.update({ 'profile.visits': increment(1) });

// 선언형 쿼리(기존 체이닝 `.where().orderBy().select().get()`도 함께 지원).
const activeUsers = await users.find({
  where: { 'profile.visits': { gte: 1 } },
  orderBy: { 'profile.visits': 'desc' },
  select: ['email', 'profile.displayName'],
}); // readonly { id: string; email: string; profile: { displayName: string } }[]

// 중첩 하위 컬렉션도 `db.groups`에 자동으로 등록됩니다.
const popularPosts = await db.groups.posts.find({
  where: { likes: { gte: 10 } },
});
```

### typed-firestore-odm (YAML 코드 생성)

```yaml
# models.yaml
schema: zod
types:
  Profile:
    type: object
    fields:
      displayName: { type: string, trim: true, min: 1 }
      visits: int = 0
models:
  users:
    fields:
      email: { type: string, format: email, trim: true, lowercase: true, immutable: true }
      profile: Profile
    indexes:
      - ['profile.visits desc', 'email asc']
    subcollections:
      posts:
        fields:
          title: { type: string, trim: true, min: 1 }
          likes: int = 0
```

```sh
pnpm exec typed-firestore-odm generate models.yaml -o src/db/models.gen.ts --indexes firestore.indexes.json --watch
# CI: 생성 파일이 없거나 최신이 아니면 실패합니다(아무것도 쓰지 않음)
pnpm exec typed-firestore-odm generate models.yaml -o src/db/models.gen.ts --indexes firestore.indexes.json --check
```

```ts
import { increment } from '@blueheartsworkshop/typed-firestore-odm';
import { createAdminAdapter } from '@blueheartsworkshop/typed-firestore-odm/admin';
import { getFirestore } from 'firebase-admin/firestore';
import { createTypedDatabase } from './db/models.gen';

const db = createTypedDatabase(createAdminAdapter(getFirestore()));
const users = db.collections.users;
const ada = await users.create(
  { email: 'ada@example.com', profile: { displayName: 'Ada', visits: 0 } },
  'ada',
);
await ada.sub.posts.create({ title: 'Hello', likes: 0 });

await ada.update({ 'profile.visits': increment(1) });

const activeUsers = await users.find({
  where: { 'profile.visits': { gte: 1 } },
  orderBy: { 'profile.visits': 'desc' },
  select: ['email', 'profile.displayName'],
});
```

생성된 모델은 일반 `defineModel` 코드이므로 YAML로 표현할 수 없는 로직에 `.extend({ writeFilters })`를 계속 사용할 수 있습니다. 문법과 생성되는 export는 [YAML 코드 생성](./yaml-codegen.ko.md)을 참고하세요.

### 비교에서 드러나는 점

- Raw SDK에서는 스키마, 컨버터 연결, 필드 경로 문자열이라는 세 가지 관심사를 직접 동기화해야 합니다. ODM은 하나의 모델 정의에서 입력/읽기 타입과 경로를 파생합니다.
- 두 접근 모두에서 `update`는 스키마 검증되지 않습니다(Standard Schema v1에는 부분 검증이 없습니다). 그래도 타입이 지정된 점 경로와 `increment()`는 업데이트 식을 더 안전하게 작성하게 해줍니다.
- ODM은 모델 계층과 런타임 의존성을 추가합니다. 프로젝트가 Raw 읽기/쓰기와 리스너만 필요하다면 그 계층이 비용만큼 가치를 내지 못할 수 있습니다.

## 마이그레이션 및 공존 참고

`typed-firestore-odm`은 이미 생성한 `Firestore` 인스턴스를 감쌉니다. Firebase를 초기화하거나 자격 증명을 소유하거나 앱 설정을 대체하지 않습니다.

```ts
const adapter = createAdminAdapter(getFirestore()); // 기존 Admin 인스턴스

const firestore = getFirestore(app); // 기존 Web 인스턴스
const webAdapter = createWebAdapter(firestore);
```

어댑터가 기존 인스턴스를 받으므로 도입은 점진적으로 할 수 있습니다.

1. **초기화는 그대로 유지합니다.** `initializeApp`, 에뮬레이터 설정, 인증, Security Rules를 이전처럼 계속 사용하세요. `createAdminAdapter(firestore)`와 `createWebAdapter(firestore)`는 전달한 인스턴스만 감쌉니다. [어댑터](./adapters.ko.md)를 참고하세요.
2. **컬렉션 단위로 도입합니다.** 한 컬렉션의 모델을 정의해 타입 지정 쓰기와 쿼리에 ODM을 사용하고, 다른 컬렉션은 Raw SDK 호출로 유지하세요. 둘은 같은 Firestore 문서를 읽고 쓰므로 별도 저장소나 데이터 마이그레이션이 필요 없습니다.
3. **Raw `onSnapshot` 리스너를 함께 사용합니다.** 실시간 UI나 오프라인 캐시 흐름을 위해 같은 `Firestore` 인스턴스에서 Web/Admin `onSnapshot` 호출을 유지하세요.

```ts
import { initializeApp } from 'firebase/app';
import { collection, getFirestore, onSnapshot } from 'firebase/firestore';
import { createWebAdapter } from '@blueheartsworkshop/typed-firestore-odm/web';
import { createTypedDatabase } from './db/models.gen';

const app = initializeApp(firebaseConfig);
const firestore = getFirestore(app);
const db = createTypedDatabase(createWebAdapter(firestore));

// ODM을 통한 타입 안전하고 검증된 쓰기.
await db.collections.users.create(
  { email: 'ada@example.com', profile: { displayName: 'Ada', visits: 0 } },
  'ada',
);

// 같은 문서에 대한 Raw Web SDK 실시간 리스너.
const unsubscribe = onSnapshot(collection(firestore, 'users'), snapshot => {
  for (const change of snapshot.docChanges()) {
    console.log(change.type, change.doc.id, change.doc.data());
  }
});
```

4. **새 코드부터 적용합니다.** 새 기능이나 가치가 큰 한 흐름(검증된 생성, 엄격한 쿼리, 소프트 삭제)에서 ODM을 먼저 사용하고 필요에 따라 기존 호출부를 마이그레이션하세요. 리스너, 오프라인 영속성 제어, SDK별 API처럼 ODM이 감싸지 않는 기능에는 Raw SDK 유틸리티를 유지하세요.
5. **Raw 읽기와 Raw 쓰기는 ODM 동작을 우회합니다.** ODM 컨버터는 직접 SDK 호출에서 실행되지 않습니다. Raw `onSnapshot`이나 `getDocs`는 주입된 `id`, `readFilters`/검증 없이 저장된 데이터를 반환하고, Raw `update`나 `set`은 `writeFilters`, 필드 보호, 스키마 검증을 우회합니다. ODM의 `update()`와 merge 쓰기는 의도적으로 스키마 검증하지 않으며, `immutableFields`/`ignoreAttributesAtUpdate`는 클라이언트 측 편의 기능이라는 점도 기억하세요. 보안 경계는 Firestore Security Rules로 강제하세요([컨버터](./converters.ko.md) 참고).
6. **어댑터별 동작을 존중합니다.** Web `create()`는 트랜잭션에서 실행되며 오프라인에서 실패할 수 있습니다. 메모리 어댑터는 에뮬레이터가 아닌 test double입니다. 실제 Firestore 동작에 기대기 전에 에뮬레이터 테스트를 실행하세요([어댑터](./adapters.ko.md) 참고).

이 경계 뒤의 내부 계층과 데이터 흐름은 [아키텍처](./architecture.ko.md)를, 모델과 쿼리를 직접 살펴보려면 [플레이그라운드](./playground.ko.md)를 참고하세요.
