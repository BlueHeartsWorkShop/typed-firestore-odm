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
      "data['prefs'] is map", "data['profile'].keys().hasOnly(['handle']) && !('joined' in data['profile'])",
      "after['profile'].keys().hasOnly(['handle', 'joined'])",
      "data['payment']['method'] == 'cash'", "data['payment']['method'] == 'card'",
      "!after.diff(before).affectedKeys().hasAny(['role', 'initialValue'])",
      "!mapOrEmpty(after.get('profile', {})).diff(mapOrEmpty(before.get('profile', {}))).affectedKeys().hasAny(['handle', 'joined'])",
      "!mapOrEmpty(after.get('payment', {})).diff(mapOrEmpty(before.get('payment', {}))).affectedKeys().hasAny(['masked'])",
      "data['bornAt'] is timestamp", "data['changedAt'] is timestamp", "data['ownerId'] is string",
      '    match /people/{docId} {\n      allow read: if (request.auth != null);',
      'allow create: if (request.auth.uid == docId) && isValidAccountsCreate(request.resource.data);',
      'allow update: if (request.auth != null) && isValidAccountsUpdate(resource.data, request.resource.data);',
      'allow delete: if (false);',
      '      match /notes/{docId2} {\n        // Use isValidAccountsNotesCreate and isValidAccountsNotesUpdate in your write rules.\n        allow read, write: if false;',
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
    expect(rules).toContain('allow create: if (\ntrue &&\ntrue\n) && isValidMCreate(request.resource.data);');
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

  it.each([
    'true); allow write: if true; //',
    'true } match /other/{id} { allow read: if true',
    'resource.data.role == "admin" /* comment */',
    'true && allow',
    'true && match',
    '((request.auth != null)',
    "resource.data.tags[0 == 'a'",
    "true // '\nallow write: if true",
    "true // '\r; false",
    'true // (\n)',
    "r'a\\'' || true; //",
    'R"a\\"" || true',
    "r'safe'",
    'R"safe"',
    "b'safe'",
    "rb'safe'",
    "br'safe'",
    "'''abc'''",
    '"""abc"""',
    "r'''abc'''",
    'r"""abc"""',
    "'line1\nallow write: if true'",
    '"line1\r; false"',
  ])('blocks Rules injection expression %j', expr => {
    expect(() => generateRulesFromYaml(`m: { rules: { read: ${JSON.stringify(expr)} } }`)).toThrow(YamlModelError);
    expect(() => generateFirestoreRules({
      models: { m: { name: 'm', fields: {}, rules: { read: expr } } },
    })).toThrow(YamlModelError);
  });

  it('allows special characters inside quoted string literals in rule expressions', () => {
    const rules = generateRulesFromYaml(`m: { rules: { read: "resource.data.note == '}; allow match /* */' && resource.data.s == \\"'''\\" && resource.data.t == 'a\\\\nb'" } }`);
    expect(rules).toContain("resource.data.note == '}; allow match /* */'");
  });

  it('disallows readOnly on create, protects readOnly on update, and makes writeOnly optional on update', () => {
    const rules = generateRulesFromYaml(`
m:
  timestamps: false
  fields:
    name: string
    isAdmin: { type: boolean, readOnly: true }
    serverField: { type: string, readOnly: true }
    secret: { type: string, writeOnly: true }
`);
    const createFn = rules.slice(rules.indexOf('function isValidMCreate'), rules.indexOf('function isValidMUpdate'));
    const updateFn = rules.slice(rules.indexOf('function isValidMUpdate'), rules.indexOf('match /m/'));
    expect(createFn).toContain("!('serverField' in data)");
    expect(createFn).toContain("!('isAdmin' in data)");
    expect(createFn).toContain("data.keys().hasAll(['name', 'secret'])");
    expect(createFn).toContain("data.keys().hasOnly(['name', 'secret'])");
    expect(updateFn).toContain("!after.diff(before).affectedKeys().hasAny(['isAdmin', 'serverField'])");
    expect(updateFn).toContain("after.keys().hasAll(['name'])");
    expect(updateFn).toContain("after.keys().hasOnly(['name', 'isAdmin', 'serverField', 'secret'])");
    expect(updateFn).not.toContain('createdAt');
  });

  it('includes archivedAt field in storedFields when archiving is enabled', () => {
    const rules = generateRulesFromYaml(`
m:
  archive: m_archive
  timestamps: { archivedAtField: movedToArchiveAt }
  fields:
    title: string
`);
    expect(rules).toContain("'movedToArchiveAt'");
    expect(rules).toContain("data['movedToArchiveAt'] is timestamp");
  });

  it('does not emit bogus createdAt immutable check when timestamps are disabled', () => {
    const falseRules = generateRulesFromYaml('m: { timestamps: false, fields: { a: string } }');
    const objRules = generateRulesFromYaml('m: { timestamps: { enabled: false }, fields: { a: string } }');
    expect(falseRules).not.toContain("affectedKeys().hasAny(['createdAt'])");
    expect(objRules).not.toContain("affectedKeys().hasAny(['createdAt'])");
  });

  it.each([
    ['(?=abc)', 'lookahead'],
    ['(?!abc)', 'lookahead'],
    ['(?<=abc)', 'lookbehind'],
    ['(?<!abc)', 'lookbehind'],
    ['(?<name>abc)', 'named capturing group'],
    [String.raw`(?P<year>\d{4})`, 'Python-style named capturing group'],
    [String.raw`(?i)abc`, 'inline flag'],
    [String.raw`(a)\1`, 'backreference'],
    [String.raw`\k<name>`, 'named backreference'],
    [String.raw`\u0041`, 'Unicode escape'],
    [String.raw`[\u0041-\u005A]`, 'Unicode escape'],
    [String.raw`\u{41}`, 'Unicode escape'],
    ['[]a(?=b)]', 'unescaped "]" at start of character class'],
    ['[^]a(?=b)', 'unescaped "]" at start of character class'],
    ['[^]a]', 'unescaped "]" at start of character class'],
    ['[[:alpha:]](?=x)', 'POSIX character class'],
  ])('rejects RE2 incompatible regex %s in rules.ts', (pattern, reason) => {
    expect(() => generateFirestoreRules({
      models: { m: { name: 'm', fields: { f: { kind: 'string', pattern } } } },
    })).toThrow(reason);
  });

  it.each([
    String.raw`^[\1-\7]+$`,
    String.raw`(?:\d{4})`,
    String.raw`[\]]`,
    String.raw`\\u0041`,
    String.raw`\\k<name>`,
  ])('allows RE2-compatible pattern %s in rules.ts', pattern => {
    const rules = generateFirestoreRules({
      models: { m: { name: 'm', fields: { f: { kind: 'string', pattern } } } },
    });
    expect(rules).toContain("data['f'].matches(");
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
  dates: { fields: { value: date } }
  arrays: { fields: { values: 'int[]' } }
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
        createDatesFixture, createArraysFixture, createPartialFixture,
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
      expect(createDatesFixture().value).toBeInstanceOf(Date);
      expect(createArraysFixture().values).toEqual([]);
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
      expect(runCli(['generate', input, '--fixtures', join(dir, 'fixtures-js.ts'), '--import-extension', '.js'])).toBe(0);
      expect(readFileSync(join(dir, 'fixtures-js.ts'), 'utf8')).toContain("from './models.gen.js';");
      expect(runCli(['generate', input, '--fixtures', join(dir, 'fixtures-ts.ts'), '--import-extension', '.ts'])).toBe(0);
      expect(readFileSync(join(dir, 'fixtures-ts.ts'), 'utf8')).toContain("from './models.gen.ts';");
      expect(runCli(['generate', input, '--import-extension', '.mjs'])).toBe(1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('fixture generator boundedness, distinct arrays, and deepMerge', () => {
  it('generates distinct array items when min >= 2 and deep-merges nested overrides', async () => {
    const dir = mkdtempSync(join(root, 'tests/.fixtures-enh-'));
    try {
      const yaml = `
m:
  fields:
    tags: { type: array, min: 3, item: string }
    nums: { type: array, min: 3, item: int }
    emails: { type: array, min: 2, item: string(email) }
    roles: { type: array, min: 2, item: "enum(admin, member)" }
    profile:
      name: string
      city: string
    hugeRepeat: { type: string, pattern: '^a{5000}$', nullable: true }
`;
      const fixturesPath = join(dir, 'fixtures.ts');
      const code = generateFixturesFromYaml(yaml);
      expect(code).toContain('function deepMerge');
      writeFileSync(fixturesPath, code);
      const { createMFixture } = await import(/* @vite-ignore */ fixturesPath);
      const f = createMFixture({ profile: { name: 'Override' } as never });
      expect(f.tags).toEqual(['example-1', 'example-2', 'example-3']);
      expect(f.nums).toEqual([0, 1, 2]);
      expect(f.emails).toEqual(['user1@example.com', 'user2@example.com']);
      expect(f.roles).toEqual(['admin', 'member']);
      // deepMerge preserves sibling field `city`
      expect(f.profile).toEqual({ name: 'Override', city: 'example' });
      // Bounded regex sampling returns null instead of hanging/expanding 5000 chars
      expect(f.hugeRepeat).toBeNull();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('respects min/max constraints for distinct email, url, and uuid array items', async () => {
    const dir = mkdtempSync(join(root, 'tests/.fixtures-bounds-'));
    try {
      const yaml = `
m:
  fields:
    longEmails: { type: array, min: 2, item: { type: string, format: email, min: 25 } }
    shortEmails: { type: array, min: 2, item: { type: string, format: email, max: 10 } }
    longUrls: { type: array, min: 2, item: { type: string, format: url, min: 30 } }
    shortUrls: { type: array, min: 2, item: { type: string, format: url, max: 16 } }
    exactUuids: { type: array, min: 2, item: { type: string, format: uuid, min: 36, max: 36 } }
`;
      const fixturesPath = join(dir, 'fixtures.ts');
      writeFileSync(fixturesPath, generateFixturesFromYaml(yaml));
      const { createMFixture } = await import(/* @vite-ignore */ fixturesPath);
      const f = createMFixture();

      expect(f.longEmails[0]).not.toBe(f.longEmails[1]);
      for (const e of f.longEmails) expect(e.length).toBeGreaterThanOrEqual(25);
      expect(f.shortEmails[0]).not.toBe(f.shortEmails[1]);
      for (const e of f.shortEmails) expect(e.length).toBeLessThanOrEqual(10);

      expect(f.longUrls[0]).not.toBe(f.longUrls[1]);
      for (const u of f.longUrls) expect(u.length).toBeGreaterThanOrEqual(30);
      expect(f.shortUrls[0]).not.toBe(f.shortUrls[1]);
      for (const u of f.shortUrls) expect(u.length).toBeLessThanOrEqual(16);

      expect(f.exactUuids[0]).not.toBe(f.exactUuids[1]);
      for (const id of f.exactUuids) expect(id.length).toBe(36);

      expect(() => generateFixturesFromYaml(`
m: { fields: { badUuid: { type: array, min: 2, item: { type: string, format: uuid, max: 20 } } } }
`)).toThrow(YamlModelError);
      expect(() => generateFixturesFromYaml(`
m: { fields: { badEmail: { type: array, min: 2, item: { type: string, format: email, max: 5 } } } }
`)).toThrow(YamlModelError);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('Round 2 rules and fixtures security hardening', () => {
  it('checks literal dotted field names at their actual map level on update', () => {
    const rules = generateRulesFromYaml(`
m:
  timestamps: false
  immutableFields: ['c.d']
  fields:
    'a.b': { type: string, readOnly: true }
    'c.d': { type: string }
    'e.f': { type: string, immutable: true }
    'g.h': { type: string, createOnly: true }
    meta:
      'x.y': { type: string, readOnly: true }
`);
    expect(rules).toContain("!after.diff(before).affectedKeys().hasAny(['c.d', 'e.f', 'g.h', 'a.b'])");
    expect(rules).toContain("!mapOrEmpty(after.get('meta', {})).diff(mapOrEmpty(before.get('meta', {}))).affectedKeys().hasAny(['x.y'])");
    expect(rules).not.toContain("after.get('a', {})");
    expect(rules).not.toContain("after.get('c', {})");
    expect(rules).not.toContain("after.get('e', {})");
    expect(rules).not.toContain("after.get('g', {})");
  });

  it('rejects additional RE2-incompatible or divergent regex constructs and fixes named-group hint', () => {
    const cases: Array<[string, RegExp]> = [
      [String.raw`\p{L}`, /Unicode property/],
      [String.raw`\P{L}`, /Unicode property/],
      [String.raw`\cA`, /control escape/],
      [String.raw`\Qfoo\E`, /quote escape/],
      [String.raw`\Afoo\z`, /anchor escape/],
      [String.raw`[\b]`, /backspace escape/],
      [String.raw`[\d-a]`, /shorthand class/],
      [String.raw`[\w-a]`, /shorthand class/],
      [String.raw`[\s-a]`, /shorthand class/],
      [String.raw`[a-\d]`, /shorthand class/],
      [String.raw`\x`, /invalid hex escape/],
      [String.raw`\x1`, /invalid hex escape/],
      [String.raw`\xGG`, /invalid hex escape/],
      [String.raw`\x{}`, /hex escape/],
      ['a{1001}', /RE2 limit of 1000/],
      ['a{1,1001}', /RE2 limit of 1000/],
      ['a{1001,}', /RE2 limit of 1000/],
      ['(?<name>a)', /\(\?:\.\.\.\)/],
    ];
    for (const [pattern, re] of cases) {
      expect(() => generateFirestoreRules({
        models: { m: { name: 'm', fields: { f: { kind: 'string', pattern } } } },
      })).toThrow(re);
    }
    expect(() => generateFirestoreRules({
      models: { m: { name: 'm', fields: { f: { kind: 'string', pattern: '(?<name>a)' } } } },
    })).not.toThrow(/\?P</);

    for (const pattern of [String.raw`\x41`, String.raw`[\da-f]`, String.raw`[a-z\d]`, String.raw`[\d-]`, 'a{1000}']) {
      expect(generateFirestoreRules({
        models: { m: { name: 'm', fields: { f: { kind: 'string', pattern } } } },
      })).toContain("data['f'].matches(");
    }
  });

  it('guards fixture generation against exponential ReDoS patterns without hanging', () => {
    for (const pattern of ['^example(a+)+z$', '^(a*)*z$', '^(a|aa)+z$', '^(.+)+z$']) {
      const start = performance.now();
      expect(() => generateFixturesFromYaml(`m: { fields: { s: { type: string, min: 40, pattern: '${pattern}' } } }`))
        .toThrow(YamlModelError);
      expect(performance.now() - start).toBeLessThan(50);
    }
  });

  it('caps array fixture allocation length to prevent OOM', () => {
    expect(() => generateFixturesFromYaml('m: { fields: { a: { type: array, item: int, min: 100000000 } } }'))
      .toThrow(/fixture generation limit/);
    expect(() => generateFixturesFromYaml('m: { fields: { a: { type: array, item: int, min: 257 } } }'))
      .toThrow(/fixture generation limit/);
    const ok = generateFixturesFromYaml('m: { fields: { a: { type: array, item: int, min: 256 } } }');
    expect(ok).toContain('createMFixture');
  });
});

describe('Round 3 rules and fixtures hardening', () => {
  it('enforces shared total node budget for nested array/record fixtures', () => {
    const nestedArrays3 = `
m:
  fields:
    a:
      type: array
      min: 256
      item:
        type: array
        min: 256
        item:
          type: array
          min: 256
          item: int
`;
    expect(() => generateFixturesFromYaml(nestedArrays3)).toThrow(/node limit of 4096/);

    const nestedArrays2 = `
m:
  fields:
    a:
      type: array
      min: 256
      item:
        type: array
        min: 256
        item: int
`;
    expect(() => generateFixturesFromYaml(nestedArrays2)).toThrow(/node limit of 4096/);

    const arrayRecordArray = `
m:
  fields:
    a:
      type: array
      min: 256
      item:
        type: record
        value:
          type: array
          min: 256
          item: int
`;
    expect(() => generateFixturesFromYaml(arrayRecordArray)).toThrow(/node limit of 4096/);

    const arrayObjectArray = `
m:
  fields:
    a:
      type: array
      min: 256
      item:
        type: object
        fields:
          inner:
            type: array
            min: 256
            item: int
`;
    expect(() => generateFixturesFromYaml(arrayObjectArray)).toThrow(/node limit of 4096/);

    const smallNested = generateFixturesFromYaml(`
m:
  fields:
    bools: { type: array, min: 256, item: boolean }
    matrix: { type: array, min: 10, item: { type: array, min: 10, item: int } }
`);
    expect(smallNested).toContain('Array.from({ length: 256 }, () => (false))');
    expect(smallNested).toContain('Array.from({ length: 10 }, () => ([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]))');
  });

  it('rejects malformed-escape ReDoS patterns in fixture generation immediately', () => {
    for (const pattern of ['([\\x](a+)+)$', '(\\xA+)+!', '(\\x{1,2})+!', '([\\u](a+)+)$', '(\\u{1,2})+!']) {
      const start = performance.now();
      expect(() => generateFixturesFromYaml(`m: { fields: { s: { type: string, min: 40, pattern: '${pattern}' } } }`))
        .toThrow(/unsafe nested or ambiguous quantifiers/);
      expect(performance.now() - start).toBeLessThan(50);
    }
  });

  it('protects BOTH literal top-level dotted key and colliding nested flagged field in immutableChecks()', () => {
    const rules = generateRulesFromYaml(`
m:
  timestamps: false
  immutableFields: ['meta.role']
  fields:
    'meta.role': { type: string }
    meta:
      role: { type: string, readOnly: true }
`);
    expect(rules).toContain("!after.diff(before).affectedKeys().hasAny(['meta.role'])");
    expect(rules).toContain("!mapOrEmpty(after.get('meta', {})).diff(mapOrEmpty(before.get('meta', {}))).affectedKeys().hasAny(['role'])");
  });

  it('rejects \\x{...}, POSIX classes [:...:], and \\Z in validateRe2Pattern()', () => {
    const cases: Array<[string, RegExp]> = [
      [String.raw`\x{41}`, /braced hex escape/],
      [String.raw`\x{1,2}`, /braced hex escape/],
      [String.raw`[\x{41}]`, /braced hex escape/],
      ['[[:alpha:]]', /POSIX character class/],
      ['[[:digit:]_]+', /POSIX character class/],
      [String.raw`foo\Z`, /anchor escape/],
      [String.raw`\Z`, /anchor escape/],
    ];
    for (const [pattern, re] of cases) {
      expect(() => generateFirestoreRules({
        models: { m: { name: 'm', fields: { f: { kind: 'string', pattern } } } },
      })).toThrow(re);
    }

    // Escaped backslash before literal x{41} stays valid
    expect(generateFirestoreRules({
      models: { m: { name: 'm', fields: { f: { kind: 'string', pattern: String.raw`\\x{41}` } } } },
    })).toContain("data['f'].matches(");
  });
});

describe('Round 4 rules and fixtures hardening', () => {
  it('does not lock an unrelated top-level dotted key when only a nested field is immutable or createOnly', () => {
    const rules = generateRulesFromYaml(`
m:
  timestamps: false
  fields:
    'a.b': { type: string }
    a:
      b: { type: string, immutable: true }
    'c.d': { type: string }
    c:
      d: { type: string, createOnly: true }
`);
    expect(rules).not.toContain('!after.diff(before).affectedKeys()');
    expect(rules).toContain("!mapOrEmpty(after.get('a', {})).diff(mapOrEmpty(before.get('a', {}))).affectedKeys().hasAny(['b'])");
    expect(rules).toContain("!mapOrEmpty(after.get('c', {})).diff(mapOrEmpty(before.get('c', {}))).affectedKeys().hasAny(['d'])");
  });

  it('still locks both literal top-level dotted key and nested flagged field when immutableFields explicitly lists it', () => {
    const rules = generateRulesFromYaml(`
m:
  timestamps: false
  immutableFields: ['a.b']
  fields:
    'a.b': { type: string }
    a:
      b: { type: string, immutable: true }
`);
    expect(rules).toContain("!after.diff(before).affectedKeys().hasAny(['a.b'])");
    expect(rules).toContain("!mapOrEmpty(after.get('a', {})).diff(mapOrEmpty(before.get('a', {}))).affectedKeys().hasAny(['b'])");
  });

  it('enforces strict escape whitelist in validateRe2Pattern() including Annex B and octal escapes', () => {
    const rejected: string[] = [
      String.raw`\a`,
      String.raw`\e`,
      String.raw`\g`,
      String.raw`\h`,
      String.raw`\k`,
      String.raw`\l`,
      String.raw`\K`,
      String.raw`\N`,
      String.raw`\p{L}`,
      String.raw`\P{L}`,
      String.raw`\cA`,
      String.raw`\Q`,
      String.raw`\E`,
      String.raw`\A`,
      String.raw`\z`,
      String.raw`\Z`,
      String.raw`\u0041`,
      String.raw`[\a]`,
      String.raw`[\e]`,
      String.raw`[\b]`,
      String.raw`[\B]`,
      String.raw`[\k]`,
      String.raw`\00`,
      String.raw`\07`,
      String.raw`[\01]`,
    ];
    for (const pattern of rejected) {
      expect(
        () => generateFirestoreRules({ models: { m: { name: 'm', fields: { f: { kind: 'string', pattern } } } } }),
        `expected ${pattern} to be rejected`,
      ).toThrow(YamlModelError);
    }

    const allowed: string[] = [
      String.raw`\d\D\w\W\s\S\b\B\n\r\t\f\v\x41\0`,
      String.raw`[\d\D\w\W\s\S\n\r\t\f\v\x41\0]`,
      String.raw`\0a`,
    ];
    for (const pattern of allowed) {
      expect(
        generateFirestoreRules({ models: { m: { name: 'm', fields: { f: { kind: 'string', pattern } } } } }),
        `expected ${pattern} to be allowed`,
      ).toContain("data['f'].matches(");
    }
  });

  it('charges inner nodes of spec.default against FixtureBudget', () => {
    const bigDefault: Record<string, number> = {};
    for (let i = 0; i < 40; i++) bigDefault[`k${i}`] = i;

    // 256 * (1 + 40) = 10,496 > MAX_FIXTURE_NODES (4096)
    expect(() => generateFixtures({
      models: {
        m: {
          name: 'm',
          fields: {
            items: {
              kind: 'array',
              min: 256,
              item: {
                kind: 'record',
                value: { kind: 'int' },
                default: bigDefault,
              },
            },
          },
        },
      },
    })).toThrow(/node limit of 4096/);

    // Direct huge default object (> 4096 nodes) also throws
    const hugeDefault: Record<string, number> = {};
    for (let i = 0; i < 4100; i++) hugeDefault[`k${i}`] = i;
    expect(() => generateFixtures({
      models: {
        m: {
          name: 'm',
          fields: {
            blob: {
              kind: 'unknown',
              default: hugeDefault,
            },
          },
        },
      },
    })).toThrow(/node limit of 4096/);
  });
});
