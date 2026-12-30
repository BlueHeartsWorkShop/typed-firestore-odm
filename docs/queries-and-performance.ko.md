[English](./queries-and-performance.md)

# 쿼리 및 성능

필요한 결과 형태에 맞춰 Firestore 읽기 방식을 고르고, SDK 호출 수, 읽은 문서와 인덱스 항목 수, 전송량, 컨버터 처리 비용을 각각 산정하세요. 이 매뉴얼은 v0.6.0을 다루며 과금과 인덱스 예시는 Firestore Standard Edition 기준입니다.

[API 레퍼런스](./api.ko.md) · [어댑터](./adapters.ko.md) · [컨버터](./converters.ko.md) · [스키마 및 마이그레이션](./schemas-and-migrations.ko.md) · [트랜잭션과 오류](./transactions-and-errors.ko.md)

## 1. Firestore 과금 및 RPC 비용 매트릭스

표는 어댑터가 시작하는 SDK 작업 수를 기준으로 합니다. 실제 네트워크 요청 수는 SDK 캐시와 재시도의 영향을 받습니다. 문서, 인덱스 항목, Security Rules 평가에 필요한 추가 문서 읽기는 Firestore 과금 규칙을 적용해 산정하세요.

| 작업 | Admin SDK | Web SDK | 비용과 전송량 |
| --- | --- | --- | --- |
| `doc.get()`, `doc.getRaw()`, `doc.exists()` | `doc.get()` | `getDoc()` | 단건 조회입니다. 존재 여부만 확인해도 반환 스냅샷에 전체 문서가 들어갈 수 있습니다. |
| `collection.getMany(ids)` | 참조를 최대 500개씩 나누어 `db.getAll(...refs)`을 순차 호출합니다. | 기본 `'getDoc'`은 고유 경로마다 `getDoc()`을 호출하며 최대 20개를 동시에 실행합니다. `'inQuery'`를 선택하면 컬렉션별로 ID를 최대 30개씩 묶어 최대 20개 쿼리를 동시에 실행합니다. | 존재하는 문서의 전체 스냅샷을 가져옵니다. `'inQuery'`에서는 서버 쿼리마다 최소 읽기 요금이 적용됩니다. |
| `query.get()`, `collection.getAll()` | `query.get()` | `getDocs()` | 일치한 문서와 해당되는 인덱스 항목 읽기를 과금하며, 서버 쿼리 최소 요금이 적용됩니다. |
| `query.first()` | 정방향 쿼리에는 `limit(1)`을 적용합니다. 유효한 제한이 `limitToLast()`면 기존 범위를 유지합니다. | ODM 동작이 같습니다. | 유효한 제한이 `limit(0)`이면 서버에서 스냅샷을 요청하지 않고 빈 결과를 반환합니다. |
| `count()`, `sum(field)`, `average(field)`, `aggregate(spec)` | `query.aggregate(spec).get()` | `getAggregateFromServer()` | 문서 본문 없이 숫자 결과를 가져옵니다. 인덱스 항목 읽기가 과금되는 경우 최대 1,000개당 읽기 1회로 계산합니다. 인덱스 항목을 하나도 스캔하지 않은 집계에는 최소 읽기 1회가 적용됩니다. |
| `query.select(...fields).get()` | 서버 측 프로젝션. | 전체 스냅샷을 받은 후 클라이언트 측 프로젝션. | Admin은 응답 크기를 줄일 수 있습니다. 프로젝션 자체로 일치 문서 수는 줄지 않습니다. |
| `query.paginate({ pageSize })` | 페이지마다 `limit(pageSize + 1)`을 적용해 한 번 조회합니다. | ODM 동작이 같습니다. | 다음 페이지 확인용 문서를 가져오며 다음 페이지에서 다시 읽을 수 있습니다. |
| `query.stream(options)` | 페이지네이션을 반복합니다. | ODM 동작이 같습니다. | 확인용 문서를 포함해 가져온 페이지마다 쿼리 비용이 발생합니다. 반환 개수 제한 때문에 읽어 온 일부 항목이 사용되지 않을 수 있습니다. |

::: tip Web에서 ID를 알고 있는 경우
한 컬렉션에서 고유 ID 100개를 지정하면 `'getDoc'`은 단건 읽기 100개, `'inQuery'`는 쿼리 4개를 실행합니다. 두 전략 모두 입력 순서를 복원하고 중복은 반복하며, 없는 문서는 `getMany()` 결과에서 `undefined`로 표시합니다. 기본적으로 소프트 삭제 문서도 `undefined`입니다. 빈 ID 배열은 어댑터를 호출하지 않습니다. `'inQuery'`를 선택하기 전에 Security Rules가 해당 쿼리를 허용하는지 확인하세요.
:::

[Firestore 과금](https://firebase.google.com/docs/firestore/pricing) · [Firestore Security Rules와 쿼리](https://firebase.google.com/docs/firestore/security/rules-query)

### 읽기 연산 선택 의사결정 트리

문서 ID 하나를 알고 있으면 `doc(id).get()`, 여러 ID를 알고 있으면 `getMany(ids)`를 사용하세요. 요약 값만 필요하면 집계를 사용합니다. API나 UI의 한 페이지에는 `paginate()`, 데이터를 순차 처리하는 전체 순회에는 `stream()`을 사용하세요.

<ManualDiagram variant="read-decision" locale="ko" />

### 집계(Aggregation) 동작 및 엣지 케이스

Admin과 Web은 집계를 실행하기 전에 `select`를 제거합니다. 빈 결과에서 개수와 합계는 `0`, 평균은 `null`입니다. 집계를 합치면 SDK 쿼리를 한 번 실행하지만, Firestore에서는 서로 다른 필드를 하나의 쿼리로 집계할 때 모든 대상 필드를 가진 문서만 포함될 수 있습니다. Memory는 일치한 메모리 스냅샷에서 각 결과를 계산하고 JavaScript의 `typeof value === 'number'` 조건을 만족하는 값을 숫자로 취급합니다. 일부 문서에만 있는 필드의 집계는 대상 서비스에서 검증하세요. [Firestore 집계 쿼리](https://firebase.google.com/docs/firestore/query-data/aggregation-queries)

```ts
import { defineModel } from '@blueheartsworkshop/typed-firestore-odm';
import { createMemoryAdapter } from '@blueheartsworkshop/typed-firestore-odm/memory';
import { z } from 'zod';

const Order = defineModel({
  name: 'orders',
  schema: z.object({ status: z.enum(['open', 'paid']), amount: z.number() }),
});
const orders = Order.collection(createMemoryAdapter());

const paid = orders.where('status', '==', 'paid');
const totals = await paid.aggregate({
  orderCount: { type: 'count' },
  gross: { type: 'sum', field: 'amount' },
  mean: { type: 'average', field: 'amount' },
});
```

### `select(...fields)` 동작 및 주의사항

- `select(...fields)`로 반환 형태를 제한할 수 있습니다. Admin은 서버에서, Web과 Memory는 로컬에서 프로젝션합니다.
- 프로젝션을 적용한 변환 읽기의 기본값은 `validate: false`입니다. `{ validate: true }`를 전달하면 문서 스키마가 적용되고 필수 필드가 없을 때 `SchemaValidationError`가 발생할 수 있습니다. 두 경우 모두 마이그레이션과 읽기 콜백은 실행됩니다.
- 페이지네이션에 프로젝션을 적용할 때는 암시적으로 정렬되는 부등식 필드까지 모든 유효 정렬 필드를 포함하세요. 상위 맵을 선택하면 하위 경로도 포함됩니다. 문서 키는 별도로 처리합니다.

### 정적 스코프와 소프트 삭제 쿼리

소프트 삭제를 활성화하면 일반 컬렉션 쿼리에 `where(marker, '==', null)`이 추가됩니다. 이미 마커 필터를 지정했거나 삭제 문서를 포함하면 해당 필터가 추가되지 않습니다. 기본 마커는 `deletedAt`입니다. `includeDeleted()`는 암시적 필터를 생략합니다. `onlyDeleted()`는 기존 필터가 삭제를 이미 의미하지 않는 경우 null이 아닌 값으로 필터링하고, null만 허용하는 필터와 충돌하면 `QueryConstraintError`를 던집니다. 기본 스코프 `active()`와 `trashed()`는 인수 없이 활성 문서와 삭제 문서를 각각 조회합니다. 암시적 활성 쿼리에는 마커가 없는 문서가 포함되지 않습니다.

YAML 정적 스코프는 재사용할 `QuerySpec` 제약을 적용하는 콜백을 생성합니다. 반환된 쿼리에 빌더를 이어서 호출할 수 있습니다. [YAML 코드 생성](./yaml-codegen.ko.md)

```ts
const User = defineModel({
  name: 'users',
  schema: z.object({ displayName: z.string() }),
  softDelete: true,
});
const users = User.collection(createMemoryAdapter());

await users.scopes.active().get();
await users.scopes.trashed().limit(20).get();
```

## 2. Firestore 복합 인덱스와 `CollectionGroup` 인덱스 규칙

Firestore는 배포된 인덱스에 따라 쿼리를 실행합니다. Memory는 Firestore 인덱스 구성 없이 쿼리를 평가합니다. 인덱스 누락 오류를 분석할 때는 소프트 삭제 마커와 페이지네이션 정렬까지 포함한 유효 필터와 정렬을 확인하세요. Admin과 Web은 SDK의 failed-precondition 오류를 코드가 `'invalid-argument'`인 `OdmError`로 변환합니다. 메시지와 원인 오류에서 Firestore 인덱스 진단을 확인할 수 있습니다.

### 단일 필드 인덱스로 충분한 경우 vs 복합 인덱스가 필요한 경우

| 쿼리 형태 | Standard Edition 인덱스 설계 |
| --- | --- |
| 한 필드의 동등 또는 범위 조건 | 인덱싱 면제 대상이 아니면 일반적으로 기본 컬렉션 범위 단일 필드 인덱스로 처리합니다. |
| 여러 동등 필터 | Firestore는 지원하는 쿼리 형태에 인덱스 병합을 적용할 수 있습니다. |
| 다른 필드의 동등·부등식 조건 조합 또는 여러 정렬 필드 | 복합 인덱스를 준비합니다. 백엔드의 인덱스 진단에서 필드 순서, 방향, 범위를 확인하세요. |
| 추가 제약이 있는 배열 포함 조건 | 복합 인덱스로 인덱스 병합을 줄일 수 있습니다. 포함 조건의 필드에는 배열 인덱싱을 사용합니다. |

[Firestore 인덱스 개요](https://firebase.google.com/docs/firestore/query-data/index-overview)

### 연산자 제한 및 제약 사항

| 제약 | v0.6.0 동작 또는 서버 요구사항 |
| --- | --- |
| `in`, `array-contains-any` | 어댑터가 값이 1~30개인 배열인지 검증합니다. Firestore는 별도로 전개한 논리합을 최대 30개로 제한합니다. |
| `not-in` | 어댑터가 값이 1~10개인 배열인지 검증합니다. `not-in`과 `!=` 같은 조합에는 Firestore 자체 제약이 적용됩니다. |
| 배열 포함 필터 | 공통 어댑터 검증은 쿼리 하나에 `array-contains` 또는 `array-contains-any` 필터를 최대 하나 허용합니다. |
| 정렬 필드 누락 | 정렬 필드가 없는 문서는 Firestore 쿼리 결과에서 제외됩니다. |

공통 검증은 `undefined` 같은 잘못된 필터 값을 `QueryConstraintError`로 거부합니다. [Firestore 쿼리 제약](https://firebase.google.com/docs/firestore/query-data/queries#query_limitations)

### `CollectionGroup` 인덱스 범위 예외

컬렉션 범위에 생성된 단일 필드 인덱스는 컬렉션 그룹에 걸쳐 필터링하거나 정렬하는 쿼리를 처리하지 않습니다. 사용자 필드 하나를 쓰는 단순 쿼리에는 그룹 범위 단일 필드 인덱스를, 복합 인덱스가 필요한 쿼리에는 그룹 범위 복합 인덱스를 사용하세요. 아래 구성은 `comments` 컬렉션 그룹에서 `status == 'visible'` 조건과 `votes` 내림차순을 함께 사용합니다.

```json
{
  "indexes": [
    {
      "collectionGroup": "comments",
      "queryScope": "COLLECTION_GROUP",
      "fields": [
        { "fieldPath": "status", "order": "ASCENDING" },
        { "fieldPath": "votes", "order": "DESCENDING" }
      ]
    }
  ],
  "fieldOverrides": []
}
```

### `firestore.indexes.json`의 `fieldOverrides`

YAML 코드 생성에서 `index: false`는 단일 필드 인덱싱 면제를 출력하고, `ttl: true`는 `date`나 `timestamp` 필드의 TTL을 활성화합니다. 함께 적용하면 `ttl: true`와 `indexes: []`가 생성됩니다. CLI의 `--indexes`에 출력 경로를 전달하세요. 복합 인덱스는 별도로 선언하고 쿼리에 필요 없는 단일 필드 인덱스만 면제하세요. [YAML 코드 생성](./yaml-codegen.ko.md)

## 3. 커서 페이지네이션(`paginate`) 및 스트리밍(`stream`) 심층 분석

커서를 사용해 이전 페이지의 마지막 스냅샷 다음부터 다시 읽을 수 있습니다. 요청 사이에 쿼리 형태와 정렬 방향을 동일하게 유지하세요. 각 페이지는 별도의 읽기이므로 동시 쓰기가 결과 집합을 바꿀 수 있습니다.

### `paginate()` 내부 동작 원리 (`limit(pageSize + 1)`)

`paginate({ pageSize, cursor?, validate? })`는 `Promise<PageResult<TResult>>`를 반환합니다. 결과에는 `items`, `nextCursor`, `hasMore`가 있습니다.

1. `pageSize`가 양의 정수가 아니면 `RangeError`가 발생합니다. 쿼리에 `limit()` 또는 `limitToLast()`가 있으면 `Error`가 발생합니다.
2. `__name__` 정렬을 명시하지 않았다면 누락된 부등식 필드를 사전순으로 추가한 뒤 `__name__`을 추가합니다. 추가 정렬 필드는 마지막으로 명시한 방향을 사용하며 명시한 방향이 없으면 `'asc'`를 사용합니다.
3. 유효한 프로젝션을 검사합니다. `__name__`을 제외한 정렬 필드가 빠지면 `Error`가 발생합니다.
4. 커서를 전달하면 기존 시작 경계를 `startAfter(...cursor)`로 교체하고 끝 경계는 유지합니다. 최대 `pageSize + 1`개의 스냅샷을 가져옵니다.
5. 스냅샷 수로 `hasMore`를 계산합니다. 확인용 문서가 있으면 페이지 내부의 마지막 스냅샷으로 `nextCursor`를 만들며, 커서 값이 누락되면 `Error`가 발생합니다. 이후 최대 `pageSize`개의 스냅샷을 변환합니다. 프로젝션에서는 별도로 지정하지 않는 한 스키마 검증을 생략합니다.

```ts
const query = orders.where('status', '==', 'paid').orderBy('amount', 'desc');
const firstPage = await query.paginate({ pageSize: 25 });
if (firstPage.nextCursor !== undefined) {
  const secondPage = await query.paginate({ pageSize: 25, cursor: firstPage.nextCursor });
}
```

### 기본 `__name__` 정렬 (`id` vs `path`)

| 범위 | `__name__`에 해당하는 커서 값 |
| --- | --- |
| 컬렉션 | 스냅샷 ID. 예를 들어 `p1`입니다. |
| 컬렉션 그룹 | 문서의 상대 경로. 예를 들어 `users/ada/posts/p1`입니다. |

Admin은 이 필드를 `FieldPath.documentId()`, Web은 `documentId()`로 변환합니다. 전체 상대 경로로 상위 문서가 다른 동일한 자식 ID를 구별합니다.

### 정렬 값이 같은 문서의 커서

A, B, C의 숫자 `rank`가 모두 100이면 `orderBy('rank', 'desc')`에 문서 키 내림차순이 추가됩니다. 페이지 크기가 2이면 C와 B를 반환하고, 커서 `[100, 'B']`로 A부터 다시 읽습니다. 커서 값은 모델 변환 이전의 스냅샷 데이터에서 가져옵니다.

### 정확한 경계값 동작 및 직렬화

스냅샷이 네 개이고 `pageSize: 2`이면 첫 쿼리는 세 개를 가져오고, 두 번째 쿼리는 앞선 확인용 문서를 포함해 마지막 두 개를 가져옵니다. 두 번째 페이지는 `hasMore: false`, `nextCursor: undefined`입니다. 페이지 경계가 정확히 맞을 때 빈 페이지를 추가 조회하지 않고 순회를 종료합니다.

::: info HTTP 커서 인코딩
`nextCursor`의 타입은 `readonly unknown[] | undefined`입니다. HTTP를 거쳐도 값 순서와 타입을 보존하세요. SDK 타임스탬프는 초와 나노초를 명시적으로 직렬화하고, 커서를 다시 전달하기 전에 해당 SDK 타입으로 복원하세요. 밀리초만 인코딩하면 서로 다른 타임스탬프 정렬 값이 같아질 수 있습니다.
:::

### `stream()`을 이용한 메모리 제한 내보내기 및 백필

`stream(options?: StreamOptions): AsyncGenerator<TResult, void, void>`는 항목을 하나씩 반환하며 소비자가 진행할 때마다 다음 페이지를 가져옵니다.

| 옵션 | 기본값 | 동작 |
| --- | --- | --- |
| `pageSize?: number` | `100` | 양의 정수입니다. 페이지마다 확인용 스냅샷을 하나 더 가져올 수 있습니다. |
| `validate?: boolean` | 쿼리·모델의 읽기 동작을 따름 | 페이지네이션으로 전달됩니다. 프로젝션은 기본적으로 스키마 검증을 생략합니다. |
| `signal?: AbortSignal` | 없음 | 페이지 요청 전과 완료 후, 그리고 항목을 반환하기 전에 확인합니다. 이미 시작한 SDK 호출은 완료될 때까지 기다립니다. |
| `maxPages?: number` | 제한 없음 | 가져올 페이지 수를 0 이상의 정수로 제한합니다. |
| `maxItems?: number` | 제한 없음 | 반환할 항목 수를 0 이상의 정수로 제한합니다. 페이지 전체를 읽고 변환한 뒤 페이지 중간에서 반환을 멈출 수 있습니다. |

숫자 옵션이 잘못되면 `RangeError`가 발생합니다. 두 한도 중 하나가 0이면 조회 없이 종료합니다. 취소 시에는 정의된 `signal.reason`을 던지고, 없으면 이름이 `AbortError`인 `Error`를 던집니다. 다음 페이지로 넘어갈 때 같은 커서가 반복되면 `Error`가 발생합니다.

```ts
import type { StreamOptions } from '@blueheartsworkshop/typed-firestore-odm';

type OrderRow = Awaited<ReturnType<typeof orders.getAll>>[number];

async function exportPaidOrders(
  signal: AbortSignal,
  write: (order: OrderRow) => Promise<void>,
) {
  const options: StreamOptions = { pageSize: 200, maxItems: 5_000, signal };
  for await (const order of orders.where('status', '==', 'paid').stream(options)) {
    await write(order);
  }
}
```

## 4. 대량 쓰기 엔지니어링 (`bulkCreate` / `bulkUpdate` / `bulkDelete`)

순회 결과에서 쓰기 작업을 제한된 크기로 모아 커밋한 뒤 계속 진행하세요. 스트리밍은 읽기 작업 집합의 크기를 제한하고, 벌크 호출은 청크 전송 전에 전달받은 입력 전체를 준비합니다.

<ManualDiagram variant="paginate-bulk" locale="ko" />

### 옵션 및 검증 규칙

| 컬렉션 메서드 | 입력 항목 | 반환 타입 |
| --- | --- | --- |
| `bulkCreate(items, options?)` | 선택적 `id`와 생성 `data`를 담은 `readonly BulkCreateItem<TModel>[]`. | `Promise<readonly Document<TModel>[]>` |
| `bulkUpdate(items, options?)` | 필수 `id`와 업데이트 `data`를 담은 `readonly BulkUpdateItem<TModel>[]`. | `Promise<void>` |
| `bulkDelete(ids, options?)` | ID를 담은 `readonly string[]`. | `Promise<void>` |

`BulkWriteOptions`에는 선택적 `chunkSize`와 `concurrency`가 있습니다. 청크 크기의 기본값은 유효 상한입니다. 유효 상한은 500과 어댑터의 `maxBatchWrites`, 생성 작업에서는 설정된 `maxBatchCreateWrites` 중 최솟값입니다. Web 생성의 `maxBatchCreateWrites` 기본값은 20입니다. 청크 크기가 1부터 상한 사이를 벗어나거나 동시성이 1 미만이면 `RangeError`가 발생합니다. 정수가 아닌 값도 거부됩니다. 동시성의 기본값은 1입니다.

### 청크 크기 및 동시성 튜닝

| 워크로드 | 어댑터 처리 방식 | 측정 항목 |
| --- | --- | --- |
| Admin 생성·수정·삭제 | 청크당 배치 커밋 한 번. | 청크 크기나 동시성을 바꿀 때 커밋 지연, 전송 크기, 경합. |
| Web 생성 | 청크당 트랜잭션 한 번. 존재 여부를 검사하고 트랜잭션을 재시도할 수 있습니다. | 사전 조건 읽기, Security Rules 한도, 재시도. |
| Web 수정 또는 삭제 | 청크당 쓰기 배치 한 번. | 커밋 지연, 거부된 쓰기. |
| Memory | 로컬 배치 커밋. | 테스트에서 동작 및 실패 복구. |

동시성 설정은 해당 호출 내에서 실행 중인 청크 수를 제한합니다. 여러 호출의 동시 실행은 별도로 조정하세요. 동일 ID에 대한 쓰기의 효과가 서로 의존하면 실행 순서를 유지하세요.

### 청크 간 비원자성 및 부분 실패 복구

첫 커밋 전에 모든 항목을 준비합니다. 컨버터 검증 오류와 같은 입력 준비 실패는 직접 전달됩니다. 스케줄러는 청크 실패를 확인하면 다음 청크 할당을 중단하고 이미 실행 중인 청크를 기다립니다. 앞서 성공한 청크는 커밋된 상태로 남습니다.

| `PartialBulkWriteError` 필드 | 복구에 필요한 정보 |
| --- | --- |
| `succeededIds` | 커밋 성공으로 보고된 ID 목록. 입력 청크 순서입니다. |
| `failedChunks` | 실패한 청크 목록. 각 청크에 `chunkIndex`, `ids`, `error`가 있습니다. |
| `skippedIds` | 실행을 시작하지 않은 청크의 ID 목록. |
| `errors` | 청크 순서대로 정렬한 원인 오류 목록. |

::: warning 재시도 경계
재개 전에 작업 결과를 저장하세요. 커밋 여부가 불확실하면 저장 상태를 대조하고 가능한 경우 멱등 패치를 사용하세요. `increment()`를 그대로 재실행하면 부수 효과가 두 번 일어날 수 있습니다. 생성 작업에서는 호출자가 ID를 지정하면 재시도 후 이미 생성된 문서를 대조할 수 있습니다.
:::

### Firestore 쓰기 속도 제한 및 500/50/5 규칙

새 컬렉션이나 키 범위로 트래픽을 늘릴 때 Firestore는 초당 최대 500개 작업부터 시작해 키 범위에 트래픽을 분산하면서 5분마다 50%씩 늘리도록 권장합니다. 이 지침은 트래픽 증가 속도를 정하며, `chunkSize`는 청크당 작업 수를 제한합니다. [Firestore 권장사항](https://firebase.google.com/docs/firestore/best-practices#ramping_up_traffic)

## 5. 런타임 핫패스 및 검증 트레이드오프

SDK 지연과 컨버터 CPU 사용량을 따로 측정하세요. 검증 설정은 컨버터 처리량에 영향을 주고, Firestore에서 가져오는 데이터는 쿼리와 프로젝션에 따라 결정됩니다.

### `get()`, `get({ validate: false })`, `validateOnGet: false`, `getRaw()` 선택 기준

| 읽기 방식 | 컨버터 동작 | 일반적인 사용처 |
| --- | --- | --- |
| `get()` | 설정된 마이그레이션, ID 주입, 필터, 필드 변환, `afterRead`, 기본 활성화된 검증을 실행합니다. | 일반 애플리케이션 읽기. |
| `get({ validate: false })` | 변환은 실행하며 최종 스키마의 파싱, 기본값, 변환을 함께 생략합니다. | 별도의 검증 경계가 있는 호출자. |
| `validateOnGet: false` | 모델의 변환 읽기에서 스키마 검증을 기본으로 끕니다. 명시한 `validate: true`가 우선합니다. | 기본 검증 정책을 따로 정한 모델. |
| `getRaw()` | 컨버터 마이그레이션, ID 주입, 검증 이전의 어댑터 스냅샷 데이터를 반환합니다. 쿼리 버전은 프로젝션과 소프트 삭제 필터를 포함한 쿼리 제약을 적용합니다. | 저장 데이터 진단과 버전 확인. |

[컨버터 단계](./converters.ko.md) · [스키마 변경](./schemas-and-migrations.ko.md)

### `ConverterPipeline` 핫패스 메커니즘

검증 정책을 바꾸기 전에 대표 문서 형태로 프로파일링하세요. 입력에 따라 중첩 맵, 콜백 처리, 검증기가 사용하는 CPU 시간이 달라집니다.

#### 1. O(1) 제외 조회(`excludedSet`) 및 `hasNestedExclusions`

파이프라인은 제외 집합을 한 번 구성합니다. 정확한 경로는 `Set`으로 확인하고, 점 표기 키는 상위 경로를 추가로 찾을 수 있습니다. `hasNestedExclusions`와 기록된 경로 접두어로 재귀적 맵 순회를 관련 분기로 제한합니다. 제거되거나 수정된 값이 없으면 원래 객체를 반환합니다.

#### 2. 센티널 없는 무복사 쓰기 검증(Zero-Copy Write Validation)

전체 문서 쓰기 검증기는 센티널을 탐색합니다. 센티널이 없으면 검증용 복사본을 만들지 않고 데이터를 스키마에 바로 전달합니다. 스키마 검증기는 파싱 결과를 새로 만들 수 있고 다른 파이프라인 단계에도 별도의 객체 할당이 발생할 수 있습니다.

## 6. 프로덕션 쿼리 및 쓰기 체크리스트

- [ ] 호출자가 원하는 결과에 맞춰 단건 조회, 쿼리, 집계 중 선택합니다.
- [ ] 실제 쿼리 형태로 Web 배치 전략, 프로젝션, Security Rules를 검증합니다.
- [ ] 배포된 인덱스를 확인하고 정렬 값 중복, 정확한 페이지 경계, 선택 필드 누락을 테스트합니다.
- [ ] 순회 시간과 쓰기 버퍼를 제한하고 부분 실패 및 체크포인트 복구를 테스트합니다.
