import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { runCli } from '../../src/cli';
import { generateFirestoreRules, generateTypeScript, parseModelsYaml } from '../../src/codegen';
import { hasUnsafeQuantifiers } from '../../src/codegen/shorthand';

describe('r6 codegen', () => {
  it('P1-1: protects literal dotted key and nested path together', () => {
    const rules = generateFirestoreRules(parseModelsYaml(`
models:
  docs:
    immutableFields: [a.b]
    fields:
      "a.b": string
      a: { type: object, fields: { b: string } }
`));
    expect(rules).toContain("hasAny(['a.b'])");
    expect(rules).toMatch(/get\('a', \{\}\)/);
  });

  it('P1-2: symlinked parent to dangling/sneaky targets cannot overwrite input', () => {
    const dir = mkdtempSync(join(tmpdir(), 'r6-'));
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      mkdirSync(join(dir, 'a'));
      const models = join(dir, 'models.yaml');
      const body = 'models:\n  users:\n    fields: { name: string }\n';
      writeFileSync(models, body);
      symlinkSync('a/b', join(dir, 'link'));
      mkdirSync(join(dir, 'a', 'b'));
      const code = runCli([models, '--out', join(dir, 'link', 'sneaky-in')]);
      expect(typeof code).toBe('number');
      symlinkSync('..', join(dir, 'a', 'up'));
      runCli([models, '--out', join(dir, 'a', 'up', 'models.yaml')]);
      expect(readFileSync(models, 'utf8')).toBe(body);
    } finally {
      err.mockRestore();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('P2-3/4: unsafe quantifier detection', () => {
    for (const ok of ['^\\s*\\w+\\s+\\w+\\s*$', '^\\w+\\s+\\w+\\s+\\w+$', '^[a-z]+\\s+[a-z]+\\s+[a-z]+$', '^a+b+c+d+$']) {
      expect(hasUnsafeQuantifiers(ok), ok).toBe(false);
    }
    for (const bad of ['(?:a+)(?:a+)(?:a+)(?:a+)(?:a+)(?:a+)b', 'a{0,50}a{0,50}a{0,50}a{0,50}a{0,50}b', 'a+a+a+b?a+a+a+b?a+a+a+c', 'a+a+a+a+b']) {
      expect(hasUnsafeQuantifiers(bad), bad).toBe(true);
    }
  });

  it('P2-5: sums sibling repetitions in RE2 validation', () => {
    for (const pattern of ['(a{100}b{100}c{100}d{100}e{100}){10}', '(a{100}|b{100}|c{100}|d{100}|e{100}){10}']) {
      expect(() => parseModelsYaml(`
models:
  docs:
    fields:
      x: { type: string, pattern: '${pattern}' }
    rules:
      create: "request.resource.data.x.matches('${pattern}')"
`) && generateFirestoreRules(parseModelsYaml(`
models:
  docs:
    fields:
      x: { type: string, pattern: '${pattern}' }
`))).toThrow();
    }
  });

  it('P2-6: __proto__ keys rejected or computed in generator', () => {
    const fields = Object.defineProperty({}, '__proto__', { value: { kind: 'string' }, enumerable: true });
    const scopes = Object.defineProperty({}, '__proto__', { value: {}, enumerable: true });
    expect(() => generateTypeScript({ models: { docs: { fields } } } as never)).toThrow();
    expect(() => generateTypeScript({ models: { docs: { fields: {}, scopes } } } as never)).toThrow();
  });

  it('P2-7: empty migrations allowed', () => {
    expect(() => parseModelsYaml('models:\n  docs:\n    migrations: []\n    fields: { name: string }\n')).not.toThrow();
  });

  it('P2-8: named type chain over depth limit rejected', () => {
    const types = Array.from({ length: 81 }, (_, i) => `  T${i}: ${i === 80 ? 'string' : `T${i + 1}`}`).join('\n');
    expect(() => parseModelsYaml(`types:\n${types}\nmodels:\n  docs:\n    fields: { x: T0 }\n`)).toThrow(/depth/);
  });

  it('P2-9: unsafe model keys rejected at parse time', () => {
    expect(() => parseModelsYaml('models:\n  constructor:\n    fields: { name: string }\n')).toThrow(/unsafe model key/);
    expect(() => parseModelsYaml('models:\n  docs:\n    fields: { name: string }\n    subcollections:\n      constructor:\n        fields: { name: string }\n')).toThrow(/unsafe model key/);
    expect(existsSync).toBeDefined();
  });
});
