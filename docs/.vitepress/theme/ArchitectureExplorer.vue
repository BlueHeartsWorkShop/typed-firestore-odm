<script setup lang="ts">
import { computed, ref } from 'vue';

type Locale = 'en' | 'ko';
type SectionTabId = 'entrypoints' | 'dual-path' | 'pipeline' | 'hardening';
type PipelineModeId = 'raw' | 'get' | 'create' | 'set' | 'update' | 'archive';

const props = withDefaults(defineProps<{ locale?: Locale }>(), { locale: 'en' });

const activeTab = ref<SectionTabId>('entrypoints');
const activeMode = ref<PipelineModeId>('get');
const tabRefs = ref<(HTMLButtonElement | null)[]>([]);

interface EntrypointItem {
  readonly path: string;
  readonly env: string;
  readonly deps: string;
  readonly zeroDep?: boolean;
  readonly summary: string;
  readonly exports: readonly string[];
}

interface PipelineModeSpec {
  readonly id: PipelineModeId;
  readonly badge: string;
  readonly title: string;
  readonly schemaUsed: string;
  readonly steps: readonly string[];
  readonly note: string;
}

interface HardeningItem {
  readonly tag: string;
  readonly title: string;
  readonly mechanism: string;
  readonly target: string;
}

const copy = computed(() =>
  props.locale === 'ko'
    ? {
        eyebrow: 'INTERACTIVE ARCHITECTURE EXPLORER',
        title: '핵심 설계 계층을 직접 탐색해 보세요',
        subtitle:
          '엔트리포인트 격리, v0.6.0 YAML-First 이중 경로, 6-모드 컨버터 파이프라인, 5종 아티팩트, 보안 하드닝 경계를 한눈에 확인합니다.',
        tablistLabel: '아키텍처 탐색 탭',
        tabs: [
          { id: 'entrypoints' as const, label: '9개 엔트리포인트', badge: 'Isolation' },
          { id: 'dual-path' as const, label: 'YAML-First 이중 경로', badge: 'v0.6.0' },
          { id: 'pipeline' as const, label: '6-모드 파이프라인', badge: 'Converter' },
          { id: 'hardening' as const, label: '보안 하드닝 경계', badge: 'Hardened' },
        ],
        depLabel: '런타임 의존성',
        envLabel: '대상 환경',
        exportsLabel: '주요 Export',
        zeroDepBadge: 'Zero SDK Deps',
        dualPath: {
          sharedTitle: '단일 소스: models.yaml / odm.config.yaml',
          sharedDesc:
            '필드 타입, ref(target) 관계, $param 스코프, hooks/transforms, 보안 규칙, 인덱스, 시드 데이터를 한 곳에서 선언합니다.',
          runtimeBadge: 'PATH A · RUNTIME',
          runtimeTitle: 'Zero-Codegen 런타임 로더 (./yaml)',
          runtimeDesc:
            '코드 생성 단계 없이 YAML을 Standard Schema v1 검증기로 즉시 컴파일하고 모델·컬렉션·시더를 구성합니다.',
          runtimeSteps: [
            'loadModels() / parseModelsYaml()로 다중 파일·include 해석',
            'compileModelSchemas()가 필드를 Standard Schema v1로 컴파일',
            'defineDatabaseFromYaml()이 어댑터·Hook/Transform 레지스트리 연결',
            'seedDatabase()로 Memory/Emulator/Firestore에 즉시 시드',
          ],
          runtimeFit: '적합한 경우: 빠른 프로토타이핑, 동적 스키마 서비스, Zod/Valibot 없이 경량 운영',
          codegenBadge: 'PATH B · STATIC CLI',
          codegenTitle: '5종 아티팩트 정적 코드젠 (./codegen · CLI)',
          codegenDesc:
            'CI/개발 시점에 models.yaml을 검증하고 TypeScript 모델과 Firestore 운영 설정을 동시에 생성합니다. odm.d.ts zero-codegen Register declarations 포함.',
          codegenSteps: [
            'models.gen.ts — Zod v4 / Valibot 스키마 + defineModel + 타입 DB',
            'firestore.rules — 필드 타입·readOnly·접근 제어가 반영된 Security Rules',
            'firestore.indexes.json — 복합 색인(composite) + 단일 필드 예외 + TTL',
            'fixtures.gen.ts — 결정론적 타입 안전 테스트 팩토리',
            'odm.d.ts — zero-codegen Register declarations',
          ],
          codegenFit: '적합한 경우: 엄격한 정적 IDE 자동완성, Rules/Indexes 드리프트 0% CI 게이트',
        },
        pipelineHeading: '모드를 선택해 정확한 변환 단계를 확인하세요',
        pipelineSchemaLabel: '사용 스키마',
        pipelineModes: [
          {
            id: 'raw' as const,
            badge: 'READ · FAST',
            title: 'raw — 원본 무가공 읽기 (getRaw)',
            schemaUsed: '검증 없음',
            steps: [
              'Adapter에서 스냅샷 수신 (존재하지 않으면 undefined)',
              'fromFirestoreRaw(data) 통과 — 저장 데이터 그대로 반환',
              'id 주입, 마이그레이션, 필터, 스키마 검증 모두 생략',
            ],
            note: '마이그레이션 디버깅이나 스키마 검증 오버헤드 없이 원시 필드를 검사할 때 사용합니다.',
          },
          {
            id: 'get' as const,
            badge: 'READ · TYPED',
            title: 'get — 정규화·마이그레이션·검증 읽기 (get / query)',
            schemaUsed: 'schemas.get ?? schemas.base',
            steps: [
              'id 주입 (injectId !== false) 및 ReadContext({ id, path, parentId }) 구성',
              '선언형 마이그레이션(schemaVersion + migrations) 순차 적용',
              'readFilters → transforms.read → hooks.afterRead 순서로 변환',
              'Standard Schema v1 검증 실행 (validateOnGet !== false)',
            ],
            note: '읽기 시점 마이그레이션은 저장소를 변경하지 않고 메모리 상에서 최신 스키마로 정규화합니다.',
          },
          {
            id: 'create' as const,
            badge: 'WRITE · NEW',
            title: 'create — 신규 문서 생성',
            schemaUsed: 'schemas.create ?? schemas.set ?? schemas.base',
            steps: [
              '주입용 id 필드 제거 (injectId !== false)',
              'hooks.beforeCreate → writeFilters → transforms.write 적용',
              'Standard Schema v1 검증 (sentinel 경로는 임시 플레이스홀더로 우회 검사)',
              'createdAt / updatedAt(serverTimestamp) 및 parentalId 자동 주입',
              'Adapter가 ODM sentinel을 네이티브 FieldValue로 인코딩 후 create 실행',
            ],
            note: 'Web SDK에는 네이티브 create가 없으므로 Web 어댑터가 트랜잭션 내 존재 여부 확인 후 set으로 원자적 보장합니다.',
          },
          {
            id: 'set' as const,
            badge: 'WRITE · REPLACE',
            title: 'set — 문서 전체 교체 (또는 merge)',
            schemaUsed: 'schemas.set ?? schemas.base (merge 시 touched-path)',
            steps: [
              '보호 필드(immutableFields, ignoreAttributesAtUpdate, id) 1차 제거',
              'hooks.beforeSet → writeFilters → transforms.write 적용',
              '비-merge: 전체 스키마 검증 후 보호 필드 2차 제거 / merge: fieldSchemas touched-path 검증',
              'mergeFields 옵션에서도 보호 필드를 자동 필터링해 Adapter 간 일관성 보장',
              'updatedAt(serverTimestamp) 주입 후 Adapter 인코딩 및 쓰기',
            ],
            note: '보호 필드를 검증 전·후 2회 제거하므로 스키마 default 값이 불변 필드를 덮어쓰는 우회도 차단됩니다.',
          },
          {
            id: 'update' as const,
            badge: 'WRITE · PARTIAL',
            title: 'update — 부분 업데이트 & dot-path 검증',
            schemaUsed: 'fieldSchemas + schemas.update (touched-path)',
            steps: [
              'assertNoPathConflicts()로 조상-후손 경로 충돌(예: a 와 a.b 동시 수정) 차단',
              'immutableFields 처리 정책 적용 (onImmutableUpdate: strip | error)',
              'hooks.beforeUpdate → writeFilters → transforms.write 적용',
              '변경된(touched) 경로만 fieldSchemas 매칭 검증 (unknownUpdatePath: allow | strip | error)',
              'updatedAt(serverTimestamp) 주입 후 Adapter 인코딩 및 update 실행',
            ],
            note: 'Standard Schema v1은 부분 객체 검증을 정의하지 않으므로, touched-path 검증과 보호 필드 정책으로 안전성을 확보합니다.',
          },
          {
            id: 'archive' as const,
            badge: 'TX · LIFECYCLE',
            title: 'archive / restore — 트랜잭션 기반 보관 및 복원',
            schemaUsed: 'restore 시 옵션(migrate, validate) 적용',
            steps: [
              '단일 트랜잭션 내에서 원본 문서 조회 (없으면 DocumentNotFoundError)',
              'archive: archivedAt + updatedAt 추가 후 형제 아카이브 컬렉션에 create',
              'restore: archivedAt 제거 + updatedAt 갱신 후 원본 컬렉션에 create',
              '대상 문서가 이미 존재하면 create 실패 → 원자적 롤백(원본 유지)',
              '대상 생성 성공 시 원본 문서 delete로 이동 완료',
            ],
            note: '형제 아카이브 경로는 마지막 컬렉션 세그먼트를 치환합니다(users/ada/posts → users/ada/archived_posts).',
          },
        ] as readonly PipelineModeSpec[],
        hardeningItems: [
          {
            tag: 'PATH SAFETY',
            title: '경로 순회 및 Firestore 예약어 차단',
            mechanism: 'assertPathSegment / assertCollectionPath에서 ., .., NULL 바이트(\\0), /^__.*__$/(__proto__, __name__ 등) 즉시 거부',
            target: 'core/conversion.ts · core/references.ts · codegen',
          },
          {
            tag: 'PROTOTYPE',
            title: '프로토타입 오염(Prototype Pollution) 원천 차단',
            mechanism: 'Object.defineProperty 기반 setOwnProperty / setOwnValue 및 isSafeTopLevelFieldName으로 __proto__ setter 우회 방지',
            target: 'types/plain-object.ts · converters · adapters',
          },
          {
            tag: 'CYCLE GUARD',
            title: '순환 참조 및 깊은 중첩 스택 오버플로 방어',
            mechanism: '재귀 대신 WeakSet 기반 반복(iterative) DFS와 조상 순환 감지로 악의적 순환 객체 입력에서도 안전하게 종료',
            target: 'adapters/shared.ts · adapters/memory.ts',
          },
          {
            tag: 'REDOS',
            title: 'YAML Shorthand & Security Rules ReDoS 하드닝',
            mechanism: '백트래킹 폭발 가능성이 있는 정규식을 선형 시간 파서·안전 패턴으로 교체하여 untrusted YAML 입력 방어',
            target: 'codegen/shorthand.ts · codegen/rules.ts',
          },
          {
            tag: 'IMMUTABILITY',
            title: '보호 필드 이중 제거 & mergeFields 필터링',
            mechanism: '검증 전·후 이중 strip + mergeFields 배열에서도 immutable/ignored 필드를 제거해 Admin/Web/Memory 동작 완전 일치',
            target: 'converters/pipeline.ts · converters/touched-validation.ts',
          },
          {
            tag: 'TX ISOLATION',
            title: '트랜잭션 어댑터 인스턴스 일치 검증',
            mechanism: '서로 다른 FirestoreAdapter 인스턴스의 참조를 동일 트랜잭션/배치에 혼합하면 즉시 TypeError 발생',
            target: 'core/transaction.ts',
          },
        ] as readonly HardeningItem[],
      }
    : {
        eyebrow: 'INTERACTIVE ARCHITECTURE EXPLORER',
        title: 'Inspect every architectural boundary',
        subtitle:
          'Explore entrypoint isolation, the v0.6.0 YAML-First dual path, the 6-mode converter pipeline, 5-artifact coverage, and production hardening guards.',
        tablistLabel: 'Architecture explorer tabs',
        tabs: [
          { id: 'entrypoints' as const, label: '9 Entrypoints', badge: 'Isolation' },
          { id: 'dual-path' as const, label: 'YAML-First Dual Path', badge: 'v0.6.0' },
          { id: 'pipeline' as const, label: '6-Mode Pipeline', badge: 'Converter' },
          { id: 'hardening' as const, label: 'Hardening Boundaries', badge: 'Hardened' },
        ],
        depLabel: 'Runtime Deps',
        envLabel: 'Target',
        exportsLabel: 'Key Exports',
        zeroDepBadge: 'Zero SDK Deps',
        dualPath: {
          sharedTitle: 'Single Source of Truth: models.yaml / odm.config.yaml',
          sharedDesc:
            'Declare field types, ref(target) relations, $param scopes, named hooks/transforms, security rules, indexes, and seeds once.',
          runtimeBadge: 'PATH A · RUNTIME',
          runtimeTitle: 'Zero-Codegen Runtime Loader (./yaml)',
          runtimeDesc:
            'Compiles YAML directly into Standard Schema v1 validators at runtime and wires models, collections, and seeders with zero build step.',
          runtimeSteps: [
            'loadModels() / parseModelsYaml() resolves multi-file includes & config',
            'compileModelSchemas() compiles fields to Standard Schema v1 (no Zod needed)',
            'defineDatabaseFromYaml() binds adapter + Hook/Transform registries',
            'seedDatabase() populates Memory, Emulator, or live Firestore',
          ],
          runtimeFit: 'Best for: rapid iteration, dynamic schema services, lightweight setups without Zod/Valibot',
          codegenBadge: 'PATH B · STATIC CLI',
          codegenTitle: '5-Artifact Static Codegen (./codegen · CLI)',
          codegenDesc:
            'Validates models.yaml in dev/CI and emits strongly-typed TypeScript alongside Firestore deployment artifacts. Includes odm.d.ts zero-codegen Register declarations.',
          codegenSteps: [
            'models.gen.ts — Zod v4 / Valibot schemas + defineModel + typed DB',
            'firestore.rules — Security Rules aligned with field types & access specs',
            'firestore.indexes.json — Composite indexes, single-field exemptions & TTL',
            'fixtures.gen.ts — Deterministic, type-safe test factories',
            'odm.d.ts — zero-codegen Register declarations',
          ],
          codegenFit: 'Best for: strict IDE autocomplete, zero-drift CI gates across TS, Rules, and Indexes',
        },
        pipelineHeading: 'Select a converter mode to trace its exact execution steps',
        pipelineSchemaLabel: 'Active Schema',
        pipelineModes: [
          {
            id: 'raw' as const,
            badge: 'READ · FAST',
            title: 'raw — Unprocessed snapshot read (getRaw)',
            schemaUsed: 'None (bypassed)',
            steps: [
              'Fetch snapshot from FirestoreAdapter (returns undefined if missing)',
              'Pass through fromFirestoreRaw(data) unchanged',
              'Skips id injection, migrations, readFilters, transforms, and schema validation',
            ],
            note: 'Use for migration debugging or inspecting raw stored documents without validation overhead.',
          },
          {
            id: 'get' as const,
            badge: 'READ · TYPED',
            title: 'get — Normalized, migrated & validated read (get / query)',
            schemaUsed: 'schemas.get ?? schemas.base',
            steps: [
              'Inject id (unless injectId: false) and build ReadContext({ id, path, parentId })',
              'Run declarative read migrations (schemaVersion + migrations) in order',
              'Apply readFilters → transforms.read → hooks.afterRead',
              'Validate with Standard Schema v1 (unless validateOnGet: false)',
            ],
            note: 'Read-time migrations normalize documents in memory without mutating stored Firestore records.',
          },
          {
            id: 'create' as const,
            badge: 'WRITE · NEW',
            title: 'create — Strictly-new document creation',
            schemaUsed: 'schemas.create ?? schemas.set ?? schemas.base',
            steps: [
              'Strip injected id field (unless injectId: false)',
              'Run hooks.beforeCreate → writeFilters → transforms.write',
              'Validate via Standard Schema v1 (sentinel values safely handled at sentinel paths)',
              'Inject createdAt, updatedAt (serverTimestamp), and parentalId',
              'Adapter encodes ODM sentinels into native SDK FieldValue and executes create',
            ],
            note: 'Because the Web SDK lacks native transactional create, the Web adapter checks existence inside a transaction before writing.',
          },
          {
            id: 'set' as const,
            badge: 'WRITE · REPLACE',
            title: 'set — Full replace (or merge write)',
            schemaUsed: 'schemas.set ?? schemas.base (touched-path on merge)',
            steps: [
              'First-pass strip of protected fields (immutableFields, ignoreAttributesAtUpdate, id)',
              'Run hooks.beforeSet → writeFilters → transforms.write',
              'Non-merge: full schema validation + second-pass strip / merge: touched-path fieldSchemas check',
              'Filter protected paths out of options.mergeFields for cross-adapter parity',
              'Inject updatedAt (serverTimestamp), encode sentinels, and commit set',
            ],
            note: 'Double-stripping before and after validation prevents schema defaults from silently overwriting immutable fields.',
          },
          {
            id: 'update' as const,
            badge: 'WRITE · PARTIAL',
            title: 'update — Partial & dot-path update',
            schemaUsed: 'fieldSchemas + schemas.update (touched-path)',
            steps: [
              'assertNoPathConflicts() rejects ancestor-descendant overlaps (e.g. a and a.b)',
              'Enforce immutableFields policy (onImmutableUpdate: strip | error)',
              'Run hooks.beforeUpdate → writeFilters → transforms.write',
              'Validate touched paths against fieldSchemas (unknownUpdatePath: allow | strip | error)',
              'Inject updatedAt (serverTimestamp), encode sentinels, and commit update',
            ],
            note: 'Because Standard Schema v1 has no partial object validation, touched-path schemas and immutable guards protect partial writes.',
          },
          {
            id: 'archive' as const,
            badge: 'TX · LIFECYCLE',
            title: 'archive / restore — Atomic transactional move',
            schemaUsed: 'Optional migrate / validate on restore',
            steps: [
              'Read source document inside a transaction (throws DocumentNotFoundError if missing)',
              'archive: add archivedAt + updatedAt and create in sibling archive collection',
              'restore: remove archivedAt + refresh updatedAt and create in target collection',
              'Fail atomically if destination already exists (source remains untouched)',
              'Delete source document only after destination create succeeds',
            ],
            note: 'Sibling archive paths swap the last collection segment: users/ada/posts → users/ada/archived_posts.',
          },
        ] as readonly PipelineModeSpec[],
        hardeningItems: [
          {
            tag: 'PATH SAFETY',
            title: 'Path Traversal & Reserved Segment Blocking',
            mechanism: 'assertPathSegment & assertCollectionPath reject ., .., null bytes (\\0), and /^__.*__$/ (__proto__, __name__) across core and codegen.',
            target: 'core/conversion.ts · core/references.ts · codegen',
          },
          {
            tag: 'PROTOTYPE',
            title: 'Prototype Pollution Defense',
            mechanism: 'Uses Object.defineProperty-backed setOwnProperty / setOwnValue and isSafeTopLevelFieldName to prevent __proto__ setter invocation.',
            target: 'types/plain-object.ts · converters · adapters',
          },
          {
            tag: 'CYCLE GUARD',
            title: 'Circular & Deep Input Stack Protection',
            mechanism: 'Iterative WeakSet DFS in containsSentinel and ancestor cycle guards in MemoryAdapter.cloneValue & createEncoder prevent stack overflows.',
            target: 'adapters/shared.ts · adapters/memory.ts',
          },
          {
            tag: 'REDOS',
            title: 'ReDoS-Hardened YAML & Rules Parsing',
            mechanism: 'Replaces catastrophic-backtracking regexes with linear-time parsing and safe patterns in shorthand and Firestore Rules validation.',
            target: 'codegen/shorthand.ts · codegen/rules.ts',
          },
          {
            tag: 'IMMUTABILITY',
            title: 'Double Protected-Field Strip & mergeFields Guard',
            mechanism: 'Strips immutable/ignored fields before and after validation and prunes them from options.mergeFields so Admin, Web, and Memory match.',
            target: 'converters/pipeline.ts · converters/touched-validation.ts',
          },
          {
            tag: 'TX ISOLATION',
            title: 'Cross-Adapter Transaction Isolation',
            mechanism: 'Every document/collection reference in a transaction or batch must share the exact same FirestoreAdapter instance or TypeError is thrown.',
            target: 'core/transaction.ts',
          },
        ] as readonly HardeningItem[],
      },
);

const entrypoints = computed<readonly EntrypointItem[]>(() => [
  {
    path: '@blueheartsworkshop/typed-firestore-odm',
    env: props.locale === 'ko' ? 'Node · Browser · Edge' : 'Node · Browser · Edge',
    deps: '@standard-schema/spec',
    zeroDep: true,
    summary:
      props.locale === 'ko'
        ? '제로 의존성 코어, 타입, Standard Schema 헬퍼, 6-모드 컨버터, 어댑터 타입, MemoryAdapter'
        : 'Zero-SDK core, types, Standard Schema helpers, 6-mode converter, adapter types, and MemoryAdapter',
    exports: ['defineModel', 'createDatabase', 'ConverterPipeline', 'createMemoryAdapter', 'increment', 'serverTimestamp'],
  },
  {
    path: './admin',
    env: 'Node.js Server',
    deps: 'firebase-admin/firestore',
    summary:
      props.locale === 'ko'
        ? '서버용 Firebase Admin SDK 어댑터 (네이티브 create, 트랜잭션, 배치, getAll, count/aggregate)'
        : 'Server-side Firebase Admin SDK adapter (native create, transactions, batches, getAll, aggregates)',
    exports: ['createAdminAdapter'],
  },
  {
    path: './web',
    env: props.locale === 'ko' ? 'Browser · Web Client' : 'Browser · Web Client',
    deps: 'firebase/firestore',
    summary:
      props.locale === 'ko'
        ? '브라우저용 Firebase Web SDK v11+ 어댑터 (트랜잭션 create 에뮬레이션 및 쓰기 버퍼링)'
        : 'Browser Firebase Web SDK v11+ adapter (buffered transactional writes & atomic create emulation)',
    exports: ['createWebAdapter'],
  },
  {
    path: './memory',
    env: props.locale === 'ko' ? 'Tests · Local Dev · Edge' : 'Tests · Local Dev · Edge',
    deps: props.locale === 'ko' ? '없음 (루트에서도 export)' : 'None (also exported from root)',
    zeroDep: true,
    summary:
      props.locale === 'ko'
        ? 'SDK·에뮬레이터 없이 밀리초 단위로 실행되는 인메모리 어댑터 (낙관적 5회 재시도 트랜잭션)'
        : 'Zero-SDK in-process adapter for millisecond unit tests (optimistic 5-attempt transactions)',
    exports: ['createMemoryAdapter', 'MemoryTimestamp'],
  },
  {
    path: './yaml',
    env: props.locale === 'ko' ? 'Node · Browser (문자열 파싱)' : 'Node · Browser (string parse)',
    deps: 'yaml',
    summary:
      props.locale === 'ko'
        ? 'YAML-First 런타임 로더: YAML을 Standard Schema v1으로 직접 컴파일 (Zod/Valibot 불필요)'
        : 'YAML-First runtime loader: compiles YAML directly to Standard Schema v1 (no Zod/Valibot needed)',
    exports: ['defineDatabaseFromYaml', 'loadDatabaseFromFile', 'compileModelSchemas', 'seedDatabase'],
  },
  {
    path: './yaml/runtime',
    env: props.locale === 'ko' ? 'Node · Browser · Edge' : 'Node · Browser · Edge',
    deps: 'yaml',
    summary:
      props.locale === 'ko'
        ? 'YAML-First 순수 런타임: Node에서는 파일 파서, 브라우저에서는 문자열 파서 (node:fs 불필요)'
        : 'YAML-First pure runtime: Node file parser, browser string parser (no node:fs needed)',
    zeroDep: true,
    exports: ['loadModels', 'parseModelsYaml', 'compileModelSchemas'],
  },
  {
    path: './vite',
    env: props.locale === 'ko' ? 'Vite · Rollup · Edge' : 'Vite · Rollup · Edge',
    deps: 'vite',
    summary:
      props.locale === 'ko'
        ? '제로-의존성 Vite/Rollup 플러그인: --types-only Register로 odm.d.ts 선언 내보내기'
        : 'Zero-dependency Vite/Rollup plugin: exports odm.d.ts Register declarations with --types-only',
    zeroDep: true,
    exports: ['viteTypedFirestoreOdmPlugin'],
  },
  {
    path: './codegen',
    env: 'Node.js · CLI · Build',
    deps: 'yaml',
    summary:
      props.locale === 'ko'
        ? '5종 프로덕션 아티팩트 생성기 (TypeScript 모델, Security Rules, Indexes JSON, Fixtures, odm.d.ts Register)'
        : '5-artifact generator API (TypeScript models, Security Rules, Indexes JSON, Test Fixtures, odm.d.ts Register)',
    exports: ['generateFromYaml', 'generateRulesFromYaml', 'generateIndexesFromYaml', 'generateFixturesFromYaml', 'generateOdmRegister'],
  },
  {
    path: './zod',
    env: props.locale === 'ko' ? 'Node · Browser' : 'Node · Browser',
    deps: 'zod',
    summary:
      props.locale === 'ko'
        ? 'Firestore TimestampLike 호환성 등을 제공하는 선택적 Zod 헬퍼'
        : 'Optional Zod schema helpers such as Firestore TimestampLike validation',
    exports: ['timestampSchema'],
  },
]);

const activeModeSpec = computed(
  () => copy.value.pipelineModes.find(m => m.id === activeMode.value) ?? copy.value.pipelineModes[1]!,
);

function onTabKeydown(event: KeyboardEvent, index: number): void {
  const list = copy.value.tabs;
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
</script>

<template>
  <section class="arch-explorer" :aria-label="copy.title">
    <header class="arch-header">
      <span class="arch-eyebrow">{{ copy.eyebrow }}</span>
      <h2 class="arch-title">{{ copy.title }}</h2>
      <p class="arch-subtitle">{{ copy.subtitle }}</p>
    </header>

    <div class="arch-frame">
      <div class="arch-tablist" role="tablist" :aria-label="copy.tablistLabel">
        <button
          v-for="(tab, idx) in copy.tabs"
          :key="tab.id"
          :ref="el => { tabRefs[idx] = el as HTMLButtonElement | null; }"
          type="button"
          role="tab"
          class="arch-tab"
          :aria-selected="activeTab === tab.id"
          :tabindex="activeTab === tab.id ? 0 : -1"
          @click="activeTab = tab.id"
          @keydown="onTabKeydown($event, idx)"
        >
          <span>{{ tab.label }}</span>
          <span class="arch-tab-badge">{{ tab.badge }}</span>
        </button>
      </div>

      <!-- Tab 1: 7 Entrypoints -->
      <div v-if="activeTab === 'entrypoints'" class="arch-panel" role="tabpanel">
        <div class="ep-grid">
          <article
            v-for="ep in entrypoints"
            :key="ep.path"
            class="ep-card"
            :class="{ 'is-zero': ep.zeroDep }"
          >
            <div class="ep-top">
              <code class="ep-path">{{ ep.path }}</code>
              <span v-if="ep.zeroDep" class="ep-pill">{{ copy.zeroDepBadge }}</span>
            </div>
            <p class="ep-summary">{{ ep.summary }}</p>
            <dl class="ep-meta">
              <div>
                <dt>{{ copy.envLabel }}</dt>
                <dd>{{ ep.env }}</dd>
              </div>
              <div>
                <dt>{{ copy.depLabel }}</dt>
                <dd><code>{{ ep.deps }}</code></dd>
              </div>
            </dl>
            <div class="ep-exports">
              <span v-for="exp in ep.exports" :key="exp" class="ep-chip">{{ exp }}</span>
            </div>
          </article>
        </div>
      </div>

      <!-- Tab 2: Dual-Path YAML-First -->
      <div v-else-if="activeTab === 'dual-path'" class="arch-panel" role="tabpanel">
        <div class="dp-source">
          <span class="dp-source-dot" aria-hidden="true"></span>
          <div>
            <div class="dp-source-title">{{ copy.dualPath.sharedTitle }}</div>
            <p class="dp-source-desc">{{ copy.dualPath.sharedDesc }}</p>
          </div>
        </div>

        <div class="dp-grid">
          <article class="dp-card dp-runtime">
            <span class="dp-badge">{{ copy.dualPath.runtimeBadge }}</span>
            <h3 class="dp-title">{{ copy.dualPath.runtimeTitle }}</h3>
            <p class="dp-desc">{{ copy.dualPath.runtimeDesc }}</p>
            <ol class="dp-steps">
              <li v-for="step in copy.dualPath.runtimeSteps" :key="step">{{ step }}</li>
            </ol>
            <p class="dp-fit">{{ copy.dualPath.runtimeFit }}</p>
          </article>

          <article class="dp-card dp-codegen">
            <span class="dp-badge">{{ copy.dualPath.codegenBadge }}</span>
            <h3 class="dp-title">{{ copy.dualPath.codegenTitle }}</h3>
            <p class="dp-desc">{{ copy.dualPath.codegenDesc }}</p>
            <ol class="dp-steps">
              <li v-for="step in copy.dualPath.codegenSteps" :key="step">{{ step }}</li>
            </ol>
            <p class="dp-fit">{{ copy.dualPath.codegenFit }}</p>
          </article>
        </div>

        <div class="dp-source" style="margin-top: 24px; border-color: color-mix(in oklab, var(--vp-c-brand-1) 30%, var(--vp-c-border));">
          <span class="dp-source-dot" aria-hidden="true" style="background: var(--vp-c-brand-1)"></span>
          <div>
            <div class="dp-source-title">3-Path YAML-First Workflow</div>
            <p class="dp-source-desc">
              <strong>Path A:</strong> Node ./yaml runtime (pure, no node:fs)<br/>
              <strong>Path B:</strong> Vite ./vite plugin + ./yaml/runtime + --types-only Register<br/>
              <strong>Path C:</strong> Full ./codegen CLI (5-artifact generation)
            </p>
          </div>
        </div>
      </div>

      <!-- Tab 3: 6-Mode Converter Pipeline -->
      <div v-else-if="activeTab === 'pipeline'" class="arch-panel" role="tabpanel">
        <p class="pipe-lead">{{ copy.pipelineHeading }}</p>
        <div class="pipe-modes" role="group" :aria-label="copy.pipelineHeading">
          <button
            v-for="mode in copy.pipelineModes"
            :key="mode.id"
            type="button"
            class="pipe-mode-btn"
            :class="{ active: activeMode === mode.id }"
            :aria-pressed="activeMode === mode.id"
            @click="activeMode = mode.id"
          >
            <span class="pipe-mode-name">{{ mode.id }}</span>
            <span class="pipe-mode-badge">{{ mode.badge }}</span>
          </button>
        </div>

        <div class="pipe-detail">
          <div class="pipe-detail-head">
            <h3 class="pipe-detail-title">{{ activeModeSpec.title }}</h3>
            <div class="pipe-schema-pill">
              <span>{{ copy.pipelineSchemaLabel }}:</span>
              <code>{{ activeModeSpec.schemaUsed }}</code>
            </div>
          </div>

          <ol class="pipe-steps">
            <li v-for="(step, i) in activeModeSpec.steps" :key="step" class="pipe-step">
              <span class="pipe-step-num">{{ i + 1 }}</span>
              <span>{{ step }}</span>
            </li>
          </ol>

          <p class="pipe-note">{{ activeModeSpec.note }}</p>
        </div>
      </div>

      <!-- Tab 4: Security & Hardening Boundaries -->
      <div v-else class="arch-panel" role="tabpanel">
        <div class="hard-grid">
          <article v-for="item in copy.hardeningItems" :key="item.title" class="hard-card">
            <span class="hard-tag">{{ item.tag }}</span>
            <h3 class="hard-title">{{ item.title }}</h3>
            <p class="hard-mech">{{ item.mechanism }}</p>
            <code class="hard-target">{{ item.target }}</code>
          </article>
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
.arch-explorer {
  container-type: inline-size;
  margin: 28px 0 36px;
}

.arch-header {
  margin-bottom: 16px;
}

.arch-eyebrow {
  display: inline-block;
  font-family: var(--vp-font-family-mono);
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  color: var(--vp-c-brand-1);
}

.arch-title {
  margin: 6px 0 0 !important;
  padding: 0 !important;
  border: none !important;
  font-size: 1.35rem !important;
  font-weight: 800 !important;
  letter-spacing: -0.025em;
  color: var(--vp-c-text-1);
}

.arch-subtitle {
  margin: 6px 0 0 !important;
  font-size: 0.94rem;
  line-height: 1.55;
  color: var(--vp-c-text-2);
}

.arch-frame {
  border: 1px solid var(--vp-c-border);
  border-radius: 16px;
  background: var(--tf-surface-card, var(--vp-c-bg-soft));
  box-shadow: var(--tf-shadow-md);
  overflow: hidden;
}

.arch-tablist {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 0 12px;
  overflow-x: auto;
  border-bottom: 1px solid var(--vp-c-divider);
  background: var(--vp-c-bg-soft);
}

.arch-tab {
  position: relative;
  display: inline-flex;
  flex: none;
  align-items: center;
  gap: 7px;
  padding: 13px 12px;
  border: none;
  background: transparent;
  color: var(--vp-c-text-2);
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  transition: color 0.15s ease;
}

.arch-tab:hover {
  color: var(--vp-c-text-1);
}

.arch-tab[aria-selected='true'] {
  color: var(--vp-c-brand-1);
}

.arch-tab[aria-selected='true']::after {
  content: '';
  position: absolute;
  inset: auto 8px 0 8px;
  border-block-end: 2.5px solid var(--vp-c-brand-1);
}

.arch-tab-badge {
  padding: 1px 7px;
  border: 1px solid var(--vp-c-border);
  border-radius: 999px;
  background: var(--vp-c-bg);
  color: var(--vp-c-text-3);
  font-family: var(--vp-font-family-mono);
  font-size: 10.5px;
  font-weight: 600;
}

.arch-tab[aria-selected='true'] .arch-tab-badge {
  border-color: color-mix(in oklab, var(--vp-c-brand-1) 45%, transparent);
  background: var(--vp-c-brand-soft);
  color: var(--vp-c-brand-1);
}

.arch-panel {
  padding: 20px;
  background: var(--vp-c-bg);
}

/* Entrypoints grid */
.ep-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 12px;
}

@container (min-width: 640px) {
  .ep-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

.ep-card {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 15px 16px;
  border: 1px solid var(--vp-c-border);
  border-radius: 12px;
  background: var(--tf-surface-card, var(--vp-c-bg-soft));
  transition: border-color 0.15s ease;
}

.ep-card:hover {
  border-color: color-mix(in oklab, var(--vp-c-brand-1) 50%, var(--vp-c-border));
}

.ep-card.is-zero {
  border-color: color-mix(in oklab, var(--vp-c-brand-1) 35%, var(--vp-c-border));
  background: color-mix(in oklab, var(--vp-c-brand-soft) 40%, var(--tf-surface-card, var(--vp-c-bg)));
}

.ep-top {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.ep-path {
  font-family: var(--vp-font-family-mono);
  font-size: 12.5px !important;
  font-weight: 700;
  color: var(--vp-c-brand-1) !important;
  background: transparent !important;
  border: none !important;
  padding: 0 !important;
  word-break: break-all;
}

.ep-pill {
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--vp-c-brand-soft);
  color: var(--vp-c-brand-1);
  font-family: var(--vp-font-family-mono);
  font-size: 10.5px;
  font-weight: 700;
}

.ep-summary {
  margin: 0 !important;
  font-size: 13px;
  line-height: 1.5;
  color: var(--vp-c-text-2);
}

.ep-meta {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
  margin: 0;
  padding: 8px 10px;
  border-radius: 8px;
  background: var(--vp-c-bg-soft);
  font-size: 11.5px;
}

.ep-meta dt {
  color: var(--vp-c-text-3);
  font-weight: 600;
  margin-bottom: 2px;
}

.ep-meta dd {
  margin: 0;
  color: var(--vp-c-text-1);
  font-weight: 500;
}

.ep-exports {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.ep-chip {
  padding: 2px 7px;
  border: 1px solid var(--vp-c-divider);
  border-radius: 6px;
  background: var(--vp-c-bg);
  color: var(--vp-c-text-2);
  font-family: var(--vp-font-family-mono);
  font-size: 11px;
}

/* Dual-Path */
.dp-source {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  padding: 14px 16px;
  margin-bottom: 14px;
  border: 1px solid color-mix(in oklab, var(--vp-c-brand-1) 40%, var(--vp-c-border));
  border-radius: 12px;
  background: var(--vp-c-brand-soft);
}

.dp-source-dot {
  width: 10px;
  height: 10px;
  margin-top: 6px;
  flex: none;
  border-radius: 999px;
  background: var(--vp-c-brand-1);
}

.dp-source-title {
  font-family: var(--vp-font-family-mono);
  font-size: 13px;
  font-weight: 700;
  color: var(--vp-c-text-1);
}

.dp-source-desc {
  margin: 4px 0 0 !important;
  font-size: 13px;
  line-height: 1.5;
  color: var(--vp-c-text-2);
}

.dp-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 14px;
}

@container (min-width: 680px) {
  .dp-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

.dp-card {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 16px 18px;
  border: 1px solid var(--vp-c-border);
  border-radius: 12px;
  background: var(--tf-surface-card, var(--vp-c-bg-soft));
}

.dp-badge {
  align-self: flex-start;
  padding: 2px 9px;
  border-radius: 999px;
  background: var(--vp-c-brand-soft);
  color: var(--vp-c-brand-1);
  font-family: var(--vp-font-family-mono);
  font-size: 10.5px;
  font-weight: 700;
  letter-spacing: 0.04em;
}

.dp-title {
  margin: 0 !important;
  padding: 0 !important;
  border: none !important;
  font-size: 1rem !important;
  font-weight: 750 !important;
  color: var(--vp-c-text-1);
}

.dp-desc {
  margin: 0 !important;
  font-size: 13px;
  line-height: 1.5;
  color: var(--vp-c-text-2);
}

.dp-steps {
  margin: 0 !important;
  padding-left: 18px !important;
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-size: 12.8px;
  line-height: 1.5;
  color: var(--vp-c-text-1);
}

.dp-fit {
  margin: auto 0 0 !important;
  padding-top: 10px;
  border-top: 1px solid var(--vp-c-divider);
  font-size: 12px;
  line-height: 1.45;
  color: var(--vp-c-text-3);
}

/* 6-Mode Pipeline */
.pipe-lead {
  margin: 0 0 12px !important;
  font-size: 13px;
  color: var(--vp-c-text-2);
}

.pipe-modes {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
  margin-bottom: 16px;
}

@container (min-width: 620px) {
  .pipe-modes {
    grid-template-columns: repeat(6, minmax(0, 1fr));
  }
}

.pipe-mode-btn {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 3px;
  padding: 10px 11px;
  border: 1px solid var(--vp-c-border);
  border-radius: 10px;
  background: var(--vp-c-bg-soft);
  color: var(--vp-c-text-2);
  cursor: pointer;
  transition: border-color 0.15s ease, background-color 0.15s ease, color 0.15s ease;
}

.pipe-mode-btn:hover {
  border-color: var(--vp-c-brand-2);
  color: var(--vp-c-text-1);
}

.pipe-mode-btn.active {
  border-color: var(--vp-c-brand-1);
  background: var(--vp-c-brand-soft);
  color: var(--vp-c-brand-1);
}

.pipe-mode-name {
  font-family: var(--vp-font-family-mono);
  font-size: 13px;
  font-weight: 700;
}

.pipe-mode-badge {
  font-family: var(--vp-font-family-mono);
  font-size: 9.5px;
  font-weight: 600;
  opacity: 0.85;
}

.pipe-detail {
  padding: 16px 18px;
  border: 1px solid var(--vp-c-border);
  border-radius: 12px;
  background: var(--tf-surface-card, var(--vp-c-bg-soft));
}

.pipe-detail-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-bottom: 14px;
}

.pipe-detail-title {
  margin: 0 !important;
  padding: 0 !important;
  border: none !important;
  font-size: 1rem !important;
  font-weight: 750 !important;
  color: var(--vp-c-text-1);
}

.pipe-schema-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 3px 10px;
  border-radius: 999px;
  background: var(--vp-c-bg-soft);
  border: 1px solid var(--vp-c-border);
  font-size: 11.5px;
  color: var(--vp-c-text-2);
}

.pipe-steps {
  list-style: none !important;
  margin: 0 !important;
  padding: 0 !important;
  display: flex;
  flex-direction: column;
  gap: 9px;
}

.pipe-step {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  font-size: 13.2px;
  line-height: 1.5;
  color: var(--vp-c-text-1);
}

.pipe-step-num {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  flex: none;
  border-radius: 999px;
  background: var(--vp-c-brand-soft);
  color: var(--vp-c-brand-1);
  font-family: var(--vp-font-family-mono);
  font-size: 11.5px;
  font-weight: 700;
}

.pipe-note {
  margin: 14px 0 0 !important;
  padding-top: 12px;
  border-top: 1px solid var(--vp-c-divider);
  font-size: 12.5px;
  line-height: 1.55;
  color: var(--vp-c-text-2);
}

/* Hardening grid */
.hard-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 12px;
}

@container (min-width: 640px) {
  .hard-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

.hard-card {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 15px 16px;
  border: 1px solid var(--vp-c-border);
  border-radius: 12px;
  background: var(--tf-surface-card, var(--vp-c-bg-soft));
}

.hard-tag {
  align-self: flex-start;
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--vp-c-brand-soft);
  color: var(--vp-c-brand-1);
  font-family: var(--vp-font-family-mono);
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 0.05em;
}

.hard-title {
  margin: 0 !important;
  padding: 0 !important;
  border: none !important;
  font-size: 0.96rem !important;
  font-weight: 700 !important;
  color: var(--vp-c-text-1);
}

.hard-mech {
  margin: 0 !important;
  font-size: 12.8px;
  line-height: 1.55;
  color: var(--vp-c-text-2);
}

.hard-target {
  margin-top: auto;
  align-self: flex-start;
  font-size: 11px !important;
  color: var(--vp-c-text-3) !important;
}
</style>
