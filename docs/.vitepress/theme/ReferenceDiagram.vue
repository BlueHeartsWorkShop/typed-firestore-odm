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
const diagramTitle = computed(() =>
  props.variant === 'api-entrypoints'
    ? (isKo.value ? '패키지 엔트리포인트와 주요 API' : 'Package entrypoints and key APIs')
    : (isKo.value ? 'CI 검증과 npm OIDC 릴리스' : 'CI verification and npm OIDC release'),
);
</script>

<template>
  <figure class="dg-root">
    <template v-if="variant === 'api-entrypoints'">
      <div class="dg-shell">
        <div class="dg-hero-bar">
          <div class="dg-hero-top">
            <span class="dg-pill-amber">API SURFACE · v0.6.0</span>
            <span class="dg-mono-muted">package.json</span>
          </div>
          <div class="dg-hero-title">{{ diagramTitle }}</div>
          <div class="dg-hero-sub">
            {{ isKo ? '루트와 8개 서브패스(총 9개 엔트리포인트)는 ESM과 CommonJS를 지원합니다. CLI는 별도 실행 파일입니다.' : 'The root and eight subpaths (9 entrypoints total) support ESM and CommonJS. The CLI is a separate executable.' }}
          </div>
        </div>

        <div class="dg-scroll">
          <svg class="dg-svg" viewBox="0 0 960 364" role="img" :aria-label="diagramTitle">
            <title>{{ diagramTitle }}</title>

            <!-- Root package -->
            <rect x="20" y="18" width="920" height="108" rx="12" class="svg-node-amber" />
            <rect x="36" y="32" width="62" height="24" rx="12" class="svg-badge-amber-bg" />
            <text x="67" y="47.5" text-anchor="middle" class="svg-mono svg-badge-amber-tx">ROOT</text>
            <text x="110" y="48" class="svg-mono svg-node-title">@blueheartsworkshop/typed-firestore-odm</text>
            <text x="36" y="74" class="svg-mono svg-node-sub">
              defineModel · defineSchema · createDatabase · Collection
            </text>
            <text x="36" y="90" class="svg-mono svg-node-sub">
              Document · TypedQuery · ConverterPipeline · createMemoryAdapter
            </text>
            <text x="36" y="110" class="svg-amber-sm">
              {{ isKo ? '코어의 외부 런타임 의존성 0개 · Standard Schema는 타입으로만 사용' : 'Zero external runtime dependencies in core · Standard Schema is type-only' }}
            </text>

            <!-- Adapters -->
            <rect x="20" y="144" width="296" height="202" rx="12" class="svg-band" />
            <text x="36" y="166" class="svg-zone-label">{{ isKo ? 'Firestore 어댑터' : 'FIRESTORE ADAPTERS' }}</text>

            <rect x="34" y="178" width="268" height="44" rx="8" class="svg-node-amber" />
            <text x="46" y="196" class="svg-mono svg-chip-tx">./admin</text>
            <text x="46" y="212" class="svg-mono svg-node-sub">createAdminAdapter · firebase-admin</text>

            <rect x="34" y="230" width="268" height="44" rx="8" class="svg-node-blue" />
            <text x="46" y="248" class="svg-mono svg-chip-tx">./web</text>
            <text x="46" y="264" class="svg-mono svg-node-sub">createWebAdapter · firebase/firestore</text>

            <rect x="34" y="282" width="268" height="50" rx="8" class="svg-node-emerald" />
            <text x="46" y="301" class="svg-mono svg-chip-tx">./memory</text>
            <text x="46" y="319" class="svg-mono svg-node-sub">createMemoryAdapter · MemoryTimestamp</text>

            <!-- YAML and code generation -->
            <rect x="332" y="144" width="296" height="202" rx="12" class="svg-band-blue" />
            <text x="348" y="166" class="svg-zone-label">{{ isKo ? 'YAML 런타임과 코드 생성' : 'YAML RUNTIME & CODE GENERATION' }}</text>

            <rect x="346" y="178" width="268" height="44" rx="8" class="svg-node" />
            <text x="358" y="196" class="svg-mono svg-chip-tx">./yaml · ./yaml/runtime</text>
            <text x="358" y="212" class="svg-mono svg-node-sub">Node &amp; Browser/Edge · Register</text>

            <rect x="346" y="230" width="268" height="44" rx="8" class="svg-node-blue" />
            <text x="358" y="248" class="svg-mono svg-chip-tx">./vite</text>
            <text x="358" y="264" class="svg-mono svg-node-sub">typedFirestoreYaml · HMR · auto .d.ts</text>

            <rect x="346" y="282" width="268" height="50" rx="8" class="svg-node" />
            <text x="358" y="301" class="svg-mono svg-chip-tx">./codegen</text>
            <text x="358" y="319" class="svg-mono svg-node-sub">TS · .d.ts · Rules · Indexes · Fixtures</text>

            <!-- Schema helpers and package executable -->
            <rect x="644" y="144" width="296" height="202" rx="12" class="svg-band-amber" />
            <text x="660" y="166" class="svg-zone-label">{{ isKo ? '스키마 헬퍼와 CLI' : 'SCHEMA HELPERS & CLI' }}</text>

            <rect x="658" y="178" width="268" height="68" rx="8" class="svg-node" />
            <text x="670" y="198" class="svg-mono svg-chip-tx">./zod</text>
            <text x="670" y="217" class="svg-mono svg-node-sub">timestampSchema · createModelSchemas</text>
            <text x="670" y="233" class="svg-mono svg-node-sub">withFieldValueSchema</text>

            <rect x="658" y="254" width="268" height="78" rx="8" class="svg-node-amber" />
            <text x="670" y="275" class="svg-mono svg-node-title">typed-firestore-odm</text>
            <text x="670" y="294" class="svg-mono svg-node-sub">bin → dist/cli.mjs</text>
            <text x="670" y="313" class="svg-mono svg-amber-sm">init · generate · validate · seed</text>
          </svg>
        </div>
      </div>
    </template>

    <template v-else-if="variant === 'release-pipeline'">
      <div class="dg-shell">
        <div class="dg-hero-bar">
          <div class="dg-hero-top">
            <span class="dg-pill-amber">RELEASE PIPELINE · v0.6.0</span>
            <span class="dg-mono-muted">.github/workflows/</span>
          </div>
          <div class="dg-hero-title">{{ diagramTitle }}</div>
          <div class="dg-hero-sub">
            {{ isKo ? 'CI와 릴리스는 동일한 검증 순서를 따릅니다. npm 게시는 main에서 수동으로 시작합니다.' : 'CI and Release run the same checks in order. Start npm publishing manually from main.' }}
          </div>
        </div>

        <div class="dg-scroll">
          <svg class="dg-svg" viewBox="0 0 960 402" role="img" :aria-label="diagramTitle">
            <title>{{ diagramTitle }}</title>
            <defs>
              <marker id="rp-blue" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
                <path d="M0,1 L8,4 L0,7 Z" class="svg-fill-blue" />
              </marker>
            </defs>

            <!-- Shared checks in workflow order -->
            <rect x="20" y="18" width="920" height="112" rx="12" class="svg-band-blue" />
            <text x="36" y="40" class="svg-zone-label">{{ isKo ? 'ci.yml · main 푸시 또는 PR · Node 22' : 'ci.yml · PUSH TO MAIN OR PULL REQUEST · NODE 22' }}</text>
            <text x="36" y="58" class="svg-node-sub">
              {{ isKo ? '공통 도구 · pnpm 12 및 Java 25' : 'Both workflows use pnpm 12 and Java 25.' }}
            </text>
            <text x="36" y="74" class="svg-node-sub">
              {{ isKo ? 'pnpm install --frozen-lockfile 후 아래 순서로 검증합니다.' : 'After pnpm install --frozen-lockfile, run these checks in order.' }}
            </text>

            <rect x="36" y="86" width="152" height="32" rx="8" class="svg-node" />
            <text x="112" y="106" text-anchor="middle" class="svg-mono svg-node-sub">pnpm typecheck</text>
            <line x1="188" y1="102" x2="203" y2="102" class="svg-edge-blue" marker-end="url(#rp-blue)" />

            <rect x="207" y="86" width="138" height="32" rx="8" class="svg-node" />
            <text x="276" y="106" text-anchor="middle" class="svg-mono svg-node-sub">pnpm build</text>
            <line x1="345" y1="102" x2="360" y2="102" class="svg-edge-blue" marker-end="url(#rp-blue)" />

            <rect x="364" y="86" width="174" height="32" rx="8" class="svg-node" />
            <text x="451" y="106" text-anchor="middle" class="svg-mono svg-node-sub">pnpm check:release</text>
            <line x1="538" y1="102" x2="553" y2="102" class="svg-edge-blue" marker-end="url(#rp-blue)" />

            <rect x="557" y="86" width="153" height="32" rx="8" class="svg-node" />
            <text x="633.5" y="106" text-anchor="middle" class="svg-mono svg-node-sub">pnpm test</text>
            <line x1="710" y1="102" x2="725" y2="102" class="svg-edge-blue" marker-end="url(#rp-blue)" />

            <rect x="729" y="86" width="195" height="32" rx="8" class="svg-node" />
            <text x="826.5" y="106" text-anchor="middle" class="svg-mono svg-node-sub">pnpm test:emulator:exec</text>

            <!-- Manual release -->
            <rect x="20" y="146" width="920" height="150" rx="12" class="svg-band-amber" />
            <text x="36" y="168" class="svg-zone-label">{{ isKo ? 'release.yml · main에서 수동 실행 · Node 24 · npm 환경' : 'release.yml · MANUAL DISPATCH ON MAIN · NODE 24 · npm ENVIRONMENT' }}</text>

            <rect x="36" y="181" width="170" height="99" rx="8" class="svg-node" />
            <text x="48" y="204" class="svg-node-title">{{ isKo ? '게시 모드 선택' : 'Choose publish mode' }}</text>
            <text x="48" y="223" class="svg-mono svg-node-sub">workflow_dispatch</text>
            <text x="48" y="240" class="svg-node-sub">{{ isKo ? 'publish 기본값은 false' : 'publish defaults to false' }}</text>
            <text x="48" y="257" class="svg-node-sub">{{ isKo ? 'npm을 최신 버전으로 갱신' : 'Upgrade npm to latest' }}</text>
            <line x1="206" y1="230" x2="221" y2="230" class="svg-edge-blue" marker-end="url(#rp-blue)" />

            <rect x="225" y="181" width="164" height="99" rx="8" class="svg-node" />
            <text x="237" y="204" class="svg-node-title">{{ isKo ? '빌드 검증' : 'Verify the build' }}</text>
            <text x="237" y="223" class="svg-node-sub">{{ isKo ? '위의 공통 검증 수행' : 'Run the checks above' }}</text>
            <text x="237" y="240" class="svg-node-sub">{{ isKo ? '빌드된 ESM·CJS' : 'Smoke-test built' }}</text>
            <text x="237" y="257" class="svg-node-sub">{{ isKo ? '엔트리포인트 스모크 테스트' : 'ESM and CJS entrypoints' }}</text>
            <line x1="389" y1="230" x2="404" y2="230" class="svg-edge-blue" marker-end="url(#rp-blue)" />

            <rect x="408" y="181" width="306" height="99" rx="8" class="svg-node-blue" />
            <text x="420" y="204" class="svg-blue-title">npm OIDC Trusted Publishing</text>
            <text x="420" y="223" class="svg-mono svg-node-sub" style="font-size: 9.8px">pnpm publish --access public --no-git-checks</text>
            <text x="420" y="240" class="svg-mono svg-node-sub" style="font-size: 9.8px">false → --dry-run · true → --provenance</text>
            <text x="420" y="257" class="svg-node-sub">{{ isKo ? '이미 npm에 게시된 버전은 재게시 생략' : 'Skip publishing if the version is already on npm' }}</text>
            <line x1="714" y1="230" x2="729" y2="230" class="svg-edge-blue" marker-end="url(#rp-blue)" />

            <rect x="733" y="181" width="191" height="99" rx="8" class="svg-node-emerald" />
            <text x="745" y="204" class="svg-node-title">{{ isKo ? '태그와 GitHub Release' : 'Tag and GitHub release' }}</text>
            <text x="745" y="223" class="svg-mono svg-node-sub">publish: true</text>
            <text x="745" y="240" class="svg-node-sub">{{ isKo ? '태그 푸시 · 릴리스 노트 생성' : 'Push tag &amp; generate notes' }}</text>
            <text x="745" y="257" class="svg-node-sub">{{ isKo ? '태그가 이미 있으면 생략' : 'Skip if the tag already exists' }}</text>

            <rect x="20" y="312" width="920" height="72" rx="11" class="svg-dark-strip" />
            <text x="480" y="334" text-anchor="middle" class="svg-dark-strip-tx">
              {{ isKo ? 'id-token: write · GitHub OIDC로 npm 인증 · NPM_TOKEN 미사용' : 'id-token: write · GitHub OIDC authenticates to npm · No NPM_TOKEN' }}
            </text>
            <text x="480" y="352" text-anchor="middle" class="svg-dark-strip-sub">
              {{ isKo ? 'check:release는 변경 이력과 패키지 버전의 일치를 확인합니다.' : 'check:release matches changelog versions to the package version.' }}
            </text>
            <text x="480" y="368" text-anchor="middle" class="svg-dark-strip-sub">
              {{ isKo ? '한·영 문서 쌍과 빌드된 export 파일의 존재도 확인합니다.' : 'It also checks for EN/KO document pairs and built export files.' }}
            </text>
          </svg>
        </div>
      </div>
    </template>
  </figure>
</template>
