<script setup lang="ts">
import { computed } from 'vue';

type Locale = 'en' | 'ko';
type GuideVariant =
  | 'converter-pipeline'
  | 'touched-validation'
  | 'adapter-matrix'
  | 'web-create-promotion'
  | 'yaml-pipeline'
  | 'recipes-map'
  | 'comparison-matrix';

const props = withDefaults(
  defineProps<{
    variant: GuideVariant;
    locale?: Locale;
  }>(),
  { locale: 'en' },
);

const isKo = computed(() => props.locale === 'ko');
</script>

<template>
  <figure class="dg-root">
    <!-- ================================================================
         1. CONVERTER PIPELINE (6-Mode Read & Write Architecture)
         ================================================================ -->
    <template v-if="variant === 'converter-pipeline'">
      <div class="dg-shell">
        <div class="dg-hero-bar">
          <div class="dg-hero-top">
            <span class="dg-pill-amber">CONVERTER PIPELINE · 6 MODES</span>
            <span class="dg-mono-muted">src/converters/pipeline.ts</span>
          </div>
          <div class="dg-hero-title">
            {{ isKo ? '6-모드 컨버터 파이프라인 실행 순서' : '6-Mode ConverterPipeline Execution Order' }}
          </div>
          <div class="dg-hero-sub">
            {{
              isKo
                ? '읽기(raw · get)와 쓰기(create · set · update · archive + restore)의 필터·변환·훅·검증·타임스탬프 경계'
                : 'Exact execution order of filters, transforms, hooks, validation, protection, and timestamps across read & write modes'
            }}
          </div>
        </div>

        <div class="dg-scroll">
          <svg
            class="dg-svg"
            viewBox="0 0 960 514"
            role="img"
            :aria-label="isKo ? '6-모드 컨버터 파이프라인' : '6-mode converter pipeline'"
          >
            <title>{{ isKo ? '6-모드 컨버터 파이프라인' : '6-mode converter pipeline' }}</title>
            <defs>
              <marker id="cp-amber" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
                <path d="M0,1 L8,4 L0,7 Z" class="svg-fill-amber" />
              </marker>
              <marker id="cp-blue" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
                <path d="M0,1 L8,4 L0,7 Z" class="svg-fill-blue" />
              </marker>
              <marker id="cp-emerald" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
                <path d="M0,1 L8,4 L0,7 Z" class="svg-fill-emerald" />
              </marker>
              <marker id="cp-violet" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
                <path d="M0,1 L8,4 L0,7 Z" class="svg-fill-violet" />
              </marker>
            </defs>

            <!-- READ TRACK -->
            <rect x="20" y="18" width="920" height="154" rx="14" class="svg-band-blue" />
            <text x="36" y="40" class="svg-zone-label">
              READ TRACK · Firestore Snapshot → App Model
            </text>

            <!-- Snapshot -->
            <rect x="36" y="54" width="114" height="58" rx="10" class="svg-node" />
            <text x="93" y="79" text-anchor="middle" class="svg-mono svg-node-title">Snapshot</text>
            <text x="93" y="96" text-anchor="middle" class="svg-node-sub">fromFirestoreRaw</text>

            <!-- raw bypass -->
            <path d="M93,112 L93,144 L236,144" class="svg-edge-blue-dashed" marker-end="url(#cp-blue)" />
            <rect x="240" y="130" width="186" height="28" rx="7" class="svg-node" />
            <text x="333" y="148" text-anchor="middle" class="svg-mono svg-muted-sm">mode: raw (getRaw() stops)</text>

            <!-- get track -->
            <line x1="150" y1="83" x2="166" y2="83" class="svg-edge-blue" marker-end="url(#cp-blue)" />
            <rect x="170" y="54" width="170" height="58" rx="10" class="svg-node-blue" />
            <text x="255" y="78" text-anchor="middle" class="svg-mono svg-blue-title">1. applyMigrations()</text>
            <text x="255" y="96" text-anchor="middle" class="svg-mono svg-node-sub">2. injectId</text>

            <line x1="340" y1="83" x2="356" y2="83" class="svg-edge-blue" marker-end="url(#cp-blue)" />
            <rect x="360" y="54" width="184" height="58" rx="10" class="svg-node" />
            <text x="452" y="78" text-anchor="middle" class="svg-mono svg-node-title">3. readFilters[]</text>
            <text x="452" y="96" text-anchor="middle" class="svg-mono svg-node-sub">4. transforms[field].read</text>

            <line x1="544" y1="83" x2="560" y2="83" class="svg-edge-blue" marker-end="url(#cp-blue)" />
            <rect x="564" y="54" width="156" height="58" rx="10" class="svg-node" />
            <text x="642" y="78" text-anchor="middle" class="svg-mono svg-node-title">5. hooks.afterRead</text>
            <text x="642" y="96" text-anchor="middle" class="svg-node-sub">{{ isKo ? '검증 전 최종 정규화' : 'Pre-validation hook' }}</text>

            <line x1="720" y1="83" x2="740" y2="83" class="svg-edge-blue" marker-end="url(#cp-blue)" />
            <rect x="744" y="54" width="178" height="58" rx="10" class="svg-node-emerald" />
            <text x="833" y="78" text-anchor="middle" class="svg-mono svg-node-title">6. validateSchema</text>
            <text x="833" y="96" text-anchor="middle" class="svg-emerald-sub">(get ?? base)</text>

            <!-- WRITE TRACK -->
            <rect x="20" y="190" width="920" height="226" rx="14" class="svg-band-amber" />
            <text x="36" y="212" class="svg-zone-label">
              WRITE TRACK · App Payload → Firestore Adapter
            </text>

            <!-- Stage 1 -->
            <rect x="36" y="228" width="154" height="72" rx="10" class="svg-node" />
            <text x="113" y="250" text-anchor="middle" class="svg-mono svg-node-title">1. Filter &amp; Guard</text>
            <text x="113" y="268" text-anchor="middle" class="svg-node-sub">writeFilters[]</text>
            <text x="113" y="284" text-anchor="middle" class="svg-node-sub">Guard &amp; strip (set/update)</text>

            <line x1="190" y1="264" x2="212" y2="264" class="svg-edge-amber" marker-end="url(#cp-amber)" />

            <!-- Stage 2 -->
            <rect x="216" y="228" width="166" height="72" rx="10" class="svg-node" />
            <text x="299" y="250" text-anchor="middle" class="svg-mono svg-node-title">2. Transform &amp; Hook</text>
            <text x="299" y="268" text-anchor="middle" class="svg-mono svg-node-sub">transforms[field].write</text>
            <text x="299" y="284" text-anchor="middle" class="svg-node-sub">beforeCreate / Set / Update</text>

            <line x1="382" y1="264" x2="404" y2="264" class="svg-edge-amber" marker-end="url(#cp-amber)" />

            <!-- Stage 3 -->
            <rect x="408" y="228" width="174" height="72" rx="10" class="svg-node-red" />
            <text x="495" y="250" text-anchor="middle" class="svg-mono svg-node-title">3. Recheck &amp; Strip</text>
            <text x="495" y="268" text-anchor="middle" class="svg-red-sm">set / update</text>
            <text x="495" y="284" text-anchor="middle" class="svg-node-sub">After the write hook</text>

            <line x1="582" y1="264" x2="604" y2="264" class="svg-edge-amber" marker-end="url(#cp-amber)" />

            <!-- Stage 4 -->
            <rect x="608" y="228" width="154" height="72" rx="10" class="svg-node-amber" />
            <text x="685" y="250" text-anchor="middle" class="svg-mono svg-node-title">4. Validate</text>
            <text x="685" y="268" text-anchor="middle" class="svg-amber-sm">Full (create / full set)</text>
            <text x="685" y="284" text-anchor="middle" class="svg-amber-sm">Touched (update/merge)</text>

            <line x1="762" y1="264" x2="784" y2="264" class="svg-edge-amber" marker-end="url(#cp-amber)" />

            <!-- Stage 5 -->
            <rect x="788" y="228" width="134" height="72" rx="10" class="svg-node-emerald" />
            <text x="855" y="250" text-anchor="middle" class="svg-mono svg-node-title">5. Stamp</text>
            <text x="855" y="268" text-anchor="middle" class="svg-emerald-sub">createdAt / updatedAt</text>
            <text x="855" y="284" text-anchor="middle" class="svg-emerald-sub">parentalId (create)</text>

            <text x="36" y="318" class="svg-node-sub">
              {{ isKo ? 'update: 쓰기 필터 전에도 불변 필드와 경로 충돌 검사' : 'update: check immutable fields and path conflicts before write filters as well' }}
            </text>

            <!-- Mode summary pills inside Write Track -->
            <rect x="36" y="334" width="212" height="66" rx="9" class="svg-node" />
            <text x="50" y="354" class="svg-mono svg-amber-sm">mode: create</text>
            <text x="50" y="371" class="svg-node-sub">{{ isKo ? 'id 제거 후 전체 스키마 검증' : 'Strip id, validate full schema' }}</text>
            <text x="50" y="386" class="svg-node-sub">{{ isKo ? 'createdAt과 parentalId 추가' : 'Add createdAt and parentalId' }}</text>

            <rect x="260" y="334" width="212" height="66" rx="9" class="svg-node" />
            <text x="274" y="354" class="svg-mono svg-amber-sm">mode: set (full / merge)</text>
            <text x="274" y="371" class="svg-node-sub">{{ isKo ? '전체: set ?? base' : 'Full: set ?? base' }}</text>
            <text x="274" y="386" class="svg-node-sub">{{ isKo ? '병합: 변경 경로 검증' : 'Merge: validate touched paths' }}</text>

            <rect x="484" y="334" width="212" height="66" rx="9" class="svg-node" />
            <text x="498" y="354" class="svg-mono svg-amber-sm">mode: update</text>
            <text x="498" y="371" class="svg-node-sub">{{ isKo ? '경로 충돌 검사 및 보호 필드 처리' : 'Check conflicts and guard fields' }}</text>
            <text x="498" y="386" class="svg-node-sub">{{ isKo ? 'fieldSchemas로 변경 경로 검증' : 'Validate with fieldSchemas' }}</text>

            <rect x="708" y="334" width="214" height="66" rx="9" class="svg-node-violet" />
            <text x="722" y="354" class="svg-mono svg-violet-tx">mode: archive &amp; restore</text>
            <text x="722" y="371" class="svg-node-sub">{{ isKo ? 'archivedAt 추가 또는 제거' : 'Add or remove archivedAt' }}</text>
            <text x="722" y="386" class="svg-node-sub">{{ isKo ? 'createdAt 보존' : 'Keep createdAt' }}</text>

            <!-- Bottom invariant strip -->
            <rect x="20" y="434" width="920" height="62" rx="12" class="svg-dark-strip" />
            <text x="480" y="460" text-anchor="middle" class="svg-mono svg-dark-strip-tx">
              {{
                isKo
                  ? 'Sentinel 안전 경계: Symbol.for("typed-firestore-odm.fieldValue") 브랜드만 센티넬로 인식'
                  : 'Sentinel Safety Boundary: only Symbol.for("typed-firestore-odm.fieldValue") branded objects are treated as sentinels'
              }}
            </text>
            <text x="480" y="480" text-anchor="middle" class="svg-mono svg-dark-strip-sub">
              {{
                isKo
                  ? '비-센티넬 평문 페이로드는 제로카피 고속 경로로 즉시 검증 · 센티넬 포함 시 플레이스홀더 검증 후 원본 복원'
                  : 'Plain payloads take the zero-copy fast path · Sentinel payloads use placeholder validation then restore exact sentinels'
              }}
            </text>
          </svg>
        </div>
      </div>
    </template>

    <!-- ================================================================
         2. TOUCHED-PATH VALIDATION (Partial Update & Merge Safety)
         ================================================================ -->
    <template v-else-if="variant === 'touched-validation'">
      <div class="dg-shell">
        <div class="dg-bar">
          <span class="dg-bar-tag">PARTIAL WRITE SAFETY</span>
          <span class="dg-bar-title">
            {{ isKo ? 'update() / merge set() 3중 방어 및 Touched-Path 부분 검증 흐름' : 'update() / merge set() 3-Layer Defense & Touched-Path Validation' }}
          </span>
        </div>

        <div class="dg-scroll">
          <svg
            class="dg-svg"
            viewBox="0 0 960 360"
            role="img"
            :aria-label="isKo ? 'Touched-Path 부분 검증 흐름' : 'Touched-Path partial validation flow'"
          >
            <title>{{ isKo ? 'Touched-Path 부분 검증 흐름' : 'Touched-Path partial validation flow' }}</title>
            <defs>
              <marker id="tv-amber" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
                <path d="M0,1 L8,4 L0,7 Z" class="svg-fill-amber" />
              </marker>
              <marker id="tv-red" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
                <path d="M0,1 L8,4 L0,7 Z" class="svg-fill-red" />
              </marker>
              <marker id="tv-emerald" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
                <path d="M0,1 L8,4 L0,7 Z" class="svg-fill-emerald" />
              </marker>
            </defs>

            <!-- Input payload -->
            <rect x="24" y="42" width="176" height="86" rx="11" class="svg-node" />
            <text x="112" y="66" text-anchor="middle" class="svg-mono svg-node-title">Partial Payload</text>
            <text x="112" y="85" text-anchor="middle" class="svg-mono svg-muted-sm">'profile.visits': inc(1)</text>
            <text x="112" y="102" text-anchor="middle" class="svg-mono svg-muted-sm">'scores.math': 98</text>
            <text x="112" y="118" text-anchor="middle" class="svg-mono svg-muted-sm">createdAt: Date</text>

            <line x1="200" y1="85" x2="228" y2="85" class="svg-edge-amber" marker-end="url(#tv-amber)" />

            <!-- Layer 1: Path Conflict -->
            <rect x="232" y="34" width="194" height="102" rx="11" class="svg-node-red" />
            <rect x="244" y="46" width="58" height="18" rx="9" class="svg-badge-red-bg" />
            <text x="273" y="58.5" text-anchor="middle" class="svg-mono svg-badge-red-tx">LAYER 1</text>
            <text x="244" y="82" class="svg-mono svg-node-title">assertNoPathConflicts</text>
            <text x="244" y="100" class="svg-node-sub">{{ isKo ? '조상-자손 키 겹침 트라이 검사' : 'Trie overlap check' }}</text>
            <text x="244" y="118" class="svg-mono svg-red-sm">{ a: { b: 1 }, 'a.b': 2 } → ✗</text>

            <!-- Conflict fail branch -->
            <line x1="329" y1="136" x2="329" y2="176" class="svg-edge-red-dashed" marker-end="url(#tv-red)" />
            <rect x="248" y="180" width="162" height="36" rx="8" class="svg-node-red" />
            <text x="329" y="202" text-anchor="middle" class="svg-mono svg-red-sm">throw TypeError</text>

            <line x1="426" y1="85" x2="454" y2="85" class="svg-edge-amber" marker-end="url(#tv-amber)" />

            <!-- Layer 2: Immutable & Protected -->
            <rect x="458" y="34" width="212" height="102" rx="11" class="svg-node-amber" />
            <rect x="470" y="46" width="58" height="18" rx="9" class="svg-badge-amber-bg" />
            <text x="499" y="58.5" text-anchor="middle" class="svg-mono svg-badge-amber-tx">LAYER 2</text>
            <text x="470" y="82" class="svg-mono svg-node-title">Protected Field Guard</text>
            <text x="470" y="100" class="svg-node-sub">immutableFields / ignoreUpdate</text>
            <text x="470" y="118" class="svg-mono svg-amber-sm">onImmutableUpdate: strip|error</text>

            <!-- Layer 2 error branch -->
            <line x1="564" y1="136" x2="564" y2="176" class="svg-edge-red-dashed" marker-end="url(#tv-red)" />
            <rect x="464" y="180" width="200" height="36" rx="8" class="svg-node-red" />
            <text x="564" y="202" text-anchor="middle" class="svg-mono svg-red-sm">error → TypeError</text>

            <line x1="670" y1="85" x2="698" y2="85" class="svg-edge-amber" marker-end="url(#tv-amber)" />

            <!-- Layer 3: Touched-Path Schema -->
            <rect x="702" y="34" width="234" height="102" rx="11" class="svg-node-blue" />
            <rect x="714" y="46" width="58" height="18" rx="9" class="svg-badge-blue-bg" />
            <text x="743" y="58.5" text-anchor="middle" class="svg-mono svg-badge-blue-tx">LAYER 3</text>
            <text x="714" y="82" class="svg-mono svg-blue-title">validateTouched()</text>
            <text x="714" y="100" class="svg-node-sub">{{ isKo ? '접촉 경로만 fieldSchemas 매칭' : 'Match only touched paths' }}</text>
            <text x="714" y="118" class="svg-mono svg-blue-sub">'scores.*' · Zod v4 int32/uint32</text>

            <!-- Layer 3 branch down to unknownUpdatePath + success -->
            <path d="M819,136 L819,176" class="svg-edge-amber" marker-end="url(#tv-amber)" />

            <!-- Unknown path policy band -->
            <rect x="24" y="246" width="644" height="92" rx="12" class="svg-band" />
            <text x="40" y="268" class="svg-zone-label">unknownUpdatePath {{ isKo ? '정책 (fieldSchemas 미매칭 키)' : 'POLICY (UNMATCHED KEYS)' }}</text>

            <rect x="40" y="280" width="190" height="44" rx="8" class="svg-node" />
            <text x="54" y="298" class="svg-mono svg-chip-tx">'allow' (default)</text>
            <text x="54" y="315" class="svg-node-sub">{{ isKo ? '미등록 경로 그대로 통과' : 'Pass unmatched keys through' }}</text>

            <rect x="244" y="280" width="196" height="44" rx="8" class="svg-node-amber" />
            <text x="258" y="298" class="svg-mono svg-amber-sm">'strip'</text>
            <text x="258" y="315" class="svg-node-sub">{{ isKo ? '미등록 경로 자동 제거' : 'Silently prune unknown paths' }}</text>

            <rect x="454" y="280" width="198" height="44" rx="8" class="svg-node-red" />
            <text x="468" y="298" class="svg-mono svg-red-sm">'error'</text>
            <text x="468" y="315" class="svg-node-sub">{{ isKo ? 'SchemaValidationError 발생' : 'Throw SchemaValidationError' }}</text>

            <!-- Decision box -> output -->
            <rect x="702" y="180" width="234" height="52" rx="10" class="svg-node-amber" />
            <text x="819" y="202" text-anchor="middle" class="svg-mono svg-node-title">Sentinel Placeholder Pass</text>
            <text x="819" y="219" text-anchor="middle" class="svg-node-sub">{{ isKo ? '검증 후 원본 센티넬 복원' : 'Restore exact sentinels on pass' }}</text>

            <line x1="819" y1="232" x2="819" y2="268" class="svg-edge-emerald" marker-end="url(#tv-emerald)" />

            <rect x="702" y="272" width="234" height="66" rx="10" class="svg-node-emerald" />
            <text x="819" y="296" text-anchor="middle" class="svg-mono svg-node-title">+ updatedAt: serverTimestamp()</text>
            <text x="819" y="316" text-anchor="middle" class="svg-emerald-sub">{{ isKo ? '안전한 부분 쓰기 페이로드 확정' : 'Validated partial write ready' }}</text>
          </svg>
        </div>
      </div>
    </template>

    <!-- ================================================================
         3. ADAPTER MATRIX (Unified Contract -> Admin / Web / Memory)
         ================================================================ -->
    <template v-else-if="variant === 'adapter-matrix'">
      <div class="dg-shell">
        <div class="dg-hero-bar">
          <div class="dg-hero-top">
            <span class="dg-pill-amber">ADAPTER ARCHITECTURE · v0.6.0</span>
            <span class="dg-mono-muted">src/adapters/{types,admin,web,memory}.ts</span>
          </div>
          <div class="dg-hero-title">
            {{ isKo ? '단일 FirestoreAdapter 계약과 3대 런타임 구현' : 'One FirestoreAdapter Contract, Three Runtime Implementations' }}
          </div>
          <div class="dg-hero-sub">
            {{
              isKo
                ? '동일한 모델·쿼리·트랜잭션 코드가 Admin SDK, Web Modular SDK, Memory 테스트 더블로 투명하게 번역됩니다'
                : 'Identical models, queries, and transactions translate cleanly to Admin SDK, Web Modular SDK, or Memory test double'
            }}
          </div>
        </div>

        <div class="dg-scroll">
          <svg
            class="dg-svg"
            viewBox="0 0 960 440"
            role="img"
            :aria-label="isKo ? 'FirestoreAdapter 계약 및 어댑터 아키텍처' : 'FirestoreAdapter contract and adapter architecture'"
          >
            <title>{{ isKo ? 'FirestoreAdapter 계약 및 어댑터 아키텍처' : 'FirestoreAdapter contract and adapter architecture' }}</title>
            <defs>
              <marker id="am-amber" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
                <path d="M0,1 L8,4 L0,7 Z" class="svg-fill-amber" />
              </marker>
              <marker id="am-blue" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
                <path d="M0,1 L8,4 L0,7 Z" class="svg-fill-blue" />
              </marker>
              <marker id="am-emerald" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
                <path d="M0,1 L8,4 L0,7 Z" class="svg-fill-emerald" />
              </marker>
              <marker id="am-violet" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
                <path d="M0,1 L8,4 L0,7 Z" class="svg-fill-violet" />
              </marker>
            </defs>

            <!-- Top: Core + Observer -->
            <rect x="20" y="18" width="600" height="84" rx="12" class="svg-band" />
            <text x="38" y="42" class="svg-zone-label">ODM CORE (ZERO SDK IMPORTS)</text>
            <text x="38" y="64" class="svg-mono svg-node-title">Collection · Document · TypedQuery · Batch · Transaction · Bulk</text>
            <text x="38" y="84" class="svg-node-sub">{{ isKo ? 'ODM 센티넬 생성 · 500-op 청킹 · 컨버터 파이프라인 실행' : 'Emits ODM sentinels · 500-op chunking · runs ConverterPipeline' }}</text>

            <rect x="638" y="18" width="302" height="84" rx="12" class="svg-band-violet" />
            <text x="656" y="42" class="svg-zone-label">OBSERVABILITY &amp; CAPABILITIES</text>
            <text x="656" y="64" class="svg-mono svg-violet-tx">OdmObserver · AdapterCapabilities</text>
            <text x="656" y="84" class="svg-node-sub">onOperation(ms, docCount) · onRetry(attempt)</text>

            <!-- Arrow down to contract bar -->
            <line x1="320" y1="102" x2="320" y2="128" class="svg-edge-violet" marker-end="url(#am-violet)" />
            <line x1="788" y1="102" x2="788" y2="128" class="svg-edge-violet" marker-end="url(#am-violet)" />

            <!-- Contract bar -->
            <rect x="20" y="132" width="920" height="52" rx="10" class="svg-node-violet" />
            <text x="480" y="153" text-anchor="middle" class="svg-mono svg-violet-tx">
              FirestoreAdapter: getDocument · getDocuments · create/set/update/delete
            </text>
            <text x="480" y="170" text-anchor="middle" class="svg-mono svg-violet-tx">
              query · aggregate · createBatch · runTransaction · encodeValue
            </text>

            <!-- 3 fanout arrows -->
            <line x1="168" y1="184" x2="168" y2="210" class="svg-edge-amber" marker-end="url(#am-amber)" />
            <line x1="480" y1="184" x2="480" y2="210" class="svg-edge-blue" marker-end="url(#am-blue)" />
            <line x1="792" y1="184" x2="792" y2="210" class="svg-edge-emerald" marker-end="url(#am-emerald)" />

            <!-- Admin Adapter Card -->
            <rect x="20" y="214" width="296" height="206" rx="13" class="svg-node-amber" />
            <rect x="36" y="230" width="94" height="20" rx="10" class="svg-badge-amber-bg" />
            <text x="83" y="243.5" text-anchor="middle" class="svg-mono svg-badge-amber-tx">kind: 'admin'</text>
            <text x="142" y="244" class="svg-mono svg-muted-sm">./admin</text>
            <text x="36" y="274" class="svg-node-title">Admin SDK Adapter</text>
            <text x="36" y="294" class="svg-mono svg-amber-sm">firebase-admin/firestore</text>
            <text x="36" y="320" class="svg-node-sub">• {{ isKo ? '네이티브 create() & WriteBatch' : 'Native create() & WriteBatch' }}</text>
            <text x="36" y="340" class="svg-node-sub">• {{ isKo ? 'db.getAll() 500건 청크 조회' : 'db.getAll() in 500-doc chunks' }}</text>
            <text x="36" y="360" class="svg-node-sub">• {{ isKo ? '서버 사이드 select() 프로젝션' : 'Native server select() projection' }}</text>
            <text x="36" y="380" class="svg-node-sub">• {{ isKo ? 'Security Rules 우회 (서버 전용)' : 'Bypasses Security Rules (server)' }}</text>
            <text x="36" y="400" class="svg-mono svg-muted-sm">supportsBatchCreate: true</text>

            <!-- Web Adapter Card -->
            <rect x="332" y="214" width="296" height="206" rx="13" class="svg-node-blue" />
            <rect x="348" y="230" width="84" height="20" rx="10" class="svg-badge-blue-bg" />
            <text x="390" y="243.5" text-anchor="middle" class="svg-mono svg-badge-blue-tx">kind: 'web'</text>
            <text x="444" y="244" class="svg-mono svg-muted-sm">./web</text>
            <text x="348" y="274" class="svg-blue-title">Web Modular SDK Adapter</text>
            <text x="348" y="294" class="svg-mono svg-blue-sub">firebase/firestore</text>
            <text x="348" y="320" class="svg-node-sub">• {{ isKo ? 'create() → 트랜잭션 승격 보장' : 'create() → auto Tx promotion' }}</text>
            <text x="348" y="340" class="svg-node-sub">• {{ isKo ? 'documentId() IN 30개씩 20병렬 조회' : 'documentId() IN 30-ID × 20 parallel' }}</text>
            <text x="348" y="360" class="svg-node-sub">• {{ isKo ? '클라이언트 select() 프로젝션' : 'Client-side select() projection' }}</text>
            <text x="348" y="380" class="svg-node-sub">• {{ isKo ? 'Security Rules 엄격 적용' : 'Enforces Security Rules' }}</text>
            <text x="348" y="400" class="svg-mono svg-muted-sm">supportsServerProjection: false</text>

            <!-- Memory Adapter Card -->
            <rect x="644" y="214" width="296" height="206" rx="13" class="svg-node-emerald" />
            <rect x="660" y="230" width="102" height="20" rx="10" class="svg-badge-emerald-bg" />
            <text x="711" y="243.5" text-anchor="middle" class="svg-mono svg-badge-emerald-tx">kind: 'memory'</text>
            <text x="774" y="244" class="svg-mono svg-muted-sm">./memory</text>
            <text x="660" y="274" class="svg-node-title">Memory Test Double</text>
            <text x="660" y="294" class="svg-mono svg-emerald-sub">Zero SDK · In-Process Map</text>
            <text x="660" y="320" class="svg-node-sub">• {{ isKo ? 'OCC 충돌 감지 + 최대 5회 재시도' : 'OCC conflict check + up to 5 retries' }}</text>
            <text x="660" y="340" class="svg-node-sub">• {{ isKo ? '스냅샷 복사 기반 원자적 배치' : 'Atomic snapshot-copy batch commit' }}</text>
            <text x="660" y="360" class="svg-node-sub">• {{ isKo ? 'dump() / clear() 테스트 헬퍼' : 'dump() / clear() test helpers' }}</text>
            <text x="660" y="380" class="svg-node-sub">• {{ isKo ? '에뮬레이터 대체 아님 (단위 테스트용)' : 'Unit-test double (pair w/ emulator)' }}</text>
            <text x="660" y="400" class="svg-mono svg-muted-sm">MemoryTimestamp · zero latency</text>
          </svg>
        </div>
      </div>
    </template>

    <!-- ================================================================
         4. WEB CREATE PROMOTION SEQUENCE
         ================================================================ -->
    <template v-else-if="variant === 'web-create-promotion'">
      <div class="dg-shell">
        <div class="dg-bar">
          <span class="dg-bar-tag">WEB ADAPTER INTERNALS</span>
          <span class="dg-bar-title">
            {{ isKo ? 'Web SDK create() 및 create 포함 배치의 트랜잭션 자동 승격 시퀀스' : 'Web SDK create() & Batch-with-Create Transaction Promotion Sequence' }}
          </span>
        </div>

        <div class="dg-scroll">
          <svg
            class="dg-svg"
            viewBox="0 0 960 360"
            role="img"
            :aria-label="isKo ? 'Web create 트랜잭션 승격 시퀀스' : 'Web create transaction promotion sequence'"
          >
            <title>{{ isKo ? 'Web create 트랜잭션 승격 시퀀스' : 'Web create transaction promotion sequence' }}</title>
            <defs>
              <marker id="wc-amber" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
                <path d="M0,1 L8,4 L0,7 Z" class="svg-fill-amber" />
              </marker>
              <marker id="wc-blue" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
                <path d="M0,1 L8,4 L0,7 Z" class="svg-fill-blue" />
              </marker>
              <marker id="wc-red" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
                <path d="M0,1 L8,4 L0,7 Z" class="svg-fill-red" />
              </marker>
              <marker id="wc-emerald" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
                <path d="M0,1 L8,4 L0,7 Z" class="svg-fill-emerald" />
              </marker>
            </defs>

            <!-- Participants -->
            <rect x="44" y="18" width="152" height="38" rx="9" class="svg-node" />
            <text x="120" y="41" text-anchor="middle" class="svg-mono svg-node-title">App / Batch</text>
            <line x1="120" y1="56" x2="120" y2="338" class="svg-lifeline" />

            <rect x="332" y="18" width="216" height="38" rx="9" class="svg-node-blue" />
            <text x="440" y="41" text-anchor="middle" class="svg-mono svg-blue-title">WebAdapter (./web)</text>
            <line x1="440" y1="56" x2="440" y2="338" class="svg-lifeline" />

            <rect x="708" y="18" width="208" height="38" rx="9" class="svg-node-amber" />
            <text x="812" y="41" text-anchor="middle" class="svg-mono svg-node-title">Firestore Server</text>
            <line x1="812" y1="56" x2="812" y2="338" class="svg-lifeline" />

            <!-- Step 1 -->
            <line x1="120" y1="86" x2="432" y2="86" class="svg-edge-amber" marker-end="url(#wc-amber)" />
            <text x="276" y="79" text-anchor="middle" class="svg-mono svg-seq-label">batch.create(docA) + batch.update(docB) + commit()</text>

            <!-- Step 2 -->
            <line x1="440" y1="120" x2="804" y2="120" class="svg-edge-blue" marker-end="url(#wc-blue)" />
            <text x="626" y="113" text-anchor="middle" class="svg-mono svg-seq-label">runTransaction(): parallel tx.get(docA) [requires READ rule]</text>

            <!-- Step 3 -->
            <line x1="812" y1="152" x2="448" y2="152" class="svg-edge-blue-dashed" marker-end="url(#wc-blue)" />
            <text x="626" y="145" text-anchor="middle" class="svg-mono svg-edge-label">snapshot.exists()</text>

            <!-- Alt box: exists -->
            <rect x="34" y="170" width="892" height="66" rx="10" class="svg-alt-box-red" />
            <rect x="34" y="170" width="152" height="22" rx="6" class="svg-alt-tab-red" />
            <text x="110" y="185" text-anchor="middle" class="svg-mono svg-badge-red-tx">alt [exists === true]</text>
            <line x1="440" y1="226" x2="128" y2="226" class="svg-edge-red-dashed" marker-end="url(#wc-red)" />
            <text x="280" y="201" text-anchor="middle" class="svg-mono svg-red-sm">throw DocumentAlreadyExistsError</text>
            <text x="280" y="216" text-anchor="middle" class="svg-mono svg-red-sm">{ code: 'already-exists' }</text>

            <!-- Alt box: not exists -->
            <rect x="34" y="248" width="892" height="84" rx="10" class="svg-alt-box-emerald" />
            <rect x="34" y="248" width="160" height="22" rx="6" class="svg-alt-tab-emerald" />
            <text x="114" y="263" text-anchor="middle" class="svg-mono svg-badge-emerald-tx">else [not exists]</text>
            <line x1="440" y1="286" x2="804" y2="286" class="svg-edge-emerald" marker-end="url(#wc-emerald)" />
            <text x="626" y="279" text-anchor="middle" class="svg-mono svg-seq-label">tx.set(docA, encoded) + tx.update(docB, encoded) → atomic commit</text>
            <line x1="440" y1="316" x2="128" y2="316" class="svg-edge-emerald-dashed" marker-end="url(#wc-emerald)" />
            <text x="284" y="309" text-anchor="middle" class="svg-emerald-sub">{{ isKo ? '원자적 성공 반환 (오프라인에서는 실패)' : 'Atomic success (fails offline — requires server)' }}</text>
          </svg>
        </div>
      </div>
    </template>

    <!-- ================================================================
         5. YAML-FIRST DUAL PIPELINE
         ================================================================ -->
    <template v-else-if="variant === 'yaml-pipeline'">
      <div class="dg-shell">
        <div class="dg-hero-bar">
          <div class="dg-hero-top">
            <span class="dg-pill-amber">YAML-FIRST 3-PATH ENGINE · v0.6.0</span>
            <span class="dg-mono-muted">src/codegen/ + src/yaml/ + src/cli/</span>
          </div>
          <div class="dg-hero-title">
            {{ isKo ? '단일 YAML 소스 → 런타임 · Vite 제로-코드젠 & 5종 정적 아티팩트' : 'Single YAML Source → Runtime, Vite Zero-Codegen & 5-Artifact Compiler' }}
          </div>
          <div class="dg-hero-sub">
            {{
              isKo
                ? '동일한 파서·단축 문법·교차 모델 검증기가 제로-코드젠 런타임(./yaml)과 CI 게이트 코드젠(./codegen)을 구동합니다'
                : 'One shared parser, shorthand compiler, and cross-model validator powers both zero-codegen runtime (./yaml) and CI-gated codegen'
            }}
          </div>
        </div>

        <div class="dg-scroll">
          <svg
            class="dg-svg"
            viewBox="0 0 960 410"
            role="img"
            :aria-label="isKo ? 'YAML-First 이중 파이프라인' : 'YAML-First dual pipeline'"
          >
            <title>{{ isKo ? 'YAML-First 이중 파이프라인' : 'YAML-First dual pipeline' }}</title>
            <defs>
              <marker id="yp-amber" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
                <path d="M0,1 L8,4 L0,7 Z" class="svg-fill-amber" />
              </marker>
              <marker id="yp-blue" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
                <path d="M0,1 L8,4 L0,7 Z" class="svg-fill-blue" />
              </marker>
              <marker id="yp-emerald" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
                <path d="M0,1 L8,4 L0,7 Z" class="svg-fill-emerald" />
              </marker>
            </defs>

            <!-- Left: YAML Sources -->
            <rect x="20" y="64" width="186" height="256" rx="13" class="svg-band" />
            <text x="36" y="88" class="svg-zone-label">YAML SOURCES</text>
            <rect x="34" y="102" width="158" height="52" rx="9" class="svg-node-amber" />
            <text x="48" y="124" class="svg-mono svg-node-title">models.yaml</text>
            <text x="48" y="142" class="svg-node-sub">types · fields · scopes</text>

            <rect x="34" y="166" width="158" height="52" rx="9" class="svg-node" />
            <text x="48" y="188" class="svg-mono svg-node-title">include: [...]</text>
            <text x="48" y="206" class="svg-node-sub">{{ isKo ? '멀티 파일 분할 병합' : 'Multi-file split & merge' }}</text>

            <rect x="34" y="230" width="158" height="52" rx="9" class="svg-node" />
            <text x="48" y="252" class="svg-mono svg-node-title">odm.config.yaml</text>
            <text x="48" y="270" class="svg-node-sub">CLI defaults &amp; seeds</text>

            <line x1="206" y1="192" x2="238" y2="192" class="svg-edge-amber" marker-end="url(#yp-amber)" />

            <!-- Center: Shared Engine -->
            <rect x="242" y="86" width="218" height="212" rx="13" class="svg-node-amber" />
            <text x="351" y="114" text-anchor="middle" class="svg-zone-label">SHARED COMPILER CORE</text>
            <rect x="258" y="128" width="186" height="44" rx="8" class="svg-node" />
            <text x="351" y="148" text-anchor="middle" class="svg-mono svg-chip-tx">loader.ts + parser.ts</text>
            <text x="351" y="164" text-anchor="middle" class="svg-node-sub">ReDoS-hardened shorthand</text>

            <rect x="258" y="182" width="186" height="44" rx="8" class="svg-node" />
            <text x="351" y="202" text-anchor="middle" class="svg-mono svg-chip-tx">yaml-validator.ts</text>
            <text x="351" y="218" text-anchor="middle" class="svg-node-sub">ref() · $param · cycle check</text>

            <rect x="258" y="236" width="186" height="44" rx="8" class="svg-node" />
            <text x="351" y="256" text-anchor="middle" class="svg-mono svg-chip-tx">Normalized IR</text>
            <text x="351" y="272" text-anchor="middle" class="svg-node-sub">Zod / Valibot / Runtime agnostic</text>

            <!-- Split arrows -->
            <path d="M460,152 L500,152 L500,104 L532,104" class="svg-edge-emerald" marker-end="url(#yp-emerald)" />
            <path d="M460,232 L500,232 L500,278 L532,278" class="svg-edge-blue" marker-end="url(#yp-blue)" />

            <!-- Path A: Runtime Loader -->
            <rect x="536" y="24" width="404" height="154" rx="13" class="svg-band-emerald" />
            <rect x="552" y="38" width="122" height="20" rx="10" class="svg-badge-emerald-bg" />
            <text x="613" y="51.5" text-anchor="middle" class="svg-mono svg-badge-emerald-tx">PATH A · ./yaml</text>
            <text x="684" y="52" class="svg-node-title">{{ isKo ? '제로-코드젠 런타임' : 'Zero-Codegen Runtime' }}</text>

            <rect x="552" y="70" width="180" height="88" rx="9" class="svg-node" />
            <text x="566" y="92" class="svg-mono svg-chip-tx">compileFieldSchema</text>
            <text x="566" y="110" class="svg-node-sub">{{ isKo ? '네이티브 Standard Schema v1' : 'Native Standard Schema v1' }}</text>
            <text x="566" y="128" class="svg-emerald-sub">{{ isKo ? 'Zod / Valibot 불필요' : 'No Zod / Valibot required' }}</text>
            <text x="566" y="146" class="svg-mono svg-muted-sm">hooks &amp; transforms registry</text>

            <rect x="744" y="70" width="180" height="88" rx="9" class="svg-node" />
            <text x="758" y="92" class="svg-mono svg-chip-tx">defineDatabaseFromYaml</text>
            <text x="758" y="110" class="svg-mono svg-muted-sm">loadDatabaseFromFile</text>
            <text x="758" y="128" class="svg-mono svg-muted-sm">seedDatabase(mode)</text>
            <text x="758" y="146" class="svg-emerald-sub">Admin · Web · Memory</text>

            <!-- Path B: Static Codegen -->
            <rect x="536" y="196" width="404" height="190" rx="13" class="svg-band-blue" />
            <rect x="552" y="210" width="146" height="20" rx="10" class="svg-badge-blue-bg" />
            <text x="625" y="223.5" text-anchor="middle" class="svg-mono svg-badge-blue-tx">PATH B · ./codegen</text>
            <text x="708" y="224" class="svg-blue-title">{{ isKo ? '정적 5종 아티팩트 & CI' : 'Static 5-Artifact & CI Gate' }}</text>

            <rect x="552" y="242" width="180" height="58" rx="9" class="svg-node" />
            <text x="566" y="264" class="svg-mono svg-chip-tx">models.gen.ts</text>
            <text x="566" y="282" class="svg-node-sub">Zod v4 / Valibot + defineModel</text>

            <rect x="744" y="242" width="180" height="58" rx="9" class="svg-node" />
            <text x="758" y="264" class="svg-mono svg-chip-tx">firestore.rules</text>
            <text x="758" y="282" class="svg-node-sub">read / create / update / delete</text>

            <rect x="552" y="312" width="180" height="58" rx="9" class="svg-node" />
            <text x="566" y="334" class="svg-mono svg-chip-tx">firestore.indexes.json</text>
            <text x="566" y="352" class="svg-node-sub">Composite + Field Overrides + TTL</text>

            <rect x="744" y="312" width="180" height="58" rx="9" class="svg-node" />
            <text x="758" y="334" class="svg-mono svg-chip-tx">fixtures.gen.ts</text>
            <text x="758" y="352" class="svg-node-sub">makeUser() · seed factories</text>
          </svg>
        </div>
      </div>
    </template>

    <!-- ================================================================
         6. RECIPES DECISION MAP
         ================================================================ -->
    <template v-else-if="variant === 'recipes-map'">
      <div class="dg-shell">
        <div class="dg-bar">
          <span class="dg-bar-tag">PATTERN SELECTOR</span>
          <span class="dg-bar-title">
            {{ isKo ? '프로덕션 워크플로별 추천 레시피 의사결정 지도' : 'Production Workflow → Recommended Recipe Decision Map' }}
          </span>
        </div>

        <div class="dg-scroll">
          <svg
            class="dg-svg"
            viewBox="0 0 960 320"
            role="img"
            :aria-label="isKo ? '레시피 선택 의사결정 지도' : 'Recipes decision map'"
          >
            <title>{{ isKo ? '레시피 선택 의사결정 지도' : 'Recipes decision map' }}</title>
            <defs>
              <marker id="rm-amber" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
                <path d="M0,1 L8,4 L0,7 Z" class="svg-fill-amber" />
              </marker>
              <marker id="rm-blue" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
                <path d="M0,1 L8,4 L0,7 Z" class="svg-fill-blue" />
              </marker>
              <marker id="rm-emerald" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
                <path d="M0,1 L8,4 L0,7 Z" class="svg-fill-emerald" />
              </marker>
            </defs>

            <!-- Hub -->
            <rect x="24" y="114" width="176" height="92" rx="13" class="svg-node-amber" />
            <text x="112" y="146" text-anchor="middle" class="svg-mono svg-node-title">Firestore Task</text>
            <text x="112" y="168" text-anchor="middle" class="svg-amber-sm">{{ isKo ? '요구사항 분류' : 'Choose by workload' }}</text>
            <text x="112" y="188" text-anchor="middle" class="svg-mono svg-muted-sm">10 copy-paste recipes</text>

            <!-- 3 branch connectors -->
            <path d="M200,136 C236,136 236,56 276,56" class="svg-edge-amber" marker-end="url(#rm-amber)" />
            <line x1="200" y1="160" x2="276" y2="160" class="svg-edge-blue" marker-end="url(#rm-blue)" />
            <path d="M200,184 C236,184 236,264 276,264" class="svg-edge-emerald" marker-end="url(#rm-emerald)" />

            <!-- Track 1: Modeling & Lifecycle -->
            <rect x="280" y="18" width="656" height="78" rx="11" class="svg-band-amber" />
            <text x="296" y="40" class="svg-zone-label">{{ isKo ? '모델링 & 라이프사이클' : 'MODELING & LIFECYCLE' }}</text>
            <rect x="296" y="50" width="194" height="34" rx="7" class="svg-node" />
            <text x="393" y="71" text-anchor="middle" class="svg-mono svg-chip-tx">#1 YAML + .extend()</text>
            <rect x="504" y="50" width="204" height="34" rx="7" class="svg-node" />
            <text x="606" y="71" text-anchor="middle" class="svg-mono svg-chip-tx">#3 Multi-Tenant Sub/Group</text>
            <rect x="722" y="50" width="198" height="34" rx="7" class="svg-node" />
            <text x="821" y="71" text-anchor="middle" class="svg-mono svg-chip-tx">#9 Transforms &amp; #10 Runtime</text>

            <!-- Track 2: Queries & Reads -->
            <rect x="280" y="120" width="656" height="78" rx="11" class="svg-band-blue" />
            <text x="296" y="142" class="svg-zone-label">{{ isKo ? '쿼리 · 페이지네이션 · 실시간 공존' : 'QUERIES · PAGINATION · REAL-TIME COEXISTENCE' }}</text>
            <rect x="296" y="152" width="194" height="34" rx="7" class="svg-node" />
            <text x="393" y="173" text-anchor="middle" class="svg-mono svg-chip-tx">#4 Cursor paginate()</text>
            <rect x="504" y="152" width="204" height="34" rx="7" class="svg-node" />
            <text x="606" y="173" text-anchor="middle" class="svg-mono svg-chip-tx">#7 QuerySpec &amp; Scopes</text>
            <rect x="722" y="152" width="198" height="34" rx="7" class="svg-node" />
            <text x="821" y="173" text-anchor="middle" class="svg-mono svg-chip-tx">#6 Raw onSnapshot Coexist</text>

            <!-- Track 3: Writes & Operations -->
            <rect x="280" y="222" width="656" height="78" rx="11" class="svg-band-emerald" />
            <text x="296" y="244" class="svg-zone-label">{{ isKo ? '서버 초기화 · 원자적 쓰기 · 복구' : 'SERVER INIT · ATOMIC WRITES · RECOVERY' }}</text>
            <rect x="296" y="254" width="194" height="34" rx="7" class="svg-node" />
            <text x="393" y="275" text-anchor="middle" class="svg-mono svg-chip-tx">#2 Admin Singleton API</text>
            <rect x="504" y="254" width="204" height="34" rx="7" class="svg-node" />
            <text x="606" y="275" text-anchor="middle" class="svg-mono svg-chip-tx">#5 Soft Delete &amp; Archive</text>
            <rect x="722" y="254" width="198" height="34" rx="7" class="svg-node" />
            <text x="821" y="275" text-anchor="middle" class="svg-mono svg-chip-tx">#8 Batch &amp; Transaction</text>
          </svg>
        </div>
      </div>
    </template>

    <!-- ================================================================
         7. COMPARISON MATRIX & COEXISTENCE ARCHITECTURE
         ================================================================ -->
    <template v-else-if="variant === 'comparison-matrix'">
      <div class="dg-shell">
        <div class="dg-hero-bar">
          <div class="dg-hero-top">
            <span class="dg-pill-amber">ECOSYSTEM COMPARISON · v0.6.0</span>
            <span class="dg-mono-muted">typed-firestore-odm vs Raw SDK vs Fireorm vs Typesaurus</span>
          </div>
          <div class="dg-hero-title">
            {{ isKo ? 'Firestore 생태계 역량 비교 및 점진적 공존 아키텍처' : 'Firestore Ecosystem Capability Matrix & Incremental Coexistence' }}
          </div>
          <div class="dg-hero-sub">
            {{
              isKo
                ? '기존 Firestore 인스턴스 위에 얇게 얹어 컬렉션 단위로 도입하며, onSnapshot·오프라인 캐시는 Raw SDK와 공존합니다'
                : 'Wraps your existing Firestore instance for collection-by-collection adoption while coexisting with raw onSnapshot & offline cache'
            }}
          </div>
        </div>

        <div class="dg-scroll">
          <svg
            class="dg-svg"
            viewBox="0 0 960 390"
            role="img"
            :aria-label="isKo ? '생태계 비교 및 공존 아키텍처' : 'Ecosystem comparison and coexistence architecture'"
          >
            <title>{{ isKo ? '생태계 비교 및 공존 아키텍처' : 'Ecosystem comparison and coexistence architecture' }}</title>
            <defs>
              <marker id="cm-amber" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
                <path d="M0,1 L8,4 L0,7 Z" class="svg-fill-amber" />
              </marker>
              <marker id="cm-blue" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
                <path d="M0,1 L8,4 L0,7 Z" class="svg-fill-blue" />
              </marker>
            </defs>

            <!-- Left: Capability Bars -->
            <rect x="20" y="18" width="540" height="354" rx="13" class="svg-band" />
            <text x="38" y="42" class="svg-zone-label">{{ isKo ? '핵심 역량 커버리지 (v0.6.0)' : 'CAPABILITY COVERAGE (v0.6.0)' }}</text>

            <!-- Column Headers -->
            <text x="304" y="66" text-anchor="middle" class="svg-mono svg-amber-sm">ODM</text>
            <text x="376" y="66" text-anchor="middle" class="svg-mono svg-muted-sm">Raw SDK</text>
            <text x="448" y="66" text-anchor="middle" class="svg-mono svg-muted-sm">Fireorm</text>
            <text x="520" y="66" text-anchor="middle" class="svg-mono svg-muted-sm">Typesaurus</text>

            <!-- Row 1 -->
            <rect x="34" y="78" width="512" height="38" rx="8" class="svg-node" />
            <text x="46" y="101" class="svg-chip-tx">Standard Schema v1 + Touched Update</text>
            <circle cx="304" cy="97" r="7" class="svg-fill-amber" />
            <circle cx="376" cy="97" r="5" fill="none" stroke="var(--vp-c-border)" stroke-width="2" />
            <circle cx="448" cy="97" r="5" class="svg-fill-muted" />
            <circle cx="520" cy="97" r="5" fill="none" stroke="var(--vp-c-border)" stroke-width="2" />

            <!-- Row 2 -->
            <rect x="34" y="124" width="512" height="38" rx="8" class="svg-node" />
            <text x="46" y="147" class="svg-chip-tx">Admin + Web + Memory {{ isKo ? '단일 계약' : 'Parity' }}</text>
            <circle cx="304" cy="143" r="7" class="svg-fill-amber" />
            <circle cx="376" cy="143" r="5" fill="none" stroke="var(--vp-c-border)" stroke-width="2" />
            <circle cx="448" cy="143" r="5" fill="none" stroke="var(--vp-c-border)" stroke-width="2" />
            <circle cx="520" cy="143" r="5" class="svg-fill-muted" />

            <!-- Row 3 -->
            <rect x="34" y="170" width="512" height="38" rx="8" class="svg-node" />
            <text x="46" y="193" class="svg-chip-tx">6-Mode Pipeline · Migrations · SoftDelete</text>
            <circle cx="304" cy="189" r="7" class="svg-fill-amber" />
            <circle cx="376" cy="189" r="5" fill="none" stroke="var(--vp-c-border)" stroke-width="2" />
            <circle cx="448" cy="189" r="5" class="svg-fill-muted" />
            <circle cx="520" cy="189" r="5" fill="none" stroke="var(--vp-c-border)" stroke-width="2" />

            <!-- Row 4 -->
            <rect x="34" y="216" width="512" height="38" rx="8" class="svg-node" />
            <text x="46" y="239" class="svg-chip-tx">YAML + Vite + 5-Artifact Codegen</text>
            <circle cx="304" cy="235" r="7" class="svg-fill-amber" />
            <circle cx="376" cy="235" r="5" fill="none" stroke="var(--vp-c-border)" stroke-width="2" />
            <circle cx="448" cy="235" r="5" fill="none" stroke="var(--vp-c-border)" stroke-width="2" />
            <circle cx="520" cy="235" r="5" fill="none" stroke="var(--vp-c-border)" stroke-width="2" />

            <!-- Row 5 -->
            <rect x="34" y="262" width="512" height="38" rx="8" class="svg-node" />
            <text x="46" y="285" class="svg-chip-tx">{{ isKo ? '실시간 onSnapshot · 오프라인 캐시' : 'Real-time onSnapshot · Offline Cache' }}</text>
            <circle cx="304" cy="281" r="5" fill="none" stroke="var(--vp-c-brand-1)" stroke-width="2" />
            <circle cx="376" cy="281" r="7" class="svg-fill-blue" />
            <circle cx="448" cy="281" r="5" fill="none" stroke="var(--vp-c-border)" stroke-width="2" />
            <circle cx="520" cy="281" r="7" class="svg-fill-blue" />

            <!-- Legend -->
            <circle cx="44" cy="336" r="5.5" class="svg-fill-amber" />
            <text x="56" y="340" class="svg-muted-sm">{{ isKo ? '1급 내장' : 'First-class' }}</text>
            <circle cx="132" cy="336" r="4.5" class="svg-fill-muted" />
            <text x="144" y="340" class="svg-muted-sm">{{ isKo ? '부분 지원' : 'Partial' }}</text>
            <circle cx="216" cy="336" r="4.5" fill="none" stroke="var(--vp-c-brand-1)" stroke-width="2" />
            <text x="228" y="340" class="svg-muted-sm">{{ isKo ? 'Raw SDK 공존 권장' : 'Coexist w/ Raw SDK' }}</text>
            <circle cx="384" cy="336" r="5.5" class="svg-fill-blue" />
            <text x="396" y="340" class="svg-muted-sm">{{ isKo ? '네이티브 SDK' : 'Native SDK' }}</text>

            <!-- Right: Coexistence Diagram -->
            <rect x="578" y="18" width="362" height="354" rx="13" class="svg-band-blue" />
            <text x="596" y="42" class="svg-zone-label">{{ isKo ? '점진적 도입 · 공존 레이어' : 'INCREMENTAL COEXISTENCE' }}</text>

            <rect x="596" y="60" width="326" height="50" rx="9" class="svg-node" />
            <text x="759" y="82" text-anchor="middle" class="svg-node-title">{{ isKo ? '애플리케이션 코드' : 'Application Code' }}</text>
            <text x="759" y="99" text-anchor="middle" class="svg-node-sub">{{ isKo ? '동일 컬렉션에 두 경로 안전 공존' : 'Both paths share the same collections' }}</text>

            <path d="M680,110 L680,144" class="svg-edge-amber" marker-end="url(#cm-amber)" />
            <path d="M838,110 L838,144" class="svg-edge-blue" marker-end="url(#cm-blue)" />

            <rect x="596" y="148" width="156" height="96" rx="10" class="svg-node-amber" />
            <text x="674" y="172" text-anchor="middle" class="svg-mono svg-node-title">ODM Layer</text>
            <text x="674" y="192" text-anchor="middle" class="svg-node-sub">{{ isKo ? '검증된 CRUD' : 'Validated CRUD' }}</text>
            <text x="674" y="210" text-anchor="middle" class="svg-node-sub">{{ isKo ? '엄격 쿼리 · 배치' : 'Strict queries' }}</text>
            <text x="674" y="228" text-anchor="middle" class="svg-amber-sm">Migrations / SoftDel</text>

            <rect x="766" y="148" width="156" height="96" rx="10" class="svg-node-blue" />
            <text x="844" y="172" text-anchor="middle" class="svg-mono svg-blue-title">Raw SDK</text>
            <text x="844" y="192" text-anchor="middle" class="svg-node-sub">onSnapshot()</text>
            <text x="844" y="210" text-anchor="middle" class="svg-node-sub">{{ isKo ? '오프라인 캐시' : 'Offline cache' }}</text>
            <text x="844" y="228" text-anchor="middle" class="svg-blue-sub">Vector Search</text>

            <path d="M674,244 L674,282" class="svg-edge-amber" marker-end="url(#cm-amber)" />
            <path d="M844,244 L844,282" class="svg-edge-blue" marker-end="url(#cm-blue)" />

            <rect x="596" y="286" width="326" height="68" rx="11" class="svg-dark-strip" />
            <text x="759" y="314" text-anchor="middle" class="svg-mono svg-dark-strip-tx">Shared Firestore Instance</text>
            <text x="759" y="335" text-anchor="middle" class="svg-mono svg-dark-strip-sub">getFirestore() · Same Auth · Same Rules</text>
          </svg>
        </div>
      </div>
    </template>
  </figure>
</template>
