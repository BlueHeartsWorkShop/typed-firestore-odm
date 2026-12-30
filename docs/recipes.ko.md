[English](./recipes.md)

# 레시피

<GuideDiagram variant="recipes-map" locale="ko" />

`typed-firestore-odm` v1.0.0에서 자주 하는 Firestore 작업에 복사해 쓸 수 있는 예제입니다. 예제는 [API 레퍼런스](./api.ko.md), [아키텍처](./architecture.ko.md), [YAML 코드 생성](./yaml-codegen.ko.md)에 문서화된 공개 API를 사용합니다.

관련 문서 · [아키텍처](./architecture.ko.md) · [컨버터](./converters.ko.md) · [어댑터](./adapters.ko.md) · [트랜잭션과 오류](./transactions-and-errors.ko.md) · [API 레퍼런스](./api.ko.md)

::: tip 아키텍처의 기본 원칙
모든 레시피는 [아키텍처](./architecture.ko.md)에서 설명하는 원칙을 따릅니다. 코어는 SDK에 의존하지 않고, 검증은 경계에서만 수행하며, sentinel은 SDK에 독립적이고, 어댑터 간 동작은 일관됩니다.
:::

---

## 1. YAML 코드 생성, 쓰기 필터, CI

생성 결과는 언제든 재현할 수 있게 유지하고, 런타임 규칙은 생성된 코드를 직접 수정하는 대신 확장 모델에 둡니다.

```yaml
# models.yaml
models:
  users:
    fields:
      email: string(email)
      displayName: string
```

```sh
pnpm exec typed-firestore-odm generate models.yaml -o src/db/models.gen.ts
pnpm exec typed-firestore-odm generate models.yaml -o src/db/models.gen.ts --check
```

```ts
// src/db/models.ts
import { usersModel } from './models.gen';

export const users = usersModel.extend({
  writeFilters: [data => ({
    ...data,
    ...(typeof data.email === 'string' ? { email: data.email.trim().toLowerCase() } : {}),
  })],
});
```

CI에서 `generate ... --check`, `typed-firestore-odm validate models.yaml`, `typed-firestore-odm seed --dry-run`을 실행하세요. 생성 파일이 최신 상태가 아니거나, 스키마가 유효하지 않거나, 시드 작업을 수행할 수 없는 상태라면 로컬 변경 없이 파이프라인이 실패합니다.

::: tip CI에서 생성 파일 확인
`github actions`나 `gitlab ci` 같은 CI 파이프라인에서 항상 `--check`를 실행하세요. 이렇게 하면 `models.yaml`을 변경할 때 생성된 타입도 함께 커밋하도록 할 수 있습니다.
:::

---

## 2. 서버 측 Admin Adapter 싱글턴

프로세스마다 Admin을 한 번 초기화한 뒤 Cloud Function, Next.js Route Handler 또는 Node API에서 어댑터와 타입이 지정된 데이터베이스를 재사용합니다.

```ts
import { initializeApp, getApps } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { createAdminAdapter } from '@blueheartsworkshop/typed-firestore-odm/admin';
import { createTypedDatabase } from './db/models.gen';

if (getApps().length === 0) initializeApp();

export const db = createTypedDatabase(createAdminAdapter(getFirestore()));
```

Next.js Route Handler에서는 서버 전용 코드에서 공유 `db`를 사용하고 요청 입력을 타입이 지정된 작업에 연결합니다.

```ts
export async function GET() {
  const users = await db.collections.users.getAll();
  return Response.json(users);
}
```

::: warning Security Rules와 Admin SDK
인가 검사는 핸들러나 서비스 계층에서 수행하세요. Admin SDK는 서버 자격 증명의 전체 권한으로 실행되며 클라이언트에 적용되는 Firebase Security Rules를 모두 우회합니다.
:::

---

## 3. 중첩 멀티테넌트 데이터와 컬렉션 그룹

각 하위 모델을 부모 모델에 선언합니다. 문서의 `subcollection()`은 올바른 중첩 경로를 만들고, `db.groups`는 여러 부모에 걸쳐 일치하는 ID의 컬렉션을 쿼리합니다.

```ts
import { createDatabase, defineModel } from '@blueheartsworkshop/typed-firestore-odm';

const Task = defineModel({ name: 'tasks', schemas: { base: taskSchema } });
const Project = defineModel({ name: 'projects', schemas: { base: projectSchema }, subcollections: { tasks: Task } });
const Org = defineModel({ name: 'orgs', schemas: { base: orgSchema }, subcollections: { projects: Project } });

const db = createDatabase(adapter, { orgs: Org, projects: Project, tasks: Task });
const org = await db.collections.orgs.create({ name: 'Acme' }, 'acme');
const project = await org.subcollection('projects').create({ name: 'Launch' }, 'launch');
await project.subcollection('tasks').create({ title: 'Ship docs', done: false }, 'ship-docs');

const tasksAcrossOrgs = await db.groups.tasks.where('done', '==', false).get();
```

`db.groups`는 중첩된 하위 컬렉션도 수집하므로 `{ orgs: Org }`만 전달해도 `db.groups.tasks`를 사용할 수 있습니다. `db.collections`에서도 사용해야 하는 모델은 모델 맵에 등록하세요.

같은 트리를 `defineSchema`로 위에서 아래로 선언하고 `doc.sub`로 하위 경로를 따라갈 수 있습니다.

```ts
const models = defineSchema({
  orgs: {
    schema: orgSchema,
    subcollections: {
      projects: { schema: projectSchema, subcollections: { tasks: { schema: taskSchema } } },
    },
  },
});

const db = createDatabase(adapter, models);
await db.collections.orgs.doc('acme').sub.projects.doc('launch').sub.tasks
  .create({ title: 'Ship docs', done: false }, 'ship-docs');
const open = await db.groups.tasks.find({ where: { done: false } });
```

::: info 컬렉션 그룹의 쿼리 범위
`db.groups`는 데이터베이스 전체에서 모델 이름과 ID가 일치하는 모든 컬렉션을 쿼리합니다. 경로 세그먼트 이름이 같은 다른 컬렉션도 쿼리 대상에 포함됩니다.
:::

---

## 4. 커서 페이지네이션을 적용한 목록 엔드포인트

`paginate`에는 `pageSize`를 전달합니다. 이어지는 페이지를 가져올 때는 같은 쿼리의 이전 결과에 담긴 `nextCursor`를 커서로 전달할 수 있습니다.

```ts
export async function GET(request: Request) {
  const url = new URL(request.url);
  const pageSize = Math.min(Math.max(Number(url.searchParams.get('limit') ?? 25), 1), 100);
  const cursorParam = url.searchParams.get('cursor');
  const cursor = cursorParam ? JSON.parse(cursorParam) as readonly unknown[] : undefined;

  const page = await db.collections.users
    .orderBy('createdAt', 'desc')
    .paginate({ pageSize, cursor });

  return Response.json({ items: page.items, nextCursor: page.nextCursor });
}
```

::: warning Timestamp 커서
정렬 기준에 해당하는 커서 값이 Firestore `Timestamp`라면 값을 직렬화한 뒤, 커서를 다시 전달하기 전에 원래 SDK 타입으로 복원하세요. 커서는 신뢰할 수 없는 입력으로 취급하고 엔드포인트 경계에서 검증하세요.
:::

---

## 5. 소프트 삭제와 보관본 복구

`Document.archive()`는 트랜잭션에서 문서를 보관 컬렉션으로 옮깁니다. 복구에는 `ArchiveCollection.restore()`를 사용합니다. 이 메서드는 트랜잭션으로 원본 문서를 만들고 보관본을 삭제합니다.

```ts
const users = db.collections.users;
const user = users.doc('ada');

await db.transaction(async tx => {
  // Reads must happen before writes in a Firestore transaction.
  const data = await tx.get(user);
  if (!data) return;
  await tx.archive(user, users.archiveCollection());
});

const restored = await users.archiveCollection().restore('ada', users);
```

문서 하나를 간단히 보관하려면 `await user.archive()`를 사용할 수 있습니다. 문서를 다른 컬렉션으로 옮기지 않고 논리적으로 삭제하려면 `user.softDelete()`와 `active()`, `trashed()` 쿼리 스코프를 함께 사용하세요. 중첩 문서를 복구할 때는 하위 컬렉션이 연결된 상태로 유지되도록 원래 문서 경로를 사용하세요.

---

## 6. Firebase SDK와 ODM 함께 사용하기

타입이 지정된 쓰기와 쿼리에는 ODM을 사용합니다. 오프라인 영속성처럼 ODM이 제공하지 않는 기능은 SDK를 직접 사용합니다. 변환을 거친 실시간 리스너는 ODM의 [`onSnapshot`](#_12-소프트-삭제를-반영하는-실시간-목록)을 사용하고, SDK 스냅샷 메타데이터가 필요할 때 SDK 리스너를 사용하세요. Admin·Memory 어댑터의 Vector Search는 [레시피 13](#_13-벡터-유사도-검색)을 참고하세요.

```ts
import { collection, getFirestore, onSnapshot } from 'firebase/firestore';
import { increment } from '@blueheartsworkshop/typed-firestore-odm';
import { createWebAdapter } from '@blueheartsworkshop/typed-firestore-odm/web';
import { createTypedDatabase } from './db/models.gen';

const firestore = getFirestore(app);
const webDb = createTypedDatabase(createWebAdapter(firestore));

const stop = onSnapshot(collection(firestore, 'users'), snapshot => {
  const rawUsers = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
  renderUsers(rawUsers);
});

await webDb.collections.users.doc('ada').update({ score: increment(1) });
// Call stop() when the view unmounts.
```

::: warning SDK를 직접 호출할 때 우회되는 처리
필요에 따라 같은 Firestore 인스턴스에서 Web SDK의 오프라인 영속성을 설정하세요. SDK를 직접 호출하면 ODM의 변환, 쓰기 필터, 검증을 거치지 않습니다. Firebase Web SDK가 `findNearest`를 제공하지 않으므로 Web 어댑터는 `supportsVectorSearch: false`로 설정되어 있으며, `findNearest`는 Admin 또는 Memory 어댑터에서 [레시피 13](#_13-벡터-유사도-검색)과 같이 사용하세요.
:::

---

## 7. 선언형 쿼리와 스코프

반복해서 쓰는 필터는 이름을 붙여 스코프로 정의하고, 요청에 포함된 필터는 [`QuerySpec`](./api.ko.md#queryspec)으로 전달합니다.

```ts
const Task = defineModel({
  name: 'tasks',
  schema: z.object({ title: z.string(), done: z.boolean(), priority: z.number(), owner: z.string() }),
  scopes: {
    open: query => query.where('done', '==', false),
    ownedBy: (query, owner: string) => query.where('owner', '==', owner),
  },
});
const tasks = Task.collection(adapter);

async function listTasks(filter: { owner?: string; minPriority?: number }) {
  return tasks.find({
    where: { owner: filter.owner, priority: { gte: filter.minPriority } },
    orderBy: { priority: 'desc' },
    limit: 20,
  });
}

const next = await tasks.scopes.open().orderBy('priority', 'desc').first();
const mine = await tasks.scopes.ownedBy('ada').count();
const urgent = await tasks.findOne({ where: { priority: { gte: 9 } } });
```

::: warning 선택적 필터 사용 시 주의사항
`QuerySpec`은 값이 `undefined`인 조건을 건너뛰므로 선택적 필터에 적합합니다. 인가 또는 테넌트 필터에는 이 동작에 **절대** 의존하지 말고 쿼리 전에 해당 값을 명시적으로 확인하세요.
:::

---

## 8. `db.batch`, `tx.getOrThrow`, `tx.getMany`로 원자적 쓰기

읽기가 필요 없으면 배치를 사용하고, 현재 데이터에 따라 쓰기 내용이 달라지면 트랜잭션을 사용합니다.

```ts
import { increment } from '@blueheartsworkshop/typed-firestore-odm';

await db.batch(batch => {
  batch.update(db.collections.tasks.doc('t1'), { done: true });
  batch.delete(db.collections.tasks.doc('t2'));
});

await db.transaction(async tx => {
  const account = await tx.getOrThrow(db.collections.accounts.doc('ada'));
  const items = await tx.getMany([db.collections.items.doc('a'), db.collections.items.doc('b')]);
  const total = items.reduce((sum, item) => sum + (item?.price ?? 0), 0);
  if (account.balance < total) throw new Error('Insufficient balance');
  tx.update(db.collections.accounts.doc('ada'), { balance: increment(-total) });
});
```

`db.batch`는 콜백이 성공적으로 완료되면 커밋합니다. 콜백에서 예외가 발생하면 쓰기는 하나도 커밋되지 않습니다. 배치에는 쓰기 작업을 최대 500개 담을 수 있습니다. 트랜잭션에서는 첫 쓰기 전에 모든 읽기를 마치세요.

---

## 9. `transforms`와 라이프사이클 훅으로 필드 정규화

`transforms`는 읽기와 쓰기에서 각각 개별 필드를 변환하며, `hooks`는 라이프사이클의 특정 단계에서 문서 전체를 다룹니다.

```ts
const Product = defineModel({
  name: 'products',
  schema: z.object({ name: z.string(), price: z.number(), searchName: z.string().optional() }),
  transforms: {
    // Stored as integer cents, read back as a decimal amount.
    price: { write: value => Math.round(value * 100), read: value => value / 100 },
  },
  hooks: {
    beforeCreate: data => ({ ...data, searchName: String(data.name).toLowerCase() }),
  },
});
```

::: tip 변환과 sentinel
쿼리 값에는 변환이 적용되지 않으므로 저장 형식에 맞춰 필터링하세요. 예를 들어 10.00을 기준으로 필터링할 때는 `where('price', '>=', 1000)`을 사용합니다. `increment()` 등의 sentinel도 변환을 거치지 않으므로 값을 센트 단위로 전달하세요. 점 표기법 경로를 키로 사용하거나 부분 쓰기 데이터에 `name`을 포함하지 않으면 `searchName`이 다시 계산되지 않습니다. 이후 쓰기에도 변경 사항을 반영해야 한다면 `beforeSet` / `beforeUpdate` 훅을 추가하세요.
:::

---

## 10. YAML 기반 런타임 로딩과 시드 데이터 주입

`@blueheartsworkshop/typed-firestore-odm/yaml` 서브패스를 사용하면 코드 생성 단계 없이 YAML을 직접 로드하고 Firestore에 시드 데이터를 넣을 수 있습니다.

```yaml
# models.yaml
schema: zod
models:
  users:
    fields:
      email: string(email)
      displayName: string
    subcollections:
      posts:
        fields:
          title: string
          likes: int = 0
```

```ts
import { createMemoryAdapter } from '@blueheartsworkshop/typed-firestore-odm';
import {
  defineDatabaseFromYaml,
  loadDatabaseFromFile,
  seedDatabase,
  buildModelsFromYaml,
} from '@blueheartsworkshop/typed-firestore-odm/yaml';

const adapter = createMemoryAdapter();

// From YAML text
const db = defineDatabaseFromYaml(yamlText, adapter);

// From a file (supports `include` and `odm.config.yaml`)
const db2 = loadDatabaseFromFile('./models.yaml', adapter);

// Build model map without binding an adapter
const models = buildModelsFromYaml(yamlText);

// Seed data — idempotent upsert (default mode: 'set')
await seedDatabase(yamlText, adapter, { mode: 'set' });

// Seed with 'create' mode — fail if a document already exists
// await seedDatabase(yamlText, adapter, { mode: 'create' });
```

`typed-firestore-odm seed`는 `createMemoryAdapter()`에서 시드를 실행해 메모리에서만 검증합니다. 실제 Firestore나 Firestore Emulator에는 쓰지 않습니다. `--mode <set|create>`를 지원하며 기본값은 `set`입니다. 실제 Firestore 또는 Firestore Emulator에 시드 데이터를 쓰려면 코드에서 `seedDatabase(config, createAdminAdapter(db))`를 호출하세요.

```sh
# 메모리에서 시드 검증
pnpm exec typed-firestore-odm seed models.yaml --dry-run --mode create

# Validate the YAML without writing files
pnpm exec typed-firestore-odm validate models.yaml
```

---

## 11. Vite + 브라우저 / Edge 제로-코드젠 YAML

제로 의존성 `@blueheartsworkshop/typed-firestore-odm/vite` 플러그인과 `@blueheartsworkshop/typed-firestore-odm/yaml/runtime`을 함께 사용하면 번들에 `node:fs`와 `yaml` 파서를 전혀 포함하지 않으면서 브라우저와 Edge 환경에서 완전한 정적 자동 완성을 누릴 수 있습니다.

```ts
// vite.config.ts
import { defineConfig } from 'vite';
import { typedFirestoreYaml } from '@blueheartsworkshop/typed-firestore-odm/vite';

export default defineConfig({
  plugins: [
    typedFirestoreYaml({
      schema: './models.yaml',
      typesOut: './src/odm.d.ts', // Register 모듈 보강 + 가상 모듈 타입 자동 방출
    }),
  ],
});
```

```ts
// src/db.ts
import { config } from 'virtual:typed-firestore-odm/models';
import { createWebAdapter } from '@blueheartsworkshop/typed-firestore-odm/web';
import { defineDatabaseFromConfig } from '@blueheartsworkshop/typed-firestore-odm/yaml/runtime';
import { firestore } from './firebase';

// src/odm.d.ts의 Register 보강으로 완전한 정적 자동 완성 제공
export const db = defineDatabaseFromConfig(config, createWebAdapter(firestore));
```

또는 Zod·Valibot 없이 CLI로 순수 `.d.ts` 선언만 직접 생성할 수도 있습니다:

```sh
pnpm exec typed-firestore-odm generate models.yaml --types-only -o src/odm.d.ts
```

---

## 12. 소프트 삭제를 반영하는 실시간 목록

목록을 매번 다시 만드는 대신 `meta.changes`를 적용해 로컬 뷰를 동기화합니다. 소프트 삭제한 문서는 활성 쿼리에서 `removed`로 빠집니다.

```ts
import { z } from 'zod';
import { createMemoryAdapter, defineModel } from '@blueheartsworkshop/typed-firestore-odm';

const Task = defineModel({
  name: 'tasks',
  schema: z.object({ title: z.string(), priority: z.number() }),
  softDelete: true,
});
const tasks = Task.collection(createMemoryAdapter());
const view = new Map<string, string>();

const unsubscribe = tasks.orderBy('priority', 'desc').onSnapshot(
  (items, meta) => {
    for (const change of meta.changes) {
      if (change.type === 'removed') view.delete(change.id);
      else view.set(change.id, change.doc.title);
    }
  },
  error => console.error(error),
);

await tasks.create({ title: 'Ship', priority: 2 }, 'ship'); // added
await tasks.doc('ship').update({ title: 'Ship v0.7.0' });   // modified
await tasks.doc('ship').softDelete();                       // removed
await tasks.doc('ship').restore();                          // added

unsubscribe(); // 뷰가 사라질 때 호출
```

- 순서가 중요하면 `items`를 사용하세요. 변경 내역으로 갱신한 `Map`은 위치 변화를 추적하지 않습니다.
- 활성 쿼리는 `deletedAt == null`로 필터링하므로 이 필드가 없는 문서는 일치하지 않습니다. 실제 Firestore에서 정렬과 함께 쓰면 복합 색인이 필요할 수 있습니다.
- Web SDK에서는 반영 대기 중인 로컬 쓰기에도 리스너가 호출될 수 있으며, 이때 서버 타임스탬프는 `null`로 읽힙니다. 해당 필드를 선언한 읽기 스키마는 `null`을 허용하세요.
- 컬렉션 그룹에서는 부모가 다르면 ID가 겹칠 수 있습니다. 이런 뷰는 `change.id`만이 아니라 부모 간에도 고유한 값을 키로 사용하세요.

---

## 13. 벡터 유사도 검색 {#vector-search}

`vectorValue`로 임베딩을 저장하고 `findNearest`로 문서의 순위를 매깁니다. 제약 조건은 [API 레퍼런스](./api.ko.md#vector-search)를 참고하세요.

```ts
import { z } from 'zod';
import {
  createMemoryAdapter,
  defineModel,
  isVectorValueLike,
  vectorValue,
  type VectorValueLike,
} from '@blueheartsworkshop/typed-firestore-odm';

const Article = defineModel({
  name: 'articles',
  schema: z.object({
    title: z.string(),
    category: z.string(),
    embedding: z.custom<VectorValueLike>(isVectorValueLike),
  }),
});
const articles = Article.collection(createMemoryAdapter()); // Admin도 findNearest를 지원하며, Web은 지원하지 않음

await articles.create({ title: 'Alpha', category: 'news', embedding: vectorValue([1, 0, 0]) }, 'a');
await articles.create({ title: 'Beta', category: 'news', embedding: vectorValue([0.8, 0.6, 0]) }, 'b');
await articles.create({ title: 'Gamma', category: 'blog', embedding: vectorValue([0, 1, 0]) }, 'c');

const query = [1, 0, 0];

// 가까운 순: 거리가 작은 순(EUCLIDEAN, COSINE), 값이 큰 순(DOT_PRODUCT)
await articles.findNearest('embedding', query, { limit: 2, distanceMeasure: 'EUCLIDEAN' }); // Alpha, Beta
await articles.findNearest('embedding', query, { limit: 2, distanceMeasure: 'DOT_PRODUCT' }); // Alpha, Beta

// 사전 필터를 걸고, 코사인 거리로 자른 뒤, 거리를 함께 반환
const matches = await articles
  .where('category', '==', 'news')
  .findNearest('embedding', query, {
    limit: 5,
    distanceMeasure: 'COSINE',
    distanceThreshold: 0.5,
    distanceResultField: 'distance',
  });

for (const match of matches) {
  const { distance } = match as typeof match & { distance: number };
  console.log(match.title, distance.toFixed(2)); // Alpha 0.00, Beta 0.20
}
```

- 실제 Firestore에서는 먼저 `embedding`의 벡터 색인을 만들어야 합니다. `category`와 함께 쓰려면 복합 벡터 색인이 필요합니다.
- `distanceThreshold`는 `EUCLIDEAN`과 `COSINE`에서는 최댓값, `DOT_PRODUCT`에서는 최솟값입니다.

---

## 14. 프레임워크에 독립적인 리액티브 스토어 {#reactive-stores}

`createQueryStore`와 `createDocumentStore`는 리스너 하나를 모든 구독자가 공유하고, 마지막 구독자가 해제되면 분리합니다. 스토어는 렌더링마다 만들지 말고 한 번만 만드세요(모듈 스코프, 동적 인수라면 `useMemo`).

```ts
// stores.ts
import { z } from 'zod';
import {
  createDocumentStore,
  createMemoryAdapter,
  createQueryStore,
  defineModel,
} from '@blueheartsworkshop/typed-firestore-odm';

const Task = defineModel({ name: 'tasks', schema: z.object({ title: z.string(), priority: z.number() }) });
export const tasks = Task.collection(createMemoryAdapter());

export const taskList = createQueryStore(tasks.orderBy('priority', 'desc'));
export const shipTask = createDocumentStore(tasks.doc('ship'));
```

### React

```tsx
import { useSyncExternalStore } from 'react';
import { taskList } from './stores';

export function TaskList() {
  const { data, loading, error } = useSyncExternalStore(
    taskList.subscribe,
    taskList.getSnapshot,
    taskList.getServerSnapshot,
  );
  if (error) return <p>불러오지 못했습니다</p>;
  if (loading) return <p>불러오는 중…</p>;
  return <ul>{data.map(task => <li key={task.id}>{task.title}</li>)}</ul>;
}
```

### Vue

```ts
import { onScopeDispose, shallowRef } from 'vue';
import type { ReactiveStore } from '@blueheartsworkshop/typed-firestore-odm';

export function useStore<T>(store: ReactiveStore<T>) {
  const state = shallowRef(store.getSnapshot());
  const unsubscribe = store.subscribe(() => { state.value = store.getSnapshot(); });
  state.value = store.getSnapshot(); // subscribe 도중에 전달된 결과를 반영
  onScopeDispose(unsubscribe);
  return state;
}
```

### 바닐라 TypeScript

```ts
import { shipTask, tasks } from './stores';

const unsubscribe = shipTask.subscribe(() => {
  const { data, loading } = shipTask.getSnapshot();
  if (!loading) console.log(data?.title ?? '(missing)');
});

await tasks.create({ title: 'Ship', priority: 2 }, 'ship');
unsubscribe(); // 마지막 구독 해제 시 리스너 분리
```

- 정리할 때는 구독 해제로 충분합니다. `dispose()`는 되돌릴 수 없으므로 스토어를 다시 쓰지 않을 때만 호출하고, React effect cleanup에서는 호출하지 마세요.

## 선언형 `include`, `transitions`, `optimisticLock` (v0.9.0) {#declarative-suite}

```ts
import { z } from 'zod';
import { createDatabase, createMemoryAdapter, defineModel } from '@blueheartsworkshop/typed-firestore-odm';

const User = defineModel({ name: 'users', schema: z.object({ name: z.string() }) });
const Order = defineModel({
  name: 'orders',
  optimisticLock: true,
  key: ['orgId', 'slug'],
  derive: { slug: { from: 'title', op: 'slug' } },
  computed: { label: (d: { orgId: string; title: string }) => `[${d.orgId}] ${d.title}` },
  transitions: {
    status: { pending: ['paid'], paid: ['shipped'], shipped: [] },
  },
  relations: {
    buyer: { field: 'buyerId', target: () => User },
  },
  schema: z.object({
    orgId: z.string(),
    title: z.string(),
    slug: z.string(),
    buyerId: z.string(),
    status: z.enum(['pending', 'paid', 'shipped']),
    _rev: z.number().int().optional(),
  }),
});

const db = createDatabase(createMemoryAdapter(), { users: User, orders: Order });
await db.collections.users.create({ name: 'Ada' }, 'u1');
const order = await db.collections.orders.create({
  orgId: 'acme',
  title: 'First Order',
  slug: '',
  buyerId: 'u1',
  status: 'pending',
}); // id: 'acme:first-order', _rev: 1

await order.transition('status', 'paid'); // _rev: 2
const withBuyer = await db.collections.orders.docByKey({ orgId: 'acme', slug: 'first-order' }).get({
  include: { buyer: { select: ['name'] } },
});
console.log(withBuyer?.label, withBuyer?.buyer?.name, withBuyer?._rev);
```

## React · Vue · Svelte 바인딩 및 `doctor` CLI (v1.1.0) {#framework-bindings}

```ts
// React
import { useDocument, useQuery } from '@blueheartsworkshop/typed-firestore-odm/react';

function TaskView({ doc, query }) {
  const task = useDocument(doc);
  const list = useQuery(query);
  if (task.loading || list.loading) return 'Loading...';
  return `${task.data?.title} (${list.data.length})`;
}
```

```ts
// Vue 3
import { shallowRef } from 'vue';
import { useDocument, useQuery } from '@blueheartsworkshop/typed-firestore-odm/vue';

const taskRef = shallowRef(doc);
const { data, loading, error, stop } = useDocument(taskRef);
const { data: items } = useQuery(() => query);
```

```ts
// Svelte
import { documentStore, queryStore } from '@blueheartsworkshop/typed-firestore-odm/svelte';

export const task = documentStore(doc);
export const tasks = queryStore(query);
// Svelte 컴포넌트에서 `$task.data`, `$tasks.data`로 바로 구독할 수 있습니다.
```

```bash
# 보안 규칙, 인덱스, 잘못된 ref, 상태 전이, derive 경로 진단
npx typed-firestore-odm doctor models.yaml --strict
npx typed-firestore-odm doctor models.yaml --json
```
