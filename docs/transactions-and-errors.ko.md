[English](./transactions-and-errors.md)

# 트랜잭션, 오류, 문서 복구

`@blueheartsworkshop/typed-firestore-odm` v0.6.0에서는 함께 커밋해야 하는 쓰기 범위와 현재 문서를 읽어야 하는지를 기준으로 쓰기 API를 선택합니다. 쓰기가 실패하면 아래 오류 표에서 재시도나 복구 전에 확인할 항목을 찾을 수 있습니다.

관련 문서 · [API 레퍼런스](./api.ko.md) · [어댑터](./adapters.ko.md) · [컨버터](./converters.ko.md) · [스키마와 마이그레이션](./schemas-and-migrations.ko.md) · [쿼리와 성능](./queries-and-performance.ko.md) · [테스트](./testing.ko.md)

## 1. 쓰기 방식 선택

<ManualDiagram variant="tx-lifecycle" locale="ko" />

| 요구 사항 | API | 커밋 범위 |
| --- | --- | --- |
| 문서 하나 쓰기 | `doc.create(data)`, `doc.set(data, options?)`, `doc.update(data)`, `doc.delete()` | 문서 하나. `create`는 문서가 없어야 하고, `update`는 문서가 있어야 합니다. `set`은 두 경우 모두 쓸 수 있습니다. |
| 읽기 의존성이 없는 여러 쓰기 커밋 | `db.batch(fn)`, 또는 `db.batch()`에 쓰기를 등록한 뒤 `commit()` 호출 | 한 번에 커밋합니다. 내장 어댑터는 쓰기 500개까지 허용하며, Web은 `create`가 포함된 배치에 추가 한도를 적용합니다. |
| 더 큰 목록 처리 | `collection.bulkCreate(items, options?)`, `bulkUpdate(items, options?)`, `bulkDelete(ids, options?)` | 청크마다 원자적으로 커밋합니다. 한 청크가 실패해도 이전 청크나 이미 실행 중인 청크는 성공할 수 있습니다. |
| 문서의 현재 값으로 쓰기 결정 | `db.transaction(fn)` 또는 `runTypedTransaction(adapter, fn)` | 하나의 원자적 트랜잭션입니다. 경합이 발생하면 콜백을 다시 실행할 수 있습니다. |

`db`는 `createDatabase(adapter, models)`가 반환하는 `Database`입니다. `db.batch(fn)`은 콜백을 기다린 뒤 성공하면 커밋합니다. 콜백 없이 호출한 `db.batch()`는 직접 커밋할 수 있는 `TypedBatch`를 반환합니다. 독립 함수로는 `createTypedBatch(adapter)`와 그 별칭인 `transaction.batch(adapter)`가 있습니다. 내장 어댑터 세 가지 모두 쓰기가 500개를 초과하는 배치를 `QueryConstraintError`로 거부합니다.

> [!NOTE]
> 배치와 트랜잭션에도 타입 기반 쓰기 파이프라인이 적용됩니다. 스키마가 있고 쓰기 검증이 활성화되어 있으면 생성과 전체 교체 `set`에서 전체 페이로드를 검증합니다. 갱신과 병합 `set`은 `fieldSchemas`로 변경 필드를 검증할 수 있습니다. 단계별 적용 조건은 [컨버터](./converters.ko.md)를 참고하세요.

### 대량 쓰기와 부분 실패

대량 쓰기 옵션은 `chunkSize`와 `concurrency`입니다. 기본 청크 크기는 어댑터 한도와 500 중 작은 값입니다. `bulkCreate`는 `maxBatchCreateWrites`가 있으면 이 한도도 적용합니다(Web 기본값은 20). 기본 동시성은 1입니다. 커밋을 시작하기 전에 모든 ID와 해당 쓰기 페이로드를 준비하므로, 준비 단계에서 오류가 발생하면 어떤 청크도 실행하기 전에 오류가 그대로 전달될 수 있습니다.

청크가 실패하면 성공한 청크가 하나도 없어도 `PartialBulkWriteError`가 발생합니다. 실패를 감지하면 새 청크 실행을 중단하고, 이미 실행 중인 청크가 끝날 때까지 기다립니다. `succeededIds`에서 성공이 확인된 ID를, `failedChunks`에서 실패한 청크의 인덱스, ID, 개별 오류를, `skippedIds`에서 실행을 시작하지 않은 ID를 확인합니다. 실패 원인과 커밋 여부가 불분명한 쓰기를 확인한 뒤 재시도하세요. 이미 성공한 `create`를 다시 실행하면 문서가 존재해 실패할 수 있습니다.

## 2. 트랜잭션 실행 모델

### 쓰기 전에 모든 읽기 완료

Admin, Web, Memory 어댑터 래퍼 모두 읽기가 쓰기보다 먼저 이루어지도록 검사합니다. 쓰기를 등록한 뒤 읽으면 `code: 'invalid-argument'`인 `OdmError`가 발생합니다. 문서는 트랜잭션이나 배치에 사용한 바로 그 어댑터 인스턴스를 공유해야 합니다. 서로 다르면 `TypeError`가 발생합니다.

| 타입 기반 트랜잭션 메서드 | 결과 |
| --- | --- |
| `tx.get(doc, options?)` | 변환된 모델 데이터. 문서가 없거나 소프트 삭제로 숨겨졌으면 `undefined`를 반환합니다. |
| `tx.getOrThrow(doc, options?)` | 변환된 모델 데이터. 문서가 없거나 숨겨진 경우 `DocumentNotFoundError`를 던집니다. |
| `tx.getMany(docs, options?)` | 병렬로 읽고 입력 순서대로 결과를 반환합니다. 문서가 없거나 숨겨진 위치에는 `undefined`가 들어갑니다. |
| `tx.getRaw(doc)` | 어댑터가 반환한 저장 데이터. 스냅샷이 없으면 `undefined`를 반환합니다. |
| `tx.create(doc, data)`, `tx.set(doc, data, options?)`, `tx.update(doc, data)`, `tx.delete(doc)` | 동기식 타입 기반 쓰기 호출입니다. 콜백이 성공한 뒤 트랜잭션을 커밋합니다. |
| `tx.softDelete(doc)`, `tx.restore(doc)` | 설정된 소프트 삭제 마커를 갱신합니다. |
| `tx.archive(doc, archiveCollection?)` | 원본을 비동기로 읽은 뒤 아카이브 생성과 원본 삭제를 등록합니다. |

다음 이체 예제는 커밋된 잔액을 반환합니다. 어댑터가 트랜잭션을 재시도하면 문서를 다시 읽고 잔액을 다시 확인합니다.

```ts
import {
  createDatabase,
  createMemoryAdapter,
  defineModel,
} from '@blueheartsworkshop/typed-firestore-odm';
import { z } from 'zod';

const accounts = defineModel({
  name: 'accounts',
  schemas: { base: z.object({ balance: z.number() }) },
});
const db = createDatabase(createMemoryAdapter(), { accounts });
const from = await db.collections.accounts.create({ balance: 25 }, 'from');
const to = await db.collections.accounts.create({ balance: 10 }, 'to');
const amount = 5;

const remaining = await db.transaction(async tx => {
  const [source, destination] = await tx.getMany([from, to]);
  if (!source || !destination) throw new Error('Transfer account is missing');
  if (source.balance < amount) throw new Error('Insufficient balance');

  const nextBalance = source.balance - amount;
  tx.update(from, { balance: nextBalance });
  tx.update(to, { balance: destination.balance + amount });
  return nextBalance;
});
```

### 재시도와 콜백 수명

`db.transaction(fn)`과 `transaction.run(adapter, fn)`은 커밋이 성공한 뒤 콜백의 반환값으로 이행됩니다. Admin과 Web은 각 SDK에 트랜잭션 재시도 정책을 위임합니다. Memory는 읽은 문서를 현재 저장소와 비교하며, 최대 다섯 번 시도한 뒤에도 충돌이 계속되면 `TransactionConflictError`를 던집니다. 충돌을 감지하면 `observer.onRetry`에 보고합니다. 이메일 발송, 결제 등 외부 부수 효과는 콜백 밖에서 트랜잭션이 완료된 뒤 실행하세요.

> [!IMPORTANT]
> `await tx.archive(doc)`는 원본을 직접 읽은 뒤 쓰기 두 개를 등록합니다. 다른 읽기를 모두 마친 뒤 첫 명시적 쓰기 전에 호출하세요. 첫 번째 `tx.archive()`가 쓰기를 등록한 뒤 두 번째 호출을 실행하면 읽기 순서 검사에서 실패합니다. 트랜잭션 핸들은 콜백 안에서만 사용하세요.

## 3. Web `create`와 배치의 트랜잭션 전환

Web SDK 어댑터는 단건 `create`를 트랜잭션으로 실행하며, 대상 문서의 존재 여부를 한 번 확인합니다. 배치에 `create`가 하나라도 있으면 **배치 전체**를 트랜잭션으로 전환합니다. `create`가 없는 Web 배치는 SDK의 `writeBatch`를 사용합니다.

두 진입점이 공유하는 트랜잭션 헬퍼는 존재 여부를 확인해야 하는 문서 경로를 중복 없이 모아 SDK 쓰기를 등록하기 전에 `Promise.all`로 병렬 조회합니다. 존재 여부를 아직 알 수 없고 배치에서 처음 접근하는 `update` 대상도 포함됩니다. 명시적 타입 기반 트랜잭션에서는 앞서 `tx.get()`으로 확인한 존재 여부를 재사용합니다. 이후 등록 순서대로 각 연산을 검사하므로, 같은 경로의 앞선 쓰기가 뒤따르는 쓰기의 사전 조건에 영향을 줄 수 있습니다.

| 검사 | 결과 |
| --- | --- |
| 생성 대상 문서가 이미 존재함 | `OdmError`를 상속한 `DocumentAlreadyExistsError`가 발생합니다. `code`는 `'already-exists'`, `operation`은 `'transaction.create'`입니다. |
| 트랜잭션 헬퍼에서 갱신 대상 문서가 없음 | `DocumentNotFoundError`가 발생합니다. `code`는 `'not-found'`, `operation`은 `'transaction.update'`입니다. |
| 전환되는 배치에서 생성 개수 또는 존재 여부 확인에 필요한 읽기 개수가 한도를 초과함 | `UnsupportedOperationError`가 발생합니다. 두 개수 모두 Web의 `maxBatchCreateWrites` 옵션으로 제한합니다. 이 옵션은 양의 정수이며 기본값은 20입니다. 배치 쓰기 500개 한도도 적용됩니다. |

> [!IMPORTANT]
> Web에서 트랜잭션으로 전환하려면 서버 연결, 존재 여부를 확인할 문서의 읽기 권한, 요청한 쓰기의 권한이 필요합니다. Admin은 단건 쓰기와 배치에 SDK의 기본 생성 사전 조건을 사용합니다. 앱에서 사용하는 규칙으로 Web 경로를 테스트하세요. [어댑터](./adapters.ko.md)와 [테스트](./testing.ko.md)를 참고하세요.

## 4. 오류 카탈로그와 복구

`OdmError`는 `Error`를 상속하며, 생성자 인자는 `(code, message, options?)`입니다. 인스턴스는 `code`, `retryable`과 선택 속성인 `operation`, `path`, `model`, `cause`를 제공합니다. 첫 번째 표의 클래스는 모두 `OdmError`의 **직접** 하위 클래스이며 루트 패키지에서 내보냅니다.

| 직접 하위 클래스 | 고정 `code` | 기본 `retryable` | 확인할 항목 |
| --- | --- | --- | --- |
| `DocumentNotFoundError` | `not-found` | `false` | `path`와 `id`. 타입 기반 읽기라면 소프트 삭제로 제외되었는지 확인합니다. |
| `DocumentAlreadyExistsError` | `already-exists` | `false` | `path`와 `id`. 기존 문서가 같은 요청의 결과인지 확인합니다. |
| `TransactionConflictError` | `transaction-conflict` | `true` | 읽은 문서의 경합. 다시 시도한다면 트랜잭션 전체를 다시 평가합니다. |
| `QueryConstraintError` | `query-constraint` | `false` | 쿼리 제약 조건 또는 배치 쓰기 개수. |
| `InvalidPathError` | `invalid-path` | `false` | 문서 ID, 컬렉션 경로 또는 필드 경로. |
| `PartialBulkWriteError` | `partial-bulk-write` | `false` | `succeededIds`, `failedChunks`, `errors`, `skippedIds`. |
| `PermissionDeniedError` | `permission-denied` | `false` | SDK 오류 원인, 인증 정보, 보안 규칙. |
| `QuotaExceededError` | `quota-exceeded` | `true` | SDK 오류 원인, 남은 할당량, 쓰기 동시성. |
| `UnsupportedOperationError` | `unsupported-operation` | `false` | 어댑터 기능과 연산 한도. |
| `MigrationError` | `migration-error` | `false` | 저장된 버전과 설정된 마이그레이션 단계. |
| `InvalidTransitionError` | `invalid-transition` | `false` | `field`, `from`, `to`, `allowed`. 모델의 `transitions` 설정을 확인합니다. |
| `VersionConflictError` | `version-conflict` | `true` | `path`, `expected`, `actual`. 문서를 다시 읽은 뒤 재시도합니다. |

### SDK 오류 정규화

어댑터 경계에서 SDK 오류의 원본은 `cause`에 보존됩니다. 기존 ODM 오류는 그대로 전달합니다. 아래 매핑은 숫자 상태 코드, SDK의 소문자 문자열, 이에 대응하는 대문자 문자열을 인식합니다.

| SDK 상태 | ODM 클래스와 코드 |
| --- | --- |
| `5 not-found` / `6 already-exists` | 각각 `DocumentNotFoundError` / `DocumentAlreadyExistsError` |
| `10 aborted` | `TransactionConflictError`, `transaction-conflict` |
| `7 permission-denied` / `16 unauthenticated` | `PermissionDeniedError`, `permission-denied` |
| `8 resource-exhausted` | `QuotaExceededError`, `quota-exceeded` |
| `12 unimplemented` | `UnsupportedOperationError`, `unsupported-operation` |
| `3 invalid-argument` / `9 failed-precondition` / `11 out-of-range` | 기본 클래스 `OdmError`, `invalid-argument`. SDK의 색인 메시지 등 세부 정보는 `cause`에서 확인합니다. |
| `4 deadline-exceeded` / `14 unavailable` | 기본 클래스 `OdmError`, `deadline-exceeded` / `unavailable`. 두 경우 모두 `retryable`은 `true`입니다. |
| 정규화 함수에 전달된 그 밖의 오류 | 기본 클래스 `OdmError`, `internal`. |

`retryable`은 실패 유형을 나타냅니다. 시간 초과나 연결 오류가 발생한 쓰기를 재실행하기 전에 이미 커밋되었을 가능성을 확인하세요.

### 검증 오류와 애플리케이션 오류

`SchemaValidationError`는 `Error`를 직접 상속하며 `issues`와 `schemaName`을 제공합니다. 코어의 검증과 인자 검사는 어댑터를 호출하기 전에 실패할 수 있고, 트랜잭션 콜백에서 발생한 오류는 SDK 오류와 별개로 전달됩니다. 손상된 레거시 문서를 조사할 때는 검증 이슈의 경로와 `doc.getRaw()`로 읽은 데이터를 확인하고, 복구할 데이터를 정상 검증이 켜진 상태에서 테스트하세요.

```ts
import {
  DocumentAlreadyExistsError,
  OdmError,
  SchemaValidationError,
} from '@blueheartsworkshop/typed-firestore-odm';

async function createOrReport(create: () => Promise<unknown>): Promise<void> {
  try {
    await create();
  } catch (error) {
    if (error instanceof SchemaValidationError) {
      console.error(error.schemaName, error.issues);
    } else if (error instanceof DocumentAlreadyExistsError) {
      console.error(error.code, error.path, error.id);
    } else if (error instanceof OdmError) {
      console.error(error.code, error.operation, error.cause);
    }
    throw error;
  }
}
```

## 5. 소프트 삭제, 아카이브, 복원

| 연산 | 동작 |
| --- | --- |
| `doc.softDelete()` | `softDelete: true` 또는 활성화된 설정을 사용하면 마커에 서버 타임스탬프를 기록합니다. 기본 필드는 `deletedAt`입니다. |
| `doc.get({ includeDeleted: true })` / `doc.restore()` | 마커가 있는 문서를 정상 변환을 거쳐 읽거나, 마커에 `null`을 써서 삭제 상태를 해제합니다. |
| `doc.archive(archiveCollection?)` | 트랜잭션으로 형제 컬렉션에 같은 ID의 아카이브 문서를 만들고 원본을 삭제합니다. 같은 ID의 아카이브 문서가 이미 있으면 충돌이 발생합니다. |
| `archive.get(id)`, `archive.getRaw(id)`, `archive.getAll()` | raw 파이프라인을 통해 아카이브 데이터를 읽습니다. 복원 전에 저장된 데이터를 살펴볼 때 사용합니다. |
| `archive.restore(id, targetCollection, options?)` | 한 트랜잭션에서 아카이브를 읽고 대상 문서를 쓴 뒤 아카이브를 삭제합니다. 복원한 문서의 참조를 반환합니다. |
| `archive.purge(id)` | 해당 ID의 아카이브 문서를 물리적으로 삭제합니다. |

기본 아카이브 컬렉션 이름은 `archived_<model.name>`입니다. `archiveCollectionName` 또는 그 별칭인 `archive`로 이름을 지정할 수 있습니다. 두 옵션이 모두 있으면 `archiveCollectionName`이 우선합니다. 하위 컬렉션의 기본 아카이브는 같은 부모 문서 아래의 형제 컬렉션입니다. 아카이브와 복원은 선택한 문서만 옮기므로 하위 문서는 별도로 처리해야 합니다.

```ts
import {
  createDatabase,
  createMemoryAdapter,
  defineModel,
} from '@blueheartsworkshop/typed-firestore-odm';
import { z } from 'zod';

const users = defineModel({
  name: 'users',
  schemas: { base: z.object({ name: z.string() }) },
  softDelete: true,
});
const db = createDatabase(createMemoryAdapter(), { users });
const live = db.collections.users;
const archive = db.archives.users;
const ada = await live.create({ name: 'Ada' }, 'ada');

await ada.softDelete();
const hiddenUser = await ada.get({ includeDeleted: true });
await ada.restore();

await ada.archive();
const storedArchive = await archive.getRaw(ada.id);
const restored = await archive.restore(ada.id, live);
```

> [!WARNING]
> 아카이브 복원의 기본값은 `{ migrate: true, validate: true, conflict: 'fail' }`입니다. 같은 ID의 현행 문서가 있으면 `DocumentAlreadyExistsError`가 발생하고 아카이브는 남습니다. `conflict: 'overwrite'`를 선택하면 커밋에 성공했을 때 현행 문서가 교체되고 아카이브가 삭제됩니다. 원본과 대상에 동일한 어댑터 인스턴스를 사용하고, 덮어쓰기를 선택하기 전에 아카이브 데이터를 확인하세요.
