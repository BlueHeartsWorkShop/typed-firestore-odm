import { describe, expect, it } from 'vitest';
import {
  generateRulesFromYaml,
  generateRulesTests,
  generateRulesTestsFromYaml,
  parseModelsYaml,
  YamlModelError,
} from '../../src/codegen';

describe('declarative access control and rules test generation', () => {
  const sampleYaml = `
roles:
  admin: "request.auth != null && request.auth.token.role == 'admin'"
  editor: "request.auth != null && request.auth.token.role in ['admin', 'editor']"
models:
  posts:
    optimisticLock: true
    fields:
      title: string
      authorId: string
      status:
        type: enum
        values: [draft, published]
        default: draft
        transitions:
          draft: [published]
          published: []
    access:
      read: public
      create: [authenticated, owner(authorId)]
      update: [owner(authorId), role(editor)]
      delete: role(admin)
`;

  it('compiles roles, access policies, optimisticLock, and transitions into firestore.rules', () => {
    const rules = generateRulesFromYaml(sampleYaml);
    expect(rules).toContain('function isRole_admin()');
    expect(rules).toContain('function isRole_editor()');
    expect(rules).toContain('allow read: if true;');
    expect(rules).toContain("'authorId' in request.resource.data && request.resource.data['authorId'] == request.auth.uid");
    expect(rules).toContain("'authorId' in resource.data && resource.data['authorId'] == request.auth.uid");
    expect(rules).toContain('isRole_editor()');
    expect(rules).toContain('allow delete: if isRole_admin();');
    expect(rules).toContain("'_rev' in data && data['_rev'] == 1");
    expect(rules).toContain("after['_rev'] == before['_rev'] + 1");
    expect(rules).toContain("before['status'] == 'draft' && after['status'] in ['published']");
    expect(rules).toContain("'status' in before && 'status' in after");
  });

  it('rejects unknown roles and conflicting access/rules stages', () => {
    expect(() => parseModelsYaml(`
models:
  posts:
    fields: { title: string }
    access: { read: role(missing) }
`)).toThrow(YamlModelError);

    expect(() => parseModelsYaml(`
models:
  posts:
    fields: { title: string }
    rules: { read: "true" }
    access: { read: public }
`)).toThrow(YamlModelError);
  });

  it('generates @firebase/rules-unit-testing Vitest scaffolds', () => {
    const testCode = generateRulesTestsFromYaml(sampleYaml, { rulesPath: './firestore.rules' });
    expect(testCode).toContain("import { assertFails, assertSucceeds, initializeTestEnvironment } from '@firebase/rules-unit-testing'");
    expect(testCode).toContain("allows unauthenticated read");
    expect(testCode).toContain("denies unauthenticated create");
    expect(testCode).toContain("denies unauthenticated delete");
  });

  it('covers default-deny, none policy, raw rules, immutableFields, and subcollections in rules test generation', () => {
    const complexYaml = `
models:
  secrets:
    fields:
      value: string
  locked:
    immutableFields: [createdBy]
    fields:
      createdBy: string
      title: string
    access:
      read: none
      write: none
    subcollections:
      auditLogs:
        fields:
          action: string
        rules:
          read: "request.auth != null"
          create: "request.auth != null"
          update: "false"
          delete: "false"
`;
    const code = generateRulesTestsFromYaml(complexYaml, { sourceFile: 'models.yaml', rulesPath: './custom.rules' });
    expect(code).toContain('// Source: models.yaml');
    expect(code).toContain('readFileSync("./custom.rules"');
    // default-deny model
    expect(code).toContain('describe("secrets"');
    expect(code).toContain('await assertFails(db.doc("secrets/doc1").get());');
    expect(code).toContain('await assertFails(db.doc("secrets/doc1").set({}));');
    expect(code).toContain("denies unauthenticated write");
    // none policy + immutableFields
    expect(code).toContain('describe("locked"');
    expect(code).toContain('await assertFails(db.doc("locked/doc1").get());');
    expect(code).toContain('await assertFails(db.doc("locked/doc1").set({}));');
    expect(code).toContain('await assertFails(db.doc("locked/doc1").update({}));');
    expect(code).toContain('await assertFails(db.doc("locked/doc1").delete());');
    expect(code).toContain("denies unauthenticated read");
    expect(code).toContain("denies unauthenticated create");
    expect(code).toContain("denies unauthenticated update");
    expect(code).toContain("denies unauthenticated delete");
    expect(code).toContain("Immutable fields enforced in rules: createdBy");
    expect(code).toContain("it.todo('rejects updates that modify immutable fields')");
    // subcollection with raw rules
    expect(code).toContain('describe("auditLogs (under locked/doc1)"');
    expect(code).toContain('"locked/doc1/auditLogs/doc1"');

    // mixed access array with whitespace and owner/authenticated/public tokens
    const mixedYaml = `
roles:
  mod: "request.auth != null && request.auth.token.mod == true"
models:
  notes:
    fields: { ownerId: string }
    access:
      read: [" public ", "role(mod)"]
      create: " owner "
      update: " authenticated "
      delete: " none "
`;
    const mixedCode = generateRulesTestsFromYaml(mixedYaml);
    expect(mixedCode).toContain('allows unauthenticated read');
    expect(mixedCode).toContain('assertSucceeds(db.doc("notes/doc1").get())');
    expect(mixedCode).toContain('denies unauthenticated create');
    expect(mixedCode).toContain('denies unauthenticated update');
    expect(mixedCode).toContain('denies unauthenticated delete');
  });

  it('covers individual protected read tokens, none policy variants, and write fallback', () => {
    const yaml1 = `
roles:
  admin: "request.auth != null && request.auth.token.role == 'admin'"
models:
  m1: { fields: { a: string }, access: { read: authenticated } }
  m2: { fields: { a: string }, access: { read: owner } }
  m3: { fields: { a: string }, access: { read: owner(authorId) } }
  m4: { fields: { a: string }, access: { read: role(admin) } }
  m5: { fields: { a: string }, access: { read: ["none"] } }
  m6: { fields: { a: string }, access: { read: " none " } }
  m7: { fields: { a: string }, access: { write: authenticated } }
  m8: { fields: { a: string }, rules: { write: "request.auth != null" } }
`;
    const code = generateRulesTestsFromYaml(yaml1);
    for (const m of ['m1', 'm2', 'm3', 'm4', 'm5', 'm6']) {
      expect(code).toContain(`describe("${m}"`);
      expect(code).toContain(`db.doc("${m}/doc1").get()`);
    }
    for (const m of ['m7', 'm8']) {
      expect(code).toContain(`db.doc("${m}/doc1").set({})`);
      expect(code).toContain(`db.doc("${m}/doc1").update({})`);
      expect(code).toContain(`db.doc("${m}/doc1").delete()`);
    }
  });

  it('handles fully public access without write denies', () => {
    const yaml = `
models:
  publicModel:
    fields: { title: string }
    access:
      read: public
      create: public
      update: public
      delete: public
`;
    const code = generateRulesTestsFromYaml(yaml);
    expect(code).toContain('allows unauthenticated read');
    expect(code).not.toContain('denies unauthenticated create');
    expect(code).not.toContain('denies unauthenticated update');
    expect(code).not.toContain('denies unauthenticated delete');
  });

  it('handles individual operation access rules (create, update, delete)', () => {
    const yaml = `
roles:
  admin: "request.auth != null"
models:
  items:
    fields:
      authorId: string
    access:
      create: role(admin)
      update: owner(authorId)
      delete: owner
`;
    const code = generateRulesTestsFromYaml(yaml);
    expect(code).toContain('denies unauthenticated create');
    expect(code).toContain('denies unauthenticated update');
    expect(code).toContain('denies unauthenticated delete');
  });

  it('handles immutableFields formatting, multiple fields, newline replacement, sourceFile normalization, and default options', () => {
    // Empty immutableFields
    const configEmpty = parseModelsYaml(`
models:
  t1:
    fields: { name: string }
    immutableFields: []
`);
    const codeEmpty = generateRulesTests(configEmpty);
    expect(codeEmpty).not.toContain('Immutable fields');
    expect(codeEmpty).not.toContain('it.todo');

    // Multiple immutable fields with newlines / unicode line separators
    const configMulti = parseModelsYaml(`
models:
  t2:
    fields: { createdBy: string, tenantId: string }
    access: { read: authenticated }
    immutableFields: [createdBy, tenantId]
`);
    const codeMulti = generateRulesTests(configMulti, {
      sourceFile: '  my   source.yaml   ',
    });
    expect(codeMulti).toContain('// Source:  my source.yaml ');
    expect(codeMulti).toContain('Immutable fields enforced in rules: createdBy, tenantId');
    expect(codeMulti).toContain('readFileSync("./firestore.rules"');

    // Direct call with newlines in immutableFields
    const codeDirect = generateRulesTests({
      models: {
        t3: {
          name: 't3',
          fields: { x: { kind: 'string' } },
          access: { read: 'authenticated' },
          immutableFields: ['field1\r\nfield2\u2028field3'],
        },
      },
    });
    expect(codeDirect).toContain('field1 field2 field3');
    expect(codeDirect).not.toContain('// Source:');
  });

  it('verifies standard boilerplate assertions and configuration', () => {
    const code = generateRulesTestsFromYaml('models: { x: { fields: { name: string } } }');
    expect(code).toContain([
      '/* eslint-disable */',
      '// Auto-generated by @blueheartsworkshop/typed-firestore-odm codegen. Do not edit manually.',
      `import { readFileSync } from 'node:fs';`,
      `import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';`,
      `import { assertFails, assertSucceeds, initializeTestEnvironment } from '@firebase/rules-unit-testing';`,
      `import type { RulesTestEnvironment } from '@firebase/rules-unit-testing';`,
      '',
      `let testEnv: RulesTestEnvironment;`,
      '',
      `describe('Firestore Security Rules', () => {`,
      `  beforeAll(async () => {`,
      `    testEnv = await initializeTestEnvironment({`,
      `      projectId: 'rules-test-project',`,
      `      firestore: { rules: readFileSync("./firestore.rules", 'utf8') },`,
      `    });`,
      `  });`,
      '',
      `  beforeEach(async () => {`,
      `    await testEnv.clearFirestore();`,
      `  });`,
      '',
      `  afterAll(async () => {`,
      `    await testEnv.cleanup();`,
      `  });`,
      '',
      `  describe("x", () => {`,
      `    it('denies unauthenticated read', async () => {`,
      `      const db = testEnv.unauthenticatedContext().firestore();`,
      `      await assertFails(db.doc("x/doc1").get());`,
      `    });`,
      `    it('denies unauthenticated write', async () => {`,
      `      const db = testEnv.unauthenticatedContext().firestore();`,
      `      await assertFails(db.doc("x/doc1").set({}));`,
      `    });`,
      `  });`,
      '',
      `});`,
      '',
    ].join('\n'));
  });

  it('distinguishes some vs every in access policy arrays and read-only models', () => {
    const code = generateRulesTestsFromYaml(`
roles:
  admin: "request.auth != null"
models:
  readOnlyProtected:
    fields: { a: string }
    access: { read: authenticated }
  rawReadOnly:
    fields: { a: string }
    rules: { read: "request.auth != null" }
  mixedSomeEvery:
    fields: { authorId: string }
    access:
      read: [" public ", "role(admin)"]
      create: ["owner(authorId)", "public"]
      update: ["authenticated", "public"]
      delete: ["none", "public"]
`);
    expect(code).toContain('describe("readOnlyProtected"');
    expect(code).not.toContain('db.doc("readOnlyProtected/doc1").set({})');
    expect(code).not.toContain('db.doc("readOnlyProtected/doc1").update({})');
    expect(code).not.toContain('db.doc("readOnlyProtected/doc1").delete()');
    expect(code).toContain('db.doc("rawReadOnly/doc1").get()');
    expect(code).not.toContain('db.doc("rawReadOnly/doc1").set({})');
    expect(code).toContain('assertSucceeds(db.doc("mixedSomeEvery/doc1").get())');
    expect(code).toContain('db.doc("mixedSomeEvery/doc1").set({})');
    expect(code).toContain('db.doc("mixedSomeEvery/doc1").update({})');
    expect(code).toContain('db.doc("mixedSomeEvery/doc1").delete()');
  });
});
