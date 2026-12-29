import { existsSync, linkSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { runCli } from '../../src/cli';
import {
  generateFirestoreRules,
  generateFromYaml,
  generateTypeScript,
  parseModelsYaml,
  YamlModelError,
} from '../../src/codegen';
import { hasUnsafeQuantifiers } from '../../src/codegen/shorthand';

const rulesFor = (pattern: string): string =>
  generateFirestoreRules(parseModelsYaml(`
models:
  docs:
    fields:
      x: { type: string, pattern: ${JSON.stringify(pattern)} }
`));

describe('r9 codegen', () => {
  it('P1-1: hasUnsafeQuantifiers tracks maxCounts across alternation branches', () => {
    for (const bad of [
      'a+a+(ba+a+|c)a+a+x',
      'a+a+(ba+|c)a+a+a+x',
      '(a+a+a+|b)a+x',
      '(ba+a+|c)a+a+x',
      '(a+a+|b)a+a+x',
      'a+a+(ba+|ca+a+)a+a+x',
      '((ba+a+|c)|d)a+a+x',
      // Branch `a` does not separate the active `a+` run (O(n^4) backtracking).
      'a+a+(b|a)a+a+x',
    ]) {
      expect(hasUnsafeQuantifiers(bad), bad).toBe(true);
    }

    for (const ok of [
      'a+a+(b|c)a+a+x',
      'a+a+(ba+a+|d)e',
      'a+a+(ba+|ca+)a+a+x',
      'a+a+(a+b|c)a+a+x',
      'a+a+(ba+a+|c)a+x',
    ]) {
      expect(hasUnsafeQuantifiers(ok), ok).toBe(false);
    }

    expect(() => parseModelsYaml(`
models:
  docs:
    fields:
      x: { type: string, pattern: 'a+a+(ba+a+|c)a+a+x', default: 'a' }
`)).toThrow(YamlModelError);
  });

  it('P1-2: validateRe2Pattern rejects [\\8] and [\\9] inside character classes', () => {
    expect(() => rulesFor('[\\8]')).toThrow(YamlModelError);
    expect(() => rulesFor('[\\9]')).toThrow(YamlModelError);
    expect(() => rulesFor('[a-z\\8]')).toThrow(/RE2/);
    expect(() => rulesFor('[^\\9]')).toThrow(/RE2/);
    expect(() => rulesFor('[0-9]')).not.toThrow();
  });

  it('P1-3: Zod codegen emits normalized string defaults (while parser preserves raw default)', () => {
    const yaml = `
models:
  docs:
    fields:
      code:
        type: string
        trim: true
        uppercase: true
        min: 3
        max: 3
        pattern: '^[A-Z]+$'
        default: '  abc  '
      nested:
        type: object
        fields:
          slug:
            type: string
            trim: true
            lowercase: true
        default:
          slug: '  Hello  '
`;
    const parsed = parseModelsYaml(yaml);
    expect(parsed.models.docs!.fields.code).toMatchObject({ default: '  abc  ' });

    const zodCode = generateTypeScript(parsed, { schema: 'zod' });
    expect(zodCode).toContain(".default('ABC')");
    expect(zodCode).not.toContain(".default('  abc  ')");
    expect(zodCode).toContain(".default({ slug: 'hello' })");
  });

  it('P1-4: CLI blocks hardlinked output from overwriting input or duplicating another output', () => {
    const dir = mkdtempSync(join(tmpdir(), 'r9-hardlink-'));
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const yaml = join(dir, 'models.yaml');
      const hardOut = join(dir, 'hard.gen.ts');
      const body = 'models:\n  users:\n    fields: { name: string }\n';
      writeFileSync(yaml, body);
      linkSync(yaml, hardOut);

      const code = runCli(['generate', yaml, '-o', hardOut]);
      expect(code).toBe(1);
      expect(readFileSync(yaml, 'utf8')).toBe(body);

      const outA = join(dir, 'a.gen.ts');
      const outB = join(dir, 'b.rules');
      writeFileSync(outA, '');
      linkSync(outA, outB);
      const dupCode = runCli(['generate', yaml, '-o', outA, '--rules', outB]);
      expect(dupCode).toBe(1);
    } finally {
      err.mockRestore();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('P2-5: CLI init refuses dangling symlink without --force', () => {
    const dir = mkdtempSync(join(tmpdir(), 'r9-dangling-'));
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    try {
      const missingTarget = join(dir, 'does-not-exist.yaml');
      const link = join(dir, 'models.yaml');
      symlinkSync(missingTarget, link);

      expect(runCli(['init', link])).toBe(1);
      expect(existsSync(missingTarget)).toBe(false);

      expect(runCli(['init', link, '--force'])).toBe(0);
      expect(existsSync(missingTarget)).toBe(true);
    } finally {
      err.mockRestore();
      log.mockRestore();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('P2-6: generateTypeScript rejects defaultless ReDoS patterns while keeping parseModelsYaml compatible', () => {
    const yaml = `
models:
  docs:
    fields:
      x: { type: string, pattern: '(a+)+$' }
`;
    expect(() => generateFromYaml(yaml)).toThrow(/unsafe nested quantifiers/);
    expect(() => generateFromYaml(yaml, { schema: 'valibot' })).toThrow(/unsafe nested quantifiers/);

    const nestedYaml = `
models:
  docs:
    fields:
      items:
        type: array
        item: { type: string, pattern: '^(a|aa)+$' }
`;
    expect(() => generateFromYaml(nestedYaml)).toThrow(/unsafe nested quantifiers/);
  });

  it('P2-7: isBareModelsCollection recognizes scopes-only bare models collection without breaking wrapped scopes model', () => {
    const bare = parseModelsYaml(`
models:
  scopes:
    active:
      where:
        status: active
`);
    expect(bare.models.models).toMatchObject({
      name: 'models',
      scopes: { active: { where: { status: 'active' } } },
    });

    const wrapped = parseModelsYaml(`
models:
  scopes:
    fields:
      name: string
`);
    expect(wrapped.models.scopes).toMatchObject({
      name: 'scopes',
      fields: { name: { kind: 'string' } },
    });

    const wrappedEmpty = parseModelsYaml(`
models:
  scopes:
    timestamps: false
`);
    expect(wrappedEmpty.models.scopes).toMatchObject({
      name: 'scopes',
      timestamps: false,
    });
  });

  it('P2-8: collectFieldSchemas rejects ambiguous literal dotted readOnly key in either key order', () => {
    const literalFirst = `
models:
  docs:
    validateOnUpdate: true
    fields:
      'a.b': { type: string, readOnly: true }
      a:
        type: object
        fields:
          b: int
`;
    expect(() => generateTypeScript(parseModelsYaml(literalFirst))).toThrow(/ambiguous excluded path "a\.b"/);

    const nestedFirst = `
models:
  docs:
    validateOnUpdate: true
    fields:
      a:
        type: object
        fields:
          b: int
      'a.b': { type: string, readOnly: true }
`;
    expect(() => generateTypeScript(parseModelsYaml(nestedFirst))).toThrow(/ambiguous excluded path "a\.b"/);

    const bothExcluded = `
models:
  docs:
    validateOnUpdate: true
    fields:
      'a.b': { type: string, readOnly: true }
      a:
        type: object
        fields:
          b: { type: int, readOnly: true }
`;
    expect(() => generateTypeScript(parseModelsYaml(bothExcluded))).not.toThrow();
  });
});
