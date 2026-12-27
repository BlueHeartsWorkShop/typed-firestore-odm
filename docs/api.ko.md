[English](./api.md)

# API 레퍼런스

entrypoint별로 정리했다. 관련 문서: [아키텍처](./architecture.ko.md) · [컨버터](./converters.ko.md) · [어댑터](./adapters.ko.md)

- [`typed-firestore-odm`](#typed-firestore-odm)
- [`typed-firestore-odm/admin`](#typed-firestore-odmadmin)
- [`typed-firestore-odm/web`](#typed-firestore-odmweb)
- [`typed-firestore-odm/zod`](#typed-firestore-odmzod)

읽기 쉽도록 시그니처는 줄여 썼다. 여기서 `M`은 모델 타입, `Data`는 `Record<string, unknown>`이다.

## `typed-firestore-odm`

### `defineModel`

```ts
function defineModel(options: ModelOptions): Model<TName, TSchemas, TSubcollections>;
```

| 옵션 | 타입 | 기본값 | 설명 |
| --- | --- | --- | --- |
| `name` | `string` | 필수 | 컬렉션 ID. 단일 경로 세그먼트 |
| `schemas` | `SchemaSet` | 필수 | `{ base, get?, set? }` Standard Schema v1 스키마 |
| `archiveCollectionName` | `string` | `` `archived_${name}` `` | 아카이브 컬렉션 ID. 단일 경로 세그먼트 |
| `subcollections` | `Record<string, AnyModel>` | `{}` | key로 접근하는 자식 모델 |
| `readFilters` | `readonly ReadFilter[]` | 없음 | 읽을 때 적용하는 변환 |
| `immutableFields` | `readonly string[]` | `['id', 'createdAt']` | `set` / `update`에서 제거 |
| `ignoreAttributesAtUpdate` | `readonly string[]` | `[]` | `set` / `update`에서 추가로 제거 |
| `injectId` | `boolean` | `true` | 읽을 때 문서 ID를 `id`로 추가 |
| `timestamps` | `{ enabled?, createdAtField?, updatedAtField?, archivedAtField? }` | 활성 | [컨버터](./converters.ko.md#타임스탬프) 참고 |
| `parentalIdField` | `string \| false` | `'parentalId'` | `create` 시 기록하는 부모 ID 필드 |
| `validateOnGet` | `boolean` | `true` | 읽기 검증 |
| `validateOnWrite` | `boolean` | `true` | `create`와 merge가 아닌 `set` 검증 |

`name`이나 `archiveCollectionName`이 비어 있거나 `/`를 포함하면 `TypeError`가 발생한다.

```ts
import { z } from 'zod';
import { createMemoryAdapter, defineModel } from 'typed-firestore-odm';
import { timestampSchema } from 'typed-firestore-odm/zod';

const userFields = z.object({ name: z.string().min(1), age: z.number() });

const User = defineModel({
  name: 'users',
  schemas: {
    base: userFields,
    get: userFields.extend({
      id: z.string(),
      createdAt: timestampSchema(),
      updatedAt: timestampSchema(),
    }),
  },
});

const users = User.collection(createMemoryAdapter());
await users.create({ name: 'Ada', age: 36 }, 'ada');
const ada = await users.doc('ada').get();
```

### `Model`

| 멤버 | 설명 |
| --- | --- |
| `name`, `schemas`, `pipeline`, `archiveCollectionName`, `subcollections` | 읽기 전용 설정 |
| `isBase(value)` | `base` 스키마 입력의 type guard |
| `isGet(value)` | `get ?? base` 스키마 입력의 type guard |
| `isSet(value)` | `set ?? base` 스키마 입력의 type guard |
| `collection(adapter, path = name)` | `Collection` |
| `collectionGroup(adapter)` | `CollectionGroup` |
| `archiveCollection(adapter, path = archiveCollectionName)` | `ArchiveCollection` |

type guard는 동기 검증을 실행하며, 스키마가 비동기이면 `Error`를 던진다.

`model.archiveCollection(adapter)`는 **최상위** 아카이브 컬렉션을 가리킨다. 중첩 데이터에는 `collection.archiveCollection()`이나 `document.archiveCollection()`을 쓴다.

### `Collection`

`path`, `parentId`, `model`, `adapter`.

| 메서드 | 반환 |
| --- | --- |
| `doc(id?)` | `Document`. 생략하면 ID를 생성 |
| `create(data, id?)` | `Promise<Document>`. 문서가 있으면 실패 |
| `getMany(ids, options?)` | `Promise<readonly (ModelGetData \| undefined)[]>`. 입력 순서 유지 |
| `getAll(options?)` | `Promise<readonly ModelGetData[]>` |
| `query()` | `TypedQuery` |
| `where(field, op, value)` | `TypedQuery` |
| `orderBy(field, direction?)` | `TypedQuery` |
| `select(...fields)` | 필드 프로젝션을 적용한 `TypedQuery` |
| `limit(count)` | `TypedQuery` |
| `aggregate(spec)` / `count()` / `sum(field)` / `average(field)` | 서버 집계 결과 |
| `paginate(options)` | `Promise<PageResult<ModelGetData>>` |
| `stream(options?)` | `AsyncGenerator<ModelGetData>` |
| `bulkCreate(items, options?)` | `Promise<readonly Document[]>`. 자동 청킹 배치 |
| `bulkUpdate(items, options?)` | `Promise<void>`. 자동 청킹 배치 |
| `bulkDelete(ids, options?)` | `Promise<void>`. 자동 청킹 배치 |
| `archiveCollection()` | 형제 `ArchiveCollection` |

`ReadOptions`: `{ validate?: boolean }`.
`BulkWriteOptions`: `{ chunkSize?: number; concurrency?: number }` (`chunkSize` 기본값 `500`, 최대 `500`, `concurrency` 기본값 `1`).
`BulkCreateItem`: `{ id?: string; data: ModelCreateInput }`. `BulkUpdateItem`: `{ id: string; data: ModelUpdateInput }`.

### `TypedQuery`

불변 객체다. 각 builder는 새 쿼리를 반환한다.

| Builder | 비고 |
| --- | --- |
| `where(field, op, value)` | `op`: `< <= == != >= > array-contains in array-contains-any not-in` |
| `orderBy(field, direction?)` | `'asc'` 또는 `'desc'` |
| `select(...fields)` | 필드 프로젝션. 명시하지 않으면 `validate` 기본값은 `false` |
| `limit(count)` / `limitToLast(count)` | `limitToLast`는 `orderBy` 필요 |
| `startAt(...values)` / `startAfter(...values)` | snapshot이 아닌 cursor 값 |
| `endAt(...values)` / `endBefore(...values)` | snapshot이 아닌 cursor 값 |

| 종결 메서드 | 반환 |
| --- | --- |
| `get(options?)` | 변환·검증한 결과 |
| `getRaw()` | 저장된 데이터. `id` 없음 |
| `first(options?)` | 첫 번째 변환 결과 또는 `undefined`. limit이 없으면 `limit(1)` 추가 |
| `aggregate(spec)` | `Promise<AggregateResult<TSpec>>` |
| `count()` | `Promise<number>` |
| `sum(field)` | `Promise<number>` |
| `average(field)` | `Promise<number \| null>` |
| `paginate(options)` | `{ items, nextCursor, hasMore }` |
| `stream(options?)` | `pageSize`(기본값 `100`) 단위로 순회하는 `AsyncGenerator<ModelGetData>` |

`PaginateOptions`: `{ pageSize: number; cursor?: readonly unknown[]; validate?: boolean }`.
`StreamOptions`: `{ pageSize?: number; validate?: boolean }`.
`AggregateSpec`: 결과 key를 `{ type: 'count' } | { type: 'sum'; field: string } | { type: 'average'; field: string }`에 매핑하는 객체.

`field`는 일반 문자열이며 타입 검사를 하지 않는다. `'__name__'`은 문서 ID를 뜻한다. 문서 하나라도 검증에 실패하면 `get()`은 쿼리 전체에 대해 예외를 던진다.

### `CollectionGroup`

`collectionId`(`model.name`과 같음), `model`, `adapter`. 메서드는 `query()`, `where()`, `orderBy()`, `select()`, `limit()`, `getAll(options?)`, `aggregate(spec)`, `count()`, `sum(field)`, `average(field)`, `paginate(options)`, `stream(options?)`이다. `limitToLast`와 cursor는 `query()`를 거쳐 사용한다.

### `Document`

`id`, `path`, `parentId`, `model`, `adapter`.

| 메서드 | 동작 |
| --- | --- |
| `get(options?)` | 변환한 데이터 또는 `undefined` |
| `getRaw()` | 저장된 데이터 또는 `undefined` |
| `getOrThrow(options?)` | 변환한 데이터. 없으면 `DocumentNotFoundError` |
| `exists()` | `boolean` |
| `create(data)` | 생성. 문서가 있으면 실패 |
| `set(data)` | 덮어쓰기 |
| `set(data, { merge: true })` | 부분 병합. `mergeFields`도 허용 |
| `update(data)` | 부분 갱신. 문서가 없으면 실패 |
| `delete()` | 삭제 |
| `archive(archiveCollection?)` | 트랜잭션으로 아카이브에 이동 |
| `subcollection(key)` | 자식 `Collection`. 없는 key면 `TypeError` |
| `archiveCollection()` | 형제 `ArchiveCollection` |

문서 경로가 아닌 값으로 생성자를 호출하면 `TypeError`가 발생한다.

### `DocumentNotFoundError`

```ts
class DocumentNotFoundError extends Error {
  constructor(path: string, id?: string);
  readonly path: string;
  readonly id: string;
}
```

### `ArchiveCollection`

`path`, `model`, `adapter`.

| 메서드 | 동작 |
| --- | --- |
| `doc(id)` | 아카이브 안의 `Document` |
| `get(id)` / `getRaw(id)` | 저장된 **원본** 데이터 또는 `undefined` |
| `getAll()` | 전체 기록의 원본 데이터 |
| `query()` | `TypedQuery`. 이 쿼리의 `get()`은 filter와 검증을 *적용한다* |
| `archiveDocument(document)` | 문서를 이 아카이브로 이동 |
| `restore(id, targetCollection)` | 되돌리고 복원된 `Document`를 반환 |
| `purge(id)` | 아카이브 기록을 영구 삭제 |

`get()`과 `getAll()`의 타입은 `ModelArchivedData`지만 검증, filter, `id` 주입을 하지 않는다.

`restore`는 adapter가 다르거나 경로가 같으면 `TypeError`, 기록이 없으면 `DocumentNotFoundError`를 던진다.

### 트랜잭션과 배치

```ts
function runTypedTransaction<T>(
  adapter: FirestoreAdapter,
  fn: (tx: TypedTransaction) => T | Promise<T>,
): Promise<T>;

function createTypedBatch(adapter: FirestoreAdapter): TypedBatch;

const transaction: { run: typeof runTypedTransaction; batch: typeof createTypedBatch };
```

| 메서드 | `TypedTransaction` | `TypedBatch` |
| --- | :---: | :---: |
| `create(doc, data)` | ✓ | ✓ |
| `set(doc, data, options?)` | ✓ | ✓ |
| `update(doc, data)` | ✓ | ✓ |
| `delete(doc)` | ✓ | ✓ |
| `get(doc, options?)` / `getRaw(doc)` | ✓ | |
| `archive(doc, archiveCollection?)` | ✓ | |
| `commit()` | | ✓ |

쓰기 메서드는 동기이며 쓰기를 대기열에 넣기만 한다. `get`, `getRaw`, `archive`는 promise를 반환한다.

```ts
const doc = users.doc('ada');

await runTypedTransaction(users.adapter, async tx => {
  const user = await tx.get(doc);
  if (user) tx.update(doc, { age: user.age + 1 });
});

const batch = createTypedBatch(users.adapter);
batch.create(users.doc('grace'), { name: 'Grace', age: 40 });
batch.delete(doc);
await batch.commit();
```

### 컨버터 파이프라인

```ts
class ConverterPipeline<TSchemas> {
  constructor(options?: ConverterPipelineOptions<TSchemas>);
  fromFirestoreRaw(data: Data): Data;
  fromFirestoreGet(data: Data, context: ReadContext, options?: { validate?: boolean }): Data;
  toFirestoreCreate(data: Data, context: WriteContext): Data;
  toFirestoreSet(data: Data, context: WriteContext, options?: { merge?: boolean }): Data;
  toFirestoreUpdate(data: Data, context: WriteContext): Data;
  toFirestoreArchive(data: Data, context: WriteContext): Data;
  toFirestoreRestore(data: Data, context: WriteContext): Data;
}

function createConverterPipeline(options?: ConverterPipelineOptions): ConverterPipeline;
const pipeline: ConverterPipeline; // default options, no schemas
```

타입: `ConverterMode`, `ReadContext`, `WriteContext`, `ReadFilter`, `ConverterPipelineOptions`. [컨버터](./converters.ko.md)를 참고한다.

### Standard Schema 헬퍼

| Export | 동작 |
| --- | --- |
| `validateSchema(schema, value, { schemaName? })` | 출력을 반환하거나 `SchemaValidationError`를 던짐 |
| `safeValidateSchema(schema, value)` | `{ success: true, value }` 또는 `{ success: false, issues }` |
| `validateSchemaAsync(...)` | `validateSchema`의 Promise 버전 |
| `safeValidateSchemaAsync(...)` | `safeValidateSchema`의 Promise 버전 |
| `createTypeGuard(schema)` | `(value: unknown) => value is Input` |
| `isStandardSchema(value)` | `~standard.validate` 보유 여부 |
| `isBaseSchema` | `isStandardSchema`의 별칭 |
| `SchemaValidationError` | `issues`와 선택적 `schemaName`을 가진 `Error` |
| `ValidationResult<T>` | 결과 타입 |

동기 헬퍼는 비동기 스키마에 일반 `Error`를 던진다. 모델과 파이프라인은 동기 검증만 사용한다.

### FieldValue sentinel

| 함수 | 효과 |
| --- | --- |
| `serverTimestamp()` | 서버 쓰기 시각 |
| `increment(n)` | 원자적 덧셈 |
| `arrayUnion(...elements)` | 없는 원소 추가 |
| `arrayRemove(...elements)` | 원소 제거 |
| `deleteField()` | 필드 삭제(`update` 또는 merge `set`에서) |

그 밖에 `fieldValues`(다섯 함수를 묶은 객체), `isFieldValueSentinel(value)`, `isTimestampLike(value)`가 있다. 마지막 함수는 숫자 `seconds` / `nanoseconds`와 `toDate()` / `toMillis()`가 있는지 확인한다.

타입: `FieldValueSentinel`, `FieldValueKind`, `ServerTimestampSentinel`, `IncrementSentinel`, `ArrayUnionSentinel<T>`, `ArrayRemoveSentinel<T>`, `DeleteFieldSentinel`, `TimestampLike`, `DateLike`.

같은 모델 코드가 모든 adapter에서 동작하도록 SDK의 `FieldValue` 객체 대신 이 헬퍼를 사용한다.

### 타입 유틸리티

| 타입 | 의미 |
| --- | --- |
| `WithFieldValue<T>` | 필드 타입에 맞는 sentinel을 허용한 `T` |
| `PartialWithFieldValue<T>` | deep partial. `deleteField()`도 허용 |
| `UpdateData<T>` | `PartialWithFieldValue<T> & Record<string, unknown>`. dot path key 허용(타입 없음) |
| `SchemaSet<TBase, TGet, TSet>` | `{ base, get?, set? }` |
| `InferSchemaInput<S>` / `InferSchemaOutput<S>` | 스키마 입력 / 출력 |
| `InferBaseData<TSchemas>` | `base` 출력 |
| `InferGetInput<TSchemas>` / `InferGetData<TSchemas>` | `get ?? base` 입력 / 출력 |
| `InferSetInput<TSchemas>` / `InferSetOutput<TSchemas>` | `set ?? base` 입력 / 출력 |
| `ModelGetData<M>` | `get()`의 결과 |
| `ModelSetInput<M>` / `ModelCreateInput<M>` | `set` / `create`의 입력 |
| `ModelUpdateInput<M>` | `update`와 merge `set`의 입력 |
| `ModelArchivedData<M>` | `id`를 뺀 `base` 출력에 `archivedAt?` 추가 |
| `ModelSubcollections<M>` | 선언한 자식 모델 |

그 밖의 export 타입: `AnyModel`, `ModelOptions`, `AnyStandardSchema`, `BaseSchema`, `GetSchema`, `SetSchema`, `StandardSchemaV1`, `WhereFilterOp`, `OrderByDirection`, `DocumentIdMeta`, `TimestampsMeta`, `ParentalMeta`, `ArchiveMeta`, `JoinPath<A, B>`.

### 경로 유틸리티

| 함수 | 예 → 결과 |
| --- | --- |
| `splitPath(path)` | `'a//b/'` → `['a', 'b']` |
| `joinPath(...segments)` | `('users/', '/ada')` → `'users/ada'` |
| `getDocumentIdFromPath(path)` | `'users/ada'` → `'ada'`; `'users'` → `''` |
| `getCollectionNameFromPath(path)` | `'users/ada/posts/p1'` → `'posts'` |
| `getParentDocumentId(collectionPath)` | `'users/ada/posts'` → `'ada'`; `'users'` → `undefined` |
| `getParentCollectionPath(docPath)` | `'users/ada/posts/p1'` → `'users/ada/posts'` |

`getParentDocumentId`에는 문서 경로가 아니라 컬렉션 경로를 넘겨야 한다.

### Memory adapter

```ts
function createMemoryAdapter(): MemoryAdapter;

interface MemoryAdapter extends FirestoreAdapter {
  readonly kind: 'memory';
  clear(): void;
  dump(): Map<string, Record<string, unknown>>; // copy, keyed by document path
}

class MemoryTimestamp implements TimestampLike {
  constructor(seconds: number, nanoseconds: number);
  static now(): MemoryTimestamp;
  toDate(): Date;
  toMillis(): number;
  isEqual(other: TimestampLike): boolean;
}
```

### Adapter 타입

타입 전용 export: `FirestoreAdapter`(별칭 `Adapter`), `AdapterTransaction`, `AdapterBatch`, `DocumentSnapshotLike`, `QueryConstraintSpec`, `SetOptions`. [어댑터](./adapters.ko.md#커스텀-adapter)를 참고한다.

## `typed-firestore-odm/admin`

```ts
import { getFirestore } from 'firebase-admin/firestore';
import { createAdminAdapter } from 'typed-firestore-odm/admin';

const adapter = createAdminAdapter(getFirestore());
```

`createAdminAdapter(db: Firestore): FirestoreAdapter`. `firebase-admin`이 필요하다.

## `typed-firestore-odm/web`

```ts
import { getFirestore } from 'firebase/firestore';
import { createWebAdapter } from 'typed-firestore-odm/web';

const adapter = createWebAdapter(getFirestore(app));
```

`createWebAdapter(db: Firestore): FirestoreAdapter`. `firebase`가 필요하다.

## `typed-firestore-odm/zod`

`zod`가 필요하다.

| Export | 허용 값 |
| --- | --- |
| `timestampSchema()` | 모든 `TimestampLike`(Admin, Web, `MemoryTimestamp`) |
| `dateOrTimestampSchema()` | `Date` 또는 `TimestampLike` |
| `fieldValueSchema()` | 모든 ODM sentinel |
| `withFieldValueSchema(schema)` | `schema` 또는 모든 ODM sentinel |
| `createModelSchemas({ base, get?, set? })` | undefined 단계를 뺀 타입 지정 `SchemaSet` 반환 |

```ts
import { z } from 'zod';
import { createModelSchemas, dateOrTimestampSchema, timestampSchema } from 'typed-firestore-odm/zod';

const base = z.object({ title: z.string(), publishedAt: dateOrTimestampSchema().optional() });

const schemas = createModelSchemas({
  base,
  get: base.extend({ id: z.string(), createdAt: timestampSchema() }),
});
```

sentinel은 파이프라인이 이미 처리하므로, 모델을 통해 쓰기만 한다면 `withFieldValueSchema`가 필요 없다. 이 헬퍼는 스키마 출력 타입을 sentinel까지 넓힌다.
