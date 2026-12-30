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
    <template v-if="variant === 'schema-evolution'">
      <div class="dg-shell">
        <div class="dg-hero-bar">
          <div class="dg-hero-top">
            <span class="dg-pill-amber">SCHEMAS &amp; MIGRATIONS · v0.5.0</span>
            <span class="dg-mono-muted">src/converters/{pipeline,migrations,touched-validation}.ts</span>
          </div>
          <div class="dg-hero-title">
            {{ isKo ? '스키마의 역할과 마이그레이션' : 'Schema Roles and Migration' }}
          </div>
          <div class="dg-hero-sub">
            {{ isKo ? '작업별 검증 스키마를 선택하고 기존 문서는 읽기 시 변환하거나 별도 백필로 저장합니다.' : 'Choose a schema for each operation and migrate existing documents on read or through an explicit backfill.' }}
          </div>
        </div>
        <div class="dg-scroll">
          <svg
            class="dg-svg"
            viewBox="0 0 960 370"
            role="img"
            :aria-label="isKo ? '스키마의 역할과 읽기·백필 마이그레이션' : 'Schema roles, read migrations, and backfill'"
          >
            <title>{{ isKo ? '스키마의 역할과 읽기·백필 마이그레이션' : 'Schema roles, read migrations, and backfill' }}</title>
            <defs>
              <marker id="se-blue" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
                <path d="M0,1 L8,4 L0,7 Z" class="svg-fill-blue" />
              </marker>
            </defs>

            <rect x="20" y="18" width="920" height="126" rx="13" class="svg-band-amber" />
            <text x="36" y="40" class="svg-zone-label">{{ isKo ? '작업별 검증 스키마' : 'SCHEMA BY OPERATION' }}</text>
            <rect x="36" y="52" width="222" height="78" rx="10" class="svg-node" />
            <text x="50" y="77" class="svg-mono svg-node-title">schemas.create</text>
            <text x="50" y="96" class="svg-node-sub">{{ isKo ? '대체: schemas.set → schemas.base' : 'Fallback: schemas.set → schemas.base' }}</text>
            <text x="50" y="112" class="svg-node-sub">{{ isKo ? '자동 타임스탬프와 버전 기록 전 검증' : 'Validates before automatic stamps' }}</text>
            <rect x="270" y="52" width="202" height="78" rx="10" class="svg-node" />
            <text x="284" y="77" class="svg-mono svg-node-title">schemas.set</text>
            <text x="284" y="96" class="svg-node-sub">{{ isKo ? '대체 스키마: schemas.base' : 'Fallback: schemas.base' }}</text>
            <text x="284" y="112" class="svg-node-sub">{{ isKo ? '전체 교체 검증' : 'Validates full replacements' }}</text>
            <rect x="484" y="52" width="204" height="78" rx="10" class="svg-node-blue" />
            <text x="498" y="77" class="svg-mono svg-node-title">fieldSchemas</text>
            <text x="498" y="96" class="svg-node-sub">{{ isKo ? 'update 및 병합 set의' : 'Touched paths in update' }}</text>
            <text x="498" y="112" class="svg-node-sub">{{ isKo ? '변경 경로 검증' : 'and merge set' }}</text>
            <rect x="700" y="52" width="224" height="78" rx="10" class="svg-node-emerald" />
            <text x="714" y="77" class="svg-mono svg-node-title">schemas.get</text>
            <text x="714" y="96" class="svg-node-sub">{{ isKo ? '대체 스키마: schemas.base' : 'Fallback: schemas.base' }}</text>
            <text x="714" y="112" class="svg-node-sub">{{ isKo ? '읽기 파이프라인의 마지막 검증' : 'Final validation in the read pipeline' }}</text>

            <rect x="20" y="162" width="920" height="190" rx="13" class="svg-band-blue" />
            <text x="36" y="184" class="svg-zone-label">{{ isKo ? '읽기 시 지연 마이그레이션 · fromFirestoreGet()' : 'LAZY MIGRATION ON READ · fromFirestoreGet()' }}</text>
            <rect x="36" y="198" width="128" height="42" rx="10" class="svg-node-blue" />
            <text x="100" y="223" text-anchor="middle" class="svg-mono svg-chip-tx">applyMigrations</text>
            <line x1="164" y1="219" x2="179" y2="219" class="svg-edge-blue" marker-end="url(#se-blue)" />
            <rect x="184" y="198" width="108" height="42" rx="10" class="svg-node" />
            <text x="238" y="223" text-anchor="middle" class="svg-mono svg-chip-tx">injectId</text>
            <line x1="292" y1="219" x2="307" y2="219" class="svg-edge-blue" marker-end="url(#se-blue)" />
            <rect x="312" y="198" width="110" height="42" rx="10" class="svg-node" />
            <text x="367" y="223" text-anchor="middle" class="svg-mono svg-chip-tx">readFilters</text>
            <line x1="422" y1="219" x2="437" y2="219" class="svg-edge-blue" marker-end="url(#se-blue)" />
            <rect x="442" y="198" width="176" height="42" rx="10" class="svg-node" />
            <text x="530" y="223" text-anchor="middle" class="svg-mono svg-chip-tx">transforms[field].read</text>
            <line x1="618" y1="219" x2="633" y2="219" class="svg-edge-blue" marker-end="url(#se-blue)" />
            <rect x="638" y="198" width="128" height="42" rx="10" class="svg-node" />
            <text x="702" y="223" text-anchor="middle" class="svg-mono svg-chip-tx">hooks.afterRead</text>
            <line x1="766" y1="219" x2="781" y2="219" class="svg-edge-blue" marker-end="url(#se-blue)" />
            <rect x="786" y="198" width="138" height="42" rx="10" class="svg-node-blue" />
            <text x="855" y="223" text-anchor="middle" class="svg-mono svg-chip-tx">validateSchema</text>
            <text x="480" y="264" text-anchor="middle" class="svg-node-sub">
              {{ isKo ? '설정된 읽기 단계만 실행합니다. 마이그레이션은 메모리에서 버전 순으로 적용되며 검증을 꺼도 실행됩니다.' : 'Configured read steps run in order. Migrations run in memory in version order, even when validation is disabled.' }}
            </text>
            <text x="480" y="281" text-anchor="middle" class="svg-node-sub">
              {{ isKo ? '읽기만으로는 저장된 문서가 바뀌지 않습니다. 스키마 버전을 설정하면 create와 전체 set에 현재 버전이 기록됩니다.' : 'Reads leave stored documents unchanged. Creates and full sets stamp the current version when configured.' }}
            </text>
            <rect x="36" y="296" width="888" height="42" rx="8" class="svg-dark-strip" />
            <text x="480" y="314" text-anchor="middle" class="svg-dark-strip-tx">
              {{ isKo ? '일괄 마이그레이션 · stream()으로 순회하고 bulkUpdate()로 명시적으로 저장' : 'Eager backfill · scan with stream() and persist explicitly with bulkUpdate()' }}
            </text>
            <text x="480" y="330" text-anchor="middle" class="svg-dark-strip-sub">
              {{ isKo ? '새 필드로 쿼리하기 전에 바뀐 필드와 버전을 저장합니다.' : 'Persist changed fields and the version before querying on the new fields.' }}
            </text>
          </svg>
        </div>
      </div>
    </template>

    <template v-else-if="variant === 'strip-algorithm'">
      <div class="dg-shell">
        <div class="dg-bar">
          <span class="dg-bar-tag">UPDATE VALIDATION</span>
          <span class="dg-bar-title">{{ isKo ? '불변 필드 보호와 변경 경로 검증' : 'Immutable Field Guard and Touched-Path Validation' }}</span>
        </div>
        <div class="dg-scroll">
          <svg
            class="dg-svg"
            viewBox="0 0 960 382"
            role="img"
            :aria-label="isKo ? 'update의 불변 필드 보호, 경로 충돌 검사 및 부분 검증' : 'Update guard, path conflict detection, and partial validation'"
          >
            <title>{{ isKo ? 'update의 불변 필드 보호, 경로 충돌 검사 및 부분 검증' : 'Update guard, path conflict detection, and partial validation' }}</title>
            <defs>
              <marker id="sa-amber" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
                <path d="M0,1 L8,4 L0,7 Z" class="svg-fill-amber" />
              </marker>
            </defs>

            <rect x="20" y="18" width="920" height="124" rx="13" class="svg-band-amber" />
            <text x="36" y="40" class="svg-zone-label">{{ isKo ? 'update 입력 · 불변 필드 처리 후 경로 충돌 검사' : 'UPDATE INPUT · IMMUTABLE GUARD, THEN PATH CONFLICT CHECK' }}</text>
            <rect x="36" y="54" width="444" height="74" rx="10" class="svg-node-amber" />
            <text x="50" y="76" class="svg-mono svg-node-title">onImmutableUpdate</text>
            <text x="50" y="96" class="svg-node-sub">
              {{ isKo ? '\'error\': 불변 경로나 상위 맵을 쓰면 TypeError' : '\'error\': writing to an immutable path or its ancestor throws TypeError' }}
            </text>
            <text x="50" y="114" class="svg-node-sub">{{ isKo ? '\'strip\' (기본값): 불변 경로를 제거한 뒤 처리' : '\'strip\' (default): remove immutable paths and continue' }}</text>
            <line x1="480" y1="91" x2="519" y2="91" class="svg-edge-amber" marker-end="url(#sa-amber)" />
            <rect x="524" y="54" width="400" height="74" rx="10" class="svg-node" />
            <text x="538" y="79" class="svg-mono svg-node-title">assertNoPathConflicts()</text>
            <text x="538" y="98" class="svg-node-sub">{{ isKo ? '보호 경로를 제거한 뒤 상위·하위 경로의 충돌을 검사' : 'Check for ancestor–descendant conflicts after stripping' }}</text>
            <text x="538" y="114" class="svg-node-sub">{{ isKo ? '예: \'a\'와 \'a.b\'가 남으면 TypeError' : 'Example: surviving keys \'a\' and \'a.b\' throw TypeError' }}</text>

            <rect x="20" y="160" width="920" height="134" rx="13" class="svg-band-blue" />
            <text x="36" y="182" class="svg-zone-label">{{ isKo ? 'stripUpdateFields() · 경로별 처리' : 'stripUpdateFields() · PATH HANDLING' }}</text>
            <rect x="36" y="195" width="270" height="66" rx="10" class="svg-node" />
            <text x="50" y="220" class="svg-node-title">{{ isKo ? '보호 경로 검사' : 'Check protected paths' }}</text>
            <text x="50" y="239" class="svg-node-sub">{{ isKo ? '키를 순회하고 제외 경로와 그 하위 경로를 제거' : 'Drop excluded paths and their descendants' }}</text>
            <rect x="320" y="195" width="288" height="66" rx="10" class="svg-node-amber" />
            <text x="334" y="220" class="svg-node-title">{{ isKo ? '전체 맵 교체 보호' : 'Guard whole-map replacements' }}</text>
            <text x="334" y="239" class="svg-node-sub">{{ isKo ? '보호된 하위 필드가 있으면 부모 경로 제거' : 'Update drops parents of protected fields' }}</text>
            <rect x="622" y="195" width="302" height="66" rx="10" class="svg-node-blue" />
            <text x="636" y="220" class="svg-node-title">{{ isKo ? '중첩 맵 가지치기 · 병합 set' : 'Nested pruning · merge set' }}</text>
            <text x="636" y="239" class="svg-node-sub">{{ isKo ? '관련 맵만 순회하고 제거로 비워진 부모는 생략' : 'Recurse into relevant maps and omit emptied parents' }}</text>
            <text x="480" y="279" text-anchor="middle" class="svg-node-sub">
              {{ isKo ? '중첩 제외 경로가 없으면 키만 순회합니다. 제거할 경로가 없으면 원본을 반환합니다.' : 'Without nested exclusions, stripping scans keys without recursion. If nothing changes, it returns the input.' }}
            </text>

            <rect x="20" y="312" width="920" height="52" rx="8" class="svg-dark-strip" />
            <text x="480" y="334" text-anchor="middle" class="svg-dark-strip-tx">
              {{ isKo ? '쓰기 필터·변환·훅 처리 후 필요 시 보호 규칙과 충돌 검사를 다시 적용' : 'Recheck protection and path conflicts after write filters, transforms, or hooks when applicable' }}
            </text>
            <text x="480" y="350" text-anchor="middle" class="svg-dark-strip-sub">
              {{ isKo ? '설정에 따라 남은 변경 경로를 fieldSchemas로 검증하고 수정 시각을 추가합니다.' : 'Validate surviving paths with fieldSchemas and append the update timestamp when enabled.' }}
            </text>
          </svg>
        </div>
      </div>
    </template>

    <template v-else-if="variant === 'read-decision'">
      <div class="dg-shell">
        <div class="dg-hero-bar">
          <div class="dg-hero-top">
            <span class="dg-pill-amber">QUERIES &amp; PERFORMANCE</span>
            <span class="dg-mono-muted">src/core/{document,collection,query}.ts</span>
          </div>
          <div class="dg-hero-title">
            {{ isKo ? '조회 목적에 맞는 API 선택' : 'Choose a Read API' }}
          </div>
          <div class="dg-hero-sub">
            {{ isKo ? '문서 ID, 검색 조건, 필요한 결과 형태에 따라 읽기 API를 선택합니다.' : 'Choose by document ID, query constraints, and the result you need.' }}
          </div>
        </div>
        <div class="dg-scroll">
          <svg
            class="dg-svg"
            viewBox="0 0 960 414"
            role="img"
            :aria-label="isKo ? '읽기 목적에 따른 Firestore ODM API 선택' : 'Firestore ODM read APIs by workload'"
          >
            <title>{{ isKo ? '읽기 목적에 따른 Firestore ODM API 선택' : 'Firestore ODM read APIs by workload' }}</title>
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
            <rect x="24" y="171" width="174" height="72" rx="10" class="svg-node-amber" />
            <text x="111" y="196" text-anchor="middle" class="svg-node-title">{{ isKo ? '조회 목적' : 'Read workload' }}</text>
            <text x="111" y="215" text-anchor="middle" class="svg-node-sub">{{ isKo ? '필요한 결과는?' : 'What do you need?' }}</text>

            <path d="M198,182 C233,182 235,64 269,64" class="svg-edge-emerald" marker-end="url(#rd-emerald)" />
            <rect x="274" y="18" width="220" height="92" rx="10" class="svg-node" />
            <text x="288" y="43" class="svg-node-title">{{ isKo ? '문서 ID를 알고 있음' : 'Known document IDs' }}</text>
            <text x="288" y="62" class="svg-node-sub">{{ isKo ? '단건 또는 여러 건 조회' : 'Fetch one or many documents' }}</text>
            <line x1="494" y1="64" x2="527" y2="64" class="svg-edge-emerald" marker-end="url(#rd-emerald)" />
            <rect x="532" y="18" width="404" height="92" rx="10" class="svg-node-emerald" />
            <text x="546" y="43" class="svg-mono svg-node-title">doc(id).get() · col.getMany(ids)</text>
            <text x="546" y="62" class="svg-node-sub">{{ isKo ? 'Admin: db.getAll()에 최대 500개씩 전달' : 'Admin: db.getAll() in batches of up to 500' }}</text>
            <text x="546" y="78" class="svg-node-sub">{{ isKo ? 'Web batchGetStrategy: \'getDoc\' (기본값) 또는 \'inQuery\'' : 'Web batchGetStrategy: \'getDoc\' (default) or \'inQuery\'' }}</text>
            <text x="546" y="94" class="svg-node-sub">{{ isKo ? '\'inQuery\': 컬렉션별 쿼리당 ID 최대 30개' : '\'inQuery\': up to 30 IDs per query within each collection' }}</text>

            <path d="M198,194 C233,194 235,149 269,149" class="svg-edge-blue" marker-end="url(#rd-blue)" />
            <rect x="274" y="120" width="220" height="58" rx="10" class="svg-node" />
            <text x="288" y="145" class="svg-node-title">{{ isKo ? '조건에 맞는 문서' : 'Matching documents' }}</text>
            <text x="288" y="164" class="svg-node-sub">{{ isKo ? '필터·정렬·개수 제한' : 'Filter, sort, and limit' }}</text>
            <line x1="494" y1="149" x2="527" y2="149" class="svg-edge-blue" marker-end="url(#rd-blue)" />
            <rect x="532" y="120" width="404" height="58" rx="10" class="svg-node-blue" />
            <text x="546" y="145" class="svg-mono svg-node-title">col.query().where(…).get()</text>
            <text x="546" y="164" class="svg-node-sub">{{ isKo ? '쿼리 조건에 맞는 문서를 반환' : 'Returns the documents matching the query' }}</text>

            <path d="M198,206 C233,206 235,217 269,217" class="svg-edge-emerald" marker-end="url(#rd-emerald)" />
            <rect x="274" y="188" width="220" height="58" rx="10" class="svg-node" />
            <text x="288" y="213" class="svg-node-title">{{ isKo ? '집계값만 필요' : 'Aggregate values' }}</text>
            <text x="288" y="232" class="svg-node-sub">{{ isKo ? '개수·합계·평균' : 'Count, sum, or average' }}</text>
            <line x1="494" y1="217" x2="527" y2="217" class="svg-edge-emerald" marker-end="url(#rd-emerald)" />
            <rect x="532" y="188" width="404" height="58" rx="10" class="svg-node-emerald" />
            <text x="546" y="213" class="svg-mono svg-node-title">query.count() · query.aggregate(spec)</text>
            <text x="546" y="232" class="svg-node-sub">{{ isKo ? 'Admin·Web은 서버 집계를 사용' : 'Admin and Web use server-side aggregates' }}</text>

            <path d="M198,218 C233,218 235,285 269,285" class="svg-edge-amber" marker-end="url(#rd-amber)" />
            <rect x="274" y="256" width="220" height="58" rx="10" class="svg-node" />
            <text x="288" y="281" class="svg-node-title">{{ isKo ? '목록을 페이지로 조회' : 'Page through a list' }}</text>
            <text x="288" y="300" class="svg-node-sub">{{ isKo ? '다음 페이지를 요청' : 'Request the next page' }}</text>
            <line x1="494" y1="285" x2="527" y2="285" class="svg-edge-amber" marker-end="url(#rd-amber)" />
            <rect x="532" y="256" width="404" height="58" rx="10" class="svg-node-amber" />
            <text x="546" y="281" class="svg-mono svg-node-title">query.paginate({ pageSize, cursor })</text>
            <text x="546" y="300" class="svg-node-sub">{{ isKo ? 'items, nextCursor, hasMore 반환' : 'Returns items, nextCursor, and hasMore' }}</text>

            <path d="M198,230 C233,230 235,360 269,360" class="svg-edge-blue" marker-end="url(#rd-blue)" />
            <rect x="274" y="324" width="220" height="72" rx="10" class="svg-node" />
            <text x="288" y="349" class="svg-node-title">{{ isKo ? '문서를 순차 처리' : 'Process results incrementally' }}</text>
            <text x="288" y="368" class="svg-node-sub">{{ isKo ? '내보내기 또는 백필' : 'Export or backfill' }}</text>
            <line x1="494" y1="360" x2="527" y2="360" class="svg-edge-blue" marker-end="url(#rd-blue)" />
            <rect x="532" y="324" width="404" height="72" rx="10" class="svg-node-blue" />
            <text x="546" y="349" class="svg-mono svg-node-title">query.stream()</text>
            <text x="546" y="368" class="svg-node-sub">pageSize · signal · maxPages · maxItems</text>
            <text x="546" y="384" class="svg-node-sub">{{ isKo ? '커서로 페이지를 가져와 문서를 하나씩 전달' : 'Fetches cursor pages and yields individual documents' }}</text>
          </svg>
        </div>
      </div>
    </template>

    <template v-else-if="variant === 'paginate-bulk'">
      <div class="dg-shell">
        <div class="dg-bar">
          <span class="dg-bar-tag">PAGINATION &amp; BULK WRITES</span>
          <span class="dg-bar-title">{{ isKo ? '커서 페이지네이션, 스트리밍, 벌크 쓰기' : 'Cursor Pagination, Streaming, and Bulk Writes' }}</span>
        </div>
        <div class="dg-scroll">
          <svg
            class="dg-svg"
            viewBox="0 0 960 400"
            role="img"
            :aria-label="isKo ? '커서 페이지의 반복 조회와 벌크 쓰기 청크 처리' : 'Cursor page iteration and chunked bulk writes'"
          >
            <title>{{ isKo ? '커서 페이지의 반복 조회와 벌크 쓰기 청크 처리' : 'Cursor page iteration and chunked bulk writes' }}</title>
            <defs>
              <marker id="pb-blue" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
                <path d="M0,1 L8,4 L0,7 Z" class="svg-fill-blue" />
              </marker>
              <marker id="pb-amber" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
                <path d="M0,1 L8,4 L0,7 Z" class="svg-fill-amber" />
              </marker>
              <marker id="pb-red" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
                <path d="M0,1 L8,4 L0,7 Z" class="svg-fill-red" />
              </marker>
            </defs>

            <rect x="20" y="18" width="920" height="132" rx="13" class="svg-band-blue" />
            <text x="36" y="40" class="svg-zone-label">{{ isKo ? '읽기 · 커서로 다음 페이지 요청' : 'READ · FETCH THE NEXT CURSOR PAGE' }}</text>
            <rect x="36" y="54" width="286" height="80" rx="10" class="svg-node-blue" />
            <text x="50" y="79" class="svg-mono svg-node-title">paginate({ pageSize, cursor })</text>
            <text x="50" y="98" class="svg-node-sub">startAfter(…cursor) · limit(pageSize + 1)</text>
            <text x="50" y="114" class="svg-node-sub">{{ isKo ? '정렬에 __name__이 없으면 끝에 추가' : 'Appends __name__ if absent from ordering' }}</text>
            <line x1="322" y1="94" x2="345" y2="94" class="svg-edge-blue" marker-end="url(#pb-blue)" />
            <rect x="350" y="54" width="276" height="80" rx="10" class="svg-node" />
            <text x="364" y="79" class="svg-mono svg-node-title">{ items, nextCursor, hasMore }</text>
            <text x="364" y="98" class="svg-node-sub">{{ isKo ? '여분 문서로 hasMore를 확인' : 'Uses the extra row to detect hasMore' }}</text>
            <text x="364" y="114" class="svg-node-sub">{{ isKo ? '다음 커서는 현재 페이지의 마지막 스냅샷 기준' : 'Next cursor uses the last page snapshot' }}</text>
            <line x1="626" y1="94" x2="649" y2="94" class="svg-edge-blue" marker-end="url(#pb-blue)" />
            <rect x="654" y="54" width="270" height="80" rx="10" class="svg-node-blue" />
            <text x="668" y="79" class="svg-mono svg-node-title">stream(options)</text>
            <text x="668" y="98" class="svg-node-sub">{{ isKo ? 'pageSize 기본값 100 · signal로 중단 확인' : 'pageSize defaults to 100 · checks signal' }}</text>
            <text x="668" y="114" class="svg-node-sub">{{ isKo ? 'maxPages · maxItems로 상한 지정' : 'Bound work with maxPages and maxItems' }}</text>

            <rect x="20" y="168" width="920" height="156" rx="13" class="svg-band-amber" />
            <text x="36" y="190" class="svg-zone-label">{{ isKo ? '쓰기 · bulkUpdate() / bulkDelete()' : 'WRITE · bulkUpdate() / bulkDelete()' }}</text>
            <rect x="36" y="205" width="274" height="103" rx="10" class="svg-node-amber" />
            <text x="50" y="230" class="svg-mono svg-node-title">chunkSize · concurrency</text>
            <text x="50" y="249" class="svg-node-sub">{{ isKo ? '먼저 전체 입력을 검증' : 'Validate all inputs before committing' }}</text>
            <text x="50" y="265" class="svg-node-sub">{{ isKo ? '어댑터 한도 내에서 최대 500개로 분할' : 'Split at the adapter limit, capped at 500' }}</text>
            <text x="50" y="281" class="svg-node-sub">{{ isKo ? '기본 concurrency: 1' : 'Default concurrency: 1' }}</text>
            <line x1="310" y1="256" x2="337" y2="256" class="svg-edge-amber" marker-end="url(#pb-amber)" />
            <rect x="342" y="205" width="252" height="103" rx="10" class="svg-node" />
            <text x="356" y="230" class="svg-mono svg-node-title">batch.commit()</text>
            <text x="356" y="249" class="svg-node-sub">{{ isKo ? '청크마다 독립적으로 원자적 커밋' : 'One atomic commit per chunk' }}</text>
            <text x="356" y="265" class="svg-node-sub">MAX_BATCH_WRITES = 500</text>
            <text x="356" y="281" class="svg-node-sub">{{ isKo ? '모두 성공하면 Promise<void> 완료' : 'Resolves with void if all chunks succeed' }}</text>
            <line x1="594" y1="256" x2="621" y2="256" class="svg-edge-red" marker-end="url(#pb-red)" />
            <rect x="626" y="205" width="298" height="103" rx="10" class="svg-node-red" />
            <text x="640" y="230" class="svg-mono svg-node-title">PartialBulkWriteError</text>
            <text x="640" y="249" class="svg-node-sub">{{ isKo ? '성공한 ID: succeededIds' : 'Committed IDs: succeededIds' }}</text>
            <text x="640" y="265" class="svg-node-sub">{{ isKo ? '실패한 청크: failedChunks' : 'Failed batches: failedChunks' }}</text>
            <text x="640" y="281" class="svg-node-sub">{{ isKo ? '시도하지 않은 ID: skippedIds' : 'Unattempted IDs: skippedIds' }}</text>

            <rect x="20" y="342" width="920" height="40" rx="8" class="svg-dark-strip" />
            <text x="480" y="363" text-anchor="middle" class="svg-dark-strip-tx">
              {{ isKo ? '부분 실패 시 커밋 여부와 쓰기의 멱등성을 확인한 뒤 재시도 범위를 정합니다.' : 'After a partial failure, check commit status and write idempotency before retrying.' }}
            </text>
          </svg>
        </div>
      </div>
    </template>

    <template v-else-if="variant === 'tx-lifecycle'">
      <div class="dg-shell">
        <div class="dg-hero-bar">
          <div class="dg-hero-top">
            <span class="dg-pill-amber">TRANSACTIONS &amp; ERRORS</span>
            <span class="dg-mono-muted">src/core/{database,transaction,errors}.ts · src/adapters/web.ts</span>
          </div>
          <div class="dg-hero-title">
            {{ isKo ? '트랜잭션 실행 순서와 오류 처리' : 'Transaction Order and Error Handling' }}
          </div>
          <div class="dg-hero-sub">
            {{ isKo ? '트랜잭션에서는 읽기를 끝낸 뒤 쓰기를 등록합니다. Web의 create()는 존재 여부도 검사합니다.' : 'Finish transaction reads before queuing writes. Web create() also checks document existence.' }}
          </div>
        </div>
        <div class="dg-scroll">
          <svg
            class="dg-svg"
            viewBox="0 0 960 590"
            role="img"
            :aria-label="isKo ? '트랜잭션의 읽기 우선 규칙, Web create 승격 및 오류 계층' : 'Transaction read-before-write rule, Web create promotion, and error hierarchy'"
          >
            <title>{{ isKo ? '트랜잭션의 읽기 우선 규칙, Web create 승격 및 오류 계층' : 'Transaction read-before-write rule, Web create promotion, and error hierarchy' }}</title>
            <defs>
              <marker id="tl-amber" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
                <path d="M0,1 L8,4 L0,7 Z" class="svg-fill-amber" />
              </marker>
              <marker id="tl-blue" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
                <path d="M0,1 L8,4 L0,7 Z" class="svg-fill-blue" />
              </marker>
              <marker id="tl-red" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
                <path d="M0,1 L8,4 L0,7 Z" class="svg-fill-red" />
              </marker>
              <marker id="tl-emerald" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
                <path d="M0,1 L8,4 L0,7 Z" class="svg-fill-emerald" />
              </marker>
            </defs>

            <rect x="20" y="18" width="920" height="98" rx="13" class="svg-band" />
            <text x="36" y="40" class="svg-zone-label">{{ isKo ? '작업에 맞는 쓰기 API' : 'WRITE API BY WORKLOAD' }}</text>
            <rect x="36" y="50" width="206" height="54" rx="10" class="svg-node" />
            <text x="50" y="75" class="svg-mono svg-node-title">doc.update()</text>
            <text x="50" y="94" class="svg-node-sub">{{ isKo ? '문서 한 건 수정' : 'Update a single document' }}</text>
            <rect x="256" y="50" width="212" height="54" rx="10" class="svg-node-blue" />
            <text x="270" y="75" class="svg-mono svg-node-title">db.batch(fn)</text>
            <text x="270" y="94" class="svg-node-sub">{{ isKo ? '여러 쓰기를 한 번에 커밋' : 'Commit writes together' }}</text>
            <rect x="482" y="50" width="220" height="54" rx="10" class="svg-node-amber" />
            <text x="496" y="75" class="svg-mono svg-node-title">db.transaction(fn)</text>
            <text x="496" y="94" class="svg-node-sub">{{ isKo ? '읽은 값에 따라 쓰기' : 'Write based on reads' }}</text>
            <rect x="716" y="50" width="208" height="54" rx="10" class="svg-node-emerald" />
            <text x="730" y="75" class="svg-mono svg-node-title">bulkUpdate()</text>
            <text x="730" y="94" class="svg-node-sub">{{ isKo ? '여러 배치로 나눠 처리' : 'Split work into batches' }}</text>

            <rect x="20" y="128" width="920" height="148" rx="13" class="svg-band-amber" />
            <text x="36" y="150" class="svg-zone-label">{{ isKo ? 'db.transaction(fn) · 읽기 후 쓰기' : 'db.transaction(fn) · READS BEFORE WRITES' }}</text>
            <rect x="36" y="163" width="198" height="66" rx="10" class="svg-node-blue" />
            <text x="50" y="188" class="svg-node-title">{{ isKo ? '문서 읽기' : 'Read documents' }}</text>
            <text x="50" y="207" class="svg-node-sub">tx.get() · tx.getMany()</text>
            <line x1="234" y1="196" x2="260" y2="196" class="svg-edge-amber" marker-end="url(#tl-amber)" />
            <rect x="265" y="163" width="198" height="66" rx="10" class="svg-node" />
            <text x="279" y="188" class="svg-node-title">{{ isKo ? '쓰기 여부 결정' : 'Decide what to write' }}</text>
            <text x="279" y="207" class="svg-node-sub">{{ isKo ? '콜백은 다시 실행될 수 있음' : 'The callback may run again' }}</text>
            <line x1="463" y1="196" x2="489" y2="196" class="svg-edge-amber" marker-end="url(#tl-amber)" />
            <rect x="494" y="163" width="198" height="66" rx="10" class="svg-node-amber" />
            <text x="508" y="188" class="svg-node-title">{{ isKo ? '쓰기 등록' : 'Queue writes' }}</text>
            <text x="508" y="207" class="svg-node-sub">tx.create() · tx.update()</text>
            <line x1="692" y1="196" x2="718" y2="196" class="svg-edge-emerald" marker-end="url(#tl-emerald)" />
            <rect x="723" y="163" width="201" height="66" rx="10" class="svg-node-emerald" />
            <text x="737" y="188" class="svg-node-title">{{ isKo ? '원자적 커밋' : 'Commit atomically' }}</text>
            <text x="737" y="207" class="svg-node-sub">{{ isKo ? '성공하면 콜백 결과 반환' : 'Returns the callback result' }}</text>
            <path d="M823,229 V253 H135 V233" class="svg-edge-red-dashed" marker-end="url(#tl-red)" />
            <rect x="307" y="242" width="346" height="22" rx="7" class="svg-label-pill" />
            <text x="480" y="257" text-anchor="middle" class="svg-red-sm">{{ isKo ? '충돌 시 어댑터가 콜백을 다시 실행할 수 있음' : 'An adapter may retry the callback on contention' }}</text>

            <rect x="20" y="294" width="920" height="130" rx="13" class="svg-band-blue" />
            <text x="36" y="316" class="svg-zone-label">{{ isKo ? 'Web · create()가 있는 배치는 트랜잭션으로 커밋' : 'WEB · BATCHES WITH create() COMMIT VIA A TRANSACTION' }}</text>
            <rect x="36" y="330" width="254" height="78" rx="10" class="svg-node-blue" />
            <text x="50" y="355" class="svg-mono svg-node-title">runTransaction()</text>
            <text x="50" y="374" class="svg-node-sub">{{ isKo ? '단건 create()에도 적용' : 'Also used for standalone create()' }}</text>
            <text x="50" y="390" class="svg-node-sub">{{ isKo ? '쓰기 전에 전제 조건 검사' : 'Checks preconditions before writes' }}</text>
            <line x1="290" y1="369" x2="324" y2="369" class="svg-edge-blue" marker-end="url(#tl-blue)" />
            <rect x="329" y="330" width="258" height="78" rx="10" class="svg-node" />
            <text x="343" y="355" class="svg-mono svg-node-title">Promise.all(…)</text>
            <text x="343" y="374" class="svg-node-sub">{{ isKo ? '필요한 문서의 존재 여부를 병렬 확인' : 'Reads required existence checks in parallel' }}</text>
            <text x="343" y="390" class="svg-node-sub">{{ isKo ? '검사를 통과하면 쓰기 등록' : 'Queues writes if checks pass' }}</text>
            <line x1="587" y1="369" x2="621" y2="369" class="svg-edge-red" marker-end="url(#tl-red)" />
            <rect x="626" y="330" width="298" height="78" rx="10" class="svg-node-red" />
            <text x="640" y="355" class="svg-mono svg-node-title">DocumentAlreadyExistsError</text>
            <text x="640" y="374" class="svg-node-sub">code: 'already-exists'</text>
            <text x="640" y="390" class="svg-node-sub">{{ isKo ? 'create 대상이 이미 있으면 발생' : 'Thrown if the create target exists' }}</text>

            <rect x="20" y="442" width="920" height="130" rx="13" class="svg-band" />
            <text x="36" y="464" class="svg-zone-label">{{ isKo ? '오류 계층 · src/core/errors.ts' : 'ERROR HIERARCHY · src/core/errors.ts' }}</text>
            <rect x="36" y="479" width="252" height="78" rx="10" class="svg-node-amber" />
            <text x="50" y="504" class="svg-mono svg-node-title">OdmError extends Error</text>
            <text x="50" y="523" class="svg-node-sub">code · retryable</text>
            <text x="50" y="539" class="svg-node-sub">operation · path · model · cause</text>
            <line x1="288" y1="518" x2="320" y2="518" class="svg-edge-amber" marker-end="url(#tl-amber)" />
            <rect x="325" y="479" width="599" height="78" rx="10" class="svg-node" />
            <text x="339" y="499" class="svg-node-sub">{{ isKo ? '대표 하위 클래스' : 'Selected subclasses' }}</text>
            <text x="339" y="521" class="svg-mono svg-chip-tx">DocumentNotFoundError · DocumentAlreadyExistsError · TransactionConflictError</text>
            <text x="339" y="541" class="svg-mono svg-chip-tx">QueryConstraintError · InvalidPathError · PartialBulkWriteError · MigrationError</text>
          </svg>
        </div>
      </div>
    </template>

    <template v-else-if="variant === 'testing-pyramid'">
      <div class="dg-shell">
        <div class="dg-hero-bar">
          <div class="dg-hero-top">
            <span class="dg-pill-amber">TESTING &amp; BENCHMARKING · v0.5.0</span>
            <span class="dg-mono-muted">tests/{unit,emulator,bench} · .github/workflows/ci.yml</span>
          </div>
          <div class="dg-hero-title">
            {{ isKo ? '단위 테스트, 에뮬레이터, 벤치마크' : 'Unit Tests, Emulator Tests, and Benchmarks' }}
          </div>
          <div class="dg-hero-sub">
            {{ isKo ? 'Memory로 로직을 검증하고, Emulator에서 Admin·Web 연동을 확인하며, Vitest로 성능을 측정합니다.' : 'Verify logic in Memory, exercise Admin and Web integrations on the emulator, and measure performance with Vitest.' }}
          </div>
        </div>
        <div class="dg-scroll">
          <svg
            class="dg-svg"
            viewBox="0 0 960 292"
            role="img"
            :aria-label="isKo ? 'Memory 단위 테스트, Firestore Emulator 통합 테스트 및 성능 벤치마크' : 'Memory unit tests, Firestore Emulator integration tests, and benchmarks'"
          >
            <title>{{ isKo ? 'Memory 단위 테스트, Firestore Emulator 통합 테스트 및 성능 벤치마크' : 'Memory unit tests, Firestore Emulator integration tests, and benchmarks' }}</title>
            <defs>
              <marker id="tp-amber" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
                <path d="M0,1 L8,4 L0,7 Z" class="svg-fill-amber" />
              </marker>
              <marker id="tp-blue" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
                <path d="M0,1 L8,4 L0,7 Z" class="svg-fill-blue" />
              </marker>
            </defs>

            <rect x="24" y="24" width="284" height="190" rx="13" class="svg-node-emerald" />
            <rect x="40" y="40" width="130" height="20" rx="10" class="svg-badge-emerald-bg" />
            <text x="105" y="54" text-anchor="middle" class="svg-badge-emerald-tx">{{ isKo ? '단위 테스트' : 'UNIT TESTS' }}</text>
            <text x="40" y="84" class="svg-node-title">Memory adapter</text>
            <text x="40" y="106" class="svg-mono svg-chip-tx">pnpm test</text>
            <text x="40" y="132" class="svg-node-sub">maxBatchWrites: 500</text>
            <text x="40" y="152" class="svg-node-sub">{{ isKo ? '기본적으로 undefined 쓰기를 거부' : 'Rejects undefined writes by default' }}</text>
            <text x="40" y="172" class="svg-node-sub">{{ isKo ? '문서 오류에 OdmError 하위 클래스 사용' : 'Uses OdmError subclasses for document errors' }}</text>
            <text x="40" y="192" class="svg-mono svg-node-sub">DocumentAlreadyExistsError</text>
            <line x1="308" y1="119" x2="333" y2="119" class="svg-edge-amber" marker-end="url(#tp-amber)" />

            <rect x="338" y="24" width="284" height="190" rx="13" class="svg-node-amber" />
            <rect x="354" y="40" width="130" height="20" rx="10" class="svg-badge-amber-bg" />
            <text x="419" y="54" text-anchor="middle" class="svg-badge-amber-tx">{{ isKo ? '통합 테스트' : 'INTEGRATION TESTS' }}</text>
            <text x="354" y="84" class="svg-node-title">Firestore Emulator</text>
            <text x="354" y="106" class="svg-mono svg-chip-tx">pnpm test:emulator:exec</text>
            <text x="354" y="132" class="svg-node-sub">Temurin JDK 25 (CI)</text>
            <text x="354" y="152" class="svg-node-sub">{{ isKo ? 'Admin 및 Web SDK 연동 검증' : 'Exercises Admin and Web SDK integrations' }}</text>
            <text x="354" y="172" class="svg-node-sub">{{ isKo ? '트랜잭션·쿼리·변환 동작 검증' : 'Covers transactions, queries, and converters' }}</text>
            <text x="354" y="192" class="svg-mono svg-node-sub">127.0.0.1:8080</text>
            <line x1="622" y1="119" x2="647" y2="119" class="svg-edge-blue" marker-end="url(#tp-blue)" />

            <rect x="652" y="24" width="284" height="190" rx="13" class="svg-node-blue" />
            <rect x="668" y="40" width="130" height="20" rx="10" class="svg-badge-blue-bg" />
            <text x="733" y="54" text-anchor="middle" class="svg-badge-blue-tx">{{ isKo ? '성능 측정' : 'BENCHMARKS' }}</text>
            <text x="668" y="84" class="svg-node-title">Vitest</text>
            <text x="668" y="106" class="svg-mono svg-chip-tx">pnpm bench</text>
            <text x="668" y="132" class="svg-node-sub">{{ isKo ? 'ConverterPipeline 빠른 경로 측정' : 'Measures ConverterPipeline fast paths' }}</text>
            <text x="668" y="152" class="svg-node-sub">{{ isKo ? '평면·중첩 필드 제거 비용 비교' : 'Compares flat and nested field stripping' }}</text>
            <text x="668" y="172" class="svg-node-sub">{{ isKo ? 'Memory에서 조회·집계·벌크 작업 측정' : 'Measures reads, aggregation, and bulk in Memory' }}</text>
            <text x="668" y="192" class="svg-mono svg-node-sub">tests/bench/*.bench.ts</text>
            <rect x="24" y="232" width="912" height="42" rx="8" class="svg-dark-strip" />
            <text x="480" y="250" text-anchor="middle" class="svg-mono svg-dark-strip-tx">CI · pnpm typecheck → pnpm build → pnpm check:release</text>
            <text x="480" y="266" text-anchor="middle" class="svg-mono svg-dark-strip-sub">pnpm test → pnpm test:emulator:exec</text>
          </svg>
        </div>
      </div>
    </template>
  </figure>
</template>
