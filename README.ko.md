# typed-firestore-odm

[![npm version](https://img.shields.io/npm/v/typed-firestore-odm.svg)](https://www.npmjs.com/package/typed-firestore-odm)
[![CI](https://github.com/blueheart0/typed-firestore-odm/actions/workflows/ci.yml/badge.svg)](https://github.com/blueheart0/typed-firestore-odm/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](./LICENSE)

[English](./README.md) · [API Reference](./docs/api.ko.md) · [Architecture](./docs/architecture.ko.md) · [Converters](./docs/converters.ko.md) · [Adapters](./docs/adapters.ko.md) · [Releasing](./docs/releasing.ko.md)

TypeScript를 위한 타입 안전 Firestore 모델 라이브러리입니다. [Standard Schema v1](https://standardschema.dev/)로 데이터를 검증·변환하며, 같은 모델을 Firebase Admin SDK, Web SDK, 인메모리 어댑터에서 그대로 사용할 수 있습니다.

## 엔트리포인트

| Import | 내용 | 필요한 패키지 |
| --- | --- | --- |
| `typed-firestore-odm` | 모델, 컬렉션, 문서, 쿼리, 트랜잭션, 컨버터, 필드 값, 스키마 유틸리티, 메모리 어댑터 | peer dependency 없음 |
| `typed-firestore-odm/admin` | `createAdminAdapter` | `firebase-admin` >= 12 |
| `typed-firestore-odm/web` | `createWebAdapter` | `firebase` >= 11 |
| `typed-firestore-odm/zod` | `timestampSchema`, `dateOrTimestampSchema`, `fieldValueSchema`, `withFieldValueSchema`, `createModelSchemas` | `zod` |

코어 엔트리포인트는 격리되어 있어 `firebase-admin`, `firebase`, `zod`를 절대 import하지 않습니다. 셋 모두 선택적 peer dependency이므로 사용하는 것만 설치하면 됩니다. 런타임 의존성은 `@standard-schema/spec` 하나뿐입니다.

## 왜 typed-firestore-odm인가요?

| 기능 | 제공 내용 |
| --- | --- |
| Standard Schema v1 | Zod v4, Valibot, ArkType 등 호환 라이브러리를 자유롭게 사용. 검증은 동기 방식이어야 합니다. |
| 컨버터 파이프라인 | 6가지 모드(`raw`, `get`, `create`, `set`, `update`, `archive`)와 복원 변환 |
| 어댑터 | Firebase Admin SDK, Firebase Web SDK, 인메모리 |
| 필드 값 | SDK에 독립적인 `serverTimestamp`, `increment`, `arrayUnion`, `arrayRemove`, `deleteField`를 `WithFieldValue`로 타입 지원 |
| 중첩 데이터 | 타입 안전 서브컬렉션과 `CollectionGroup` 쿼리 |
| 원자적 작업 | 트랜잭션 기반 `ArchiveCollection` 보관·복원, 타입 지원 트랜잭션과 배치 |

## 설치

```sh
pnpm add typed-firestore-odm zod
pnpm add firebase-admin   # 서버
pnpm add firebase         # 웹 클라이언트
```

Node.js 20 이상이 필요합니다. ESM과 CommonJS 빌드를 모두 제공합니다.

## 빠른 시작

```ts
import { z } from 'zod';
import { createMemoryAdapter, defineModel, increment } from 'typed-firestore-odm';
import { timestampSchema } from 'typed-firestore-odm/zod';

const userSchema = z.object({
  name: z.string().trim().min(1),
  score: z.number(),
});

export const User = defineModel({
  name: 'users',
  schemas: {
    base: userSchema,
    // 읽기 스키마: 주입되는 `id`와 타임스탬프를 선언하지 않으면 Zod가 제거합니다.
    get: userSchema.extend({
      id: z.string(),
      createdAt: timestampSchema().optional(),
      updatedAt: timestampSchema().optional(),
    }),
  },
});

const adapter = createMemoryAdapter();
const users = User.collection(adapter);

const ada = await users.create({ name: '  Ada ', score: 1 }, 'ada');
await ada.update({ score: increment(2) });

const data = await ada.getOrThrow(); // { id: 'ada', name: 'Ada', score: 3, createdAt, updatedAt }
const top = await users.where('score', '>=', 1).orderBy('score', 'desc').limit(10).get();
```

### 어댑터 선택

어댑터만 바꾸면 되고 모델은 그대로입니다.

```ts
// 서버
import { initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { createAdminAdapter } from 'typed-firestore-odm/admin';

initializeApp();
const adapter = createAdminAdapter(getFirestore());
```

```ts
// 웹 클라이언트
import { initializeApp } from 'firebase/app';
import { getFirestore } from 'firebase/firestore';
import { createWebAdapter } from 'typed-firestore-odm/web';

const app = initializeApp({ projectId: 'your-project-id' /* ...Firebase 설정 */ });
const adapter = createWebAdapter(getFirestore(app));
```

```ts
// 테스트와 로컬 개발
import { createMemoryAdapter } from 'typed-firestore-odm';

const adapter = createMemoryAdapter();
```

Web SDK에는 네이티브 `create`가 없으므로, 웹 어댑터는 `create()`(및 create를 포함한 배치)를 트랜잭션으로 실행합니다.

### 쓰기 동작

- `create()`와 `set()`은 `set` 스키마(없으면 `base`)로 검증합니다. `update()`와 `set(data, { merge: true })`는 부분 데이터를 쓰며 스키마 검증을 **하지 않습니다**.
- `createdAt` / `updatedAt`은 자동으로 추가됩니다. `timestamps: { enabled: false }`로 끌 수 있습니다.
- merge 없는 `set()`은 문서를 덮어쓰며 `createdAt`을 유지하지 않습니다. 유지하려면 `update()`나 merge를 사용하세요.

## Valibot (Standard Schema v1)

래퍼나 플러그인 없이 Standard Schema 객체를 그대로 전달합니다.

```ts
import * as v from 'valibot';
import { createMemoryAdapter, defineModel } from 'typed-firestore-odm';

const tagSchema = v.object({ label: v.pipe(v.string(), v.trim(), v.nonEmpty()) });

const Tag = defineModel({
  name: 'tags',
  schemas: {
    base: tagSchema,
    get: v.object({ ...tagSchema.entries, id: v.string() }),
  },
});

const tags = Tag.collection(createMemoryAdapter());
const tag = await tags.create({ label: ' oss ' });
const data = await tag.get(); // { id, label: 'oss' } | undefined
```

## 서브컬렉션과 CollectionGroup

```ts
import { z } from 'zod';
import { createMemoryAdapter, defineModel } from 'typed-firestore-odm';

const postSchema = z.object({ title: z.string(), rank: z.number() });

const Post = defineModel({
  name: 'posts',
  schemas: { base: postSchema, get: postSchema.extend({ id: z.string() }) },
});

const Author = defineModel({
  name: 'authors',
  schemas: { base: z.object({ name: z.string() }) },
  subcollections: { posts: Post },
});

const adapter = createMemoryAdapter();
const ada = await Author.collection(adapter).create({ name: 'Ada' }, 'ada');

// 경로: authors/ada/posts. `parentalId: 'ada'`가 자동 저장됩니다.
await ada.subcollection('posts').create({ title: 'Hello', rank: 1 });

// 부모와 무관하게 모든 `posts` 컬렉션을 조회합니다.
const ranked = await Post.collectionGroup(adapter).orderBy('rank', 'desc').limit(5).get();
```

컬렉션 ID는 자식 모델의 `name`입니다. 실제 Firestore에서는 필터·정렬이 있는 컬렉션 그룹 쿼리에 색인이 필요할 수 있습니다.

## 소프트 삭제(`ArchiveCollection`)와 복원

```ts
import { z } from 'zod';
import { createMemoryAdapter, defineModel } from 'typed-firestore-odm';

const Note = defineModel({
  name: 'notes',
  schemas: { base: z.object({ body: z.string() }) },
  // archiveCollectionName: 'archived_notes' (기본값: `archived_<name>`)
});

const adapter = createMemoryAdapter();
const notes = Note.collection(adapter);
const archive = Note.archiveCollection(adapter);

const note = await notes.create({ body: 'keep me' }, 'n1');

await note.archive(); // notes/n1 -> archived_notes/n1 원자적 이동, `archivedAt` 추가
const archived = await archive.get('n1'); // { body, archivedAt?, ... } | undefined

await archive.restore('n1', notes); // 원자적으로 되돌리고 `archivedAt` 제거

await note.archive();
await archive.purge('n1'); // 영구 삭제
```

서브컬렉션 문서의 보관소는 같은 부모 아래의 형제 컬렉션입니다. `doc.archiveCollection()` 또는 `collection.archiveCollection()`으로 가져옵니다.

## 트랜잭션과 배치

```ts
import { z } from 'zod';
import {
  createMemoryAdapter,
  createTypedBatch,
  defineModel,
  increment,
  runTypedTransaction,
} from 'typed-firestore-odm';

const Account = defineModel({
  name: 'accounts',
  schemas: { base: z.object({ balance: z.number() }) },
});

const adapter = createMemoryAdapter();
const accounts = Account.collection(adapter);
const from = await accounts.create({ balance: 100 }, 'from');
const to = await accounts.create({ balance: 0 }, 'to');

await runTypedTransaction(adapter, async tx => {
  const source = await tx.get(from); // 읽기는 쓰기보다 먼저 해야 합니다
  if (!source || source.balance < 30) throw new Error('Insufficient balance');
  tx.update(from, { balance: increment(-30) });
  tx.update(to, { balance: increment(30) });
});

const batch = createTypedBatch(adapter);
batch.create(accounts.doc('new'), { balance: 0 });
batch.delete(to);
await batch.commit();
```

트랜잭션이나 배치에 포함되는 모든 문서는 같은 어댑터 인스턴스를 사용해야 합니다.

## 문서

| 주제 | English | 한국어 |
| --- | --- | --- |
| API Reference | [api.md](./docs/api.md) | [api.ko.md](./docs/api.ko.md) |
| Architecture | [architecture.md](./docs/architecture.md) | [architecture.ko.md](./docs/architecture.ko.md) |
| Converters | [converters.md](./docs/converters.md) | [converters.ko.md](./docs/converters.ko.md) |
| Adapters | [adapters.md](./docs/adapters.md) | [adapters.ko.md](./docs/adapters.ko.md) |
| Releasing | [releasing.md](./docs/releasing.md) | [releasing.ko.md](./docs/releasing.ko.md) |
| Changelog | [CHANGELOG.md](./CHANGELOG.md) | [CHANGELOG.ko.md](./CHANGELOG.ko.md) |

## 개발과 테스트

```sh
pnpm install
pnpm typecheck            # tsc --noEmit
pnpm build                # ESM + CJS + 타입 선언
pnpm test                 # 단위 테스트
pnpm test:emulator:exec   # Firestore Emulator 통합 테스트 (Java 21 필요)
pnpm check:release        # 버전, 변경 이력, 이중 언어 문서, exports 점검
```

## 라이선스

[MIT](./LICENSE)
