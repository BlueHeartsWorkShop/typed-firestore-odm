<script setup lang="ts">
import { computed } from 'vue';

type Locale = 'en' | 'ko';
type DiagramVariant = 'overview' | 'layers' | 'dual-path' | 'read-flow' | 'write-flow' | 'archive-flow';

const props = withDefaults(
  defineProps<{
    variant: DiagramVariant;
    locale?: Locale;
  }>(),
  { locale: 'en' },
);

const isKo = computed(() => props.locale === 'ko');
</script>

<template>
  <figure class="ad-root" :class="`ad-${variant}`">
    <!-- ================================================================
         1. OVERVIEW DIAGRAM
         ================================================================ -->
    <template v-if="variant === 'overview'">
      <div class="ad-card ad-overview-card">
        <div class="ad-hero-bar">
          <div class="ad-hero-top">
            <span class="ad-pill-amber">ARCHITECTURE · v0.5.0</span>
            <span class="ad-mono-muted">@blueheartsworkshop/typed-firestore-odm</span>
          </div>
          <div class="ad-hero-title">
            {{ isKo ? '시스템 아키텍처 및 격리 경계' : 'System Architecture & Isolation Boundaries' }}
          </div>
          <div class="ad-hero-sub">
            {{
              isKo
                ? 'YAML-First 이중 경로, 제로 의존성 코어, 6-모드 컨버터 파이프라인, 단일 어댑터 계약'
                : 'YAML-First dual path, zero-SDK core, 6-mode converter pipeline, and one pluggable adapter contract'
            }}
          </div>
        </div>

        <div class="ad-stack">
          <!-- Layer 01 -->
          <div class="ad-band">
            <div class="ad-band-aside">
              <span class="ad-num ad-num-amber">01</span>
              <div class="ad-band-title">{{ isKo ? '모델 선언 · 스키마' : 'Authoring & Schema' }}</div>
              <div class="ad-band-sub">./yaml · ./codegen</div>
            </div>
            <div class="ad-band-grid ad-cols-3">
              <div class="ad-node">
                <div class="ad-node-title ad-mono">defineModel()</div>
                <div class="ad-node-desc">{{ isKo ? 'TypeScript 직접 모델 정의' : 'Direct TypeScript API' }}</div>
                <span class="ad-chip ad-chip-amber">Zod v4 · Valibot · ArkType</span>
              </div>
              <div class="ad-node ad-node-amber">
                <div class="ad-node-title ad-mono">./yaml {{ isKo ? '런타임 로더' : 'Runtime' }}</div>
                <div class="ad-node-desc">{{ isKo ? '코드젠 없이 YAML → Schema v1' : 'Zero-codegen YAML → Schema v1' }}</div>
                <span class="ad-chip ad-chip-amber">ref() · $param · hooks · seeds</span>
              </div>
              <div class="ad-node">
                <div class="ad-node-title ad-mono">./codegen &amp; CLI</div>
                <div class="ad-node-desc">{{ isKo ? '정적 4종 아티팩트 컴파일러' : 'Static 4-artifact compiler' }}</div>
                <span class="ad-chip">TS · Rules · Indexes · Fixtures</span>
              </div>
            </div>
          </div>

          <div class="ad-connector" aria-hidden="true">
            <svg viewBox="0 0 24 20" width="24" height="20">
              <path d="M12 0v15m0 0l-5-5m5 5l5-5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />
            </svg>
          </div>

          <!-- Layer 02 -->
          <div class="ad-band">
            <div class="ad-band-aside">
              <span class="ad-num ad-num-blue">02</span>
              <div class="ad-band-title">{{ isKo ? '제로 의존성 코어' : 'Zero-Dep Core' }}</div>
              <div class="ad-band-sub">src/core · converters</div>
            </div>
            <div class="ad-band-body">
              <div class="ad-band-grid ad-cols-4">
                <div class="ad-mini-node"><span class="ad-dot-amber"></span>Database / Model</div>
                <div class="ad-mini-node"><span class="ad-dot-amber"></span>Collection / Doc</div>
                <div class="ad-mini-node"><span class="ad-dot-amber"></span>TypedQuery</div>
                <div class="ad-mini-node"><span class="ad-dot-amber"></span>CollectionGroup</div>
              </div>
              <div class="ad-band-grid ad-cols-3" style="margin-top: 8px;">
                <div class="ad-node">
                  <div class="ad-node-title ad-mono">{{ isKo ? 'Tx / Batch / Bulk 엔진' : 'Tx / Batch / Bulk Engine' }}</div>
                  <div class="ad-node-desc">{{ isKo ? '500-op 자동 청킹 & 동시성 제어' : '500-op auto-chunking & concurrency' }}</div>
                </div>
                <div class="ad-node">
                  <div class="ad-node-title ad-mono">Archive &amp; SoftDelete</div>
                  <div class="ad-node-desc">{{ isKo ? '원자적 이동 · active/trashed' : 'Atomic move · active/trashed' }}</div>
                </div>
                <div class="ad-node ad-node-blue">
                  <div class="ad-node-title ad-mono">ConverterPipeline (6 modes)</div>
                  <div class="ad-node-desc ad-mono">raw · get · create · set · update · archive</div>
                </div>
              </div>
              <div class="ad-invariant-bar">
                {{
                  isKo
                    ? 'Standard Schema v1 · Touched-Path 부분 검증 · 읽기 마이그레이션 · 경로·프로토타입 보안 하드닝'
                    : 'Standard Schema v1 · Touched-Path Validation · Read Migrations · Path & Prototype Hardening'
                }}
              </div>
            </div>
          </div>

          <div class="ad-connector" aria-hidden="true">
            <svg viewBox="0 0 24 20" width="24" height="20">
              <path d="M12 0v15m0 0l-5-5m5 5l5-5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />
            </svg>
          </div>

          <!-- Layer 03 -->
          <div class="ad-band">
            <div class="ad-band-aside">
              <span class="ad-num ad-num-violet">03</span>
              <div class="ad-band-title">{{ isKo ? '어댑터 계약' : 'Adapter Contract' }}</div>
              <div class="ad-band-sub">FirestoreAdapter</div>
            </div>
            <div class="ad-band-body">
              <div class="ad-contract-bar">
                <span class="ad-mono" style="font-weight: 700;">FirestoreAdapter</span>
                <span>·</span>
                <span>{{ isKo ? 'ODM sentinel 및 쿼리 명세를 네이티브 SDK 호출로 변환' : 'translates ODM sentinels & query specs to native SDK calls' }}</span>
              </div>
              <div class="ad-band-grid ad-cols-3" style="margin-top: 8px;">
                <div class="ad-node ad-node-amber">
                  <div class="ad-node-title">{{ isKo ? 'Admin 어댑터' : 'Admin Adapter' }} <code class="ad-inline-tag">./admin</code></div>
                  <div class="ad-node-mono">firebase-admin/firestore</div>
                  <div class="ad-node-desc">{{ isKo ? 'Node.js · 네이티브 create · getAll' : 'Node.js · native create & getAll' }}</div>
                </div>
                <div class="ad-node ad-node-blue">
                  <div class="ad-node-title">{{ isKo ? 'Web 어댑터' : 'Web Adapter' }} <code class="ad-inline-tag">./web</code></div>
                  <div class="ad-node-mono">firebase/firestore</div>
                  <div class="ad-node-desc">{{ isKo ? 'Browser · 트랜잭션 create 에뮬레이션' : 'Browser · tx-emulated create' }}</div>
                </div>
                <div class="ad-node ad-node-emerald">
                  <div class="ad-node-title">{{ isKo ? 'Memory 어댑터' : 'Memory Adapter' }} <code class="ad-inline-tag">./memory</code></div>
                  <div class="ad-node-mono">in-process Map</div>
                  <div class="ad-node-desc">{{ isKo ? 'Zero SDK · 낙관적 5회 재시도 Tx' : 'Zero SDK · optimistic 5-try tx' }}</div>
                </div>
              </div>
            </div>
          </div>

          <div class="ad-footer-strip">
            <strong class="ad-accent-text">{{ isKo ? '7개 격리 엔트리포인트' : '7 Isolated Entrypoints' }}</strong>
            <span>·</span>
            <span>{{ isKo ? '코어는 @standard-schema/spec 단독 의존' : 'Core imports @standard-schema/spec only' }}</span>
            <span>·</span>
            <span>{{ isKo ? 'ESM/CJS 듀얼 · Admin/Web/Memory 완전 동등성' : 'Dual ESM/CJS · Full Admin/Web/Memory parity' }}</span>
          </div>
        </div>
      </div>
    </template>

    <!-- ================================================================
         2. LAYERED DEPENDENCY GRAPH
         ================================================================ -->
    <template v-else-if="variant === 'layers'">
      <div class="ad-card">
        <div class="ad-card-head">
          <span class="ad-head-tag">DEPENDENCY GRAPH</span>
          <span class="ad-head-title">{{ isKo ? '단방향 계층 의존성 (순환 참조 0개)' : 'Strictly Downward Dependency Flow (Zero Circular Imports)' }}</span>
        </div>

        <div class="ad-layers-flow">
          <div class="ad-layer-row">
            <div class="ad-layer-badge ad-badge-amber">01</div>
            <div class="ad-layer-content">
              <div class="ad-layer-name">{{ isKo ? '모델 선언 및 스키마 계층' : 'Authoring & Schema Layer' }}</div>
              <div class="ad-pill-row">
                <span class="ad-box ad-box-amber"><code>defineModel()</code> + Standard Schema v1</span>
                <span class="ad-box ad-box-amber"><code>./yaml</code> {{ isKo ? '런타임 로더' : 'Runtime Loader' }}</span>
                <span class="ad-box"><code>./codegen</code> + CLI <small>(TS · Rules · Indexes · Fixtures)</small></span>
              </div>
            </div>
          </div>

          <div class="ad-down-arrow" aria-hidden="true">
            <span>{{ isKo ? '모델 정의 · 스키마 전달 (런타임 / 정적 생성)' : 'Model definitions & schemas (runtime or generated)' }}</span>
          </div>

          <div class="ad-layer-row">
            <div class="ad-layer-badge ad-badge-blue">02</div>
            <div class="ad-layer-content">
              <div class="ad-layer-name">{{ isKo ? '제로 의존성 코어 (src/core)' : 'Zero-Dependency Core (src/core)' }}</div>
              <div class="ad-pill-row">
                <span class="ad-box ad-box-blue">Database → Collection / Document</span>
                <span class="ad-box ad-box-blue">CollectionGroup → TypedQuery</span>
                <span class="ad-box ad-box-blue">ArchiveCollection</span>
                <span class="ad-box ad-box-blue">Bulk (500-op) → TypedTransaction / TypedBatch</span>
              </div>
            </div>
          </div>

          <div class="ad-split-arrows" aria-hidden="true">
            <span>↙ {{ isKo ? '데이터 변환·검증 위임' : 'Delegates conversion & validation' }}</span>
            <span>{{ isKo ? '타입 전용 계약 (src/adapters/types.ts)' : 'Type-only contract (src/adapters/types.ts)' }} ↘</span>
          </div>

          <div class="ad-two-col">
            <div class="ad-subpanel ad-subpanel-blue">
              <div class="ad-subpanel-head">
                <span class="ad-layer-badge ad-badge-blue">03</span>
                <span>{{ isKo ? '6-모드 컨버터 & 스키마 (src/converters, src/schema)' : '6-Mode Converter & Schema (src/converters, src/schema)' }}</span>
              </div>
              <ul class="ad-clean-list">
                <li><code>ConverterPipeline</code> — raw · get · create · set · update · archive</li>
                <li>{{ isKo ? '선언형 읽기 마이그레이션 & SoftDelete' : 'Declarative Read Migrations & SoftDelete' }}</li>
                <li>{{ isKo ? 'Touched-Path 검증 & 불변 필드 가드' : 'Touched-Path Validation & Immutable Field Guards' }}</li>
                <li><code>Standard Schema v1</code> — {{ isKo ? '동기/비동기 경계 검증' : 'Sync/Async boundary validation' }}</li>
              </ul>
            </div>

            <div class="ad-subpanel ad-subpanel-violet">
              <div class="ad-subpanel-head">
                <span class="ad-layer-badge ad-badge-violet">04</span>
                <span>{{ isKo ? '어댑터 계약 & 백엔드 (src/adapters)' : 'Adapter Contract & Backends (src/adapters)' }}</span>
              </div>
              <ul class="ad-clean-list">
                <li><code>FirestoreAdapter</code> — {{ isKo ? '단일 I/O 인터페이스 + Sentinel 인코더' : 'Single I/O contract + Sentinel encoder' }}</li>
                <li><code>./admin</code> → <code>firebase-admin/firestore</code></li>
                <li><code>./web</code> → <code>firebase/firestore</code></li>
                <li><code>./memory</code> → {{ isKo ? '인프로세스 Map (Zero SDK)' : 'In-process Map (Zero SDK)' }}</li>
              </ul>
            </div>
          </div>
        </div>
      </div>
    </template>

    <!-- ================================================================
         3. DUAL-PATH YAML-FIRST (v0.5.0)
         ================================================================ -->
    <template v-else-if="variant === 'dual-path'">
      <div class="ad-card">
        <div class="ad-card-head">
          <span class="ad-head-tag">v0.5.0 DUAL PATH</span>
          <span class="ad-head-title">{{ isKo ? '단일 YAML 소스에서 두 가지 실행 경로로 분기' : 'One Declarative YAML Source, Two Execution Paths' }}</span>
        </div>

        <div class="ad-dp-layout">
          <!-- Shared Input -->
          <div class="ad-dp-spine">
            <div class="ad-node ad-node-amber">
              <span class="ad-chip ad-chip-amber">SINGLE SOURCE</span>
              <div class="ad-node-title ad-mono" style="margin-top: 6px;">models.yaml / odm.config.yaml</div>
              <div class="ad-node-desc">fields · ref(target) · $param scopes · hooks · rules · indexes · seeds</div>
            </div>
            <div class="ad-connector" aria-hidden="true">
              <svg viewBox="0 0 24 20" width="20" height="18">
                <path d="M12 0v15m0 0l-5-5m5 5l5-5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />
              </svg>
            </div>
            <div class="ad-node">
              <span class="ad-chip">SHARED COMPILER CORE</span>
              <div class="ad-node-title" style="margin-top: 6px;">{{ isKo ? '공유 로더 · 파서 · 교차 검증기' : 'Shared Loader, Parser & Cross-Validator' }}</div>
              <div class="ad-node-desc ad-mono">loader.ts · shorthand.ts · yaml-validator.ts</div>
            </div>
          </div>

          <!-- Two Branches -->
          <div class="ad-dp-branches">
            <div class="ad-subpanel ad-subpanel-amber">
              <div class="ad-subpanel-head">
                <span class="ad-pill-amber-soft">PATH A · RUNTIME (./yaml)</span>
              </div>
              <div class="ad-step-chain">
                <div class="ad-step-box"><code>compileModelSchemas()</code><span>→ Standard Schema v1 ({{ isKo ? 'Zod 불필요' : 'No Zod' }})</span></div>
                <div class="ad-step-arrow">↓</div>
                <div class="ad-step-box"><code>defineDatabaseFromYaml()</code><span>+ HookRegistry / TransformRegistry</span></div>
                <div class="ad-step-arrow">↓</div>
                <div class="ad-step-box"><code>seedDatabase()</code><span>Memory / Emulator / Live Firestore</span></div>
              </div>
            </div>

            <div class="ad-subpanel ad-subpanel-blue">
              <div class="ad-subpanel-head">
                <span class="ad-pill-blue-soft">PATH B · STATIC CLI (./codegen)</span>
              </div>
              <div class="ad-artifact-grid">
                <div class="ad-artifact-item">
                  <code>models.gen.ts</code>
                  <span>Zod v4 / Valibot + defineModel</span>
                </div>
                <div class="ad-artifact-item">
                  <code>firestore.rules</code>
                  <span>{{ isKo ? '필드·접근 제어 보안 규칙' : 'Field & Access Security Rules' }}</span>
                </div>
                <div class="ad-artifact-item">
                  <code>firestore.indexes.json</code>
                  <span>{{ isKo ? '복합 색인 · 예외 · TTL' : 'Composite · Exemptions · TTL' }}</span>
                </div>
                <div class="ad-artifact-item">
                  <code>fixtures.gen.ts</code>
                  <span>{{ isKo ? '결정론적 테스트 팩토리' : 'Deterministic Test Factories' }}</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </template>

    <!-- ================================================================
         4. READ DATA FLOW (raw vs get)
         ================================================================ -->
    <template v-else-if="variant === 'read-flow'">
      <div class="ad-card">
        <div class="ad-card-head">
          <span class="ad-head-tag">READ PIPELINE</span>
          <span class="ad-head-title">{{ isKo ? '읽기 데이터 흐름: getRaw() vs get() / TypedQuery' : 'Read Data Flow: getRaw() vs get() / TypedQuery' }}</span>
        </div>

        <div class="ad-flow-top">
          <span class="ad-flow-pill">App</span>
          <span class="ad-flow-sep">→</span>
          <span class="ad-flow-pill ad-flow-pill-amber">Document / TypedQuery</span>
          <span class="ad-flow-sep">→</span>
          <span class="ad-flow-pill ad-flow-pill-violet">FirestoreAdapter</span>
          <span class="ad-flow-sep">→</span>
          <span class="ad-flow-pill">DocumentSnapshotLike</span>
        </div>

        <div class="ad-two-col" style="margin-top: 14px;">
          <div class="ad-subpanel">
            <div class="ad-subpanel-head">
              <span class="ad-chip">MODE: raw</span>
              <strong><code>getRaw()</code> — {{ isKo ? '무가공 패스트패스' : 'Unprocessed Fast Path' }}</strong>
            </div>
            <div class="ad-step-chain">
              <div class="ad-step-box"><code>fromFirestoreRaw(data)</code></div>
              <div class="ad-step-arrow">↓</div>
              <div class="ad-step-box">{{ isKo ? '저장된 원본 그대로 반환 (id 주입·마이그레이션·필터·검증 생략)' : 'Returns stored data unchanged (no id, no migrations, no filters, no validation)' }}</div>
            </div>
          </div>

          <div class="ad-subpanel ad-subpanel-amber">
            <div class="ad-subpanel-head">
              <span class="ad-chip ad-chip-amber">MODE: get</span>
              <strong><code>get() / query</code> — {{ isKo ? '정규화·검증 경로' : 'Normalized & Validated Path' }}</strong>
            </div>
            <div class="ad-step-chain">
              <div class="ad-step-box">1. {{ isKo ? 'id 주입 (injectId !== false) & ReadContext 생성' : 'Inject id (unless injectId: false) & build ReadContext' }}</div>
              <div class="ad-step-arrow">↓</div>
              <div class="ad-step-box">2. {{ isKo ? '선언형 마이그레이션 순차 적용 (schemaVersion)' : 'Apply declarative migrations in order (schemaVersion)' }}</div>
              <div class="ad-step-arrow">↓</div>
              <div class="ad-step-box">3. <code>readFilters → transforms.read → hooks.afterRead</code></div>
              <div class="ad-step-arrow">↓</div>
              <div class="ad-step-box">4. {{ isKo ? 'Standard Schema v1 검증 (schemas.get ?? schemas.base)' : 'Validate via Standard Schema v1 (schemas.get ?? schemas.base)' }}</div>
            </div>
          </div>
        </div>
      </div>
    </template>

    <!-- ================================================================
         5. WRITE DATA FLOW (create / set / update)
         ================================================================ -->
    <template v-else-if="variant === 'write-flow'">
      <div class="ad-card">
        <div class="ad-card-head">
          <span class="ad-head-tag">WRITE PIPELINE</span>
          <span class="ad-head-title">{{ isKo ? '쓰기 데이터 흐름: create · set · update / merge' : 'Write Data Flow: create · set · update / merge' }}</span>
        </div>

        <div class="ad-write-lanes">
          <div class="ad-lane">
            <div class="ad-lane-tag ad-lane-amber">create()</div>
            <div class="ad-lane-steps">
              <span>{{ isKo ? 'id 제거' : 'Strip id' }}</span>
              <i>→</i>
              <span>beforeCreate · writeFilters · transforms</span>
              <i>→</i>
              <span>{{ isKo ? '검증 (create ?? set ?? base)' : 'Validate (create ?? set ?? base)' }}</span>
              <i>→</i>
              <span>+ createdAt · updatedAt · parentalId</span>
            </div>
          </div>

          <div class="ad-lane">
            <div class="ad-lane-tag ad-lane-blue">set()</div>
            <div class="ad-lane-steps">
              <span>{{ isKo ? '1차 보호 필드 제거' : '1st protected strip' }}</span>
              <i>→</i>
              <span>beforeSet · writeFilters · transforms</span>
              <i>→</i>
              <span>{{ isKo ? '검증 → 2차 보호 필드 제거' : 'Validate → 2nd strip' }}</span>
              <i>→</i>
              <span>+ updatedAt</span>
            </div>
          </div>

          <div class="ad-lane">
            <div class="ad-lane-tag ad-lane-violet">update() / merge</div>
            <div class="ad-lane-steps">
              <span>assertNoPathConflicts() + {{ isKo ? '불변 정책' : 'immutable guard' }}</span>
              <i>→</i>
              <span>beforeUpdate · writeFilters · transforms</span>
              <i>→</i>
              <span>{{ isKo ? 'touched-path 검증 + mergeFields 필터링' : 'Touched-path check + filter mergeFields' }}</span>
              <i>→</i>
              <span>+ updatedAt</span>
            </div>
          </div>
        </div>

        <div class="ad-converge-bar">
          <span class="ad-converge-step">{{ isKo ? 'Adapter가 ODM Sentinel 인코딩 (반복형 WeakSet DFS)' : 'Adapter encodes ODM sentinels (iterative WeakSet DFS)' }}</span>
          <span class="ad-flow-sep">→</span>
          <span class="ad-converge-db">Firestore / Memory</span>
        </div>
      </div>
    </template>

    <!-- ================================================================
         6. ARCHIVE & RESTORE TRANSACTIONAL FLOW
         ================================================================ -->
    <template v-else-if="variant === 'archive-flow'">
      <div class="ad-card">
        <div class="ad-card-head">
          <span class="ad-head-tag">ATOMIC TRANSACTION</span>
          <span class="ad-head-title">{{ isKo ? '아카이브 및 복원 트랜잭션 흐름' : 'Transactional Archive & Restore Flow' }}</span>
        </div>

        <div class="ad-two-col">
          <div class="ad-subpanel ad-subpanel-amber">
            <div class="ad-subpanel-head">
              <span class="ad-chip ad-chip-amber">ARCHIVE</span>
              <strong><code>doc.archive()</code></strong>
            </div>
            <ol class="ad-tx-steps">
              <li><strong>GET</strong> <code>sourcePath</code> — {{ isKo ? '문서 없으면 DocumentNotFoundError' : 'throws DocumentNotFoundError if missing' }}</li>
              <li><strong>CREATE</strong> <code>archivePath</code> — <code>+ archivedAt, + updatedAt</code> ({{ isKo ? '이미 존재 시 원자적 롤백' : 'atomic rollback if exists' }})</li>
              <li><strong>DELETE</strong> <code>sourcePath</code> — {{ isKo ? '보관 완료 후 원본 삭제' : 'delete source after archive succeeds' }}</li>
            </ol>
          </div>

          <div class="ad-subpanel ad-subpanel-emerald">
            <div class="ad-subpanel-head">
              <span class="ad-chip ad-chip-emerald">RESTORE</span>
              <strong><code>archive.restore(id, target)</code></strong>
            </div>
            <ol class="ad-tx-steps">
              <li><strong>GET</strong> <code>archivePath</code> — {{ isKo ? '선택적 migrate / validate 옵션 적용' : 'optional migrate / validate options' }}</li>
              <li><strong>CREATE</strong> <code>targetPath</code> — <code>- archivedAt, + updatedAt</code> ({{ isKo ? '충돌 시 원자적 롤백' : 'atomic rollback on conflict' }})</li>
              <li><strong>DELETE</strong> <code>archivePath</code> — {{ isKo ? '복원 완료 후 아카이브 삭제' : 'delete archive after restore succeeds' }}</li>
            </ol>
          </div>
        </div>
      </div>
    </template>
  </figure>
</template>

<style scoped>
.ad-root {
  container-type: inline-size;
  margin: 22px 0 28px;
}

.ad-card {
  border: 1px solid var(--vp-c-border);
  border-radius: 16px;
  background: var(--tf-surface-card, var(--vp-c-bg-soft));
  box-shadow: var(--tf-shadow-md);
  overflow: hidden;
}

/* Overview Hero Bar */
.ad-hero-bar {
  padding: 20px 22px;
  background: linear-gradient(135deg, #0f172a 0%, #1e293b 100%);
  border-bottom: 1px solid color-mix(in oklab, #f59e0b 32%, #334155);
  color: #f8fafc;
}

.ad-hero-top {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 10px;
}

.ad-pill-amber {
  padding: 3px 10px;
  border-radius: 999px;
  background: linear-gradient(90deg, #f59e0b 0%, #ea580c 100%);
  color: #09090b;
  font-family: var(--vp-font-family-mono);
  font-size: 10.5px;
  font-weight: 800;
  letter-spacing: 0.08em;
}

.ad-mono-muted {
  font-family: var(--vp-font-family-mono);
  font-size: 11px;
  color: #94a3b8;
}

.ad-hero-title {
  font-size: clamp(1.18rem, 1rem + 0.8vw, 1.48rem);
  font-weight: 800;
  letter-spacing: -0.025em;
  line-height: 1.25;
  color: #f8fafc;
}

.ad-hero-sub {
  margin-top: 5px;
  font-size: 12.8px;
  color: #cbd5e1;
  line-height: 1.5;
}

.ad-stack {
  padding: 16px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.ad-band {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 12px;
  padding: 14px;
  border: 1px solid var(--vp-c-divider);
  border-radius: 12px;
  background: var(--vp-c-bg-soft);
}

@container (min-width: 720px) {
  .ad-band {
    grid-template-columns: 152px minmax(0, 1fr);
    align-items: start;
  }
}

.ad-band-aside {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.ad-num {
  align-self: flex-start;
  padding: 2px 8px;
  border-radius: 999px;
  font-family: var(--vp-font-family-mono);
  font-size: 10.5px;
  font-weight: 700;
}

.ad-num-amber {
  background: var(--vp-c-brand-soft);
  color: var(--vp-c-brand-1);
}

.ad-num-blue {
  background: color-mix(in oklab, #3b82f6 16%, transparent);
  color: #2563eb;
}

.ad-num-violet {
  background: color-mix(in oklab, #8b5cf6 16%, transparent);
  color: #7c3aed;
}

:global(.dark) .ad-num-blue {
  color: #60a5fa;
}

:global(.dark) .ad-num-violet {
  color: #a78bfa;
}

.ad-band-title {
  margin-top: 2px;
  font-size: 13px;
  font-weight: 750;
  color: var(--vp-c-text-1);
}

.ad-band-sub {
  font-family: var(--vp-font-family-mono);
  font-size: 10.5px;
  color: var(--vp-c-text-3);
}

.ad-band-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 8px;
}

@container (min-width: 580px) {
  .ad-cols-3 {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
  .ad-cols-4 {
    grid-template-columns: repeat(4, minmax(0, 1fr));
  }
}

.ad-node {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 11px 12px;
  border: 1px solid var(--vp-c-border);
  border-radius: 10px;
  background: var(--vp-c-bg);
}

.ad-node-amber {
  border-color: color-mix(in oklab, var(--vp-c-brand-1) 45%, var(--vp-c-border));
  background: color-mix(in oklab, var(--vp-c-brand-soft) 55%, var(--vp-c-bg));
}

.ad-node-blue {
  border-color: color-mix(in oklab, #3b82f6 42%, var(--vp-c-border));
  background: color-mix(in oklab, #3b82f6 9%, var(--vp-c-bg));
}

.ad-node-emerald {
  border-color: color-mix(in oklab, #10b981 42%, var(--vp-c-border));
  background: color-mix(in oklab, #10b981 9%, var(--vp-c-bg));
}

.ad-node-title {
  font-size: 12.5px;
  font-weight: 700;
  color: var(--vp-c-text-1);
}

.ad-node-mono {
  font-family: var(--vp-font-family-mono);
  font-size: 11px;
  font-weight: 650;
  color: var(--vp-c-brand-1);
}

.ad-node-desc {
  font-size: 11.2px;
  line-height: 1.45;
  color: var(--vp-c-text-2);
}

.ad-inline-tag {
  font-size: 10.5px !important;
  padding: 1px 5px !important;
  margin-left: 4px;
}

.ad-mini-node {
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 8px 10px;
  border: 1px solid var(--vp-c-border);
  border-radius: 9px;
  background: var(--vp-c-bg);
  font-family: var(--vp-font-family-mono);
  font-size: 11.5px;
  font-weight: 650;
  color: var(--vp-c-text-1);
}

.ad-dot-amber {
  width: 7px;
  height: 7px;
  border-radius: 999px;
  background: var(--vp-c-brand-1);
  flex: none;
}

.ad-invariant-bar {
  margin-top: 8px;
  padding: 8px 12px;
  border-radius: 8px;
  background: #0f172a;
  color: #fde68a;
  font-family: var(--vp-font-family-mono);
  font-size: 11px;
  text-align: center;
  line-height: 1.45;
}

:global(.dark) .ad-invariant-bar {
  background: #181a22;
  border: 1px solid color-mix(in oklab, #fbbf24 30%, #27272a);
}

.ad-contract-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 7px 12px;
  border: 1px solid color-mix(in oklab, #8b5cf6 42%, var(--vp-c-border));
  border-radius: 9px;
  background: color-mix(in oklab, #8b5cf6 10%, var(--vp-c-bg));
  font-size: 11.8px;
  color: var(--vp-c-text-1);
}

.ad-connector {
  display: flex;
  justify-content: center;
  color: var(--vp-c-brand-2);
  padding: 1px 0;
}

.ad-footer-strip {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: 8px;
  margin-top: 4px;
  padding: 10px 14px;
  border: 1px solid var(--vp-c-divider);
  border-radius: 10px;
  background: var(--vp-c-bg-soft);
  font-size: 11.8px;
  color: var(--vp-c-text-2);
  text-align: center;
}

.ad-accent-text {
  color: var(--vp-c-brand-1);
}

/* Shared Card Head */
.ad-card-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
  padding: 13px 18px;
  border-bottom: 1px solid var(--vp-c-divider);
  background: var(--vp-c-bg-soft);
}

.ad-head-tag {
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--vp-c-brand-soft);
  color: var(--vp-c-brand-1);
  font-family: var(--vp-font-family-mono);
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 0.06em;
}

.ad-head-title {
  font-size: 13.5px;
  font-weight: 750;
  color: var(--vp-c-text-1);
}

.ad-mono {
  font-family: var(--vp-font-family-mono);
}

.ad-chip {
  align-self: flex-start;
  padding: 2px 7px;
  border-radius: 6px;
  background: var(--vp-c-bg-soft);
  border: 1px solid var(--vp-c-divider);
  font-family: var(--vp-font-family-mono);
  font-size: 10px;
  font-weight: 650;
  color: var(--vp-c-text-2);
}

.ad-chip-amber {
  background: var(--vp-c-brand-soft);
  border-color: color-mix(in oklab, var(--vp-c-brand-1) 35%, transparent);
  color: var(--vp-c-brand-1);
}

.ad-chip-emerald {
  background: color-mix(in oklab, #10b981 14%, transparent);
  border-color: color-mix(in oklab, #10b981 35%, transparent);
  color: #059669;
}

:global(.dark) .ad-chip-emerald {
  color: #34d399;
}

/* Layers Flow */
.ad-layers-flow {
  padding: 18px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.ad-layer-row {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  padding: 13px 14px;
  border: 1px solid var(--vp-c-divider);
  border-radius: 12px;
  background: var(--vp-c-bg);
}

.ad-layer-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  flex: none;
  border-radius: 8px;
  font-family: var(--vp-font-family-mono);
  font-size: 11px;
  font-weight: 800;
}

.ad-badge-amber {
  background: var(--vp-c-brand-soft);
  color: var(--vp-c-brand-1);
}

.ad-badge-blue {
  background: color-mix(in oklab, #3b82f6 16%, transparent);
  color: #2563eb;
}

.ad-badge-violet {
  background: color-mix(in oklab, #8b5cf6 16%, transparent);
  color: #7c3aed;
}

:global(.dark) .ad-badge-blue {
  color: #60a5fa;
}

:global(.dark) .ad-badge-violet {
  color: #a78bfa;
}

.ad-layer-content {
  flex: 1;
  min-width: 0;
}

.ad-layer-name {
  font-size: 13px;
  font-weight: 700;
  color: var(--vp-c-text-1);
  margin-bottom: 8px;
}

.ad-pill-row {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.ad-box {
  padding: 6px 10px;
  border: 1px solid var(--vp-c-border);
  border-radius: 8px;
  background: var(--vp-c-bg-soft);
  font-size: 12px;
  color: var(--vp-c-text-1);
}

.ad-box-amber {
  border-color: color-mix(in oklab, var(--vp-c-brand-1) 38%, var(--vp-c-border));
  background: color-mix(in oklab, var(--vp-c-brand-soft) 50%, var(--vp-c-bg));
}

.ad-box-blue {
  border-color: color-mix(in oklab, #3b82f6 38%, var(--vp-c-border));
  background: color-mix(in oklab, #3b82f6 8%, var(--vp-c-bg));
}

.ad-down-arrow {
  text-align: center;
  font-size: 11.5px;
  font-weight: 600;
  color: var(--vp-c-brand-1);
}

.ad-down-arrow::before {
  content: '↓ ';
}

.ad-split-arrows {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-around;
  gap: 8px;
  font-size: 11.5px;
  font-weight: 600;
  color: var(--vp-c-text-2);
}

.ad-two-col {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 12px;
  padding: 0 18px 18px;
}

.ad-layers-flow .ad-two-col {
  padding: 0;
}

@container (min-width: 640px) {
  .ad-two-col {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

.ad-subpanel {
  padding: 14px 16px;
  border: 1px solid var(--vp-c-border);
  border-radius: 12px;
  background: var(--vp-c-bg);
}

.ad-subpanel-amber {
  border-color: color-mix(in oklab, var(--vp-c-brand-1) 40%, var(--vp-c-border));
}

.ad-subpanel-blue {
  border-color: color-mix(in oklab, #3b82f6 38%, var(--vp-c-border));
}

.ad-subpanel-violet {
  border-color: color-mix(in oklab, #8b5cf6 38%, var(--vp-c-border));
}

.ad-subpanel-emerald {
  border-color: color-mix(in oklab, #10b981 38%, var(--vp-c-border));
}

.ad-subpanel-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-bottom: 10px;
  font-size: 12.8px;
  font-weight: 700;
  color: var(--vp-c-text-1);
}

.ad-clean-list {
  margin: 0 !important;
  padding-left: 16px !important;
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-size: 12.3px;
  line-height: 1.5;
  color: var(--vp-c-text-2);
}

/* Dual-Path */
.ad-dp-layout {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 14px;
  padding: 18px;
}

@container (min-width: 720px) {
  .ad-dp-layout {
    grid-template-columns: 270px minmax(0, 1fr);
    align-items: stretch;
  }
}

.ad-dp-spine {
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 6px;
}

.ad-dp-branches {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.ad-pill-amber-soft {
  padding: 2px 9px;
  border-radius: 999px;
  background: var(--vp-c-brand-soft);
  color: var(--vp-c-brand-1);
  font-family: var(--vp-font-family-mono);
  font-size: 10.5px;
  font-weight: 700;
}

.ad-pill-blue-soft {
  padding: 2px 9px;
  border-radius: 999px;
  background: color-mix(in oklab, #3b82f6 15%, transparent);
  color: #2563eb;
  font-family: var(--vp-font-family-mono);
  font-size: 10.5px;
  font-weight: 700;
}

:global(.dark) .ad-pill-blue-soft {
  color: #60a5fa;
}

.ad-step-chain {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.ad-step-box {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  padding: 8px 11px;
  border: 1px solid var(--vp-c-divider);
  border-radius: 8px;
  background: var(--vp-c-bg-soft);
  font-size: 12.2px;
  color: var(--vp-c-text-1);
}

.ad-step-arrow {
  text-align: center;
  font-size: 11px;
  color: var(--vp-c-brand-2);
  line-height: 1;
}

.ad-artifact-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}

.ad-artifact-item {
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding: 9px 11px;
  border: 1px solid var(--vp-c-divider);
  border-radius: 8px;
  background: var(--vp-c-bg-soft);
  font-size: 11.5px;
  color: var(--vp-c-text-2);
}

/* Read Flow Top Bar */
.ad-flow-top {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 16px 18px 0;
}

.ad-flow-pill {
  padding: 6px 12px;
  border: 1px solid var(--vp-c-border);
  border-radius: 999px;
  background: var(--vp-c-bg);
  font-family: var(--vp-font-family-mono);
  font-size: 11.8px;
  font-weight: 650;
  color: var(--vp-c-text-1);
}

.ad-flow-pill-amber {
  border-color: color-mix(in oklab, var(--vp-c-brand-1) 45%, transparent);
  background: var(--vp-c-brand-soft);
  color: var(--vp-c-brand-1);
}

.ad-flow-pill-violet {
  border-color: color-mix(in oklab, #8b5cf6 45%, transparent);
  background: color-mix(in oklab, #8b5cf6 12%, transparent);
}

.ad-flow-sep {
  font-weight: 700;
  color: var(--vp-c-brand-2);
}

/* Write Flow Lanes */
.ad-write-lanes {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 18px 18px 12px;
}

.ad-lane {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 10px;
  align-items: center;
  padding: 11px 13px;
  border: 1px solid var(--vp-c-divider);
  border-radius: 10px;
  background: var(--vp-c-bg);
}

@container (min-width: 640px) {
  .ad-lane {
    grid-template-columns: 132px minmax(0, 1fr);
  }
}

.ad-lane-tag {
  padding: 5px 10px;
  border-radius: 8px;
  font-family: var(--vp-font-family-mono);
  font-size: 11.5px;
  font-weight: 700;
  text-align: center;
}

.ad-lane-amber {
  background: var(--vp-c-brand-soft);
  color: var(--vp-c-brand-1);
}

.ad-lane-blue {
  background: color-mix(in oklab, #3b82f6 15%, transparent);
  color: #2563eb;
}

.ad-lane-violet {
  background: color-mix(in oklab, #8b5cf6 15%, transparent);
  color: #7c3aed;
}

:global(.dark) .ad-lane-blue {
  color: #60a5fa;
}

:global(.dark) .ad-lane-violet {
  color: #a78bfa;
}

.ad-lane-steps {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--vp-c-text-1);
}

.ad-lane-steps span {
  padding: 4px 8px;
  border: 1px solid var(--vp-c-divider);
  border-radius: 6px;
  background: var(--vp-c-bg-soft);
}

.ad-lane-steps i {
  font-style: normal;
  font-weight: 700;
  color: var(--vp-c-brand-2);
}

.ad-converge-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: 10px;
  margin: 0 18px 18px;
  padding: 11px 14px;
  border: 1px solid color-mix(in oklab, var(--vp-c-brand-1) 42%, var(--vp-c-border));
  border-radius: 10px;
  background: var(--vp-c-brand-soft);
  font-size: 12.2px;
  font-weight: 650;
  color: var(--vp-c-text-1);
}

.ad-converge-db {
  padding: 3px 10px;
  border-radius: 999px;
  background: var(--vp-button-brand-bg);
  color: var(--vp-button-brand-text);
  font-family: var(--vp-font-family-mono);
  font-size: 11.5px;
  font-weight: 700;
}

/* Archive / Restore Steps */
.ad-tx-steps {
  margin: 0 !important;
  padding-left: 18px !important;
  display: flex;
  flex-direction: column;
  gap: 8px;
  font-size: 12.3px;
  line-height: 1.5;
  color: var(--vp-c-text-2);
}

.ad-tx-steps strong {
  font-family: var(--vp-font-family-mono);
  font-size: 11px;
  color: var(--vp-c-brand-1);
}
</style>
