---
layout: home

hero:
  name: typed-firestore-odm
  text: Type-safe Firestore models without SDK lock-in
  tagline: Standard Schema v1 validation, YAML-First declarative models, a 6-mode converter pipeline, and unified Admin, Web, and in-memory adapters with a zero-dependency core.
  actions:
    - theme: brand
      text: API Reference
      link: /api
    - theme: alt
      text: Architecture
      link: /architecture
    - theme: alt
      text: Playground
      link: /playground
    - theme: alt
      text: GitHub
      link: https://github.com/BlueHeartsWorkShop/typed-firestore-odm

features:
  - icon: 🧩
    title: Standard Schema v1
    details: Bring Zod v4, Valibot, ArkType, or any compliant validator directly with zero wrappers or plugins. Validation runs synchronously on read/write boundaries.
    link: /schemas-and-migrations
    linkText: Schemas & Migrations
  - icon: 🔄
    title: 6-Mode Converter Pipeline
    details: Dedicated raw, get, create, set, update, and archive conversion modes with automatic timestamps, field protection, and SDK-independent FieldValue sentinels.
    link: /converters
    linkText: Converter Pipeline
  - icon: 🔌
    title: Admin, Web & Memory Adapters
    details: Define a model once and run it on Firebase Admin SDK, Firebase Web SDK, or the in-memory test adapter with identical semantics and transactional create support.
    link: /adapters
    linkText: Adapter Contracts
  - icon: ⚡
    title: Hotpath & Firestore I/O Optimizations
    details: Zero-copy validation fast paths, optional read validation bypass, batched getMany, server-side count/aggregate, select projections, chunked bulk writes, pagination, and streaming.
    link: /queries-and-performance
    linkText: Queries & Performance
  - icon: 🧩
    title: YAML-First Declarative Models
    details: Define Firestore models once in YAML (including `ref(target)`, `$param` parameterized scopes, `hooks`/`transforms`, `seeds`, multi-file `include` / `odm.config.yaml`), load them directly at runtime via `@blueheartsworkshop/typed-firestore-odm/yaml`, or generate typed TypeScript + indexes + rules + fixtures via CLI.
    link: /yaml-codegen
    linkText: YAML-First Declarative Models
  - icon: 📘
    title: Production-Grade Documentation
    details: Bilingual English and Korean production manuals covering composite indexes, RPC/billing costs, concurrency traps, error recovery, and Emulator verification matrices.
    link: /transactions-and-errors
    linkText: Transactions & Errors
  - icon: 🪶
    title: Zero-Dependency Core
    details: Only @standard-schema/spec is installed at runtime. firebase-admin, firebase, and zod are isolated optional peer dependencies so you ship only what you use.
    link: /architecture
    linkText: Architecture
---

## Quick Start

```sh
pnpm add @blueheartsworkshop/typed-firestore-odm zod
pnpm add firebase-admin   # server
pnpm add firebase         # web client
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

## YAML-First Quick Start

```ts
import { defineDatabaseFromYaml, loadDatabaseFromFile } from '@blueheartsworkshop/typed-firestore-odm/yaml';
import { createMemoryAdapter } from '@blueheartsworkshop/typed-firestore-odm';

const yamlText = `users:
  timestamps: true
  fields:
    email: string(email)
    displayName: string
    tags: string[] = []
`;

const adapter = createMemoryAdapter();
const db = defineDatabaseFromYaml(yamlText, adapter);

const ada = await db.collections.users.create({ name: 'Ada', email: 'ada@example.com' }, 'ada');
const data = await ada.getOrThrow();
```
