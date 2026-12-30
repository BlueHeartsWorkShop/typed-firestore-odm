<script setup lang="ts">
import { computed } from 'vue';

type Locale = 'en' | 'ko';
type ReferenceVariant = 'api-entrypoints' | 'release-pipeline';

const props = withDefaults(
  defineProps<{
    variant: ReferenceVariant;
    locale?: Locale;
  }>(),
  { locale: 'en' },
);

const isKo = computed(() => props.locale === 'ko');
</script>

<template>
  <figure class="dg-root">
    <!-- ================================================================
         1. API ENTRYPOINTS & SURFACE MAP
         ================================================================ -->
    <template v-if="variant === 'api-entrypoints'">
      <div class="dg-shell">
        <div class="dg-hero-bar">
          <div class="dg-hero-top">
            <span class="dg-pill-amber">API SURFACE · v0.5.0</span>
            <span class="dg-mono-muted">7 Isolated Subpath Entrypoints + CLI Binary</span>
          </div>
          <div class="dg-hero-title">
            {{ isKo ? '패키지 엔트리포인트 맵 & 의존성 격리 경계' : 'Package Entrypoint Map & Dependency Isolation Boundaries' }}
          </div>
          <div class="dg-hero-sub">
            {{
              isKo
                ? '각 서브패스는 필요한 런타임 의존성만 격리하여 브라우저·서버·테스트·CI 번들을 최소화합니다'
                : 'Each subpath isolates its own runtime dependencies so browser, server, test, and CI bundles stay minimal'
            }}
          </div>
        </div>

        <svg
          class="dg-svg"
          viewBox="0 0 960 320"
          role="img"
          :aria-label="isKo ? 'API 엔트리포인트 맵' : 'API entrypoint map'"
        >
          <defs>
            <marker id="ae-amber" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
              <path d="M0,1 L8,4 L0,7 Z" class="svg-fill-amber" />
            </marker>
            <marker id="ae-blue" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
              <path d="M0,1 L8,4 L0,7 Z" class="svg-fill-blue" />
            </marker>
          </defs>

          <!-- Root Package -->
          <rect x="20" y="18" width="920" height="74" rx="12" class="svg-node-amber" />
          <rect x="36" y="32" width="62" height="20" rx="10" class="svg-badge-amber-bg" />
          <text x="67" y="45.5" text-anchor="middle" class="svg-mono svg-badge-amber-tx">ROOT</text>
          <text x="110" y="47" class="svg-mono svg-node-title">@blueheartsworkshop/typed-firestore-odm</text>
          <text x="580" y="47" class="svg-mono svg-amber-sm">Zero Firebase · Zero Zod · Zero yaml</text>
          <text x="36" y="74" class="svg-node-sub">
            defineModel · defineSchema · createDatabase · Collection · Document · TypedQuery · ConverterPipeline · Sentinels · Errors · MemoryAdapter
          </text>

          <!-- Vertical connectors -->
          <line x1="168" y1="92" x2="168" y2="122" class="svg-edge-amber" marker-end="url(#ae-amber)" />
          <line x1="480" y1="92" x2="480" y2="122" class="svg-edge-blue" marker-end="url(#ae-blue)" />
          <line x1="792" y1="92" x2="792" y2="122" class="svg-edge-amber" marker-end="url(#ae-amber)" />

          <!-- Column 1: Adapters -->
          <rect x="20" y="126" width="296" height="176" rx="12" class="svg-band" />
          <text x="36" y="148" class="svg-zone-label">ADAPTERS (RUNTIME I/O)</text>

          <rect x="34" y="160" width="268" height="38" rx="8" class="svg-node-amber" />
          <text x="46" y="183" class="svg-mono svg-chip-tx">./admin</text>
          <text x="122" y="183" class="svg-node-sub">createAdminAdapter (Node)</text>

          <rect x="34" y="206" width="268" height="38" rx="8" class="svg-node-blue" />
          <text x="46" y="229" class="svg-mono svg-blue-title">./web</text>
          <text x="122" y="229" class="svg-node-sub">createWebAdapter (Browser)</text>

          <rect x="34" y="252" width="268" height="38" rx="8" class="svg-node-emerald" />
          <text x="46" y="275" class="svg-mono svg-emerald-sub">./memory</text>
          <text x="122" y="275" class="svg-node-sub">createMemoryAdapter (Tests)</text>

          <!-- Column 2: YAML & Codegen -->
          <rect x="332" y="126" width="296" height="176" rx="12" class="svg-band-blue" />
          <text x="348" y="148" class="svg-zone-label">YAML-FIRST &amp; CODEGEN</text>

          <rect x="346" y="160" width="268" height="58" rx="8" class="svg-node" />
          <text x="358" y="182" class="svg-mono svg-chip-tx">./yaml</text>
          <text x="358" y="202" class="svg-node-sub">defineDatabaseFromYaml · seedDatabase</text>

          <rect x="346" y="228" width="268" height="62" rx="8" class="svg-node" />
          <text x="358" y="250" class="svg-mono svg-chip-tx">./codegen</text>
          <text x="358" y="270" class="svg-node-sub">generateFromYaml · Rules · Indexes · Fixtures</text>

          <!-- Column 3: Helpers & CLI -->
          <rect x="644" y="126" width="296" height="176" rx="12" class="svg-band-amber" />
          <text x="660" y="148" class="svg-zone-label">SCHEMA HELPERS &amp; CLI</text>

          <rect x="658" y="160" width="268" height="58" rx="8" class="svg-node" />
          <text x="670" y="182" class="svg-mono svg-chip-tx">./zod</text>
          <text x="670" y="202" class="svg-node-sub">timestampSchema · withFieldValueSchema</text>

          <rect x="658" y="228" width="268" height="62" rx="8" class="svg-node-amber" />
          <text x="670" y="250" class="svg-mono svg-node-title">bin: typed-firestore-odm</text>
          <text x="670" y="270" class="svg-amber-sm">init · generate · validate · seed</text>
        </svg>
      </div>
    </template>

    <!-- ================================================================
         2. RELEASE PIPELINE (OIDC Trusted Publishing)
         ================================================================ -->
    <template v-else-if="variant === 'release-pipeline'">
      <div class="dg-shell">
        <div class="dg-hero-bar">
          <div class="dg-hero-top">
            <span class="dg-pill-amber">RELEASE PIPELINE · OIDC TRUSTED PUBLISHING</span>
            <span class="dg-mono-muted">.github/workflows/{ci,release,docs}.yml</span>
          </div>
          <div class="dg-hero-title">
            {{ isKo ? '토큰 없는 npm OIDC Trusted Publishing & 문서 자동 배포 파이프라인' : 'Tokenless npm OIDC Trusted Publishing & Docs Deployment Pipeline' }}
          </div>
          <div class="dg-hero-sub">
            {{
              isKo
                ? '로컬 검증 게이트 → 태그 푸시 → GitHub Actions OIDC 서명 배포(--provenance) → GitHub Pages 자동 동기화'
                : 'Local release gates → git tag push → GitHub Actions OIDC publish (--provenance) → GitHub Pages sync'
            }}
          </div>
        </div>

        <svg
          class="dg-svg"
          viewBox="0 0 960 280"
          role="img"
          :aria-label="isKo ? 'OIDC 릴리스 파이프라인' : 'OIDC release pipeline'"
        >
          <defs>
            <marker id="rp-amber" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
              <path d="M0,1 L8,4 L0,7 Z" class="svg-fill-amber" />
            </marker>
            <marker id="rp-blue" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
              <path d="M0,1 L8,4 L0,7 Z" class="svg-fill-blue" />
            </marker>
            <marker id="rp-emerald" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
              <path d="M0,1 L8,4 L0,7 Z" class="svg-fill-emerald" />
            </marker>
          </defs>

          <!-- Step 1 -->
          <rect x="20" y="34" width="194" height="128" rx="12" class="svg-node" />
          <rect x="34" y="48" width="54" height="18" rx="9" class="svg-badge-amber-bg" />
          <text x="61" y="60.5" text-anchor="middle" class="svg-mono svg-badge-amber-tx">STEP 1</text>
          <text x="34" y="88" class="svg-node-title">{{ isKo ? '로컬 게이트 검증' : 'Local Quality Gates' }}</text>
          <text x="34" y="108" class="svg-mono svg-muted-sm">pnpm check:release</text>
          <text x="34" y="124" class="svg-mono svg-muted-sm">pnpm typecheck &amp;&amp; build</text>
          <text x="34" y="140" class="svg-mono svg-muted-sm">pnpm test &amp;&amp; docs:build</text>

          <line x1="214" y1="98" x2="246" y2="98" class="svg-edge-amber" marker-end="url(#rp-amber)" />

          <!-- Step 2 -->
          <rect x="250" y="34" width="194" height="128" rx="12" class="svg-node-amber" />
          <rect x="264" y="48" width="54" height="18" rx="9" class="svg-badge-amber-bg" />
          <text x="291" y="60.5" text-anchor="middle" class="svg-mono svg-badge-amber-tx">STEP 2</text>
          <text x="264" y="88" class="svg-node-title">{{ isKo ? '버전 범프 & 태그' : 'Version Bump & Tag' }}</text>
          <text x="264" y="108" class="svg-mono svg-amber-sm">package.json + CHANGELOG</text>
          <text x="264" y="126" class="svg-mono svg-muted-sm">git tag vX.Y.Z</text>
          <text x="264" y="144" class="svg-mono svg-muted-sm">git push --follow-tags</text>

          <line x1="444" y1="98" x2="476" y2="98" class="svg-edge-blue" marker-end="url(#rp-blue)" />

          <!-- Step 3 -->
          <rect x="480" y="34" width="218" height="128" rx="12" class="svg-node-blue" />
          <rect x="494" y="48" width="54" height="18" rx="9" class="svg-badge-blue-bg" />
          <text x="521" y="60.5" text-anchor="middle" class="svg-mono svg-badge-blue-tx">STEP 3</text>
          <text x="494" y="88" class="svg-blue-title">GitHub Actions OIDC</text>
          <text x="494" y="108" class="svg-mono svg-blue-sub">id-token: write · Node 24</text>
          <text x="494" y="126" class="svg-mono svg-muted-sm">npm install -g npm@latest</text>
          <text x="494" y="144" class="svg-mono svg-muted-sm">npm publish --provenance</text>

          <line x1="698" y1="98" x2="730" y2="98" class="svg-edge-emerald" marker-end="url(#rp-emerald)" />

          <!-- Step 4 -->
          <rect x="734" y="34" width="206" height="128" rx="12" class="svg-node-emerald" />
          <rect x="748" y="48" width="54" height="18" rx="9" class="svg-badge-emerald-bg" />
          <text x="775" y="60.5" text-anchor="middle" class="svg-mono svg-badge-emerald-tx">STEP 4</text>
          <text x="748" y="88" class="svg-node-title">{{ isKo ? 'npm & Docs 배포' : 'npm & Docs Live' }}</text>
          <text x="748" y="108" class="svg-emerald-sub">npm Registry + Provenance</text>
          <text x="748" y="126" class="svg-node-sub">GitHub Release Notes</text>
          <text x="748" y="144" class="svg-node-sub">Deploy Docs → GitHub Pages</text>

          <!-- Security strip -->
          <rect x="20" y="190" width="920" height="66" rx="11" class="svg-dark-strip" />
          <text x="480" y="216" text-anchor="middle" class="svg-mono svg-dark-strip-tx">
            {{
              isKo
                ? '보안 원칙: 장기 NPM_TOKEN 미사용 · GitHub OIDC 단기 토큰 + Sigstore 출처 증명(--provenance) 강제'
                : 'Security Invariant: Zero long-lived NPM_TOKEN · Short-lived GitHub OIDC + Sigstore --provenance attestation'
            }}
          </text>
          <text x="480" y="238" text-anchor="middle" class="svg-mono svg-muted-sm">
            {{
              isKo
                ? '한/영 문서 1:1 대칭 정책: 모든 기능·API 변경 시 .md와 .ko.md 동시 갱신 필수'
                : 'Bilingual Parity Policy: Every API or behavior change updates both .md and .ko.md before release'
            }}
          </text>
        </svg>
      </div>
    </template>
  </figure>
</template>
