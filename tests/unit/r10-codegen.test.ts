import { describe, expect, it } from 'vitest';
import {
  generateFirestoreRules,
  generateFixturesFromYaml,
  generateTypeScript,
  parseModelsYaml,
  YamlModelError,
} from '../../src/codegen';
import { normalizeDefaultValue } from '../../src/codegen/generator';
import { parseIndexField } from '../../src/codegen/parser';
import { hasUnsafeQuantifiers } from '../../src/codegen/shorthand';

const rulesFor = (pattern: string): string =>
  generateFirestoreRules(parseModelsYaml(`
models:
  docs:
    fields:
      x: { type: string, pattern: ${JSON.stringify(pattern)} }
`));

describe('r10 codegen', () => {
  it('P1-1: collectFieldSchemas rejects ambiguous literal dotted key vs immutable/ignored nested field in either order', () => {
    const literalFirst = `
models:
  docs:
    fields:
      'a.b': { type: string, validateOnUpdate: true }
      a:
        type: object
        fields:
          b: { type: string, immutable: true }
`;
    const nestedFirst = `
models:
  docs:
    fields:
      a:
        type: object
        fields:
          b: { type: string, immutable: true }
      'a.b': { type: string, validateOnUpdate: true }
`;
    expect(() => generateTypeScript(parseModelsYaml(literalFirst))).toThrow(YamlModelError);
    expect(() => generateTypeScript(parseModelsYaml(literalFirst))).toThrow(/ambiguous excluded path "a\.b"/);
    expect(() => generateTypeScript(parseModelsYaml(nestedFirst))).toThrow(YamlModelError);
    expect(() => generateTypeScript(parseModelsYaml(nestedFirst))).toThrow(/ambiguous excluded path "a\.b"/);

    const ignoreLiteralFirst = `
models:
  docs:
    fields:
      'a.b': { type: string, validateOnUpdate: true }
      a:
        type: object
        fields:
          b: { type: string, ignoreOnUpdate: true }
`;
    const ignoreNestedFirst = `
models:
  docs:
    fields:
      a:
        type: object
        fields:
          b: { type: string, ignoreOnUpdate: true }
      'a.b': { type: string, validateOnUpdate: true }
`;
    expect(() => generateTypeScript(parseModelsYaml(ignoreLiteralFirst))).toThrow(/ambiguous excluded path "a\.b"/);
    expect(() => generateTypeScript(parseModelsYaml(ignoreNestedFirst))).toThrow(/ambiguous excluded path "a\.b"/);
  });

  it('P1-2: isBareModelsCollection recognizes softDelete maps and object fields named "fields" without breaking wrapped models', () => {
    const bareSoftDelete = parseModelsYaml(`
models:
  softDelete:
    enabled: true
`);
    expect(bareSoftDelete.models.models).toMatchObject({
      name: 'models',
      softDelete: { enabled: true },
    });

    const bareSoftDeleteWithField = parseModelsYaml(`
models:
  softDelete:
    enabled: true
    field: removedAt
`);
    expect(bareSoftDeleteWithField.models.models).toMatchObject({
      name: 'models',
      softDelete: { enabled: true, field: 'removedAt' },
    });

    const wrappedSoftDelete = parseModelsYaml(`
models:
  softDelete:
    fields:
      at: timestamp
`);
    expect(wrappedSoftDelete.models.softDelete).toMatchObject({
      name: 'softDelete',
      fields: { at: { kind: 'timestamp' } },
    });

    const bareObjectNamedFields = parseModelsYaml(`
models:
  fields:
    fields:
      type: object
      fields:
        a: string
`);
    expect(bareObjectNamedFields.models.models).toMatchObject({
      name: 'models',
      fields: {
        fields: {
          kind: 'object',
          fields: { a: { kind: 'string' } },
        },
      },
    });

    const bareWithModifiersNamedFields = parseModelsYaml(`
models:
  fields:
    fields:
      type: string
      optional: true
`);
    expect(bareWithModifiersNamedFields.models.models).toMatchObject({
      name: 'models',
      fields: {
        fields: { kind: 'string', optional: true },
      },
    });

    const bareEnumNamedFields = parseModelsYaml(`
models:
  fields:
    fields:
      type: enum
      values: [a, b]
`);
    expect(bareEnumNamedFields.models.models).toMatchObject({
      name: 'models',
      fields: {
        fields: { kind: 'enum', values: ['a', 'b'] },
      },
    });

    const bareArrayNamedFields = parseModelsYaml(`
models:
  fields:
    fields:
      type: array
      item: string
`);
    expect(bareArrayNamedFields.models.models).toMatchObject({
      name: 'models',
      fields: {
        fields: { kind: 'array', item: { kind: 'string' } },
      },
    });

    const wrappedFields = parseModelsYaml(`
models:
  fields:
    fields:
      type: string
`);
    expect(wrappedFields.models.fields).toMatchObject({
      name: 'fields',
      fields: { type: { kind: 'string' } },
    });
  });

  it('P1-3/P2-1: normalizeDefaultValue aligns Zod, Valibot, and Fixtures defaults', () => {
    const yaml = `
models:
  docs:
    fields:
      code:
        type: string
        trim: true
        uppercase: true
        default: '  abc  '
      tags:
        type: array
        item:
          type: string
          trim: true
          lowercase: true
        default: ['  FOO  ', '  Bar ']
      repeated:
        type: array
        min: 2
        item:
          type: string
          trim: true
          uppercase: true
          default: '  hi  '
      meta:
        type: record
        value:
          type: string
          trim: true
          lowercase: true
        default:
          k: '  VAL  '
      nested:
        type: object
        fields:
          slug:
            type: string
            trim: true
            lowercase: true
        default:
          slug: '  Hello  '
      payload:
        type: union
        discriminator: kind
        variants:
          a:
            name:
              type: string
              trim: true
              uppercase: true
        default:
          kind: a
          name: '  test  '
`;
    const parsed = parseModelsYaml(yaml);
    expect(normalizeDefaultValue(parsed.models.docs!.fields.code!, '  abc  ')).toBe('ABC');

    const zodCode = generateTypeScript(parsed, { schema: 'zod' });
    const valibotCode = generateTypeScript(parsed, { schema: 'valibot' });
    const fixturesCode = generateFixturesFromYaml(yaml);

    for (const [label, output] of [
      ['zod', zodCode],
      ['valibot', valibotCode],
      ['fixtures', fixturesCode],
    ] as const) {
      expect(output, label).toContain("'ABC'");
      expect(output, label).not.toContain("'  abc  '");
      expect(output, label).toContain("['foo', 'bar']");
      expect(output, label).not.toContain("'  FOO  '");
      expect(output, label).toContain("'HI'");
      expect(output, label).not.toContain("'  hi  '");
      expect(output, label).toContain("{ k: 'val' }");
      expect(output, label).not.toContain("'  VAL  '");
      expect(output, label).toContain("{ slug: 'hello' }");
      expect(output, label).not.toContain("'  Hello  '");
      expect(output, label).toContain("{ kind: 'a', name: 'TEST' }");
      expect(output, label).not.toContain("'  test  '");
    }
  });

  it('P2-4: validateRe2Pattern excludes zero-width ^ and $ anchors from atom count', () => {
    expect(() => rulesFor('^a{1000}$')).not.toThrow();
    expect(() => rulesFor('^a{500}b{500}$')).not.toThrow();
    expect(() => rulesFor('^a{1001}$')).toThrow(/RE2 limit of 1000/);
    expect(() => rulesFor('^a{500}b{501}$')).toThrow(/RE2 limit of 1000/);
    expect(() => rulesFor('\\^{1000}a')).toThrow(/RE2 limit of 1000/);
    expect(() => rulesFor('\\${1000}a')).toThrow(/RE2 limit of 1000/);
  });

  it('P2-5: validates index field paths, rejects empty scope orderBy array, and rejects unsatisfiable int bounds', () => {
    for (const bad of ['a/b', '.a', 'a.', 'a..b', '__proto__', 'a.__proto__', 'constructor', 'prototype', 'a\0b']) {
      expect(() => parseIndexField(bad, 'indexes.0.0'), bad).toThrow(YamlModelError);
    }
    expect(parseIndexField('__name__ desc', 'indexes.0.0')).toEqual({ fieldPath: '__name__', order: 'DESCENDING' });
    expect(parseIndexField('a.b.c asc', 'indexes.0.0')).toEqual({ fieldPath: 'a.b.c', order: 'ASCENDING' });
    expect(parseIndexField('tags array', 'indexes.0.0')).toEqual({ fieldPath: 'tags', arrayConfig: 'CONTAINS' });

    expect(() => parseModelsYaml(`
models:
  docs:
    scopes:
      recent:
        orderBy: []
`)).toThrow(YamlModelError);

    expect(() => parseModelsYaml(`
models:
  docs:
    fields:
      n: { type: int, min: 1.5, max: 1.7 }
`)).toThrow(/no integer in the specified bounds/);

    expect(() => parseModelsYaml(`
models:
  docs:
    fields:
      n: { type: int, min: 1.5, max: 2.5 }
`)).not.toThrow();

    expect(() => parseModelsYaml(`
models:
  docs:
    fields:
      x: { type: number, min: 1.5, max: 1.7 }
`)).not.toThrow();
  });

  it('P2-6: hasUnsafeQuantifiers guards quantified lookarounds and preserves separator logic', () => {
    expect(hasUnsafeQuantifiers('(?=a+)+')).toBe(true);
    expect(hasUnsafeQuantifiers('(?<=a+){2}')).toBe(true);
    expect(hasUnsafeQuantifiers('(?=a|aa)+')).toBe(true);
    expect(hasUnsafeQuantifiers('(?=a+){0,1}')).toBe(false);
    expect(hasUnsafeQuantifiers('a+a+(?=b)a+a+x')).toBe(true);
    expect(hasUnsafeQuantifiers('^([a-z]+)([0-9]+)([a-z]+)([0-9]+)$')).toBe(false);
    expect(hasUnsafeQuantifiers('^(?:a{0}b)+(?:c+)$')).toBe(false);
    expect(hasUnsafeQuantifiers('a+a+(b){0}a+a+x')).toBe(true);
  });
});
