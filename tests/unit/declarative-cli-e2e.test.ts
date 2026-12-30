import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

const CLI_PATH = resolve(import.meta.dirname, '../../dist/cli.mjs');

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'tfo-cli-e2e-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

describe('CLI E2E: declarative artifacts and introspect', () => {
  it('generates models, auto-indexes, rules, rules-test, json-schema, and openapi via dist/cli.mjs', () => {
    expect(existsSync(CLI_PATH), 'dist/cli.mjs must be built before running CLI E2E tests').toBe(true);
    const dir = makeTempDir();
    const yamlPath = join(dir, 'models.yaml');
    writeFileSync(yamlPath, `
roles:
  admin: "request.auth != null && request.auth.token.role == 'admin'"
models:
  orders:
    optimisticLock: true
    access:
      read: authenticated
      create: [authenticated, owner(ownerId)]
      update: [owner(ownerId), role(admin)]
      delete: role(admin)
    fields:
      ownerId: string
      status:
        type: enum
        values: [pending, paid, shipped]
        transitions:
          pending: [paid]
          paid: [shipped]
          shipped: []
      embedding: vector(4)
      createdAt: timestamp
    scopes:
      byStatus:
        where:
          status: { eq: $status }
        orderBy:
          - { field: createdAt, direction: desc }
      nearest:
        nearest:
          field: embedding
          queryVector: $query
          limit: 5
          distanceMeasure: COSINE
`);

    const outGen = join(dir, 'models.gen.ts');
    const outIndexes = join(dir, 'firestore.indexes.json');
    const outRules = join(dir, 'firestore.rules');
    const outRulesTest = join(dir, 'rules.test.ts');
    const outJsonSchema = join(dir, 'schema.json');
    const outOpenApi = join(dir, 'openapi.json');

    execFileSync(process.execPath, [
      CLI_PATH,
      'generate',
      yamlPath,
      '--auto-indexes',
      '--indexes', outIndexes,
      '--rules', outRules,
      '--rules-test', outRulesTest,
      '--json-schema', outJsonSchema,
      '--openapi', outOpenApi,
      '-o', outGen,
    ], { cwd: dir, encoding: 'utf8' });

    const gen = readFileSync(outGen, 'utf8');
    expect(gen).toContain('orders');
    expect(gen).toContain('optimisticLock');

    const indexes = JSON.parse(readFileSync(outIndexes, 'utf8'));
    expect(Array.isArray(indexes.indexes)).toBe(true);
    expect(indexes.indexes.length).toBeGreaterThanOrEqual(2);

    const rules = readFileSync(outRules, 'utf8');
    expect(rules).toContain("rules_version = '2';");
    expect(rules).toContain('isRole_admin');
    expect(rules).toContain('match /orders/{docId}');

    const rulesTest = readFileSync(outRulesTest, 'utf8');
    expect(rulesTest).toContain('@firebase/rules-unit-testing');
    expect(rulesTest).toContain('orders');

    const jsonSchema = JSON.parse(readFileSync(outJsonSchema, 'utf8'));
    expect(jsonSchema.$schema).toContain('2020-12');
    expect(jsonSchema.$defs?.orders).toBeDefined();

    const openApi = JSON.parse(readFileSync(outOpenApi, 'utf8'));
    expect(openApi.openapi).toBe('3.1.0');
    expect(openApi.components?.schemas?.orders).toBeDefined();
  });

  it('runs introspect and produces YAML accepted by validate', () => {
    expect(existsSync(CLI_PATH), 'dist/cli.mjs must be built before running CLI E2E tests').toBe(true);
    const dir = makeTempDir();
    const samplePath = join(dir, 'sample.json');
    const outYaml = join(dir, 'introspected.yaml');
    writeFileSync(samplePath, JSON.stringify({
      users: [
        { email: 'ada@example.com', name: 'Ada', age: 30, active: true, tags: ['admin'] },
        { email: 'grace@example.com', name: 'Grace', age: 35, active: false, tags: ['dev'] },
      ],
    }, null, 2));

    execFileSync(process.execPath, [CLI_PATH, 'introspect', samplePath, '-o', outYaml], {
      cwd: dir,
      encoding: 'utf8',
    });

    const yamlText = readFileSync(outYaml, 'utf8');
    expect(yamlText).toContain('users:');

    // Re-validate generated YAML through CLI
    execFileSync(process.execPath, [CLI_PATH, 'validate', outYaml], {
      cwd: dir,
      encoding: 'utf8',
    });
  });

  it('lists introspect in --help output', () => {
    const help = execFileSync(process.execPath, [CLI_PATH, '--help'], { encoding: 'utf8' });
    expect(help).toContain('introspect <file>');
  });
});
