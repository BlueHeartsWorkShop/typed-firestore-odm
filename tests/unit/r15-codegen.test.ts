import { describe, expect, it } from 'vitest';
import {
  generateFirestoreRules,
  generateTypeScript,
  parseModelsYaml,
  YamlModelError,
} from '../../src/codegen';
import { hasUnsafeQuantifiers } from '../../src/codegen/shorthand';

const rulesFor = (pattern: string): void => {
  generateFirestoreRules({
    models: {
      docs: {
        name: 'docs',
        fields: {
          s: { kind: 'string', pattern },
        },
      },
    },
  });
};

describe('r15 codegen', () => {
  it('P0-1: hasUnsafeQuantifiers decodes RegExpUnicodeEscapeSequence in named backreferences \\k<...>', () => {
    for (const unsafe of [
      String.raw`(?<\u0061>a+)\k<\u0061>{2}`,
      String.raw`(?<\u{61}>a+)\k<\u{61}>{2}`,
      String.raw`(?<\u{00061}>a+)\k<\u{00061}>+`,
      String.raw`(?<\u0061>)a+a+a+\k<\u0061>a+a+a+b`,
      String.raw`(?<\u{61}>)a+a+\k<\u{61}>a+a+b`,
      String.raw`(?<\uD835\uDC00>a+)\k<\uD835\uDC00>{2}`,
      String.raw`(?<a1>a+)\k<a\u0031>+`,
      String.raw`(?<a_>a+)\k<a\u200C\u200D>+`,
      // Invalid identifier names must continue to be scanned internally.
      String.raw`\k<x(a+)+>`,
      String.raw`\k<\u0061(a+)+>`,
      String.raw`\k<\u0031(a+)+>`,
      String.raw`\k<\u{110000}(a+)+>`,
      String.raw`\k<\uD800(a+)+>`,
    ]) {
      expect(hasUnsafeQuantifiers(unsafe), unsafe).toBe(true);
    }

    expect(() => generateTypeScript(parseModelsYaml(`
models:
  docs:
    fields:
      s:
        type: string
        pattern: ${JSON.stringify(String.raw`(?<\u0061>a+)\k<\u0061>{2}`)}
`))).toThrow(YamlModelError);

    // Valid unquantified Unicode-escaped named backreferences remain allowed.
    for (const safe of [
      String.raw`(?<\u0061>a)\k<\u0061>`,
      String.raw`(?<\u{61}>a)\k<\u{61}>`,
      String.raw`(?<a1>a)\k<a\u0031>`,
      String.raw`(?<\uD835\uDC00>a)\k<\uD835\uDC00>`,
    ]) {
      expect(hasUnsafeQuantifiers(safe), safe).toBe(false);
    }
  });

  it('P1-1/P2-2: hasUnsafeQuantifiers avoids false positives for literal and leading-separator optional groups', () => {
    for (const safe of [
      '^(?:foo-)?(?:bar-)?(?:baz-)?(?:qux-)?$',
      '^(?:a)?(?:a)?(?:a)?(?:a)?$',
      '^\\d{1,3}(?:-\\d{1,3})?(?:-\\d{1,3})?(?:-\\d{1,3})?$',
      '^\\d{1,3}(?:\\.\\d{1,3}){0,1}(?:\\.\\d{1,3}){0,1}(?:\\.\\d{1,3}){0,1}$',
      '^[a-z]+(?:-[a-z]+)?(?:-[a-z]+)?(?:-[a-z]+)?$',
      '^(?:foo-)?(?:bar-)?(?:baz-)?(?:qux-)?\\d+$',
      '^\\d{1,3}(?:-\\d{1,3}|_\\d{1,3})?(?:-\\d{1,3}|_\\d{1,3})?(?:-\\d{1,3}|_\\d{1,3})?$',
      'a+a+(?:xa+a+)?b',
      'a+a+xa+a+',
    ]) {
      expect(hasUnsafeQuantifiers(safe), safe).toBe(false);
    }

    for (const unsafe of [
      '(a+a+a+)?(a+a+a+)?(a+a+a+)?b',
      '(a+a+){0,1}(a+a+){0,1}b',
      '(a+a+a+){0,1}a+a+b',
      'a+a+(?:a+a+)?b',
      // Leading separator must NOT reset parent runs (skipping the optional group connects left and right).
      'a+a+(?:xa+a+)?a+a+b',
      'a+(?:xa+a+)?(?:xa+a+)?a+a+b',
      // Mixed alternation where one branch lacks a leading separator.
      'a+a+(?:xa+|a+)?a+a+b',
      // Non-disjoint leading separator.
      '^[a-z]+(?:a[a-z]+)?(?:a[a-z]+)?(?:a[a-z]+)?$',
      // P2-2: markReset must preserve pre-separator counts in maxCounts.
      'a+a+(?:a+a+x)?',
      'a+a+(?:a+a+x|b+)?',
      // Nested variable quantifier inside optional groups.
      '((?:a)+)?((?:a)+)?((?:a)+)?((?:a)+)?',
    ]) {
      expect(hasUnsafeQuantifiers(unsafe), unsafe).toBe(true);
    }
  });

  it('P1-2: validateRe2Pattern only allows explicit escapes, \\0, [\\1-\\377], and ASCII punctuation', () => {
    for (const invalid of [
      String.raw`\ `,
      String.raw`\é`,
      `\\\t`,
      `\\\n`,
      String.raw`\한`,
      String.raw`[\ ]`,
      String.raw`[\é]`,
      `[\\\t]`,
      String.raw`\a`,
      String.raw`\e`,
      String.raw`\g`,
      String.raw`\k`,
    ]) {
      expect(() => rulesFor(invalid), JSON.stringify(invalid)).toThrow(YamlModelError);
    }

    for (const valid of [
      String.raw`\d\D\w\W\s\S\b\B\n\r\t\f\v\x41\0`,
      String.raw`[\d\D\w\W\s\S\n\r\t\f\v\x41\0\1\377]`,
      String.raw`\!\"\#\$\%\&\'\(\)\*\+\,\-\.\/\:\;\<\=\>\?\@\[\\\]\^\_` + '\\`\\{\\|\\}\\~',
      String.raw`[\^\-\]\\]`,
    ]) {
      expect(() => rulesFor(valid), valid).not.toThrow();
    }
  });

  it('P2-1: isBareModelsCollection treats primitive pattern values as wrapper model fields', () => {
    const wrapped = parseModelsYaml(`
models:
  fields:
    fields:
      type: string
      pattern: string
`);
    expect(wrapped.models.fields).toMatchObject({
      name: 'fields',
      fields: {
        type: { kind: 'string' },
        pattern: { kind: 'string' },
      },
    });

    const bare = parseModelsYaml(`
models:
  fields:
    fields:
      type: string
      pattern: '^[a-z]+$'
`);
    expect(bare.models.models).toMatchObject({
      name: 'models',
      fields: {
        fields: { kind: 'string', pattern: '^[a-z]+$' },
      },
    });
  });
});
