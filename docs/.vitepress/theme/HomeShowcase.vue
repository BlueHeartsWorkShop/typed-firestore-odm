<script setup lang="ts">
import { computed, ref } from 'vue';
import { withBase } from 'vitepress';

type Locale = 'en' | 'ko';
type ShowcaseTabId = 'yaml-runtime' | 'vite-zero-codegen' | 'codegen' | 'standard-schema' | 'before-after';

const props = withDefaults(defineProps<{ locale?: Locale }>(), { locale: 'en' });

const activeTab = ref<ShowcaseTabId>('yaml-runtime');
const tabRefs = ref<(HTMLButtonElement | null)[]>([]);
const copiedSide = ref<string | null>(null);
let copyTimer: ReturnType<typeof setTimeout> | undefined;

const prefix = computed(() => (props.locale === 'ko' ? '/ko' : ''));
const linkTo = (path: string) => withBase(`${prefix.value}${path}`);

interface StatItem {
  readonly value: string;
  readonly label: string;
  readonly sub: string;
}

interface FeatureCard {
  readonly icon: string;
  readonly title: string;
  readonly description: string;
  readonly link: string;
  readonly linkText: string;
  readonly tag: string;
}

interface CodeTab {
  readonly id: ShowcaseTabId;
  readonly label: string;
  readonly badge: string;
  readonly leftTitle: string;
  readonly leftLang: string;
  readonly leftCode: string;
  readonly rightTitle: string;
  readonly rightLang: string;
  readonly rightCode: string;
  readonly footnote: string;
}

const stats = computed<readonly StatItem[]>(() =>
  props.locale === 'ko'
    ? [
        { value: '0', label: '코어 런타임 의존성', sub: '@standard-schema/spec 단독' },
        { value: '1,349+', label: '유닛 테스트 통과', sub: '69개 스위트 · Stryker 검증' },
        { value: '83', label: '에뮬레이터 통합 테스트', sub: 'Admin · Web 실동작 보장' },
        { value: '3', label: '통합 어댑터', sub: 'Admin · Web · Memory' },
        { value: '8', label: '자동 생성 아티팩트', sub: 'TS · d.ts · Rules · Test · Indexes · Fixtures · JSON Schema · OpenAPI' },
      ]
    : [
        { value: '0', label: 'Core Runtime Deps', sub: 'Only @standard-schema/spec' },
        { value: '1,349+', label: 'Passing Unit Tests', sub: '69 suites · Stryker-tested' },
        { value: '83', label: 'Emulator Integration Tests', sub: 'Verified on Admin & Web SDKs' },
        { value: '3', label: 'Unified Adapters', sub: 'Admin · Web · Memory' },
        { value: '8', label: 'Generated Artifacts', sub: 'TS · d.ts · Rules · Test · Indexes · Fixtures · JSON Schema · OpenAPI' },
      ],
);

const tabs = computed<readonly CodeTab[]>(() => [
  {
    id: 'yaml-runtime',
    label: props.locale === 'ko' ? 'YAML-First 런타임' : 'YAML-First Runtime',
    badge: './yaml',
    leftTitle: 'models.yaml',
    leftLang: 'yaml',
    leftCode: `users:
  timestamps: true
  fields:
    email: string(email)
    displayName: string
    role: enum(member, admin) = member
  scopes:
    byRole:
      where: { role: $role }
      orderBy: [{ field: createdAt, direction: desc }]
  subcollections:
    posts:
      timestamps: true
      fields:
        authorId: ref(users)
        title: string`,
    rightTitle: 'app.ts',
    rightLang: 'ts',
    rightCode: `import { defineDatabaseFromYaml } from '@blueheartsworkshop/typed-firestore-odm/yaml';
import { createAdminAdapter } from '@blueheartsworkshop/typed-firestore-odm/admin';

const db = defineDatabaseFromYaml(yamlText, createAdminAdapter(firestore));

const ada = await db.collections.users.create(
  { email: 'ada@example.com', displayName: 'Ada Lovelace' },
  'ada',
);

const admins = await db.collections.users.scopes
  .byRole({ role: 'admin' })
  .limit(20)
  .get();`,
    footnote:
      props.locale === 'ko'
        ? '코드 생성 단계 없이 YAML을 Standard Schema v1으로 즉시 컴파일해 실행합니다.'
        : 'Compiles YAML directly into Standard Schema v1 validators at runtime — zero codegen step required.',
  },
  {
    id: 'vite-zero-codegen',
    label: props.locale === 'ko' ? 'Vite 제로-코드젠' : 'Vite Zero-Codegen',
    badge: './vite',
    leftTitle: 'vite.config.ts',
    leftLang: 'ts',
    leftCode: `import { defineConfig } from 'vite';
import { typedFirestoreYaml } from '@blueheartsworkshop/typed-firestore-odm/vite';

export default defineConfig({
  plugins: [
    typedFirestoreYaml({
      schema: './src/db/models.yaml',
      typesOut: './src/db/odm.d.ts',
    }),
  ],
});`,
    rightTitle: 'client.ts',
    rightLang: 'ts',
    rightCode: `import { defineDatabaseFromConfig } from '@blueheartsworkshop/typed-firestore-odm/yaml/runtime';
import { createWebAdapter } from '@blueheartsworkshop/typed-firestore-odm/web';
import { config } from 'virtual:typed-firestore-odm/models';

// Fully typed via Register module augmentation in odm.d.ts
const db = defineDatabaseFromConfig(config, createWebAdapter(firestore));
const user = await db.collections.users.doc('ada').getOrThrow();`,
    footnote:
      props.locale === 'ko'
        ? 'Vite 빌드 및 HMR 시 models.yaml을 가상 모듈과 odm.d.ts로 자동 컴파일합니다.'
        : 'Automatically compiles models.yaml into virtual modules and odm.d.ts during Vite dev/build & HMR.',
  },
  {
    id: 'codegen',
    label: props.locale === 'ko' ? '5종 아티팩트 코드젠' : '5-Artifact Codegen',
    badge: 'CLI',
    leftTitle: 'terminal',
    leftLang: 'bash',
    leftCode: `# Initialize project config & starter YAML
npx typed-firestore-odm init --config

# Validate YAML refs, $params, and rules in CI
npx typed-firestore-odm validate

# Emit pure .d.ts declarations (no Zod/Valibot needed)
npx typed-firestore-odm generate --types-only -o src/db/odm.d.ts

# Or emit full TypeScript models + Indexes + Rules + Fixtures
npx typed-firestore-odm generate \\
  --indexes firestore.indexes.json \\
  --rules firestore.rules \\
  --fixtures src/db/fixtures.gen.ts

# Dry-run or seed Memory / Emulator / Firestore
npx typed-firestore-odm seed --dry-run`,
    rightTitle: 'generated outputs',
    rightLang: 'text',
    rightCode: `src/db/
├── models.gen.ts          # Zod/Valibot schemas + defineModel + typed DB
├── odm.d.ts               # Zero-codegen Register global type augmentations
├── fixtures.gen.ts        # Deterministic typed test factories
├── firestore.rules        # Security Rules aligned with field/access specs
└── firestore.indexes.json # Composite indexes & TTL field overrides

// Zero drift between TypeScript types, d.ts,
// Firestore Security Rules, and composite indexes.`,
    footnote:
      props.locale === 'ko'
        ? '단일 models.yaml에서 TypeScript 모델·d.ts·보안 규칙·복합 색인·테스트 픽스처를 동시에 생성합니다.'
        : 'Generate TypeScript models, d.ts, Security Rules, composite indexes, and test fixtures from one YAML source.',
  },
  {
    id: 'standard-schema',
    label: 'Standard Schema v1',
    badge: 'Zod · Valibot',
    leftTitle: 'user.model.ts',
    leftLang: 'ts',
    leftCode: `import { z } from 'zod';
import { defineModel } from '@blueheartsworkshop/typed-firestore-odm';
import { timestampSchema } from '@blueheartsworkshop/typed-firestore-odm/zod';

const base = z.object({
  displayName: z.string().trim().min(1),
  score: z.number().int().min(0),
});

export const User = defineModel({
  name: 'users',
  schemas: {
    base,
    get: base.extend({
      id: z.string(),
      createdAt: timestampSchema().optional(),
      updatedAt: timestampSchema().optional(),
    }),
  },
});`,
    rightTitle: 'service.ts',
    rightLang: 'ts',
    rightCode: `import { createMemoryAdapter, increment } from '@blueheartsworkshop/typed-firestore-odm';
import { User } from './user.model';

const users = User.collection(createMemoryAdapter());
const ada = await users.create({ displayName: '  Ada ', score: 1 }, 'ada');

// Touched-path validation + SDK-agnostic FieldValue sentinel
await ada.update({ score: increment(2) });

// Cursor pagination with stable bounds
const page = await users
  .where('score', '>=', 1)
  .orderBy('score', 'desc')
  .paginate({ pageSize: 25 });`,
    footnote:
      props.locale === 'ko'
        ? 'Zod v4, Valibot, ArkType 등 Standard Schema v1 검증기를 래퍼 없이 그대로 연결합니다.'
        : 'Plug in Zod v4, Valibot, ArkType, or any Standard Schema v1 library directly with zero wrappers.',
  },
  {
    id: 'before-after',
    label: props.locale === 'ko' ? 'Before vs After' : 'Before vs After',
    badge: 'DX',
    leftTitle: props.locale === 'ko' ? '기존 Raw Firestore SDK' : 'Raw Firestore SDK',
    leftLang: 'ts',
    leftCode: `// Untyped cast, manual timestamps, SDK lock-in
const ref = firestore.collection('users').doc(id);
await ref.set({
  displayName: input.displayName, // no runtime validation
  score: 0,
  createdAt: FieldValue.serverTimestamp(), // Admin-only!
});

const snap = await ref.get();
if (!snap.exists) throw new Error('Not found');
const user = { id: snap.id, ...snap.data() } as User;
// Silently breaks on schema drift or missing fields`,
    rightTitle: 'typed-firestore-odm',
    rightLang: 'ts',
    rightCode: `// Validated at read/write boundaries, portable across SDKs
const userRef = await db.collections.users.create(
  { displayName: input.displayName, score: 0 },
  id,
);

// Throws typed DocumentNotFoundError + runs migrations
const user = await userRef.getOrThrow();

// Identical code runs on Admin SDK, Web SDK, and MemoryAdapter`,
    footnote:
      props.locale === 'ko'
        ? '런타임 경계 검증·자동 타임스탬프·불변 필드 보호·에러 계층을 모델 정의 한 곳에 캡슐화합니다.'
        : 'Encapsulate boundary validation, timestamps, immutable fields, and typed errors once in your model.',
  },
]);

const activeTabData = computed(() => tabs.value.find(t => t.id === activeTab.value) ?? tabs.value[0]!);

const features = computed<readonly FeatureCard[]>(() =>
  props.locale === 'ko'
    ? [
        {
          icon: 'schema',
          tag: 'Validation',
          title: 'Standard Schema v1 네이티브',
          description:
            '래퍼나 플러그인 없이 Zod v4, Valibot, ArkType을 그대로 연결합니다. get/create/set/update 단계별 스키마 분리와 선언형 마이그레이션을 지원합니다.',
          link: linkTo('/schemas-and-migrations'),
          linkText: '스키마와 마이그레이션',
        },
        {
          icon: 'pipeline',
          tag: 'Pipeline',
          title: '6-모드 컨버터 파이프라인',
          description:
            'raw, get, create, set, update, archive 전용 변환 모드로 자동 타임스탬프, 불변 필드 보호, 소프트 삭제, SDK 독립 sentinel을 일관되게 처리합니다.',
          link: linkTo('/converters'),
          linkText: '컨버터 파이프라인',
        },
        {
          icon: 'adapters',
          tag: 'Portability',
          title: 'Admin · Web · Memory 통합 어댑터',
          description:
            '모델을 한 번 정의하면 서버(Admin SDK), 브라우저(Web SDK), 인메모리 테스트 어댑터에서 동일한 의미론과 트랜잭션 create로 실행됩니다.',
          link: linkTo('/adapters'),
          linkText: '어댑터 계약',
        },
        {
          icon: 'perf',
          tag: 'Performance',
          title: '핫패스 및 Firestore 과금 최적화',
          description:
            '제로카피 패스트패스, getMany 일괄 조회, 서버 count/aggregate, select 프로젝션, 자동 청킹 벌크 쓰기, 커서 페이지네이션과 스트리밍을 제공합니다.',
          link: linkTo('/queries-and-performance'),
          linkText: '쿼리와 성능',
        },
        {
          icon: 'yaml',
          tag: 'YAML-First',
          title: '선언형 YAML 런타임 + 멀티 코드젠',
          description:
            'ref(target) 관계 검증, $param 스코프, hooks/transforms, seeds, 다중 include/odm.config.yaml을 Node(./yaml)·Vite(./vite + ./yaml/runtime)·5종 아티팩트 코드젠으로 활용합니다.',
          link: linkTo('/yaml-codegen'),
          linkText: 'YAML-First 가이드',
        },
        {
          icon: 'shield',
          tag: 'Production',
          title: '프로덕션 하드닝 & 이중 언어 매뉴얼',
          description:
            '경로 탐색·프로토타입 오염·ReDoS 방어, 트랜잭션 동시성 함정, 에러 복구 전략, Firestore 에뮬레이터 검증 매트릭스까지 한·영 매뉴얼로 제공합니다.',
          link: linkTo('/transactions-and-errors'),
          linkText: '트랜잭션과 에러',
        },
      ]
    : [
        {
          icon: 'schema',
          tag: 'Validation',
          title: 'Native Standard Schema v1',
          description:
            'Plug in Zod v4, Valibot, or ArkType directly with zero wrappers. Split schemas across get/create/set/update stages and run declarative read migrations.',
          link: linkTo('/schemas-and-migrations'),
          linkText: 'Schemas & Migrations',
        },
        {
          icon: 'pipeline',
          tag: 'Pipeline',
          title: '6-Mode Converter Pipeline',
          description:
            'Dedicated raw, get, create, set, update, and archive modes handle automatic timestamps, immutable field guards, soft delete, and SDK-agnostic sentinels.',
          link: linkTo('/converters'),
          linkText: 'Converter Pipeline',
        },
        {
          icon: 'adapters',
          tag: 'Portability',
          title: 'Admin, Web & Memory Adapters',
          description:
            'Author models once and run them identically on Firebase Admin SDK, Firebase Web SDK, and the zero-SDK in-memory adapter with transactional create.',
          link: linkTo('/adapters'),
          linkText: 'Adapter Contracts',
        },
        {
          icon: 'perf',
          tag: 'Performance',
          title: 'Hotpath & Billing Optimizations',
          description:
            'Zero-copy fast paths, batched getMany, server-side count/aggregate, select projections, chunked bulk writes, cursor pagination, and async streaming.',
          link: linkTo('/queries-and-performance'),
          linkText: 'Queries & Performance',
        },
        {
          icon: 'yaml',
          tag: 'YAML-First',
          title: 'Zero-Codegen Runtime + Vite + 5-Artifact CLI',
          description:
            'Define ref(target) relations, $param scopes, hooks, transforms, seeds, and multi-file odm.config.yaml — load live via ./yaml or emit TS, Rules, Indexes & Fixtures.',
          link: linkTo('/yaml-codegen'),
          linkText: 'YAML-First Guide',
        },
        {
          icon: 'shield',
          tag: 'Production',
          title: 'Hardened Core & Production Manuals',
          description:
            'Defends against path traversal, prototype pollution, and ReDoS. Backed by bilingual manuals on concurrency, error recovery, and Emulator verification.',
          link: linkTo('/transactions-and-errors'),
          linkText: 'Transactions & Errors',
        },
      ],
);

const copy = computed(() =>
  props.locale === 'ko'
    ? {
        releasePill: 'v0.6.0 출시',
        releasePillDesc: '제로-코드젠 정적 타입(--types-only, Register), Vite 플러그인(./vite), 브라우저/Edge 런타임(./yaml/runtime), 5종 아티팩트 플레이그라운드',
        showcaseEyebrow: 'DEVELOPER EXPERIENCE',
        showcaseTitle: '모델 정의 한 번으로 런타임과 프로덕션 아티팩트를 동시에',
        showcaseSub: 'YAML 런타임 직접 로드부터 정적 코드젠, Standard Schema v1까지 팀 워크플로에 맞게 선택하세요.',
        bentoEyebrow: 'ARCHITECTURE',
        bentoTitle: '프로덕션 Firestore 운영에 필요한 모든 계층',
        bentoSub: '런타임 의존성 없는 경량 코어 위에 검증·보안·성능·테스트 도구를 모듈별로 격리했습니다.',
        ctaTitle: '지금 브라우저에서 5종 아티팩트 생성을 체험해 보세요',
        ctaSub: '설치나 서버 왕복 없이 YAML을 편집하고 models.gen.ts, odm.d.ts, Security Rules, Indexes, Fixtures를 즉시 확인하세요.',
        ctaPrimary: '플레이그라운드 열기',
        ctaSecondary: 'YAML-First 가이드',
        ctaTertiary: 'API 레퍼런스',
        copyCode: '복사',
        copied: '복사됨',
        showcaseTablist: '코드 예제 전환',
      }
    : {
        releasePill: 'New in v0.6.0',
        releasePillDesc: 'Zero-codegen static typing (--types-only, Register), Vite plugin (./vite), browser/edge runtime (./yaml/runtime), and 5-artifact Playground',
        showcaseEyebrow: 'DEVELOPER EXPERIENCE',
        showcaseTitle: 'Define models once. Ship runtime safety and production artifacts.',
        showcaseSub: 'Choose zero-codegen runtime loading, static TypeScript codegen, or direct Standard Schema v1 models.',
        bentoEyebrow: 'ARCHITECTURE',
        bentoTitle: 'Every layer built for production Firestore',
        bentoSub: 'A zero-dependency core with 9 isolated entrypoints: Admin, Web, Memory, Zod, Node YAML, Browser/Edge YAML runtime, Vite plugin, and CLI codegen.',
        ctaTitle: 'Try the 5-artifact YAML Playground right in your browser',
        ctaSub: 'Edit YAML locally with zero server round-trips and inspect live models.gen.ts, odm.d.ts, Security Rules, Indexes, and Fixtures.',
        ctaPrimary: 'Open Live Playground',
        ctaSecondary: 'Read YAML-First Guide',
        ctaTertiary: 'API Reference',
        copyCode: 'Copy',
        copied: 'Copied',
        showcaseTablist: 'Switch code example',
      },
);

function onTabKeydown(event: KeyboardEvent, index: number): void {
  const list = tabs.value;
  let nextIndex = index;
  if (event.key === 'ArrowRight') nextIndex = (index + 1) % list.length;
  else if (event.key === 'ArrowLeft') nextIndex = (index - 1 + list.length) % list.length;
  else if (event.key === 'Home') nextIndex = 0;
  else if (event.key === 'End') nextIndex = list.length - 1;
  else return;

  event.preventDefault();
  const target = list[nextIndex];
  if (target) {
    activeTab.value = target.id;
    tabRefs.value[nextIndex]?.focus();
  }
}

async function copyPanel(side: 'left' | 'right', text: string): Promise<void> {
  if (typeof navigator === 'undefined' || !navigator.clipboard) return;
  try {
    await navigator.clipboard.writeText(text);
    copiedSide.value = `${activeTab.value}:${side}`;
    if (copyTimer !== undefined) clearTimeout(copyTimer);
    copyTimer = setTimeout(() => {
      copiedSide.value = null;
    }, 1600);
  } catch {
    copiedSide.value = null;
  }
}
</script>

<template>
  <div class="home-showcase">
    <!-- Release Announcement Pill -->
    <div class="release-pill-wrap">
      <a class="release-pill" :href="linkTo('/yaml-codegen')">
        <span class="pill-badge">{{ copy.releasePill }}</span>
        <span class="pill-text">{{ copy.releasePillDesc }}</span>
        <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true">
          <path d="M5 12h14M13 5l7 7-7 7" stroke-linecap="round" stroke-linejoin="round" />
        </svg>
      </a>
    </div>

    <!-- Trust & Architecture Metrics Strip -->
    <section class="metrics-section" aria-label="Key metrics">
      <div class="metrics-grid">
        <div v-for="stat in stats" :key="stat.label" class="metric-card">
          <div class="metric-value">{{ stat.value }}</div>
          <div class="metric-label">{{ stat.label }}</div>
          <div class="metric-sub">{{ stat.sub }}</div>
        </div>
      </div>
    </section>

    <!-- Interactive Code Showcase -->
    <section class="showcase-section">
      <header class="section-header">
        <span class="section-eyebrow">{{ copy.showcaseEyebrow }}</span>
        <h2 class="section-title">{{ copy.showcaseTitle }}</h2>
        <p class="section-sub">{{ copy.showcaseSub }}</p>
      </header>

      <div class="showcase-frame">
        <div
          class="showcase-tablist"
          role="tablist"
          :aria-label="copy.showcaseTablist"
        >
          <button
            v-for="(tab, idx) in tabs"
            :key="tab.id"
            :ref="el => { tabRefs[idx] = el as HTMLButtonElement | null; }"
            type="button"
            role="tab"
            class="showcase-tab"
            :aria-selected="activeTab === tab.id"
            :tabindex="activeTab === tab.id ? 0 : -1"
            @click="activeTab = tab.id"
            @keydown="onTabKeydown($event, idx)"
          >
            <span>{{ tab.label }}</span>
            <span class="tab-chip">{{ tab.badge }}</span>
          </button>
        </div>

        <div class="showcase-panel" role="tabpanel">
          <div class="code-split">
            <div class="code-pane">
              <div class="pane-bar">
                <div class="pane-dots" aria-hidden="true">
                  <span></span><span></span><span></span>
                </div>
                <span class="pane-name">{{ activeTabData.leftTitle }}</span>
                <button
                  type="button"
                  class="pane-copy"
                  @click="copyPanel('left', activeTabData.leftCode)"
                >
                  {{ copiedSide === `${activeTab}:left` ? copy.copied : copy.copyCode }}
                </button>
              </div>
              <pre class="pane-pre"><code>{{ activeTabData.leftCode }}</code></pre>
            </div>

            <div class="code-pane">
              <div class="pane-bar">
                <div class="pane-dots" aria-hidden="true">
                  <span></span><span></span><span></span>
                </div>
                <span class="pane-name">{{ activeTabData.rightTitle }}</span>
                <button
                  type="button"
                  class="pane-copy"
                  @click="copyPanel('right', activeTabData.rightCode)"
                >
                  {{ copiedSide === `${activeTab}:right` ? copy.copied : copy.copyCode }}
                </button>
              </div>
              <pre class="pane-pre"><code>{{ activeTabData.rightCode }}</code></pre>
            </div>
          </div>

          <div class="showcase-foot">
            <span>{{ activeTabData.footnote }}</span>
          </div>
        </div>
      </div>
    </section>

    <!-- Production Bento Grid -->
    <section class="bento-section">
      <header class="section-header">
        <span class="section-eyebrow">{{ copy.bentoEyebrow }}</span>
        <h2 class="section-title">{{ copy.bentoTitle }}</h2>
        <p class="section-sub">{{ copy.bentoSub }}</p>
      </header>

      <div class="bento-grid">
        <a
          v-for="card in features"
          :key="card.title"
          :href="card.link"
          class="bento-card"
        >
          <div class="bento-top">
            <div class="bento-icon" aria-hidden="true">
              <svg v-if="card.icon === 'schema'" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
                <path d="M12 2L2 7l10 5 10-5-10-5z" />
                <path d="M2 17l10 5 10-5" />
                <path d="M2 12l10 5 10-5" />
              </svg>
              <svg v-else-if="card.icon === 'pipeline'" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
                <polyline points="16 3 21 3 21 8" />
                <line x1="4" y1="20" x2="21" y2="3" />
                <polyline points="21 16 21 21 16 21" />
                <line x1="15" y1="15" x2="21" y2="21" />
                <line x1="4" y1="4" x2="9" y2="9" />
              </svg>
              <svg v-else-if="card.icon === 'adapters'" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
                <rect x="2" y="3" width="20" height="6" rx="2" />
                <rect x="2" y="15" width="20" height="6" rx="2" />
                <line x1="12" y1="9" x2="12" y2="15" />
              </svg>
              <svg v-else-if="card.icon === 'perf'" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
                <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2" />
              </svg>
              <svg v-else-if="card.icon === 'yaml'" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
                <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                <polyline points="14 2 14 8 20 8" />
                <line x1="8" y1="13" x2="16" y2="13" />
                <line x1="8" y1="17" x2="13" y2="17" />
              </svg>
              <svg v-else viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
                <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
                <polyline points="9 12 11 14 15 10" />
              </svg>
            </div>
            <span class="bento-tag">{{ card.tag }}</span>
          </div>

          <h3 class="bento-title">{{ card.title }}</h3>
          <p class="bento-desc">{{ card.description }}</p>

          <span class="bento-link">
            <span>{{ card.linkText }}</span>
            <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true">
              <path d="M5 12h14M13 5l7 7-7 7" stroke-linecap="round" stroke-linejoin="round" />
            </svg>
          </span>
        </a>
      </div>
    </section>

    <!-- Bottom CTA Banner -->
    <section class="cta-banner">
      <div class="cta-inner">
        <h2 class="cta-title">{{ copy.ctaTitle }}</h2>
        <p class="cta-sub">{{ copy.ctaSub }}</p>
        <div class="cta-actions">
          <a class="cta-btn cta-btn-primary" :href="linkTo('/playground')">{{ copy.ctaPrimary }}</a>
          <a class="cta-btn cta-btn-secondary" :href="linkTo('/yaml-codegen')">{{ copy.ctaSecondary }}</a>
          <a class="cta-btn cta-btn-ghost" :href="linkTo('/api')">{{ copy.ctaTertiary }}</a>
        </div>
      </div>
    </section>
  </div>
</template>

<style scoped>
.home-showcase {
  container-type: inline-size;
  display: flex;
  flex-direction: column;
  gap: 72px;
  margin-top: 8px;
}

/* Release Pill */
.release-pill-wrap {
  display: flex;
  justify-content: center;
  margin-top: -16px;
}

.release-pill {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: 10px;
  padding: 6px 14px 6px 7px;
  border: 1px solid color-mix(in oklab, var(--vp-c-brand-1) 35%, var(--vp-c-border));
  border-radius: 999px;
  background: var(--vp-c-brand-soft);
  color: var(--vp-c-text-1) !important;
  text-decoration: none !important;
  font-size: 13px;
  line-height: 1.4;
  transition: border-color 0.16s ease, transform 0.16s ease;
}

.release-pill:hover {
  border-color: var(--vp-c-brand-1);
  transform: translateY(-1px);
}

.pill-badge {
  padding: 2px 9px;
  border-radius: 999px;
  background: var(--vp-button-brand-bg);
  color: var(--vp-button-brand-text);
  font-size: 11.5px;
  font-weight: 700;
  letter-spacing: 0.01em;
}

.pill-text {
  color: var(--vp-c-text-1);
  font-weight: 500;
}

/* Metrics Strip */
.metrics-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
}

@container (min-width: 720px) {
  .metrics-grid {
    grid-template-columns: repeat(5, minmax(0, 1fr));
  }
}

.metric-card {
  padding: 18px 16px;
  border: 1px solid var(--vp-c-border);
  border-radius: 14px;
  background: var(--tf-surface-card, var(--vp-c-bg-soft));
  text-align: center;
  box-shadow: var(--tf-shadow-sm);
}

.metric-value {
  font-size: clamp(1.45rem, 1.2rem + 1vw, 1.95rem);
  font-weight: 800;
  letter-spacing: -0.03em;
  line-height: 1.15;
  color: var(--vp-c-brand-1);
  font-variant-numeric: tabular-nums;
}

.metric-label {
  margin-top: 6px;
  font-size: 13px;
  font-weight: 650;
  color: var(--vp-c-text-1);
}

.metric-sub {
  margin-top: 3px;
  font-size: 11.5px;
  color: var(--vp-c-text-3);
}

/* Section Headers */
.section-header {
  max-width: 720px;
  margin: 0 auto 28px;
  text-align: center;
}

.section-eyebrow {
  display: inline-block;
  font-family: var(--vp-font-family-mono);
  font-size: 11.5px;
  font-weight: 700;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  color: var(--vp-c-brand-1);
}

.section-title {
  margin: 10px 0 0 !important;
  padding: 0 !important;
  border: none !important;
  font-size: clamp(1.5rem, 1.15rem + 1.5vw, 2.2rem) !important;
  line-height: 1.2 !important;
  font-weight: 800 !important;
  letter-spacing: -0.03em;
  color: var(--vp-c-text-1);
}

.section-sub {
  margin: 12px 0 0 !important;
  font-size: 15.5px;
  line-height: 1.6;
  color: var(--vp-c-text-2);
}

/* Interactive Code Showcase */
.showcase-frame {
  border: 1px solid var(--vp-c-border);
  border-radius: 16px;
  background: var(--tf-surface-card, var(--vp-c-bg-soft));
  box-shadow: var(--tf-shadow-md);
  overflow: hidden;
}

.showcase-tablist {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 0 12px;
  overflow-x: auto;
  border-bottom: 1px solid var(--vp-c-divider);
  background: var(--vp-c-bg-soft);
}

.showcase-tab {
  position: relative;
  display: inline-flex;
  flex: none;
  align-items: center;
  gap: 8px;
  padding: 13px 14px;
  border: none;
  background: transparent;
  color: var(--vp-c-text-2);
  font-size: 13.5px;
  font-weight: 600;
  cursor: pointer;
  transition: color 0.16s ease;
}

.showcase-tab:hover {
  color: var(--vp-c-text-1);
}

.showcase-tab[aria-selected='true'] {
  color: var(--vp-c-brand-1);
}

.showcase-tab[aria-selected='true']::after {
  content: '';
  position: absolute;
  inset: auto 8px 0 8px;
  border-block-end: 2.5px solid var(--vp-c-brand-1);
}

.tab-chip {
  padding: 1px 7px;
  border: 1px solid var(--vp-c-border);
  border-radius: 999px;
  background: var(--vp-c-bg);
  color: var(--vp-c-text-3);
  font-family: var(--vp-font-family-mono);
  font-size: 11px;
  font-weight: 600;
}

.showcase-tab[aria-selected='true'] .tab-chip {
  border-color: color-mix(in oklab, var(--vp-c-brand-1) 45%, transparent);
  background: var(--vp-c-brand-soft);
  color: var(--vp-c-brand-1);
}

.code-split {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  background: var(--vp-c-bg);
}

@container (min-width: 820px) {
  .code-split {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

.code-pane {
  display: flex;
  flex-direction: column;
  min-width: 0;
  border-bottom: 1px solid var(--vp-c-divider);
}

@container (min-width: 820px) {
  .code-pane {
    border-bottom: none;
  }

  .code-pane:first-child {
    border-right: 1px solid var(--vp-c-divider);
  }
}

.pane-bar {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 9px 14px;
  border-bottom: 1px solid var(--vp-c-divider);
  background: var(--vp-c-bg-alt);
}

.pane-dots {
  display: inline-flex;
  gap: 5px;
}

.pane-dots span {
  width: 9px;
  height: 9px;
  border-radius: 50%;
  background: var(--vp-c-border);
}

.pane-name {
  flex: 1;
  font-family: var(--vp-font-family-mono);
  font-size: 12px;
  font-weight: 600;
  color: var(--vp-c-text-2);
}

.pane-copy {
  padding: 3px 9px;
  border: 1px solid var(--vp-c-border);
  border-radius: 6px;
  background: var(--vp-c-bg);
  color: var(--vp-c-text-2);
  font-size: 11.5px;
  font-weight: 600;
  cursor: pointer;
  transition: border-color 0.16s ease, color 0.16s ease;
}

.pane-copy:hover {
  border-color: var(--vp-c-brand-1);
  color: var(--vp-c-brand-1);
}

.pane-pre {
  margin: 0 !important;
  padding: 16px 18px !important;
  overflow-x: auto;
  background: transparent !important;
  color: var(--vp-c-text-1);
  font-family: var(--vp-font-family-mono);
  font-size: 12.5px;
  line-height: 1.65;
  flex: 1;
}

.pane-pre code {
  border: none !important;
  padding: 0 !important;
  background: transparent !important;
  font-family: inherit;
  font-size: inherit;
  color: inherit;
}

.showcase-foot {
  padding: 11px 16px;
  border-top: 1px solid var(--vp-c-divider);
  background: var(--vp-c-bg-soft);
  color: var(--vp-c-text-2);
  font-size: 13px;
  text-align: center;
}

/* Bento Feature Grid */
.bento-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 16px;
}

@container (min-width: 640px) {
  .bento-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@container (min-width: 980px) {
  .bento-grid {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
}

.bento-card {
  display: flex;
  flex-direction: column;
  padding: 22px 22px 20px;
  border: 1px solid var(--vp-c-border);
  border-radius: 16px;
  background: var(--tf-surface-card, var(--vp-c-bg-soft));
  text-decoration: none !important;
  color: inherit !important;
  box-shadow: var(--tf-shadow-sm);
  transition: border-color 0.18s ease, transform 0.18s ease, box-shadow 0.18s ease;
}

.bento-card:hover {
  border-color: color-mix(in oklab, var(--vp-c-brand-1) 55%, var(--vp-c-border));
  transform: translateY(-2px);
  box-shadow: var(--tf-shadow-md);
}

.bento-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.bento-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 38px;
  height: 38px;
  border: 1px solid color-mix(in oklab, var(--vp-c-brand-1) 30%, var(--vp-c-border));
  border-radius: 10px;
  background: var(--vp-c-brand-soft);
  color: var(--vp-c-brand-1);
}

.bento-tag {
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--vp-c-bg-soft);
  border: 1px solid var(--vp-c-divider);
  color: var(--vp-c-text-3);
  font-family: var(--vp-font-family-mono);
  font-size: 11px;
  font-weight: 600;
}

.bento-title {
  margin: 16px 0 0 !important;
  padding: 0 !important;
  border: none !important;
  font-size: 16.5px !important;
  font-weight: 700 !important;
  line-height: 1.35 !important;
  color: var(--vp-c-text-1);
}

.bento-desc {
  margin: 8px 0 0 !important;
  flex: 1;
  font-size: 13.8px;
  line-height: 1.6;
  color: var(--vp-c-text-2);
}

.bento-link {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  margin-top: 16px;
  font-size: 13px;
  font-weight: 600;
  color: var(--vp-c-brand-1);
}

.bento-card:hover .bento-link svg {
  transform: translateX(3px);
}

.bento-link svg {
  transition: transform 0.16s ease;
}

/* Bottom CTA Banner */
.cta-banner {
  position: relative;
  border: 1px solid color-mix(in oklab, var(--vp-c-brand-1) 40%, var(--vp-c-border));
  border-radius: 20px;
  padding: 40px 28px;
  background:
    radial-gradient(ellipse 70% 80% at 50% 0%, var(--tf-amber-glow), transparent 72%),
    var(--tf-surface-card, var(--vp-c-bg-soft));
  box-shadow: var(--tf-shadow-md);
  text-align: center;
}

.cta-inner {
  max-width: 680px;
  margin: 0 auto;
}

.cta-title {
  margin: 0 !important;
  padding: 0 !important;
  border: none !important;
  font-size: clamp(1.35rem, 1.05rem + 1.3vw, 1.95rem) !important;
  line-height: 1.25 !important;
  font-weight: 800 !important;
  letter-spacing: -0.025em;
  color: var(--vp-c-text-1);
}

.cta-sub {
  margin: 12px 0 0 !important;
  font-size: 15px;
  line-height: 1.6;
  color: var(--vp-c-text-2);
}

.cta-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 10px;
  margin-top: 24px;
}

.cta-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 10px 20px;
  border-radius: 10px;
  font-size: 14px;
  font-weight: 650;
  text-decoration: none !important;
  transition: transform 0.16s ease, background-color 0.16s ease, border-color 0.16s ease, color 0.16s ease;
}

.cta-btn:hover {
  transform: translateY(-1px);
}

.cta-btn-primary {
  background: var(--vp-button-brand-bg);
  color: var(--vp-button-brand-text) !important;
  box-shadow: var(--tf-shadow-brand);
}

.cta-btn-primary:hover {
  background: var(--vp-button-brand-hover-bg);
}

.cta-btn-secondary {
  border: 1px solid var(--tf-border-strong, var(--vp-c-border));
  background: var(--vp-c-bg);
  color: var(--vp-c-text-1) !important;
}

.cta-btn-secondary:hover {
  border-color: var(--vp-c-brand-1);
  color: var(--vp-c-brand-1) !important;
}

.cta-btn-ghost {
  border: 1px solid transparent;
  color: var(--vp-c-text-2) !important;
}

.cta-btn-ghost:hover {
  color: var(--vp-c-brand-1) !important;
}

@media (forced-colors: active) {
  .showcase-tab[aria-selected='true']::after {
    border-block-end-color: Highlight;
  }

  .metric-card,
  .showcase-frame,
  .bento-card,
  .cta-banner,
  .release-pill {
    border: 1px solid CanvasText;
  }
}
</style>
