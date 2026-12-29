import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { runCli } from '../../src/cli';
import {
  generateFirestoreRules,
  generateTypeScript,
  parseModelsYaml,
  YamlModelError,
} from '../../src/codegen';
import { enumValues, hasUnsafeQuantifiers } from '../../src/codegen/shorthand';

describe('r11 codegen', () => {
  it('P1-1: CLI canonicalPath follows dangling symlink directories under missing parents', () => {
    const dir = mkdtempSync(join(tmpdir(), 'r11-dangling-dir-'));
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    try {
      const yaml = join(dir, 'models.yaml');
      writeFileSync(yaml, 'models:\n  users:\n    fields: { name: string }\n');
      const missingDir = join(dir, 'missing-dir');
      const danglingDir = join(dir, 'dangling-dir');
      symlinkSync(missingDir, danglingDir);

      const code = runCli([
        'generate', yaml,
        '--out', join(missingDir, 'out.ts'),
        '--indexes', join(danglingDir, 'out.ts'),
      ]);
      expect(code).toBe(1);
      expect(err).toHaveBeenCalledWith(expect.stringMatching(/output paths must differ/));

      // Also test chained dangling symlinks (dangling2 -> dangling1 -> missing-dir)
      const danglingDir2 = join(dir, 'dangling-dir-2');
      symlinkSync(danglingDir, danglingDir2);
      err.mockClear();
      const chainedCode = runCli([
        'generate', yaml,
        '--out', join(danglingDir2, 'out.ts'),
        '--rules', join(missingDir, 'out.ts'),
      ]);
      expect(chainedCode).toBe(1);
      expect(err).toHaveBeenCalledWith(expect.stringMatching(/output paths must differ/));

      // Non-colliding paths through dangling symlink directories still work when parent is created
      const okCode = runCli([
        'generate', yaml,
        '--out', join(missingDir, 'models.gen.ts'),
        '--indexes', join(danglingDir, 'firestore.indexes.json'),
      ]);
      expect(okCode).toBe(0);
      expect(readFileSync(join(missingDir, 'models.gen.ts'), 'utf8')).toContain('usersModel');
      expect(readFileSync(join(missingDir, 'firestore.indexes.json'), 'utf8')).toContain('"indexes"');
    } finally {
      err.mockRestore();
      log.mockRestore();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('P1-2: generator separates explicit top-level lists from nested field flags for literal dot-keys', () => {
    for (const flag of ['immutable', 'createOnly', 'ignoreOnUpdate'] as const) {
      const nestedFirst = `
models:
  docs:
    validateOnUpdate: strict
    fields:
      a:
        type: object
        validateOnUpdate: false
        fields:
          b: { type: string, ${flag}: true }
      'a.b': string
`;
      const literalFirst = `
models:
  docs:
    validateOnUpdate: strict
    fields:
      'a.b': string
      a:
        type: object
        validateOnUpdate: false
        fields:
          b: { type: string, ${flag}: true }
`;
      for (const [label, yaml] of [['nestedFirst', nestedFirst], ['literalFirst', literalFirst]] as const) {
        const code = generateTypeScript(parseModelsYaml(yaml));
        expect(code, `${flag} ${label}`).toContain("'a.b': z.string()");
      }

      // Case (b): pruneForUpdate must not drop literal sibling 'b.c' inside `a` due to nested a.b.c flag
      const pruneYaml = `
models:
  docs:
    validateOnUpdate: false
    fields:
      a:
        type: object
        validateOnUpdate: true
        fields:
          b:
            type: object
            validateOnUpdate: false
            fields:
              c: { type: string, ${flag}: true }
          'b.c': string
`;
      const prunedCode = generateTypeScript(parseModelsYaml(pruneYaml));
      expect(prunedCode, `${flag} prune`).toContain("'b.c': z.string()");
    }
  });

  it('P1-3: rules generator emits RE2-compatible format checks for email, url, and uuid', () => {
    const rules = generateFirestoreRules(parseModelsYaml(`
models:
  users:
    fields:
      email: string(email)
      website: string(url)
      token: string(uuid)
`));
    expect(rules).toContain("data['email'] is string && data['email'].matches('^[a-zA-Z0-9_+-]+(?:\\\\.[a-zA-Z0-9_+-]+)*@[a-zA-Z0-9-]+(?:\\\\.[a-zA-Z0-9-]+)*\\\\.[a-zA-Z]{2,}$')");
    expect(rules).toContain("data['website'] is string && data['website'].matches('^[hH][tT][tT][pP][sS]?://[a-zA-Z0-9-]+(?:\\\\.[a-zA-Z0-9-]+)+(?:[/:?#][^\\\\s]*)?$')");
    expect(rules).toContain("data['token'] is string && data['token'].matches('^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$')");
  });

  it('P2-1: hasUnsafeQuantifiers propagates hasRepeat and hasAlternation from lookarounds', () => {
    expect(hasUnsafeQuantifiers('(?:(?=a+))+b')).toBe(true);
    expect(hasUnsafeQuantifiers('((?=a+)a)*')).toBe(true);
    expect(hasUnsafeQuantifiers('(?:(?=a|b))+c')).toBe(true);
    expect(hasUnsafeQuantifiers('(?=a+)+')).toBe(true);
    expect(hasUnsafeQuantifiers('a+a+(?=b)a+a+x')).toBe(true);
    expect(hasUnsafeQuantifiers('(?=a)b')).toBe(false);
  });

  it('P2-2: hasUnsafeQuantifiers tracks fixed literal chars inside repeated groups', () => {
    expect(hasUnsafeQuantifiers('foo(?:bar)+(?:baz)+(?:qux)+(?:quux)+')).toBe(false);
    expect(hasUnsafeQuantifiers('foo(?:bar)+(?:bar)+(?:bar)+(?:bar)+')).toBe(true);
    expect(hasUnsafeQuantifiers('((?:bar))+((?:baz))+((?:qux))+((?:quux))+')).toBe(false);
  });

  it('P2-3: parser rejects unsafe field names and generator assertSafeKeys recurses into nested fields and unions', () => {
    for (const bad of ['', '__proto__', 'constructor', 'prototype']) {
      expect(() => parseModelsYaml(`
models:
  docs:
    fields:
      ${JSON.stringify(bad)}: string
`), bad).toThrow(YamlModelError);
    }

    for (const bad of ['', '__proto__', 'constructor', 'prototype']) {
      const nestedObjFields = Object.defineProperty({}, bad, { value: { kind: 'string' }, enumerable: true });
      expect(() => generateTypeScript({
        models: {
          docs: {
            name: 'docs',
            fields: {
              nested: { kind: 'object', fields: nestedObjFields },
            },
          },
        },
      }), `object.${bad}`).toThrow(YamlModelError);

      const variantFields = Object.defineProperty({}, bad, { value: { kind: 'string' }, enumerable: true });
      expect(() => generateTypeScript({
        models: {
          docs: {
            name: 'docs',
            fields: {
              payload: {
                kind: 'union',
                discriminator: 'kind',
                variants: { a: variantFields },
              },
            },
          },
        },
      }), `union.${bad}`).toThrow(YamlModelError);
    }
  });

  it('P2-4: CLI validates allowed options per subcommand and rejects empty path options', () => {
    const dir = mkdtempSync(join(tmpdir(), 'r11-cli-opts-'));
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    try {
      const yaml = join(dir, 'models.yaml');
      writeFileSync(yaml, 'models:\n  users:\n    fields: { name: string }\n');

      for (const badArgs of [
        ['init', join(dir, 'a.yaml'), '--schema', 'valibot'],
        ['init', join(dir, 'a.yaml'), '--check'],
        ['init', join(dir, 'a.yaml'), '--watch'],
        ['init', join(dir, 'a.yaml'), '--out', join(dir, 'o.ts')],
        ['init', ''],
        ['generate', yaml, '--force'],
        ['generate', ''],
        ['generate', yaml, '--out', ''],
        ['generate', yaml, '--indexes', ''],
        ['generate', yaml, '--rules', ''],
        ['generate', yaml, '--fixtures', ''],
      ]) {
        expect(runCli(badArgs), badArgs.join(' ')).toBe(1);
      }

      // --import-extension '' remains allowed
      expect(runCli(['generate', yaml, '--fixtures', join(dir, 'fixtures.ts'), '--import-extension', ''])).toBe(0);
    } finally {
      err.mockRestore();
      log.mockRestore();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('P2-5: validateRe2Pattern rejects (?P<...) and inline flags when calling generateFirestoreRules directly', () => {
    for (const pattern of [
      String.raw`(?P<year>\d{4})`,
      '(?i)abc',
      '(?m)^foo$',
      '(?s).+',
      '(?-i)abc',
      '(?s:abc)',
    ]) {
      expect(() => generateFirestoreRules({
        models: { m: { name: 'm', fields: { f: { kind: 'string', pattern } } } },
      }), pattern).toThrow(YamlModelError);
    }
    expect(() => generateFirestoreRules({
      models: { m: { name: 'm', fields: { f: { kind: 'string', pattern: String.raw`(?:\d{4})` } } } },
    })).not.toThrow();
  });

  it('P2-6: enumValues rejects non-finite numbers (.inf, -.inf, .nan)', () => {
    for (const bad of [Infinity, -Infinity, NaN]) {
      expect(() => enumValues([bad, 'ok'], 'f.values'), String(bad)).toThrow(YamlModelError);
    }
    expect(() => parseModelsYaml(`
models:
  docs:
    fields:
      v:
        type: enum
        values: [.inf, ok]
`)).toThrow(YamlModelError);
    expect(() => parseModelsYaml(`
models:
  docs:
    fields:
      v:
        type: enum
        values: [-.inf, ok]
`)).toThrow(YamlModelError);
    expect(() => parseModelsYaml(`
models:
  docs:
    fields:
      v:
        type: enum
        values: [.nan, ok]
`)).toThrow(YamlModelError);
    expect(enumValues([1, 2, 'ok'], 'f.values')).toEqual(['1', '2', 'ok']);
  });
});
