import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  YamlModelError,
  generateFixtures,
  generateFirestoreRules,
  generateFromYaml,
  loadModels,
  loadModelsFromDir,
  loadModelsFromFile,
  loadOdmConfig,
  parseModelsYaml,
} from '../../src/codegen';

const wrap = (fields: string, extra = ''): string =>
  `models:\n  posts:\n    fields:\n${fields}\n${extra}\n  users:\n    fields:\n      name: string\n    subcollections:\n      posts:\n        fields:\n          title: string\nschema: zod\n`;

describe('ref fields', () => {
  it('parses shorthand and object syntax', () => {
    const yaml = wrap(
      [
        '      a: ref(users)',
        '      b: ref(users)?',
        '      c: ref(users.posts)',
        '      d: ref(users) | null',
        '      e: { type: ref, target: users, optional: true, nullable: true }',
      ].join('\n'),
    );
    const { models } = parseModelsYaml(yaml);
    const f = models.posts!.fields;
    expect(f.a).toEqual({ kind: 'ref', target: 'users' });
    expect(f.b).toEqual({ kind: 'ref', target: 'users', optional: true });
    expect(f.c).toEqual({ kind: 'ref', target: 'users.posts' });
    expect(f.d).toEqual({ kind: 'ref', target: 'users', nullable: true });
    expect(f.e).toEqual({ kind: 'ref', target: 'users', optional: true, nullable: true });
  });

  it('rejects invalid targets', () => {
    expect(() => parseModelsYaml(wrap('      a: ref(a/b)'))).toThrow(YamlModelError);
    expect(() => parseModelsYaml(wrap('      a: ref()'))).toThrow(YamlModelError);
    expect(() => parseModelsYaml(wrap('      a: ref(users..x)'))).toThrow(YamlModelError);
    expect(() => parseModelsYaml(wrap('      a: ref(__proto__)'))).toThrow(YamlModelError);
    expect(() => parseModelsYaml(wrap('      a: { type: ref }'))).toThrow(YamlModelError);
  });

  it('generates schemas, rules and fixtures', () => {
    const yaml = wrap('      owner: ref(users)\n      maybe: ref(users.posts)?');
    expect(generateFromYaml(yaml)).toContain('owner: z.string().min(1)');
    expect(generateFromYaml(yaml.replace('schema: zod', 'schema: valibot'))).toContain(
      'owner: v.pipe(v.string(), v.minLength(1))',
    );
    const config = parseModelsYaml(yaml);
    expect(generateFirestoreRules(config)).toContain('is string');
    const fixtures = generateFixtures(config);
    expect(fixtures).toContain("'users-1'");
    expect(fixtures).toContain("'posts-1'");
  });
});

describe('parameterized scopes', () => {
  const scoped = (scope: string): string =>
    `models:\n  users:\n    fields:\n      role: string\n      age: int\n    scopes:\n${scope}\n`;

  it('auto-collects params', () => {
    const { models } = parseModelsYaml(
      scoped('      byRole:\n        where: { role: $role, age: { gt: $min } }\n        limit: $n'),
    );
    expect(models.users!.scopes!.byRole).toMatchObject({ params: ['role', 'min', 'n'], limit: '$n' });
  });

  it('honors explicit params and rejects undeclared ones', () => {
    const ok = parseModelsYaml(scoped('      s:\n        params: [role, extra]\n        where: { role: $role }'));
    expect(ok.models.users!.scopes!.s!.params).toEqual(['role', 'extra']);
    expect(() =>
      parseModelsYaml(scoped('      s:\n        params: [other]\n        where: { role: $role }')),
    ).toThrow(YamlModelError);
  });

  it('leaves static scopes unchanged', () => {
    const { models } = parseModelsYaml(scoped('      admins:\n        where: { role: admin }'));
    expect(models.users!.scopes!.admins).toEqual({ where: { role: 'admin' } });
  });

  it('emits typed functions', () => {
    const out = generateFromYaml(
      `schema: zod\n${scoped('      byRole:\n        where: { role: $role }\n        limit: $n\n      admins:\n        where: { role: admin }')}`.replace(
        /^schema: zod\nmodels:/,
        'schema: zod\nmodels:',
      ),
    );
    expect(out).toContain('byRole: (q, params: { readonly role: unknown; readonly n: unknown }) => q.apply({');
    expect(out).toContain('where: { role: params.role as never }');
    expect(out).toContain('limit: Number(params.n)');
    expect(out).toContain('admins: (q) => q.apply({ where: { role: "admin" } })'.replace(/"/g, "'"));
  });
});

describe('hooks and transforms', () => {
  const model = (extra: string): string => `models:\n  users:\n    fields:\n      name: string\n${extra}\n`;

  it('normalizes strings and arrays', () => {
    const { models } = parseModelsYaml(
      model('    hooks:\n      beforeCreate: audit\n      afterSet: [a.b, c-d]\n    transforms:\n      read: toDto'),
    );
    expect(models.users!.hooks).toEqual({ beforeCreate: ['audit'], afterSet: ['a.b', 'c-d'] });
    expect(models.users!.transforms).toEqual({ read: ['toDto'] });
  });

  it('rejects bad names', () => {
    expect(() => parseModelsYaml(model('    hooks:\n      beforeFoo: x'))).toThrow(YamlModelError);
    expect(() => parseModelsYaml(model('    hooks:\n      beforeCreate: __proto__'))).toThrow(YamlModelError);
    expect(() => parseModelsYaml(model('    hooks:\n      beforeCreate: "a b"'))).toThrow(YamlModelError);
    expect(() => parseModelsYaml(model('    hooks:\n      beforeCreate: []'))).toThrow(YamlModelError);
    expect(() => parseModelsYaml(model('    transforms:\n      bogus: x'))).toThrow(YamlModelError);
  });
});

describe('seeds', () => {
  it('parses root and model level seeds with subcollections', () => {
    const yaml = [
      'models:',
      '  users:',
      '    fields: { name: string }',
      '    seeds:',
      '      - { id: u1, data: { name: A } }',
      '  posts:',
      '    fields: { title: string }',
      'seeds:',
      '  posts:',
      '    - data: { title: T }',
      '      subcollections:',
      '        comments:',
      '          - { id: c1, data: { text: hi } }',
    ].join('\n');
    const config = parseModelsYaml(yaml);
    expect(config.models.users!.seeds).toEqual([{ id: 'u1', data: { name: 'A' } }]);
    expect(config.seeds!.posts![0]!.subcollections!.comments![0]!.id).toBe('c1');
  });

  it('rejects unknown models and bad entries', () => {
    const base = 'models:\n  users:\n    fields: { name: string }\n';
    expect(() => parseModelsYaml(`${base}seeds:\n  nope:\n    - data: {}\n`)).toThrow(/unknown model/);
    expect(() => parseModelsYaml(`${base}seeds:\n  users:\n    - { id: a/b, data: {} }\n`)).toThrow(YamlModelError);
    expect(() => parseModelsYaml(`${base}seeds:\n  users:\n    - { id: "", data: {} }\n`)).toThrow(YamlModelError);
    expect(() => parseModelsYaml(`${base}seeds:\n  users:\n    - { data: [] }\n`)).toThrow(YamlModelError);
    expect(() => parseModelsYaml(`${base}seeds:\n  users:\n    - data: { constructor: 1 }\n`)).toThrow(YamlModelError);
  });
});

describe('loader', () => {
  const tmp = (): string => mkdtempSync(join(tmpdir(), 'odm-yaml-'));
  const write = (dir: string, name: string, text: string): string => {
    const file = join(dir, name);
    writeFileSync(file, text);
    return file;
  };

  it('merges includes with shared types', () => {
    const dir = tmp();
    write(dir, 'types.yaml', 'types:\n  Money: { type: object, fields: { amount: int } }\n');
    write(dir, 'users.yaml', 'models:\n  users:\n    fields: { balance: Money }\n');
    const entry = write(dir, 'main.yaml', 'schema: valibot\ninclude: [types.yaml, users.yaml]\nmodels:\n  posts:\n    fields: { title: string }\nseeds:\n  posts:\n    - data: { title: x }\n');
    const { config, files } = loadModelsFromFile(entry);
    expect(Object.keys(config.models).sort()).toEqual(['posts', 'users']);
    expect(config.models.users!.fields.balance!.kind).toBe('object');
    expect(config.schema).toBe('valibot');
    expect(config.seeds!.posts).toHaveLength(1);
    expect(files).toHaveLength(3);
  });

  it('rejects cycles and duplicates', () => {
    const dir = tmp();
    write(dir, 'a.yaml', 'include: b.yaml\nmodels:\n  a:\n    fields: { x: string }\n');
    write(dir, 'b.yaml', 'include: a.yaml\nmodels:\n  b:\n    fields: { x: string }\n');
    expect(() => loadModelsFromFile(join(dir, 'a.yaml'))).toThrow(/circular include/);
    write(dir, 'c.yaml', 'include: d.yaml\nmodels:\n  same:\n    fields: { x: string }\n');
    write(dir, 'd.yaml', 'models:\n  same:\n    fields: { x: string }\n');
    expect(() => loadModelsFromFile(join(dir, 'c.yaml'))).toThrow(/duplicate model/);
    write(dir, 'e.yaml', 'types:\n  T: string\nmodels:\n  e:\n    fields: { x: T }\ninclude: f.yaml\n');
    write(dir, 'f.yaml', 'types:\n  T: int\n');
    expect(() => loadModelsFromFile(join(dir, 'e.yaml'))).toThrow(/duplicate type/);
  });

  it('parseModelsYaml points include users to the loader', () => {
    expect(() => parseModelsYaml('include: x.yaml\nmodels:\n  a:\n    fields: { x: string }\n')).toThrow(/loadModelsFromFile/);
  });

  it('loads directories, skipping odm.config', () => {
    const dir = tmp();
    mkdirSync(join(dir, 'models'));
    const m = join(dir, 'models');
    write(m, 'b.yml', 'models:\n  b:\n    fields: { x: string }\n');
    write(m, 'a.yaml', 'a:\n  fields: { x: string }\n');
    write(m, 'odm.config.yaml', 'schema: .\n');
    const { config, files } = loadModelsFromDir(m);
    expect(Object.keys(config.models)).toEqual(['a', 'b']);
    expect(files).toHaveLength(2);
    expect(loadModels(m).files).toHaveLength(2);
    expect(() => loadModelsFromDir(dir)).toThrow(/no YAML files/);
  });

  it('loads odm.config.yaml', () => {
    const dir = tmp();
    write(dir, 'odm.config.yaml', 'schema: models\nout: gen/out.ts\nschemaLibrary: valibot\nimportExtension: .js\n');
    const loaded = loadOdmConfig(dir)!;
    expect(loaded.config.schema).toBe(join(dir, 'models'));
    expect(loaded.config.schemaLibrary).toBe('valibot');
    expect(loaded.config.importExtension).toBe('.js');
    expect(loadOdmConfig(tmp())).toBeUndefined();
    write(dir, 'bad.yaml', 'schema: x\nwat: 1\n');
    expect(() => loadOdmConfig(join(dir, 'bad.yaml'))).toThrow(YamlModelError);
    write(dir, 'bad2.yaml', 'out: x\n');
    expect(() => loadOdmConfig(join(dir, 'bad2.yaml'))).toThrow(YamlModelError);
  });
});

describe('P1 audit fixes', () => {
  it('loadModelsFromDir ignores dotfiles and dangling symlinks', () => {
    const dir = mkdtempSync(join(tmpdir(), 'odm-dang-'));
    writeFileSync(join(dir, 'a.yaml'), 'users:\n  fields:\n    name: string\n');
    symlinkSync(join(dir, 'missing.yaml'), join(dir, 'broken.yaml'));
    symlinkSync(join(dir, 'missing.yaml'), join(dir, '.#a.yaml'));
    writeFileSync(join(dir, '.hidden.yaml'), 'not: [valid');
    expect(() => loadModelsFromDir(dir)).not.toThrow();
    expect(Object.keys(loadModelsFromDir(dir).config.models)).toEqual(['users']);
  });

  it('validates ref targets', () => {
    expect(() => parseModelsYaml(wrap('      a: ref(nonexistent)'))).toThrow(/unknown ref target "nonexistent"/);
    expect(() => parseModelsYaml(wrap('      a: ref(users.nonexistent)'))).toThrow(YamlModelError);
    try {
      parseModelsYaml(wrap('      a: ref(nonexistent)'));
    } catch (e) {
      expect((e as YamlModelError).message).toContain('posts.fields.a');
    }
    expect(() => parseModelsYaml(wrap('      a: ref(users)\n      b: ref(users.posts)'))).not.toThrow();
    const named = `models:\n  u:\n    name: users\n    fields:\n      n: string\n    subcollections:\n      p:\n        name: posts\n        fields:\n          t: string\n  x:\n    fields:\n      a: ref(users.posts)\n      b: ref(u.p)\n      c: ref(zzz)[]\nschema: zod\n`;
    expect(() => parseModelsYaml(named)).toThrow(/zzz/);
    expect(() => parseModelsYaml(named.replace('ref(zzz)[]', 'ref(u)[]'))).not.toThrow();
  });

  it('rejects $__proto__ scope params', () => {
    const yaml = 'models:\n  users:\n    fields:\n      n: string\n    scopes:\n      s:\n        where:\n          n: [==, $__proto__]\n        params: [__proto__]\nschema: zod\n';
    expect(() => parseModelsYaml(yaml)).toThrow(YamlModelError);
  });
});
