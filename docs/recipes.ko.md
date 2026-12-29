[English](./recipes.md)

# 레시피

자주 사용하는 Firestore 작업에 복사해 적용할 수 있는 패턴입니다. 예제는 [API 레퍼런스](./api.ko.md)와 [YAML 코드 생성](./yaml-codegen.ko.md)에 문서화된 공개 API를 사용합니다.

## 1. YAML 코드 생성, write filter, CI

생성 파일은 재현 가능하게 유지하고, 런타임 규칙은 생성 파일을 직접 수정하는 대신 확장 모델에 둡니다.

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

CI에서도 같은 `generate ... --check` 명령을 실행하면 오래된 생성 파일이 작업을 실패시키며 파일은 덮어쓰지 않습니다.

## 2. 서버 측 Admin Adapter

프로세스마다 Admin을 한 번 초기화한 뒤 Cloud Function, Next.js Route Handler, Node API에서 어댑터와 타입 데이터베이스를 재사용합니다.

```ts
import { initializeApp, getApps } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { createAdminAdapter } from '@blueheartsworkshop/typed-firestore-odm/admin';
import { createTypedDatabase } from './db/models.gen';

if (getApps().length === 0) initializeApp();

export const db = createTypedDatabase(createAdminAdapter(getFirestore()));
```

Next.js Route Handler에서는 공유 `db`를 서버 전용 코드에서 사용하고 요청 입력을 타입 작업으로 연결합니다.

```ts
export async function GET() {
  const users = await db.collections.users.getAll();
  return Response.json(users);
}
```

인가 검사는 핸들러나 서비스 계층에 둡니다. Admin SDK는 서버 자격 증명으로 실행되며 클라이언트 Security Rules에 의존하지 않습니다.

## 3. 중첩 멀티테넌트 데이터와 컬렉션 그룹

각 자식 모델을 부모에 등록합니다. 문서의 `subcollection()`은 올바른 중첩 경로를 만들고, `db.groups`는 여러 부모 아래에서 같은 컬렉션 ID를 쿼리합니다.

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

`db.groups`는 중첩 서브컬렉션도 수집하므로, `{ orgs: Org }`만 전달해도 `db.groups.tasks`를 쓸 수 있습니다. `db.collections`에서도 필요한 모델은 맵에 등록하세요.

같은 트리를 `defineSchema`로 위에서 아래로 선언하고 `doc.sub`로 따라갈 수 있습니다.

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

## 4. 커서 페이지네이션 목록 엔드포인트

`paginate`은 `pageSize`와 같은 쿼리의 이전 `nextCursor`를 선택적으로 받습니다.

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

정렬 커서 값이 Firestore `Timestamp`라면 SDK 타입으로 직렬화하고 복원한 뒤 커서로 전달하세요. 커서는 신뢰할 수 없는 입력으로 취급하고 엔드포인트 경계에서 검증하세요.

## 5. 소프트 삭제와 복구

`Document.archive()`는 트랜잭션으로 보관 이동을 수행합니다. `ArchiveCollection.restore()`로 복구하며 원본 문서를 만들고 보관본을 삭제하는 트랜잭션을 사용합니다.

```ts
const users = db.collections.users;
const user = users.doc('ada');

await db.transaction(async tx => {
  // Firestore 트랜잭션에서는 쓰기보다 읽기를 먼저 수행해야 합니다.
  const data = await tx.get(user);
  if (!data) return;
  await tx.archive(user, users.archiveCollection());
});

const restored = await users.archiveCollection().restore('ada', users);
```

단일 문서를 간단히 보관하려면 `await user.archive()`도 사용할 수 있습니다. 중첩 문서를 복구할 때 원래 경로를 유지해야 하위 컬렉션이 연결된 상태로 남습니다.

## 6. Raw Firebase SDK와 ODM 함께 사용

타입이 지정된 쓰기와 쿼리에는 ODM을 사용하고 실시간 리스너, 오프라인 영속성, Vector Search처럼 제공하지 않는 기능은 Raw SDK로 유지합니다.

```ts
import { collection, onSnapshot } from 'firebase/firestore';
import { getFirestore } from 'firebase/firestore';
import { createWebAdapter } from '@blueheartsworkshop/typed-firestore-odm/web';

const firestore = getFirestore(app);
const webDb = createTypedDatabase(createWebAdapter(firestore));

const stop = onSnapshot(collection(firestore, 'users'), snapshot => {
  const rawUsers = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
  renderUsers(rawUsers);
});

await webDb.collections.users.doc('ada').update({ score: increment(1) });
// 뷰가 해제될 때 stop()을 호출합니다.
```

필요하면 같은 Firestore 인스턴스에 Web SDK 오프라인 영속성을 설정하세요. Raw SDK 호출은 ODM 변환, 필터, 검증을 우회합니다. Firestore 환경에서 지원하는 Raw SDK Vector Search 쿼리 API를 사용하세요. 이 패키지는 Vector Search 메서드를 제공하지 않습니다.

## 7. 선언형 쿼리와 scope

반복하는 필터는 scope로 이름을 붙이고, 요청 필터는 [`QuerySpec`](./api.ko.md#queryspec)으로 전달합니다.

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

`undefined` 조건은 건너뛰므로 선택 필터에 알맞습니다. 인가나 테넌트 필터에는 이 동작에 기대지 말고 쿼리 전에 값을 확인하세요.

## 8. `db.batch`, `tx.getOrThrow`, `tx.getMany`로 원자적 쓰기

읽기가 필요 없으면 배치를, 현재 데이터에 따라 쓰기가 달라지면 트랜잭션을 사용합니다.

```ts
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

`db.batch`는 콜백이 완료되면 커밋하고, throw하면 아무것도 커밋하지 않습니다. 배치 하나는 최대 500건입니다. 트랜잭션에서는 첫 쓰기 전에 모든 읽기를 마치세요.

## 9. `transforms`와 `hooks`로 필드 정규화

`transforms`는 필드 하나를 방향별로 변환하고, `hooks`는 라이프사이클 단계에서 문서 전체를 다룹니다.

## 10. YAML-First 런타임 로딩 & seeding

YAML로부터 직접 Firestore 데이터를 로딩하고 시드하며, 코드 생성 단계 없이 런타임에서 사용합니다.

```yaml
# models.yaml
schema: zod
models:
  users:
    fields:
      email: string(email)
      displayName: string
  posts:
    fields:
      title: string
      likes: int = 0
    parent: users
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

// YAML 텍스트로부터
const db = defineDatabaseFromYaml(yamlText, adapter);

// 파일로부터 (include 및 odm.config.yaml 지원)
const db2 = loadDatabaseFromFile('./models.yaml', adapter);

// 어댑터 바인딩 없이 모델 맵만 빌드
const models = buildModelsFromYaml(yamlText);

// 데이터 시드 — 기본 모드인 'set'은 idempotent upsert
await seedDatabase(yamlText, adapter, { mode: 'set' });

// 'create' 모드 — 이미 문서가 존재하면 실패
// await seedDatabase(yamlText, adapter, { mode: 'create' });
```

**CLI 동등 명령어:**

```sh
# Dry-run: 실제 작성 없이 시드할 문서 목록을 출력
pnpm exec typed-firestore-odm seed --dry-run

# YAML 검사 없이 파일 실행
pnpm exec typed-firestore-odm validate models.yaml
```

레시피 1(YAML 코드 생성, write filter, CI)에서도 `typed-firestore-odm validate`와 `typed-firestore-odm seed --dry-run`을 CI 친화적인 YAML 워크플로 명령어로 간단히 언급합니다.

```ts
const Product = defineModel({
  name: 'products',
  schema: z.object({ name: z.string(), price: z.number(), searchName: z.string().optional() }),
  transforms: {
    // 정수 센트로 저장하고 소수 금액으로 읽는다.
    price: { write: value => Math.round(value * 100), read: value => value / 100 },
  },
  hooks: {
    beforeCreate: data => ({ ...data, searchName: String(data.name).toLowerCase() }),
  },
});
```

쿼리 값은 변환되지 않으므로 저장 형태로 필터하세요(10.00은 `where('price', '>=', 1000)`). `increment()` 같은 sentinel은 transform을 거치지 않으므로 센트 단위로 전달합니다. 이후 쓰기에서도 `searchName`이 따라가야 하면 `beforeSet` / `beforeUpdate` hook을 추가하세요.
