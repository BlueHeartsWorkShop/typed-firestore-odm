[English](./queries-and-performance.md)

# 쿼리 및 성능

`typed-firestore-odm`에서 Firestore 읽기/쓰기 비용 제어, 인덱스 준수, 커서 페이지네이션, 대량 쓰기(bulk write), 컨버터 핫패스 튜닝을 다루는 운영 매뉴얼이다.

관련 문서: [API 레퍼런스](./api.ko.md) · [어댑터](./adapters.ko.md) · [컨버터](./converters.ko.md) · [스키마 및 마이그레이션](./schemas-and-migrations.ko.md) · [트랜잭션 및 오류](./transactions-and-errors.ko.md) · [테스팅](./testing.ko.md)

---

## 1. Firestore 과금 및 RPC 비용 매트릭스

모든 ODM 메서드는 내부적으로 Admin SDK, Web modular SDK, Memory 어댑터 호출에 결정론적으로 매핑된다. 설계 리뷰 시 이 표로 **RPC 횟수**, **네트워크 페이로드**, **Firestore 과금 읽기/쓰기 수**를 먼저 산정한다.

| ODM 연산 | Admin SDK 호출 및 RPC | Web SDK 호출 및 RPC | Firestore 과금 연산 | 네트워크 페이로드 |
| --- | --- | --- | --- | --- |
| `doc.get()` / `doc.getRaw()` / `doc.exists()` | `doc.get()` — **1 RPC** | `getDoc()` — **1 RPC** | 문서가 존재하면 읽기 1회, 없으면 **0회** *(참고: Web에서는 Security Rules의 `get()`/`exists()`가 추가 읽기를 과금할 수 있음)* | 전체 문서 바이트(없으면 빈 응답) |
| `collection.getMany(N)` | `db.getAll(...refs)` — 전체 `N`개 ID에 대해 **1 RPC** | 컬렉션별로 중복 제거 후 30개씩 분할하여 `where(documentId(), 'in', chunk)` — **`ceil(U / 30)` 병렬 RPC** (`U` = 고유 ID 수) | **Admin:** 반환된 기존 문서당 읽기 1회. **Web:** 일치하는 문서당 읽기 1회, **쿼리 RPC당 최소 1회**(0건 일치 포함) | 일치하는 문서의 전체 바이트 |
| `collection.getMany([])` | SDK 호출 없음 — **0 RPC** | SDK 호출 없음 — **0 RPC** | **읽기 0회** | 0 바이트 |
| `query.get()` / `collection.getAll()` | `query.get()` — **1 RPC** | `getDocs(query)` — **1 RPC** | 일치하는 문서당 읽기 1회, 0건 일치 시 **최소 1회** | 일치하는 모든 문서의 전체 바이트 |
| `query.first()` | 일반 쿼리에 `limit(1)` 적용 — **1 RPC** | 동일 — **1 RPC** | 일치 시 읽기 1회, 0건 일치 시 **최소 1회** | 일반 쿼리에서 최대 1개 문서 |
| `count()` / `sum(f)` / `average(f)` / `aggregate(spec)` | `query.aggregate(spec).get()` — **1 RPC** | `getAggregateFromServer(query, spec)` — **1 RPC** | **일치하는 인덱스 엔트리 1,000개당 읽기 1회**(올림, 0건 일치 시에도 쿼리당 **최소 1회**) | **문서 페이로드 전송 없음**(스칼라 숫자 결과만 전송) |
| `query.select(...fields).get()` | 네이티브 `query.select(...fields)` — **1 RPC** | `getDocs(query)` + 클라이언트 `projectFields()` — **1 RPC** | **변동 없음:** 일치하는 문서당 읽기 1회(최소 1회) | **Admin:** 프로젝션된 필드로 축소. **Web:** **전체 문서 페이로드**(네트워크 절감 없음) |
| `query.paginate({ pageSize })` | `query.limit(pageSize + 1).get()` — 페이지당 **1 RPC** | 동일 — 페이지당 **1 RPC** | 최대 `pageSize + 1`회 읽기(최소 1회). `hasMore`가 `true`일 때마다 lookahead `+1` 문서도 읽고 과금됨 | 최대 `pageSize + 1`개 문서 |
| `query.stream({ pageSize })` | 기본 `pageSize = 100`으로 `paginate()` 반복 — **`ceil(total / pageSize)` RPC** *(정확한 배수는 마지막 가득 찬 페이지에서 lookahead로 종료 감지)* | 동일 | `total`회 읽기 + 마지막이 아닌 페이지당 lookahead 최대 1회(빈 컬렉션 최소 1회) | 메모리에 동시 보관되는 문서는 **`pageSize + 1`개**로 제한 |
| `collection.bulkCreate(N, { chunkSize, concurrency })` | `db.batch()` + `batch.create()` — **`ceil(N / chunkSize)` 커밋** | 청크마다 **`runTransaction()`** (Web SDK에 네이티브 `create` 부재) — **`ceil(N / chunkSize)` 트랜잭션** | **Admin:** 쓰기 `N`회. **Web:** 쓰기 `N`회 **+ 사전 존재 확인 읽기 `N`회** | `chunkSize` 단위로 분할 전송된 `N`개 문서 페이로드 |
| `collection.bulkUpdate(N, { chunkSize, concurrency })` | `db.batch()` + `batch.update()` — **`ceil(N / chunkSize)` 커밋** | `writeBatch()` + `batch.update()` — **`ceil(N / chunkSize)` 커밋** | 쓰기 `N`회(추가 읽기 0회) | `N`개 부분 업데이트 페이로드 |
| `collection.bulkDelete(N, { chunkSize, concurrency })` | `db.batch()` + `batch.delete()` — **`ceil(N / chunkSize)` 커밋** | `writeBatch()` + `batch.delete()` — **`ceil(N / chunkSize)` 커밋** | 삭제 `N`회(쓰기로 과금) | 문서 경로만 전송 |

> [!TIP]
> **Web과 Admin의 `getMany(ids)` 비용 차이 확인:**
> - **Admin (`getAll`)**: 100개 ID를 조회해도 **1 RPC**만 발생하며 중복 ID를 네이티브로 처리한다.
> - **Web (`in` 청크)**: `createWebAdapter`는 `Map<string, Set<string>>`으로 컬렉션 경로별 ID 중복을 제거한 뒤(`src/adapters/web.ts`) 30개씩 잘라 `Promise.all`로 병렬 실행한다. 고유 ID 100개 조회 시 **4개 병렬 RPC**(`ceil(100 / 30)`)가 발생하며, 반환 시 입력 순서·중복·누락 문서(`undefined`) 위치가 그대로 복원된다.

### 읽기 연산 선택 의사결정 트리

```mermaid
flowchart TD
  Start["Firestore에서 데이터 조회 필요"] --> Q1{"개수·합계·평균만 필요한가?"}
  Q1 -->|예| Agg["count() / sum() / average() / aggregate() 사용\n(인덱스 엔트리 1,000개당 1회 읽기, 페이로드 0)"]
  Q1 -->|아니오| Q2{"정확한 문서 ID 목록을 알고 있는가?"}
  Q2 -->|예| GM["collection.getMany(ids) 사용\n(Admin: 1 RPC, Web: ceil(U/30) 병렬 RPC)"]
  Q2 -->|아니오| Q3{"결과가 메모리나 한 화면을 초과할 수 있는가?"}
  Q3 -->|UI 페이지| Pag["query.paginate({ pageSize, cursor }) 사용\n(limit(pageSize + 1), 추가 RPC 없음)"]
  Q3 -->|배치 내보내기 / 백필| Str["query.stream({ pageSize: 200, validate: false }) 사용\n(1페이지 메모리로 제한)"]
  Q3 -->|소규모 제한 쿼리| Q4{"Admin SDK이고 일부 필드만 필요한가?"}
  Q4 -->|예| Sel["query.select(...fields).get() 사용\n(네이티브 전송 절감, 기본 validate: false)"]
  Q4 -->|아니오| Get["query.limit(N).get() 또는 query.first() 사용"]
```

### 집계(Aggregation) 동작 및 엣지 케이스

`createAdminAdapter`와 `createWebAdapter` 모두 서버 집계를 실행하기 전에 `select` 제약을 제거한다(`src/adapters/admin.ts`, `src/adapters/web.ts`). 따라서 `col.select('name').count()` 호출도 정상 동작한다.

- **빈 결과 집합:**
  - `count()`는 `0` 반환
  - `sum(field)`는 `0` 반환
  - `average(field)`는 `null` 반환
- **1 RPC로 집계 묶기:** `count()`, `sum()`, `average()`를 개별 호출하는 대신 항상 단일 `aggregate({ ... })` 호출을 우선한다. 3번 나눠 호출하면 최소 1회 읽기 인덱스 스캔이 3번 과금되고 네트워크 왕복도 2회 늘어난다.
- **중첩 필드:** `sum`과 `average`는 점 표기법(dot-notation) 경로를 지원한다(예: `avgWeight: { type: 'average', field: 'meta.weight' }`).
- **누락·비숫자 필드:** Firestore는 필드가 없거나 숫자가 아닌 문서를 `sum`/`average` 계산에서 제외한다. `MemoryAdapter` 역시 유한 숫자(`typeof value === 'number' && Number.isFinite(value)`)만 누적한다(`src/adapters/memory.ts`).

```ts
// 3 RPC 대신 1 RPC로 처리
const stats = await orders
  .where('status', '==', 'paid')
  .aggregate({
    totalOrders: { type: 'count' },
    grossRevenue: { type: 'sum', field: 'amount' },
    avgOrderValue: { type: 'average', field: 'amount' },
  });
// stats: { totalOrders: number; grossRevenue: number; avgOrderValue: number | null }
```

### `select(...fields)` 동작 및 주의사항

1. **Admin vs Web 전송 비용:**
   - **Admin SDK**는 네이티브 `query.select(...fields)`를 호출해 서버가 요청되지 않은 필드를 제거한 뒤 전송한다.
   - **Web SDK**는 서버 측 필드 프로젝션이 없으므로 `createWebAdapter`가 `getDocs()`로 전체 문서를 받은 뒤 클라이언트에서 `projectFields(raw, selectFields)`를 실행한다(`src/adapters/shared.ts`).
2. **자동 검증 생략:** `TypedQuery.resolveReadOptions()`(`src/core/query.ts`)는 쿼리에 `select` 제약이 있고 `options?.validate`가 `undefined`이면 자동으로 `{ validate: false }`를 적용하여 부분 프로젝션이 `SchemaValidationError`를 던지지 않게 한다. `{ validate: true }`를 명시하면 전체 스키마 검증이 강제된다(필수 필드 누락 시 예외 발생).
3. **페이지네이션과 함께 쓸 때 `orderBy` 필드를 `select()`에서 빼지 말 것:** `paginate()`는 `lastSnapshot.data()`에서 커서 값을 읽는다. `.orderBy('price', 'desc').select('name').paginate({ pageSize: 20 })`처럼 정렬 필드를 누락하면 `getFieldByPath(data, 'price')`가 `undefined`를 반환해 다음 페이지 커서가 깨진다.
4. **경로 충돌 처리:** `projectFields()`는 `undefined` 값을 건너뛰고 빈 경로 세그먼트를 무시하며, 앞서 선택된 경로가 이미 원시값으로 채워진 키 아래에 중첩 경로를 프로젝션하려 하면(예: `'meta'`가 원시값인데 `'meta.tag'`도 선택) 충돌 경로를 조용히 건너뛴다.

### 정적 스코프와 소프트 삭제 쿼리

YAML의 `scopes`는 정적 `QuerySpec` 제약을 재사용합니다. 코드젠은 `q.apply(spec)`을 호출하는 콜백을 생성합니다. 컬렉션이나 컬렉션 그룹에서 이름으로 스코프를 호출하고 반환된 쿼리에 빌더를 이어서 사용하세요. [YAML 코드 생성](./yaml-codegen.ko.md)에서 예제를 확인할 수 있습니다.

소프트 삭제를 켜면 `active()`는 `where(marker, '==', null)`을, `trashed()`는 `where(marker, '!=', null)`을 적용합니다. 기본 마커는 `deletedAt`입니다. 두 내장 스코프는 인자를 받지 않습니다.

```ts
await users.scopes.active().get();
await users.scopes.trashed().limit(20).get();
```


---

## 2. Firestore 복합 인덱스와 `CollectionGroup` 인덱스 규칙

`typed-firestore-odm`은 Firestore 서버 측 인덱스 요구 사항을 우회하지 않으며, **`createMemoryAdapter()`는 인덱스를 검증하지 않는다.** 단위 테스트를 모두 통과한 쿼리라도 인덱스가 배포되지 않았으면 프로덕션이나 Emulator에서 `FAILED_PRECONDITION`(Admin `code: 9` / Web `'failed-precondition'`)으로 실패한다.

### 단일 필드 인덱스로 충분한 경우 vs 복합 인덱스가 필요한 경우

Firestore는 **컬렉션(Collection) 범위**에서 예외로 지정되지 않은 모든 필드의 오름차순/내림차순 단일 필드 인덱스를 자동 생성한다(컬렉션 그룹 범위에는 자동 생성되지 않음).

| 쿼리 패턴 | 필요한 인덱스 | 비고 |
| --- | --- | --- |
| 단일 `where('a', '==', v)` | 자동 단일 필드 | `Collection`에서 즉시 동작 |
| 단일 범위 `where('a', '>', v)` (선택적 `orderBy('a')` 포함) | 자동 단일 필드 | 오름/내림차순 자동 지원 |
| 다중 동등 필터 `where('a', '==', 1).where('b', '==', 2)` | 대개 자동(인덱스 병합) | 순수 동등 쿼리는 단일 필드 인덱스를 병합하지만 지연이 커지면 복합 인덱스 권장 |
| **서로 다른** 필드의 동등 + 범위/부등호: `where('status', '==', 'open').where('createdAt', '>=', t)` | **복합 인덱스 필수** | 동등 필드를 앞에, 범위/정렬 필드를 뒤에 배치 |
| **서로 다른** 필드의 동등 + `orderBy`: `where('category', '==', 'books').orderBy('price', 'desc')` | **복합 인덱스 필수** | 필드 순서와 정렬 방향이 정확히 일치해야 함 |
| 다중 `orderBy`: `orderBy('priority', 'desc').orderBy('createdAt', 'asc')` | **복합 인덱스 필수** | 동률 깨기용 `orderBy('__name__', 'desc')` 추가 시 방향까지 일치하는 복합 인덱스 필요 |
| `array-contains` / `array-contains-any` + 추가 동등 또는 `orderBy` | **복합 인덱스 필수** | 해당 필드에 `arrayConfig: "CONTAINS"` 지정 |
| 여러 필드에 걸친 `where`/`orderBy`가 포함된 `aggregate()` | **복합 인덱스 필수** | 일반 쿼리와 동일한 인덱스 규칙 적용(집계 대상 필드 포함 가능) |

### 연산자 제한 및 제약 사항

| 연산자 | 제한 / 제약 | 코드 및 운영 영향 |
| --- | --- | --- |
| `in` | 쿼리당 최대 **30**개 요소(최신 Firestore는 `in` / `array-contains-any` / `not-in` 합산 최대 30개 disjunction) | `WebAdapter.getMany()`는 `where(documentId(), 'in', chunk)` 호출을 **30개** 단위로 자동 분할 |
| `array-contains-any` | 최대 **30**개 요소; 다른 `array-contains-any` 또는 `array-contains`와 함께 사용 불가 | 쿼리 생성 전에 필터 배열 길이를 검증·제한할 것 |
| `not-in` | 최대 **10**개 요소; `null` 포함 불가; 필드가 없는 문서는 결과에서 제외 | `MemoryAdapter`도 `value.includes(null)`을 거부하고 `actual !== null`을 요구 |
| `!=` | 부등호 필터로 취급; 필드가 없는 문서 제외 | 쿼리 대상 필드가 누락된 문서는 절대 매칭되지 않음 |
| 다중 부등호 필드 | 최신 Firestore는 다중 필드 부등호를 지원(복합 인덱스 필요)하나, 인덱스 엔트리 스캔 폭이 급증할 수 있음 | 동등 필터로 먼저 범위를 좁히는 편이 유리 |
| 누락된 `orderBy` 필드 | `orderBy()`에 지정된 필드가 없는 문서는 결과에서 **조용히 제외** | 정렬 대상 선택 필드는 명시적 기본값 저장을 권장 |

> [!WARNING]
> **선택(optional) 필드에 대한 `!=`, `not-in`, `orderBy` 주의:** Firestore는 문서에 실제 존재하는 필드(명시적 `null` 포함)만 인덱싱한다. 필드가 누락된 문서는 인덱스에 없으므로 `!=`, `not-in`, `orderBy(optionalField)` 쿼리에 **절대** 포함되지 않는다.

### `CollectionGroup` 인덱스 범위 예외

Firestore의 자동 단일 필드 인덱스는 `COLLECTION` 범위에만 적용되며 **`COLLECTION_GROUP` 범위에는 적용되지 않는다.** 컬렉션 그룹에서 특정 필드에 대해 `where(...)`, `orderBy(...)`, `aggregate()`를 실행하려면 명시적인 `COLLECTION_GROUP` 필드 오버라이드(단일 필드) 또는 `"queryScope": "COLLECTION_GROUP"` 복합 인덱스가 필요하다.

> [!NOTE]
> `CollectionGroup.paginate()` / `stream()`의 기본 정렬인 `orderBy('__name__')` 및 필터 없는 `CollectionGroup.count()`는 별도 필드 오버라이드 없이 동작한다. 사용자 정의 필드로 컬렉션 그룹을 필터·정렬하는 순간(예: `comments.where('votes', '>=', 5).orderBy('votes', 'desc')`) `firestore.indexes.json`을 배포해야 한다.

```json
{
  "indexes": [
    {
      "collectionGroup": "orders",
      "queryScope": "COLLECTION",
      "fields": [
        { "fieldPath": "status", "order": "ASCENDING" },
        { "fieldPath": "createdAt", "order": "DESCENDING" },
        { "fieldPath": "__name__", "order": "DESCENDING" }
      ]
    },
    {
      "collectionGroup": "comments",
      "queryScope": "COLLECTION_GROUP",
      "fields": [
        { "fieldPath": "status", "order": "ASCENDING" },
        { "fieldPath": "votes", "order": "DESCENDING" },
        { "fieldPath": "__name__", "order": "DESCENDING" }
      ]
    }
  ],
  "fieldOverrides": [
    {
      "collectionGroup": "comments",
      "fieldPath": "votes",
      "indexes": [
        { "order": "ASCENDING", "queryScope": "COLLECTION" },
        { "order": "DESCENDING", "queryScope": "COLLECTION" },
        { "order": "ASCENDING", "queryScope": "COLLECTION_GROUP" },
        { "order": "DESCENDING", "queryScope": "COLLECTION_GROUP" }
      ]
    },
    {
      "collectionGroup": "users",
      "fieldPath": "largeRawPayload",
      "indexes": []
    }
  ]
}
```

> [!TIP]
> **쿼리하지 않는 대용량 필드는 인덱싱 비활성화(`"indexes": []`):** 웹훅 원본 페이로드나 긴 본문처럼 검색하지 않는 고변동 필드를 제외하면 쓰기 지연, 저장 비용, 문서당 인덱스 엔트리 한도(최대 40,000개)를 줄일 수 있다.

### `firestore.indexes.json`의 `fieldOverrides`

`index: false`는 단일 필드 색인에서 제외하고, `ttl: true`는 `date` 또는 `timestamp` 필드의 Firestore TTL 정책을 생성합니다. TTL만 설정하면 기본 컬렉션 범위의 오름차순, 내림차순, 배열 색인이 생성됩니다. 두 옵션을 함께 지정하면 `ttl: true`와 `indexes: []`가 출력됩니다. 복합 색인은 별도로 선언합니다.

```json
{
  "indexes": [],
  "fieldOverrides": [
    {
      "collectionGroup": "comments",
      "fieldPath": "largeRawPayload",
      "indexes": []
    },
    {
      "collectionGroup": "sessions",
      "fieldPath": "expiresAt",
      "ttl": true,
      "indexes": []
    }
  ]
}
```

CLI는 `--indexes firestore.indexes.json`으로 이 설정을 기록합니다. 필드 문법은 [YAML 코드 생성](./yaml-codegen.ko.md)을 참고하세요.

---

## 3. 커서 페이지네이션(`paginate`) 및 스트리밍(`stream`) 심층 분석

Firestore에서 오프셋 기반 페이지네이션은 건너뛴 문서까지 모두 읽고 과금하므로 피해야 한다. `typed-firestore-odm`은 `TypedQuery`, `Collection`, `CollectionGroup`에 커서 기반 페이지네이션을 기본 제공한다(`src/core/query.ts`, `src/core/collection-group.ts`).

### `paginate()` 내부 동작 원리 (`limit(pageSize + 1)`)

`paginate({ pageSize, cursor, validate })`는 별도 `count()` 호출 없이 **페이지당 정확히 1회 쿼리 RPC**로 동작한다.

1. `pageSize`가 1 이상의 정수인지 확인하고 `limit()` 또는 `limitToLast()`가 포함된 쿼리는 거부한다.
2. 정렬 목록에 없는 부등식 필드를 필드명 순으로 `__name__` 앞에 추가한다. `__name__` 정렬이 없으면 마지막에 추가한다. 자동으로 추가하는 정렬은 마지막 명시적 정렬과 같은 방향을 쓰며, 기본값은 오름차순이다.
3. 마지막 `select()`가 `__name__` 외의 모든 정렬 필드를 포함하는지 확인한다. 상위 필드 선택은 하위 필드도 포함한다.
4. 커서가 있으면 `startAfter(...cursor)`를 적용한 뒤 `limit(pageSize + 1)`로 조회한다.
5. 다음 페이지가 있으면 반환할 마지막 문서의 정렬 값과 키로 `nextCursor`를 만든다. 최대 `pageSize`개 문서를 변환하며 `select()` 사용 시 기본값은 `validate: false`다.

```ts
// 첫 페이지
const page1 = await orders
  .where('status', '==', 'paid')
  .orderBy('createdAt', 'desc')
  .paginate({ pageSize: 25 });

// 다음 페이지 (nextCursor를 그대로 전달)
if (page1.hasMore && page1.nextCursor !== undefined) {
  const page2 = await orders
    .where('status', '==', 'paid')
    .orderBy('createdAt', 'desc')
    .paginate({ pageSize: 25, cursor: page1.nextCursor });
}
```

### 기본 `__name__` 정렬 (`id` vs `path`)

`nextCursor`를 만들 때 쿼리 범위에 따라 `'__name__'`에서 추출하는 값이 달라진다(`src/core/query.ts`):

| 쿼리 범위 | `'__name__'` 추출 값 | 어댑터 변환 |
| --- | --- | --- |
| `Collection` | `lastSnapshot.id` (단일 문서 ID) | Admin: `FieldPath.documentId()` · Web: `documentId()` |
| `CollectionGroup` | `lastSnapshot.path` (상대 전체 경로, 예: `users/ada/posts/p1`) | Admin: `FieldPath.documentId()` · Web: `documentId()` |

컬렉션 그룹에서는 서로 다른 부모 아래에 동일한 자식 문서 ID(예: `users/ada/posts/shared`와 `users/grace/posts/shared`)가 존재할 수 있으므로 Firestore가 `documentId()` 커서에 전체 문서 경로를 요구한다.

### 정렬 값이 같은 문서의 커서

문서 A, B, C의 `createdAt`이 모두 `1000`이면 `.orderBy('createdAt', 'desc')`에 문서 키 내림차순 정렬이 추가된다. 페이지 크기가 2일 때 첫 페이지는 C와 B를 반환하며, 다음 페이지는 커서 `[1000, 'B']`를 사용해 A부터 읽는다.

### 정확한 경계값 동작 및 직렬화

- **정확한 배수(`total = 4`, `pageSize = 2`):**
  - 1페이지는 `limit(3)`으로 3개 스냅샷을 수신 → `hasMore = true`, `[doc1, doc2]` 반환, `nextCursor = ['doc2']`.
  - 2페이지는 `startAfter('doc2').limit(3)`으로 2개 스냅샷(`[doc3, doc4]`) 수신 → `2 <= 2`이므로 `hasMore = false`, `nextCursor = undefined`. 불필요한 빈 3페이지 RPC가 발생하지 않는다.
- **HTTP/JSON 커서 직렬화:** `nextCursor`는 `readonly unknown[]`다. `orderBy` 필드가 `Timestamp`인 경우 `JSON.stringify`를 거치면 타입이 사라져 일반 객체 `{ seconds, nanoseconds }`가 되며, 이를 그대로 다시 `cursor`로 넘기면 Firestore가 거부하거나 잘못 정렬할 수 있다. 반드시 `Timestamp`(Admin/Web 클래스)나 `Date`로 복원해 전달한다.

### `stream()`을 이용한 메모리 제한 내보내기 및 백필

`stream({ pageSize = 100, validate })`는 `paginate()`를 감싼 `AsyncGenerator`다. 메모리에 **한 페이지(`pageSize + 1`개 스냅샷)**만 유지하며, `for await` 루프를 조기 `break`하면 이후 페이지 RPC를 즉시 중단한다.

```ts
// 메모리 제한 백필: 페이지당 200건, 신뢰된 내부 데이터이므로 Zod 검증 생략
let processed = 0;
const pendingUpdates: Array<{ id: string; data: { schemaVersion: number } }> = [];

for await (const doc of users
  .where('schemaVersion', '==', 1)
  .orderBy('__name__', 'asc')
  .stream({ pageSize: 200, validate: false })) {
  pendingUpdates.push({ id: doc.id, data: { schemaVersion: 2 } });

  if (pendingUpdates.length === 500) {
    await users.bulkUpdate(pendingUpdates.splice(0, 500));
    processed += 500;
  }
}

if (pendingUpdates.length > 0) {
  await users.bulkUpdate(pendingUpdates);
  processed += pendingUpdates.length;
}
```

> [!TIP]
> **`stream({ pageSize })` 튜닝 기준:**
> - **소형 문서(< 2 KiB):** `pageSize: 200`–`500`으로 왕복 횟수를 줄이면서 메모리를 수 MiB 이내로 유지한다.
> - **대형 문서(100 KiB–1 MiB):** 힙 스파이크 및 gRPC 응답 시간 초과 방지를 위해 `pageSize: 20`–`50`으로 낮춘다.
> - **장시간 작업 타임아웃 대비:** Cloud Functions 등 실행 시간 제한 환경에서는 단일 `stream()` 루프 대신 `paginate()`의 `nextCursor`를 체크포인트 문서에 저장해 재개 가능하게 설계한다.

---

## 4. 대량 쓰기 엔지니어링 (`bulkCreate` / `bulkUpdate` / `bulkDelete`)

세 대량 쓰기 헬퍼는 모두 입력 배열을 고정 청크로 나누어 각 청크를 단일 Firestore 배치로 커밋한다(`src/core/references.ts`).

### 옵션 및 검증 규칙

| 옵션 | 기본값 | 허용 범위 | 잘못된 값 동작 |
| --- | --- | --- | --- |
| `chunkSize` | `500` | 정수 `1..500` | `RangeError('chunkSize must be an integer between 1 and 500')` |
| `concurrency` | `1` | 정수 `>= 1` | `RangeError('concurrency must be an integer >= 1')` |

- 빈 배열(`[]`) 전달 시 **0 RPC**로 즉시 반환한다(`bulkCreate([])`는 `[]` 반환).
- `bulkCreate`는 `item.id`가 없으면 사전에 ID를 생성하여 `Document` 참조를 준비하고, **입력 순서 그대로** `readonly Document<TModel>[]`를 반환한다.

### 청크 크기 및 동시성 튜닝

| 워크로드 특성 | 권장 `chunkSize` | 권장 `concurrency` | 이유 |
| --- | --- | --- | --- |
| 소형 문서(< 1 KiB), 낮은 경합 | `500` (기본값) | `1`–`4` | 10 MiB 한도 안에서 커밋 RPC 횟수 최소화 |
| 중형 문서(~10–25 KiB) | `200`–`400` | `1`–`2` | **배치 요청 10 MiB 한도** 초과 방지 |
| 대형 문서(100–500 KiB) | `15`–`50` | `1` | 재시도 여유를 포함해 각 커밋을 10 MiB 이하로 유지 |
| 신규 컬렉션(콜드 파티션) | `200`–`500` | `1` (점진 증가) | Firestore **500/50/5 램프업 규칙** 준수 |
| **Web SDK**에서의 `bulkCreate` | `50`–`200` | `1`–`2` | 청크 전체가 `N`회 사전 읽기 포함 트랜잭션으로 실행됨(아래 경고 참고) |

> [!WARNING]
> **Web SDK `bulkCreate`의 숨겨진 비용:** Web modular SDK에는 네이티브 `batch.create()`가 없다. `src/adapters/web.ts`의 `createBatch().commit()`은 `writes.some(write => write.type === 'create')`가 `true`이면 **청크 전체를 `runTransaction()` 안에서 실행**하며, 쓰기 전에 모든 문서의 존재 여부를 읽는다. 따라서 Web에서 `bulkCreate(500)`은 청크당 **읽기 500회 + 쓰기 500회**를 소모하고 트랜잭션 타임아웃·경합 재시도의 영향을 받는다. 대량 `bulkCreate`는 가능한 한 **Admin SDK**에서 수행한다.

### 청크 간 비원자성 및 부분 실패 복구

각 청크는 원자적으로 커밋되지만 **청크끼리는 원자적이지 않다.** 예를 들어 1,200건의 `bulkCreate`가 `[500, 500, 200]` 3개 청크로 나뉘고 2번 청크가 중복 ID, 네트워크 오류, 페이로드 초과로 실패하면:

- 1번 청크(`0..499`)는 이미 Firestore에 **커밋 완료** 상태다.
- 2번 청크(`500..999`)는 전체 롤백된다.
- `concurrency > 1`이면 3번 청크(`1000..1199`)도 **이미 커밋**되었을 수 있다.

**멱등성 기반 복구 패턴:**

1. **결정론적 ID 사용:** 외부 데이터 적재 시 무작위 ID 대신 원본 키 해시 등 결정론적 ID를 부여해야 실패 청크 재실행 시 중복 문서가 생기지 않는다.
2. **순차 체크포인트(`concurrency: 1`):** 재개 가능한 백필에서는 `concurrency: 1`로 두고 각 배치 성공 직후 별도 메타데이터 문서에 체크포인트 오프셋/커서를 기록한다.
3. **`ALREADY_EXISTS` 사전 필터:** `bulkCreate`는 청크 내 단 하나의 ID라도 이미 존재하면 청크 전체가 실패한다. 부분 중복이 예상되면 `collection.getMany(ids, { validate: false })`로 기존 ID를 먼저 제외한다.
4. **단일 배치 내 중복 ID 금지:** 같은 `bulkCreate` 청크에 동일 문서 ID를 두 번 넣지 않는다.

```ts
// 결정론적 ID와 체크포인트를 사용한 멱등적 대량 적재
const CHUNK = 250;
for (let offset = resumeFrom; offset < rows.length; offset += CHUNK) {
  const slice = rows.slice(offset, offset + CHUNK);
  await items.bulkUpdate(
    slice.map(row => ({ id: row.externalId, data: { syncedAt: new Date() } })),
    { chunkSize: CHUNK, concurrency: 1 },
  );
  await checkpointDoc.set({ lastOffset: offset + slice.length }, { merge: true });
}
```

### Firestore 쓰기 속도 제한 및 500/50/5 규칙

Firestore는 키 범위별 태블릿 분할을 자동으로 수행하지만 워밍업에 시간이 걸린다.

- **500/50/5 규칙:** 새 컬렉션이나 핫 키 접두사는 **초당 500 쓰기 이하**로 시작하고, 목표 처리량에 도달할 때까지 **5분마다 최대 50%**씩만 증설한다.
- **순차·단조 증가 문서 ID 회피:** `00001`, `00002`, `2026-12-27T00:00:01Z`, 자동 증가 정수 ID는 모든 쓰기를 단일 태블릿 분할에 집중시켜 경합(`ABORTED` / `DEADLINE_EXCEEDED`)을 유발한다. Firestore 무작위 자동 ID(`collection.doc()`), UUIDv4, 해시 접두사 키를 사용한다.
- **고처리량 환경의 단조 증가 타임스탬프:** 쿼리하지 않는 타임스탬프 필드는 `firestore.indexes.json`에서 `"indexes": []`로 제외한다.
- **플랫폼 하드 한도:**
  - 문서당 최대 **1 MiB**
  - 배치/트랜잭션 요청 페이로드 최대 **10 MiB**
  - 배치당 최대 **500건** 쓰기(ODM에서 `chunkSize <= 500` 강제)
  - 단일 문서당 지속 **~1 쓰기/초**(핫 카운터는 샤딩 필요)

---

## 5. 런타임 핫패스 및 검증 트레이드오프

네트워크 I/O를 최적화한 뒤 `typed-firestore-odm`에서 가장 큰 CPU 비용은 `ConverterPipeline`(`src/converters/pipeline.ts`) 내부의 스키마 검증과 재귀적 객체 복사다.

### `get()`, `get({ validate: false })`, `validateOnGet: false`, `getRaw()` 선택 기준

| API / 옵션 | `id` 주입 | `readFilters` 실행 | 스키마 검증 및 변환 | 적합한 용도 |
| --- | --- | --- | --- | --- |
| `get()` (기본값) | 예 *(`injectId: false` 제외)* | 예 | 예 (`get ?? base`) | 외부 API 경계, 사용자 응답 읽기, 마이그레이션 직후 검증 |
| `get({ validate: false })` | 예 | 예 | **아니오** | 신뢰된 내부 데이터 핫 루프, `paginate`/`stream` 백필, 읽기 집중 대시보드 |
| `validateOnGet: false` (모델 옵션) | 예 | 예 | **아니오** *(호출별 `{ validate: true }`로 재정의 가능)* | 쓰기가 엄격히 검증되는 고QPS 읽기 중심 모델 |
| `select(...fields).get()` | 예 | 예 | **아니오** *(자동 설정; `{ validate: true }`로 재정의 가능)* | 부분 필드 프로젝션(전송 절감은 Admin SDK 전용) |
| `getRaw()` | **아니오** | **아니오** | **아니오** | 아카이브 복사, 마이그레이션 점검, 손상된 저장 문서 디버깅 |

우선순위 공식(`src/converters/pipeline.ts`):

```ts
const shouldValidate = options?.validate ?? (this.options.validateOnGet !== false);
```

- 호출별 `options.validate`가 모델의 `validateOnGet`보다 **항상 우선**한다.
- 검증을 건너뛰면 스키마 변환(`z.string().trim()`, `.transform()`, `.default()` 등)도 **함께 건너뛴다.** 호출부가 변환 결과에 의존한다면 `validate: false` 사용 시 불변식이 유지되는지 확인해야 한다.

**검증 생략이 안전한 경우 vs 필수인 경우:**

- **안전한 경우:**
  - 모든 쓰기가 이미 `validateOnWrite`를 통과한 내부 대시보드·분석 목록 조회
  - 재인덱싱·집계 목적의 신뢰된 백필/내보내기 스트림
  - 전체 문서 스키마 통과가 애초에 불가능한 `select(...)` 프로젝션
- **필수인 경우(`{ validate: true }`):**
  - 외부 도구나 구버전 앱이 기록한 레거시 컬렉션
  - 스키마 마이그레이션 또는 지연 마이그레이션 `readFilter` 배포 직후
  - 결제·권한·보안 핵심 로직으로 유입되는 모든 경계
  - 스키마 드리프트 가능성이 있는 문서를 점검하는 관리자 도구

### `ConverterPipeline` 핫패스 메커니즘

`src/converters/pipeline.ts`는 `tests/unit/hotpath.test.ts`와 `tests/bench/pipeline.bench.ts`로 검증되는 세 가지 고속 경로를 제공한다.

#### 1. O(1) 제외 조회(`excludedSet`) 및 `hasNestedExclusions`

`ConverterPipeline` 생성자는 다음 구조를 미리 계산한다.
- `excludedSet: ReadonlySet<string>` — `'id'`, `immutableFields`(기본 `['id', 'createdAt']`), `ignoreAttributesAtUpdate`를 포함
- `hasNestedExclusions: boolean` — 점(`.`)이 포함된 항목이 하나라도 있을 때만 `true`
- `nestedPrefixes: ReadonlySet<string>` — 모든 상위 접두사(예: `'meta.audit.createdBy'`에 대해 `'meta'`, `'meta.audit'`)

`toFirestoreUpdate()` 및 `toFirestoreSet()` 동작:
- **평면 제외 고속 경로(`hasNestedExclusions === false`):** `Object.keys(data)`를 1회 순회하며 O(1) `Set.has()`로 검사한다. 제외된 키가 없으면 **`stripUpdateFields()`가 원본 객체 참조를 그대로 반환**한다(할당 0, 복사 0). 첫 제외 키를 만난 순간에만 지연 할당으로 `{}`를 만든다.
- **중첩 제외 경로(`hasNestedExclusions === true`):** `nestedPrefixes`에 포함된 경로의 일반 객체로만 재귀 진입한다(`FieldValueSentinel`, `TimestampLike`, 배열, 무관한 형제 맵 미진입). 비어 있지 않던 중첩 맵이 스트리핑 후 완전히 비면 저장된 맵을 `{}`로 덮어쓰지 않도록 상위 키를 제거한다. 반면 호출자가 명시적으로 넘긴 빈 맵(`{ meta: {} }`)은 보존한다.

#### 2. 센티널 없는 무복사 쓰기 검증(Zero-Copy Write Validation)

`validateWrite(schema, data)`는 다음 순서로 실행된다.
1. `containsSentinel(data)`로 센티널 존재 여부를 확인한다(`Date`, `Uint8Array`, `TimestampLike`는 즉시 `false` 반환).
2. **고속 경로(센티널 없음):** `safeValidateSchema(schema, data)`를 입력 객체에 직접 호출한다(**복사 0, 플레이스홀더 재시도 0, 센티널 복원 0**).
3. **센티널 경로(`increment`, `serverTimestamp`, `arrayUnion`, `arrayRemove`, `deleteField` 포함):**
   - `copyForValidation()`으로 페이로드를 깊은 복사해 센티널을 분리한다.
   - 스키마가 센티널 경로를 거부하면 `placeholdersFor()`(`increment` → `[operand, 0]`, `arrayUnion`/`arrayRemove` → 복사된 요소 배열, `serverTimestamp` → `[timestampLike, Date]`, `deleteField` → `[OMIT]`)로 재시도해 형제 필드의 스키마 변환을 보존한다.
   - 센티널과 무관한 검증 오류는 그대로 `SchemaValidationError`를 던진다.
   - 최종 출력에 `restoreSentinels()`로 원본 센티널 객체를 복원한다.

> [!TIP]
> **핫 모델 최적화 팁:**
> - 중첩 제거가 실제로 필요한 경우가 아니면 `immutableFields`를 평면 키(예: `['id', 'createdAt']`)로 유지한다.
> - `FieldValue` 센티널은 서버 원자성이 필요한 카운터·업데이트에만 사용한다. 일반 쓰기는 자동으로 무복사 검증 경로를 탄다.
> - 스키마나 파이프라인 옵션을 바꾼 뒤에는 `pnpm bench`로 회귀 여부를 확인한다([테스팅](./testing.ko.md)).

---

## 6. 프로덕션 쿼리 및 쓰기 체크리스트

- [ ] 모든 컬렉션 쿼리가 `limit(N)`으로 제한되거나 `paginate()` / `stream()`을 사용한다.
- [ ] 개수·합계·평균 계산은 `getAll()` 대신 `count()` / `sum()` / `average()` / `aggregate()`를 사용한다.
- [ ] 다중 ID 조회는 `Promise.all(ids.map(id => doc(id).get()))` 대신 `collection.getMany(ids)`를 사용한다.
- [ ] `paginate()` / `stream()`과 함께 쓰는 모든 `select(...)`에 모든 `orderBy` 필드가 포함되었다.
- [ ] 모든 복합 인덱스와 `COLLECTION_GROUP` 필드 오버라이드가 `firestore.indexes.json`에 정의되고 Emulator에서 검증되었다.
- [ ] 대량 `bulkCreate` 작업은 추가 사전 읽기 트랜잭션을 피하기 위해 Web SDK가 아닌 Admin SDK에서 실행한다.
- [ ] `bulk*`의 `chunkSize`가 배치 **10 MiB** 한도 아래로 충분히 조정되었고 부분 실패 복구가 멱등적이다.
- [ ] 신규 컬렉션 및 고처리량 쓰기는 무작위/UUID ID를 사용하며 **500/50/5** 램프업 규칙을 준수한다.
- [ ] 경계별 읽기 검증 트레이드오프(`validate: false` vs `validate: true`)가 의도적으로 결정되고 문서화되었다.
