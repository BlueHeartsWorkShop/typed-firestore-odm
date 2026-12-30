<script setup lang="ts">
import { computed } from 'vue';

type Locale = 'en' | 'ko';
type ManualVariant =
  | 'schema-evolution'
  | 'strip-algorithm'
  | 'read-decision'
  | 'paginate-bulk'
  | 'tx-lifecycle'
  | 'testing-pyramid';

const props = withDefaults(
  defineProps<{
    variant: ManualVariant;
    locale?: Locale;
  }>(),
  { locale: 'en' },
);

const isKo = computed(() => props.locale === 'ko');
</script>

<template>
  <figure class="dg-root">
    <!-- ================================================================
         1. SCHEMA SPLITTING & ZERO-DOWNTIME MIGRATION LIFECYCLE
         ================================================================ -->
    <template v-if="variant === 'schema-evolution'">
      <div class="dg-shell">
        <div class="dg-hero-bar">
          <div class="dg-hero-top">
            <span class="dg-pill-amber">SCHEMAS &amp; MIGRATIONS · v0.5.0</span>
            <span class="dg-mono-muted">src/converters/{pipeline,migrations,touched-validation}.ts</span>
          </div>
          <div class="dg-hero-title">
            {{ isKo ? '스키마 역할 분할 & 무중단 마이그레이션 파이프라인' : 'Schema Role Splitting & Zero-Downtime Migration Lifecycle' }}
          </div>
          <div class="dg-hero-sub">
            {{
              isKo
                ? 'create · set · get · fieldSchemas 경계 분리와 인메모리 지연 마이그레이션(v1→v2→v3) + 백필 전략'
                : 'Boundary-specific schemas (create, set, get, fieldSchemas) paired with in-memory lazy migrations & bulk backfill'
            }}
          </div>
        </div>

        <svg
          class="dg-svg"
          viewBox="0 0 960 350"
          role="img"
          :aria-label="isKo ? '스키마 분할 및 무중단 마이그레이션' : 'Schema splitting and zero-downtime migration'"
        >
          <defs>
            <marker id="se-amber" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
              <path d="M0,1 L8,4 L0,7 Z" class="svg-fill-amber" />
            </marker>
            <marker id="se-blue" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
              <path d="M0,1 L8,4 L0,7 Z" class="svg-fill-blue" />
            </marker>
            <marker id="se-emerald" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
              <path d="M0,1 L8,4 L0,7 Z" class="svg-fill-emerald" />
            </marker>
          </defs>

          <!-- Top: 4 Schema Roles -->
          <rect x="20" y="18" width="920" height="118" rx="13" class="svg-band-amber" />
          <text x="36" y="40" class="svg-zone-label">SCHEMA ROLES BY BOUNDARY</text>

          <rect x="36" y="54" width="206" height="68" rx="9" class="svg-node" />
          <text x="50" y="76" class="svg-mono svg-amber-sm">schemas.create ?? set ?? base</text>
          <text x="50" y="95" class="svg-node-sub">{{ isKo ? '필수 초기값 · 서버 타임스탬프 전' : 'Required init fields, pre-stamp' }}</text>
          <text x="50" y="112" class="svg-mono svg-muted-sm">mode: create</text>

          <rect x="256" y="54" width="206" height="68" rx="9" class="svg-node" />
          <text x="270" y="76" class="svg-mono svg-amber-sm">schemas.set ?? base</text>
          <text x="270" y="95" class="svg-node-sub">{{ isKo ? '보호 필드 제거 후 전체 교체 검증' : 'Full replace after protected strip' }}</text>
          <text x="270" y="112" class="svg-mono svg-muted-sm">mode: set (non-merge)</text>

          <rect x="476" y="54" width="212" height="68" rx="9" class="svg-node-blue" />
          <text x="490" y="76" class="svg-mono svg-blue-title">fieldSchemas (touched)</text>
          <text x="490" y="95" class="svg-node-sub">{{ isKo ? '부분 업데이트 접촉 경로만 검증' : 'Validates only touched dot-paths' }}</text>
          <text x="490" y="112" class="svg-mono svg-blue-sub">mode: update / merge set</text>

          <rect x="702" y="54" width="222" height="68" rx="9" class="svg-node-emerald" />
          <text x="716" y="76" class="svg-mono svg-emerald-sub">schemas.get ?? base</text>
          <text x="716" y="95" class="svg-node-sub">{{ isKo ? 'id · TimestampLike · 마이그레이션 후' : 'Includes id + TimestampLike' }}</text>
          <text x="716" y="112" class="svg-mono svg-muted-sm">mode: get</text>

          <!-- Bottom: Zero-Downtime Migration Track -->
          <rect x="20" y="156" width="920" height="176" rx="13" class="svg-band-blue" />
          <text x="36" y="178" class="svg-zone-label">
            {{ isKo ? 'ZERO-DOWNTIME EVOLUTION · 지연 읽기 마이그레이션 + 선택적 백필' : 'ZERO-DOWNTIME EVOLUTION · LAZY READ MIGRATIONS + OPTIONAL BACKFILL' }}
          </text>

          <rect x="36" y="196" width="166" height="72" rx="10" class="svg-node" />
          <text x="119" y="220" text-anchor="middle" class="svg-mono svg-node-title">Legacy Doc (v1)</text>
          <text x="119" y="238" text-anchor="middle" class="svg-node-sub">schemaVersion: 1</text>
          <text x="119" y="255" text-anchor="middle" class="svg-mono svg-muted-sm">{ fullName: 'Ada' }</text>

          <line x1="202" y1="232" x2="236" y2="232" class="svg-edge-blue" marker-end="url(#se-blue)" />

          <rect x="240" y="196" width="214" height="72" rx="10" class="svg-node-blue" />
          <text x="347" y="218" text-anchor="middle" class="svg-mono svg-blue-title">migrations: { 2, 3 }</text>
          <text x="347" y="237" text-anchor="middle" class="svg-node-sub">rename · copy · default · coerce · drop</text>
          <text x="347" y="255" text-anchor="middle" class="svg-blue-sub">{{ isKo ? '인메모리 순차 업그레이드 (쓰기 0회)' : 'In-memory ordered steps (0 writes)' }}</text>

          <line x1="454" y1="232" x2="488" y2="232" class="svg-edge-amber" marker-end="url(#se-amber)" />

          <rect x="492" y="196" width="186" height="72" rx="10" class="svg-node-amber" />
          <text x="585" y="218" text-anchor="middle" class="svg-mono svg-node-title">schemas.get (v3)</text>
          <text x="585" y="237" text-anchor="middle" class="svg-amber-sm">{{ isKo ? '최신 v3 형태로 검증 완료' : 'Validated as latest v3' }}</text>
          <text x="585" y="255" text-anchor="middle" class="svg-mono svg-muted-sm">{ displayName: 'Ada' }</text>

          <line x1="678" y1="232" x2="712" y2="232" class="svg-edge-emerald" marker-end="url(#se-emerald)" />

          <rect x="716" y="196" width="208" height="72" rx="10" class="svg-node-emerald" />
          <text x="820" y="218" text-anchor="middle" class="svg-mono svg-node-title">Batch Backfill</text>
          <text x="820" y="237" text-anchor="middle" class="svg-emerald-sub">stream() + bulkUpdate()</text>
          <text x="820" y="255" text-anchor="middle" class="svg-node-sub">{{ isKo ? '메모리 일정 · 500-op 청킹' : 'Bounded RAM · 500-op chunks' }}</text>

          <rect x="36" y="282" width="888" height="34" rx="8" class="svg-dark-strip" />
          <text x="480" y="303" text-anchor="middle" class="svg-mono svg-dark-strip-tx">
            {{
              isKo
                ? '안전 롤아웃 순서: ① 읽기 마이그레이션 배포 → ② 신규 쓰기 전환 → ③ stream()+bulkUpdate() 백필 → ④ 구 필드 제거'
                : 'Safe Rollout: (1) Deploy read migrations → (2) Dual/new writes → (3) stream()+bulkUpdate() backfill → (4) Drop legacy fields'
            }}
          </text>
        </svg>
      </div>
    </template>

    <!-- ================================================================
         2. STRIP UPDATE FIELDS ALGORITHM (Replaces Mermaid in schemas-and-migrations)
         ================================================================ -->
    <template v-else-if="variant === 'strip-algorithm'">
      <div class="dg-shell">
        <div class="dg-bar">
          <span class="dg-bar-tag">HOTPATH ALGORITHM</span>
          <span class="dg-bar-title">
            {{ isKo ? 'stripUpdateFields() O(1) 고속 경로 및 중첩 맵 가지치기 분기' : 'stripUpdateFields() O(1) Fast Path & Nested Map Pruning Graph' }}
          </span>
        </div>

        <svg
          class="dg-svg"
          viewBox="0 0 960 320"
          role="img"
          :aria-label="isKo ? 'stripUpdateFields 알고리즘 흐름도' : 'stripUpdateFields algorithm flowchart'"
        >
          <defs>
            <marker id="sa-amber" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
              <path d="M0,1 L8,4 L0,7 Z" class="svg-fill-amber" />
            </marker>
            <marker id="sa-emerald" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
              <path d="M0,1 L8,4 L0,7 Z" class="svg-fill-emerald" />
            </marker>
            <marker id="sa-red" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
              <path d="M0,1 L8,4 L0,7 Z" class="svg-fill-red" />
            </marker>
          </defs>

          <!-- Entry -->
          <rect x="24" y="114" width="154" height="68" rx="10" class="svg-node" />
          <text x="101" y="140" text-anchor="middle" class="svg-mono svg-node-title">Payload Entry</text>
          <text x="101" y="160" text-anchor="middle" class="svg-node-sub">excludedSet (O(1))</text>

          <line x1="178" y1="148" x2="214" y2="148" class="svg-edge-amber" marker-end="url(#sa-amber)" />

          <!-- Decision 1 -->
          <rect x="218" y="106" width="194" height="84" rx="10" class="svg-node-amber" />
          <text x="315" y="132" text-anchor="middle" class="svg-mono svg-node-title">hasNestedExclusions?</text>
          <text x="315" y="152" text-anchor="middle" class="svg-node-sub">{{ isKo ? '보호 필드에 점(.) 포함 여부' : 'Any dotted protected field?' }}</text>
          <text x="315" y="172" text-anchor="middle" class="svg-amber-sm">e.g. 'profile.email'</text>

          <!-- Branch NO (Fast Path) -->
          <path d="M315,106 L315,48 L452,48" class="svg-edge-emerald" marker-end="url(#sa-emerald)" />
          <rect x="330" y="28" width="96" height="20" rx="6" class="svg-label-pill" />
          <text x="378" y="42" text-anchor="middle" class="svg-mono svg-emerald-sub">No (Fast)</text>

          <rect x="456" y="18" width="224" height="60" rx="10" class="svg-node-emerald" />
          <text x="568" y="42" text-anchor="middle" class="svg-mono svg-node-title">Top-Level Key Scan</text>
          <text x="568" y="61" text-anchor="middle" class="svg-emerald-sub">{{ isKo ? '제외 키 없으면 제로카피 즉시 반환' : 'Zero-copy return if no match' }}</text>

          <line x1="680" y1="48" x2="726" y2="48" class="svg-edge-emerald" marker-end="url(#sa-emerald)" />
          <rect x="730" y="18" width="206" height="60" rx="10" class="svg-node" />
          <text x="833" y="42" text-anchor="middle" class="svg-mono svg-chip-tx">Return input (0 alloc)</text>
          <text x="833" y="61" text-anchor="middle" class="svg-node-sub">{{ isKo ? '또는 매칭 최상위 키만 필터' : 'or strip matched top keys' }}</text>

          <!-- Branch YES (Recursive) -->
          <path d="M315,190 L315,244 L452,244" class="svg-edge-amber" marker-end="url(#sa-amber)" />
          <rect x="330" y="224" width="106" height="20" rx="6" class="svg-label-pill" />
          <text x="383" y="238" text-anchor="middle" class="svg-mono svg-amber-sm">Yes (Deep)</text>

          <rect x="456" y="198" width="224" height="92" rx="10" class="svg-node-blue" />
          <text x="568" y="220" text-anchor="middle" class="svg-mono svg-blue-title">Recursive Plain-Obj Walk</text>
          <text x="568" y="239" text-anchor="middle" class="svg-node-sub">{{ isKo ? 'Date·Array·Sentinel은 그대로 보존' : 'Skip Date, Array, Sentinel' }}</text>
          <text x="568" y="257" text-anchor="middle" class="svg-node-sub">{{ isKo ? 'path === P || path.startsWith(P.)' : 'Match exact or prefix <P>.' }}</text>
          <text x="568" y="275" text-anchor="middle" class="svg-blue-sub">onImmutableUpdate: strip | error</text>

          <line x1="680" y1="244" x2="726" y2="244" class="svg-edge-amber" marker-end="url(#sa-amber)" />

          <rect x="730" y="198" width="206" height="92" rx="10" class="svg-node-amber" />
          <text x="833" y="220" text-anchor="middle" class="svg-mono svg-node-title">Empty Parent Prune</text>
          <text x="833" y="239" text-anchor="middle" class="svg-node-sub">{{ isKo ? '제거로 비워진 부모 맵 자동 생략' : 'Omit parent emptied by strip' }}</text>
          <text x="833" y="257" text-anchor="middle" class="svg-amber-sm">{{ isKo ? '호출자가 직접 넘긴 {}는 유지' : 'Preserve caller-passed {}' }}</text>
          <text x="833" y="275" text-anchor="middle" class="svg-mono svg-muted-sm">Prevents map wipe</text>
        </svg>
      </div>
    </template>

    <!-- ================================================================
         3. READ OPERATION COST & DECISION TREE (Replaces Mermaid in queries-and-performance)
         ================================================================ -->
    <template v-else-if="variant === 'read-decision'">
      <div class="dg-shell">
        <div class="dg-hero-bar">
          <div class="dg-hero-top">
            <span class="dg-pill-amber">QUERIES &amp; PERFORMANCE · COST MODEL</span>
            <span class="dg-mono-muted">Firestore Billing &amp; Read Primitive Selector</span>
          </div>
          <div class="dg-hero-title">
            {{ isKo ? '읽기 오퍼레이션 비용 최적화 의사결정 트리' : 'Read Operation Cost & Primitive Decision Tree' }}
          </div>
          <div class="dg-hero-sub">
            {{
              isKo
                ? '단건 조회·배치 조회·서버 집계·커서 페이지네이션·스트리밍 중 최소 Firestore 과금 경로 선택'
                : 'Choose the lowest-billing Firestore primitive across point reads, getMany, server aggregates, paginate(), and stream()'
            }}
          </div>
        </div>

        <svg
          class="dg-svg"
          viewBox="0 0 960 360"
          role="img"
          :aria-label="isKo ? '읽기 오퍼레이션 선택 트리' : 'Read operation decision tree'"
        >
          <defs>
            <marker id="rd-amber" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
              <path d="M0,1 L8,4 L0,7 Z" class="svg-fill-amber" />
            </marker>
            <marker id="rd-blue" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
              <path d="M0,1 L8,4 L0,7 Z" class="svg-fill-blue" />
            </marker>
            <marker id="rd-emerald" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
              <path d="M0,1 L8,4 L0,7 Z" class="svg-fill-emerald" />
            </marker>
          </defs>

          <!-- Root -->
          <rect x="24" y="138" width="166" height="80" rx="12" class="svg-node-amber" />
          <text x="107" y="168" text-anchor="middle" class="svg-mono svg-node-title">Read Workload</text>
          <text x="107" y="188" text-anchor="middle" class="svg-amber-sm">{{ isKo ? '접근 패턴 분류' : 'Classify access' }}</text>
          <text x="107" y="206" text-anchor="middle" class="svg-mono svg-muted-sm">Minimize billed reads</text>

          <!-- 4 Branches -->
          <path d="M190,152 C230,152 230,54 270,54" class="svg-edge-emerald" marker-end="url(#rd-emerald)" />
          <path d="M190,170 C230,170 230,136 270,136" class="svg-edge-blue" marker-end="url(#rd-blue)" />
          <path d="M190,188 C230,188 230,220 270,220" class="svg-edge-amber" marker-end="url(#rd-amber)" />
          <path d="M190,206 C230,206 230,304 270,304" class="svg-edge-blue" marker-end="url(#rd-blue)" />

          <!-- Row 1: IDs known -->
          <rect x="274" y="22" width="218" height="64" rx="10" class="svg-node" />
          <text x="290" y="45" class="svg-chip-tx">{{ isKo ? '문서 ID를 알고 있음' : 'Document ID(s) known' }}</text>
          <text x="290" y="65" class="svg-node-sub">{{ isKo ? '단건 또는 다건 키 조회' : 'Single or multi-key lookup' }}</text>
          <line x1="492" y1="54" x2="532" y2="54" class="svg-edge-emerald" marker-end="url(#rd-emerald)" />
          <rect x="536" y="22" width="400" height="64" rx="10" class="svg-node-emerald" />
          <text x="552" y="45" class="svg-mono svg-node-title">doc(id).get() · col.getMany(ids)</text>
          <text x="552" y="65" class="svg-emerald-sub">{{ isKo ? 'Admin: db.getAll 500청크 · Web: IN 30×20병렬 (최소 1 read/doc)' : 'Admin: db.getAll 500-chunks · Web: 30-ID IN × 20 parallel' }}</text>

          <!-- Row 2: Only count/sum/avg -->
          <rect x="274" y="104" width="218" height="64" rx="10" class="svg-node" />
          <text x="290" y="127" class="svg-chip-tx">{{ isKo ? '개수·합계·평균만 필요' : 'Need count / sum / average' }}</text>
          <text x="290" y="147" class="svg-node-sub">{{ isKo ? '문서 본문 불필요' : 'No document payloads needed' }}</text>
          <line x1="492" y1="136" x2="532" y2="136" class="svg-edge-blue" marker-end="url(#rd-blue)" />
          <rect x="536" y="104" width="400" height="64" rx="10" class="svg-node-blue" />
          <text x="552" y="127" class="svg-mono svg-blue-title">query.count() · query.aggregate(spec)</text>
          <text x="552" y="147" class="svg-blue-sub">{{ isKo ? '인덱스 엔트리 1,000건당 1 read 과금 (최대 99.9% 절감)' : '1 billed read per 1,000 index entries (up to 99.9% savings)' }}</text>

          <!-- Row 3: UI pagination -->
          <rect x="274" y="188" width="218" height="64" rx="10" class="svg-node" />
          <text x="290" y="211" class="svg-chip-tx">{{ isKo ? 'API / UI 목록 페이지네이션' : 'API / UI paginated listing' }}</text>
          <text x="290" y="231" class="svg-node-sub">{{ isKo ? '다음 페이지 커서 필요' : 'Needs nextCursor + hasMore' }}</text>
          <line x1="492" y1="220" x2="532" y2="220" class="svg-edge-amber" marker-end="url(#rd-amber)" />
          <rect x="536" y="188" width="400" height="64" rx="10" class="svg-node-amber" />
          <text x="552" y="211" class="svg-mono svg-node-title">query.paginate({ pageSize, cursor })</text>
          <text x="552" y="231" class="svg-amber-sm">{{ isKo ? '내부 limit(pageSize+1) · __name__ 결정적 타이브레이크' : 'Internal limit(pageSize+1) · deterministic __name__ tie-break' }}</text>

          <!-- Row 4: Full scan / backfill -->
          <rect x="274" y="272" width="218" height="64" rx="10" class="svg-node" />
          <text x="290" y="295" class="svg-chip-tx">{{ isKo ? '대용량 내보내기 / 백필' : 'Large export / migration backfill' }}</text>
          <text x="290" y="315" class="svg-node-sub">{{ isKo ? 'OOM 방지 필수' : 'Must stay memory-bounded' }}</text>
          <line x1="492" y1="304" x2="532" y2="304" class="svg-edge-blue" marker-end="url(#rd-blue)" />
          <rect x="536" y="272" width="400" height="64" rx="10" class="svg-node-blue" />
          <text x="552" y="295" class="svg-mono svg-blue-title">query.stream({ pageSize }) + bulkUpdate()</text>
          <text x="552" y="315" class="svg-blue-sub">{{ isKo ? 'AsyncIterable 청크 스트리밍 + 500-op 동시성 제어 쓰기' : 'AsyncIterable cursor chunks + 500-op concurrency-bounded writes' }}</text>
        </svg>
      </div>
    </template>

    <!-- ================================================================
         4. PAGINATION & BULK CHUNKING ENGINE
         ================================================================ -->
    <template v-else-if="variant === 'paginate-bulk'">
      <div class="dg-shell">
        <div class="dg-bar">
          <span class="dg-bar-tag">STREAMING &amp; BULK ENGINE</span>
          <span class="dg-bar-title">
            {{ isKo ? 'stream() → 500-op 청킹 → 부분 실패 복구(PartialBulkWriteError) 파이프라인' : 'stream() → 500-op Auto-Chunking → PartialBulkWriteError Recovery Pipeline' }}
          </span>
        </div>

        <svg
          class="dg-svg"
          viewBox="0 0 960 230"
          role="img"
          :aria-label="isKo ? '스트리밍 및 벌크 청킹 파이프라인' : 'Streaming and bulk chunking pipeline'"
        >
          <defs>
            <marker id="pb-amber" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
              <path d="M0,1 L8,4 L0,7 Z" class="svg-fill-amber" />
            </marker>
            <marker id="pb-emerald" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
              <path d="M0,1 L8,4 L0,7 Z" class="svg-fill-emerald" />
            </marker>
            <marker id="pb-red" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
              <path d="M0,1 L8,4 L0,7 Z" class="svg-fill-red" />
            </marker>
          </defs>

          <rect x="24" y="40" width="180" height="84" rx="10" class="svg-node-blue" />
          <text x="114" y="66" text-anchor="middle" class="svg-mono svg-blue-title">query.stream()</text>
          <text x="114" y="86" text-anchor="middle" class="svg-node-sub">pageSize: 100 (default)</text>
          <text x="114" y="104" text-anchor="middle" class="svg-blue-sub">O(pageSize) RAM</text>

          <line x1="204" y1="82" x2="238" y2="82" class="svg-edge-amber" marker-end="url(#pb-amber)" />

          <rect x="242" y="40" width="212" height="84" rx="10" class="svg-node-amber" />
          <text x="348" y="66" text-anchor="middle" class="svg-mono svg-node-title">Bulk Chunker</text>
          <text x="348" y="86" text-anchor="middle" class="svg-node-sub">chunkSize ≤ 500 (default 500)</text>
          <text x="348" y="104" text-anchor="middle" class="svg-amber-sm">concurrency: N (500/50/5)</text>

          <line x1="454" y1="82" x2="488" y2="82" class="svg-edge-amber" marker-end="url(#pb-amber)" />

          <rect x="492" y="40" width="194" height="84" rx="10" class="svg-node" />
          <text x="589" y="66" text-anchor="middle" class="svg-mono svg-node-title">WriteBatch Commits</text>
          <text x="589" y="86" text-anchor="middle" class="svg-node-sub">{{ isKo ? '청크 단위 원자적 커밋' : 'Atomic per chunk only' }}</text>
          <text x="589" y="104" text-anchor="middle" class="svg-mono svg-muted-sm">Chunk #1 · #2 · #3 …</text>

          <!-- Success & Partial Error split -->
          <path d="M686,62 L728,62 L728,44 L754,44" class="svg-edge-emerald" marker-end="url(#pb-emerald)" />
          <path d="M686,102 L728,102 L728,130 L754,130" class="svg-edge-red" marker-end="url(#pb-red)" />

          <rect x="758" y="18" width="178" height="54" rx="9" class="svg-node-emerald" />
          <text x="847" y="41" text-anchor="middle" class="svg-mono svg-emerald-sub">All Chunks OK</text>
          <text x="847" y="59" text-anchor="middle" class="svg-node-sub">return BulkWriteResult</text>

          <rect x="758" y="96" width="178" height="72" rx="9" class="svg-node-red" />
          <text x="847" y="118" text-anchor="middle" class="svg-mono svg-red-sm">PartialBulkWriteError</text>
          <text x="847" y="137" text-anchor="middle" class="svg-node-sub">completedChunks</text>
          <text x="847" y="154" text-anchor="middle" class="svg-node-sub">failedChunks[] → retry</text>

          <rect x="24" y="180" width="912" height="32" rx="8" class="svg-dark-strip" />
          <text x="480" y="200" text-anchor="middle" class="svg-mono svg-dark-strip-tx">
            {{
              isKo
                ? '주의: 벌크 작업은 청크 간 비원자적입니다 — 재시도 가능한 멱등(idempotent) 업데이트로 설계하고 failedChunks를 재실행하세요'
                : 'Note: Bulk ops are non-atomic across chunks — design idempotent updates and replay failedChunks on PartialBulkWriteError'
            }}
          </text>
        </svg>
      </div>
    </template>

    <!-- ================================================================
         5. TRANSACTION LIFECYCLE & ERROR RECOVERY PLAYBOOK
         ================================================================ -->
    <template v-else-if="variant === 'tx-lifecycle'">
      <div class="dg-shell">
        <div class="dg-hero-bar">
          <div class="dg-hero-top">
            <span class="dg-pill-amber">TRANSACTIONS · ERRORS · RECOVERY</span>
            <span class="dg-mono-muted">src/core/{transaction,bulk,archiving,errors}.ts</span>
          </div>
          <div class="dg-hero-title">
            {{ isKo ? '원자적 쓰기 선택 기준 & 트랜잭션 읽기-우선(Read-Before-Write) 모델' : 'Atomic Write Primitive Selector & Read-Before-Write Transaction Model' }}
          </div>
          <div class="dg-hero-sub">
            {{
              isKo
                ? '단건 쓰기 · db.batch(≤500) · db.transaction(OCC 재시도) · bulkWrite 경계와 에러 복구 분기'
                : 'Decision boundary across single writes, db.batch (≤500), db.transaction (OCC retries), and bulk chunking'
            }}
          </div>
        </div>

        <svg
          class="dg-svg"
          viewBox="0 0 960 350"
          role="img"
          :aria-label="isKo ? '트랜잭션 라이프사이클 및 쓰기 선택 모델' : 'Transaction lifecycle and write selection model'"
        >
          <defs>
            <marker id="tx-amber" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
              <path d="M0,1 L8,4 L0,7 Z" class="svg-fill-amber" />
            </marker>
            <marker id="tx-blue" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
              <path d="M0,1 L8,4 L0,7 Z" class="svg-fill-blue" />
            </marker>
            <marker id="tx-emerald" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
              <path d="M0,1 L8,4 L0,7 Z" class="svg-fill-emerald" />
            </marker>
            <marker id="tx-red" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
              <path d="M0,1 L8,4 L0,7 Z" class="svg-fill-red" />
            </marker>
          </defs>

          <!-- Top: Write Primitive Strip -->
          <rect x="20" y="18" width="920" height="106" rx="13" class="svg-band" />
          <text x="36" y="40" class="svg-zone-label">CHOOSE THE RIGHT WRITE PRIMITIVE</text>

          <rect x="36" y="52" width="206" height="58" rx="9" class="svg-node" />
          <text x="50" y="73" class="svg-mono svg-chip-tx">doc.create / update</text>
          <text x="50" y="92" class="svg-node-sub">{{ isKo ? '1개 문서 · 서버 센티넬 포함' : 'Single doc · atomic sentinels' }}</text>

          <rect x="256" y="52" width="212" height="58" rx="9" class="svg-node-blue" />
          <text x="270" y="73" class="svg-mono svg-blue-title">db.batch(fn)</text>
          <text x="270" y="92" class="svg-node-sub">{{ isKo ? '≤500 쓰기 · 읽기 의존성 없음' : '≤500 writes · no prior reads' }}</text>

          <rect x="482" y="52" width="220" height="58" rx="9" class="svg-node-amber" />
          <text x="496" y="73" class="svg-mono svg-node-title">db.transaction(fn)</text>
          <text x="496" y="92" class="svg-amber-sm">{{ isKo ? '읽기 후 조건부 원자적 쓰기' : 'Read-modify-write + OCC retry' }}</text>

          <rect x="716" y="52" width="208" height="58" rx="9" class="svg-node-emerald" />
          <text x="730" y="73" class="svg-mono svg-emerald-sub">bulkCreate / Update / Del</text>
          <text x="730" y="92" class="svg-node-sub">{{ isKo ? '>500건 자동 청킹 (비원자적)' : '>500 auto-chunk (non-atomic)' }}</text>

          <!-- Bottom: Transaction Read-Before-Write & Retry Loop -->
          <rect x="20" y="142" width="920" height="190" rx="13" class="svg-band-amber" />
          <text x="36" y="164" class="svg-zone-label">TRANSACTION EXECUTION &amp; RETRY LOOP</text>

          <rect x="36" y="182" width="186" height="78" rx="10" class="svg-node-blue" />
          <text x="129" y="206" text-anchor="middle" class="svg-mono svg-blue-title">Phase 1: ALL Reads</text>
          <text x="129" y="225" text-anchor="middle" class="svg-node-sub">tx.get / tx.getOrThrow</text>
          <text x="129" y="243" text-anchor="middle" class="svg-node-sub">tx.getMany([refs])</text>

          <line x1="222" y1="221" x2="258" y2="221" class="svg-edge-amber" marker-end="url(#tx-amber)" />

          <rect x="262" y="182" width="194" height="78" rx="10" class="svg-node" />
          <text x="359" y="206" text-anchor="middle" class="svg-mono svg-node-title">Phase 2: Pure Logic</text>
          <text x="359" y="225" text-anchor="middle" class="svg-node-sub">{{ isKo ? '외부 부작용(이메일/결제) 금지' : 'No external side effects' }}</text>
          <text x="359" y="243" text-anchor="middle" class="svg-amber-sm">{{ isKo ? '재시도 시 여러 번 실행됨' : 'May re-run on contention' }}</text>

          <line x1="456" y1="221" x2="492" y2="221" class="svg-edge-amber" marker-end="url(#tx-amber)" />

          <rect x="496" y="182" width="196" height="78" rx="10" class="svg-node-amber" />
          <text x="594" y="206" text-anchor="middle" class="svg-mono svg-node-title">Phase 3: Queue Writes</text>
          <text x="594" y="225" text-anchor="middle" class="svg-node-sub">tx.create / set / update</text>
          <text x="594" y="243" text-anchor="middle" class="svg-node-sub">tx.delete / tx.archive</text>

          <line x1="692" y1="221" x2="728" y2="221" class="svg-edge-emerald" marker-end="url(#tx-emerald)" />

          <rect x="732" y="182" width="192" height="78" rx="10" class="svg-node-emerald" />
          <text x="828" y="206" text-anchor="middle" class="svg-mono svg-emerald-sub">Atomic Commit</text>
          <text x="828" y="225" text-anchor="middle" class="svg-node-sub">{{ isKo ? '충돌 없으면 결과 반환' : 'Returns callback value' }}</text>
          <text x="828" y="243" text-anchor="middle" class="svg-mono svg-muted-sm">OdmObserver.onOperation</text>

          <!-- Contention retry loop back -->
          <path d="M828,260 L828,306 L129,306 L129,264" class="svg-edge-red-dashed" marker-end="url(#tx-red)" />
          <rect x="318" y="294" width="320" height="24" rx="7" class="svg-label-pill" />
          <text x="478" y="310" text-anchor="middle" class="svg-mono svg-red-sm">
            {{ isKo ? 'ABORTED / OCC 충돌 → 자동 재시도 (onRetry 발화)' : 'ABORTED / OCC conflict → auto retry (fires onRetry)' }}
          </text>
        </svg>
      </div>
    </template>

    <!-- ================================================================
         6. TESTING PYRAMID & DUAL-ADAPTER VERIFICATION
         ================================================================ -->
    <template v-else-if="variant === 'testing-pyramid'">
      <div class="dg-shell">
        <div class="dg-hero-bar">
          <div class="dg-hero-top">
            <span class="dg-pill-amber">TESTING &amp; BENCHMARKING · v0.5.0</span>
            <span class="dg-mono-muted">MemoryAdapter · YAML Seeds · Firestore Emulator · Vitest Bench</span>
          </div>
          <div class="dg-hero-title">
            {{ isKo ? '3단계 검증 피라미드: 초고속 단위 → 에뮬레이터 이중 어댑터 → 핫패스 벤치마크' : '3-Tier Verification Pyramid: Fast Unit → Dual-Adapter Emulator → Hotpath Bench' }}
          </div>
          <div class="dg-hero-sub">
            {{
              isKo
                ? 'MemoryAdapter로 ms 단위 피드백을 얻고, Firestore Emulator로 Admin+Web 규칙·색인·트랜잭션을 최종 검증합니다'
                : 'Sub-millisecond feedback on MemoryAdapter, real Rules/Indexes/Tx verification on Emulator, plus Vitest CPU benchmarks'
            }}
          </div>
        </div>

        <svg
          class="dg-svg"
          viewBox="0 0 960 300"
          role="img"
          :aria-label="isKo ? '3단계 테스트 검증 피라미드' : '3-tier testing verification pyramid'"
        >
          <defs>
            <marker id="tp-amber" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
              <path d="M0,1 L8,4 L0,7 Z" class="svg-fill-amber" />
            </marker>
            <marker id="tp-blue" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
              <path d="M0,1 L8,4 L0,7 Z" class="svg-fill-blue" />
            </marker>
          </defs>

          <!-- Tier 1 -->
          <rect x="24" y="24" width="286" height="206" rx="13" class="svg-node-emerald" />
          <rect x="40" y="40" width="94" height="20" rx="10" class="svg-badge-emerald-bg" />
          <text x="87" y="53.5" text-anchor="middle" class="svg-mono svg-badge-emerald-tx">TIER 1 · UNIT</text>
          <text x="40" y="84" class="svg-node-title">MemoryAdapter + YAML Seeds</text>
          <text x="40" y="106" class="svg-mono svg-emerald-sub">pnpm test (&lt; 1s)</text>
          <text x="40" y="132" class="svg-node-sub">• {{ isKo ? '네트워크·JDK 불필요, 테스트별 clear()' : 'Zero network/JDK, per-test clear()' }}</text>
          <text x="40" y="152" class="svg-node-sub">• {{ isKo ? '스키마·마이그레이션·필터·아카이브 검증' : 'Schemas, migrations, filters, archive' }}</text>
          <text x="40" y="172" class="svg-node-sub">• {{ isKo ? 'seedDatabase() / fixtures.gen.ts 활용' : 'seedDatabase() & fixtures.gen.ts' }}</text>
          <text x="40" y="206" class="svg-mono svg-muted-sm">Test double (no Rules/Indexes)</text>

          <line x1="310" y1="127" x2="334" y2="127" class="svg-edge-amber" marker-end="url(#tp-amber)" />

          <!-- Tier 2 -->
          <rect x="338" y="24" width="286" height="206" rx="13" class="svg-node-amber" />
          <rect x="354" y="40" width="126" height="20" rx="10" class="svg-badge-amber-bg" />
          <text x="417" y="53.5" text-anchor="middle" class="svg-mono svg-badge-amber-tx">TIER 2 · EMULATOR</text>
          <text x="354" y="84" class="svg-node-title">Admin + Web Dual-Adapter</text>
          <text x="354" y="106" class="svg-mono svg-amber-sm">pnpm test:emulator:exec</text>
          <text x="354" y="132" class="svg-node-sub">• {{ isKo ? '동일 스위트를 Admin & Web 양쪽 실행' : 'Same suite on Admin & Web SDKs' }}</text>
          <text x="354" y="152" class="svg-node-sub">• {{ isKo ? 'Zod v4 + Valibot 교차 검증' : 'Zod v4 + Valibot matrix' }}</text>
          <text x="354" y="172" class="svg-node-sub">• {{ isKo ? 'firestore.rules · 실제 Timestamp · OCC' : 'Real Rules, Timestamps, Tx OCC' }}</text>
          <text x="354" y="206" class="svg-mono svg-muted-sm">127.0.0.1:8080 · JDK 21+</text>

          <line x1="624" y1="127" x2="648" y2="127" class="svg-edge-blue" marker-end="url(#tp-blue)" />

          <!-- Tier 3 -->
          <rect x="652" y="24" width="284" height="206" rx="13" class="svg-node-blue" />
          <rect x="668" y="40" width="108" height="20" rx="10" class="svg-badge-blue-bg" />
          <text x="722" y="53.5" text-anchor="middle" class="svg-mono svg-badge-blue-tx">TIER 3 · BENCH</text>
          <text x="668" y="84" class="svg-blue-title">Vitest CPU Hotpath Bench</text>
          <text x="668" y="106" class="svg-mono svg-blue-sub">pnpm bench</text>
          <text x="668" y="132" class="svg-node-sub">• {{ isKo ? 'ConverterPipeline 제로카피 측정' : 'ConverterPipeline zero-copy ops/s' }}</text>
          <text x="668" y="152" class="svg-node-sub">• {{ isKo ? 'stripUpdateFields & Touched 검증' : 'stripUpdateFields & Touched cost' }}</text>
          <text x="668" y="172" class="svg-node-sub">• {{ isKo ? '네트워크 노이즈 배제한 순수 CPU 회귀' : 'Pure CPU regression (no network)' }}</text>
          <text x="668" y="206" class="svg-mono svg-muted-sm">tests/bench/*.bench.ts</text>

          <!-- Bottom CI bar -->
          <rect x="24" y="248" width="912" height="34" rx="8" class="svg-dark-strip" />
          <text x="480" y="269" text-anchor="middle" class="svg-mono svg-dark-strip-tx">
            CI Gate: pnpm check:release &amp;&amp; pnpm typecheck &amp;&amp; pnpm build &amp;&amp; pnpm test &amp;&amp; pnpm test:emulator:exec
          </text>
        </svg>
      </div>
    </template>
  </figure>
</template>
