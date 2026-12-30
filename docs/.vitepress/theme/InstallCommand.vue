<script setup lang="ts">
import { computed, ref } from 'vue';

type Locale = 'en' | 'ko';
type PackageManager = 'pnpm' | 'npm' | 'yarn' | 'bun';
type PeerPkg = 'zod' | 'yaml' | 'firebase-admin' | 'firebase';

const props = withDefaults(defineProps<{ locale?: Locale }>(), { locale: 'en' });

const MANAGERS: readonly PackageManager[] = ['pnpm', 'npm', 'yarn', 'bun'];
const PEERS: readonly PeerPkg[] = ['zod', 'yaml', 'firebase-admin', 'firebase'];
const BASE_PKG = '@blueheartsworkshop/typed-firestore-odm';

const activeManager = ref<PackageManager>('pnpm');
const selectedPeers = ref<PeerPkg[]>(['zod']);
const copied = ref(false);
let copyTimer: ReturnType<typeof setTimeout> | undefined;

const tabRefs = ref<(HTMLButtonElement | null)[]>([]);

const labels = computed(() =>
  props.locale === 'ko'
    ? {
        tablistLabel: '패키지 매니저 선택',
        optionalPeers: '선택적 Peer 패키지',
        copy: '명령어 복사',
        copied: '복사됨',
      }
    : {
        tablistLabel: 'Select package manager',
        optionalPeers: 'Optional peers',
        copy: 'Copy command',
        copied: 'Copied',
      },
);

const command = computed(() => {
  const prefix =
    activeManager.value === 'npm'
      ? 'npm install'
      : activeManager.value === 'yarn'
        ? 'yarn add'
        : activeManager.value === 'bun'
          ? 'bun add'
          : 'pnpm add';
  const pkgs = [BASE_PKG, ...selectedPeers.value].join(' ');
  return `${prefix} ${pkgs}`;
});

function togglePeer(pkg: PeerPkg): void {
  const idx = selectedPeers.value.indexOf(pkg);
  if (idx >= 0) {
    selectedPeers.value = selectedPeers.value.filter(item => item !== pkg);
  } else {
    selectedPeers.value = [...selectedPeers.value, pkg];
  }
  copied.value = false;
}

function onTabKeydown(event: KeyboardEvent, index: number): void {
  let nextIndex = index;
  if (event.key === 'ArrowRight') nextIndex = (index + 1) % MANAGERS.length;
  else if (event.key === 'ArrowLeft') nextIndex = (index - 1 + MANAGERS.length) % MANAGERS.length;
  else if (event.key === 'Home') nextIndex = 0;
  else if (event.key === 'End') nextIndex = MANAGERS.length - 1;
  else return;

  event.preventDefault();
  const nextManager = MANAGERS[nextIndex];
  if (nextManager) {
    activeManager.value = nextManager;
    copied.value = false;
    tabRefs.value[nextIndex]?.focus();
  }
}

async function copyCommand(): Promise<void> {
  if (typeof navigator === 'undefined' || !navigator.clipboard) return;
  try {
    await navigator.clipboard.writeText(command.value);
    copied.value = true;
    if (copyTimer !== undefined) clearTimeout(copyTimer);
    copyTimer = setTimeout(() => {
      copied.value = false;
    }, 1800);
  } catch {
    copied.value = false;
  }
}
</script>

<template>
  <div class="install-shell">
    <div class="install-card">
      <div class="install-header">
        <div
          class="pm-tablist"
          role="tablist"
          :aria-label="labels.tablistLabel"
        >
          <button
            v-for="(pm, idx) in MANAGERS"
            :key="pm"
            :ref="el => { tabRefs[idx] = el as HTMLButtonElement | null; }"
            type="button"
            role="tab"
            class="pm-tab"
            :aria-selected="activeManager === pm"
            :tabindex="activeManager === pm ? 0 : -1"
            @click="activeManager = pm; copied = false"
            @keydown="onTabKeydown($event, idx)"
          >
            {{ pm }}
          </button>
        </div>

        <div class="peer-row" role="group" :aria-label="labels.optionalPeers">
          <button
            v-for="peer in PEERS"
            :key="peer"
            type="button"
            class="peer-pill"
            :class="{ selected: selectedPeers.includes(peer) }"
            :aria-pressed="selectedPeers.includes(peer)"
            @click="togglePeer(peer)"
          >
            <span aria-hidden="true">{{ selectedPeers.includes(peer) ? '✓' : '+' }}</span>
            <span>{{ peer }}</span>
          </button>
        </div>
      </div>

      <div class="install-body" role="tabpanel">
        <span class="prompt-sign" aria-hidden="true">$</span>
        <code class="cmd-text">{{ command }}</code>
        <button
          type="button"
          class="copy-btn"
          :class="{ copied }"
          :aria-label="copied ? labels.copied : labels.copy"
          @click="copyCommand"
        >
          <svg
            v-if="!copied"
            viewBox="0 0 24 24"
            width="15"
            height="15"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
            <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
          </svg>
          <svg
            v-else
            viewBox="0 0 24 24"
            width="15"
            height="15"
            fill="none"
            stroke="currentColor"
            stroke-width="2.2"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <polyline points="20 6 9 17 4 12" />
          </svg>
          <span>{{ copied ? labels.copied : labels.copy }}</span>
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.install-shell {
  max-width: 720px;
  margin: 4px auto 40px;
}

.install-card {
  border: 1px solid var(--vp-c-border);
  border-radius: 14px;
  background: var(--tf-surface-card, var(--vp-c-bg-soft));
  box-shadow: var(--tf-shadow-md);
  overflow: hidden;
}

.install-header {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px 14px;
  padding: 0 12px;
  border-bottom: 1px solid var(--vp-c-divider);
  background: var(--vp-c-bg-soft);
}

.pm-tablist {
  display: flex;
  align-items: center;
  gap: 2px;
  overflow-x: auto;
}

.pm-tab {
  position: relative;
  flex: none;
  padding: 10px 12px;
  border: none;
  background: transparent;
  color: var(--vp-c-text-2);
  font-family: var(--vp-font-family-mono);
  font-size: 12.5px;
  font-weight: 500;
  cursor: pointer;
  transition: color 0.16s ease;
}

.pm-tab:hover {
  color: var(--vp-c-text-1);
}

.pm-tab[aria-selected='true'] {
  color: var(--vp-c-brand-1);
}

.pm-tab[aria-selected='true']::after {
  content: '';
  position: absolute;
  inset: auto 4px 0 4px;
  border-block-end: 2px solid var(--vp-c-brand-1);
}

.peer-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  padding: 6px 0;
}

.peer-pill {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 3px 9px;
  border: 1px solid var(--vp-c-border);
  border-radius: 999px;
  background: var(--vp-c-bg);
  color: var(--vp-c-text-2);
  font-family: var(--vp-font-family-mono);
  font-size: 11.5px;
  line-height: 1.4;
  cursor: pointer;
  transition: border-color 0.16s ease, color 0.16s ease, background-color 0.16s ease;
}

.peer-pill:hover {
  border-color: var(--vp-c-brand-2);
  color: var(--vp-c-text-1);
}

.peer-pill.selected {
  border-color: var(--vp-c-brand-1);
  background: var(--vp-c-brand-soft);
  color: var(--vp-c-brand-1);
}

.install-body {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 13px 14px 13px 16px;
  background: var(--vp-c-bg);
}

.prompt-sign {
  flex: none;
  color: var(--vp-c-brand-1);
  font-family: var(--vp-font-family-mono);
  font-size: 13.5px;
  font-weight: 700;
  user-select: none;
}

.cmd-text {
  flex: 1;
  min-width: 0;
  overflow-x: auto;
  white-space: nowrap;
  padding: 0 !important;
  border: none !important;
  background: transparent !important;
  color: var(--vp-c-text-1);
  font-family: var(--vp-font-family-mono);
  font-size: 13px;
  line-height: 1.5;
}

.copy-btn {
  display: inline-flex;
  flex: none;
  align-items: center;
  gap: 6px;
  padding: 6px 11px;
  border: 1px solid var(--vp-c-border);
  border-radius: 8px;
  background: var(--vp-c-bg-soft);
  color: var(--vp-c-text-2);
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  transition: border-color 0.16s ease, color 0.16s ease, background-color 0.16s ease;
}

.copy-btn:hover {
  border-color: var(--vp-c-brand-1);
  color: var(--vp-c-brand-1);
}

.copy-btn.copied {
  border-color: var(--vp-c-brand-1);
  background: var(--vp-c-brand-soft);
  color: var(--vp-c-brand-1);
}

@media (forced-colors: active) {
  .pm-tab[aria-selected='true']::after {
    border-block-end-color: Highlight;
  }

  .install-card,
  .peer-pill,
  .copy-btn {
    border: 1px solid CanvasText;
  }
}
</style>
