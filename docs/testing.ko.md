[English](./testing.md)

# 테스팅

`createMemoryAdapter()` 단위 테스트, Admin/Web 이중 어댑터 Firestore Emulator 통합 테스트, `vitest bench` 회귀 추적, 릴리스 전 검증 절차를 정리한 가이드다.

관련 문서: [API 레퍼런스](./api.ko.md) · [어댑터](./adapters.ko.md) · [컨버터](./converters.ko.md) · [스키마 및 마이그레이션](./schemas-and-migrations.ko.md) · [트랜잭션 및 오류](./transactions-and-errors.ko.md) · [쿼리 및 성능](./queries-and-performance.ko.md)

---

## 1. 어댑터 검증 매트릭스 (`MemoryAdapter` vs `Firestore Emulator / 프로덕션`)

`createMemoryAdapter()`(`src/adapters/memory.ts`)는 단위 테스트용으로 빠르고 결정론적인 test double이지만 Firestore 에뮬레이터 대체재가 아니다. 이 표를 기준으로 각 핵심 동작을 올바른 계층에서 검증한다.

| 기능 / 동작 | `MemoryAdapter` (`tests/unit`) | `Firestore Emulator` (`tests/emulator`) | 프로덕션 Firestore |
| --- | --- | --- | --- |
| 스키마 검증(`create`, 비-merge `set`, `get`) | **정확** | **정확** | **정확** |
| 컨버터 파이프라인(6개 모드 + `toFirestoreRestore`) | **정확** | **정확** | **정확** |
| 필드 보호(`id`, `immutableFields`, `ignoreAttributesAtUpdate`, 중첩 경로) | **정확** | **정확** | **정확** |
| FieldValue 센티널(`serverTimestamp`, `increment`, `arrayUnion`, `arrayRemove`, `deleteField`) | **시뮬레이션** (`MemoryTimestamp`, 배열 비교) | **정확** (실제 SDK 인코딩 및 서버 해석) | **정확** |
| 쿼리 필터·정렬·`limit`/`limitToLast`·커서(`startAt`/`startAfter`/`endAt`/`endBefore`) | **근사치** (`valueRank` 정렬, 부등호 필드 자동 추가) | **정확** (일부 다중 필드 인덱스 검사 제외) | **정확** |
| `getMany(ids)` 순서 보존, 중복, 누락 문서(`undefined`) | **정확** (`Map` 조회) | **정확** (`Admin getAll` 및 `Web 30개 in-청크`) | **정확** |
| `count()` / `sum()` / `average()` / `aggregate()` | **시뮬레이션** (메모리 필터 문서 스캔, 유한 숫자만 누적) | **정확** (서버 집계 RPC) | **정확** |
| `select(...fields)` 프로젝션 및 기본 `validate: false` | **정확** (`projectFields` + `resolveReadOptions`) | **정확** (Admin 네이티브 vs Web 클라이언트 프로젝션) | **정확** |
| `paginate()` 및 `stream()` (`__name__`의 `id` vs `path`) | **정확** | **정확** | **정확** |
| `bulkCreate` / `bulkUpdate` / `bulkDelete` 청킹 및 `RangeError` 경계 | **정확** | **정확** (Web `bulkCreate` 트랜잭션 경로 포함) | **정확** |
| 트랜잭션 읽기 우선 쓰기(read-before-write) 강제 | **정확** (`Error('Transaction reads must precede writes')`) | **정확** (Admin은 SDK 오류, Web은 어댑터 오류) | **정확** |
| 트랜잭션 충돌 감지 및 재시도 | **시뮬레이션** (스냅샷 참조 동등성 기준 최대 **5회**) | **실제** 백엔드 경합 및 재시도 | **실제** 분산 경합 |
| Firestore **Security Rules** | **미검증** | **검증 가능** (비개방 규칙 로드 시) | **강제 적용** |
| **복합 인덱스** 및 `COLLECTION_GROUP` 인덱스 오류 | **미검증** | **부분 검증** *(`firestore.indexes.json` 없이도 실행되는 쿼리 존재)* | **엄격 강제** (`FAILED_PRECONDITION`) |
| `in`/`array-contains-any` 30개 한도, `not-in` 10개 한도 | **미강제** | **정확** | **강제 적용** |
| **`Timestamp` vs `Date` 반환 타입** | `Date`는 **`Date`** 유지; `serverTimestamp()`는 `MemoryTimestamp` 반환 | 실제 Admin/Web `Timestamp` | 실제 Admin/Web `Timestamp` |
| **`undefined` 속성 거부** | **미거부** | **거부** (`ignoreUndefinedProperties` 제외) | **거부** |
| **SDK 오류 코드**(Admin `5`/`6`, Web `'not-found'`/`'already-exists'`) | 일반 `Error` (`.code` 없음) | 실제 SDK 오류 코드 | 실제 SDK 오류 코드 |
| **문서 크기 1 MiB 한도** | **미강제** | **강제 적용** | **강제 적용** |
| **배치/트랜잭션 페이로드 10 MiB 한도** | **미강제** | **강제 적용** | **강제 적용** |
| **배치당 500쓰기 한도**(어댑터 직접 배치) | **미강제** (`Collection.bulk*`는 `chunkSize <= 500` 강제) | **강제 적용** | **강제 적용** |

> [!CAUTION]
> **Emulator로도 놓칠 수 있는 두 가지 공백:**
> 1. 로컬 Firestore Emulator는 프로덕션만큼 모든 누락 복합 인덱스나 `COLLECTION_GROUP` 오버라이드를 엄격히 거부하지 않는다. 새 쿼리 패턴 배포 전 반드시 스테이징 Firebase 프로젝트에서 `firestore.indexes.json`을 검증한다.
> 2. 이 저장소의 기본 `firestore.rules`는 데모 테스트 전용 개방 규칙(`allow read, write: if true;`)이다. 프로덕션에 **절대** 배포하지 말고 앱 저장소에서 별도의 Security Rules 테스트를 작성한다.

---

## 2. `createMemoryAdapter()` 단위 테스트 패턴

단위 테스트는 `tests/unit/`에 위치하며 JVM, 네트워크, 에뮬레이터 없이 `pnpm test`(`vitest run tests/unit`)로 즉시 실행된다.

### 테스트별 어댑터 격리

테스트마다 새 어댑터를 생성하거나 `beforeEach`에서 `adapter.clear()`를 호출한다. `adapter.dump()`는 **깊은 복사된 `Map<string, DocumentData>`**를 반환하므로 반환값이나 중첩 객체를 수정해도 내부 저장소에 영향을 주지 않는다.

```ts
import { beforeEach, describe, expect, it } from 'vitest';
import { createMemoryAdapter } from '@blueheartsworkshop/typed-firestore-odm';
import type { MemoryAdapter } from '@blueheartsworkshop/typed-firestore-odm';
import { User } from './models';

describe('User service', () => {
  let adapter: MemoryAdapter;

  beforeEach(() => {
    adapter = createMemoryAdapter();
  });

  it('creates a user without leaking state between tests', async () => {
    const users = User.collection(adapter);
    const doc = await users.create({ name: 'Ada', role: 'admin' }, 'ada');
    expect(doc.id).toBe('ada');
    expect(adapter.dump().get('users/ada')).toMatchObject({ name: 'Ada', role: 'admin' });
  });
});
```

### 결정론적 시간 및 문서 ID

`MemoryTimestamp.now()`는 `Date.now()`를 호출하고 `generateId()`는 `globalThis.crypto.getRandomValues()`로 20자 영숫자 ID를 생성한다(`src/adapters/memory.ts`). 단위 테스트에서는 둘 다 제어할 수 있다.

```ts
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createMemoryAdapter } from '@blueheartsworkshop/typed-firestore-odm';
import { Order } from './models';

describe('deterministic timestamps and IDs', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('records predictable timestamps and sequential IDs', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-27T00:00:00.000Z'));

    const adapter = createMemoryAdapter();
    let seq = 0;
    vi.spyOn(adapter, 'generateId').mockImplementation(() => `order-${++seq}`);

    const order = await Order.collection(adapter).create({ total: 42 });
    expect(order.id).toBe('order-1');
    const raw = await order.getRaw();
    expect((raw?.createdAt as { toMillis(): number }).toMillis()).toBe(Date.parse('2026-12-27T00:00:00.000Z'));
  });
});
```

### `SchemaValidationError` 테스트

`adapter.setDocument()`로 `ConverterPipeline` 쓰기 검증을 우회해 손상된 문서나 레거시 문서를 직접 주입한 뒤 `SchemaValidationError`와 `.issues`를 검증한다.

```ts
import { expect, it } from 'vitest';
import { createMemoryAdapter, SchemaValidationError } from '@blueheartsworkshop/typed-firestore-odm';
import { User } from './models';

it('throws SchemaValidationError with structured issues on corrupt stored data', async () => {
  const adapter = createMemoryAdapter();
  await adapter.setDocument('users/corrupt', { name: '', score: -5 });

  await expect(User.collection(adapter).doc('corrupt').get()).rejects.toThrow(SchemaValidationError);

  try {
    await User.collection(adapter).doc('corrupt').get();
  } catch (error) {
    expect(error).toBeInstanceOf(SchemaValidationError);
    expect((error as SchemaValidationError).issues.length).toBeGreaterThan(0);
  }
});
```

### `readFilters` 및 지연 마이그레이션 테스트

구버전 스키마 문서를 어댑터에 직접 저장하고, `get()`은 v2 형태로 변환해 반환하면서 `getRaw()`는 명시적 재기록 전까지 원본을 그대로 보존하는지 확인한다.

```ts
import { expect, it } from 'vitest';
import { z } from 'zod/v4';
import { createMemoryAdapter, defineModel } from '@blueheartsworkshop/typed-firestore-odm';

const User = defineModel({
  name: 'users',
  schemas: {
    base: z.object({
      id: z.string(),
      fullName: z.string(),
      schemaVersion: z.literal(2),
    }),
  },
  readFilters: [
    data => {
      if (data.schemaVersion === 2) return data;
      return {
        ...data,
        fullName: `${String(data.firstName ?? '')} ${String(data.lastName ?? '')}`.trim(),
        schemaVersion: 2,
      };
    },
  ],
});

it('upgrades legacy v1 documents lazily on read without mutating storage', async () => {
  const adapter = createMemoryAdapter();
  await adapter.setDocument('users/legacy', { firstName: 'Ada', lastName: 'Lovelace' });

  await expect(User.collection(adapter).doc('legacy').get()).resolves.toEqual({
    id: 'legacy',
    fullName: 'Ada Lovelace',
    schemaVersion: 2,
  });
  await expect(User.collection(adapter).doc('legacy').getRaw()).resolves.toEqual({
    firstName: 'Ada',
    lastName: 'Lovelace',
  });
});
```

### `ArchiveCollection` 및 트랜잭션 테스트

```ts
import { expect, it } from 'vitest';
import { createMemoryAdapter, DocumentNotFoundError, transaction } from '@blueheartsworkshop/typed-firestore-odm';
import { User } from './models';

it('archives, restores, and purges documents atomically', async () => {
  const adapter = createMemoryAdapter();
  const users = User.collection(adapter);
  const archive = users.archiveCollection(); // 형제 컬렉션: archived_users

  const ada = await users.create({ name: 'Ada', score: 10 }, 'ada');
  await ada.archive(archive);

  await expect(ada.get()).resolves.toBeUndefined();
  await expect(archive.get('ada')).resolves.toMatchObject({ name: 'Ada', score: 10 });

  const restored = await archive.restore('ada', users);
  expect(restored.path).toBe('users/ada');
  await expect(archive.get('ada')).resolves.toBeUndefined();

  await expect(archive.restore('missing', users)).rejects.toBeInstanceOf(DocumentNotFoundError);
});

it('enforces read-before-write inside transactions', async () => {
  const adapter = createMemoryAdapter();
  const users = User.collection(adapter);
  const a = await users.create({ name: 'A', score: 1 }, 'a');
  const b = await users.create({ name: 'B', score: 2 }, 'b');

  await expect(
    transaction.run(adapter, async tx => {
      tx.update(a, { score: 10 });
      await tx.get(b); // 쓰기 이후 읽기 금지!
    }),
  ).rejects.toThrow('Transaction reads must precede writes');
});
```

### 회귀 테스트 레시피: 레거시 문서 + `increment()`

Firestore는 숫자가 아닌 기존 값에 `increment()`를 쓰면 실패하는 대신 피연산자로 덮어씁니다. 레거시 형태를 시드하고 검증되지 않은 경로와 검증된 경로의 차이를 확인하세요.

```ts
import { createMemoryAdapter, increment, SchemaValidationError } from '@blueheartsworkshop/typed-firestore-odm';

it('레거시 문자열 카운터의 조용한 초기화를 감지한다', async () => {
  const resets: NonNumericIncrementInfo[] = [];
  const adapter = createMemoryAdapter({ onNonNumericIncrement: info => resets.push(info) });
  const users = User.collection(adapter);

  // 스키마가 거부할 원시 레거시 데이터를 시드합니다.
  await adapter.setDocument('users/ada', { profile: { visits: '42' } });

  // 읽기: validate:false는 손상을 숨기고 validate:true는 드러냅니다.
  await expect(users.doc('ada').get({ validate: false })).resolves.toMatchObject({ profile: { visits: '42' } });
  await expect(users.doc('ada').get({ validate: true })).rejects.toBeInstanceOf(SchemaValidationError);

  // fieldSchemas가 없으면 성공하며, Firestore 의미론에 따라 '42'가 1로 대체됩니다.
  await users.doc('ada').update({ 'profile.visits': increment(1) });
  expect(adapter.dump().get('users/ada')).toMatchObject({ profile: { visits: 1 } });
  expect(resets).toEqual([{ path: 'users/ada', field: 'profile.visits', previous: '42', operand: 1 }]);
});
```

- `onNonNumericIncrement`는 `{ path, field, previous, operand }`를 받습니다. 쓰기는 여전히 Firestore 의미론(피연산자가 값을 대체)을 따르며 훅은 이를 드러낼 뿐입니다. 필드가 없을 때는 호출되지 않습니다.
- `fieldSchemas: { 'profile.visits': z.number() }`가 있어도 저장된 값을 읽지 않으므로 같은 `update()`는 통과합니다(센티널이 숫자 필드에 유효). 테스트에서는 훅으로 레거시 데이터를 잡고, 마이그레이션 기간에는 읽기 측 검증을 켜 두세요.

### `MemoryAdapter` 쿼리 동작 세부사항

단위 테스트 디버깅 시 `src/adapters/memory.ts`의 다음 구현을 참고한다.
- **`valueRank` 이종 타입 정렬:** `undefined (-1) < null (0) < boolean (1) < number (2) < Date/Timestamp (3) < string (4) < Uint8Array (5) < Array (6) < Map (7)`. `NaN`은 모든 유한 숫자보다 앞에 정렬된다.
- **커서 인자 개수 검사:** 커서 값 개수가 `Math.max(explicitOrder.length, 1)`을 초과하면 `Error('Too many cursor values')`를 던진다.
- **`orderBy` 없는 `limitToLast`:** `Error('limitToLast requires orderBy')`를 던진다.
- **트랜잭션 충돌 시뮬레이션:** 참조 동등성(`initial.get(path) === store.get(path)`)으로 최대 5회 재시도 후 실패 시 `Error('Transaction conflicted with concurrent writes')`를 던진다.

---

## 7. YAML 기반 테시드 시딩

YAML `seeds:` 선언은 `seedDatabase`를 통해 `MemoryAdapter` 또는 Firestore Emulator에 선언적으로 로드할 수 있습니다.

```ts
import { loadModels, seedDatabase } from '@blueheartsworkshop/typed-firestore-odm/yaml';
import { createMemoryAdapter } from '@blueheartsworkshop/typed-firestore-odm';
import { createAdminAdapter } from '@blueheartsworkshop/typed-firestore-odm/admin';

const { config } = loadModels('./models.yaml'); // 또는 loadModelsFromFile / loadModelsFromDir

// MemoryAdapter: idempotent upsert (기본 모드)
const memAdapter = createMemoryAdapter();
await seedDatabase(config, memAdapter, { mode: 'upsert' });

// MemoryAdapter: 기존 문서 건너뛰기
await seedDatabase(config, memAdapter, { mode: 'skip-existing' });

// MemoryAdapter: 모든 문서 덮어쓰기
await seedDatabase(config, memAdapter, { mode: 'overwrite' });

// Firestore Emulator: `FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 pnpm test:emulator` 실행 시
const adminAdapter = createAdminAdapter(/* emulator firestore */);
await seedDatabase(config, adminAdapter, { mode: 'set' });
```

**CLI 동등 명령어:**

```sh
# Dry-run: 실제 작성 없이 시드할 문서 목록 출력
pnpm exec typed-firestore-odm seed --dry-run

# 모드 지정: upsert | skip-existing | overwrite
pnpm exec typed-firestore-odm seed models.yaml --mode upsert
```

모델을 생성하는 YAML에서 테스트 픽스처도 생성할 수 있습니다. 다음 모델을 `models.yaml`로 저장합니다.

```yaml
users:
  fields:
    email: string(email)
    age: { type: int, min: 0 }
```

```sh
pnpm exec typed-firestore-odm generate models.yaml \
  --out src/db/models.gen.ts --fixtures src/db/models.fixtures.ts
```

빌드 스크립트에서는 코드젠 엔트리포인트를 호출합니다. `modelsImportPath`는 픽스처 파일 기준 상대 경로로 지정합니다.

```ts
import { generateFixtures, parseModelsYaml } from '@blueheartsworkshop/typed-firestore-odm/codegen';
import { readFileSync, writeFileSync } from 'node:fs';

const config = parseModelsYaml(readFileSync('models.yaml', 'utf8'));
writeFileSync('src/db/models.fixtures.ts', generateFixtures(config, {
  modelsImportPath: './models.gen',
}));
```

`users` 키에서 `createUsersFixture(overrides?: Partial<Users>): Users`와 `createUsersCreateInputFixture(overrides?: Partial<UsersCreateInput>): UsersCreateInput`을 생성합니다. 서브컬렉션 팩토리 이름에는 상위 모델 키가 포함됩니다. 재정의는 얕게 적용합니다. ID 주입을 사용하면 읽기 픽스처에 `id: 'fixture-id'`가 들어갑니다. `writeOnly` 필드가 있는 모델을 포함해 쓰기 파이프라인을 테스트할 때는 생성 입력 팩토리를 사용하세요.

```ts
import { expect, it } from 'vitest';
import { createMemoryAdapter, SchemaValidationError } from '@blueheartsworkshop/typed-firestore-odm';
import { usersModel } from './models.gen';
import { createUsersCreateInputFixture, createUsersFixture } from './models.fixtures';

it('validates generated fixtures at the read and create boundaries', async () => {
  const adapter = createMemoryAdapter();
  const users = usersModel.collection(adapter);
  const input = createUsersCreateInputFixture({ age: 30 });
  const doc = await users.create(input, 'fixture-id');

  await expect(doc.getOrThrow()).resolves.toEqual(
    expect.objectContaining(createUsersFixture({ email: input.email, age: 30 })),
  );
  await expect(users.create(createUsersCreateInputFixture({ age: -1 }), 'invalid'))
    .rejects.toThrow(SchemaValidationError);
});
```

선택한 스키마 단계에 버전 필드가 있고 설정된 버전을 허용하면 팩토리가 그 버전을 사용합니다. 마이그레이션을 테스트하려면 어댑터에 이전 버전의 저장 형태를 직접 넣은 뒤 `get()`과 `getRaw()`를 비교하세요. ODM을 통해 생성하면 현재 버전이 기록됩니다.

---

## 4. Firestore Emulator 통합 테스트

통합 테스트는 `tests/emulator/`에 위치하며 `describe.each(['admin', 'web'] as const)`로 모든 테스트를 **`createAdminAdapter`와 `createWebAdapter` 양쪽 모두**에서 실행한다.

### 저장소 설정 (`firebase.json` 및 `firestore.rules`)

`firebase.json`:

```json
{
  "firestore": {
    "rules": "firestore.rules"
  },
  "emulators": {
    "firestore": {
      "port": 8080,
      "host": "127.0.0.1"
    }
  }
}
```

`firestore.rules`:

```
rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    match /{document=**} {
      // These rules are for the demo emulator project only.
      allow read, write: if true;
    }
  }
}
```

에뮬레이터 테스트는 `projectId = 'demo-typed-firestore-odm'`을 사용한다. `demo-` 접두사 덕분에 클라우드 인증이나 실제 Firebase 프로젝트 없이 완전 오프라인으로 동작한다.

### 일회성 vs 상시 실행 Emulator 워크플로

| 워크플로 | 실행 명령 | 적합한 상황 |
| --- | --- | --- |
| **일회성(CI / 단일 실행)** | `pnpm test:emulator:exec` | `npx --yes firebase-tools emulators:exec --only firestore --project demo-typed-firestore-odm 'pnpm test:emulator'` 실행. 에뮬레이터 기동·테스트·종료를 자동 수행. |
| **상시 실행(로컬 반복 개발)** | 터미널 1: `npx firebase-tools emulators:start --only firestore --project demo-typed-firestore-odm`<br>터미널 2: `FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 pnpm test:emulator` | 에뮬레이터 테스트 수정 시 JVM 기동 대기 시간을 제거. |

### 병렬·반복 실행을 위한 네임스페이스 격리

상시 실행 에뮬레이터는 실행 간 데이터를 유지하며 **`CollectionGroup` 쿼리는 데이터베이스 전역에 적용**되므로, 에뮬레이터 테스트에서 `'users'`나 `'comments'` 같은 고정 컬렉션명을 절대 재사용하지 않는다. `beforeEach`마다 고유 접두사를 생성한다(`tests/emulator/io-optimizations.test.ts`):

```ts
import { randomUUID } from 'node:crypto';
import { beforeEach } from 'vitest';

beforeEach(() => {
  // 하이픈을 제거해 두 어댑터 모두에서 깔끔한 단일 세그먼트 컬렉션 ID를 보장한다.
  models = createModels(`io_${randomUUID().replaceAll('-', '')}`);
});
```

또한 Vitest가 열린 핸들로 멈추지 않도록 `afterAll`에서 **양쪽 SDK 모두** 정리한다.

```ts
afterAll(async () => {
  // Admin SDK:
  // await deleteAdminApp(app);
  // Web SDK:
  // try { await terminate(db); } finally { await deleteApp(app); }
  await closeApp?.();
});
```

### 이중 어댑터 단언(Assertion)

에뮬레이터 테스트에서는 SDK별 차이를 명시적으로 분기한다(`tests/emulator/firestore-emulator.test.ts`):
- **Timestamp 클래스:** `const Timestamp = kind === 'admin' ? AdminTimestamp : WebTimestamp;`
- **배치 `not-found` 오류 코드:** `kind === 'admin' ? 5 : 'not-found'`
- **Web `create` 충돌:** 숫자 gRPC 코드 `6` 대신 `Error('Document already exists: <path>')` 발생.

---

## 5. 벤치마킹 및 회귀 추적

성능 벤치마크는 `tests/bench/`에 있으며 Vitest 벤치마크 러너로 실행한다.

```bash
pnpm bench
# 실행 명령: vitest bench --run tests/bench
```

### 기존 벤치마크 스위트

| 스위트 | 초점 | 주요 비교 항목 |
| --- | --- | --- |
| `tests/bench/pipeline.bench.ts` | 순수 CPU 핫패스 (`ConverterPipeline`) | 평면 vs 중첩 `immutableFields`; 일반 객체 vs `FieldValueSentinel` create; `fromFirestoreGet`의 `validate: true` vs `false` |
| `tests/bench/io.bench.ts` | 인메모리 `Collection` I/O (시드 문서 200건) | `getAll()` vs `getAll({ validate: false })`; `getMany(100)` vs `Promise.all(100 doc().get())`; `count()` / `aggregate()` vs `getAll()`; `bulkCreate(1_200)` (500건 × 3청크); `select('name', 'score').get()` vs `getAll()` |

### 벤치마크 지표 해석

| 지표 | 의미 | 해석 기준 |
| --- | --- | --- |
| `hz` (ops/sec) | 초당 실행 횟수 | **높을수록 우수** (처리량) |
| `mean` | 반복당 평균 소요 시간 | **낮을수록 우수** |
| `p99` | 99번째 백분위 지연 시간 | **낮을수록 우수**; 급등 시 GC 정지나 의도치 않은 할당 의심 |
| `rme` | 상대 오차 한계 (±%) | 낮을수록 신뢰도 높음(`< 2%` 이상적; `> 5%`면 백그라운드 CPU 부하·GC 지터 신호이므로 유휴 상태에서 재측정) |

### CPU 핫패스 벤치마크와 네트워크/에뮬레이터 벤치마크 분리

- **`tests/bench/*.bench.ts`는 100% 인메모리 CPU 측정 전용으로 유지한다.** `vitest bench`에 Emulator gRPC 지연을 섞으면 밀리초 단위 네트워크 변동에 가려져 `stripUpdateFields` 무복사 고속 경로 회귀 같은 마이크로 성능 저하를 놓치게 된다.
- **네트워크/RPC 효율은** 원시 ops/sec 대신 에뮬레이터 테스트나 스테이징 텔레메트리에서 **RPC 횟수, 과금 읽기 수, 페이로드 크기**로 구조적으로 검증한다.

### 새 `.bench.ts` 스위트 작성 예시

`tests/bench/pipeline.bench.ts` 및 `tests/bench/io.bench.ts`와 동일한 Vitest 5 문법을 사용한다.

```ts
import { describe, test } from 'vitest';
import { z } from 'zod/v4';
import { Collection, createMemoryAdapter, defineModel } from '../../src';

const docSchema = z.object({ title: z.string(), count: z.number() });
const model = defineModel({
  name: 'bench_items',
  schemas: { base: docSchema, get: docSchema.extend({ id: z.string() }) },
});

const adapter = createMemoryAdapter();
const col = new Collection(model, adapter);
await col.bulkCreate(
  Array.from({ length: 200 }, (_, i) => ({
    id: `doc-${String(i).padStart(4, '0')}`,
    data: { title: `Item ${i}`, count: i },
  })),
);

describe('Pagination benchmarks', () => {
  test('stream(pageSize: 50) vs stream(pageSize: 200)', async ({ bench }) => {
    await bench.compare(
      bench('stream({ pageSize: 50 })', async () => {
        for await (const _ of col.stream({ pageSize: 50, validate: false })) {
          // 소비
        }
      }),
      bench('stream({ pageSize: 200 })', async () => {
        for await (const _ of col.stream({ pageSize: 200, validate: false })) {
          // 소비
        }
      }),
    );
  });
});
```

---

## 6. CI 및 릴리스 전 검증 체크리스트

릴리스 태깅이나 주요 변경 병합 전에 저장소 루트에서 전체 검증 게이트를 순차 실행한다.

```bash
pnpm typecheck && pnpm build && pnpm check:release && pnpm test && pnpm test:emulator:exec
```

| 단계 | 명령 | 검증 내용 |
| --- | --- | --- |
| 1. 타입 검사 | `pnpm typecheck` | `src/` 및 `tests/` 전체 `tsc --noEmit` |
| 2. 빌드 | `pnpm build` | `tsdown`으로 `dist/` 아래 ESM(`.mjs`), CJS(`.cjs`), `.d.mts`/`.d.cts` 산출물 생성 |
| 3. 릴리스 검사 | `pnpm check:release` | `scripts/check-release.mjs`가 `CHANGELOG.md` / `CHANGELOG.ko.md` 최신 릴리스 헤더와 `package.json` 버전 일치 여부, 등록된 이중 언어 문서 쌍의 정확한 대소문자 존재 여부, `exports`/`main`/`module`/`types` 대상 파일의 `dist/` 내 존재 여부를 검증 |
| 4. 단위 테스트 | `pnpm test` | `MemoryAdapter` 기반 `tests/unit/*.test.ts` 전체 통과 |
| 5. 에뮬레이터 테스트 | `pnpm test:emulator:exec` | 실제 Firestore Emulator에서 `Admin` / `Web` 양쪽 어댑터 대상 `tests/emulator/*.test.ts` 전체 통과 |

> [!TIP]
> **선택적 성능 게이트:** `src/converters/pipeline.ts`, `src/core/collection.ts`, `src/adapters/` 수정 후에는 `pnpm bench`를 실행해 무복사 고속 경로(`flat exclusions`, `plain object create`, `validate: false`)가 폴백 경로보다 확실히 빠른 상태를 유지하는지 확인한다.
