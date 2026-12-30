<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { createMemoryAdapter } from '../../../src/adapters/memory';
import type { MemoryAdapter } from '../../../src/adapters/memory';
import { diffModelsYaml, formatSchemaDiff } from '../../../src/codegen/diff';
import type { SchemaDiffReport } from '../../../src/codegen/diff';
import { parseModelsYaml } from '../../../src/codegen/parser';
import type { FieldSpec, ModelSpec, ModelsConfig, SeedEntry } from '../../../src/codegen/types';
import type { QuerySnapshotMeta, SnapshotChangeType } from '../../../src/core/query';
import { defineDatabaseFromConfig } from '../../../src/yaml/runtime';
import { generateFromYaml, generateIndexesFromYaml } from '../../../src/codegen/generator';
import { generateTypesFromYaml } from '../../../src/codegen/dts';
import { generateRulesFromYaml } from '../../../src/codegen/rules';
import { generateRulesTestsFromYaml } from '../../../src/codegen/rules-test';
import { generateJsonSchemaFromYaml, generateOpenApiFromYaml } from '../../../src/codegen/json-schema';
import { generateFixturesFromYaml } from '../../../src/codegen/fixtures';

type Locale = 'en' | 'ko';
type PresetId = 'blog' | 'ecommerce' | 'account' | 'minimal' | 'declarative';
type SchemaLibrary = 'zod' | 'valibot';
type CodeArtifactId = 'models' | 'dts' | 'rules' | 'rulesTest' | 'indexes' | 'jsonSchema' | 'openapi' | 'fixtures';
type ArtifactId = CodeArtifactId | 'sandbox' | 'diff';

interface SandboxDocument {
  readonly id: string;
  exists(options?: { includeDeleted?: boolean }): Promise<boolean>;
  create(data: Record<string, unknown>): Promise<void>;
  update(data: Record<string, unknown>): Promise<void>;
  delete(): Promise<void>;
  subcollection(key: string): SandboxCollection;
}

/** The slice of `Collection` the sandbox uses; YAML models have no static types here. */
interface SandboxCollection {
  doc(id?: string): SandboxDocument;
  onSnapshot(
    onNext: (docs: readonly unknown[], meta: QuerySnapshotMeta<unknown>) => void,
    onError?: (error: unknown) => void,
  ): () => void;
}

interface SandboxEvent {
  readonly seq: number;
  readonly type: SnapshotChangeType;
  readonly id: string;
  readonly time: Date;
}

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
  { id: 'rulesTest', filename: 'firestore.rules.test.ts', mime: 'text/typescript;charset=utf-8', badge: 'Rules Test' },
  { id: 'indexes', filename: 'firestore.indexes.json', mime: 'application/json;charset=utf-8', badge: 'JSON' },
  { id: 'jsonSchema', filename: 'schema.json', mime: 'application/json;charset=utf-8', badge: 'Schema' },
  { id: 'openapi', filename: 'openapi.json', mime: 'application/json;charset=utf-8', badge: 'OpenAPI' },
  { id: 'fixtures', filename: 'fixtures.gen.ts', mime: 'text/typescript;charset=utf-8', badge: 'Tests' },
  { id: 'sandbox', filename: 'live-sandbox', mime: 'application/json;charset=utf-8', badge: 'Live' },
  { id: 'diff', filename: 'schema.diff.md', mime: 'text/markdown;charset=utf-8', badge: 'Diff' },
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
  {
    id: 'declarative',
    label: { en: 'Declarative Suite (v1.0)', ko: '선언형 스위트 (v1.0)' },
    yaml: `roles:
  admin: "request.auth != null && request.auth.token.role == 'admin'"
  editor: "request.auth != null && request.auth.token.role in ['admin', 'editor']"
models:
  authors:
    timestamps: true
    access:
      read: public
      create: authenticated
      update: role(admin)
      delete: role(admin)
    fields:
      name: string
      email: string(email)
    seeds:
      - id: ada
        data:
          name: Ada Lovelace
          email: ada@example.com
  articles:
    timestamps: true
    optimisticLock: true
    key: "{authorId}_{slug}"
    derive:
      slug:
        from: title
        op: slug
    access:
      read: public
      create: [authenticated, owner(authorId)]
      update: [owner(authorId), role(editor)]
      delete: role(admin)
    fields:
      authorId: ref(authors)
      title: string
      slug: string?
      category: string = general
      status:
        type: enum
        values: [draft, review, published, archived]
        default: draft
        transitions:
          draft: [review, archived]
          review: [draft, published]
          published: [archived]
          archived: []
      embedding:
        type: vector
        dimension: 384
        distanceMeasure: COSINE
        optional: true
    scopes:
      byCategory:
        where: { category: $category, status: published }
        orderBy: [{ field: createdAt, direction: desc }]
      similar:
        where: { category: $category }
        nearest:
          field: embedding
          queryVector: $queryVector
          limit: 10
          distanceMeasure: COSINE
    seeds:
      - id: ada_hello-world
        data:
          authorId: ada
          title: Hello World
          slug: hello-world
          category: guide
          status: draft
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
    autoIndexes: 'Auto-indexes',
    statusValid: 'Valid · 8 artifacts',
    statusError: 'YAML error',
    errorTitle: 'Validation error',
    brokenOutput: 'Fix the YAML error to preview all 8 generated artifacts.',
    lines: (count: number) => `${count} ${count === 1 ? 'line' : 'lines'}`,
    chars: (count: number) => `${count} ${count === 1 ? 'char' : 'chars'}`,
    sandboxTab: 'Live in-memory sandbox',
    diffTab: 'Schema diff against the preset',
    model: 'Model',
    loadSeeds: 'Load Seeds',
    createDoc: 'Create Sample Doc',
    updateDoc: 'Update First Doc',
    deleteDoc: 'Delete First Doc',
    resetDb: 'Reset DB',
    documents: (count: number) => `Live documents (${count})`,
    noDocuments: 'No documents yet. Load seeds or create a sample document.',
    eventLog: 'onSnapshot event log',
    noEvents: 'No events yet.',
    changeTypes: { added: 'added', modified: 'modified', removed: 'removed' },
    sandboxError: 'Sandbox error',
    seedsLoaded: (created: number, skipped: number) => `Seeds: ${created} created, ${skipped} already present.`,
    nothingToUpdate: 'This model has no field that can be updated.',
    diffBroken: 'Fix the YAML error to compare schemas.',
    noChanges: 'No schema changes compared with the selected preset.',
    applyBreaking: 'Apply Sample Breaking Change',
    breaking: (count: number) => `${count} breaking`,
    nonBreaking: (count: number) => `${count} non-breaking`,
    migrations: 'Suggested migrations (YAML)',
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
    autoIndexes: '자동 인덱스',
    statusValid: '유효함 · 아티팩트 8종',
    statusError: 'YAML 오류',
    errorTitle: '검증 오류',
    brokenOutput: 'YAML 오류를 수정하면 8종 아티팩트 미리보기가 표시됩니다.',
    lines: (count: number) => `${count}줄`,
    chars: (count: number) => `${count}자`,
    sandboxTab: '인메모리 라이브 샌드박스',
    diffTab: '프리셋 대비 스키마 변경점',
    model: '모델',
    loadSeeds: '시드 불러오기',
    createDoc: '샘플 문서 생성',
    updateDoc: '첫 문서 수정',
    deleteDoc: '첫 문서 삭제',
    resetDb: 'DB 초기화',
    documents: (count: number) => `실시간 문서 (${count})`,
    noDocuments: '문서가 없습니다. 시드를 불러오거나 샘플 문서를 생성하세요.',
    eventLog: 'onSnapshot 이벤트 로그',
    noEvents: '아직 이벤트가 없습니다.',
    changeTypes: { added: '추가', modified: '수정', removed: '삭제' },
    sandboxError: '샌드박스 오류',
    seedsLoaded: (created: number, skipped: number) => `시드: ${created}건 생성, ${skipped}건은 이미 있습니다.`,
    nothingToUpdate: '이 모델에는 수정할 수 있는 필드가 없습니다.',
    diffBroken: 'YAML 오류를 수정하면 스키마를 비교할 수 있습니다.',
    noChanges: '선택한 프리셋과 비교해 스키마 변경이 없습니다.',
    applyBreaking: '샘플 Breaking 변경 적용',
    breaking: (count: number) => `Breaking ${count}건`,
    nonBreaking: (count: number) => `Non-breaking ${count}건`,
    migrations: '제안 마이그레이션 (YAML)',
  },
} as const;

const initialPreset = PRESETS[0]!;

const selectedPresetId = ref<PresetId>(initialPreset.id);
const yamlInput = ref(initialPreset.yaml);
const schema = ref<SchemaLibrary>('zod');
const packageName = ref(DEFAULT_PACKAGE);
const autoIndexes = ref(true);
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
  readonly outputs: Record<CodeArtifactId, string>;
  readonly error: string | null;
}

interface BaseCompilationResult {
  readonly outputs: Record<Exclude<CodeArtifactId, 'indexes'>, string>;
  readonly error: string | null;
}

interface IndexesCompilationResult {
  readonly indexes: string;
  readonly error: string | null;
}

const baseCompiled = computed<BaseCompilationResult>(() => {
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
    const rulesTest = generateRulesTestsFromYaml(yamlInput.value);
    const jsonSchema = generateJsonSchemaFromYaml(yamlInput.value);
    const openapi = generateOpenApiFromYaml(yamlInput.value);
    const fixtures = generateFixturesFromYaml(yamlInput.value);
    return {
      outputs: { models, dts, rules, rulesTest, jsonSchema, openapi, fixtures },
      error: null,
    };
  } catch (err) {
    return {
      outputs: { models: '', dts: '', rules: '', rulesTest: '', jsonSchema: '', openapi: '', fixtures: '' },
      error: errorText(err),
    };
  }
});

const indexesCompiled = computed<IndexesCompilationResult>(() => {
  try {
    return {
      indexes: generateIndexesFromYaml(yamlInput.value, { autoIndexes: autoIndexes.value }),
      error: null,
    };
  } catch (err) {
    return { indexes: '', error: errorText(err) };
  }
});

const compiled = computed<CompilationResult>(() => ({
  outputs: { ...baseCompiled.value.outputs, indexes: indexesCompiled.value.indexes },
  error: baseCompiled.value.error ?? indexesCompiled.value.error,
}));

// ── Schema diff ────────────────────────────────────────────────────────────
const diffResult = computed<{ report: SchemaDiffReport | null; error: string | null }>(() => {
  const baseline = PRESETS.find(item => item.id === selectedPresetId.value) ?? initialPreset;
  try {
    return { report: diffModelsYaml(baseline.yaml, yamlInput.value), error: null };
  } catch (err) {
    return { report: null, error: errorText(err) };
  }
});

const diffMarkdown = computed(() => {
  const { report } = diffResult.value;
  return report === null ? '' : formatSchemaDiff(report, { format: 'markdown' });
});

/** Adds a required field to the first `fields:` block, which the diff reports as breaking. */
function applyBreakingChange(): void {
  const addRequired = (yaml: string): string => yaml.replace(
    /^[ \t]*fields:[ \t]*(?:#.*)?\r?\n([ \t]+)/m,
    (match: string, indent: string) => `${match}requiredSampleField: string\n${indent}`,
  );
  const next = addRequired(yamlInput.value);
  const preset = PRESETS.find(item => item.id === selectedPresetId.value) ?? initialPreset;
  // Flow-style YAML has no block to extend, so start again from the preset.
  yamlInput.value = next === yamlInput.value ? addRequired(preset.yaml) : next;
  copied.value = false;
}

// ── Live sandbox ───────────────────────────────────────────────────────────
const MAX_EVENTS = 100;

const sandboxModels = ref<string[]>([]);
const sandboxModel = ref('');
const sandboxDocs = ref<{ id: string; data: unknown }[]>([]);
const sandboxEvents = ref<SandboxEvent[]>([]);
const sandboxError = ref<string | null>(null);
const sandboxNotice = ref<((text: (typeof TEXT)[Locale]) => string) | null>(null);
const sandboxBusy = ref(false);
const sandboxReady = ref(false);

let sandbox: {
  readonly config: ModelsConfig;
  readonly adapter: MemoryAdapter;
  readonly collections: Readonly<Record<string, SandboxCollection>>;
} | undefined;
let unsubscribe: (() => void) | undefined;
let eventSeq = 0;
let sampleSeq = 0;

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** No-op handlers for every hook/transform name the YAML declares. */
function passthroughRegistry(config: ModelsConfig) {
  const hooks: [string, () => undefined][] = [];
  const transforms: [string, (value: unknown) => unknown][] = [];
  const walk = (models: Readonly<Record<string, ModelSpec>>): void => {
    for (const model of Object.values(models)) {
      for (const names of Object.values(model.hooks ?? {})) {
        for (const name of names ?? []) hooks.push([name, () => undefined]);
      }
      for (const names of Object.values(model.transforms ?? {})) {
        for (const name of names ?? []) transforms.push([name, value => value]);
      }
      walk(model.subcollections ?? {});
    }
  };
  walk(config.models);
  return { hooks: Object.fromEntries(hooks), transforms: Object.fromEntries(transforms) };
}

function stopSubscription(): void {
  unsubscribe?.();
  unsubscribe = undefined;
}

function teardownSandbox(): void {
  stopSubscription();
  sandbox = undefined;
  sandboxReady.value = false;
  sandboxBusy.value = false;
  sandboxDocs.value = [];
  sandboxEvents.value = [];
  sandboxError.value = null;
  sandboxNotice.value = null;
}

function subscribeModel(): void {
  stopSubscription();
  sandboxDocs.value = [];
  sandboxEvents.value = [];
  sandboxNotice.value = null;
  const collection = sandbox?.collections[sandboxModel.value];
  if (collection === undefined) return;

  const live = new Map<string, unknown>();
  try {
    unsubscribe = collection.onSnapshot((_docs, meta) => {
      const time = new Date();
      const events: SandboxEvent[] = [];
      for (const { type, id, doc } of meta.changes) {
        if (type === 'removed') live.delete(id);
        else live.set(id, doc);
        events.push({ seq: ++eventSeq, type, id, time });
      }
      // Same order as the unfiltered query, which sorts by document ID.
      sandboxDocs.value = [...live]
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([id, data]) => ({ id, data }));
      sandboxEvents.value = [...events.reverse(), ...sandboxEvents.value].slice(0, MAX_EVENTS);
    }, (err) => {
      sandboxError.value = errorText(err);
    });
  } catch (err) {
    sandboxError.value = errorText(err);
  }
}

function buildSandbox(): void {
  teardownSandbox();
  if (typeof window === 'undefined') return;
  try {
    const config = parseModelsYaml(yamlInput.value);
    const adapter = createMemoryAdapter();
    const database = defineDatabaseFromConfig(config, adapter, passthroughRegistry(config));
    sandbox = {
      config,
      adapter,
      collections: database.collections as unknown as Record<string, SandboxCollection>,
    };
    sandboxModels.value = Object.keys(config.models);
    if (!sandboxModels.value.includes(sandboxModel.value)) sandboxModel.value = sandboxModels.value[0] ?? '';
    sandboxReady.value = true;
    subscribeModel();
  } catch (err) {
    sandboxModels.value = [];
    sandboxError.value = errorText(err);
  }
}

watch(yamlInput, () => {
  if (activeArtifact.value === 'sandbox') buildSandbox();
  else teardownSandbox();
});
watch(activeArtifact, (id) => {
  if (id === 'sandbox' && sandbox === undefined) buildSandbox();
});
onBeforeUnmount(() => {
  teardownSandbox();
  if (copiedTimer !== undefined) clearTimeout(copiedTimer);
});

function sampleValue(spec: FieldSpec, key: string, n: number): unknown {
  switch (spec.kind) {
    case 'string': {
      if (spec.format === 'email') return `user${n}@example.com`;
      if (spec.format === 'url') return `https://example.com/${n}`;
      if (spec.format === 'uuid') return `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
      return `${key} ${n}`.padEnd(spec.min ?? 0, 'x').slice(0, spec.max);
    }
    case 'number':
    case 'int': {
      const min = spec.min === undefined ? -Infinity : spec.kind === 'int' ? Math.ceil(spec.min) : spec.min;
      return Math.min(Math.max(n, min), spec.max ?? Infinity);
    }
    case 'boolean': return n % 2 === 0;
    case 'date':
    case 'timestamp': return new Date();
    case 'enum': return spec.values[0];
    case 'ref': return `sample-${n}`;
    case 'array': {
      const length = Math.min(Math.max(spec.min ?? 1, 1), spec.max ?? Infinity);
      return Array.from({ length }, (_, i) => sampleValue(spec.item, key, n + i));
    }
    case 'record': return {};
    case 'object': return sampleData(spec.fields, n);
    case 'union': {
      const [tag, fields] = Object.entries(spec.variants)[0]!;
      return { [spec.discriminator]: tag, ...sampleData(fields, n) };
    }
    default: return `${key} ${n}`;
  }
}

/** Only required fields: defaults and optional fields are left to the schema. */
function sampleData(fields: Readonly<Record<string, FieldSpec>>, n: number): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(fields)
      .filter(([, spec]) => !spec.readOnly && !spec.optional && spec.default === undefined)
      .map(([key, spec]) => [key, sampleValue(spec, key, n)]),
  );
}

function sampleUpdate(model: ModelSpec, current: unknown): Record<string, unknown> | undefined {
  const locked = new Set(['id', ...(model.immutableFields ?? []), ...(model.ignoreAttributesAtUpdate ?? [])]);
  const candidates = Object.entries(model.fields).filter(([key, spec]) =>
    !locked.has(key) && !spec.immutable && !spec.ignoreOnUpdate && !spec.readOnly && !spec.createOnly &&
    ['string', 'number', 'int', 'boolean', 'enum'].includes(spec.kind));
  const picked =
    candidates.find(([, spec]) => spec.kind === 'string' && spec.format === undefined && spec.pattern === undefined) ??
    candidates[0];
  if (picked === undefined) return undefined;
  const [key, spec] = picked;
  const previous = (current as Record<string, unknown>)[key];
  if (spec.kind === 'boolean') return { [key]: previous !== true };
  if (spec.kind === 'enum') {
    return { [key]: spec.values[(spec.values.indexOf(previous as string) + 1) % spec.values.length] };
  }
  return { [key]: sampleValue(spec, key, ++sampleSeq) };
}

async function runSandboxAction(
  action: (current: NonNullable<typeof sandbox>, collection: SandboxCollection, model: ModelSpec) => Promise<void>,
): Promise<void> {
  const current = sandbox;
  const collection = current?.collections[sandboxModel.value];
  const model = current?.config.models[sandboxModel.value];
  if (current === undefined || collection === undefined || model === undefined || sandboxBusy.value) return;
  sandboxBusy.value = true;
  sandboxError.value = null;
  sandboxNotice.value = null;
  try {
    await action(current, collection, model);
  } catch (err) {
    // A YAML edit may have replaced the database while the write was in flight.
    if (sandbox === current) sandboxError.value = errorText(err);
  } finally {
    if (sandbox === current) sandboxBusy.value = false;
  }
}

const seedEntries = computed<readonly SeedEntry[]>(() => {
  if (!sandboxReady.value) return [];
  const key = sandboxModel.value;
  return [...(sandbox?.config.models[key]?.seeds ?? []), ...(sandbox?.config.seeds?.[key] ?? [])];
});

function loadSeeds(): Promise<void> {
  const entries = seedEntries.value;
  return runSandboxAction(async (current, collection) => {
    let created = 0;
    let skipped = 0;
    const load = async (target: SandboxCollection, seeds: readonly SeedEntry[]): Promise<void> => {
      for (const seed of seeds) {
        const document = target.doc(seed.id);
        if (await document.exists({ includeDeleted: true })) {
          skipped++;
        } else {
          await document.create({ ...seed.data });
          created++;
        }
        for (const [key, children] of Object.entries(seed.subcollections ?? {})) {
          await load(document.subcollection(key), children);
        }
      }
    };
    await load(collection, entries);
    if (sandbox === current) sandboxNotice.value = text => text.seedsLoaded(created, skipped);
  });
}

function createSampleDoc(): Promise<void> {
  return runSandboxAction(async (_current, collection, model) => {
    const document = collection.doc();
    const data = sampleData(model.fields, ++sampleSeq);
    if (Object.hasOwn(model.fields, 'id')) data.id = document.id;
    await document.create(data);
  });
}

function updateFirstDoc(): Promise<void> {
  return runSandboxAction(async (_current, collection, model) => {
    const first = sandboxDocs.value[0];
    if (first === undefined) return;
    const data = sampleUpdate(model, first.data);
    if (data === undefined) {
      sandboxNotice.value = text => text.nothingToUpdate;
      return;
    }
    await collection.doc(first.id).update(data);
  });
}

function deleteFirstDoc(): Promise<void> {
  return runSandboxAction(async (_current, collection) => {
    const first = sandboxDocs.value[0];
    if (first !== undefined) await collection.doc(first.id).delete();
  });
}

function resetDatabase(): void {
  sandboxError.value = null;
  sandboxNotice.value = null;
  sandbox?.adapter.clear();
}

function toJson(value: unknown): string {
  return JSON.stringify(value, (_key, item: unknown) => {
    const toDate = (item as { toDate?: unknown } | null)?.toDate;
    return typeof toDate === 'function' ? (item as { toDate(): Date }).toDate().toISOString() : item;
  }, 2);
}

const sandboxDocsJson = computed(() => toJson(sandboxDocs.value));

// ── Output shared by copy / download ───────────────────────────────────────
const generatedCode = computed(() => {
  const id = activeArtifact.value;
  if (id === 'sandbox') {
    return sandboxReady.value
      ? toJson({ model: sandboxModel.value, documents: sandboxDocs.value, events: sandboxEvents.value })
      : '';
  }
  if (id === 'diff') {
    const migrations = diffResult.value.report?.suggestedMigrationsYaml;
    return migrations
      ? `${diffMarkdown.value}\n\n\`\`\`yaml\n${migrations}\`\`\`\n`
      : diffMarkdown.value;
  }
  return compiled.value.outputs[id];
});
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
  anchor.download = meta.id === 'sandbox' ? `${meta.filename}.json` : meta.filename;
  document.body.appendChild(anchor);
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
  anchor.remove();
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
        <label class="option toggle-option">
          <input
            v-model="autoIndexes"
            type="checkbox"
            class="toggle-checkbox"
          >
          <span class="toolbar-label">{{ labels.autoIndexes }}</span>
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
              :title="tab.id === 'sandbox' ? labels.sandboxTab : tab.id === 'diff' ? labels.diffTab : undefined"
              @click="activeArtifact = tab.id; copied = false"
              @keydown="onArtifactTabKeydown($event, idx)"
            >
              <span>{{ tab.filename }}</span>
              <span v-if="tab.id === 'sandbox' || tab.id === 'diff'" class="tab-badge">{{ tab.badge }}</span>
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
        <div v-if="activeArtifact === 'sandbox'" class="code-output tool-panel" role="tabpanel" tabindex="0">
          <div class="sandbox-controls">
            <label class="sandbox-model">
              <span class="toolbar-label">{{ labels.model }}</span>
              <select
                v-model="sandboxModel"
                class="text-input"
                :disabled="!sandboxReady || sandboxModels.length === 0"
                @change="sandboxError = null; subscribeModel()"
              >
                <option v-for="name in sandboxModels" :key="name" :value="name">{{ name }}</option>
              </select>
            </label>
            <button
              type="button"
              class="action-button"
              :disabled="!sandboxReady || sandboxBusy || seedEntries.length === 0 || !sandboxModel"
              @click="loadSeeds"
            >
              {{ labels.loadSeeds }}
            </button>
            <button type="button" class="action-button" :disabled="!sandboxReady || sandboxBusy || !sandboxModel" @click="createSampleDoc">
              {{ labels.createDoc }}
            </button>
            <button
              type="button"
              class="action-button"
              :disabled="!sandboxReady || sandboxBusy || sandboxDocs.length === 0 || !sandboxModel"
              @click="updateFirstDoc"
            >
              {{ labels.updateDoc }}
            </button>
            <button
              type="button"
              class="action-button"
              :disabled="!sandboxReady || sandboxBusy || sandboxDocs.length === 0 || !sandboxModel"
              @click="deleteFirstDoc"
            >
              {{ labels.deleteDoc }}
            </button>
            <button type="button" class="action-button" :disabled="!sandboxReady || sandboxBusy || !sandboxModel" @click="resetDatabase">
              {{ labels.resetDb }}
            </button>
          </div>

          <div v-if="sandboxError" class="error-banner" role="alert">
            <span class="error-title">{{ labels.sandboxError }}</span>
            <span class="error-message">{{ sandboxError }}</span>
          </div>
          <p v-if="sandboxNotice" class="panel-note" role="status">{{ sandboxNotice(labels) }}</p>

          <template v-if="sandboxReady">
            <h4 class="toolbar-label">{{ labels.documents(sandboxDocs.length) }}</h4>
            <pre v-if="sandboxDocs.length > 0" class="panel-code"><code>{{ sandboxDocsJson }}</code></pre>
            <p v-else class="panel-note">{{ labels.noDocuments }}</p>

            <h4 class="toolbar-label">{{ labels.eventLog }}</h4>
            <ul v-if="sandboxEvents.length > 0" class="event-log" aria-live="polite">
              <li v-for="event in sandboxEvents" :key="event.seq">
                <span class="change-badge" :class="`is-${event.type}`">{{ labels.changeTypes[event.type] }}</span>
                <span class="pane-meta">{{ event.time.toLocaleTimeString(props.locale) }}</span>
                <span class="event-id">{{ event.id }}</span>
              </li>
            </ul>
            <p v-else class="panel-note">{{ labels.noEvents }}</p>
          </template>
        </div>

        <div v-else-if="activeArtifact === 'diff'" class="code-output tool-panel" role="tabpanel" tabindex="0">
          <template v-if="diffResult.report">
            <template v-if="diffResult.report.changes.length === 0">
              <p class="panel-note">{{ labels.noChanges }}</p>
              <div>
                <button type="button" class="action-button" @click="applyBreakingChange">
                  {{ labels.applyBreaking }}
                </button>
              </div>
            </template>
            <template v-else>
              <div class="diff-summary">
                <span class="change-badge is-removed">{{ labels.breaking(diffResult.report.breakingCount) }}</span>
                <span class="change-badge is-added">{{ labels.nonBreaking(diffResult.report.nonBreakingCount) }}</span>
              </div>
              <pre class="panel-code is-wrapped"><code>{{ diffMarkdown }}</code></pre>
              <template v-if="diffResult.report.suggestedMigrationsYaml">
                <h4 class="toolbar-label">{{ labels.migrations }}</h4>
                <pre class="panel-code"><code>{{ diffResult.report.suggestedMigrationsYaml }}</code></pre>
              </template>
            </template>
          </template>
          <template v-else>
            <p class="panel-note">{{ labels.diffBroken }}</p>
            <p class="error-message">{{ diffResult.error }}</p>
          </template>
        </div>

        <pre
          v-else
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

.toggle-option {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  cursor: pointer;
  user-select: none;
}

.toggle-checkbox {
  accent-color: var(--vp-c-brand-1);
  width: 14px;
  height: 14px;
  cursor: pointer;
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

:global(.dark .yaml-playground .status-pill.is-valid) {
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
  flex-wrap: wrap;
  padding-inline-start: 6px;
}

.output-header .artifact-tablist {
  flex-basis: 100%;
}

.output-header .actions {
  margin-inline-start: auto;
  padding-bottom: 8px;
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

.tab-badge {
  margin-inline-start: 6px;
  padding: 1px 6px;
  border-radius: 999px;
  background: var(--vp-c-brand-soft);
  color: var(--vp-c-brand-1);
  font-size: 10px;
  font-weight: 700;
}

.tool-panel {
  display: flex;
  flex-direction: column;
  gap: 12px;
  font-family: var(--vp-font-family-base);
}

.tool-panel > * {
  flex-shrink: 0;
}

.tool-panel h4 {
  margin: 0;
}

.sandbox-controls,
.diff-summary {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}

.sandbox-model {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  margin-inline-end: 4px;
}

.sandbox-model select {
  width: auto;
}

.panel-note {
  margin: 0;
  color: var(--vp-c-text-2);
  font-size: 13px;
}

.tool-panel .panel-code {
  max-height: 260px;
  margin: 0;
  padding: 12px;
  overflow: auto;
  border: 1px solid var(--vp-c-divider);
  border-radius: 10px;
  background: var(--vp-c-bg);
  font-family: var(--vp-font-family-mono);
}

.tool-panel .panel-code.is-wrapped code {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.event-log {
  max-height: 220px;
  margin: 0;
  padding: 0;
  overflow: auto;
  list-style: none;
}

.event-log li {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0;
  padding: 4px 0;
  border-bottom: 1px solid var(--vp-c-divider);
}

.event-id {
  font-family: var(--vp-font-family-mono);
  font-size: 12px;
  overflow-wrap: anywhere;
}

.change-badge {
  padding: 1px 8px;
  border: 1px solid var(--vp-c-border);
  border-radius: 999px;
  font-size: 11px;
  font-weight: 700;
  white-space: nowrap;
}

.change-badge.is-added {
  border-color: color-mix(in oklab, #10b981 40%, var(--vp-c-border));
  background: color-mix(in oklab, #10b981 12%, transparent);
  color: #047857;
}

:global(.dark .yaml-playground .change-badge.is-added) {
  color: #34d399;
}

.change-badge.is-modified {
  border-color: var(--vp-c-brand-1);
  background: var(--vp-c-brand-soft);
  color: var(--vp-c-brand-1);
}

.change-badge.is-removed {
  border-color: var(--vp-c-danger-1);
  background: var(--vp-c-danger-soft);
  color: var(--vp-c-danger-1);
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
