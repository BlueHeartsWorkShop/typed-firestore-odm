import { describe, expect, it } from 'vitest';
import {
  generateRulesFromYaml,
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
});
