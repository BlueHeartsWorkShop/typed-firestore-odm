[English](./transactions-and-errors.md)

# 트랜잭션, 에러 카탈로그 및 소프트 삭제 운영 매뉴얼

`typed-firestore-odm`에서 원자적 쓰기, Web vs Admin 트랜잭션 동작, 전체 에러 복구 플레이북, `ArchiveCollection` 소프트 삭제를 운영하는 매뉴얼이다.

관련 문서: [API 레퍼런스](./api.ko.md) · [어댑터](./adapters.ko.md) · [컨버터](./converters.ko.md) · [스키마 및 마이그레이션](./schemas-and-migrations.ko.md) · [쿼리 및 성능](./queries-and-performance.ko.md) · [테스트](./testing.ko.md)

---

## 1. 쓰기 방식 선택 매트릭스

원자성과 규모 요구사항을 만족하는 가장 좁은 범위를 선택한다.

| 방식 | 범위 및 원자성 | 최대 작업 수 | 내부 읽기 | 경합 재시도 | 스키마 검증 |
| --- | --- | --- | --- | --- | --- |
| `doc.create / set / update / delete` | 단일 문서 (원자적) | 1 | 불가 | 없음 (단일 쓰기) | `create` 및 비-merge `set`만 |
| `createTypedBatch(adapter)` / `transaction.batch(adapter)` | 다중 문서, **모두 성공 또는 실패** | 쓰기 **500**건 | 불가 | 없음 (단, `create` 포함 Web 배치는 트랜잭션으로 실행) | `create` 및 비-merge `set`만 |
| `collection.bulkCreate / bulkUpdate / bulkDelete` | **청크(`1..500`) 단위 원자적**, **청크 간 비원자적** | 무제한 | 불가 | 없음 | `bulkCreate`만 (`bulkUpdate` / `bulkDelete` 생략) |
| `runTypedTransaction(adapter, fn)` / `transaction.run(adapter, fn)` | 다중 문서 read-modify-write, **모두 성공 또는 실패** | 쓰기 **500**건 (Firestore 한도) | 가능 (`tx.get`, `tx.getRaw`) | **자동** (Admin/Web SDK, Memory 최대 5회) | `tx.create` 및 비-merge `tx.set`만 |

> [!NOTE]
> `TypedTransaction`이나 `TypedBatch`에 넘기는 모든 `Document`는 **동일한 어댑터 인스턴스**를 사용해야 한다(`reference.adapter === this.adapter`). 다르면 즉시 `TypeError: Document and operation must use the same adapter`가 발생한다.

---

## 2. 트랜잭션 실행 모델

### 엄격한 read-before-write 규칙

Firestore는 트랜잭션 내에서 **첫 쓰기 전에 모든 읽기가 끝나야** 한다.

- **Admin 어댑터:** 쓰기 이후 `tx.get()` 호출 시 `firebase-admin` SDK가 즉시 오류를 던진다.
- **Web 어댑터:** `runTransaction`이 쓰기를 메모리 버퍼에 쌓아두고, 읽기 시 `if (writes.length > 0) throw new Error('Transaction reads must precede writes')`를 직접 검사한다. 모든 쓰기는 콜백 완료 **후** `applyTransactionWrites()`로 전송한다.
- **Memory 어댑터:** 동일한 가드를 적용하며, 시도 시작 시점 스냅샷과 모든 읽기 경로가 일치하는지 확인한 뒤 최대 **5회** 재시도한다. 끝까지 충돌하면 `Error('Transaction conflicted with concurrent writes')`를 던진다.

```ts
import { runTypedTransaction, DocumentNotFoundError, increment } from '@blueheartsworkshop/typed-firestore-odm';

// 올바른 예: 모든 읽기를 끝낸 뒤 쓰기를 큐잉한다.
await runTypedTransaction(adapter, async tx => {
  const fromDoc = accounts.doc(fromId);
  const toDoc = accounts.doc(toId);

  const [from, to] = await Promise.all([tx.get(fromDoc), tx.get(toDoc)]);
  if (!from) throw new DocumentNotFoundError(fromDoc.path, fromId);
  if (!to) throw new DocumentNotFoundError(toDoc.path, toId);
  if (from.balance < amount) throw new Error('Insufficient balance');

  tx.update(fromDoc, { balance: increment(-amount) });
  tx.update(toDoc, { balance: increment(amount) });
});
```

```ts
// 잘못된 예: 쓰기 후 읽기는 모든 어댑터에서 즉시 실패한다.
await runTypedTransaction(adapter, async tx => {
  const from = await tx.get(fromDoc);
  tx.update(fromDoc, { balance: (from?.balance ?? 0) - amount }); // 첫 쓰기
  const to = await tx.get(toDoc); // ❌ Transaction reads must precede writes
});
```

### 자동 재시도와 콜백 순수성

커밋 전 다른 클라이언트가 트랜잭션에서 읽은 문서를 수정하면 Firestore는 **콜백 전체를 처음부터 다시 실행**한다.

따라서 모든 트랜잭션 콜백은 반드시 **순수(pure)·멱등(idempotent)·무부수효과**여야 한다.

- **절대 금지:** `runTypedTransaction` 안에서 이메일 발송, 푸시 알림, 웹훅, 외부 HTTP 호출 실행.
- **절대 금지:** 외부 스코프 배열·카운터·캐시 변경(재시도 시 중복 누적됨!).
- **권장:** 결과를 트랜잭션에서 **반환(return)**한 뒤, 트랜잭션 Promise가 커밋·완료된 **다음에** 외부 부수효과를 실행한다.
- **참고:** `TypedTransaction`의 `tx.create()` / `tx.set()` / `tx.update()` / `tx.delete()`는 동기 큐잉 메서드이며, `tx.get()`, `tx.getRaw()`, `tx.archive()`만 `async`다.

```ts
const receipt = await runTypedTransaction(adapter, async tx => {
  const order = await tx.get(orderDoc);
  if (!order) throw new DocumentNotFoundError(orderDoc.path, orderDoc.id);
  if (order.status === 'paid') return { alreadyPaid: true, email: order.customerEmail };

  tx.update(orderDoc, { status: 'paid' });
  return { alreadyPaid: false, email: order.customerEmail };
});

// 부수효과는 커밋 후 딱 한 번만 실행한다.
if (!receipt.alreadyPaid) {
  await sendReceiptEmail(receipt.email);
}
```

### 트랜잭션 내부의 `tx.archive()`

`tx.archive(doc, archiveCollection?)`은 `this.getRaw(doc)`으로 문서를 읽고 존재 여부를 확인한 뒤(없으면 `DocumentNotFoundError`), `tx.create(target.path, writeData(doc, 'archive', data))`와 `this.delete(doc)`을 큐잉한다.

> [!WARNING]
> `tx.archive()`는 내부적으로 **읽기**(`this.getRaw(doc)`)를 수행하므로, 같은 트랜잭션의 어떤 쓰기(`create`/`set`/`update`/`delete`)보다도 **먼저** 호출해야 한다.

---

## 3. Web SDK `create` 및 `create` 포함 배치 내부 동작

Firebase Web 모듈러 SDK(`firebase/firestore`)에는 **네이티브 `.create()` 전제 조건이 없다.** 존재하지 않을 때만 생성하는 의미를 지키기 위해 `createWebAdapter`는 `create` 작업을 트랜잭션으로 변환한다(`src/adapters/web.ts`).

### 실행 흐름

```mermaid
flowchart LR
  A["doc.create() / collection.create()"] --> B["runTransaction(db, ...)"]
  C["create가 1개 이상인 batch.commit()"] --> B
  D["create가 없는 batch.commit()"] --> E["네이티브 writeBatch(db).commit()"]
  B --> F["applyTransactionWrites: 순차 전제 조건 읽기"]
  F --> G{"exists.get(path) ?? (await tx.get(ref)).exists()"}
  G -- true --> H["Error('Document already exists: <path>') 발생"]
  G -- false --> I["exists.set(path, true) 기록"]
  I --> J["transaction.set/update/delete로 모든 쓰기 적용"]
```

### Web SDK vs Admin SDK 핵심 차이

| 항목 | Admin SDK (`createAdminAdapter`) | Web SDK (`createWebAdapter`) |
| --- | --- | --- |
| 단일 `create()` | 네이티브 `ref.create(data)` (단일 RPC 쓰기, 서버 측 전제 조건) | `runTransaction`으로 래핑: `tx.get` 1회 + `tx.set` 1회 |
| `create`가 **없는** 배치 | 네이티브 `db.batch().commit()` | 네이티브 `writeBatch(db).commit()` |
| `create`가 **하나라도 있는** 배치 | 네이티브 `db.batch().commit()` | 배치 전체가 `runTransaction`으로 승격: 쓰기 전 **`create`마다 순차 `tx.get` 1회** |
| Security Rules 요구 | 우회 | 모든 `create` 경로에 **`read` 및 `create`** 권한 모두 필요 |
| 오프라인 지속성 | 해당 없음 (서버) | **오프라인 실패** (트랜잭션은 서버 연결 필수) |
| `bulkCreate(500)` 과금 영향 | 쓰기 500회 | **읽기 500회 + 쓰기 500회** (순차 읽기 지연 발생!) |
| 문서 이미 존재 시 에러 | Firestore SDK 에러 (code `6`, `ALREADY_EXISTS`) | 일반 `Error: Document already exists: <path>` (`.code` 없음!) |
| 경합 및 한도 | 배치 한도 쓰기 500건 | 트랜잭션 한도 쓰기 500건, 동시 수정 시 재시도 발생 |
| 동일 배치 중복 `commit()` | Admin SDK 동작에 따름 | `Error: Batch has already been committed` 발생 |

### 웹 앱 실무 주의사항

1. **한 배치 내 동일 경로 중복 `create`:** `applyTransactionWrites`는 메모리 `exists` 맵을 유지한다. 같은 경로를 두 번 `create`하거나 `set` 후 `create`하면 `Error: Document already exists: <path>`가 발생한다. `delete` 후 `create`는 `exists.set(ref.path, false)` 처리되므로 허용된다.
2. **브라우저에서 대규모 `bulkCreate()` 지양:** 500건 `bulkCreate()`는 단일 트랜잭션 안에서 500회 순차 `transaction.get()`을 실행하므로 타임아웃과 경합이 쉽게 발생한다. 작은 `chunkSize`(`20–50`)를 쓰거나 Admin SDK 백엔드로 위임한다.
3. **어댑터 공용 코드에서 `err.code === 'already-exists'`만 믿지 말 것:** Web 어댑터는 `.code`가 없는 일반 `Error`를 던진다. 공용 코드에서는 두 케이스를 모두 처리한다.

---

## 4. 전체 에러 카탈로그 및 복구 플레이북

### A. `typed-firestore-odm` 에러

| 에러 클래스 | 속성 | 정확한 메시지 패턴 | 발생 원인 | 복구 / 해결 방법 |
| --- | --- | --- | --- | --- |
| `SchemaValidationError` | `.name = 'SchemaValidationError'`, `.issues: readonly StandardSchemaV1.Issue[]`, `.schemaName?: string` | `issues.map(i => i.message).join('; ') \|\| 'Schema validation failed'` | 읽기(`get` / `query().get` / `first` / `paginate` / `stream`) 또는 쓰기(`create` / 비-merge `set`)의 Standard Schema 검증 실패 | `err.issues`를 검사한다(아래 예시 참조). 손상 레거시 문서는 `doc.getRaw()` 또는 `doc.get({ validate: false })`로 읽고 `doc.update()`로 복구한 뒤 `readFilter`를 보강한다. |
| `DocumentNotFoundError` | `.name = 'DocumentNotFoundError'`, `.path: string`, `.id: string` | `Document not found: ${path}` | 대상 문서 부재 상태에서 `doc.getOrThrow()`, `tx.archive(doc)`, `archive.restore(id, target)` 호출 | 부재가 정상 분기이면 `doc.get()`(`undefined`)을 쓰고, 예외 상황이면 `doc.getOrThrow()`(HTTP `404` 매핑)를 쓴다. `archive()`/`restore()` 전 이미 처리되었는지 확인한다. |
| `TypeError` | 표준 `TypeError` | `Invalid Firestore document path: ${path}` | `new Document(model, adapter, path)`에 빈 경로 또는 홀수 세그먼트 경로 전달 | 짝수 세그먼트 경로(`collection/docId`)를 전달한다. 직접 생성보다 `collection.doc(id)` 사용을 권장한다. |
| `TypeError` | 표준 `TypeError` | `${label} must be a single Firestore path segment` | `doc(id)`, `getMany(ids)`, 모델 `name`, `archiveCollectionName`이 `""`이거나 `'/'` 포함 | ID 입력값을 사전 검증해 빈 문자열·슬래시를 차단한다. |
| `TypeError` | 표준 `TypeError` | `Unknown subcollection: ${key}` | `model.subcollections`의 own property가 아닌 키로 `doc.subcollection(key)` 호출 | `defineModel({ subcollections: { ... } })`에 서브컬렉션 모델을 등록한다. |
| `TypeError` | 표준 `TypeError` | `A Firestore document schema must return an object` | 스키마 `validate()`가 원시값·배열·`null`·비일반 클래스 인스턴스 반환 | 루트 스키마가 일반 객체(`z.object(...)`, `v.object(...)`)를 반환하도록 수정한다. |
| `TypeError` | 표준 `TypeError` | `Document and operation must use the same adapter` | 다른 어댑터의 `Document`를 `TypedTransaction`/`TypedBatch`에 전달 | 요청/테스트 범위당 하나의 어댑터 인스턴스를 공유한다. |
| `TypeError` | 표준 `TypeError` | `Archive and target collections must use the same adapter` | 서로 다른 어댑터 컬렉션으로 `archive.restore(id, targetCollection)` 호출 | 동일 어댑터에서 파생된 컬렉션을 사용한다. |
| `TypeError` | 표준 `TypeError` | `Document and archive paths must differ` / `Archive and target paths must differ` | 원본 경로와 아카이브 경로가 같음 | `archiveCollectionName`을 모델 `name`과 다르게 설정한다. |
| `RangeError` | 표준 `RangeError` | `pageSize must be an integer >= 1` | `paginate({ pageSize })` / `stream({ pageSize })`에 `0`, 음수, 소수, `NaN` 전달 | 사용자 입력 pageSize를 `>= 1` 정수로 검증·클램핑한다. |
| `RangeError` | 표준 `RangeError` | `chunkSize must be an integer between 1 and 500` | `bulkCreate` / `bulkUpdate` / `bulkDelete`에 `1..500` 외 값 또는 비정수 전달 | `chunkSize`를 `1..500` 정수로 제한한다(기본값 `500`). |
| `RangeError` | 표준 `RangeError` | `concurrency must be an integer >= 1` | `bulkCreate` / `bulkUpdate` / `bulkDelete`에 `< 1` 또는 비정수 전달 | `concurrency`를 `>= 1` 정수로 설정한다(기본값 `1`). |
| `Error` | 일반 `Error` | `Schema validation is asynchronous. Use safeValidateSchemaAsync` | 모델 스키마에 `async` refinement/transform 포함 | 모델 스키마를 동기식으로 유지하고 비동기 검증은 `create`/`set` 전에 수행한다. |
| `Error` | 일반 `Error` | `Document already exists: ${path}` | **Web / Memory 어댑터**에서 기존 문서에 `create`(또는 `create` 포함 배치) 실행 | `update()` / `set(..., { merge: true })`로 전환하거나 멱등 생성 분기로 처리한다. |
| `Error` | 일반 `Error` | `Transaction reads must precede writes` | **Web / Memory 어댑터**에서 쓰기 이후 `tx.get()` / `tx.getRaw()` / `tx.archive()` 호출 | 모든 읽기와 `tx.archive()` 호출을 쓰기 위로 이동한다. |
| `Error` | 일반 `Error` | `Batch has already been committed` | **Web / Memory 어댑터**에서 `commit()` 후 같은 `TypedBatch` 재사용 | `createTypedBatch(adapter)`로 새 배치를 생성한다. |
| `Error` | 일반 `Error` | `Transaction conflicted with concurrent writes` | **Memory 어댑터**에서 5회 재시도 모두 충돌 | 테스트의 동시성 루프가 같은 문서를 계속 변경하지 않는지 점검한다. |
| `Error` | 일반 `Error` | `Document does not exist: ${path}` / `Missing merge field: ${field}` / `Invalid field path: ${field}` | **Memory 어댑터** 쓰기 전제 조건 위반 또는 잘못된 필드 경로 | 실제 Firestore 동작에 맞춰 `update` 전 존재 보장 및 `mergeFields` 키 포함을 확인한다. |

#### `SchemaValidationError` 상세 확인 및 손상 레거시 문서 복구

```ts
import { Document, DocumentNotFoundError, SchemaValidationError } from '@blueheartsworkshop/typed-firestore-odm';
import type { User } from './models';

function formatIssues(error: SchemaValidationError): string[] {
  return error.issues.map(issue => {
    const path = issue.path
      ?.map(segment => (typeof segment === 'object' ? String(segment.key) : String(segment)))
      .join('.') || '<root>';
    return `${path}: ${issue.message}`;
  });
}

// 파이프라인을 중단시키지 않고 손상 문서 점검 / 격리
async function safeLoadOrRepair(doc: Document<typeof User>) {
  try {
    return await doc.getOrThrow();
  } catch (error) {
    if (error instanceof DocumentNotFoundError) {
      return undefined; // HTTP 404 또는 정상 부재
    }
    if (error instanceof SchemaValidationError) {
      console.error('Validation failed:', formatIssues(error));
      // 탈출구 #1: 검증/id 주입/readFilters 모두 생략한 원본 데이터
      const raw = await doc.getRaw();
      // 탈출구 #2: id 주입 및 readFilters 적용, 최종 스키마 검증만 생략
      const unvalidated = await doc.get({ validate: false });
      return { corrupt: true, raw, unvalidated, issues: formatIssues(error) };
    }
    throw error;
  }
}
```

### B. Firestore SDK 에러 (Admin & Web)

Admin SDK는 숫자 gRPC 코드(`.code: number`), Web SDK는 kebab-case 문자열(`.code: string`)을 반환한다.

| 상황 | Admin `.code` | Web `.code` | 근본 원인 | 재시도? | 구체적 조치 |
| --- | --- | --- | --- | --- | --- |
| 이미 존재 | `6` (`ALREADY_EXISTS`) | `'already-exists'` *(Web `create`는 일반 `Error` 발생)* | 이미 있는 문서 ID에 `create()` 실행 | 아니오 | 새 ID 생성, 멱등 성공 처리, 또는 `update()`/`set(..., { merge: true })` 사용 |
| 찾을 수 없음 | `5` (`NOT_FOUND`) | `'not-found'` | 없는 문서에 `update()` 실행 | 아니오 | 존재 확인 후 `set(..., { merge: true })` 또는 트랜잭션 사용 |
| 중단됨 (경합) | `10` (`ABORTED`) | `'aborted'` | 트랜잭션 쓰기 경합이 SDK 재시도 한도를 초과 | **예** (지터 포함 지수 백오프) | 핫 문서 경합 완화(샤딩 카운터), 트랜잭션 단축, 전체 작업 재시도 |
| 시간 초과 | `4` (`DEADLINE_EXCEEDED`) | `'deadline-exceeded'` | RPC 타임아웃(과도한 배치/쿼리 또는 일시 네트워크 장애) | **예** (횟수 제한, 멱등성 확인 필수) | `chunkSize` / `pageSize` 축소, 브라우저의 대규모 순차 `bulkCreate` 제거 |
| 전제 조건 실패 | `9` (`FAILED_PRECONDITION`) | `'failed-precondition'` | 복합 인덱스 누락, read-after-write, 잘못된 쿼리 제약 | **아니오** | 에러 메시지의 인덱스 생성 링크로 `firestore.indexes.json` 배포, 읽기/쓰기 순서 점검 |
| 리소스 고갈 | `8` (`RESOURCE_EXHAUSTED`) | `'resource-exhausted'` | 쿼터 초과, 단일 문서 지속 >1 write/sec, 과도한 배치 | **예** (긴 백오프) | `concurrency` 축소, 쓰기 분산, 비혼잡 시간대 백필, 쿼터 상향 요청 |
| 권한 거부 | `7` (`PERMISSION_DENIED`) | `'permission-denied'` | Security Rules 거부(Web `create`는 `read`도 필요!) 또는 IAM 누락 | **아니오** | Security Rules(Web `create`용 `allow read` 포함) 및 서비스 계정 IAM 역할 점검 |

---

## 5. 소프트 삭제 (`ArchiveCollection`) 운영 매뉴얼

`typed-firestore-odm`은 `ArchiveCollection`으로 소프트 삭제 아카이빙을 기본 제공한다.

### 형제 컬렉션 명명 규칙

기본적으로 모든 모델은 `archiveCollectionName = \`archived_${model.name}\``을 사용한다(`defineModel({ archiveCollectionName: '...' })`로 재정의 가능).

`doc.archiveCollection()`과 `collection.archiveCollection()`은 원본 컬렉션의 **형제(sibling)** 경로에 아카이브를 배치한다(`siblingCollectionPath`).

| 원본 컬렉션 경로 | 기본 아카이브 컬렉션 경로 |
| --- | --- |
| `users` | `archived_users` |
| `orgs/org-1/projects` | `orgs/org-1/archived_projects` |
| `orgs/org-1/projects/p-1/tasks` | `orgs/org-1/projects/p-1/archived_tasks` |

다른 위치(예: 최상위 아카이브 컬렉션)를 쓰려면 `model.archiveCollection(adapter, customPath)`로 명시한다. `name`과 `archiveCollectionName`은 모두 단일 경로 세그먼트(`/` 없음)여야 한다.

### 아카이브, 조회, 복원, 영구 삭제 동작

```ts
const users = User.collection(adapter);
const archivedUsers = users.archiveCollection();

// 1. 아카이브 (원자적 트랜잭션: readRaw -> 아카이브 create -> 원본 delete)
await users.doc('ada').archive();
// 트랜잭션 내부 호출 (반드시 쓰기보다 먼저 호출!):
await runTypedTransaction(adapter, async tx => {
  await tx.archive(users.doc('ada'));
});

// 2. 아카이브 문서 조회 (항상 raw: 검증/id 주입/readFilters 모두 없음)
const archived = await archivedUsers.get('ada'); // Record<string, unknown> & { archivedAt?: TimestampLike }
const allArchived = await archivedUsers.getAll();

// 3. 복원 (원자적 트랜잭션: 아카이브 readRaw -> 대상 create -> 아카이브 delete)
const restoredDoc = await archivedUsers.restore('ada', users);

// 4. 영구 삭제 (복구 불가!)
await archivedUsers.purge('ada');
```

| 메서드 | 원자성 | 제거 | 추가 | 검증 여부 |
| --- | --- | --- | --- | --- |
| `doc.archive()` / `tx.archive()` | 원자적 트랜잭션 (아카이브 `create` + 원본 `delete`) | `id` | `archivedAt`, `updatedAt` (`createdAt`, `parentalId` 유지) | 아니오 |
| `archive.get(id)` / `archive.getAll()` | 단일 읽기 / 쿼리 | — | — | **아니오** (원본 데이터 반환, `id` **미주입**) |
| `archive.restore(id, targetCol)` | 원자적 트랜잭션 (대상 `create` + 아카이브 `delete`) | `id`, `archivedAt` | `updatedAt` (`createdAt` 유지) | **아니오** (`parentalId` **재계산 안 함**) |
| `archive.purge(id)` | 단일 `delete()` | 문서 전체 | — | 아니오 |

> [!CAUTION]
> **고아(Orphan) 서브컬렉션 경고:** Firestore는 서브컬렉션을 **자동으로 연쇄 삭제·이동·아카이브하지 않는다!**
> `users.doc('ada').archive()`(또는 `delete()` / `purge()`)를 호출해도:
> - `users/ada` 문서만 `archived_users/ada`로 이동한다.
> - **`users/ada/posts/*`는 사라진 부모 경로 아래 `users/ada/posts/*`에 고아로 그대로 남는다.**
> - `archive.restore('ada', users)`를 **정확히 같은 경로**로 수행하면 기존 서브컬렉션이 다시 연결되지만, **다른 부모 아래로 복원하면 연결되지 않는다.**
> - `archivedUsers.purge('ada')`만 실행하면 `users/ada/posts/*`는 재귀 삭제(예: `firebase-admin`의 `db.recursiveDelete(docRef)`)하지 않는 한 Firestore에 영구 잔류하며 계속 과금된다.

### 아카이브 및 복원 운영 체크리스트

#### 아카이브 전 체크리스트
- [ ] 모델에 서브컬렉션(`model.subcollections`)이 있는지 확인하고, 동일 경로 복원을 위해 유지할지·재귀 아카이브할지·삭제할지 결정한다.
- [ ] Security Rules가 원본에 `read` + `delete`, 아카이브에 `read` + `create` 권한을 허용하는지 확인한다(Web SDK `tx.archive()` 필수).
- [ ] 복합 `runTypedTransaction`에서는 모든 쓰기보다 **먼저** `tx.archive(doc)`을 호출한다.
- [ ] `archiveCollectionName`이 `model.name`과 다른지 확인한다.

#### 복원 전 체크리스트
- [ ] 대상 컬렉션에 동일 ID 문서가 이미 존재하지 않는지 확인한다(`restore()`는 `tx.create()`를 쓰므로 충돌 시 실패).
- [ ] 서브컬렉션이 있거나 `parentalId`가 중요하면 반드시 **동일 부모 컬렉션**으로 복원한다(`toFirestoreRestore`는 `parentalId`를 재계산하지 않음).
- [ ] `restore()`는 스키마 검증을 생략한다. 아카이브 기간 중 스키마가 바뀌었다면 복원 직후 `restoredDoc.get()`(`readFilters` 지연 마이그레이션 적용) 또는 마이그레이션 `update()`를 실행한다.
- [ ] 감사 로그의 타임스탬프 기준을 점검한다(복원 시 `archivedAt`은 제거되고 `createdAt`은 보존되며 `updatedAt`만 갱신).

#### 영구 삭제(GDPR / 보존 주기 만료) 체크리스트
- [ ] 아카이브 문서를 `purge()`하기 **전에** 원본 경로 아래 모든 서브컬렉션을 재귀 삭제하거나 익명화한다.
- [ ] 규제 준수가 필요하면 최소 감사 메타데이터(요청 티켓 ID, 시각, 수행자)를 별도 보안 저장소에 남긴다.
- [ ] 대량 보존 만료 작업은 클라이언트 `purge()` 루프 대신 Admin SDK `recursiveDelete` 청크 스크립트로 실행한다.
