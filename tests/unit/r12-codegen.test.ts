import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { runCli } from '../../src/cli';
import {
  generateFirestoreRules,
  parseModelsYaml,
  YamlModelError,
} from '../../src/codegen';
import { FORMAT_CHECKS, hasUnsafeQuantifiers } from '../../src/codegen/shorthand';

describe('r12 codegen', () => {
  it('P1-1: canonicalPath and modelsImportPath expand symlinks left-to-right before collapsing ".."', () => {
    const dir = mkdtempSync(join(tmpdir(), 'r12-symlink-dotdot-'));
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    try {
      const realDir = join(dir, 'real');
      const realSub = join(realDir, 'sub');
      const cDir = join(dir, 'c');
      mkdirSync(realSub, { recursive: true });
      mkdirSync(cDir, { recursive: true });
      symlinkSync(realSub, join(cDir, 'link'));

      const yamlContent = 'models:\n  users:\n    fields: { name: string }\n';
      const realYaml = join(realDir, 'models.yaml');
      writeFileSync(realYaml, yamlContent);

      // c/link/../models.yaml resolves to real/models.yaml, NOT c/models.yaml.
      // Use raw string concat because path.join() collapses `link/..` lexically before CLI runs.
      const viaLinkDotDotYaml = `${cDir}/link/../models.yaml`;
      const overwriteCode = runCli(['generate', realYaml, '--out', viaLinkDotDotYaml]);
      expect(overwriteCode).toBe(1);
      expect(err).toHaveBeenCalledWith(expect.stringMatching(/would overwrite the input file/));
      expect(readFileSync(realYaml, 'utf8')).toBe(yamlContent);

      // Duplicate output check: real/out.ts vs c/link/../out.ts must collide.
      err.mockClear();
      const dupCode = runCli([
        'generate', realYaml,
        '--out', join(realDir, 'out.ts'),
        '--indexes', `${cDir}/link/../out.ts`,
      ]);
      expect(dupCode).toBe(1);
      expect(err).toHaveBeenCalledWith(expect.stringMatching(/output paths must differ/));

      // Distinct outputs: c/out.ts vs c/link/../out.ts (= real/out.ts) must succeed.
      err.mockClear();
      const distinctCode = runCli([
        'generate', realYaml,
        '--out', join(cDir, 'out.ts'),
        '--rules', `${cDir}/link/../firestore.rules`,
      ]);
      expect(distinctCode).toBe(0);
      expect(readFileSync(join(cDir, 'out.ts'), 'utf8')).toContain('usersModel');
      expect(readFileSync(join(realDir, 'firestore.rules'), 'utf8')).toContain("rules_version = '2'");

      // modelsImportPath: out=c/link/../models.gen.ts (= real/models.gen.ts) + fixtures=real/fixtures.ts => ./models.gen
      const fixturesPath = join(realDir, 'fixtures.ts');
      const fixtureCode = runCli([
        'generate', realYaml,
        '--out', `${cDir}/link/../models.gen.ts`,
        '--fixtures', fixturesPath,
      ]);
      expect(fixtureCode).toBe(0);
      expect(readFileSync(fixturesPath, 'utf8')).toContain("from './models.gen'");

      // modelsImportPath when fixtures traverses link/..
      const fixturesViaLink = `${cDir}/link/../fixtures-via-link.ts`;
      const fixtureViaLinkCode = runCli([
        'generate', realYaml,
        '--out', join(realDir, 'models2.gen.ts'),
        '--fixtures', fixturesViaLink,
      ]);
      expect(fixtureViaLinkCode).toBe(0);
      expect(readFileSync(join(realDir, 'fixtures-via-link.ts'), 'utf8')).toContain("from './models2.gen'");

      // Symlink loop fails cleanly with exit 1 instead of hanging.
      const loopA = join(dir, 'loop-a');
      const loopB = join(dir, 'loop-b');
      symlinkSync(loopB, loopA);
      symlinkSync(loopA, loopB);
      err.mockClear();
      const loopCode = runCli(['generate', realYaml, '--out', join(loopA, 'out.ts')]);
      expect(loopCode).toBe(1);
      expect(err).toHaveBeenCalledWith(expect.stringMatching(/too many symbolic links/));
    } finally {
      err.mockRestore();
      log.mockRestore();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('P1-2: isBareModelsCollection treats fields.scopes and fields.subcollections with string type as field spec maps', () => {
    for (const key of ['scopes', 'subcollections'] as const) {
      const barePrimitive = parseModelsYaml(`
models:
  fields:
    ${key}:
      type: string
`);
      expect(barePrimitive.models.models, key).toMatchObject({
        name: 'models',
        fields: {
          [key]: { kind: 'string' },
        },
      });

      const bareInt = parseModelsYaml(`
models:
  fields:
    ${key}:
      type: int
`);
      expect(bareInt.models.models, `${key} int`).toMatchObject({
        name: 'models',
        fields: {
          [key]: { kind: 'int' },
        },
      });

      const bareFormatted = parseModelsYaml(`
models:
  fields:
    ${key}:
      type: string
      format: email
`);
      expect(bareFormatted.models.models, `${key} format`).toMatchObject({
        name: 'models',
        fields: {
          [key]: { kind: 'string', format: 'email' },
        },
      });
    }

    // Wrapped models named `fields` with real scopes / subcollections / field named `type` stay wrapped.
    const wrappedScopes = parseModelsYaml(`
models:
  fields:
    scopes:
      active:
        where:
          active: true
`);
    expect(wrappedScopes.models.fields).toMatchObject({
      name: 'fields',
      scopes: { active: { where: { active: true } } },
    });

    const wrappedSubs = parseModelsYaml(`
models:
  fields:
    subcollections:
      posts:
        fields:
          title: string
`);
    expect(wrappedSubs.models.fields?.subcollections?.posts).toMatchObject({
      name: 'posts',
      fields: { title: { kind: 'string' } },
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

  it('P1-3: hasUnsafeQuantifiers only resets runs on fixed atoms disjoint from active counts', () => {
    for (const unsafe of [
      'a+a+a+aa+b',
      'a+a+a+a{1}a+b',
      'a+a+aa+a+b',
      'a+a+a+(?:a)a+b',
      'a+a+a+(?:aa+)b',
      'a+a+a+(?:a|b)a+b',
      'a+a+a+([a-z])a+b',
      'a+a+a+((?:a))a+b',
    ]) {
      expect(hasUnsafeQuantifiers(unsafe), unsafe).toBe(true);
    }

    for (const safe of [
      'a+a+a+ba+a+a+b',
      'a+a+a+(?:b)a+a+a+b',
      'a+a+a+(?:b|c)a+a+a+b',
      'a+a+a+([b-z])a+a+a+b',
      'a+a+a+((?:b))a+a+a+b',
    ]) {
      expect(hasUnsafeQuantifiers(safe), safe).toBe(false);
    }

    expect(() => parseModelsYaml(`
models:
  docs:
    fields:
      code:
        type: string
        pattern: 'a+a+a+aa+b'
        default: 'aaaab'
`)).toThrow(/unsafe nested quantifiers/);
  });

  it('P2-1: FORMAT_RULES enforces strict email, url, and uuid checks aligned with FORMAT_CHECKS', () => {
    const rules = generateFirestoreRules(parseModelsYaml(`
models:
  users:
    fields:
      email: string(email)
      website: string(url)
      token: string(uuid)
`));
    const extract = (field: string): RegExp => {
      const m = new RegExp(`data\\['${field}'\\]\\.matches\\('([^']+)'\\)`).exec(rules);
      if (!m) throw new Error(`missing matches() rule for ${field}`);
      return new RegExp(m[1]!.replace(/\\\\/g, '\\'));
    };

    const emailRule = extract('email');
    for (const ok of ['user.name+1@sub.example.com', 'a@b.co']) {
      expect(emailRule.test(ok), `email ok: ${ok}`).toBe(true);
      expect(FORMAT_CHECKS.email.test(ok), `FORMAT_CHECKS.email ok: ${ok}`).toBe(true);
    }
    for (const bad of ['a@.com', '.a@b.co', 'a@b..co', 'a@b.c', 'a<b>@c.com', 'a@b.12']) {
      expect(emailRule.test(bad), `email bad: ${bad}`).toBe(false);
      expect(FORMAT_CHECKS.email.test(bad), `FORMAT_CHECKS.email bad: ${bad}`).toBe(false);
    }

    const urlRule = extract('website');
    for (const ok of ['https://example.com', 'http://sub.example.com:8080/path?x=1#h']) {
      expect(urlRule.test(ok), `url ok: ${ok}`).toBe(true);
      expect(FORMAT_CHECKS.url.test(ok), `FORMAT_CHECKS.url ok: ${ok}`).toBe(true);
    }
    for (const bad of ['https://', 'http://.', 'https://foo', 'https:///bar', 'https://example.com/a b']) {
      expect(urlRule.test(bad), `url bad: ${bad}`).toBe(false);
    }

    const uuidRule = extract('token');
    for (const ok of ['123e4567-e89b-12d3-a456-426614174000', '0191A2B3-C4D5-7E6F-89AB-0123456789AB']) {
      expect(uuidRule.test(ok), `uuid ok: ${ok}`).toBe(true);
      expect(FORMAT_CHECKS.uuid.test(ok), `FORMAT_CHECKS.uuid ok: ${ok}`).toBe(true);
    }
    for (const bad of [
      '123e4567-e89b-02d3-a456-426614174000',
      '123e4567-e89b-92d3-a456-426614174000',
      '123e4567-e89b-12d3-0456-426614174000',
      '123e4567-e89b-12d3-c456-426614174000',
      'not-a-uuid',
    ]) {
      expect(uuidRule.test(bad), `uuid bad: ${bad}`).toBe(false);
      expect(FORMAT_CHECKS.uuid.test(bad), `FORMAT_CHECKS.uuid bad: ${bad}`).toBe(false);
    }
  });

  it('P2-2: parser rejects fractional string/array bounds with no integer length', () => {
    for (const yaml of [
      'm: { fields: { s: { type: string, min: 1.2, max: 1.8 } } }',
      'm: { fields: { s: { type: string, min: 0.1, max: 0.9 } } }',
      'm: { fields: { a: { type: array, item: string, min: 2.1, max: 2.9 } } }',
      'm: { fields: { a: { type: array, item: string, min: 0.5, max: 0.8 } } }',
    ]) {
      expect(() => parseModelsYaml(yaml), yaml).toThrow(YamlModelError);
    }

    expect(() => parseModelsYaml('m: { fields: { s: { type: string, min: 1.5, max: 2.5 } } }')).not.toThrow();
    expect(() => parseModelsYaml('m: { fields: { s: { type: string, min: 0, max: 0.9 } } }')).not.toThrow();
    expect(() => parseModelsYaml('m: { fields: { a: { type: array, item: string, min: 1.5, max: 2.5 } } }')).not.toThrow();
    expect(() => parseModelsYaml('m: { fields: { n: { type: number, min: 1.2, max: 1.8 } } }')).not.toThrow();
  });

  it('P2-3: hasUnsafeQuantifiers rejects quantified backreferences', () => {
    for (const bad of [
      String.raw`(a)\1+`,
      String.raw`(a)\1*`,
      String.raw`(a)\1{2}`,
      String.raw`(a)\1{1,3}`,
      String.raw`(a)\1{2,}`,
      String.raw`(a+)\1+?`,
      String.raw`(?<x>a)\k<x>+`,
      String.raw`(?<x>a)\k<x>{2}`,
      String.raw`(a)(\1)+`,
      String.raw`(a)(?:\1){2}`,
    ]) {
      expect(hasUnsafeQuantifiers(bad), bad).toBe(true);
    }

    for (const ok of [
      String.raw`(a)\1`,
      String.raw`(a)\1?`,
      String.raw`\\1+`,
      String.raw`[\1+]+`,
    ]) {
      expect(hasUnsafeQuantifiers(ok), ok).toBe(false);
    }
  });
});
