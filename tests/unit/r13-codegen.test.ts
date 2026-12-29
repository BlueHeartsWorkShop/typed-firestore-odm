import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  generateFixtures,
  generateTypeScript,
  parseModelsYaml,
} from '../../src/codegen';
import { normalizeDefaultValue } from '../../src/codegen/generator';
import { FORMAT_CHECKS, hasUnsafeQuantifiers } from '../../src/codegen/shorthand';

describe('r13 codegen', () => {
  it('P0-1: hasUnsafeQuantifiers detects polynomial ReDoS with negated classes excluding SAMPLE chars', () => {
    for (const unsafe of [
      String.raw`[^\x00-\xff\u4e2d]+[^\x00-\xff\u4e2d]+[^\x00-\xff\u4e2d]+[^\x00-\xff\u4e2d]+`,
      String.raw`[^\x00-\x7f\u00e9\u4e2d\u00a0]+[^\x00-\x7f\u00e9\u4e2d\u00a0]+[^\x00-\x7f\u00e9\u4e2d\u00a0]+[^\x00-\x7f\u00e9\u4e2d\u00a0]+`,
      String.raw`[^\u0000-\u1000]+[^\u0000-\u2000]+[^\u0000-\u3000]+[^\u0000-\u4000]+`,
      String.raw`[^\u0000-\ud7ff\ue000-\ufffe]+[^\u0000-\ud7ff\ue000-\ufffe]+[^\u0000-\ud7ff\ue000-\ufffe]+[^\u0000-\ud7ff\ue000-\ufffe]+`,
      String.raw`([^\x00-\xff\u4e2d]+)+`,
    ]) {
      expect(hasUnsafeQuantifiers(unsafe), unsafe).toBe(true);
    }

    // Disjoint positive and negated classes remain safe.
    expect(hasUnsafeQuantifiers(String.raw`[^\x00-\xff]+[\x00-\xff]+[^\x00-\xff]+[\x00-\xff]+`)).toBe(false);
    // Truly empty negated class (matches no UTF-16 code unit) does not throw or loop.
    expect(hasUnsafeQuantifiers(String.raw`[^\u0000-\uffff]+[^\u0000-\uffff]+[^\u0000-\uffff]+[^\u0000-\uffff]+`)).toBe(false);
  });

  it('P0-2: hasUnsafeQuantifiers does not reset runs on unquantified numeric or named backreferences', () => {
    for (const unsafe of [
      String.raw`(a?)a+a+\1a+a+b`,
      String.raw`(a?)(b)(c)(d)(e)(f)(g)(h)(i)(j)a+a+\10a+a+b`,
      String.raw`(a?)a+a+\1?a+a+b`,
      String.raw`(?<x>a?)a+a+\k<x>a+a+b`,
      String.raw`(?<x>a?)a+a+\k<x>?a+a+b`,
      String.raw`(a)\1+`,
    ]) {
      expect(hasUnsafeQuantifiers(unsafe), unsafe).toBe(true);
    }

    for (const safe of [
      String.raw`(a)\1`,
      String.raw`(a)\1?`,
      String.raw`(a)a+a+\1ba+a+`,
      String.raw`(?<x>a)\k<x>`,
    ]) {
      expect(hasUnsafeQuantifiers(safe), safe).toBe(false);
    }
  });

  it.skipIf(process.platform !== 'darwin')('P1-1: canonicalPath catches NFC/NFD equivalent missing output paths on macOS', async () => {
    const { runCli } = await import('../../src/cli');
    const dir = mkdtempSync(join(tmpdir(), 'r13-nfc-nfd-'));
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    try {
      const yaml = join(dir, 'models.yaml');
      writeFileSync(yaml, 'models:\n  users:\n    fields: { name: string }\n');
      const nfcOut = join(dir, 'caf\u00e9.gen.ts');
      const nfdRules = join(dir, 'cafe\u0301.gen.ts');
      const code = runCli(['generate', yaml, '--out', nfcOut, '--rules', nfdRules]);
      expect(code).toBe(1);
      expect(err).toHaveBeenCalledWith(expect.stringMatching(/output paths must differ/));
    } finally {
      err.mockRestore();
      log.mockRestore();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('P1-2: --watch resolves symlink/.. input paths before calling watchFile', async () => {
    const watchFileMock = vi.fn();
    const unwatchFileMock = vi.fn();
    vi.resetModules();
    vi.doMock('node:fs', async () => {
      const actual = await vi.importActual<typeof import('node:fs')>('node:fs');
      return {
        ...actual,
        watchFile: watchFileMock,
        unwatchFile: unwatchFileMock,
      };
    });
    const { runCli } = await import('../../src/cli');

    const dir = mkdtempSync(join(tmpdir(), 'r13-watch-symlink-'));
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const realDir = join(dir, 'real');
      const realSub = join(realDir, 'sub');
      const cDir = join(dir, 'c');
      mkdirSync(realSub, { recursive: true });
      mkdirSync(cDir, { recursive: true });
      symlinkSync(realSub, join(cDir, 'link'));

      const realYaml = join(realDir, 'models.yaml');
      writeFileSync(realYaml, 'models:\n  users:\n    fields: { name: string }\n');

      const outFile = join(dir, 'models.gen.ts');
      const viaLinkDotDot = `${cDir}/link/../models.yaml`;
      const code = runCli(['generate', viaLinkDotDot, '--out', outFile, '--watch']);
      expect(code).toBe(0);
      expect(watchFileMock).toHaveBeenCalledTimes(1);
      expect(watchFileMock.mock.calls[0]?.[0]).toBe(realpathSync(realYaml));
      expect(readFileSync(outFile, 'utf8')).toContain('usersModel');
    } finally {
      process.removeAllListeners('SIGINT');
      process.removeAllListeners('SIGTERM');
      vi.doUnmock('node:fs');
      vi.resetModules();
      log.mockRestore();
      err.mockRestore();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('P1-3: FORMAT_CHECKS.url rejects whitespace just like FORMAT_RULES.url', () => {
    expect(FORMAT_CHECKS.url.test('https://example.com')).toBe(true);
    expect(FORMAT_CHECKS.url.test('https://example.com/path?a=1#frag')).toBe(true);
    expect(FORMAT_CHECKS.url.test('https://example.com/a b')).toBe(false);
    expect(FORMAT_CHECKS.url.test('https://example.com?a=1\tb=2')).toBe(false);
    expect(FORMAT_CHECKS.url.test('https://example.com#a\nb')).toBe(false);
  });

  it('P1-4: isBareModelsCollection recognizes string format/pattern options under models.fields.fields', () => {
    const bareFormat = parseModelsYaml(`
models:
  fields:
    fields:
      type: string
      format: email
`);
    expect(bareFormat.models.models).toMatchObject({
      name: 'models',
      fields: {
        fields: { kind: 'string', format: 'email' },
      },
    });

    const barePattern = parseModelsYaml(`
models:
  fields:
    fields:
      type: string
      pattern: '^[a-z]+$'
`);
    expect(barePattern.models.models).toMatchObject({
      name: 'models',
      fields: {
        fields: { kind: 'string', pattern: '^[a-z]+$' },
      },
    });

    // Wrapped model named `fields` whose field map has nested `format: { type: string }` stays wrapped.
    const wrapped = parseModelsYaml(`
models:
  fields:
    fields:
      type: string
      format:
        type: string
`);
    expect(wrapped.models.fields).toMatchObject({
      name: 'fields',
      fields: {
        type: { kind: 'string' },
        format: { kind: 'string' },
      },
    });
  });

  it('P2-1: unified recursive normalizeDefaultValue handles nested and programmatic enum defaults', () => {
    const parsed = parseModelsYaml(`
models:
  items:
    fields:
      flags:
        type: array
        item:
          type: enum
          values: ['true', 'false']
        default: [true, false]
      meta:
        type: record
        value:
          type: enum
          values: ['1', '2']
        default:
          a: 1
          b: 2
      nested:
        type: object
        fields:
          code:
            type: enum
            values: ['10', '20']
        default:
          code: 10
      payload:
        type: union
        discriminator: kind
        variants:
          x:
            level:
              type: enum
              values: ['1', '2']
        default:
          kind: x
          level: 2
`);
    expect(parsed.models.items?.fields.flags?.default).toEqual(['true', 'false']);
    expect(parsed.models.items?.fields.meta?.default).toEqual({ a: '1', b: '2' });
    expect(parsed.models.items?.fields.nested?.default).toEqual({ code: '10' });
    expect(parsed.models.items?.fields.payload?.default).toEqual({ kind: 'x', level: '2' });

    // Programmatic ModelSpec with unnormalized scalar enum defaults.
    const programmatic = {
      models: {
        jobs: {
          name: 'jobs',
          fields: {
            priority: { kind: 'enum' as const, values: ['1', '2'], default: 1 },
            enabled: { kind: 'enum' as const, values: ['true', 'false'], default: true },
            nested: {
              kind: 'object' as const,
              fields: {
                tier: { kind: 'enum' as const, values: ['3', '4'], default: undefined },
              },
              default: { tier: 3 },
            },
          },
        },
      },
    };
    expect(normalizeDefaultValue(programmatic.models.jobs.fields.priority, 1)).toBe('1');
    expect(normalizeDefaultValue(programmatic.models.jobs.fields.enabled, true)).toBe('true');

    const zodCode = generateTypeScript(programmatic, { schema: 'zod' });
    const valibotCode = generateTypeScript(programmatic, { schema: 'valibot' });
    const fixturesCode = generateFixtures(programmatic);

    for (const [label, output] of [
      ['zod', zodCode],
      ['valibot', valibotCode],
      ['fixtures', fixturesCode],
    ] as const) {
      expect(output, label).toContain("'1'");
      expect(output, label).toContain("'true'");
      expect(output, label).toContain("{ tier: '3' }");
    }
  });

  it('P2-2: modelsImportPath strips .d from .d.ts, .d.mts, and .d.cts outputs', async () => {
    const { runCli } = await import('../../src/cli');
    const dir = mkdtempSync(join(tmpdir(), 'r13-dts-import-'));
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const yaml = join(dir, 'models.yaml');
      writeFileSync(yaml, 'models:\n  users:\n    fields: { name: string }\n');
      const fixtures = join(dir, 'fixtures.ts');

      const cases: Array<{ out: string; ext?: '' | '.js' | '.ts'; expected: string }> = [
        { out: 'models.gen.d.ts', expected: "from './models.gen'" },
        { out: 'models.gen.d.mts', expected: "from './models.gen.mjs'" },
        { out: 'models.gen.d.cts', expected: "from './models.gen.cjs'" },
        { out: 'models.gen.d.ts', ext: '', expected: "from './models.gen'" },
        { out: 'models.gen.d.mts', ext: '', expected: "from './models.gen'" },
        { out: 'models.gen.d.cts', ext: '', expected: "from './models.gen'" },
        { out: 'models.gen.d.ts', ext: '.js', expected: "from './models.gen.js'" },
        { out: 'models.gen.d.mts', ext: '.js', expected: "from './models.gen.mjs'" },
        { out: 'models.gen.d.cts', ext: '.js', expected: "from './models.gen.cjs'" },
        { out: 'models.gen.d.ts', ext: '.ts', expected: "from './models.gen.ts'" },
        { out: 'models.gen.d.mts', ext: '.ts', expected: "from './models.gen.mts'" },
        { out: 'models.gen.d.cts', ext: '.ts', expected: "from './models.gen.cts'" },
      ];

      for (const c of cases) {
        const args = ['generate', yaml, '--out', join(dir, c.out), '--fixtures', fixtures];
        if (c.ext !== undefined) args.push('--import-extension', c.ext);
        expect(runCli(args), `${c.out} (${c.ext ?? 'default'})`).toBe(0);
        expect(readFileSync(fixtures, 'utf8'), `${c.out} (${c.ext ?? 'default'})`).toContain(c.expected);
      }
    } finally {
      log.mockRestore();
      err.mockRestore();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('P2-3: hasUnsafeQuantifiers combines lookaround internal runs with outer repetitions', () => {
    for (const unsafe of [
      '(?=a+a+a+)a+!',
      'a+(?=a+a+a+)!',
      '(?=a+a+)a+a+!',
      '(?!a+a+a+)a+!',
      '(?<=a+a+a+)a+!',
      '(?<!a+a+a+)a+!',
      '(?=(?:a+a+a+))a+!',
      '(?=(?=a+a+a+))a+!',
    ]) {
      expect(hasUnsafeQuantifiers(unsafe), unsafe).toBe(true);
    }

    for (const safe of [
      '^(?=.*[a-z])(?=.*[A-Z])(?=.*\\d)[a-zA-Z\\d]{8,}$',
      '(?=a+a+a+)b+!',
      '(?=a+a+)a+',
      '(?=a+){0,1}',
      '(?=a+a+a+){0}a+!',
    ]) {
      expect(hasUnsafeQuantifiers(safe), safe).toBe(false);
    }
  });
});
