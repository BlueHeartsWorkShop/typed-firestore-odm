[English](./comparison.md)

# 비교 가이드

<GuideDiagram variant="comparison-matrix" locale="ko" />

`@blueheartsworkshop/typed-firestore-odm` v0.6.0은 기존 Firestore 인스턴스에 스키마 검증, 타입 안전 쿼리, 문서 수명 주기 정책을 더합니다. 이 가이드는 Firebase SDK 직접 사용, Fireorm, Typesaurus를 비교하고 ODM을 컬렉션 단위로 도입하는 방법을 설명합니다.

관련 가이드 · [아키텍처](./architecture.ko.md) · [컨버터](./converters.ko.md) · [어댑터](./adapters.ko.md) · [YAML-First 가이드](./yaml-codegen.ko.md) · [플레이그라운드](./playground.ko.md)

## 1. 범위와 방법론

- ODM 기능은 v0.6.0을 기준으로 합니다. **엄격한 점 경로 타이핑**은 `where`, `orderBy`, `select`, `update`에 전달하는 `'profile.visits'` 같은 중첩 경로를 컴파일 타임에 검사한다는 뜻입니다.
- 생태계 비교 열은 각 도구의 문서에 나온 기능을 요약합니다. **애플리케이션 코드**는 라이브러리나 SDK의 기본 기능으로 팀이 해당 작업을 구현한다는 뜻입니다. 기능 지원 범위는 버전에 따라 달라질 수 있습니다. [Firebase SDK](https://firebase.google.com/docs/firestore) · [Fireorm 리포지토리](https://fireorm.js.org/classes/basefirestorerepository.html) · [Typesaurus 기능](https://typesaurus.com/about/features/) · [Typesaurus 쿼리](https://typesaurus.com/api/reading/query/)
- 크기 수치는 `pnpm build`로 빌드한 v0.6.0의 개별 ESM 산출물을 측정한 값입니다. 원본은 파일 바이트 수, Gzip은 `gzip -c <file>`의 출력 바이트 수이며, 1 kB는 1,000바이트입니다. 애플리케이션 크기는 임포트, 피어 의존성, 트리 셰이킹에 따라 달라집니다. 애플리케이션 성능 벤치마크와 비교 대상의 크기 측정값은 이 가이드의 범위 밖입니다.

## 2. `typed-firestore-odm`을 선택할 때

| 프로젝트 요구사항 | 선택 | 판단 기준 |
| --- | --- | --- |
| 서버, 브라우저, 테스트에서 Firestore 모델 공유 | **ODM 도입** | 모델을 한 번 정의하고 같은 어댑터 계약을 통해 Admin, Web, Memory를 사용합니다. 실제 SDK 동작은 에뮬레이터로 검증합니다. [어댑터](./adapters.ko.md) |
| 런타임 검증과 일관된 문서 수명 주기 | **ODM 도입** | Standard Schema v1, 타입 안전 경로, 읽기 마이그레이션, 쓰기 정책을 모델에 모읍니다. [컨버터](./converters.ko.md) |
| 단일 YAML 카탈로그에서 생성하고 저장소에 포함하는 Firestore 산출물 | **정적 코드 생성 사용** | TypeScript 모델, Rules, 인덱스, 픽스처를 함께 생성합니다. CI의 `--check`로 산출물과 원본의 불일치를 감지합니다. [YAML-First 가이드](./yaml-codegen.ko.md) |
| 애플리케이션 시작 시 YAML 모델 로드 | **`./yaml` 사용** | 런타임에 YAML을 Standard Schema v1 검증기로 컴파일합니다. 정적 코드 생성은 필드와 점 경로를 더 정밀하게 추론합니다. [아키텍처](./architecture.ko.md) |
| 실시간 구독 또는 오프라인 우선 Web 작업 | **Firebase SDK 병행** | 기존 인스턴스에서 `onSnapshot`과 Web SDK 캐시 제어를 사용합니다. ODM의 Web `create()`에는 온라인 트랜잭션이 필요합니다. [어댑터](./adapters.ko.md) |
| 작은 스크립트 또는 이미 정착한 클래스 기반이나 TypeScript 중심 모델 계층 | **컬렉션 단위로 도입 검토** | SDK는 직접 접근에 적합하고, Fireorm은 데코레이터를 적용한 클래스, Typesaurus는 타입 안전 컬렉션을 중심으로 합니다. 런타임 검증이나 공통 수명 주기가 필요한 컬렉션부터 시작합니다. |

::: tip 도입 범위
ODM과 네이티브 SDK는 같은 문서에서 함께 사용할 수 있습니다. 타입 안전 쿼리나 쓰기 검증이 바로 도움이 되는 컬렉션을 선정하고 [공존 단계](#coexistence)를 따릅니다.
:::

## 3. 기능 및 생태계 비교

| 기능 | `typed-firestore-odm` v0.6.0 | Firebase SDK (Admin / Web) | Fireorm | Typesaurus |
| --- | --- | --- | --- | --- |
| 런타임 검증 | Standard Schema v1(Zod, Valibot, ArkType 또는 다른 호환 검증기). 설정된 스키마로 읽기와 전체 문서 쓰기를 검증합니다. `fieldSchemas`를 설정하면 부분 쓰기에 Touched-Path 검증이 적용됩니다. | 컨버터와 쓰기 헬퍼에 검증기를 추가합니다. 업데이트는 컨버터를 거치지 않습니다. | 데코레이터를 적용한 엔티티와 `class-validator` 지원. | TypeScript 스키마와 타입 수준 검사. 런타임 검증은 애플리케이션 코드에서 추가합니다. |
| 런타임 간 이식성과 테스트 | Admin, Web, 프로세스 내 Memory 테스트 어댑터가 하나의 `FirestoreAdapter` 계약을 따릅니다. | Admin과 Web API가 각각 제공됩니다. 통합 테스트에는 Firestore Emulator를 사용합니다. | Admin 중심 리포지토리. | Admin과 Web에 공통 API를 제공합니다. |
| 중첩 모델과 필드 경로 | `defineSchema`, `doc.sub.*`, 재귀적 `db.groups`. 필터, 정렬, 프로젝션, 업데이트에 타입 안전 중첩 경로를 지원합니다. | 문서와 컬렉션 참조를 조합합니다. 쿼리와 프로젝션 경로는 문자열이나 SDK의 `FieldPath` 값입니다. | 데코레이터로 정의한 컬렉션과 서브컬렉션, 타입 안전 리포지토리 쿼리. | 타입 안전 스키마 트리, 서브컬렉션, 중첩 필드 쿼리. |
| 선언형 쿼리와 이름 있는 스코프 | `find`, `findOne`, `query(spec)`, 플루언트 빌더, 이름 있는 모델 `scopes`를 제공합니다. | SDK 쿼리 제약 조건. 재사용 필터는 애플리케이션 코드에서 조합합니다. | 플루언트 리포지토리 쿼리 빌더. | 콜백 헬퍼를 제공하는 타입 안전 쿼리 빌더. |
| 문서 변환과 읽기 마이그레이션 | 6개 컨버터 모드(`raw`, `get`, `create`, `set`, `update`, `archive`), 변환, 훅, 필터. 선언형 버전 마이그레이션은 읽기 중 실행되며 Firestore에 다시 쓰지 않습니다. | 매핑에 `FirestoreDataConverter`를 사용합니다. 버전 마이그레이션 정책은 애플리케이션 코드에서 구현합니다. | 리포지토리 기반 엔티티 매핑. 버전 마이그레이션 정책은 애플리케이션 코드에서 구현합니다. | JavaScript 네이티브 값으로 매핑합니다. 버전 마이그레이션 정책은 애플리케이션 코드에서 구현합니다. |
| 아카이브와 제자리 논리 삭제 | 트랜잭션으로 아카이브하고 복원합니다. `softDelete` 설정 시 `doc.softDelete()`와 `doc.restore()`는 기존 문서 경로를 유지합니다. `active()` 또는 `trashed()`로 조회합니다. | 아카이브 이동 또는 삭제 표시와 쿼리 필터를 애플리케이션 코드에서 구현합니다. | 리포지토리 삭제 API. 아카이브 이동과 명시적인 활성·삭제 문서 조회는 애플리케이션에서 구성합니다. | 컬렉션 삭제 API. 아카이브 이동과 명시적인 활성·삭제 문서 조회는 애플리케이션에서 구성합니다. |
| 커서 페이지네이션과 스트리밍 | `paginate()`는 페이지와 커서를 반환합니다. `stream()`은 페이지 단위로 가져온 결과를 비동기로 순회합니다. | 네이티브 커서 기능. Admin은 쿼리 스트리밍도 제공합니다. | 리포지토리 필터와 개수 제한. | `startAfter`, `limit` 같은 커서 헬퍼. |
| 작업 텔레메트리 | `OdmObserver`의 `onOperation`과 `onRetry`로 작업 시간, 결과, 트랜잭션 재시도를 관측합니다. | 애플리케이션 코드에서 SDK 작업을 계측합니다. | 애플리케이션 코드에서 리포지토리 호출을 계측합니다. | 애플리케이션 코드에서 컬렉션이나 쿼리 호출을 계측합니다. |
| 정적 YAML 코드 생성 | 단일 YAML에서 `generate`로 5종 아티팩트(TypeScript 모델 `models.gen.ts`, 순수 `.d.ts`(`--types-only` / `Register`), `firestore.rules`, `firestore.indexes.json`, 테스트 픽스처)를 생성합니다. `--watch`와 `--check`를 지원합니다. | 프로젝트 도구로 모델과 배포 산출물을 관리합니다. | 데코레이터를 적용한 TypeScript 엔티티. 다중 아티팩트 YAML 워크플로는 프로젝트 도구가 필요합니다. | TypeScript 스키마. 다중 아티팩트 YAML 워크플로는 프로젝트 도구가 필요합니다. |
| 코드 생성 없는 YAML 로딩 | Node `./yaml` 런타임 로더, 제로 의존성 Vite 플러그인(`./vite`), 브라우저/Edge 순수 런타임(`./yaml/runtime` — `node:fs`·`yaml` 파서 0KB)과 `Register` 정적 자동 완성을 지원합니다. | 애플리케이션 코드. | 애플리케이션 코드. | 애플리케이션 코드. |

::: warning 전체 문서 검증과 부분 쓰기 검증
쓰기 검증이 활성화되어 있고 문서 스키마가 설정된 경우, `create()`와 비병합 `set()`은 전체 문서를 검증합니다. `update()`와 병합 `set()`(`merge: true` 또는 `mergeFields`)은 `fieldSchemas` 설정 시 Touched-Path 부분 검증을 지원합니다. `'scores.*'` 같은 와일드카드는 경로 세그먼트 하나에 대응합니다. `unknownUpdatePath`는 일치하는 스키마가 없는 경로를 `'allow'`(기본값), `'strip'`, `'error'` 정책에 따라 처리합니다.

`update()`는 `{ profile: { visits: 1 }, 'profile.visits': 2 }`처럼 서로 겹치는 경로를 거부합니다. `onImmutableUpdate` 정책은 기본적으로 불변 필드를 제거하며, `'error'`로 설정하면 쓰기를 거부합니다. 병합 쓰기는 보호 필드와 병합 마스크의 해당 항목을 제거합니다. [컨버터](./converters.ko.md)
:::

### 그 밖의 Firestore 생태계 도구

| 프로젝트 | 주요 접근 방식 |
| --- | --- |
| **Fireschema** | 스키마에서 Firestore 타입과 Security Rules를 생성합니다. [Fireschema](https://github.com/yarnaimo/fireschema) |
| **FirelordJS / Firelord** | Web과 Admin SDK API를 위한 강한 타입 래퍼입니다. [FirelordJS](https://firelordjs.com/quick_start_admin/) |
| **Firebase SQL Connect** | 관계형 워크로드를 위한 관리형 PostgreSQL, GraphQL, 생성형 SDK를 제공합니다. [Firebase SQL Connect](https://firebase.google.com/docs/sql-connect) |

### 측정된 빌드 크기 (v0.6.0)

| 엔트리포인트 | ESM 출력 | 엔트리 (원본 / Gzip) | 공유 청크 포함 합계 (원본 / Gzip) |
| --- | --- | ---: | ---: |
| 코어 (`@blueheartsworkshop/typed-firestore-odm`) | `dist/index.mjs` | 3.09 kB / 0.99 kB | 246.79 kB / 56.26 kB |
| Admin 어댑터 (`./admin`) | `dist/adapters/admin.mjs` | 8.24 kB / 2.34 kB | 29.05 kB / 8.56 kB |
| Web 어댑터 (`./web`) | `dist/adapters/web.mjs` | 13.18 kB / 3.56 kB | 35.97 kB / 10.52 kB |
| Memory 어댑터 (`./memory`) | `dist/adapters/memory.mjs` | 31.21 kB / 7.52 kB | 54.01 kB / 14.47 kB |
| Zod 헬퍼 (`./zod`) | `dist/zod/index.mjs` | 0.79 kB / 0.35 kB | 2.81 kB / 1.00 kB |
| YAML 런타임 — 브라우저/Edge (`./yaml/runtime`) | `dist/yaml/runtime.mjs` | 0.12 kB / 0.12 kB | 256.56 kB / 58.57 kB |
| YAML 런타임 — Node (`./yaml`) | `dist/yaml/index.mjs` | 285.13 kB / 66.01 kB | 541.57 kB / 124.47 kB |
| Vite / Rollup 플러그인 (`./vite`) | `dist/vite/index.mjs` | 368.17 kB / 86.63 kB | 368.17 kB / 86.63 kB |
| 코드 생성 (`./codegen`) | `dist/codegen/index.mjs` | 388.83 kB / 90.59 kB | 388.83 kB / 90.59 kB |

::: info 산출물에 포함되는 코드
코어는 Firebase SDK와 검증기 패키지로부터 독립적입니다. 선택형 피어 의존성(`firebase-admin`, `firebase`, `zod`, `valibot`)은 측정 대상 산출물의 범위 밖입니다. `tsdown`이 엔트리포인트 간 공유 런타임 청크를 중복 제거하므로 코어와 `./yaml/runtime`을 함께 사용해도 공유 청크는 한 번만 포함됩니다. `./yaml/runtime`에는 `node:fs`와 `yaml` 파서가 전혀 포함되지 않으며, `./vite`와 `./codegen`은 빌드 및 CI 전용입니다. [엔트리포인트 격리](./architecture.ko.md)
:::

## 4. 코드 나란히 비교

세 예제 모두 초기화된 Admin SDK를 사용합니다. 각 예제는 `users/{userId}/posts`를 모델링하고 Zod로 전체 문서 쓰기를 검증한 뒤, `profile.visits`를 원자적으로 증가시키고 해당 중첩 필드로 사용자를 조회하면서 정렬과 프로젝션을 적용합니다.

### Firebase SDK 직접 사용

컨버터는 `set()`과 읽기에서 전체 문서를 검증합니다. `update()`는 컨버터를 거치지 않습니다. 프로젝션에는 컨버터를 연결하지 않은 참조를 사용해 전체 문서 파서에 일부 필드만 전달되는 상황을 피합니다. [Firebase 컨버터 API](https://firebase.google.com/docs/reference/js/firestore.firestoredataconverter)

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

await users.doc('ada').update({ 'profile.visits': FieldValue.increment(1) });

const activeUsers = await db
  .collection('users')
  .where('profile.visits', '>=', 1)
  .orderBy('profile.visits', 'desc')
  .select('email', 'profile.displayName')
  .get();
```

### typed-firestore-odm (TypeScript)

`defineSchema`로 계층을 정의하고 타입 안전 쿼리 경로를 사용할 수 있습니다. 부분 쓰기에서 해당 경로에 전달되는 리터럴 값을 검사하도록 `fieldSchemas`에 `visits` 검증기를 재사용합니다. 어댑터는 `increment(1)`을 Firestore 변환 연산으로 바꿉니다. 연산 결과는 Firestore가 계산합니다.

```ts
import { z } from 'zod';
import { createDatabase, defineSchema, increment } from '@blueheartsworkshop/typed-firestore-odm';
import { createAdminAdapter } from '@blueheartsworkshop/typed-firestore-odm/admin';
import { getFirestore } from 'firebase-admin/firestore';

const visitCount = z.number().int().nonnegative();

const models = defineSchema({
  users: {
    schema: z.object({
      email: z.string().email(),
      profile: z.object({
        displayName: z.string().min(1),
        visits: visitCount,
      }),
    }),
    fieldSchemas: { 'profile.visits': visitCount },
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

await ada.update({ 'profile.visits': increment(1) });

const activeUsers = await users.find({
  where: { 'profile.visits': { gte: 1 } },
  orderBy: { 'profile.visits': 'desc' },
  select: ['email', 'profile.displayName'],
});

const popularPosts = await db.groups.posts.find({
  where: { likes: { gte: 10 } },
});
```

### typed-firestore-odm (YAML 코드 생성)

`visits`의 `validateOnUpdate: true`는 `profile.visits`에 대한 Touched-Path 검증기를 생성합니다. 로컬에서 아티팩트를 생성하고 CI에서는 같은 명령에 `--check`를 추가합니다.

```yaml
# models.yaml
schema: zod
types:
  Profile:
    type: object
    fields:
      displayName: { type: string, min: 1 }
      visits: { type: int, min: 0, validateOnUpdate: true }
models:
  users:
    fields:
      email: { type: string, format: email }
      profile: Profile
    indexes:
      - ['profile.visits desc', 'email asc']
    subcollections:
      posts:
        fields:
          title: { type: string, min: 1 }
          likes: { type: int, min: 0 }
```

```sh
pnpm exec typed-firestore-odm generate models.yaml -o src/db/models.gen.ts \
  --rules firestore.rules --indexes firestore.indexes.json --fixtures src/db/models.fixtures.ts
pnpm exec typed-firestore-odm generate models.yaml -o src/db/models.gen.ts \
  --rules firestore.rules --indexes firestore.indexes.json --fixtures src/db/models.fixtures.ts --check
```

::: warning 생성된 Firestore 산출물
CLI는 Rules와 인덱스 출력 파일 전체를 교체합니다. 이 YAML 예제에는 접근 표현식이 없으므로 생성된 Rules는 클라이언트 접근을 거부합니다. 생성된 Rules를 배포하기 전에 YAML에 의도한 접근 정책을 설정합니다. [YAML-First 가이드](./yaml-codegen.ko.md)
:::

생성된 `createTypedDatabase`에 동일한 어댑터와 쿼리 API를 사용합니다.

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

### 예제별 차이

- **SDK:** 모델 스키마, 컨버터 연결, 쿼리 경로를 명시적으로 관리합니다. SDK를 직접 사용하는 부분 업데이트에 런타임 검증이 필요하면 쓰기 헬퍼를 추가합니다.
- **TypeScript ODM:** 모델이 페이로드, 경로, 프로젝션의 타입을 제공합니다. 설정된 필드 스키마가 쓰기 대상 경로를 검증합니다.
- **YAML 코드 생성:** YAML에서 모델 정의, 검증 설정, 배포 산출물을 생성합니다. 생성된 모델에도 `.extend()`로 TypeScript 훅과 필터를 추가할 수 있습니다. [YAML-First 가이드](./yaml-codegen.ko.md)

## 5. 점진적 마이그레이션과 공존 {#coexistence}

1. **초기화된 인스턴스를 재사용합니다.** 기존 Admin 또는 Web Firestore 인스턴스를 `createAdminAdapter()` 또는 `createWebAdapter()`에 전달합니다. Firebase 초기화, 인증, 에뮬레이터 설정은 기존 위치에서 관리합니다. [어댑터](./adapters.ko.md)
2. **컬렉션 하나로 시범 도입합니다.** 배포된 컬렉션 이름, 문서 형태, 서브컬렉션 경로와 모델을 맞춥니다. 쓰기 검증이나 타입 안전 쿼리처럼 한 가지 작업에 ODM을 사용합니다. 필요하면 버전 기반 읽기 마이그레이션으로 기존 문서를 메모리에서 정규화합니다. [컨버터](./converters.ko.md)
3. **실시간 구독은 네이티브 SDK로 유지합니다.** 아래 Web 예제는 같은 Firestore 인스턴스에서 네이티브 리스너와 `users.create()` 같은 타입 안전 작업을 위한 ODM 컬렉션을 함께 제공합니다. 구독이 필요 없어지면 `unsubscribe()`를 호출합니다.

```ts
import { collection, onSnapshot, type Firestore } from 'firebase/firestore';
import { createWebAdapter } from '@blueheartsworkshop/typed-firestore-odm/web';
import { createTypedDatabase } from './db/models.gen';

export function watchUsers(firestore: Firestore) {
  const db = createTypedDatabase(createWebAdapter(firestore));

  const unsubscribe = onSnapshot(collection(firestore, 'users'), snapshot => {
    for (const change of snapshot.docChanges()) {
      console.log(change.type, change.doc.id, change.doc.data());
    }
  });

  return { users: db.collections.users, unsubscribe };
}
```

4. **여러 쓰기 경로를 고려합니다.** SDK 직접 호출은 ODM의 검증, 마이그레이션, 필터, 필드 보호를 거치지 않습니다. 공통 데이터 규칙은 Web 클라이언트에 대해서는 Security Rules로, Admin 호출에 대해서는 신뢰할 수 있는 서버 쓰기 경로에서 적용합니다. SDK 스냅샷은 저장된 데이터를 반환하며 문서 ID는 `snapshot.id`에 별도로 제공합니다.
5. **대상 SDK에서 검증합니다.** 모델과 쿼리를 빠르게 테스트할 때는 Memory를 사용하고, SDK 동작과 Rules는 에뮬레이터에서 검증합니다. Web `create()`에는 서버 연결과 트랜잭션에서 대상 문서를 읽을 권한이 필요합니다. [어댑터](./adapters.ko.md)

내부 데이터 흐름과 대화형 쿼리 예제는 [아키텍처](./architecture.ko.md)와 [플레이그라운드](./playground.ko.md)를 참고하세요.
