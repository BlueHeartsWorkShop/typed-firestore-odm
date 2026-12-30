[English](./adapters.md)

# 어댑터

어댑터는 모델을 Firestore 구현체에 연결한다. 

관련 문서: [아키텍처](./architecture.ko.md) · [API 레퍼런스](./api.ko.md)

<GuideDiagram variant="adapter-matrix" locale="ko" />

## Admin SDK

서버, Cloud Functions, 스크립트용이다. Security Rules를 우회한다.

```ts
import { initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { createAdminAdapter } from '@blueheartsworkshop/typed-firestore-odm/admin';

initializeApp();
const adapter = createAdminAdapter(getFirestore());
```

## Web modular SDK

브라우저 등 클라이언트 앱용이다. Security Rules가 적용된다.

```ts
import { initializeApp } from 'firebase/app';
import { getFirestore } from 'firebase/firestore';
import { createWebAdapter } from '@blueheartsworkshop/typed-firestore-odm/web';

const app = initializeApp(firebaseConfig);
const adapter = createWebAdapter(getFirestore(app));
```

## Memory

단위 테스트용이다. emulator와 네트워크가 필요 없다. `@blueheartsworkshop/typed-firestore-odm/memory` 서브패스에서 import한다. 호환성을 위해 루트 `@blueheartsworkshop/typed-firestore-odm` export도 계속 제공한다.

```ts
import { createMemoryAdapter } from '@blueheartsworkshop/typed-firestore-odm/memory';
import { beforeEach, expect, it } from 'vitest';
import { User } from './models';

const adapter = createMemoryAdapter();
beforeEach(() => adapter.clear());

it('creates a user', async () => {
  await User.collection(adapter).create({ name: 'Ada', age: 36 }, 'ada');
  expect(adapter.dump().get('users/ada')).toMatchObject({ name: 'Ada' });
});
```

이것은 test double이며 emulator가 아니다.

- Security Rules, index 요구 사항, Firestore quota와 제한이 없다.
- 기록한 `Date`는 `Date`로 읽힌다. 실제 SDK는 `Timestamp`를 반환한다.
- 기본적으로 `undefined` 값을 거부한다. 값이 `undefined`인 속성을 건너뛰려면 `{ ignoreUndefinedProperties: true }`를 전달한다.
- `DocumentAlreadyExistsError`, `DocumentNotFoundError` 등 타입이 지정된 `OdmError` 하위 클래스의 오류를 던진다. 각 오류의 `.code`는 `OdmErrorCode` 타입이다.
- 쿼리 동작은 근사치다.

::: tip 메모리 어댑터의 낙관적 동시성 제어 (OCC)
메모리 어댑터는 트랜잭션 내에서 낙관적 동시성 제어(OCC)를 지원하며, 동시 수정 충돌 시 최대 5회까지 자동으로 재시도한다. 또한 테스트 설정 및 정리를 위한 `dump()`와 `clear()` 헬퍼를 제공한다.
:::

동작에 의존하기 전에 emulator에서 통합 테스트를 실행한다.

## 비교 및 지원 능력 (Capabilities)

모든 어댑터는 `adapter.capabilities`를 통해 지원 능력을 공개한다.

```ts
export interface AdapterCapabilities {
  readonly supportsBatchCreate: boolean;
  readonly supportsServerProjection: boolean;
  readonly supportsBatchGet: boolean;
  readonly maxBatchWrites: number;
  readonly maxBatchCreateWrites?: number | undefined;
}
```

| 기능 | Admin | Web | Memory |
| --- | --- | --- | --- |
| `kind` | `'admin'` | `'web'` | `'memory'` |
| Security Rules | 우회 | 적용 | 없음 |
| `createDocument` | 네이티브 `create` | 트랜잭션: 읽은 뒤 `set` | 존재 여부 검사 |
| 배치 | 네이티브 | `writeBatch`, `create`가 있으면 트랜잭션 | 메모리에서 원자적 commit |
| 트랜잭션 쓰기 | SDK 트랜잭션으로 전달 | 버퍼링 후 callback 종료 뒤 적용 | 버퍼링 후 충돌 검사 뒤 적용 |
| 트랜잭션에서 쓰기 후 읽기 | SDK 오류 | adapter의 `Error` | adapter의 `Error` |
| `create` 충돌 오류 | Firestore 코드 `6`(`ALREADY_EXISTS`) | `DocumentAlreadyExistsError`(`OdmError` 상속, `code: 'already-exists'`) | `DocumentAlreadyExistsError`(`OdmError` 상속, `code: 'already-exists'`) |
| `getDocuments(paths)` | 500개 단위 청크의 `db.getAll(...refs)` | 기본값은 `batchGetStrategy: 'getDoc'`(`getDoc` 최대 20개 병렬 호출). `{ batchGetStrategy: 'inQuery' }`를 전달하면 `where(documentId(), 'in', chunk)`를 사용한다(청크당 ID 30개, 동시 쿼리 최대 20개). | 메모리 맵 직접 조회 |
| `select(...fields)` | 네이티브 `query.select(...fields)` | `getDocs` 이후 클라이언트 필드 프로젝션 | 메모리 필드 프로젝션 |
| 집계(`count`/`sum`/`average`) | 네이티브 `query.aggregate(spec).get()` | 네이티브 `getAggregateFromServer(...)` | 필터된 문서 메모리 스캔 |
| 오프라인 쓰기 | — | `create`는 불가 | — |
| Timestamp 클래스 | Admin `Timestamp` | Web `Timestamp` | `MemoryTimestamp` |
| `supportsBatchCreate` | `true` | `false` | `true` |
| `supportsServerProjection` | `true` | `false` | `true` |
| `supportsBatchGet` | `true` | `false` (기본값) / `true` (`inQuery`) | `true` |
| `maxBatchWrites` | `500` | `500` | `500` |
| `maxBatchCreateWrites` | `undefined` | `20` (기본값) | `undefined` |

### 모든 adapter의 공통 동작

- `select()`를 여러 번 호출하면 마지막 호출이 적용된다.
- 빈 `select()`는 일치하는 문서를 데이터 `{}`로 반환한다.

Memory는 다음 두 경우에도 Firestore와 동작이 같다. `!= null`은 필드가 존재하고 `null`이 아닌 문서만 반환하며, 뒤에 지정한 `startAt` / `startAfter`(또는 `endAt` / `endBefore`)가 앞의 것을 대체한다.

### Web `create` 동작

<GuideDiagram variant="web-create-promotion" locale="ko" />

Web SDK에는 `create` 메서드가 없으므로 `doc.create`, `collection.create`, `create`가 포함된 배치는 트랜잭션으로 실행된다.

- 클라이언트에 `create` 권한뿐 아니라 대상 경로의 **읽기** 권한이 필요하다.
- 트랜잭션은 서버 연결이 필요하므로 오프라인에서는 이 호출들이 실패한다.
- `set`, `update`, `delete` 쓰기를 포함해 배치 전체가 트랜잭션이 된다.

`runTransaction` 안에서 Web adapter는 `tx.get()`으로 읽은 문서의 존재 여부를 기억해 `create` 검사 때 다시 읽지 않는다. 나머지 `create` 대상은 쓰기를 대기열에 넣기 전에 병렬로 읽는다. 충돌하면 `code: 'already-exists'`를 가진 `DocumentAlreadyExistsError`를 던진다.

Web과 memory adapter에서 배치는 한 번만 commit할 수 있다.

## 관측 가능성 (`OdmObserver`)

어댑터는 `OdmObserver`를 통해 선택적인 런타임 관측 가능성(Telemetry)을 지원한다.

```ts
export interface OdmOperationEvent {
  readonly adapter: 'admin' | 'web' | 'memory';
  readonly operation: string;
  readonly path?: string | undefined;
  readonly model?: string | undefined;
  readonly durationMs: number;
  readonly ok: boolean;
  readonly docCount?: number | undefined;
  readonly error?: unknown;
}

export interface OdmRetryEvent {
  readonly adapter: 'admin' | 'web' | 'memory';
  readonly operation: string;
  readonly attempt: number;
  readonly maxAttempts: number;
  readonly error: unknown;
  readonly path?: string | undefined;
  readonly model?: string | undefined;
}

export interface OdmObserver {
  onOperation?: ((event: OdmOperationEvent) => void) | undefined;
  onRetry?: ((event: OdmRetryEvent) => void) | undefined;
}
```

어댑터 생성 시 옵저버를 전달하거나 데이터베이스 레벨 텔레메트리에 연동하여 프로덕션 환경의 지연 시간, 연산 성공률, 트랜잭션 경합 재시도를 모니터링할 수 있다.

## 커스텀 어댑터

`FirestoreAdapter`를 구현한다.

```ts
interface FirestoreAdapter {
  readonly kind: 'admin' | 'web' | 'memory';
  readonly capabilities?: AdapterCapabilities | undefined;
  generateId(collectionPath?: string): string;
  getDocument(path: string): Promise<DocumentSnapshotLike>;
  getDocuments(paths: readonly string[]): Promise<DocumentSnapshotLike[]>;
  createDocument(path: string, data: Record<string, unknown>): Promise<void>;
  setDocument(path: string, data: Record<string, unknown>, options?: SetOptions): Promise<void>;
  updateDocument(path: string, data: Record<string, unknown>): Promise<void>;
  deleteDocument(path: string): Promise<void>;
  queryCollection(path: string, constraints?: readonly QueryConstraintSpec[]): Promise<DocumentSnapshotLike[]>;
  queryCollectionGroup(collectionId: string, constraints?: readonly QueryConstraintSpec[]): Promise<DocumentSnapshotLike[]>;
  aggregateCollection<TSpec extends AggregateSpec>(
    path: string,
    spec: TSpec,
    constraints?: readonly QueryConstraintSpec[],
  ): Promise<AggregateResult<TSpec>>;
  aggregateCollectionGroup<TSpec extends AggregateSpec>(
    collectionId: string,
    spec: TSpec,
    constraints?: readonly QueryConstraintSpec[],
  ): Promise<AggregateResult<TSpec>>;
  createBatch(): AdapterBatch;
  runTransaction<T>(callback: (transaction: AdapterTransaction) => T | Promise<T>): Promise<T>;
  encodeValue(value: unknown): unknown;
  nowTimestamp(): TimestampLike;
}
```

`kind`는 닫힌 union이므로 커스텀 어댑터도 세 값 중 하나를 지정해야 한다.

계약 체크리스트:

- 모든 쓰기 값과 쿼리 값에서 중첩된 것까지 ODM sentinel을 인코딩한다. `isFieldValueSentinel`로 판별한다(심벌로 브랜딩되어 있어 `__odmFieldValue` 문자열 일치만으로는 부족하다). 내부 인코더는 export하지 않는다.
- `createDocument`와 배치·트랜잭션의 `create`는 문서가 있으면 실패해야 한다.
- `updateDocument`는 문서가 없으면 실패해야 하며, 점이 포함된 key를 field path로 처리해야 한다.
- snapshot은 문서의 전체 `path`를 담아야 한다. `parentId`를 여기서 구한다.
- `where` / `orderBy`의 `__name__`은 문서 ID를 뜻한다.
- 배치는 원자적이어야 한다. 트랜잭션은 원자적이며 모든 읽기가 쓰기보다 먼저여야 한다.

흔한 사례는 기존 어댑터를 감싸는 것이다.

```ts
import type { FirestoreAdapter } from '@blueheartsworkshop/typed-firestore-odm';

export function withWriteLog(inner: FirestoreAdapter): FirestoreAdapter {
  return {
    ...inner,
    async setDocument(path, data, options) {
      console.log('set', path);
      await inner.setDocument(path, data, options);
    },
  };
}
```

이 예는 직접 `set` 호출만 기록하며 배치와 트랜잭션 쓰기는 기록하지 않는다. typed 작업은 어댑터를 객체 동일성으로 비교하므로 감싼 어댑터를 일관되게 사용한다.

## Emulator 통합 테스트

`tests/emulator/`는 같은 테스트 묶음을 Admin과 Web 어댑터에 대해 각각 Zod v4와 Valibot 모델로 실행한다.

필요 환경: Node.js 20 이상, pnpm, Java 런타임(최신 `firebase-tools`는 JDK 21 이상 필요).

```sh
pnpm install
pnpm test:emulator:exec
```

이 명령은 `npx`로 `firebase-tools emulators:exec`를 `demo-typed-firestore-odm` 프로젝트로 실행한다. `127.0.0.1:8080`에 Firestore를 띄우고(`firebase.json` 참고, 규칙은 `firestore.rules`), `pnpm test:emulator`를 실행한 뒤 종료한다. `demo-` 프로젝트 ID는 실제 Firebase 프로젝트나 credential이 필요 없다.

테스트를 반복하는 동안 emulator를 계속 띄워 두려면:

```sh
# terminal 1
npx firebase-tools emulators:start --only firestore --project demo-typed-firestore-odm
# terminal 2
pnpm test:emulator
```

테스트에서 `FIRESTORE_EMULATOR_HOST`의 기본값은 `127.0.0.1:8080`이다.

### CI

`.github/workflows/ci.yml`은 `main` push와 pull request에서 Node.js 22, pnpm 12, Temurin JDK 25로 실행한다.

```sh
pnpm install --frozen-lockfile
pnpm typecheck
pnpm build
pnpm check:release
pnpm test
pnpm test:emulator:exec
```
