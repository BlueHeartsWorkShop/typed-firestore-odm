<script setup lang="ts">
import { computed, ref } from 'vue';
import { generateFromYaml } from '../../../src/codegen/generator';
import { YamlModelError } from '../../../src/codegen/types';

type Locale = 'en' | 'ko';
type PresetId = 'blog' | 'ecommerce' | 'account' | 'minimal';
type SchemaLibrary = 'zod' | 'valibot';

interface Preset {
  readonly id: PresetId;
  readonly label: Record<Locale, string>;
  readonly yaml: string;
}

const props = withDefaults(defineProps<{ locale?: 'en' | 'ko' }>(), { locale: 'en' });

const DEFAULT_PACKAGE = '@blueheartsworkshop/typed-firestore-odm';

const PRESETS: readonly Preset[] = [
  {
    id: 'blog',
    label: { en: 'Blog & Subcollections', ko: '블로그 & 서브컬렉션' },
    yaml: `users:
  timestamps: true
  injectId: false
  fields:
    email: string(email)
    displayName: string
    tags: string[] = []
    manager: ref(users)
  subcollections:
    posts:
      timestamps: true
      fields:
        title: string
        body: string
        tags: string[] = []
      scopes:
        byAuthor:
          where: { authorId: $authorId }
          limit: $limit
          params: [authorId, limit]
      subcollections:
        comments:
          timestamps: true
          fields:
            authorName: string
            authorEmail: string(email)
            body: string
  hooks:
    beforeCreate: [audit]
    beforeUpdate: [touch]
  transforms:
    write: [lowercaseEmail]
    read: [uppercaseDisplayName]
  seeds:
    - id: ada
      data: { name: Ada }
    - id: bob
      data: { name: Bob }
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
    dimensions:
      type: object
      fields:
        width:
          type: number
          min: 0
        height:
          type: number
          min: 0
        depth:
          type: number
          min: 0
    tags: string[] = []
orders:
  archive: orders_archive
  timestamps: true
  immutableFields: [items]
  ignoreAttributesAtUpdate: [status]
  fields:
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
`,
  },
  {
    id: 'account',
    label: { en: 'Account Settings', ko: '계정 설정' },
    yaml: `accounts:
  injectId: false
  timestamps: true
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
    lastSeenAt: timestamp | null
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
    generatedOutput: 'models.gen.ts',
    reset: 'Reset',
    copy: 'Copy',
    copied: 'Copied!',
    download: 'Download models.gen.ts',
    errorTitle: 'YAML error',
    brokenOutput: 'Fix the YAML error to see the generated TypeScript.',
    lines: (count: number) => `${count} ${count === 1 ? 'line' : 'lines'}`,
    chars: (count: number) => `${count} ${count === 1 ? 'char' : 'chars'}`,
  },
  ko: {
    presets: '프리셋',
    schemaLibrary: '스키마 라이브러리',
    packageName: '패키지 이름',
    packageNamePlaceholder: DEFAULT_PACKAGE,
    yamlInput: 'models.yaml',
    generatedOutput: 'models.gen.ts',
    reset: '초기화',
    copy: '복사',
    copied: '복사됨!',
    download: 'models.gen.ts 다운로드',
    errorTitle: 'YAML 오류',
    brokenOutput: 'YAML 오류를 수정하면 생성된 TypeScript가 표시됩니다.',
    lines: (count: number) => `${count}줄`,
    chars: (count: number) => `${count}자`,
  },
} as const;

const initialPreset = PRESETS[0]!;

const selectedPresetId = ref<PresetId>(initialPreset.id);
const yamlInput = ref(initialPreset.yaml);
const schema = ref<SchemaLibrary>('zod');
const packageName = ref(DEFAULT_PACKAGE);
const copied = ref(false);
let copiedTimer: ReturnType<typeof setTimeout> | undefined;

const labels = computed(() => TEXT[props.locale]);
const charCount = computed(() => yamlInput.value.length);
const lineCount = computed(() => (yamlInput.value === '' ? 0 : yamlInput.value.split('\n').length));

const result = computed<{ code: string; error: string | null }>(() => {
  try {
    return {
      code: generateFromYaml(yamlInput.value, {
        schema: schema.value,
        packageName: packageName.value.trim() || '@blueheartsworkshop/typed-firestore-odm',
      }),
      error: null,
    };
  } catch (err) {
    if (err instanceof YamlModelError) {
      return { code: '', error: err.message };
    }
    return { code: '', error: err instanceof Error ? err.message : String(err) };
  }
});

const generatedCode = computed(() => result.value.code);
const errorMessage = computed(() => result.value.error);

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

async function copyCode(): Promise<void> {
  if (generatedCode.value === '') return;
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
  if (generatedCode.value === '') return;
  const blob = new Blob([generatedCode.value], { type: 'text/typescript;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = 'models.gen.ts';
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
      </div>
    </div>

    <div v-if="errorMessage" class="error-banner" role="alert">
      <span class="error-title">{{ labels.errorTitle }}</span>
      <span class="error-message">{{ errorMessage }}</span>
    </div>

    <div class="panes">
      <section class="pane" :aria-label="labels.yamlInput">
        <header class="pane-header">
          <div class="pane-title">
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

      <section class="pane" :aria-label="labels.generatedOutput">
        <header class="pane-header">
          <span class="pane-title">
            <span class="pane-file">{{ labels.generatedOutput }}</span>
          </span>
          <div class="actions">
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
        <pre class="code-output" :class="{ empty: generatedCode === '' }"><code v-if="generatedCode !== ''">{{ generatedCode }}</code><span v-else class="empty-output">{{ labels.brokenOutput }}</span></pre>
      </section>
    </div>
  </div>
</template>

<style scoped>
.yaml-playground {
  --yp-radius: 10px;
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
  gap: 14px 24px;
  padding: 16px;
  border: 1px solid var(--vp-c-border);
  border-radius: var(--yp-radius);
  background: var(--vp-c-bg-soft);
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
  gap: 14px;
}

.toolbar-label {
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: var(--vp-c-text-2);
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
  border-radius: 8px;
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
  color: var(--vp-c-text-1);
  padding: 5px 11px;
  font-size: 13px;
  line-height: 1.4;
  transition: border-color 0.2s, color 0.2s, background-color 0.2s;
}

.segmented button {
  border: none;
  border-radius: 6px;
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
  background: var(--vp-c-bg-alt);
}

.text-input {
  width: 280px;
  max-width: 100%;
  padding: 6px 10px;
  border: 1px solid var(--vp-c-border);
  border-radius: 8px;
  background: var(--vp-c-bg);
  color: var(--vp-c-text-1);
  font-family: var(--vp-font-family-mono);
  font-size: 12px;
  line-height: 1.5;
  outline: none;
  transition: border-color 0.2s;
}

.text-input:focus {
  border-color: var(--vp-c-brand-1);
}

.error-banner {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 8px;
  padding: 10px 14px;
  border: 1px solid var(--vp-c-danger-1);
  border-radius: 8px;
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

@media (min-width: 900px) {
  .panes {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

.pane {
  display: flex;
  flex-direction: column;
  min-width: 0;
  border: 1px solid var(--vp-c-border);
  border-radius: var(--yp-radius);
  background: var(--vp-c-bg-soft);
  overflow: hidden;
}

.pane-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 8px 12px;
  border-bottom: 1px solid var(--vp-c-border);
  background: var(--vp-c-bg-soft);
}

.pane-title {
  display: flex;
  align-items: baseline;
  gap: 10px;
  min-width: 0;
}

.pane-file {
  font-family: var(--vp-font-family-mono);
  font-size: 12px;
  font-weight: 600;
  color: var(--vp-c-text-1);
}

.pane-meta {
  font-size: 12px;
  color: var(--vp-c-text-2);
  white-space: nowrap;
}

.actions {
  display: flex;
  gap: 6px;
  flex-shrink: 0;
}

.action-button {
  padding: 4px 9px;
  border: 1px solid var(--vp-c-border);
  border-radius: 6px;
  background: var(--vp-c-bg);
  color: var(--vp-c-text-2);
  font-size: 12px;
  line-height: 1.4;
  white-space: nowrap;
  transition: border-color 0.2s, color 0.2s;
}

.action-button:hover:not(:disabled) {
  border-color: var(--vp-c-brand-1);
  color: var(--vp-c-brand-1);
}

.action-button:disabled {
  cursor: not-allowed;
  opacity: 0.5;
}

.action-button.copied {
  border-color: var(--vp-c-brand-1);
  color: var(--vp-c-brand-1);
}

.yaml-editor {
  box-sizing: border-box;
  flex: 1;
  width: 100%;
  min-height: 460px;
  padding: 14px;
  border: none;
  border-radius: 0;
  background: var(--vp-c-bg);
  color: var(--vp-c-text-1);
  font-family: var(--vp-font-family-mono);
  font-size: 13px;
  line-height: 1.6;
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
  min-height: 460px;
  max-height: 620px;
  margin: 0;
  padding: 14px;
  overflow: auto;
  background: var(--vp-c-bg-alt);
  color: var(--vp-c-text-1);
  font-family: var(--vp-font-family-mono);
  font-size: 12.5px;
  line-height: 1.6;
  tab-size: 2;
}

.code-output code {
  font-family: inherit;
  font-size: inherit;
  white-space: pre;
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

@media (max-width: 899px) {
  .toolbar-options {
    width: 100%;
  }

  .package-option {
    flex: 1 1 220px;
  }

  .text-input {
    box-sizing: border-box;
    width: 100%;
  }

  .yaml-editor,
  .code-output {
    min-height: 320px;
    max-height: 460px;
  }
}
</style>
