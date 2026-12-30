<script setup lang="ts">
import { computed, ref } from 'vue';
import { generateFromYaml, generateIndexesFromYaml } from '../../../src/codegen/generator';
import { generateTypesFromYaml } from '../../../src/codegen/dts';
import { generateRulesFromYaml } from '../../../src/codegen/rules';
import { generateFixturesFromYaml } from '../../../src/codegen/fixtures';
import { YamlModelError } from '../../../src/codegen/types';

type Locale = 'en' | 'ko';
type PresetId = 'blog' | 'ecommerce' | 'account' | 'minimal';
type SchemaLibrary = 'zod' | 'valibot';
type ArtifactId = 'models' | 'dts' | 'rules' | 'indexes' | 'fixtures';

interface Preset {
  readonly id: PresetId;
  readonly label: Record<Locale, string>;
  readonly yaml: string;
}

interface ArtifactTab {
  readonly id: ArtifactId;
  readonly filename: string;
  readonly mime: string;
  readonly badge: string;
}

const props = withDefaults(defineProps<{ locale?: Locale }>(), { locale: 'en' });

const DEFAULT_PACKAGE = '@blueheartsworkshop/typed-firestore-odm';

const ARTIFACT_TABS: readonly ArtifactTab[] = [
  { id: 'models', filename: 'models.gen.ts', mime: 'text/typescript;charset=utf-8', badge: 'TS' },
  { id: 'dts', filename: 'odm.d.ts', mime: 'text/typescript;charset=utf-8', badge: 'd.ts' },
  { id: 'rules', filename: 'firestore.rules', mime: 'text/plain;charset=utf-8', badge: 'Rules' },
  { id: 'indexes', filename: 'firestore.indexes.json', mime: 'application/json;charset=utf-8', badge: 'JSON' },
  { id: 'fixtures', filename: 'fixtures.gen.ts', mime: 'text/typescript;charset=utf-8', badge: 'Tests' },
];

const PRESETS: readonly Preset[] = [
  {
    id: 'blog',
    label: { en: 'Blog & Relations', ko: '블로그 & 관계' },
    yaml: `users:
  timestamps: true
  rules:
    read: "true"
    write: "request.auth != null && request.auth.uid == docId"
  fields:
    email: string(email)
    displayName: string
    role: enum(member, admin) = member
    tags: string[] = []
  indexes:
    - [role, createdAt desc]
  scopes:
    byRole:
      where: { role: $role }
      orderBy: [{ field: createdAt, direction: desc }]
  hooks:
    beforeCreate: normalizeUser
  transforms:
    write: trimDisplayName
  seeds:
    - id: ada
      data:
        email: ada@example.com
        displayName: Ada Lovelace
        role: admin
  subcollections:
    posts:
      timestamps: true
      softDelete: true
      rules:
        read: "true"
        create: "request.auth != null"
      fields:
        authorId: ref(users)
        title: string
        body: string
        published: boolean = false
        tags: string[] = []
      indexes:
        - [published, createdAt desc]
      scopes:
        publishedByTag:
          where: { published: true, tags: { arrayContains: $tag } }
          orderBy: [{ field: createdAt, direction: desc }]
`,
  },
  {
    id: 'ecommerce',
    label: { en: 'E-commerce', ko: '이커머스' },
    yaml: `products:
  archive: products_archive
  timestamps: true
  immutableFields: [sku]
  ignoreAttributesAtUpdate: [viewCount]
  rules:
    read: "true"
    write: "request.auth != null && request.auth.token.admin == true"
  fields:
    sku: string
    name:
      type: string
      min: 1
      max: 120
    status: enum(draft, active, archived) = draft
    price:
      type: int
      min: 0
    viewCount: int = 0
    tags: string[] = []
  indexes:
    - [status, price]
orders:
  archive: orders_archive
  timestamps: true
  immutableFields: [items]
  ignoreAttributesAtUpdate: [status]
  rules:
    read: "request.auth != null && request.auth.uid == resource.data.customerId"
    create: "request.auth != null"
  fields:
    customerId: string
    status: enum(pending, paid, shipped, cancelled) = pending
    total:
      type: number
      min: 0
    customer:
      email: string(email)
      name: string
    items:
      type: array
      min: 1
      max: 100
      item:
        type: object
        fields:
          sku: string
          quantity:
            type: int
            min: 1
  indexes:
    - [customerId, status, createdAt desc]
`,
  },
  {
    id: 'account',
    label: { en: 'Account & TTL', ko: '계정 & TTL' },
    yaml: `accounts:
  injectId: false
  timestamps: true
  rules:
    read: "request.auth != null && request.auth.uid == docId"
    write: "request.auth != null && request.auth.uid == docId"
  fields:
    id: string
    email: string(email)
    bio: string | null = null
    nickname: string?
    age:
      type: int
      min: 0
      max: 150
      optional: true
    locale: string = "en-US"
    marketingOptIn: boolean = false
    preferences: record(boolean)
    expiresAt:
      type: timestamp
      optional: true
      ttl: true
`,
  },
  {
    id: 'minimal',
    label: { en: 'Minimal', ko: '미니멀' },
    yaml: `users:
  fields:
    name: string
    email: string(email)
`,
  },
];

const TEXT = {
  en: {
    presets: 'Presets',
    schemaLibrary: 'Schema library',
    packageName: 'Package name',
    packageNamePlaceholder: DEFAULT_PACKAGE,
    yamlInput: 'models.yaml',
    outputTabsLabel: 'Generated artifacts',
    reset: 'Reset',
    copy: 'Copy',
    copied: 'Copied',
    download: 'Download',
    statusValid: 'Valid · 5 artifacts',
    statusError: 'YAML error',
    errorTitle: 'Validation error',
    brokenOutput: 'Fix the YAML error to preview all 5 generated artifacts.',
    lines: (count: number) => `${count} ${count === 1 ? 'line' : 'lines'}`,
    chars: (count: number) => `${count} ${count === 1 ? 'char' : 'chars'}`,
  },
  ko: {
    presets: '프리셋',
    schemaLibrary: '스키마 라이브러리',
    packageName: '패키지 이름',
    packageNamePlaceholder: DEFAULT_PACKAGE,
    yamlInput: 'models.yaml',
    outputTabsLabel: '생성된 아티팩트',
    reset: '초기화',
    copy: '복사',
    copied: '복사됨',
    download: '다운로드',
    statusValid: '유효함 · 아티팩트 5종',
    statusError: 'YAML 오류',
    errorTitle: '검증 오류',
    brokenOutput: 'YAML 오류를 수정하면 5종 아티팩트 미리보기가 표시됩니다.',
    lines: (count: number) => `${count}줄`,
    chars: (count: number) => `${count}자`,
  },
} as const;

const initialPreset = PRESETS[0]!;

const selectedPresetId = ref<PresetId>(initialPreset.id);
const yamlInput = ref(initialPreset.yaml);
const schema = ref<SchemaLibrary>('zod');
const packageName = ref(DEFAULT_PACKAGE);
const activeArtifact = ref<ArtifactId>('models');
const copied = ref(false);
const tabRefs = ref<(HTMLButtonElement | null)[]>([]);
let copiedTimer: ReturnType<typeof setTimeout> | undefined;

const labels = computed(() => TEXT[props.locale]);
const charCount = computed(() => yamlInput.value.length);
const lineCount = computed(() => (yamlInput.value === '' ? 0 : yamlInput.value.split('\n').length));

const activeTabMeta = computed(
  () => ARTIFACT_TABS.find(t => t.id === activeArtifact.value) ?? ARTIFACT_TABS[0]!,
);

interface CompilationResult {
  readonly outputs: Record<ArtifactId, string>;
  readonly error: string | null;
}

const compiled = computed<CompilationResult>(() => {
  const pkg = packageName.value.trim() || DEFAULT_PACKAGE;
  try {
    const models = generateFromYaml(yamlInput.value, {
      schema: schema.value,
      packageName: pkg,
    });
    const dts = generateTypesFromYaml(yamlInput.value, {
      packageName: pkg,
      register: true,
      moduleSpecifiers: ['virtual:typed-firestore-odm/models'],
    });
    const rules = generateRulesFromYaml(yamlInput.value);
    const indexes = generateIndexesFromYaml(yamlInput.value);
    const fixtures = generateFixturesFromYaml(yamlInput.value);
    return {
      outputs: { models, dts, rules, indexes, fixtures },
      error: null,
    };
  } catch (err) {
    const message =
      err instanceof YamlModelError
        ? err.message
        : err instanceof Error
          ? err.message
          : String(err);
    return {
      outputs: { models: '', dts: '', rules: '', indexes: '', fixtures: '' },
      error: message,
    };
  }
});

const generatedCode = computed(() => compiled.value.outputs[activeArtifact.value]);
const errorMessage = computed(() => compiled.value.error);
const outputLineCount = computed(() =>
  generatedCode.value === '' ? 0 : generatedCode.value.split('\n').length,
);

function selectPreset(id: PresetId): void {
  const preset = PRESETS.find(item => item.id === id);
  if (!preset) return;
  selectedPresetId.value = id;
  yamlInput.value = preset.yaml;
  copied.value = false;
}

function resetYaml(): void {
  const preset = PRESETS.find(item => item.id === selectedPresetId.value) ?? initialPreset;
  yamlInput.value = preset.yaml;
  copied.value = false;
}

function onArtifactTabKeydown(event: KeyboardEvent, index: number): void {
  let nextIndex = index;
  if (event.key === 'ArrowRight') nextIndex = (index + 1) % ARTIFACT_TABS.length;
  else if (event.key === 'ArrowLeft') nextIndex = (index - 1 + ARTIFACT_TABS.length) % ARTIFACT_TABS.length;
  else if (event.key === 'Home') nextIndex = 0;
  else if (event.key === 'End') nextIndex = ARTIFACT_TABS.length - 1;
  else return;

  event.preventDefault();
  const nextTab = ARTIFACT_TABS[nextIndex];
  if (nextTab) {
    activeArtifact.value = nextTab.id;
    copied.value = false;
    tabRefs.value[nextIndex]?.focus();
  }
}

async function copyCode(): Promise<void> {
  if (generatedCode.value === '' || typeof navigator === 'undefined' || !navigator.clipboard) return;
  try {
    await navigator.clipboard.writeText(generatedCode.value);
    copied.value = true;
    if (copiedTimer !== undefined) clearTimeout(copiedTimer);
    copiedTimer = setTimeout(() => {
      copied.value = false;
    }, 1600);
  } catch {
    copied.value = false;
  }
}

function downloadCode(): void {
  if (generatedCode.value === '' || typeof document === 'undefined') return;
  const meta = activeTabMeta.value;
  const blob = new Blob([generatedCode.value], { type: meta.mime });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = meta.filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}
</script>

<template>
  <div class="yaml-playground">
    <div class="playground-toolbar">
      <div class="toolbar-group">
        <span class="toolbar-label">{{ labels.presets }}</span>
        <div class="button-row" role="group" :aria-label="labels.presets">
          <button
            v-for="preset in PRESETS"
            :key="preset.id"
            type="button"
            class="pill-button"
            :class="{ active: selectedPresetId === preset.id }"
            :aria-pressed="selectedPresetId === preset.id"
            @click="selectPreset(preset.id)"
          >
            {{ preset.label[props.locale] }}
          </button>
        </div>
      </div>

      <div class="toolbar-group toolbar-options">
        <div class="option">
          <span class="toolbar-label">{{ labels.schemaLibrary }}</span>
          <div class="segmented" role="group" :aria-label="labels.schemaLibrary">
            <button
              type="button"
              :class="{ active: schema === 'zod' }"
              :aria-pressed="schema === 'zod'"
              @click="schema = 'zod'"
            >
              Zod
            </button>
            <button
              type="button"
              :class="{ active: schema === 'valibot' }"
              :aria-pressed="schema === 'valibot'"
              @click="schema = 'valibot'"
            >
              Valibot
            </button>
          </div>
        </div>
        <label class="option package-option">
          <span class="toolbar-label">{{ labels.packageName }}</span>
          <input
            v-model="packageName"
            type="text"
            class="text-input"
            spellcheck="false"
            autocomplete="off"
            autocapitalize="off"
            :placeholder="labels.packageNamePlaceholder"
          >
        </label>
        <div
          class="status-pill"
          :class="errorMessage ? 'is-error' : 'is-valid'"
          role="status"
          aria-live="polite"
        >
          <svg
            v-if="!errorMessage"
            viewBox="0 0 24 24"
            width="14"
            height="14"
            fill="none"
            stroke="currentColor"
            stroke-width="2.4"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <polyline points="20 6 9 17 4 12" />
          </svg>
          <svg
            v-else
            viewBox="0 0 24 24"
            width="14"
            height="14"
            fill="none"
            stroke="currentColor"
            stroke-width="2.2"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <circle cx="12" cy="12" r="10" />
            <line x1="12" y1="8" x2="12" y2="12" />
            <line x1="12" y1="16" x2="12.01" y2="16" />
          </svg>
          <span>{{ errorMessage ? labels.statusError : labels.statusValid }}</span>
        </div>
      </div>
    </div>

    <div v-if="errorMessage" class="error-banner" role="alert">
      <svg
        viewBox="0 0 24 24"
        width="16"
        height="16"
        fill="none"
        stroke="currentColor"
        stroke-width="2.2"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
      >
        <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
        <line x1="12" y1="9" x2="12" y2="13" />
        <line x1="12" y1="17" x2="12.01" y2="17" />
      </svg>
      <span class="error-title">{{ labels.errorTitle }}</span>
      <span class="error-message">{{ errorMessage }}</span>
    </div>

    <div class="panes">
      <section class="pane" :aria-label="labels.yamlInput">
        <header class="pane-header">
          <div class="pane-title">
            <div class="pane-dots" aria-hidden="true">
              <span></span><span></span><span></span>
            </div>
            <span class="pane-file">{{ labels.yamlInput }}</span>
            <span class="pane-meta">{{ labels.lines(lineCount) }} · {{ labels.chars(charCount) }}</span>
          </div>
          <button type="button" class="action-button" @click="resetYaml">{{ labels.reset }}</button>
        </header>
        <textarea
          v-model="yamlInput"
          class="yaml-editor"
          spellcheck="false"
          autocomplete="off"
          autocapitalize="off"
          autocorrect="off"
          wrap="off"
          :aria-label="labels.yamlInput"
        ></textarea>
      </section>

      <section class="pane" :aria-label="activeTabMeta.filename">
        <header class="pane-header output-header">
          <div
            class="artifact-tablist"
            role="tablist"
            :aria-label="labels.outputTabsLabel"
          >
            <button
              v-for="(tab, idx) in ARTIFACT_TABS"
              :key="tab.id"
              :ref="el => { tabRefs[idx] = el as HTMLButtonElement | null; }"
              type="button"
              role="tab"
              class="artifact-tab"
              :aria-selected="activeArtifact === tab.id"
              :tabindex="activeArtifact === tab.id ? 0 : -1"
              @click="activeArtifact = tab.id; copied = false"
              @keydown="onArtifactTabKeydown($event, idx)"
            >
              <span>{{ tab.filename }}</span>
            </button>
          </div>
          <div class="actions">
            <span v-if="outputLineCount > 0" class="pane-meta">{{ labels.lines(outputLineCount) }}</span>
            <button
              type="button"
              class="action-button"
              :class="{ copied }"
              :disabled="generatedCode === ''"
              @click="copyCode"
            >
              {{ copied ? labels.copied : labels.copy }}
            </button>
            <button
              type="button"
              class="action-button"
              :disabled="generatedCode === ''"
              @click="downloadCode"
            >
              {{ labels.download }}
            </button>
          </div>
        </header>
        <pre
          class="code-output"
          :class="{ empty: generatedCode === '' }"
          role="tabpanel"
          tabindex="0"
        ><code v-if="generatedCode !== ''">{{ generatedCode }}</code><span v-else class="empty-output">{{ labels.brokenOutput }}</span></pre>
      </section>
    </div>
  </div>
</template>

<style scoped>
.yaml-playground {
  --yp-radius: 14px;
  display: flex;
  flex-direction: column;
  gap: 14px;
  width: 100%;
  margin: 20px 0 28px;
}

.playground-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  justify-content: space-between;
  gap: 14px 20px;
  padding: 16px 18px;
  border: 1px solid var(--vp-c-border);
  border-radius: var(--yp-radius);
  background: var(--tf-surface-card, var(--vp-c-bg-soft));
  box-shadow: var(--tf-shadow-sm);
}

.toolbar-group {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
}

.toolbar-options {
  flex-direction: row;
  flex-wrap: wrap;
  align-items: flex-end;
  gap: 12px 14px;
}

.toolbar-label {
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  color: var(--vp-c-text-3);
}

.option {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.button-row,
.segmented {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.segmented {
  gap: 2px;
  padding: 2px;
  border: 1px solid var(--vp-c-border);
  border-radius: 9px;
  background: var(--vp-c-bg);
}

.yaml-playground button {
  font: inherit;
  cursor: pointer;
}

.pill-button,
.segmented button {
  border: 1px solid var(--vp-c-border);
  border-radius: 999px;
  background: var(--vp-c-bg);
  color: var(--vp-c-text-2);
  padding: 5px 12px;
  font-size: 12.5px;
  font-weight: 600;
  line-height: 1.4;
  transition: border-color 0.16s ease, color 0.16s ease, background-color 0.16s ease;
}

.segmented button {
  border: none;
  border-radius: 7px;
  padding: 4px 12px;
  background: transparent;
}

.pill-button:hover,
.segmented button:hover {
  border-color: var(--vp-c-brand-1);
  color: var(--vp-c-brand-1);
}

.segmented button:hover {
  border-color: transparent;
}

.pill-button.active,
.segmented button.active {
  border-color: var(--vp-c-brand-1);
  color: var(--vp-c-brand-1);
  background: var(--vp-c-brand-soft);
}

.text-input {
  width: 245px;
  max-width: 100%;
  padding: 6px 10px;
  border: 1px solid var(--vp-c-border);
  border-radius: 9px;
  background: var(--vp-c-bg);
  color: var(--vp-c-text-1);
  font-family: var(--vp-font-family-mono);
  font-size: 12px;
  line-height: 1.5;
  transition: border-color 0.16s ease;
}

.text-input:focus {
  border-color: var(--vp-c-brand-1);
  outline: none;
}

.status-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 32px;
  padding: 0 11px;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 650;
  white-space: nowrap;
}

.status-pill.is-valid {
  border: 1px solid color-mix(in oklab, #10b981 40%, var(--vp-c-border));
  background: color-mix(in oklab, #10b981 12%, transparent);
  color: #047857;
}

:global(.dark) .status-pill.is-valid {
  color: #34d399;
}

.status-pill.is-error {
  border: 1px solid var(--vp-c-danger-1);
  background: var(--vp-c-danger-soft);
  color: var(--vp-c-danger-1);
}

.error-banner {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  padding: 11px 14px;
  border: 1px solid var(--vp-c-danger-1);
  border-radius: 10px;
  background: var(--vp-c-danger-soft);
  color: var(--vp-c-danger-1);
  font-size: 13px;
  line-height: 1.5;
}

.error-title {
  font-weight: 700;
}

.error-message {
  color: var(--vp-c-text-1);
  font-family: var(--vp-font-family-mono);
  font-size: 12px;
  overflow-wrap: anywhere;
}

.panes {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 16px;
  align-items: stretch;
}

@media (min-width: 960px) {
  .panes {
    grid-template-columns: minmax(0, 0.92fr) minmax(0, 1.08fr);
  }
}

.pane {
  display: flex;
  flex-direction: column;
  min-width: 0;
  border: 1px solid var(--vp-c-border);
  border-radius: var(--yp-radius);
  background: var(--tf-surface-card, var(--vp-c-bg-soft));
  box-shadow: var(--tf-shadow-md);
  overflow: hidden;
}

.pane-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  min-height: 44px;
  padding: 0 12px;
  border-bottom: 1px solid var(--vp-c-divider);
  background: var(--vp-c-bg-soft);
}

.output-header {
  padding-inline-start: 6px;
}

.pane-title {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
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

.pane-file {
  font-family: var(--vp-font-family-mono);
  font-size: 12px;
  font-weight: 650;
  color: var(--vp-c-text-1);
}

.pane-meta {
  font-size: 11.5px;
  color: var(--vp-c-text-3);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.artifact-tablist {
  display: flex;
  align-items: stretch;
  gap: 2px;
  overflow-x: auto;
  min-width: 0;
  flex: 1;
}

.artifact-tab {
  position: relative;
  flex: none;
  padding: 12px 10px;
  border: none;
  background: transparent;
  color: var(--vp-c-text-2);
  font-family: var(--vp-font-family-mono);
  font-size: 12px;
  font-weight: 600;
  white-space: nowrap;
  transition: color 0.16s ease;
}

.artifact-tab:hover {
  color: var(--vp-c-text-1);
}

.artifact-tab[aria-selected='true'] {
  color: var(--vp-c-brand-1);
}

.artifact-tab[aria-selected='true']::after {
  content: '';
  position: absolute;
  inset: auto 4px 0 4px;
  border-block-end: 2.5px solid var(--vp-c-brand-1);
}

.actions {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}

.action-button {
  padding: 4px 10px;
  border: 1px solid var(--vp-c-border);
  border-radius: 7px;
  background: var(--vp-c-bg);
  color: var(--vp-c-text-2);
  font-size: 12px;
  font-weight: 600;
  line-height: 1.4;
  white-space: nowrap;
  transition: border-color 0.16s ease, color 0.16s ease, background-color 0.16s ease;
}

.action-button:hover:not(:disabled) {
  border-color: var(--vp-c-brand-1);
  color: var(--vp-c-brand-1);
}

.action-button:disabled {
  cursor: not-allowed;
  opacity: 0.45;
}

.action-button.copied {
  border-color: var(--vp-c-brand-1);
  background: var(--vp-c-brand-soft);
  color: var(--vp-c-brand-1);
}

.yaml-editor {
  box-sizing: border-box;
  flex: 1;
  width: 100%;
  min-height: 520px;
  padding: 16px;
  border: none;
  border-radius: 0;
  background: var(--vp-c-bg);
  color: var(--vp-c-text-1);
  font-family: var(--vp-font-family-mono);
  font-size: 13px;
  line-height: 1.65;
  tab-size: 2;
  resize: vertical;
  outline: none;
}

.yaml-editor:focus {
  box-shadow: inset 0 0 0 1px var(--vp-c-brand-1);
}

.code-output {
  box-sizing: border-box;
  flex: 1;
  min-height: 520px;
  max-height: 680px;
  margin: 0;
  padding: 16px;
  overflow: auto;
  background: var(--vp-c-bg-alt);
  color: var(--vp-c-text-1);
  font-family: var(--vp-font-family-mono);
  font-size: 12.5px;
  line-height: 1.65;
  tab-size: 2;
}

.code-output code {
  font-family: inherit;
  font-size: inherit;
  white-space: pre;
  border: none !important;
  padding: 0 !important;
  background: transparent !important;
}

.code-output.empty {
  display: flex;
  align-items: center;
  justify-content: center;
}

.empty-output {
  color: var(--vp-c-text-2);
  font-family: inherit;
  font-size: 13px;
  text-align: center;
}

@media (max-width: 959px) {
  .toolbar-options {
    width: 100%;
  }

  .package-option {
    flex: 1 1 200px;
  }

  .text-input {
    box-sizing: border-box;
    width: 100%;
  }

  .yaml-editor,
  .code-output {
    min-height: 360px;
    max-height: 500px;
  }
}

@media (forced-colors: active) {
  .artifact-tab[aria-selected='true']::after {
    border-block-end-color: Highlight;
  }

  .playground-toolbar,
  .pane,
  .status-pill,
  .pill-button,
  .action-button {
    border: 1px solid CanvasText;
  }
}
</style>
