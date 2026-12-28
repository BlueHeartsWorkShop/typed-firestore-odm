import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { runCli } from '../../src/cli';
import { createMemoryAdapter } from '../../src';
import {
  generateFixtures, generateFixturesFromYaml, generateFirestoreRules, generateFromYaml,
  generateRulesFromYaml, parseModelsYaml, YamlModelError,
} from '../../src/codegen';

const root = fileURLToPath(new URL('../../', import.meta.url));
const YAML = String.raw`
models:
  accounts:
    name: people
    timestamps: { createdAtField: bornAt, updatedAtField: changedAt }
    immutableFields: [role]
    rules:
      read: 'request.auth != null'
      create: 'request.auth.uid == docId'
      write: 'request.auth != null'
      delete: 'false'
    fields:
      email: string(email)
      website: string(url)
      token: string(uuid)
      "display-name": { type: string, min: 3, max: 5, default: Sam }
      code: { type: string, min: 6, max: 6, pattern: '^[A-Z]{2}-\d{3}$' }
      score: { type: number, min: 0.5, max: 1.5, optional: true }
      age: { type: int, min: -9, max: -2 }
      enabled: boolean = true
      blank: string | null = null
      firstSeen: date
      lastSeen: timestamp
      details: unknown
      role: enum(member, admin)
      labels:
        type: array
        min: 2
        max: 3
        item:
          type: union
          discriminator: kind
          variants: { simple: { text: string }, other: { flag: boolean } }
      prefs:
        type: record
        value:
          type: object
          fields:
            confirmed: boolean
            secret: { type: string, writeOnly: true }
      profile:
        handle: { type: string, immutable: true }
        joined: { type: timestamp, readOnly: true }
      privateValue: { type: string, writeOnly: true }
      initialValue: { type: number, createOnly: true }
      payment:
        type: union
        discriminator: method
        variants:
          cash: { change: number }
          card: { masked: { type: string, readOnly: true } }
    subcollections:
      notes:
        injectId: false
        parentalIdField: ownerId
        timestamps: false
        fields: { id: string, text: string }
      other:
        name: 'special notes'
        rules: { write: 'true' }
        subcollections:
          entries:
            rules: { read: 'true' }
`;

afterEach(() => vi.restoreAllMocks());

describe('Firestore Rules generator', () => {
  it('validates stored document shapes and composes operation rules', () => {
    const rules = generateRulesFromYaml(YAML, { sourceFile: 'models.yaml' });
    expect(rules).toBe(generateFirestoreRules(parseModelsYaml(YAML), { sourceFile: 'models.yaml' }));
    expect(rules).toMatch(/^rules_version = '2';\n[\s\S]*service cloud.firestore \{\n  match \/databases\/\{database\}\/documents/);
    expect(rules).toContain('// Source: models.yaml');
    expect(rules).toContain("data.keys().hasAll(['email', 'website', 'token', 'code', 'age', 'firstSeen', 'lastSeen', 'details', 'role', 'labels', 'prefs', 'profile', 'privateValue', 'initialValue', 'payment'])");
    expect(rules).toContain("data.keys().hasOnly(['email', 'website', 'token', 'display-name', 'code', 'score', 'age', 'enabled', 'blank', 'firstSeen', 'lastSeen', 'details', 'role', 'labels', 'prefs', 'profile', 'privateValue', 'initialValue', 'payment', 'bornAt', 'changedAt'])");
    for (const snippet of [
      "data['display-name'] is string && data['display-name'].size() >= 3 && data['display-name'].size() <= 5",
      String.raw`data['code'].matches('(?s:.*)(?:^[A-Z]{2}-\\d{3}$)(?s:.*)')`,
      "data['score'] is number && data['score'] >= 0.5 && data['score'] <= 1.5",
      "data['age'] is int && data['age'] >= -9 && data['age'] <= -2",
      "data['enabled'] is bool", "data['blank'] == null || (data['blank'] is string)",
      "data['firstSeen'] is timestamp", "data['lastSeen'] is timestamp",
      "data['role'] in ['member', 'admin']",
      "data['labels'] is list && data['labels'].size() >= 2 && data['labels'].size() <= 3",
      "data['prefs'] is map", "data['profile'].keys().hasOnly(['handle', 'joined'])",
      "data['payment']['method'] == 'cash'", "data['payment']['method'] == 'card'",
      "!after.diff(before).affectedKeys().hasAny(['role', 'initialValue'])",
      "!mapOrEmpty(after.get('profile', {})).diff(mapOrEmpty(before.get('profile', {}))).affectedKeys().hasAny(['handle'])",
      "data['bornAt'] is timestamp", "data['changedAt'] is timestamp", "data['ownerId'] is string",
      '    match /people/{docId} {\n      allow read: if (request.auth != null);',
      'allow create: if (request.auth.uid == docId) && isValidAccounts(request.resource.data);',
      'allow update: if (request.auth != null) && isValidAccountsUpdate(resource.data, request.resource.data);',
      'allow delete: if (false);',
      '      match /notes/{docId2} {\n        // Use isValidAccountsNotes and isValidAccountsNotesUpdate in your write rules.\n        allow read, write: if false;',
      "        allow delete: if collection2 == 'special notes' && (true);",
      "          allow read: if collection2 == 'special notes' && (true);",
    ]) expect(rules).toContain(snippet);
  });

  it('keeps CEL comments and multiline expressions inside each operation condition', () => {
    const rules = generateRulesFromYaml(`
m:
  rules:
    read: 'true // read'
    create: |-
      true &&
      true
    write: 'true // write fallback'
    delete: 'false // delete'
`);
    expect(rules).toContain('allow read: if (\ntrue // read\n);');
    expect(rules).toContain('allow create: if (\ntrue &&\ntrue\n) && isValidM(request.resource.data);');
    expect(rules).toContain('allow update: if (\ntrue // write fallback\n) && isValidMUpdate(resource.data, request.resource.data);');
    expect(rules).toContain('allow delete: if (\nfalse // delete\n);');
  });

  it('normalizes every intermediate immutable ancestor to a map before the next lookup', () => {
    const rules = generateRulesFromYaml('m: { immutableFields: [profile.info.handle] }');
    expect(rules).toContain('return value is map ? value : {};');
    const after = "mapOrEmpty(mapOrEmpty(after.get('profile', {})).get('info', {}))";
    const before = "mapOrEmpty(mapOrEmpty(before.get('profile', {})).get('info', {}))";
    expect(rules).toContain(`!${after}.diff(${before}).affectedKeys().hasAny(['handle'])`);
  });

  it('protects the custom creation timestamp by default and honors explicit overrides', () => {
    const timestamps = 'timestamps: { createdAtField: bornAt }';
    const defaults = generateRulesFromYaml(`m: { ${timestamps} }`);
    expect(defaults).toContain("!after.diff(before).affectedKeys().hasAny(['bornAt'])");
    const explicit = generateRulesFromYaml(`m: { ${timestamps}, immutableFields: [label] }`);
    expect(explicit).toContain("!after.diff(before).affectedKeys().hasAny(['label'])");
    expect(explicit).not.toContain("affectedKeys().hasAny(['bornAt'])");
  });

  it.each([
    { timestamps: { createdAtField: '__proto__' } },
    { timestamps: { updatedAtField: '__proto__' } },
    { parentalIdField: '__proto__' },
  ])('treats programmatic metadata keys as own fields (%j)', options => {
    const rules = generateFirestoreRules({ models: { m: { name: 'm', fields: {}, ...options } } });
    expect(rules).toMatch(/data\.keys\(\)\.hasOnly\(\[[^\]]*'__proto__'/);
    expect(rules).toContain(`data['__proto__'] is ${options.timestamps ? 'timestamp' : 'string'}`);
  });

  it('uses distinct validator names even when model paths normalize to the same name', () => {
    const rules = generateRulesFromYaml('a: { subcollections: { b: {} } }\naB: {}\naBUpdate: {}');
    const names = [...rules.matchAll(/function (isValid\w+)\(/g)].map(match => match[1]);
    expect(names).toHaveLength(8);
    expect(new Set(names).size).toBe(names.length);
  });

  it.each([
    ['{ get: "true" }', 'get'],
    ['{ read: true }', 'read'],
    ['{ create: "" }', 'create'],
    ['{ update: "  " }', 'update'],
    ['{ delete: [true] }', 'delete'],
    ['{ write: null }', 'write'],
    ['[]', undefined],
  ])('rejects invalid rules %s', (value, key) => {
    expect(() => generateRulesFromYaml(`a: { rules: ${value} }`)).toThrow(YamlModelError);
    expect(() => generateRulesFromYaml(`a: { rules: ${value} }`)).toThrow(
      key === undefined ? 'a.rules:' : `a.rules.${key}:`,
    );
  });
});

describe('fixture factories', () => {
  it.each(['zod', 'valibot'] as const)('compiles with generated %s models and passes both stage schemas', async schema => {
    const dir = mkdtempSync(join(root, 'tests/.codegen-artifacts-'));
    try {
      const source = join(root, 'src');
      const models = join(dir, 'models.ts');
      const fixtures = join(dir, 'fixtures.ts');
      const tsconfig = join(dir, 'tsconfig.json');
      const yaml = `${YAML}
  partial: { fields: { label: string } }
  date: { fields: { value: date } }
  array: { fields: { values: 'int[]' } }
`;
      const code = generateFixturesFromYaml(yaml, { sourceFile: 'models.yaml' });
      expect(code).toBe(generateFixtures(parseModelsYaml(yaml), { sourceFile: 'models.yaml' }));
      expect(code).toContain("import type * as Models from './models'");
      expect(code).toContain('overrides?: Partial<Models.Partial>): Models.Partial');
      expect(code).toContain('overrides?: Partial<Models.AccountsCreateInput>): Models.AccountsCreateInput');
      writeFileSync(models, generateFromYaml(yaml, { schema, packageName: source })
        .replaceAll(`'${source}/zod'`, `'${source}/zod/index'`).replaceAll(`'${source}'`, `'${source}/index'`));
      writeFileSync(fixtures, code);
      writeFileSync(tsconfig, JSON.stringify({
        extends: join(root, 'tsconfig.json'), compilerOptions: { noEmit: true }, include: [], files: [fixtures],
      }));
      try {
        execFileSync(join(root, 'node_modules/.bin/tsc'), ['-p', tsconfig], { encoding: 'utf8' });
      } catch (error) {
        throw new Error((error as { stdout: string }).stdout);
      }

      const { accountsModel, accountsNotesModel, createTypedDatabase } = await import(/* @vite-ignore */ models);
      const {
        createAccountsFixture, createAccountsCreateInputFixture, createAccountsNotesFixture, createAccountsNotesCreateInputFixture,
        createDateFixture, createArrayFixture, createPartialFixture,
      } = await import(/* @vite-ignore */ fixtures);
      const read = createAccountsFixture({ id: 'custom' });
      const create = createAccountsCreateInputFixture();
      expect(accountsModel.isGet(read)).toBe(true);
      expect(accountsModel.isCreate(create)).toBe(true);
      expect(create).toEqual(createAccountsCreateInputFixture());
      expect(read).toMatchObject({
        id: 'custom', email: 'user@example.com', website: 'https://example.com',
        token: '00000000-0000-4000-8000-000000000000', 'display-name': 'Sam', enabled: true, blank: null,
        code: expect.stringMatching(/^[A-Z]{2}-\d{3}$/), age: -2, score: 0.5, role: 'member',
        firstSeen: new Date('2025-01-01T00:00:00.000Z'), lastSeen: new Date('2025-01-01T00:00:00.000Z'),
        prefs: { example: { confirmed: false } }, payment: { method: 'cash', change: 0 },
        initialValue: 0, profile: { joined: expect.any(Date) },
        labels: [{ kind: 'simple', text: 'example' }, { kind: 'simple', text: 'example' }],
      });
      expect(read).not.toHaveProperty('privateValue');
      expect(read.prefs.example).not.toHaveProperty('secret');
      expect(create).not.toHaveProperty('id');
      expect(createDateFixture().value).toBeInstanceOf(Date);
      expect(createArrayFixture().values).toEqual([]);
      expect(createPartialFixture({ label: 'override' }).label).toBe('override');
      expect(create.profile).not.toHaveProperty('joined');
      expect(create.privateValue).toBe('example');
      expect(create.prefs.example.secret).toBe('example');
      expect(accountsNotesModel.isGet(createAccountsNotesFixture())).toBe(true);
      expect(accountsNotesModel.isCreate(createAccountsNotesCreateInputFixture())).toBe(true);
      expect(createAccountsNotesFixture({ id: 'from-schema' }).id).toBe('from-schema');

      const db = createTypedDatabase(createMemoryAdapter());
      const doc = db.collections.accounts.doc('custom');
      await doc.create(create);
      // Simulate a backend-populated readOnly field.
      await db.adapter.updateDocument('people/custom', { 'profile.joined': read.profile.joined });
      expect(await doc.get()).toMatchObject({ id: read.id, profile: read.profile });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);
});

describe('CLI artifact outputs', () => {
  it('writes both optional artifacts and checks all outputs, with imports relative to the fixture path', () => {
    const dir = mkdtempSync(join(tmpdir(), 'codegen-artifacts-'));
    try {
      vi.spyOn(console, 'log').mockImplementation(() => {});
      const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
      const input = join(dir, 'models.yaml');
      const out = join(dir, 'db', 'models.ts');
      const rules = join(dir, 'firestore.rules');
      const fixtures = join(dir, 'test', 'fixtures.ts');
      const indexes = join(dir, 'firestore.indexes.json');
      writeFileSync(input, YAML);
      const args = ['generate', input, '--out', out, '--rules', rules, '--fixtures', fixtures, '--indexes', indexes];
      expect(runCli([...args, '--check'])).toBe(1);
      expect(errors).toHaveBeenCalledTimes(4);
      expect(runCli(args)).toBe(0);
      expect(readFileSync(rules, 'utf8')).toBe(generateRulesFromYaml(YAML, { sourceFile: 'models.yaml' }));
      expect(readFileSync(fixtures, 'utf8')).toContain("from '../db/models';");
      expect(runCli([...args, '--check'])).toBe(0);

      writeFileSync(rules, 'stale rules');
      writeFileSync(fixtures, 'stale fixtures');
      errors.mockClear();
      expect(runCli([...args, '--check'])).toBe(1);
      expect(errors.mock.calls.map(([message]) => message)).toEqual([
        `${rules} is out of date; run generate again`, `${fixtures} is out of date; run generate again`,
      ]);
      expect(readFileSync(fixtures, 'utf8')).toBe('stale fixtures');
      expect(runCli(['generate', input, '--rules', input])).toBe(1);
      expect(runCli(['generate', input, '--rules', rules, '--fixtures', rules])).toBe(1);
      expect(runCli(['generate', input, '--fixtures', join(dir, 'fixtures.ts')])).toBe(0);
      expect(readFileSync(join(dir, 'fixtures.ts'), 'utf8')).toContain("from './models.gen';");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
