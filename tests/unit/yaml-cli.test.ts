import { mkdtempSync, mkdirSync, readFileSync, existsSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runCli, runCliAsync } from '../../src/cli';

const USERS = `models:
  users:
    fields:
      name: string
seeds:
  users:
    - id: u1
      data:
        name: Ada
`;

describe('yaml-first CLI', () => {
  let dir: string;
  let cwd: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'yaml-cli-'));
    cwd = process.cwd();
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => {
    process.chdir(cwd);
    vi.restoreAllMocks();
    rmSync(dir, { recursive: true, force: true });
  });

  it('init --config writes both files and respects --force', () => {
    process.chdir(dir);
    expect(runCli(['init', '--config'])).toBe(0);
    expect(existsSync(join(dir, 'models.yaml'))).toBe(true);
    expect(existsSync(join(dir, 'odm.config.yaml'))).toBe(true);
    expect(runCli(['init', '--config'])).toBe(1);
    expect(runCli(['init', '--config', '--force'])).toBe(0);
    expect(runCli(['validate'])).toBe(0);
  });

  it('generate with no args uses odm.config.yaml', () => {
    process.chdir(dir);
    runCli(['init', '--config']);
    expect(runCli(['generate'])).toBe(0);
    expect(readFileSync(join(dir, 'models.gen.ts'), 'utf8')).toContain('users');
    expect(runCli(['generate', '--check'])).toBe(0);
  });

  it('generate with no args and no config errors', () => {
    process.chdir(dir);
    expect(runCli(['generate'])).toBe(1);
  });

  it('generates from include and directory inputs', () => {
    mkdirSync(join(dir, 'm'));
    writeFileSync(join(dir, 'm/a.yaml'), 'models:\n  users:\n    fields:\n      name: string\n');
    writeFileSync(join(dir, 'm/b.yaml'), 'models:\n  posts:\n    fields:\n      title: string\n');
    const out = join(dir, 'out.ts');
    expect(runCli(['generate', join(dir, 'm'), '-o', out])).toBe(0);
    const text = readFileSync(out, 'utf8');
    expect(text).toContain('users');
    expect(text).toContain('posts');
    writeFileSync(join(dir, 'root.yaml'), 'include:\n  - m/a.yaml\n  - m/b.yaml\n');
    expect(runCli(['generate', join(dir, 'root.yaml'), '-o', join(dir, 'root.ts')])).toBe(0);
    // Output must not overwrite any included file.
    expect(runCli(['generate', join(dir, 'root.yaml'), '-o', join(dir, 'm/a.yaml')])).toBe(1);
  });

  it('validate reports success and failure', () => {
    writeFileSync(join(dir, 'ok.yaml'), USERS);
    expect(runCli(['validate', join(dir, 'ok.yaml')])).toBe(0);
    expect(console.log).toHaveBeenCalledWith(expect.stringContaining('Valid: 1 model(s) from 1 file(s)'));
    mkdirSync(join(dir, 'd'));
    writeFileSync(join(dir, 'd/a.yaml'), 'models:\n  a:\n    fields:\n      x: string\n');
    writeFileSync(join(dir, 'd/b.yaml'), 'models:\n  b:\n    fields:\n      y: string\n');
    expect(runCli(['validate', join(dir, 'd')])).toBe(0);
    expect(console.log).toHaveBeenCalledWith(expect.stringContaining('2 model(s) from 2 file(s)'));
    writeFileSync(join(dir, 'bad.yaml'), 'models: [unclosed');
    expect(runCli(['validate', join(dir, 'bad.yaml')])).toBe(1);
    expect(runCli(['validate', join(dir, 'missing.yaml')])).toBe(1);
  });

  it('seed --dry-run runs through runCliAsync', async () => {
    writeFileSync(join(dir, 'ok.yaml'), USERS);
    expect(await runCliAsync(['seed', join(dir, 'ok.yaml'), '--dry-run'])).toBe(0);
    expect(console.log).toHaveBeenCalledWith('Seeded 1 document(s) across 1 collection(s)');
    expect(await runCliAsync(['seed', join(dir, 'ok.yaml'), '--mode', 'bogus'])).toBe(1);
    expect(await runCliAsync(['validate', join(dir, 'ok.yaml')])).toBe(0);
  });
});
