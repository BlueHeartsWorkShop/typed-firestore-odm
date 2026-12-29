import { describe, expect, it } from 'vitest';
import {
  generateFirestoreRules,
  generateTypeScript,
  parseModelsYaml,
  YamlModelError,
} from '../../src/codegen';
import { FORMAT_CHECKS, hasUnsafeQuantifiers } from '../../src/codegen/shorthand';

describe('r14 codegen', () => {
  it('P0-1: hasUnsafeQuantifiers scans inside invalid \\k<...> instead of skipping it', () => {
    for (const unsafe of [
      String.raw`\k<x(a+)+>`,
      String.raw`\k<a+a+a+a+>`,
      String.raw`\k<123(a+)+>`,
      String.raw`\k<foo bar(a+)+>`,
      String.raw`(\k<x(a+)+>)`,
    ]) {
      expect(hasUnsafeQuantifiers(unsafe), unsafe).toBe(true);
      expect(() => generateTypeScript(parseModelsYaml(`
models:
  docs:
    fields:
      s:
        type: string
        pattern: ${JSON.stringify(unsafe)}
`)), unsafe).toThrow(YamlModelError);
    }

    // Valid RegExpIdentifierName backreferences remain treated as backreferences.
    expect(hasUnsafeQuantifiers(String.raw`(?<name>a)\k<name>`)).toBe(false);
    expect(hasUnsafeQuantifiers(String.raw`(?<$_id1>a)\k<$_id1>`)).toBe(false);
    expect(hasUnsafeQuantifiers(String.raw`(?<name>a)\k<name>+`)).toBe(true);
    expect(hasUnsafeQuantifiers(String.raw`(?<name>a?)a+a+\k<name>a+a+b`)).toBe(true);
    expect(hasUnsafeQuantifiers(String.raw`\k<not+valid>`)).toBe(false);
  });

  it('P1-1: hasUnsafeQuantifiers preserves internal effectiveCounts for optional/bounded max=1 groups', () => {
    for (const unsafe of [
      '(a+a+a+)?(a+a+a+)?(a+a+a+)?b',
      '(a+a+){0,1}(a+a+){0,1}b',
      '(a+a+a+){0,1}a+a+b',
      'a+a+(?:a+a+)?b',
      '(a+a+|b+)?(a+a+|b+)?',
      '(?:(a+a+a+))?(?:a+)',
    ]) {
      expect(hasUnsafeQuantifiers(unsafe), unsafe).toBe(true);
    }

    for (const safe of [
      '(a+a+a+)?b',
      '(a+a+){0,1}b',
      'a+(?:a+a+)?b',
      '(a)?(a)?(a)?b',
      '(a)?(a)?(a)?(a)?b',
      'foo(?:bar)?(?:bar)?(?:bar)?(?:bar)?',
      'foo(?:bar)?(?:baz)?(?:qux)?(?:quux)?',
      '(?:a+xa+)?(?:a+)',
    ]) {
      expect(hasUnsafeQuantifiers(safe), safe).toBe(false);
    }

    expect(() => generateTypeScript(parseModelsYaml(`
models:
  docs:
    fields:
      s:
        type: string
        pattern: '(a+a+a+)?(a+a+a+)?(a+a+a+)?b'
`))).toThrow(YamlModelError);
    expect(() => generateTypeScript({
      models: {
        docs: {
          name: 'docs',
          fields: {
            s: { kind: 'string', pattern: '(a+a+){0,1}(a+a+){0,1}b' },
          },
        },
      },
    })).toThrow(YamlModelError);
  });

  it('P1-2: FORMAT_RULES.url matches uppercase and mixed-case schemes consistently with FORMAT_CHECKS.url', () => {
    const rules = generateFirestoreRules(parseModelsYaml(`
models:
  links:
    fields:
      website:
        type: string
        format: url
        uppercase: true
`));
    const match = /data\['website'\]\.matches\('([^']+)'\)/.exec(rules);
    expect(match).not.toBeNull();
    const rulePattern = match![1]!.replace(/\\\\/g, '\\');
    const ruleRe = new RegExp(rulePattern);

    for (const valid of [
      'http://example.com',
      'https://example.com/path?a=1#frag',
      'HTTP://EXAMPLE.COM',
      'HTTPS://EXAMPLE.COM/PATH',
      'HtTpS://example.com',
    ]) {
      expect(FORMAT_CHECKS.url.test(valid), `check ${valid}`).toBe(true);
      expect(ruleRe.test(valid), `rule ${valid}`).toBe(true);
    }

    for (const invalid of [
      'ftp://example.com',
      'https://example.com/a b',
      'HTTPS://EXAMPLE.COM/A B',
    ]) {
      expect(FORMAT_CHECKS.url.test(invalid), `check ${invalid}`).toBe(false);
      expect(ruleRe.test(invalid), `rule ${invalid}`).toBe(false);
    }
  });

  it('P1-3: validateRe2Pattern rejects out-of-range octal escapes (\\400-\\777) inside character classes', () => {
    for (const pattern of [
      String.raw`[\400]`,
      String.raw`[\501]`,
      String.raw`[\777]`,
      String.raw`[\4000]`,
      String.raw`[a-\400]`,
    ]) {
      expect(() => generateFirestoreRules({
        models: { m: { name: 'm', fields: { f: { kind: 'string', pattern } } } },
      }), pattern).toThrow(YamlModelError);
    }

    for (const allowed of [
      String.raw`[\1]`,
      String.raw`[\40]`,
      String.raw`[\377]`,
      String.raw`[\40-\377]`,
      String.raw`[\1234]`,
      String.raw`[\378]`,
    ]) {
      expect(() => generateFirestoreRules({
        models: { m: { name: 'm', fields: { f: { kind: 'string', pattern: allowed } } } },
      }), allowed).not.toThrow();
    }
  });

  it('P2-1: isBareModelsCollection narrows format to FORMATS and recognizes non-primitive string defaults', () => {
    const wrappedFormatField = parseModelsYaml(`
models:
  fields:
    fields:
      type: string
      format: string
`);
    expect(wrappedFormatField.models.fields).toMatchObject({
      name: 'fields',
      fields: {
        type: { kind: 'string' },
        format: { kind: 'string' },
      },
    });

    const wrappedDefaultField = parseModelsYaml(`
models:
  fields:
    fields:
      type: string
      default: string
`);
    expect(wrappedDefaultField.models.fields).toMatchObject({
      name: 'fields',
      fields: {
        type: { kind: 'string' },
        default: { kind: 'string' },
      },
    });

    const bareFormat = parseModelsYaml(`
models:
  fields:
    fields:
      type: string
      format: url
`);
    expect(bareFormat.models.models).toMatchObject({
      name: 'models',
      fields: {
        fields: { kind: 'string', format: 'url' },
      },
    });

    const bareDefault = parseModelsYaml(`
models:
  fields:
    fields:
      type: string
      default: "hello world"
`);
    expect(bareDefault.models.models).toMatchObject({
      name: 'models',
      fields: {
        fields: { kind: 'string', default: 'hello world' },
      },
    });

    expect(() => parseModelsYaml(`
models:
  fields:
    fields:
      type: timestamp
      default: now
`)).toThrow(/default "now" does not match type "timestamp"/);
  });
});
