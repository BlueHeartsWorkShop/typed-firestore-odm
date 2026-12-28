---
layout: home

hero:
  name: typed-firestore-odm
  text: SDK 종속 없는 타입 안전 Firestore 모델
  tagline: Standard Schema v1 검증, 6모드 컨버터 파이프라인, Admin·Web·인메모리 통합 어댑터를 제로 의존성 코어로 제공합니다.
  actions:
    - theme: brand
      text: API 레퍼런스
      link: /ko/api
    - theme: alt
      text: 아키텍처
      link: /ko/architecture
    - theme: alt
      text: 플레이그라운드
      link: /ko/playground
    - theme: alt
      text: GitHub
      link: https://github.com/BlueHeartsWorkShop/typed-firestore-odm

features:
  - icon: 🧩
    title: Standard Schema v1
    details: 래퍼나 플러그인 없이 Zod v4, Valibot, ArkType 등 호환 검증 라이브러리를 그대로 연결하세요. 읽기/쓰기 경계에서 동기 검증을 수행합니다.
    link: /ko/schemas-and-migrations
    linkText: 스키마와 마이그레이션
  - icon: 🔄
    title: 6모드 컨버터 파이프라인
    details: raw, get, create, set, update, archive 전용 변환 모드와 자동 타임스탬프, 필드 보호, SDK 독립 FieldValue sentinel을 지원합니다.
    link: /ko/converters
    linkText: 컨버터 파이프라인
  - icon: 🔌
    title: Admin · Web · Memory 어댑터
    details: 모델을 한 번만 정의하면 Firebase Admin SDK, Web SDK, 인메모리 테스트 어댑터에서 동일한 의미론과 트랜잭션 기반 create로 실행됩니다.
    link: /ko/adapters
    linkText: 어댑터 계약
  - icon: ⚡
    title: 핫패스 및 Firestore I/O 최적화
    details: 제로카피 검증 패스트패스, 읽기 검증 생략 옵션, getMany 일괄 조회, 서버 count/aggregate, select 프로젝션, 자동 청킹 벌크 쓰기, 페이지네이션과 스트리밍을 제공합니다.
    link: /ko/queries-and-performance
    linkText: 쿼리와 성능
  - icon: 🧪
    title: YAML 코드 생성과 플레이그라운드
    details: YAML로 Firestore 모델을 정의해 타입 안전한 TypeScript를 생성하거나 브라우저 플레이그라운드에서 직접 사용해 보세요.
    link: /ko/yaml-codegen
    linkText: YAML 코드 생성과 플레이그라운드
  - icon: 📘
    title: 프로덕션 운영 문서
    details: 복합 색인, RPC·과금 비용, 동시성 함정, 에러 복구, 에뮬레이터 검증 매트릭스까지 한·영 이중 언어 매뉴얼로 정리했습니다.
    link: /ko/transactions-and-errors
    linkText: 트랜잭션과 에러
  - icon: 🪶
    title: 제로 의존성 코어
    details: 런타임 의존성은 @standard-schema/spec 하나뿐입니다. firebase-admin, firebase, zod는 격리된 선택적 peer dependency라 필요한 것만 설치하면 됩니다.
    link: /ko/architecture
    linkText: 아키텍처
---

## 빠른 시작

```sh
pnpm add @blueheartsworkshop/typed-firestore-odm zod
pnpm add firebase-admin   # 서버
pnpm add firebase         # 웹 클라이언트
```

```ts
import { z } from 'zod';
import { createMemoryAdapter, defineModel, increment } from '@blueheartsworkshop/typed-firestore-odm';
import { timestampSchema } from '@blueheartsworkshop/typed-firestore-odm/zod';

const userSchema = z.object({
  name: z.string().trim().min(1),
  score: z.number(),
});

export const User = defineModel({
  name: 'users',
  schemas: {
    base: userSchema,
    get: userSchema.extend({
      id: z.string(),
      createdAt: timestampSchema().optional(),
      updatedAt: timestampSchema().optional(),
    }),
  },
});

const users = User.collection(createMemoryAdapter());
const ada = await users.create({ name: '  Ada ', score: 1 }, 'ada');
await ada.update({ score: increment(2) });

const data = await ada.getOrThrow();
const top = await users.where('score', '>=', 1).orderBy('score', 'desc').limit(10).get();
```
