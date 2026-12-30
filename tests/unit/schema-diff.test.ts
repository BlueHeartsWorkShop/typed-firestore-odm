import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { diffModelsConfig, diffModelsYaml, formatSchemaDiff } from '../../src/codegen/diff';
import type { SchemaDiffReport } from '../../src/codegen/diff';
import type { FieldSpec, ModelSpec } from '../../src/codegen/types';

const model = (options: Partial<ModelSpec> = {}): ModelSpec => ({ name: 'users', fields: {}, ...options });

const diffModel = (before: Partial<ModelSpec>, after: Partial<ModelSpec>): SchemaDiffReport =>
  diffModelsConfig({ models: { users: model(before) } }, { models: { users: model(after) } });

const diffField = (before: FieldSpec, after: FieldSpec): SchemaDiffReport =>
  diffModel({ fields: { value: before } }, { fields: { value: after } });

const summary = (report: SchemaDiffReport) =>
  report.changes.map(({ kind, severity, path }) => ({ kind, severity, path }));

const change = (kind: string, severity: 'breaking' | 'non-breaking', path = 'users.value') =>
  ({ kind, severity, path });

const ops = (report: SchemaDiffReport) => report.suggestedMigrations.users?.[0]?.ops;

describe('diffModelsConfig', () => {
  it('reports no changes for identical configs', () => {
    const report = diffModel({ fields: { a: { kind: 'string' } } }, { fields: { a: { kind: 'string' } } });
    expect(report).toMatchObject({
      changes: [], breakingCount: 0, nonBreakingCount: 0, hasBreaking: false,
      suggestedMigrations: {}, suggestedMigrationsYaml: '',
    });
  });

  it('detects added and removed models', () => {
    const users = model();
    const posts = model({ name: 'posts' });
    const added = diffModelsConfig({ models: { users } }, { models: { users, posts } });
    const removed = diffModelsConfig({ models: { users, posts } }, { models: { users } });
    expect(summary(added)).toEqual([change('model_added', 'non-breaking', 'posts')]);
    expect(summary(removed)).toEqual([change('model_removed', 'breaking', 'posts')]);
  });

  it('detects added and removed subcollections', () => {
    const withPosts = { subcollections: { posts: model({ name: 'posts' }) } };
    expect(summary(diffModel({}, withPosts))).toEqual([change('subcollection_added', 'non-breaking', 'users.posts')]);
    expect(summary(diffModel(withPosts, {}))).toEqual([change('subcollection_removed', 'breaking', 'users.posts')]);
  });

  it('treats a required added field as breaking and suggests a default', () => {
    const report = diffModel({}, { fields: { value: { kind: 'string' } } });
    expect(summary(report)).toEqual([change('field_added', 'breaking')]);
    expect(report.hasBreaking).toBe(true);
    expect(report.suggestedMigrations).toEqual({
      users: [{ toVersion: 2, ops: [{ op: 'default', field: 'value', value: '' }] }],
    });
  });

  it.each<[string, FieldSpec]>([
    ['optional', { kind: 'string', optional: true }],
    ['defaulted', { kind: 'string', default: 'x' }],
    ['read-only', { kind: 'string', readOnly: true }],
  ])('treats an added %s field as non-breaking', (_, field) => {
    const report = diffModel({}, { fields: { value: field } });
    expect(summary(report)).toEqual([change('field_added', 'non-breaking')]);
    expect(report.suggestedMigrations).toEqual({});
  });

  it.each<[FieldSpec, unknown]>([
    [{ kind: 'int' }, 0],
    [{ kind: 'number' }, 0],
    [{ kind: 'boolean' }, false],
    [{ kind: 'array', item: { kind: 'string' } }, []],
    [{ kind: 'record', value: { kind: 'string' } }, {}],
    [{ kind: 'enum', values: ['first', 'second'] }, 'first'],
    [{ kind: 'timestamp', nullable: true }, null],
  ])('suggests a placeholder default for %j', (field, value) => {
    expect(ops(diffModel({}, { fields: { value: field } }))).toEqual([{ op: 'default', field: 'value', value }]);
  });

  it('suggests nothing when a type has no safe placeholder', () => {
    const report = diffModel({}, { fields: { value: { kind: 'timestamp' } } });
    expect(report.hasBreaking).toBe(true);
    expect(report.suggestedMigrations).toEqual({});
  });

  it('treats a removed field as breaking and suggests a drop', () => {
    const report = diffModel({ fields: { value: { kind: 'string' } } }, {});
    expect(summary(report)).toEqual([change('field_removed', 'breaking')]);
    expect(ops(report)).toEqual([{ op: 'drop', field: 'value' }]);
  });

  it('suggests a coercion for a supported type change only', () => {
    const coercible = diffField({ kind: 'string' }, { kind: 'int' });
    expect(summary(coercible)).toEqual([change('field_type_changed', 'breaking')]);
    expect(coercible.changes[0]).toMatchObject({ before: 'string', after: 'int' });
    expect(ops(coercible)).toEqual([{ op: 'coerce', field: 'value', to: 'int' }]);

    const unsupported = diffField({ kind: 'string' }, { kind: 'array', item: { kind: 'string' } });
    expect(summary(unsupported)).toEqual([change('field_type_changed', 'breaking')]);
    expect(unsupported.suggestedMigrations).toEqual({});
  });

  it('classifies optionality changes', () => {
    const required: FieldSpec = { kind: 'string' };
    const optional: FieldSpec = { kind: 'string', optional: true };
    expect(summary(diffField(required, optional))).toEqual([change('field_optionality_changed', 'non-breaking')]);
    expect(summary(diffField(optional, required))).toEqual([change('field_optionality_changed', 'breaking')]);
    expect(summary(diffField(optional, { kind: 'string', default: 'x' })))
      .toEqual([change('field_optionality_changed', 'non-breaking')]);
  });

  it('classifies nullability changes', () => {
    const strict: FieldSpec = { kind: 'string' };
    const nullable: FieldSpec = { kind: 'string', nullable: true };
    expect(summary(diffField(strict, nullable))).toEqual([change('field_nullability_changed', 'non-breaking')]);
    expect(summary(diffField(nullable, strict))).toEqual([change('field_nullability_changed', 'breaking')]);
  });

  it('reports added and removed enum values', () => {
    const report = diffField({ kind: 'enum', values: ['a', 'b'] }, { kind: 'enum', values: ['b', 'c'] });
    expect(summary(report)).toEqual([
      change('enum_values_removed', 'breaking'),
      change('enum_values_added', 'non-breaking'),
    ]);
    expect(report.changes[0]!.before).toEqual(['a']);
    expect(report.changes[1]!.after).toEqual(['c']);
  });

  it('detects a changed reference target', () => {
    const report = diffField({ kind: 'ref', target: 'users' }, { kind: 'ref', target: 'teams' });
    expect(summary(report)).toEqual([change('ref_target_changed', 'breaking')]);
    expect(report.changes[0]).toMatchObject({ before: 'users', after: 'teams' });
  });

  it('detects union discriminator changes and variant add/remove', () => {
    const unionBefore: FieldSpec = {
      kind: 'union',
      discriminator: 'type',
      variants: { a: { name: { kind: 'string' } } },
    };
    const unionAfter: FieldSpec = {
      kind: 'union',
      discriminator: 'kind',
      variants: { b: { age: { kind: 'int' } } },
    };
    const report = diffField(unionBefore, unionAfter);
    expect(summary(report)).toEqual([
      change('field_type_changed', 'breaking', 'users.value'),
      change('field_removed', 'breaking', 'users.value.a'),
      change('field_added', 'non-breaking', 'users.value.b'),
    ]);
  });

  it('detects recursive array item and record value field diffs', () => {
    const arrayReport = diffField(
      { kind: 'array', item: { kind: 'string' } },
      { kind: 'array', item: { kind: 'int' } },
    );
    expect(summary(arrayReport)).toEqual([change('field_type_changed', 'breaking', 'users.value[]')]);

    const recordReport = diffField(
      { kind: 'record', value: { kind: 'string' } },
      { kind: 'record', value: { kind: 'int' } },
    );
    expect(summary(recordReport)).toEqual([change('field_type_changed', 'breaking', 'users.value.*')]);
  });

  it('classifies immutable field changes by whether they tighten', () => {
    const none = { immutableFields: [] };
    const some = { immutableFields: ['email'] };
    expect(summary(diffModel(none, some))).toEqual([change('immutable_changed', 'breaking', 'users')]);
    expect(summary(diffModel(some, none))).toEqual([change('immutable_changed', 'non-breaking', 'users')]);
  });

  it('detects added and removed indexes and ignores equivalent spellings', () => {
    const indexed: Partial<ModelSpec> = { indexes: [['a', 'b desc']] };
    expect(summary(diffModel({}, indexed))).toEqual([change('index_added', 'non-breaking', 'users')]);
    expect(summary(diffModel(indexed, {}))).toEqual([change('index_removed', 'breaking', 'users')]);
    expect(diffModel(indexed, {
      indexes: [{ fields: ['a asc', 'b desc'], queryScope: 'COLLECTION' }],
    }).changes).toEqual([]);
  });

  it('detects rules and soft-delete changes', () => {
    expect(summary(diffModel({ rules: { read: 'true' } }, { rules: { read: 'false' } })))
      .toEqual([change('rules_changed', 'breaking', 'users')]);
    expect(summary(diffModel({}, { softDelete: true })))
      .toEqual([change('soft_delete_changed', 'breaking', 'users')]);
  });

  it('classifies schema version changes by direction', () => {
    expect(summary(diffModel({ schemaVersion: 1 }, { schemaVersion: 2 })))
      .toEqual([change('schema_version_changed', 'non-breaking', 'users')]);
    expect(summary(diffModel({ schemaVersion: 3 }, { schemaVersion: 2 })))
      .toEqual([change('schema_version_changed', 'breaking', 'users')]);
  });

  it('combines drop, default and coerce ops and serializes them as YAML', () => {
    const report = diffModel(
      { schemaVersion: 2, fields: { age: { kind: 'string' }, legacy: { kind: 'string' } } },
      { schemaVersion: 2, fields: { age: { kind: 'int' }, title: { kind: 'string' } } },
    );
    expect(report.suggestedMigrations).toEqual({
      users: [{
        toVersion: 3,
        ops: [
          { op: 'coerce', field: 'age', to: 'int' },
          { op: 'drop', field: 'legacy' },
          { op: 'default', field: 'title', value: '' },
        ],
      }],
    });
    expect(report.suggestedMigrationsYaml).toBe([
      '"users":',
      '  - toVersion: 3',
      '    ops:',
      '      - op: coerce',
      '        field: "age"',
      '        to: "int"',
      '      - op: drop',
      '        field: "legacy"',
      '      - op: default',
      '        field: "title"',
      '        value: ""',
      '',
    ].join('\n'));
  });
});

const BEFORE = `models:
  users:
    fields:
      name: string
      legacy_code: string
`;

const AFTER = `models:
  users:
    fields:
      name: string
      nickname: string?
`;

describe('diffModelsYaml and formatSchemaDiff', () => {
  it('parses YAML before diffing', () => {
    const report = diffModelsYaml(BEFORE, AFTER);
    expect(report).toMatchObject({ breakingCount: 1, nonBreakingCount: 1, hasBreaking: true });
    expect(summary(report)).toEqual([
      change('field_removed', 'breaking', 'users.legacy_code'),
      change('field_added', 'non-breaking', 'users.nickname'),
    ]);
  });

  it('formats text output', () => {
    const report = diffModelsYaml(BEFORE, AFTER);
    const expected = [
      '1 breaking, 1 non-breaking change(s)',
      '',
      '[breaking] users.legacy_code: Field removed',
      '[non-breaking] users.nickname: Field added',
    ].join('\n');
    expect(formatSchemaDiff(report)).toBe(expected);
    expect(formatSchemaDiff(report, { format: 'text' })).toBe(expected);
  });

  it('formats escaped markdown output', () => {
    expect(formatSchemaDiff(diffModelsYaml(BEFORE, AFTER), { format: 'markdown' })).toBe([
      '## Schema diff',
      '',
      '1 breaking, 1 non-breaking change(s)',
      '',
      '- **breaking** — users.legacy\\_code: Field removed',
      '- **non-breaking** — users.nickname: Field added',
    ].join('\n'));
  });

  it('formats an empty report', () => {
    const report = diffModelsYaml(BEFORE, BEFORE);
    expect(formatSchemaDiff(report)).toBe('0 breaking, 0 non-breaking change(s)');
    expect(formatSchemaDiff(report, { format: 'markdown' }))
      .toBe('## Schema diff\n\n0 breaking, 0 non-breaking change(s)');
  });
});

const CLI = fileURLToPath(new URL('../../dist/cli.mjs', import.meta.url));

describe.skipIf(!existsSync(CLI))('CLI error handling', () => {
  // Use before/after.yaml if possible, otherwise dummy args
  const CLI_PATH = CLI;
  const execNode = (...args: string[]) => execFileSync(process.execPath, args, { encoding: 'utf8', stdio: 'pipe' });

  it('errors if <after> argument is missing', () => {
    try {
      execNode(CLI_PATH, 'diff', 'foo.yaml');
      throw new Error('Expected failure');
    } catch (e: any) {
      expect(e.stderr).toMatch(/diff requires <before> and <after>/);
    }
  });
  it('errors on extra positional argument', () => {
    try {
      execNode(CLI_PATH, 'diff', 'a.yaml', 'b.yaml', 'extra');
      throw new Error('Expected failure');
    } catch (e: any) {
      expect(e.stderr).toMatch(/unexpected argument "extra"/);
    }
  });
  it('errors if --json and --markdown both set', () => {
    try {
      execNode(CLI_PATH, 'diff', 'a.yaml', 'b.yaml', '--json', '--markdown');
      throw new Error('Expected failure');
    } catch (e: any) {
      expect(e.stderr).toMatch(/cannot be used together|cannot be combined/);
    }
  });
  it('rejects generate-related flags for diff', () => {
    for (const flag of ['--out=foo', '--dry-run', '--mode=set']) {
      try {
        execNode(CLI_PATH, 'diff', 'a.yaml', 'b.yaml', flag);
        throw new Error('Expected failure');
      } catch (e: any) {
        expect(e.stderr).toMatch(/not supported by diff/);
      }
    }
  });

  it('rejects --dry-run and --mode for validate', () => {
    for (const flag of ['--dry-run', '--mode=set']) {
      try {
        execNode(CLI_PATH, 'validate', 'a.yaml', flag);
        throw new Error('Expected failure');
      } catch (e: any) {
        expect(e.stderr).toMatch(/not supported by validate/);
      }
    }
  });
});

// Requires `pnpm build`; skipped when the CLI has not been built.
describe.skipIf(!existsSync(CLI))('CLI diff command', () => {
  let dir: string;
  let before: string;
  let after: string;

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'schema-diff-'));
    before = join(dir, 'before.yaml');
    after = join(dir, 'after.yaml');
    writeFileSync(before, BEFORE);
    writeFileSync(after, AFTER);
  });

  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  const run = (...args: string[]): string =>
    execFileSync(process.execPath, [CLI, 'diff', ...args], { encoding: 'utf8', stdio: 'pipe' });

  it('prints a text report and exits 0 by default', () => {
    const output = run(before, after);
    expect(output).toContain('1 breaking, 1 non-breaking change(s)');
    expect(output).toContain('[breaking] users.legacy_code: Field removed');
    expect(output).not.toContain('toVersion');
  });

  it('prints JSON', () => {
    const report = JSON.parse(run(before, after, '--json')) as SchemaDiffReport;
    expect(report).toMatchObject({ breakingCount: 1, nonBreakingCount: 1, hasBreaking: true });
    expect(report.changes).toHaveLength(2);
  });

  it('prints markdown', () => {
    const output = run(before, after, '--markdown');
    expect(output).toContain('## Schema diff');
    expect(output).toContain('- **breaking** — users.legacy\\_code: Field removed');
  });

  it('appends suggested migrations', () => {
    const output = run(before, after, '--suggest-migrations');
    expect(output).toContain('"users":');
    expect(output).toContain('- op: drop');
    expect(output).toContain('field: "legacy_code"');
    expect(run(before, after, '--markdown', '--suggest-migrations')).toContain('```yaml');
  });

  it('exits 1 with --fail-on-breaking only when changes are breaking', () => {
    expect(() => run(before, after, '--fail-on-breaking')).toThrow(expect.objectContaining({
      status: 1,
      stdout: expect.stringContaining('1 breaking'),
    }));
    expect(run(before, before, '--fail-on-breaking')).toContain('0 breaking');
  });
});
