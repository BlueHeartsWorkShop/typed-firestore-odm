import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runCli } from '../../src/cli';

const YAML = `
users:
  fields: { name: string, score: int }
  indexes:
    - fields: [name asc, score desc]
  rules: { read: 'true' }
`;

describe('CLI declaration generation', () => {
  let dir: string;
  let cwd: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'odm-types-cli-'));
    cwd = process.cwd();
    process.chdir(dir);
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    writeFileSync('models.yaml', YAML);
  });

  afterEach(() => {
    process.chdir(cwd);
    vi.restoreAllMocks();
    rmSync(dir, { recursive: true, force: true });
  });

  it('generates declarations at the default path and honors --out', () => {
    expect(runCli(['generate', 'models.yaml', '--types-only'])).toBe(0);
    expect(readFileSync('models.d.ts', 'utf8')).toContain('export type UsersModel');
    expect(existsSync('models.gen.ts')).toBe(false);
    expect(runCli(['generate', 'models.yaml', '--types-only', '--out', 'generated/custom.d.ts'])).toBe(0);
    expect(readFileSync('generated/custom.d.ts', 'utf8')).toBe(readFileSync('models.d.ts', 'utf8'));
    mkdirSync('schema');
    writeFileSync('schema/users.yml', YAML);
    rmSync('models.d.ts');
    expect(runCli(['generate', 'schema', '--types-only'])).toBe(0);
    expect(readFileSync('models.d.ts', 'utf8')).toContain('export type UsersModel');
  });

  it('supports --check, --indexes and --rules with --types-only', () => {
    const args = ['generate', 'models.yaml', '--types-only', '--indexes', 'firestore.indexes.json', '--rules', 'firestore.rules'];
    expect(runCli([...args, '--check'])).toBe(1);
    expect(existsSync('models.d.ts')).toBe(false);
    expect(runCli(args)).toBe(0);
    expect(JSON.parse(readFileSync('firestore.indexes.json', 'utf8')).indexes).toMatchObject([{ collectionGroup: 'users' }]);
    expect(readFileSync('firestore.rules', 'utf8')).toContain('match /users/{docId}');
    expect(runCli([...args, '--check'])).toBe(0);
    writeFileSync('models.d.ts', 'stale');
    expect(runCli([...args, '--check'])).toBe(1);
    expect(readFileSync('models.d.ts', 'utf8')).toBe('stale');
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('out of date'));
  });

  it('uses fallback models.yaml with --types-only and supports disabling Register', () => {
    expect(runCli(['generate', '--types-only'])).toBe(0);
    expect(readFileSync('models.d.ts', 'utf8')).toContain('interface Register');
    expect(runCli(['generate', '--types-only', '--no-register'])).toBe(0);
    const declarations = readFileSync('models.d.ts', 'utf8');
    expect(declarations).toContain('export type UsersModel');
    expect(declarations).not.toContain('interface Register');
  });

  it.each([
    ['generate', '--no-register requires --types-only'],
    ['init', 'option "--no-register" is not supported by init'],
    ['validate', 'option "--no-register" is not supported by validate'],
  ])('rejects --no-register with %s outside declaration mode', (command, message) => {
    expect(runCli([command, '--no-register'])).toBe(1);
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining(message));
    expect(existsSync('models.gen.ts')).toBe(false);
  });

  it.each([['--fixtures', 'fixtures.ts'], ['--schema', 'zod']])(
    'rejects %s with --types-only',
    (flag, value) => {
      expect(runCli(['generate', 'models.yaml', '--types-only', flag, value])).toBe(1);
      expect(console.error).toHaveBeenCalledWith(expect.stringContaining(`--types-only and ${flag} cannot be combined`));
      expect(existsSync('models.d.ts')).toBe(false);
    },
  );

  it('reads typesOnly and typesOut from odm.config.yaml', () => {
    writeFileSync('odm.config.yaml', 'schema: models.yaml\ntypesOnly: true\ntypesOut: generated/schema.d.ts\nout: models.gen.ts\n');
    expect(runCli(['generate'])).toBe(0);
    expect(readFileSync('generated/schema.d.ts', 'utf8')).toContain('export type UsersModel');
    expect(existsSync('models.gen.ts')).toBe(false);
    expect(runCli(['generate', '--check'])).toBe(0);
    expect(runCli(['generate', '--out', 'override.d.ts'])).toBe(0);
    expect(existsSync('override.d.ts')).toBe(true);
    expect(runCli(['generate', '--no-register'])).toBe(0);
    expect(readFileSync('generated/schema.d.ts', 'utf8')).not.toContain('interface Register');
  });
});
