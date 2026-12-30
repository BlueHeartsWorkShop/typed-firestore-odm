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
  <figure class="ad-root">
    <!-- ================================================================
         1. OVERVIEW (Theme-native HTML/SVG hybrid)
         ================================================================ -->
    <template v-if="variant === 'overview'">
      <div class="ad-shell">
        <div class="ad-hero-bar">
          <div class="ad-hero-top">
            <span class="ad-pill-amber">ARCHITECTURE · v0.6.0</span>
            <span class="ad-mono-muted">@blueheartsworkshop/typed-firestore-odm</span>
          </div>
          <div class="ad-hero-title">
            {{ isKo ? '시스템 아키텍처 및 격리 경계' : 'System Architecture & Isolation Boundaries' }}
          </div>
          <div class="ad-hero-sub">
            {{
              isKo
                ? 'v0.6.0 YAML-First 이중 경로, 제로 의존성 코어, 6-모드 컨버터 파이프라인, 5종 아티팩트, 단일 어댑터 계약'
                : 'v0.6.0 YAML-First dual path, zero-SDK core, 6-mode converter pipeline, 5-artifact coverage, and one pluggable adapter contract'
            }}
          </div>
        </div>

        <svg
          class="ad-svg"
          viewBox="0 0 960 560"
          role="img"
          :aria-label="isKo ? '시스템 아키텍처 개요' : 'System architecture overview'"
        >
          <defs>
            <marker id="ov-arr-amber" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
              <path d="M0,1 L8,4 L0,7 Z" class="svg-fill-amber" />
            </marker>
            <marker id="ov-arr-slate" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
              <path d="M0,1 L8,4 L0,7 Z" class="svg-fill-muted" />
            </marker>
          </defs>

          <!-- Layer 01 -->
          <rect x="20" y="18" width="920" height="114" rx="14" class="svg-band" />
          <rect x="36" y="34" width="32" height="20" rx="10" class="svg-badge-amber-bg" />
          <text x="52" y="47.5" text-anchor="middle" class="svg-mono svg-badge-amber-tx">01</text>
          <text x="36" y="75" class="svg-layer-title">{{ isKo ? '모델 선언 · 스키마' : 'Authoring & Schema' }}</text>
          <text x="36" y="93" class="svg-mono svg-muted-sm">./yaml · ./codegen</text>

          <rect x="196" y="32" width="232" height="86" rx="11" class="svg-node" />
          <text x="212" y="56" class="svg-mono svg-node-title">defineModel()</text>
          <text x="212" y="74" class="svg-node-sub">{{ isKo ? 'TypeScript 직접 모델 정의' : 'Direct TypeScript API' }}</text>
          <rect x="212" y="86" width="186" height="22" rx="6" class="svg-badge-amber-bg" />
          <text x="220" y="100.5" class="svg-mono svg-badge-amber-tx">Zod v4 · Valibot · ArkType</text>

          <rect x="442" y="32" width="236" height="86" rx="11" class="svg-node-amber" />
          <text x="458" y="56" class="svg-mono svg-node-title">./yaml {{ isKo ? '런타임 로더' : 'Runtime' }}</text>
          <text x="458" y="74" class="svg-node-sub">{{ isKo ? '코드젠 없이 YAML → Schema v1' : 'Zero-codegen YAML → Schema v1' }}</text>
          <text x="458" y="100" class="svg-mono svg-amber-sm">ref() · $param · hooks · seeds</text>

          <rect x="692" y="32" width="232" height="86" rx="11" class="svg-node" />
          <text x="708" y="56" class="svg-mono svg-node-title">./codegen &amp; CLI</text>
          <text x="708" y="74" class="svg-node-sub">{{ isKo ? '정적 5종 아티팩트 컴파일러' : 'Static 5-artifact compiler' }}</text>
          <text x="708" y="100" class="svg-mono svg-muted-sm">TS · Rules · Indexes · Fixtures</text>

          <!-- Connector 01 -> 02 -->
          <line x1="560" y1="132" x2="560" y2="154" class="svg-edge-amber" marker-end="url(#ov-arr-amber)" />

          <!-- Layer 02 -->
          <rect x="20" y="158" width="920" height="168" rx="14" class="svg-band" />
          <rect x="36" y="174" width="32" height="20" rx="10" class="svg-badge-blue-bg" />
          <text x="52" y="187.5" text-anchor="middle" class="svg-mono svg-badge-blue-tx">02</text>
          <text x="36" y="215" class="svg-layer-title">{{ isKo ? '제로 의존성 코어' : 'Zero-Dep Core' }}</text>
          <text x="36" y="233" class="svg-mono svg-muted-sm">src/core/</text>
          <text x="36" y="249" class="svg-mono svg-muted-sm">src/converters/</text>
          <text x="36" y="265" class="svg-mono svg-muted-sm">src/schema/</text>

          <!-- Core Row 1 -->
          <rect x="196" y="172" width="172" height="40" rx="9" class="svg-node" />
          <circle cx="212" cy="192" r="3.5" class="svg-fill-amber" />
          <text x="223" y="196.5" class="svg-mono svg-chip-tx">Database / Model</text>

          <rect x="380" y="172" width="172" height="40" rx="9" class="svg-node" />
          <circle cx="396" cy="192" r="3.5" class="svg-fill-amber" />
          <text x="407" y="196.5" class="svg-mono svg-chip-tx">Collection / Doc</text>

          <rect x="564" y="172" width="172" height="40" rx="9" class="svg-node" />
          <circle cx="580" cy="192" r="3.5" class="svg-fill-amber" />
          <text x="591" y="196.5" class="svg-mono svg-chip-tx">TypedQuery</text>

          <rect x="748" y="172" width="176" height="40" rx="9" class="svg-node" />
          <circle cx="764" cy="192" r="3.5" class="svg-fill-amber" />
          <text x="775" y="196.5" class="svg-mono svg-chip-tx">CollectionGroup</text>

          <!-- Core Row 2 -->
          <rect x="196" y="222" width="224" height="48" rx="9" class="svg-node" />
          <text x="210" y="242" class="svg-mono svg-chip-tx">{{ isKo ? 'Tx / Batch / Bulk 엔진' : 'Tx / Batch / Bulk Engine' }}</text>
          <text x="210" y="259" class="svg-node-sub">{{ isKo ? '500-op 자동 청킹 & 동시성 제어' : '500-op auto-chunking & concurrency' }}</text>

          <rect x="432" y="222" width="188" height="48" rx="9" class="svg-node" />
          <text x="446" y="242" class="svg-mono svg-chip-tx">Archive &amp; SoftDelete</text>
          <text x="446" y="259" class="svg-node-sub">{{ isKo ? '원자적 이동 · active/trashed' : 'Atomic move · active/trashed' }}</text>

          <rect x="632" y="222" width="292" height="48" rx="9" class="svg-node-blue" />
          <text x="646" y="242" class="svg-mono svg-blue-title">ConverterPipeline (6 modes)</text>
          <text x="646" y="259" class="svg-mono svg-blue-sub">raw · get · create · set · update · archive</text>

          <!-- Invariant Strip -->
          <rect x="196" y="280" width="728" height="32" rx="8" class="svg-dark-strip" />
          <text x="560" y="300" text-anchor="middle" class="svg-mono svg-dark-strip-tx">
            {{
              isKo
                ? 'Standard Schema v1 · Touched-Path 부분 검증 · 읽기 마이그레이션 · 경로·프로토타입 보안 하드닝'
                : 'Standard Schema v1 · Touched-Path Validation · Read Migrations · Path & Prototype Hardening'
            }}
          </text>

          <!-- Connector 02 -> 03 -->
          <line x1="560" y1="326" x2="560" y2="348" class="svg-edge-slate" marker-end="url(#ov-arr-slate)" />

          <!-- Layer 03 -->
          <rect x="20" y="352" width="920" height="148" rx="14" class="svg-band" />
          <rect x="36" y="368" width="32" height="20" rx="10" class="svg-badge-violet-bg" />
          <text x="52" y="381.5" text-anchor="middle" class="svg-mono svg-badge-violet-tx">03</text>
          <text x="36" y="409" class="svg-layer-title">{{ isKo ? '어댑터 계약' : 'Adapter Contract' }}</text>
          <text x="36" y="427" class="svg-mono svg-muted-sm">FirestoreAdapter</text>

          <rect x="196" y="366" width="728" height="30" rx="8" class="svg-node-violet" />
          <text x="560" y="385.5" text-anchor="middle" class="svg-violet-tx">
            <tspan class="svg-mono" font-weight="700">FirestoreAdapter</tspan>
            {{ isKo ? ' · ODM sentinel 및 쿼리 명세를 네이티브 SDK 호출로 변환' : ' · translates ODM sentinels & query specs to native SDK calls' }}
          </text>

          <!-- 3 vertical arrows -->
          <line x1="312" y1="396" x2="312" y2="412" class="svg-edge-slate" marker-end="url(#ov-arr-slate)" />
          <line x1="560" y1="396" x2="560" y2="412" class="svg-edge-slate" marker-end="url(#ov-arr-slate)" />
          <line x1="808" y1="396" x2="808" y2="412" class="svg-edge-slate" marker-end="url(#ov-arr-slate)" />

          <rect x="196" y="416" width="232" height="70" rx="11" class="svg-node-amber" />
          <text x="212" y="438" class="svg-node-title">{{ isKo ? 'Admin 어댑터 (./admin)' : 'Admin Adapter (./admin)' }}</text>
          <text x="212" y="456" class="svg-mono svg-amber-sm">firebase-admin/firestore</text>
          <text x="212" y="474" class="svg-node-sub">{{ isKo ? 'Node.js · 네이티브 create · getAll' : 'Node.js · native create & getAll' }}</text>

          <rect x="444" y="416" width="232" height="70" rx="11" class="svg-node-blue" />
          <text x="460" y="438" class="svg-node-title">{{ isKo ? 'Web 어댑터 (./web)' : 'Web Adapter (./web)' }}</text>
          <text x="460" y="456" class="svg-mono svg-blue-sub">firebase/firestore</text>
          <text x="460" y="474" class="svg-node-sub">{{ isKo ? 'Browser · 트랜잭션 create 에뮬레이션' : 'Browser · tx-emulated create' }}</text>

          <rect x="692" y="416" width="232" height="70" rx="11" class="svg-node-emerald" />
          <text x="708" y="438" class="svg-node-title">{{ isKo ? 'Memory 어댑터 (./memory)' : 'Memory Adapter (./memory)' }}</text>
          <text x="708" y="456" class="svg-mono svg-emerald-sub">in-process Map</text>
          <text x="708" y="474" class="svg-node-sub">{{ isKo ? 'Zero SDK · 낙관적 5회 재시도 Tx' : 'Zero SDK · optimistic 5-try tx' }}</text>

          <!-- Footer Strip -->
          <rect x="20" y="514" width="920" height="32" rx="9" class="svg-band" />
          <text x="480" y="534.5" text-anchor="middle" class="svg-footer-tx">
            <tspan class="svg-amber-bold">{{ isKo ? '7개 격리 엔트리포인트' : '7 Isolated Entrypoints' }}</tspan>
            {{ isKo ? ' · 코어는 @standard-schema/spec 단독 의존 · ESM/CJS 듀얼 · Admin/Web/Memory 완전 동등성' : ' · Core imports @standard-schema/spec only · Dual ESM/CJS · Full Admin/Web/Memory parity' }}
          </text>
        </svg>
      </div>
    </template>

    <!-- ================================================================
         2. LAYERED DEPENDENCY GRAPH (Full Vector SVG with real arrows)
         ================================================================ -->
    <template v-else-if="variant === 'layers'">
      <div class="ad-shell">
        <div class="ad-bar">
          <span class="ad-bar-tag">DEPENDENCY GRAPH</span>
          <span class="ad-bar-title">{{ isKo ? '계층 아키텍처 및 단방향 의존성 그래프 (순환 참조 0개)' : 'Layered Architecture & Strictly Downward Dependency Graph' }}</span>
        </div>

        <svg
          class="ad-svg"
          viewBox="0 0 960 560"
          role="img"
          :aria-label="isKo ? '계층 의존성 그래프' : 'Layered dependency graph'"
        >
          <defs>
            <marker id="ly-arr-amber" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
              <path d="M0,1 L8,4 L0,7 Z" class="svg-fill-amber" />
            </marker>
            <marker id="ly-arr-blue" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
              <path d="M0,1 L8,4 L0,7 Z" class="svg-fill-blue" />
            </marker>
            <marker id="ly-arr-violet" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
              <path d="M0,1 L8,4 L0,7 Z" class="svg-fill-violet" />
            </marker>
            <marker id="ly-arr-slate" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
              <path d="M0,1 L8,4 L0,7 Z" class="svg-fill-muted" />
            </marker>
          </defs>

          <!-- Zone 1: Authoring -->
          <rect x="20" y="16" width="920" height="92" rx="12" class="svg-band" />
          <text x="36" y="36" class="svg-mono svg-zone-label">01 · {{ isKo ? '모델 선언 및 스키마 계층 (Authoring)' : 'AUTHORING & SCHEMA LAYER' }}</text>

          <rect x="44" y="48" width="248" height="46" rx="9" class="svg-node-amber" />
          <text x="168" y="68" text-anchor="middle" class="svg-mono svg-chip-tx">defineModel()</text>
          <text x="168" y="84" text-anchor="middle" class="svg-node-sub">+ Standard Schema v1</text>

          <rect x="356" y="48" width="248" height="46" rx="9" class="svg-node-amber" />
          <text x="480" y="68" text-anchor="middle" class="svg-mono svg-chip-tx">./yaml {{ isKo ? '런타임 로더' : 'Runtime Loader' }}</text>
          <text x="480" y="84" text-anchor="middle" class="svg-node-sub">compileModelSchemas()</text>

          <rect x="668" y="48" width="248" height="46" rx="9" class="svg-node" />
          <text x="792" y="68" text-anchor="middle" class="svg-mono svg-chip-tx">./codegen + CLI</text>
          <text x="792" y="84" text-anchor="middle" class="svg-node-sub">{{ isKo ? '5종 아티팩트 컴파일러' : '5-Artifact Compiler' }}</text>

          <!-- Dashed feedback edge: codegen -> defineModel -->
          <path d="M792,48 C792,22 240,22 240,44" fill="none" class="svg-edge-dashed" marker-end="url(#ly-arr-slate)" />
          <rect x="408" y="13" width="232" height="18" rx="5" class="svg-label-pill" />
          <text x="524" y="25.5" text-anchor="middle" class="svg-mono svg-edge-label">emits TS · Rules · Indexes · Fixtures</text>

          <!-- Edges: Authoring -> Core Database/Model -->
          <path d="M168,94 L168,156" fill="none" class="svg-edge-amber" marker-end="url(#ly-arr-amber)" />
          <path d="M480,94 L480,118 L220,118 L220,156" fill="none" class="svg-edge-amber" marker-end="url(#ly-arr-amber)" />

          <!-- Zone 2: Core -->
          <rect x="20" y="130" width="920" height="158" rx="12" class="svg-band" />
          <text x="36" y="148" class="svg-mono svg-zone-label">02 · {{ isKo ? '제로 의존성 코어 (src/core)' : 'ZERO-DEPENDENCY CORE (src/core)' }}</text>

          <!-- Core Graph Nodes -->
          <rect x="64" y="160" width="212" height="42" rx="9" class="svg-node-blue" />
          <text x="170" y="185" text-anchor="middle" class="svg-mono svg-blue-title">Database / Model</text>

          <rect x="352" y="160" width="160" height="42" rx="9" class="svg-node" />
          <text x="432" y="185" text-anchor="middle" class="svg-mono svg-chip-tx">Collection</text>

          <rect x="576" y="160" width="150" height="42" rx="9" class="svg-node" />
          <text x="651" y="185" text-anchor="middle" class="svg-mono svg-chip-tx">Document</text>

          <rect x="766" y="160" width="154" height="42" rx="9" class="svg-node" />
          <text x="843" y="185" text-anchor="middle" class="svg-mono svg-chip-tx">TypedQuery</text>

          <rect x="352" y="226" width="160" height="42" rx="9" class="svg-node" />
          <text x="432" y="251" text-anchor="middle" class="svg-mono svg-chip-tx">CollectionGroup</text>

          <rect x="64" y="226" width="212" height="42" rx="9" class="svg-node" />
          <text x="170" y="251" text-anchor="middle" class="svg-mono svg-chip-tx">ArchiveCollection</text>

          <rect x="576" y="226" width="176" height="42" rx="9" class="svg-node" />
          <text x="664" y="244" text-anchor="middle" class="svg-mono svg-chip-tx">TypedTransaction</text>
          <text x="664" y="259" text-anchor="middle" class="svg-mono svg-muted-sm">/ TypedBatch</text>

          <rect x="780" y="226" width="140" height="42" rx="9" class="svg-node" />
          <text x="850" y="244" text-anchor="middle" class="svg-mono svg-chip-tx">Bulk Engine</text>
          <text x="850" y="259" text-anchor="middle" class="svg-mono svg-muted-sm">500-op chunks</text>

          <!-- Core Internal Edges -->
          <line x1="276" y1="181" x2="348" y2="181" class="svg-edge-blue" marker-end="url(#ly-arr-blue)" />
          <line x1="512" y1="181" x2="572" y2="181" class="svg-edge-blue" marker-end="url(#ly-arr-blue)" />
          <path d="M432,160 L432,146 L843,146 L843,156" fill="none" class="svg-edge-blue" marker-end="url(#ly-arr-blue)" />
          <line x1="170" y1="202" x2="170" y2="222" class="svg-edge-blue" marker-end="url(#ly-arr-blue)" />
          <path d="M276,194 L314,194 L314,247 L348,247" fill="none" class="svg-edge-blue" marker-end="url(#ly-arr-blue)" />
          <path d="M512,247 L548,247 L548,214 L810,214 L810,206" fill="none" class="svg-edge-blue" marker-end="url(#ly-arr-blue)" />
          <line x1="780" y1="247" x2="756" y2="247" class="svg-edge-blue" marker-end="url(#ly-arr-blue)" />
          <line x1="651" y1="226" x2="651" y2="206" class="svg-edge-blue" marker-end="url(#ly-arr-blue)" />

          <!-- Edges: Core -> Zone 3 (Converter) & Zone 4 (Adapter) -->
          <line x1="250" y1="288" x2="250" y2="324" class="svg-edge-blue" marker-end="url(#ly-arr-blue)" />
          <rect x="148" y="296" width="204" height="19" rx="5" class="svg-label-pill" />
          <text x="250" y="309" text-anchor="middle" class="svg-mono svg-edge-label">6-mode data conversion</text>

          <line x1="710" y1="288" x2="710" y2="324" class="svg-edge-violet" marker-end="url(#ly-arr-violet)" />
          <rect x="598" y="296" width="224" height="19" rx="5" class="svg-label-pill" />
          <text x="710" y="309" text-anchor="middle" class="svg-mono svg-edge-label">type-only import (types.ts)</text>

          <!-- Zone 3 (Left): Converter Pipeline & Schema -->
          <rect x="20" y="328" width="448" height="214" rx="12" class="svg-band" />
          <text x="36" y="349" class="svg-mono svg-zone-label">03 · {{ isKo ? '6-모드 컨버터 & 스키마 (src/converters, schema)' : 'CONVERTER & SCHEMA (src/converters, schema)' }}</text>

          <rect x="44" y="364" width="400" height="44" rx="9" class="svg-node-blue" />
          <text x="244" y="384" text-anchor="middle" class="svg-mono svg-blue-title">ConverterPipeline</text>
          <text x="244" y="400" text-anchor="middle" class="svg-mono svg-blue-sub">raw · get · create · set · update · archive</text>

          <line x1="112" y1="408" x2="112" y2="432" class="svg-edge-blue" marker-end="url(#ly-arr-blue)" />
          <line x1="244" y1="408" x2="244" y2="432" class="svg-edge-blue" marker-end="url(#ly-arr-blue)" />
          <line x1="376" y1="408" x2="376" y2="432" class="svg-edge-blue" marker-end="url(#ly-arr-blue)" />

          <rect x="44" y="436" width="126" height="86" rx="9" class="svg-node" />
          <text x="107" y="460" text-anchor="middle" class="svg-chip-tx">{{ isKo ? '마이그레이션' : 'Migrations' }}</text>
          <text x="107" y="478" text-anchor="middle" class="svg-node-sub">&amp; SoftDelete</text>
          <text x="107" y="498" text-anchor="middle" class="svg-mono svg-muted-sm">schemaVersion</text>

          <rect x="181" y="436" width="126" height="86" rx="9" class="svg-node" />
          <text x="244" y="460" text-anchor="middle" class="svg-chip-tx">Touched-Path</text>
          <text x="244" y="478" text-anchor="middle" class="svg-node-sub">{{ isKo ? '불변·충돌 가드' : '&amp; Immutables' }}</text>
          <text x="244" y="498" text-anchor="middle" class="svg-mono svg-muted-sm">fieldSchemas</text>

          <rect x="318" y="436" width="126" height="86" rx="9" class="svg-node-amber" />
          <text x="381" y="460" text-anchor="middle" class="svg-chip-tx">Standard</text>
          <text x="381" y="478" text-anchor="middle" class="svg-chip-tx">Schema v1</text>
          <text x="381" y="498" text-anchor="middle" class="svg-mono svg-amber-sm">sync / async</text>

          <!-- Zone 4 (Right): Adapter Contract & Backends -->
          <rect x="488" y="328" width="452" height="214" rx="12" class="svg-band" />
          <text x="504" y="349" class="svg-mono svg-zone-label">04 · {{ isKo ? '어댑터 계약 & 백엔드 (src/adapters)' : 'ADAPTER CONTRACT & BACKENDS (src/adapters)' }}</text>

          <rect x="512" y="364" width="404" height="44" rx="9" class="svg-node-violet" />
          <text x="714" y="384" text-anchor="middle" class="svg-mono svg-violet-tx" font-weight="700">FirestoreAdapter</text>
          <text x="714" y="400" text-anchor="middle" class="svg-node-sub">CRUD · Query · Tx · Batch · Sentinel Encoder</text>

          <line x1="576" y1="408" x2="576" y2="432" class="svg-edge-violet" marker-end="url(#ly-arr-violet)" />
          <line x1="714" y1="408" x2="714" y2="432" class="svg-edge-violet" marker-end="url(#ly-arr-violet)" />
          <line x1="852" y1="408" x2="852" y2="432" class="svg-edge-violet" marker-end="url(#ly-arr-violet)" />

          <rect x="512" y="436" width="128" height="86" rx="9" class="svg-node-amber" />
          <text x="576" y="460" text-anchor="middle" class="svg-mono svg-chip-tx">./admin</text>
          <text x="576" y="480" text-anchor="middle" class="svg-mono svg-amber-sm">firebase-admin</text>
          <text x="576" y="500" text-anchor="middle" class="svg-node-sub">Node.js</text>

          <rect x="650" y="436" width="128" height="86" rx="9" class="svg-node-blue" />
          <text x="714" y="460" text-anchor="middle" class="svg-mono svg-chip-tx">./web</text>
          <text x="714" y="480" text-anchor="middle" class="svg-mono svg-blue-sub">firebase/web</text>
          <text x="714" y="500" text-anchor="middle" class="svg-node-sub">Browser</text>

          <rect x="788" y="436" width="128" height="86" rx="9" class="svg-node-emerald" />
          <text x="852" y="460" text-anchor="middle" class="svg-mono svg-chip-tx">./memory</text>
          <text x="852" y="480" text-anchor="middle" class="svg-mono svg-emerald-sub">in-process Map</text>
          <text x="852" y="500" text-anchor="middle" class="svg-node-sub">Zero SDK</text>
        </svg>
      </div>
    </template>

    <!-- ================================================================
         3. DUAL-PATH YAML-FIRST (Vector SVG Flowchart with branch curves)
         ================================================================ -->
    <template v-else-if="variant === 'dual-path'">
      <div class="ad-shell">
        <div class="ad-bar">
          <span class="ad-bar-tag">v0.6.0 3-PATH</span>
          <span class="ad-bar-title">{{ isKo ? 'YAML-First 3경로 파이프라인 (Node · Vite 제로-코드젠 · 5종 정적 코드젠)' : 'YAML-First 3-Path Pipeline (Node, Vite Zero-Codegen & 5-Artifact CLI)' }}</span>
        </div>

        <svg
          class="ad-svg"
          viewBox="0 0 960 410"
          role="img"
          :aria-label="isKo ? 'YAML-First 이중 경로 다이어그램' : 'YAML-First dual-path diagram'"
        >
          <defs>
            <marker id="dp-arr-amber" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
              <path d="M0,1 L8,4 L0,7 Z" class="svg-fill-amber" />
            </marker>
            <marker id="dp-arr-blue" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
              <path d="M0,1 L8,4 L0,7 Z" class="svg-fill-blue" />
            </marker>
          </defs>

          <!-- Left: YAML Source -->
          <rect x="20" y="130" width="194" height="148" rx="12" class="svg-node-amber" />
          <rect x="34" y="144" width="110" height="20" rx="10" class="svg-badge-amber-bg" />
          <text x="89" y="157.5" text-anchor="middle" class="svg-mono svg-badge-amber-tx">SINGLE SOURCE</text>
          <text x="34" y="186" class="svg-mono svg-node-title">models.yaml</text>
          <text x="34" y="203" class="svg-mono svg-muted-sm">odm.config.yaml</text>
          <text x="34" y="226" class="svg-node-sub">fields · ref(target)</text>
          <text x="34" y="242" class="svg-node-sub">$param scopes · hooks</text>
          <text x="34" y="258" class="svg-node-sub">rules · indexes · seeds</text>

          <!-- Arrow: Source -> Shared Parser -->
          <line x1="214" y1="204" x2="246" y2="204" class="svg-edge-amber" marker-end="url(#dp-arr-amber)" />

          <!-- Middle: Shared Loader & Validator -->
          <rect x="250" y="142" width="176" height="124" rx="12" class="svg-node" />
          <text x="338" y="168" text-anchor="middle" class="svg-mono svg-muted-sm">SHARED CORE</text>
          <text x="338" y="191" text-anchor="middle" class="svg-node-title">{{ isKo ? '공유 로더 · 검증기' : 'Shared Loader' }}</text>
          <text x="338" y="213" text-anchor="middle" class="svg-mono svg-muted-sm">loader.ts</text>
          <text x="338" y="230" text-anchor="middle" class="svg-mono svg-muted-sm">shorthand.ts</text>
          <text x="338" y="247" text-anchor="middle" class="svg-mono svg-muted-sm">yaml-validator.ts</text>

          <!-- Branching Bezier Curves -->
          <path d="M426,184 C458,184 456,104 486,104" fill="none" class="svg-edge-amber" marker-end="url(#dp-arr-amber)" />
          <path d="M426,224 C458,224 456,304 486,304" fill="none" class="svg-edge-blue" marker-end="url(#dp-arr-blue)" />

          <!-- Top Branch: Path A Runtime -->
          <rect x="490" y="22" width="450" height="162" rx="13" class="svg-band-amber" />
          <rect x="506" y="34" width="248" height="20" rx="10" class="svg-badge-amber-bg" />
          <text x="630" y="47.5" text-anchor="middle" class="svg-mono svg-badge-amber-tx">PATH A · ZERO-CODEGEN RUNTIME (./yaml)</text>

          <rect x="508" y="70" width="132" height="94" rx="9" class="svg-node" />
          <text x="574" y="96" text-anchor="middle" class="svg-mono svg-chip-tx">compileModel</text>
          <text x="574" y="112" text-anchor="middle" class="svg-mono svg-chip-tx">Schemas()</text>
          <text x="574" y="135" text-anchor="middle" class="svg-node-sub">→ Schema v1</text>
          <text x="574" y="151" text-anchor="middle" class="svg-mono svg-amber-sm">{{ isKo ? 'Zod 불필요' : 'No Zod' }}</text>

          <line x1="640" y1="117" x2="658" y2="117" class="svg-edge-amber" marker-end="url(#dp-arr-amber)" />

          <rect x="662" y="70" width="136" height="94" rx="9" class="svg-node" />
          <text x="730" y="96" text-anchor="middle" class="svg-mono svg-chip-tx">defineDatabase</text>
          <text x="730" y="112" text-anchor="middle" class="svg-mono svg-chip-tx">FromYaml()</text>
          <text x="730" y="135" text-anchor="middle" class="svg-node-sub">+ HookRegistry</text>
          <text x="730" y="151" text-anchor="middle" class="svg-node-sub">+ TransformReg</text>

          <line x1="798" y1="117" x2="816" y2="117" class="svg-edge-amber" marker-end="url(#dp-arr-amber)" />

          <rect x="820" y="70" width="106" height="94" rx="9" class="svg-node-amber" />
          <text x="873" y="102" text-anchor="middle" class="svg-mono svg-chip-tx">seed</text>
          <text x="873" y="118" text-anchor="middle" class="svg-mono svg-chip-tx">Database()</text>
          <text x="873" y="142" text-anchor="middle" class="svg-node-sub">Mem/Emu/Live</text>

          <!-- Bottom Branch: Path B Static CLI -->
          <rect x="490" y="206" width="450" height="184" rx="13" class="svg-band-blue" />
          <rect x="506" y="218" width="268" height="20" rx="10" class="svg-badge-blue-bg" />
          <text x="640" y="231.5" text-anchor="middle" class="svg-mono svg-badge-blue-tx">PATH B · STATIC 4-ARTIFACT CLI (./codegen)</text>

          <!-- 4 Artifact Cards -->
          <rect x="508" y="252" width="204" height="58" rx="9" class="svg-node" />
          <text x="522" y="275" class="svg-mono svg-blue-title">models.gen.ts</text>
          <text x="522" y="294" class="svg-node-sub">Zod v4 / Valibot + defineModel</text>

          <rect x="722" y="252" width="204" height="58" rx="9" class="svg-node" />
          <text x="736" y="275" class="svg-mono svg-blue-title">firestore.rules</text>
          <text x="736" y="294" class="svg-node-sub">{{ isKo ? '필드 타입 · 접근 제어 규칙' : 'Field & Access Security Rules' }}</text>

          <rect x="508" y="320" width="204" height="58" rx="9" class="svg-node" />
          <text x="522" y="343" class="svg-mono svg-blue-title">firestore.indexes.json</text>
          <text x="522" y="362" class="svg-node-sub">{{ isKo ? '복합 색인 · 예외 · TTL' : 'Composite · Exemptions · TTL' }}</text>

          <rect x="722" y="320" width="204" height="58" rx="9" class="svg-node" />
          <text x="736" y="343" class="svg-mono svg-blue-title">fixtures.gen.ts</text>
          <text x="736" y="362" class="svg-node-sub">{{ isKo ? '결정론적 테스트 팩토리' : 'Deterministic Test Factories' }}</text>
        </svg>
      </div>
    </template>

    <!-- ================================================================
         4. READ DATA FLOW (True UML Sequence Diagram in Vector SVG)
         ================================================================ -->
    <template v-else-if="variant === 'read-flow'">
      <div class="ad-shell">
        <div class="ad-bar">
          <span class="ad-bar-tag">SEQUENCE DIAGRAM · READ</span>
          <span class="ad-bar-title">{{ isKo ? '읽기 데이터 흐름: getRaw() (raw 모드) vs get() / TypedQuery (get 모드)' : 'Read Sequence: getRaw() (raw mode) vs get() / TypedQuery (get mode)' }}</span>
        </div>

        <svg
          class="ad-svg"
          viewBox="0 0 960 510"
          role="img"
          :aria-label="isKo ? '읽기 시퀀스 다이어그램' : 'Read sequence diagram'"
        >
          <defs>
            <marker id="rd-arr" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
              <path d="M0,1 L8,4 L0,7 Z" class="svg-fill-amber" />
            </marker>
            <marker id="rd-arr-ret" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
              <path d="M0,1 L8,4 L0,7 Z" class="svg-fill-blue" />
            </marker>
            <marker id="rd-arr-slate" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
              <path d="M0,1 L8,4 L0,7 Z" class="svg-fill-muted" />
            </marker>
          </defs>

          <!-- Lifelines (vertical dashed) -->
          <line x1="90" y1="62" x2="90" y2="492" class="svg-lifeline" />
          <line x1="280" y1="62" x2="280" y2="492" class="svg-lifeline" />
          <line x1="480" y1="62" x2="480" y2="492" class="svg-lifeline" />
          <line x1="680" y1="62" x2="680" y2="492" class="svg-lifeline" />
          <line x1="870" y1="62" x2="870" y2="492" class="svg-lifeline" />

          <!-- Actor Headers -->
          <rect x="30" y="20" width="120" height="40" rx="9" class="svg-node" />
          <text x="90" y="44.5" text-anchor="middle" class="svg-mono svg-chip-tx">App</text>

          <rect x="194" y="20" width="172" height="40" rx="9" class="svg-node-amber" />
          <text x="280" y="44.5" text-anchor="middle" class="svg-mono svg-chip-tx">Doc / TypedQuery</text>

          <rect x="398" y="20" width="164" height="40" rx="9" class="svg-node-violet" />
          <text x="480" y="44.5" text-anchor="middle" class="svg-mono svg-violet-tx" font-weight="700">FirestoreAdapter</text>

          <rect x="594" y="20" width="172" height="40" rx="9" class="svg-node-blue" />
          <text x="680" y="44.5" text-anchor="middle" class="svg-mono svg-blue-title">ConverterPipeline</text>

          <rect x="794" y="20" width="152" height="40" rx="9" class="svg-node-amber" />
          <text x="870" y="44.5" text-anchor="middle" class="svg-mono svg-chip-tx">Schema v1</text>

          <!-- Step 1: App -> Doc -->
          <line x1="90" y1="92" x2="274" y2="92" class="svg-edge-amber" marker-end="url(#rd-arr)" />
          <text x="182" y="85" text-anchor="middle" class="svg-mono svg-seq-label">get() / getRaw()</text>

          <!-- Step 2: Doc -> Adapter -->
          <line x1="280" y1="126" x2="474" y2="126" class="svg-edge-amber" marker-end="url(#rd-arr)" />
          <text x="377" y="119" text-anchor="middle" class="svg-mono svg-seq-label">getDocument / queryCollection</text>

          <!-- Step 3: Adapter -->> Doc -->
          <line x1="480" y1="160" x2="286" y2="160" class="svg-edge-dashed" marker-end="url(#rd-arr-slate)" />
          <text x="383" y="153" text-anchor="middle" class="svg-mono svg-muted-sm">DocumentSnapshotLike</text>

          <!-- ALT Box 1: getRaw() -->
          <rect x="30" y="182" width="908" height="92" rx="10" class="svg-alt-box" />
          <path d="M30,192 A10,10 0 0 1 40,182 H242 L228,206 H30 Z" class="svg-alt-tab" />
          <text x="42" y="198" class="svg-mono svg-alt-tab-tx">alt · getRaw() [mode: raw]</text>

          <line x1="280" y1="226" x2="674" y2="226" class="svg-edge-slate" marker-end="url(#rd-arr-slate)" />
          <text x="480" y="219" text-anchor="middle" class="svg-mono svg-seq-label">fromFirestoreRaw(data)</text>

          <line x1="680" y1="258" x2="96" y2="258" class="svg-edge-dashed" marker-end="url(#rd-arr-slate)" />
          <text x="388" y="251" text-anchor="middle" class="svg-node-sub">{{ isKo ? '저장된 원본 그대로 반환 (id 주입 · 마이그레이션 · 필터 · 검증 생략)' : 'raw stored object unchanged (no id, no migrations, no filters, no validation)' }}</text>

          <!-- ALT Box 2: get() / query -->
          <rect x="30" y="288" width="908" height="196" rx="10" class="svg-alt-box-amber" />
          <path d="M30,298 A10,10 0 0 1 40,288 H266 L252,312 H30 Z" class="svg-alt-tab-amber" />
          <text x="42" y="304" class="svg-mono svg-badge-amber-tx">else · get() / query [mode: get]</text>

          <line x1="280" y1="334" x2="674" y2="334" class="svg-edge-amber" marker-end="url(#rd-arr)" />
          <text x="480" y="327" text-anchor="middle" class="svg-mono svg-seq-label">fromFirestoreGet(data, { id, path, parentId })</text>

          <!-- Internal Pipeline Steps Card on ConverterPipeline lifeline -->
          <rect x="536" y="346" width="288" height="62" rx="8" class="svg-node-blue" />
          <text x="550" y="364" class="svg-mono svg-blue-sub">1. inject id (unless injectId: false)</text>
          <text x="550" y="381" class="svg-mono svg-blue-sub">2. migrations (schemaVersion)</text>
          <text x="550" y="398" class="svg-mono svg-blue-sub">3. readFilters → transforms → afterRead</text>

          <!-- Pipeline -> Schema v1 -->
          <line x1="680" y1="432" x2="864" y2="432" class="svg-edge-amber" marker-end="url(#rd-arr)" />
          <text x="772" y="425" text-anchor="middle" class="svg-mono svg-seq-label">validate(get ?? base)</text>

          <!-- Schema v1 -->> App -->
          <line x1="870" y1="466" x2="96" y2="466" class="svg-edge-blue-dashed" marker-end="url(#rd-arr-ret)" />
          <text x="483" y="459" text-anchor="middle" class="svg-mono svg-blue-title">{{ isKo ? '검증 완료된 타입 안전 출력 객체 (schema output)' : 'validated typed schema output' }}</text>
        </svg>
      </div>
    </template>

    <!-- ================================================================
         5. WRITE DATA FLOW (3-Track Converging Vector Flowchart)
         ================================================================ -->
    <template v-else-if="variant === 'write-flow'">
      <div class="ad-shell">
        <div class="ad-bar">
          <span class="ad-bar-tag">FLOWCHART · WRITE</span>
          <span class="ad-bar-title">{{ isKo ? '쓰기 데이터 흐름: create() · set() · set(merge) / update() → Sentinel 인코딩' : 'Write Pipeline: create() · set() · set(merge) / update() → Sentinel Encoding' }}</span>
        </div>

        <svg
          class="ad-svg"
          viewBox="0 0 960 350"
          role="img"
          :aria-label="isKo ? '쓰기 데이터 흐름도' : 'Write data flow diagram'"
        >
          <defs>
            <marker id="wr-arr-amber" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
              <path d="M0,1 L8,4 L0,7 Z" class="svg-fill-amber" />
            </marker>
            <marker id="wr-arr-blue" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
              <path d="M0,1 L8,4 L0,7 Z" class="svg-fill-blue" />
            </marker>
            <marker id="wr-arr-violet" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
              <path d="M0,1 L8,4 L0,7 Z" class="svg-fill-violet" />
            </marker>
          </defs>

          <!-- Track 1: create() (y=62) -->
          <rect x="20" y="34" width="114" height="54" rx="10" class="svg-node-amber" />
          <text x="77" y="65" text-anchor="middle" class="svg-mono svg-chip-tx">create()</text>
          <line x1="134" y1="61" x2="154" y2="61" class="svg-edge-amber" marker-end="url(#wr-arr-amber)" />

          <rect x="158" y="34" width="136" height="54" rx="9" class="svg-node" />
          <text x="226" y="57" text-anchor="middle" class="svg-chip-tx">{{ isKo ? 'id 제거' : 'Strip id' }}</text>
          <text x="226" y="74" text-anchor="middle" class="svg-mono svg-muted-sm">injectId !== false</text>
          <line x1="294" y1="61" x2="314" y2="61" class="svg-edge-amber" marker-end="url(#wr-arr-amber)" />

          <rect x="318" y="34" width="176" height="54" rx="9" class="svg-node" />
          <text x="406" y="57" text-anchor="middle" class="svg-chip-tx">{{ isKo ? '훅·필터 + 스키마 검증' : 'Hooks · Validate' }}</text>
          <text x="406" y="74" text-anchor="middle" class="svg-mono svg-muted-sm">create ?? set ?? base</text>
          <line x1="494" y1="61" x2="514" y2="61" class="svg-edge-amber" marker-end="url(#wr-arr-amber)" />

          <rect x="518" y="34" width="152" height="54" rx="9" class="svg-node-amber" />
          <text x="594" y="54" text-anchor="middle" class="svg-mono svg-amber-sm">+ createdAt · updatedAt</text>
          <text x="594" y="73" text-anchor="middle" class="svg-mono svg-amber-sm">+ parentalId</text>

          <!-- Track 2: set() (y=172) -->
          <rect x="20" y="144" width="114" height="54" rx="10" class="svg-node-blue" />
          <text x="77" y="168" text-anchor="middle" class="svg-mono svg-blue-title">set()</text>
          <text x="77" y="185" text-anchor="middle" class="svg-node-sub">{{ isKo ? '전체 교체' : 'full replace' }}</text>
          <line x1="134" y1="171" x2="154" y2="171" class="svg-edge-blue" marker-end="url(#wr-arr-blue)" />

          <rect x="158" y="144" width="136" height="54" rx="9" class="svg-node" />
          <text x="226" y="167" text-anchor="middle" class="svg-chip-tx">{{ isKo ? '1차 보호필드 제거' : '1st strip' }}</text>
          <text x="226" y="184" text-anchor="middle" class="svg-mono svg-muted-sm">immutable · id</text>
          <line x1="294" y1="171" x2="314" y2="171" class="svg-edge-blue" marker-end="url(#wr-arr-blue)" />

          <rect x="318" y="144" width="176" height="54" rx="9" class="svg-node" />
          <text x="406" y="167" text-anchor="middle" class="svg-chip-tx">{{ isKo ? '검증 → 2차 제거' : 'Validate → 2nd strip' }}</text>
          <text x="406" y="184" text-anchor="middle" class="svg-mono svg-muted-sm">beforeSet · set ?? base</text>
          <line x1="494" y1="171" x2="514" y2="171" class="svg-edge-blue" marker-end="url(#wr-arr-blue)" />

          <rect x="518" y="144" width="152" height="54" rx="9" class="svg-node-blue" />
          <text x="594" y="168" text-anchor="middle" class="svg-mono svg-blue-title">+ updatedAt</text>
          <text x="594" y="185" text-anchor="middle" class="svg-mono svg-muted-sm">serverTimestamp()</text>

          <!-- Track 3: set(merge) / update() (y=282) -->
          <rect x="20" y="254" width="114" height="54" rx="10" class="svg-node-violet" />
          <text x="77" y="277" text-anchor="middle" class="svg-mono svg-violet-tx" font-weight="700">update()</text>
          <text x="77" y="294" text-anchor="middle" class="svg-mono svg-muted-sm">set(merge)</text>
          <line x1="134" y1="281" x2="154" y2="281" class="svg-edge-violet" marker-end="url(#wr-arr-violet)" />

          <rect x="158" y="254" width="136" height="54" rx="9" class="svg-node" />
          <text x="226" y="276" text-anchor="middle" class="svg-chip-tx">{{ isKo ? '경로 충돌 차단' : 'Path conflict' }}</text>
          <text x="226" y="293" text-anchor="middle" class="svg-mono svg-muted-sm">+ immutable guard</text>
          <line x1="294" y1="281" x2="314" y2="281" class="svg-edge-violet" marker-end="url(#wr-arr-violet)" />

          <rect x="318" y="254" width="176" height="54" rx="9" class="svg-node" />
          <text x="406" y="276" text-anchor="middle" class="svg-chip-tx">Touched-Path {{ isKo ? '검증' : 'check' }}</text>
          <text x="406" y="293" text-anchor="middle" class="svg-mono svg-muted-sm">fieldSchemas · mergeFields</text>

          <!-- Track 3 merges into Track 2 (+updatedAt) -->
          <path d="M494,281 L594,281 L594,202" fill="none" class="svg-edge-violet" marker-end="url(#wr-arr-violet)" />

          <!-- Converging Bus into Sentinel Encoder -->
          <path d="M670,61 L698,61 L698,155 L716,155" fill="none" class="svg-edge-amber" marker-end="url(#wr-arr-amber)" />
          <line x1="670" y1="171" x2="716" y2="171" class="svg-edge-blue" marker-end="url(#wr-arr-blue)" />

          <!-- Sentinel Encoder -->
          <rect x="720" y="120" width="118" height="102" rx="11" class="svg-node-amber" />
          <text x="779" y="150" text-anchor="middle" class="svg-chip-tx">Adapter</text>
          <text x="779" y="168" text-anchor="middle" class="svg-chip-tx">Encoder</text>
          <text x="779" y="190" text-anchor="middle" class="svg-mono svg-amber-sm">WeakSet DFS</text>
          <text x="779" y="206" text-anchor="middle" class="svg-node-sub">sentinels → SDK</text>

          <line x1="838" y1="171" x2="860" y2="171" class="svg-edge-amber" marker-end="url(#wr-arr-amber)" />

          <!-- Database Cylinder -->
          <path d="M864,142 C864,132 940,132 940,142 L940,200 C940,210 864,210 864,200 Z" class="svg-db-body" />
          <ellipse cx="902" cy="142" rx="38" ry="10" class="svg-db-top" />
          <text x="902" y="176" text-anchor="middle" class="svg-mono svg-chip-tx">Firestore</text>
          <text x="902" y="193" text-anchor="middle" class="svg-mono svg-muted-sm">/ Memory</text>
        </svg>
      </div>
    </template>

    <!-- ================================================================
         6. ARCHIVE & RESTORE (True UML Sequence Diagram in Vector SVG)
         ================================================================ -->
    <template v-else-if="variant === 'archive-flow'">
      <div class="ad-shell">
        <div class="ad-bar">
          <span class="ad-bar-tag">SEQUENCE DIAGRAM · TRANSACTION</span>
          <span class="ad-bar-title">{{ isKo ? '아카이브 및 복원 원자적 트랜잭션 시퀀스' : 'Atomic Transactional Archive & Restore Sequence' }}</span>
        </div>

        <svg
          class="ad-svg"
          viewBox="0 0 960 440"
          role="img"
          :aria-label="isKo ? '아카이브 및 복원 시퀀스 다이어그램' : 'Archive and restore sequence diagram'"
        >
          <defs>
            <marker id="ar-arr-amber" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
              <path d="M0,1 L8,4 L0,7 Z" class="svg-fill-amber" />
            </marker>
            <marker id="ar-arr-emerald" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
              <path d="M0,1 L8,4 L0,7 Z" class="svg-fill-emerald" />
            </marker>
            <marker id="ar-arr-red" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
              <path d="M0,1 L8,4 L0,7 Z" class="svg-fill-red" />
            </marker>
          </defs>

          <!-- Lifelines -->
          <line x1="110" y1="62" x2="110" y2="422" class="svg-lifeline" />
          <line x1="350" y1="62" x2="350" y2="422" class="svg-lifeline" />
          <line x1="600" y1="62" x2="600" y2="422" class="svg-lifeline" />
          <line x1="840" y1="62" x2="840" y2="422" class="svg-lifeline" />

          <!-- Actor Headers -->
          <rect x="46" y="20" width="128" height="40" rx="9" class="svg-node" />
          <text x="110" y="44.5" text-anchor="middle" class="svg-mono svg-chip-tx">App</text>

          <rect x="256" y="20" width="188" height="40" rx="9" class="svg-node-amber" />
          <text x="350" y="44.5" text-anchor="middle" class="svg-mono svg-chip-tx">TypedTransaction</text>

          <rect x="506" y="20" width="188" height="40" rx="9" class="svg-node-blue" />
          <text x="600" y="44.5" text-anchor="middle" class="svg-mono svg-blue-title">{{ isKo ? '원본 컬렉션 (Source)' : 'Source Collection' }}</text>

          <rect x="742" y="20" width="196" height="40" rx="9" class="svg-node-emerald" />
          <text x="840" y="44.5" text-anchor="middle" class="svg-mono svg-emerald-sub" font-weight="700">{{ isKo ? '아카이브 컬렉션' : 'Archive Collection' }}</text>

          <!-- Section 1: archive() -->
          <rect x="30" y="76" width="906" height="168" rx="10" class="svg-alt-box-amber" />
          <path d="M30,86 A10,10 0 0 1 40,76 H224 L210,100 H30 Z" class="svg-alt-tab-amber" />
          <text x="42" y="92" class="svg-mono svg-badge-amber-tx">TX 1 · doc.archive()</text>

          <line x1="110" y1="122" x2="344" y2="122" class="svg-edge-amber" marker-end="url(#ar-arr-amber)" />
          <text x="227" y="115" text-anchor="middle" class="svg-mono svg-seq-label">doc.archive()</text>

          <line x1="350" y1="150" x2="594" y2="150" class="svg-edge-amber" marker-end="url(#ar-arr-amber)" />
          <text x="472" y="143" text-anchor="middle" class="svg-mono svg-seq-label">1. get(sourcePath)</text>

          <!-- Missing error note -->
          <line x1="350" y1="172" x2="116" y2="172" class="svg-edge-red-dashed" marker-end="url(#ar-arr-red)" />
          <text x="233" y="166" text-anchor="middle" class="svg-mono svg-red-sm">{{ isKo ? '없으면 DocumentNotFoundError' : 'if missing → DocumentNotFoundError' }}</text>

          <line x1="350" y1="198" x2="834" y2="198" class="svg-edge-amber" marker-end="url(#ar-arr-amber)" />
          <text x="592" y="191" text-anchor="middle" class="svg-mono svg-seq-label">2. create(archivePath, +archivedAt, +updatedAt)</text>

          <line x1="350" y1="228" x2="594" y2="228" class="svg-edge-amber" marker-end="url(#ar-arr-amber)" />
          <text x="472" y="221" text-anchor="middle" class="svg-mono svg-seq-label">3. delete(sourcePath)</text>

          <!-- Section 2: restore() -->
          <rect x="30" y="260" width="906" height="154" rx="10" class="svg-alt-box-emerald" />
          <path d="M30,270 A10,10 0 0 1 40,260 H282 L268,284 H30 Z" class="svg-alt-tab-emerald" />
          <text x="42" y="276" class="svg-mono svg-emerald-sub" font-weight="700">TX 2 · archive.restore(id, target)</text>

          <line x1="110" y1="306" x2="344" y2="306" class="svg-edge-emerald" marker-end="url(#ar-arr-emerald)" />
          <text x="227" y="299" text-anchor="middle" class="svg-mono svg-seq-label">restore(id, target, opts)</text>

          <line x1="350" y1="336" x2="834" y2="336" class="svg-edge-emerald" marker-end="url(#ar-arr-emerald)" />
          <text x="592" y="329" text-anchor="middle" class="svg-mono svg-seq-label">1. get(archivePath) · optional migrate &amp; validate</text>

          <line x1="350" y1="366" x2="594" y2="366" class="svg-edge-emerald" marker-end="url(#ar-arr-emerald)" />
          <text x="472" y="359" text-anchor="middle" class="svg-mono svg-seq-label">2. create(targetPath, -archivedAt, +updatedAt)</text>

          <line x1="350" y1="396" x2="834" y2="396" class="svg-edge-emerald" marker-end="url(#ar-arr-emerald)" />
          <text x="592" y="389" text-anchor="middle" class="svg-mono svg-seq-label">3. delete(archivePath)</text>
        </svg>
      </div>
    </template>
  </figure>
</template>

<style scoped>
.ad-root {
  margin: 22px 0 28px;
}

.ad-shell {
  border: 1px solid var(--vp-c-border);
  border-radius: 16px;
  background: var(--tf-surface-card, var(--vp-c-bg));
  box-shadow: var(--tf-shadow-md);
  overflow: hidden;
}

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

.ad-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
  padding: 12px 18px;
  border-bottom: 1px solid var(--vp-c-divider);
  background: var(--vp-c-bg-soft);
}

.ad-bar-tag {
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--vp-c-brand-soft);
  color: var(--vp-c-brand-1);
  font-family: var(--vp-font-family-mono);
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 0.06em;
}

.ad-bar-title {
  font-size: 13.5px;
  font-weight: 750;
  color: var(--vp-c-text-1);
}

.ad-svg {
  display: block;
  width: 100%;
  height: auto;
  font-family: var(--vp-font-family-base);
}

/* ==========================================================================
   Theme-Reactive Vector SVG Tokens (Light & Dark Automatic)
   ========================================================================== */
.svg-mono {
  font-family: var(--vp-font-family-mono);
}

.svg-band {
  fill: var(--vp-c-bg-soft);
  stroke: var(--vp-c-border);
  stroke-width: 1.4;
}

.svg-band-amber {
  fill: color-mix(in oklab, var(--vp-c-brand-soft) 42%, var(--vp-c-bg-soft));
  stroke: color-mix(in oklab, var(--vp-c-brand-1) 42%, var(--vp-c-border));
  stroke-width: 1.4;
}

.svg-band-blue {
  fill: color-mix(in oklab, #3b82f6 6%, var(--vp-c-bg-soft));
  stroke: color-mix(in oklab, #3b82f6 36%, var(--vp-c-border));
  stroke-width: 1.4;
}

.svg-node {
  fill: var(--vp-c-bg);
  stroke: var(--vp-c-border);
  stroke-width: 1.4;
}

.svg-node-amber {
  fill: color-mix(in oklab, var(--vp-c-brand-soft) 65%, var(--vp-c-bg));
  stroke: color-mix(in oklab, var(--vp-c-brand-1) 55%, var(--vp-c-border));
  stroke-width: 1.5;
}

.svg-node-blue {
  fill: color-mix(in oklab, #3b82f6 10%, var(--vp-c-bg));
  stroke: color-mix(in oklab, #3b82f6 50%, var(--vp-c-border));
  stroke-width: 1.5;
}

.svg-node-violet {
  fill: color-mix(in oklab, #8b5cf6 10%, var(--vp-c-bg));
  stroke: color-mix(in oklab, #8b5cf6 50%, var(--vp-c-border));
  stroke-width: 1.5;
}

.svg-node-emerald {
  fill: color-mix(in oklab, #10b981 10%, var(--vp-c-bg));
  stroke: color-mix(in oklab, #10b981 50%, var(--vp-c-border));
  stroke-width: 1.5;
}

.svg-dark-strip {
  fill: #0f172a;
  stroke: #334155;
  stroke-width: 1;
}

.svg-dark-strip-tx {
  fill: #fde68a;
  font-size: 10.8px;
  font-weight: 600;
}

.svg-db-body {
  fill: color-mix(in oklab, var(--vp-c-brand-soft) 75%, var(--vp-c-bg));
  stroke: var(--vp-c-brand-1);
  stroke-width: 1.8;
}

.svg-db-top {
  fill: color-mix(in oklab, var(--vp-c-brand-1) 24%, var(--vp-c-bg));
  stroke: var(--vp-c-brand-1);
  stroke-width: 1.6;
}

/* Badges */
.svg-badge-amber-bg {
  fill: var(--vp-c-brand-soft);
  stroke: color-mix(in oklab, var(--vp-c-brand-1) 40%, transparent);
  stroke-width: 1;
}

.svg-badge-amber-tx {
  fill: var(--vp-c-brand-1);
  font-size: 10px;
  font-weight: 700;
}

.svg-badge-blue-bg {
  fill: color-mix(in oklab, #3b82f6 16%, transparent);
  stroke: color-mix(in oklab, #3b82f6 40%, transparent);
  stroke-width: 1;
}

.svg-badge-blue-tx {
  fill: #2563eb;
  font-size: 10px;
  font-weight: 700;
}

.svg-badge-violet-bg {
  fill: color-mix(in oklab, #8b5cf6 16%, transparent);
  stroke: color-mix(in oklab, #8b5cf6 40%, transparent);
  stroke-width: 1;
}

.svg-badge-violet-tx {
  fill: #7c3aed;
  font-size: 10px;
  font-weight: 700;
}

:global(.dark) .svg-badge-blue-tx {
  fill: #60a5fa;
}

:global(.dark) .svg-badge-violet-tx {
  fill: #a78bfa;
}

/* Typography */
.svg-zone-label {
  fill: var(--vp-c-text-3);
  font-size: 10.5px;
  font-weight: 700;
  letter-spacing: 0.05em;
}

.svg-layer-title {
  fill: var(--vp-c-text-1);
  font-size: 13px;
  font-weight: 750;
}

.svg-node-title {
  fill: var(--vp-c-text-1);
  font-size: 12.8px;
  font-weight: 700;
}

.svg-node-sub {
  fill: var(--vp-c-text-2);
  font-size: 10.8px;
}

.svg-chip-tx {
  fill: var(--vp-c-text-1);
  font-size: 11.8px;
  font-weight: 700;
}

.svg-muted-sm {
  fill: var(--vp-c-text-3);
  font-size: 10.2px;
}

.svg-amber-sm {
  fill: var(--vp-c-brand-1);
  font-size: 10.4px;
  font-weight: 650;
}

.svg-amber-bold {
  fill: var(--vp-c-brand-1);
  font-weight: 750;
}

.svg-blue-title {
  fill: #1d4ed8;
  font-size: 12px;
  font-weight: 700;
}

.svg-blue-sub {
  fill: #2563eb;
  font-size: 10.4px;
}

.svg-violet-tx {
  fill: #6d28d9;
  font-size: 11.5px;
}

.svg-emerald-sub {
  fill: #047857;
  font-size: 10.8px;
}

.svg-red-sm {
  fill: #dc2626;
  font-size: 10.2px;
  font-weight: 600;
}

:global(.dark) .svg-blue-title {
  fill: #93c5fd;
}

:global(.dark) .svg-blue-sub {
  fill: #60a5fa;
}

:global(.dark) .svg-violet-tx {
  fill: #c4b5fd;
}

:global(.dark) .svg-emerald-sub {
  fill: #34d399;
}

:global(.dark) .svg-red-sm {
  fill: #f87171;
}

.svg-footer-tx {
  fill: var(--vp-c-text-2);
  font-size: 11.5px;
}

.svg-seq-label {
  fill: var(--vp-c-text-1);
  font-size: 11px;
  font-weight: 600;
}

.svg-label-pill {
  fill: var(--vp-c-bg);
  stroke: var(--vp-c-divider);
  stroke-width: 1;
}

.svg-edge-label {
  fill: var(--vp-c-text-2);
  font-size: 10px;
}

/* Edges & Markers */
.svg-fill-amber {
  fill: var(--vp-c-brand-1);
}

.svg-fill-blue {
  fill: #3b82f6;
}

.svg-fill-violet {
  fill: #8b5cf6;
}

.svg-fill-emerald {
  fill: #10b981;
}

.svg-fill-red {
  fill: #ef4444;
}

.svg-fill-muted {
  fill: var(--vp-c-text-3);
}

.svg-edge-amber {
  stroke: var(--vp-c-brand-1);
  stroke-width: 1.9;
}

.svg-edge-blue {
  stroke: #3b82f6;
  stroke-width: 1.8;
}

.svg-edge-violet {
  stroke: #8b5cf6;
  stroke-width: 1.8;
}

.svg-edge-emerald {
  stroke: #10b981;
  stroke-width: 1.8;
}

.svg-edge-slate {
  stroke: var(--vp-c-text-3);
  stroke-width: 1.8;
}

.svg-edge-dashed {
  stroke: var(--vp-c-text-3);
  stroke-width: 1.5;
  stroke-dasharray: 5 4;
}

.svg-edge-blue-dashed {
  stroke: #3b82f6;
  stroke-width: 1.8;
  stroke-dasharray: 5 4;
}

.svg-edge-red-dashed {
  stroke: #ef4444;
  stroke-width: 1.5;
  stroke-dasharray: 4 3;
}

/* Sequence Diagram Lifelines & Alt Frames */
.svg-lifeline {
  stroke: var(--vp-c-divider);
  stroke-width: 1.5;
  stroke-dasharray: 5 5;
}

.svg-alt-box {
  fill: color-mix(in oklab, var(--vp-c-bg-soft) 55%, transparent);
  stroke: var(--vp-c-border);
  stroke-width: 1.3;
}

.svg-alt-box-amber {
  fill: color-mix(in oklab, var(--vp-c-brand-soft) 28%, transparent);
  stroke: color-mix(in oklab, var(--vp-c-brand-1) 42%, var(--vp-c-border));
  stroke-width: 1.3;
}

.svg-alt-box-emerald {
  fill: color-mix(in oklab, #10b981 6%, transparent);
  stroke: color-mix(in oklab, #10b981 42%, var(--vp-c-border));
  stroke-width: 1.3;
}

.svg-alt-tab {
  fill: var(--vp-c-bg-soft);
  stroke: var(--vp-c-border);
  stroke-width: 1.2;
}

.svg-alt-tab-tx {
  fill: var(--vp-c-text-2);
  font-size: 10.2px;
  font-weight: 700;
}

.svg-alt-tab-amber {
  fill: var(--vp-c-brand-soft);
  stroke: color-mix(in oklab, var(--vp-c-brand-1) 40%, transparent);
  stroke-width: 1.2;
}

.svg-alt-tab-emerald {
  fill: color-mix(in oklab, #10b981 14%, var(--vp-c-bg));
  stroke: color-mix(in oklab, #10b981 40%, transparent);
  stroke-width: 1.2;
}
</style>
