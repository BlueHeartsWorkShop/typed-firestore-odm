import { describe, expect, it } from 'vitest';
import { generateFirestoreRules, generateTypeScript, parseModelsYaml } from '../../src/codegen';
import { hasUnsafeQuantifiers, parseType } from '../../src/codegen/shorthand';

const rulesFor = (pattern: string): string =>
  generateFirestoreRules(parseModelsYaml(`
models:
  docs:
    fields:
      x: { type: string, pattern: '${pattern}' }
`));

describe('r8 codegen', () => {
  it('P1-1: hasUnsafeQuantifiers separator-reset bypasses are blocked', () => {
    for (const bad of [
      'a+a+(|b)a+a+x', 'a+a+(b|)a+a+x', 'a+a+(a+|b)a+a+x', 'a+a+(b|c?)a+a+x',
      'a+a+b{0}a+a+x', 'a+a+\\ba+a+x', 'a+a+\\Ba+a+x', 'a+a+^a+a+x', 'a+a+$a+a+x',
      'a+a+(?=b)a+a+x', 'a+a+(?!b)a+a+x', 'a+a+(?<=b)a+a+x', 'a+a+(?<!b)a+a+x',
      '😀+😀+😀+😀+x',
    ]) {
      expect(hasUnsafeQuantifiers(bad), bad).toBe(true);
    }
    for (const ok of ['a+b+a+b+x', '^a+b+c+d+$', 'a+a+(b|c)a+a+x'.replace('a+a+(b|c)a+a+x', 'a+(b|c)a+x')]) {
      expect(hasUnsafeQuantifiers(ok), ok).toBe(false);
    }
  });

  it('P1-2: literal "a.b" excluded path colliding with nested a.b is rejected under validateOnUpdate', () => {
    const yaml = `
models:
  docs:
    validateOnUpdate: true
    fields:
      'a.b': { type: string, immutable: true }
      a:
        type: object
        fields:
          b: string
`;
    expect(() => generateTypeScript(parseModelsYaml(yaml))).toThrow(/ambiguous|collides/);
  });

  it('P2-1: parseType depth limit throws YamlModelError, not RangeError', () => {
    const resolve = () => undefined;
    expect(() => parseType('string' + '[]'.repeat(10000), 'f', resolve)).toThrow(/nesting depth/);
    expect(() => parseType('record('.repeat(10000) + 'string' + ')'.repeat(10000), 'f', resolve)).toThrow(/nesting depth/);
  });

  it('P2-2: validateRe2Pattern has no false positives for (?: and literal {', () => {
    for (const p of ['(?:a){501}', '(?:a{500}){2}', '(?:a|b){400}', 'a{100}{{100}']) {
      expect(() => rulesFor(p), p).not.toThrow();
    }
    expect(() => rulesFor('(a{100}|b{100}|c{100}|d{100}|e{100}){10}')).toThrow();
  });
});
