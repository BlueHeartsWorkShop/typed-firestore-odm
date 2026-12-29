import { describe, expect, it } from 'vitest';
import { generateFirestoreRules, generateTypeScript, parseModelsYaml } from '../../src/codegen';
import { hasUnsafeQuantifiers } from '../../src/codegen/shorthand';

const rulesFor = (pattern: string) =>
  generateFirestoreRules(parseModelsYaml(`
models:
  docs:
    fields:
      v: { type: string, pattern: ${JSON.stringify(pattern)} }
`));

describe('r7 codegen', () => {
  it('P1-1: rejects cumulative named-type nesting depth', () => {
    const chain = (prefix: string, n: number, leaf: string) =>
      Array.from({ length: n }, (_, i) =>
        `  ${prefix}${i}: { type: object, fields: { c: ${i === n - 1 ? leaf : `{ type: ${prefix}${i + 1} }`} } }`).join('\n');
    const yaml = `
types:
${chain('Inner', 60, 'string')}
${chain('Outer', 60, '{ type: Inner0 }')}
models:
  docs:
    fields:
      v: { type: Outer0 }
`;
    expect(() => parseModelsYaml(yaml)).toThrow(/depth/);
    const stack = `
types:
${chain('T', 70, 'string')}
models:
  docs:
    fields:
      v: { type: T0 }
`;
    expect(() => parseModelsYaml(stack)).toThrow(/depth/);
  });

  it('P1-2: RE2 size accounting cannot be undercut by {0}', () => {
    for (const p of [
      '((a{0}a{0}b{2}){1000}){1000}', '(a{0}a{0}b{2}){1000}', '(a{0}b{2}){501}', '(?:a{0}b{2}){600}',
      '(a{2}b{2}){251}', '((?:a{2})(?:b{2})){300}', '(a{2}b{2}c{2}d{2}e{2}){166}',
    ]) {
      expect(() => rulesFor(p), p).toThrow(/RE2|repetition/);
    }
    expect(() => rulesFor('^(a{2}b{2}){10}$')).not.toThrow();
  });

  it('P1-3/P2-6: hasUnsafeQuantifiers group splitting, separators, non-ASCII', () => {
    for (const p of [
      '(a+a+)(a+a+)(a+a+)b', '(a+a+a+)(a+a+a+)(a+a+a+)b', '\\u00ea+\\u00ea+\\u00ea+\\u00ea+b',
      '[가-힣]+[가-힣]+[가-힣]+[가-힣]+[가-힣]+b', '\\x81+\\x81+\\x81+\\x81+b',
    ]) {
      expect(hasUnsafeQuantifiers(p), p).toBe(true);
    }
    for (const p of [
      '^(?:a+b)(?:a+b)(?:a+b)(?:a+b)$', '^[a-z]+\\s+[a-z]+\\s+[a-z]+\\s+[a-z]+$',
      '^[a-z]+\\d+[a-z]+\\d+[a-z]+\\d+[a-z]+$', '^([a-z]+)([0-9]+)([a-z]+)([0-9]+)([a-z]+)([0-9]+)([a-z]+)$',
    ]) {
      expect(hasUnsafeQuantifiers(p), p).toBe(false);
    }
  });

  it('P2-4: literal "a.b" colliding with nested a.b under validateOnUpdate is rejected', () => {
    const yaml = `
models:
  docs:
    validateOnUpdate: true
    fields:
      "a.b": string
      a: { type: object, fields: { b: string } }
`;
    expect(() => generateTypeScript(parseModelsYaml(yaml))).toThrow(/duplicate/);
  });

  it('P2-5: unsafe scope names are rejected at parse time', () => {
    const yaml = `
models:
  docs:
    fields: { n: string }
    scopes:
      constructor: { limit: 1 }
`;
    expect(() => parseModelsYaml(yaml)).toThrow(/scope/);
  });
});
