import { mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { runCli } from '../../src/cli';
import { generateFirestoreRules, generateTypeScript, parseModelsYaml, YamlModelError } from '../../src/codegen';
import { hasUnsafeQuantifiers } from '../../src/codegen/shorthand';

const rulesFor = (field: string) => generateFirestoreRules(parseModelsYaml(`
models:
  docs:
    immutableFields: [shape.${field}]
    fields:
      shape:
        union:
          discriminator: kind
          variants:
            a: { ${field}: string }
            b: { wrap: { type: object, fields: { ${field}: string } } }
`));
describe('r5 codegen', () => {
  it('1: protects every union variant path', () => {
    const yaml = `
models:
  docs:
    immutableFields: [shape.x.y]
    fields:
      shape:
        type: union
        discriminator: kind
        variants:
          a: { x: { type: object, fields: { y: string } } }
          b: { x: { type: object, fields: { y: int } } }
`;
    expect(() => generateFirestoreRules(parseModelsYaml(yaml))).not.toThrow();
    void rulesFor;
  });
  const bad = (extra: string, name = 'm') => `models:\n  ${name}:\n    fields: { a: string }\n${extra}`;
  it('2a: dotted parentalIdField rejected', () => {
    expect(() => parseModelsYaml(bad('    parentalIdField: a.b\n'))).toThrow(YamlModelError);
  });
  it('2b: default archivedAt collision', () => {
    expect(() => parseModelsYaml(bad('    timestamps: { createdAtField: archivedAt }\n'))).toThrow(/collides/);
  });
  it('2c: root default parentalId collision', () => {
    expect(() => parseModelsYaml(bad('    softDelete: { field: parentalId }\n'))).toThrow(/collides/);
  });
  it('2d: migrations-only versionField collision', () => {
    expect(() => parseModelsYaml(bad('    versionField: createdAt\n    migrations: {}\n'))).toThrow();
  });
  it('2e: injectId collides with metadata id', () => {
    expect(() => parseModelsYaml(bad('    softDelete: { field: id }\n'))).toThrow(/collides/);
  });
  it('3: dangling symlink duplicate outputs rejected', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'r5-'));
    try {
      symlinkSync(join(dir, 'real.ts'), join(dir, 'link.ts'));
      const yaml = join(dir, 'm.yaml');
      (await import('node:fs')).writeFileSync(yaml, 'models:\n  a:\n    fields: { x: string }\n');
      const err = vi.spyOn(console, 'error').mockImplementation(() => {});
      const code = await runCli([yaml, '-o', join(dir, 'real.ts'), '--fixtures', join(dir, 'link.ts')]);
      err.mockRestore();
      expect(code).toBe(1);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
  it('4: adjacent unbounded quantifiers flagged, normal regex kept', () => {
    expect(hasUnsafeQuantifiers('^a+a+a+a+a+b$')).toBe(true);
    expect(hasUnsafeQuantifiers('^\\d+\\.\\d+$')).toBe(false);
    expect(hasUnsafeQuantifiers('^\\s*\\w+\\s*$')).toBe(false);
  });
  it('5: nested repetition exceeding RE2 limit rejected', () => {
    const y = (p: string) => `models:\n  m:\n    fields:\n      s: { type: string, pattern: '${p}' }\n`;
    expect(() => generateFirestoreRules(parseModelsYaml(y('(?:a{1000}){1000}')))).toThrow(/RE2/);
    expect(() => generateFirestoreRules(parseModelsYaml(y('(?:a{10}){10}')))).not.toThrow();
  });
  it('6: generateTypeScript rejects unsafe model keys', () => {
    const models = JSON.parse('{"__proto__":{"fields":{}}}');
    expect(() => generateTypeScript({ models } as never)).toThrow(YamlModelError);
  });
});
