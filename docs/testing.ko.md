[English](./testing.md)

# 테스트

`@blueheartsworkshop/typed-firestore-odm` v0.6.0은 문제가 발생할 경계에 맞춰 테스트합니다. 타입 기반 모델 동작과 쓰기 규칙은 Memory에서, Admin과 Web SDK 경로는 Firestore Emulator에서 검증합니다. 로컬 처리 비용은 Vitest 벤치마크로 측정합니다.

관련 문서 · [API 레퍼런스](./api.ko.md) · [어댑터](./adapters.ko.md) · [컨버터](./converters.ko.md) · [스키마와 마이그레이션](./schemas-and-migrations.ko.md) · [트랜잭션과 오류](./transactions-and-errors.ko.md) · [쿼리와 성능](./queries-and-performance.ko.md)

## 1. 검증 계층 선택

<ManualDiagram variant="testing-pyramid" locale="ko" />

| 검증 대상 | 실행 방법 | 확인할 결과 |
| --- | --- | --- |
| 스키마, 컨버터, 마이그레이션, 소프트 삭제와 아카이브 | `pnpm test` | 모델에서 읽은 결과와 저장된 페이로드가 다를 수 있는 경우 둘 다 확인합니다. |
| 배치 롤백, 문서 사전 조건, 타입이 지정된 오류 | `pnpm test` | 오류 클래스나 코드와 최종 저장 상태를 확인합니다. |
| SDK 직렬화, 타임스탬프, 트랜잭션 전환, 쿼리 동작 | `pnpm test:emulator:exec` | 관련 사례를 Admin과 Web 양쪽에서 실행합니다. `getMany`의 중복 ID, 누락 문서, 입력 순서 유지를 확인합니다. |
| 애플리케이션의 Security Rules | Emulator에서 앱의 Web 테스트 실행 | 앱의 규칙을 불러와 허용되는 요청과 거부되는 요청을 검증합니다. Web `create`에 필요한 읽기도 포함합니다. |
| 컨버터 주요 경로와 인메모리 컬렉션 연산 | `pnpm bench` | 같은 데이터, 의존성, Node 버전을 사용해 동등한 작업을 비교합니다. |

> [!IMPORTANT]
> Memory는 Firestore 서버를 실행하지 않고 로컬 쿼리와 트랜잭션 동작을 검증합니다. 백엔드 동작에 의존하는 사례는 SDK 통합 테스트로 확인하세요. 새 쿼리가 로컬에서 통과하더라도 프로덕션에서 사용하기 전에 배포된 테스트 프로젝트에서 필요한 색인을 검증하세요.

## 2. Memory 어댑터 단위 테스트

`pnpm test`는 Emulator를 시작하지 않고 `tests/unit/`를 실행합니다. 테스트마다 어댑터를 새로 만들거나, 동일한 인스턴스를 재사용하기 전에 `adapter.clear()`를 호출하세요. `adapter.dump()`는 문서 경로를 키로 사용하는 복제된 맵을 반환합니다. 재현 가능한 픽스처에는 명시적인 ID를 사용합니다. 시간을 단언할 때는 `MemoryTimestamp.now()`가 사용하는 `Date.now()`를 Vitest에서 고정할 수 있습니다.

| Memory 동작 | 확인할 결과 |
| --- | --- |
| `createMemoryAdapter(options?)`는 `MemoryAdapter`를 반환합니다. `capabilities.maxBatchWrites`는 `MAX_BATCH_WRITES` 상수가 정하는 500입니다. | 직접 구성한 배치에 쓰기가 500개를 초과하면 `QueryConstraintError`가 발생하고 아무 쓰기도 커밋되지 않습니다. |
| 쓰기 시 기본적으로 `undefined`를 거부하며 `OdmError` 코드는 `invalid-argument`입니다. | `ignoreUndefinedProperties: true`는 값이 `undefined`인 객체 속성을 생략합니다. 배열의 `undefined` 요소는 여전히 거부됩니다. |
| 문서 사전 조건에 어긋나면 타입이 지정된 `OdmError` 하위 클래스가 발생합니다. | 중복 생성은 `DocumentAlreadyExistsError`(`already-exists`), 없는 문서 갱신은 `DocumentNotFoundError`(`not-found`)로 실패합니다. |
| 트랜잭션은 쓰기 전에 읽기를 마쳐야 합니다. 경합 시 Memory는 최대 다섯 번 시도합니다. | 쓰기 이후 읽기는 `invalid-argument`로 실패합니다. 재시도 횟수를 소진하면 `TransactionConflictError`가 발생합니다. |

### 실패한 배치의 결과 확인

이 테스트는 데이터베이스와 문서 참조에 같은 어댑터를 사용합니다. 두 번째 쓰기에서 중복 오류가 발생하므로 첫 번째 쓰기 대상까지 조회하면 롤백을 검증할 수 있습니다.

```ts
import {
  createDatabase,
  defineModel,
  DocumentAlreadyExistsError,
} from '@blueheartsworkshop/typed-firestore-odm';
import { createMemoryAdapter } from '@blueheartsworkshop/typed-firestore-odm/memory';
import { expect, it } from 'vitest';
import { z } from 'zod';

it('rolls back a batch when a create conflicts', async () => {
  const adapter = createMemoryAdapter();
  const users = defineModel({
    name: 'users',
    schemas: { base: z.object({ name: z.string().min(1) }) },
  });
  const db = createDatabase(adapter, { users });
  const ada = await db.collections.users.create({ name: 'Ada' }, 'ada');
  const grace = db.collections.users.doc('grace');

  await expect(db.batch(batch => {
    batch.create(grace, { name: 'Grace' });
    batch.create(ada, { name: 'Duplicate' });
  })).rejects.toBeInstanceOf(DocumentAlreadyExistsError);

  expect(adapter.dump().has(grace.path)).toBe(false);
  expect(await ada.getOrThrow()).toMatchObject({ name: 'Ada' });
});
```

### 검증과 레거시 데이터 테스트

쓰기 검증 테스트에서는 `SchemaValidationError`를 확인하고, 거부된 필드가 중요하면 `issues`도 확인합니다. 읽기 필터와 지연 마이그레이션을 검증할 때는 `adapter.setDocument(path, data)`로 모델의 쓰기 파이프라인을 거치지 않고 이전 **저장 형태**를 구성합니다. 이후 `doc.get()`과 `doc.getRaw()`를 각각 조회해 컨버터가 기대한 모델 형태를 반환하는지, 저장된 문서는 그대로인지 확인합니다.

카운터가 문자열 `'42'`로 저장된 경우를 회귀 테스트에 사용할 수 있습니다. 이 값에 `increment(1)`을 적용하면 피연산자 `1`이 저장됩니다. Memory의 `onNonNumericIncrement` 콜백은 문서 경로, 필드, 이전 값, 피연산자를 전달합니다. 필드가 없으면 콜백을 호출하지 않습니다. 결과 숫자가 읽기 검증을 통과하더라도 값이 초기화된 상황을 발견할 수 있도록 진단 정보와 저장 값을 모두 단언하세요.

```ts
import {
  defineModel,
  increment,
} from '@blueheartsworkshop/typed-firestore-odm';
import { createMemoryAdapter } from '@blueheartsworkshop/typed-firestore-odm/memory';
import { expect, it, vi } from 'vitest';
import { z } from 'zod';

it('surfaces a legacy counter reset', async () => {
  const onNonNumericIncrement = vi.fn();
  const adapter = createMemoryAdapter({ onNonNumericIncrement });
  const pages = defineModel({
    name: 'pages',
    schemas: { base: z.object({ visits: z.number() }) },
    timestamps: false,
  }).collection(adapter);
  const page = pages.doc('guide');

  await adapter.setDocument(page.path, { visits: '42' });
  await page.update({ visits: increment(1) });

  expect(onNonNumericIncrement).toHaveBeenCalledExactlyOnceWith({
    path: page.path,
    field: 'visits',
    previous: '42',
    operand: 1,
  });
  expect(await page.getRaw()).toEqual({ visits: 1 });
});
```

## 3. YAML 시드와 생성된 픽스처

테스트에 저장된 문서가 필요하면 시드를 사용합니다. 각 모델의 `seeds` 또는 모델 키를 사용하는 루트 수준의 `seeds`에 항목을 선언합니다. 각 항목에는 선택 사항인 `id`, `data` 맵, 중첩된 `subcollections`를 지정할 수 있습니다. 이후 단언에서 특정 문서를 참조한다면 ID를 고정하세요.

```yaml
models:
  users:
    fields: { name: string }
    seeds:
      - id: ada
        data: { name: Ada }
```

### CLI에서 시드 검증

```sh
pnpm exec typed-firestore-odm seed models.yaml
pnpm exec typed-firestore-odm seed models.yaml --dry-run --mode create
```

> [!IMPORTANT]
> CLI의 `seed` 명령은 항상 새로운 `createMemoryAdapter()`에 쓰기를 실행해 인메모리로 검증합니다. 실제 Firestore나 Emulator에는 쓰지 않습니다. `--dry-run`을 사용해도 메모리에서 시드를 실행하고 결과 개수를 출력하며, 인메모리 대상이라는 안내 문구만 생략합니다.

### 코드에서 어댑터에 시드 쓰기

`seedDatabase(source, adapter, options?)`는 YAML 문자열 또는 파싱된 설정을 받아 컬렉션별 개수를 담은 `{ seeded, collections }`를 반환합니다. 기본 모드인 `mode: 'set'`은 주어진 ID에 문서를 설정합니다. `mode: 'create'`는 같은 ID의 문서가 없어야 합니다. 쓰기는 순차 실행되므로 한 항목이 실패하더라도 앞선 쓰기는 완료되었을 수 있습니다.

```ts
import { createMemoryAdapter } from '@blueheartsworkshop/typed-firestore-odm/memory';
import { createAdminAdapter } from '@blueheartsworkshop/typed-firestore-odm/admin';
import { loadModels, seedDatabase } from '@blueheartsworkshop/typed-firestore-odm/yaml';
import type { Firestore } from 'firebase-admin/firestore';

const { config } = loadModels('models.yaml');
const memory = createMemoryAdapter();
const result = await seedDatabase(config, memory, { mode: 'create' });

async function seedFirestore(db: Firestore) {
  return seedDatabase(config, createAdminAdapter(db));
}
```

Emulator 또는 실제 프로젝트에 연결된 Admin Firestore 인스턴스로 `seedDatabase(config, createAdminAdapter(db))`를 호출하세요. 함수는 호출자가 전달한 어댑터를 사용합니다.

### 픽스처 팩토리 생성

```sh
pnpm exec typed-firestore-odm generate models.yaml --out models.gen.ts --fixtures fixtures.gen.ts
```

모델 키가 `users`라면 `--fixtures`는 get 단계용 `createUsersFixture(overrides?)`와 create 단계용 `createUsersCreateInputFixture(overrides?)`를 생성합니다. 덮어쓰기는 얕게 적용됩니다. 타입 기반 쓰기를 검증할 때는 create 팩토리를 사용하고, 모델 출력만 필요한 테스트에는 get 팩토리를 사용하세요. 생성 옵션은 [YAML 코드 생성](./yaml-codegen.ko.md)을 참고하세요.

## 4. Firestore Emulator 통합 테스트

저장소는 `demo-typed-firestore-odm` 프로젝트를 사용하며, `firebase.json`에서 Firestore Emulator를 `127.0.0.1:8080`에 바인딩합니다. `tests/emulator/`의 두 스위트는 Admin과 Web SDK 어댑터 양쪽에서 실행됩니다. 주 스위트는 Zod v4와 Valibot 모델도 검증합니다.

| 실행 방식 | 명령 | 실행 범위 |
| --- | --- | --- |
| CI와 동일한 일회성 실행 | `pnpm test:emulator:exec` | Firestore Emulator를 실행하고 스위트를 마친 뒤 Emulator를 종료합니다. |
| 이미 실행 중인 Emulator에서 테스트 반복 | `FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 pnpm test:emulator` | 지정한 엔드포인트에서 테스트합니다. 스위트도 같은 주소를 기본값으로 사용합니다. |

스위트는 `FIRESTORE_EMULATOR_HOST`로 Admin을 설정하고, Web은 SDK의 `connectFirestoreEmulator`로 직접 연결합니다. 스위트와 같이 테스트마다 고유한 컬렉션 접두사를 사용하면 같은 Emulator에서 실행을 반복해도 픽스처 경로가 겹치지 않습니다. 정리 단계에서 SDK 앱을 삭제하고, Web은 앱 삭제 전에 Firestore 인스턴스를 종료합니다.

> [!CAUTION]
> 저장소의 `firestore.rules`는 데모 Emulator 프로젝트의 모든 읽기와 쓰기를 허용합니다. 권한 검증은 애플리케이션 규칙을 적용한 별도 스위트에서 실행하세요.

## 5. 벤치마크와 성능 회귀 추적

```sh
pnpm bench
```

| 스위트 | 측정 대상 |
| --- | --- |
| `tests/bench/pipeline.bench.ts` | 평면·중첩 필드 제외, 일반 객체와 sentinel을 포함한 생성 입력, 읽기 검증 사용 여부에 따른 비용. |
| `tests/bench/io.bench.ts` | 인메모리 읽기, `getMany`와 문서별 읽기 비교, 집계, 프로젝션, 청크 단위 `bulkCreate`. |

읽기 시간을 측정하기 전에 동등한 데이터를 준비합니다. 쓰기 벤치마크에서는 반복마다 같은 상태에서 시작하고 준비 시간의 측정 포함 여부를 명확히 합니다. 처리량은 실행 시간의 변동 폭과 함께 비교하세요. 인메모리 벤치마크는 로컬 파이프라인과 어댑터의 처리 비용을 측정합니다. SDK 요청 지연은 대상 백엔드에서 별도 작업으로 측정하세요.

## 6. CI와 릴리스 검증

`.github/workflows/ci.yml`은 Ubuntu에서 Node.js 22, pnpm 12, Temurin JDK 25를 사용합니다. 로컬에서 CI 검사를 재현하려면 같은 순서로 실행하세요.

```sh
pnpm install --frozen-lockfile
pnpm typecheck && pnpm build && pnpm check:release && pnpm test && pnpm test:emulator:exec
```

| 단계 | 검증 대상 |
| --- | --- |
| `pnpm typecheck` | TypeScript가 소스, 테스트, 포함된 빌드 설정을 검사합니다. |
| `pnpm build` | `tsdown`이 ESM과 CJS 진입점과 각각의 선언 파일을 빌드합니다. |
| `pnpm check:release` | 최신 영문·국문 변경 이력의 제목이 패키지 버전과 일치하고, 등록된 문서 쌍의 경로가 대소문자까지 일치하며, 빌드된 `dist/`에 패키지 진입점 파일이 있는지 확인합니다. |
| `pnpm test` | 단위 테스트 스위트가 통과하는지 확인합니다. |
| `pnpm test:emulator:exec` | 두 SDK 어댑터가 Firestore Emulator 스위트를 통과하는지 확인합니다. |
