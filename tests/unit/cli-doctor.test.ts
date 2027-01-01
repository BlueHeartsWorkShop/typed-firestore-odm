import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { diagnoseModelsConfig, diagnoseModelsYaml, formatDoctorReport } from '../../src/codegen';
import { runCli } from '../../src/cli';

const CLI = join(process.cwd(), 'dist/cli.mjs');

describe('CLI doctor diagnostics', () => {
  it('reports no issues for a complete healthy config', () => {
    const report = diagnoseModelsYaml(`
autoIndexes: true
models:
  users:
    access:
      read: public
    fields:
      name: string
  posts:
    optimisticLock: true
    derive:
      slug:
        from: title
        op: slug
    access:
      read: public
    fields:
      authorId: ref(users)
      title: string
      slug: string?
      status:
        type: enum
        values: [draft, published]
        default: draft
        transitions:
          draft: [published]
          published: []
`);
    expect(report.ok).toBe(true);
    expect(report.findings).toEqual([]);
    expect(formatDoctorReport(report)).toBe('No issues found.\n');
    expect(JSON.parse(formatDoctorReport(report, { format: 'json' }))).toMatchObject({
      ok: true,
      errors: 0,
      warnings: 0,
      infos: 0,
    });
  });

  it('detects all 7 diagnostic rules across models and subcollections', () => {
    const report = diagnoseModelsConfig({
      models: {
        users: {
          name: 'users',
          fields: {
            name: { kind: 'string' },
            missingRef: { kind: 'ref', target: 'ghosts' },
            nested: {
              kind: 'object',
              fields: {
                items: { kind: 'array', item: { kind: 'ref', target: 'phantoms' } },
              },
            },
            embedding: { kind: 'vector', dimension: 4 },
          },
          indexes: [['embedding']],
          scopes: {
            byNameAndVec: {
              where: { name: '$name' },
              orderBy: [{ field: 'createdAt', direction: 'desc' }],
            },
          },
          transitions: {
            status: { draft: ['live'] },
          },
          derive: {
            slug: { from: 'missingTitle', op: 'slug' },
          },
          subcollections: {
            notes: {
              name: 'notes',
              fields: {
                status: {
                  kind: 'enum',
                  values: ['open', 'closed'],
                  transitions: { open: ['closed'], closed: [] },
                },
              },
            },
          },
        },
      },
    });

    const codes = report.findings.map(f => f.code);
    expect(codes).toContain('missing-security-rules');
    expect(codes).toContain('missing-composite-index');
    expect(codes).toContain('missing-vector-index');
    expect(codes).toContain('unknown-ref-target');
    expect(codes).toContain('transitions-without-optimistic-lock');
    expect(codes).toContain('invalid-transition-field');
    expect(codes).toContain('derive-unknown-source');
    expect(report.ok).toBe(false);
    expect(report.errors).toBe(3); // 2 unknown refs + 1 invalid transition field
    expect(report.warnings).toBeGreaterThanOrEqual(5);

    const text = formatDoctorReport(report);
    expect(text).toContain('[error] unknown-ref-target');
    expect(text).toContain('suggestion:');
    expect(text).toContain('Doctor found');
  });

  it('supports CLI doctor exit codes, --json, and --strict', () => {
    const dir = mkdtempSync(join(tmpdir(), 'tfo-doctor-'));
    try {
      const warnFile = join(dir, 'warn.yaml');
      writeFileSync(warnFile, `
models:
  items:
    fields:
      title: string
`);
      const errFile = join(dir, 'err.yaml');
      writeFileSync(errFile, `
models:
  items:
    access:
      read: public
    fields:
      owner: ref(missing_users)
`);
      expect(runCli(['doctor', warnFile])).toBe(0);
      expect(runCli(['doctor', warnFile, '--strict'])).toBe(1);
      expect(runCli(['doctor', errFile])).toBe(1);
      expect(runCli(['doctor', warnFile, '--json'])).toBe(0);
      expect(runCli(['validate', warnFile, '--strict'])).toBe(1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it.skipIf(!existsSync(CLI))('runs built CLI doctor binary cleanly', () => {
    const out = execFileSync(process.execPath, [CLI, 'doctor', '--help'], { encoding: 'utf8' });
    expect(out).toContain('doctor [input]');
  });

  it('strictly validates composite index field order, sort direction, and arrayConfig', () => {
    const base = (indexes: string) => `
models:
  posts:
    access:
      read: public
    fields:
      role: string
      tags: string[]
      createdAt: timestamp
    indexes:
${indexes}
    scopes:
      byRoleRecent:
        where: { role: $role }
        orderBy: [{ field: createdAt, direction: desc }]
      byTagRecent:
        where: { tags: { arrayContains: $tag } }
        orderBy: [{ field: createdAt, direction: desc }]
`;

    // Exact match passes
    const valid = diagnoseModelsYaml(base(`      - [role asc, createdAt desc]\n      - [tags array, createdAt desc]`));
    expect(valid.findings.filter(f => f.code === 'missing-composite-index')).toEqual([]);

    // Reversed field order fails
    const reversed = diagnoseModelsYaml(base(`      - [createdAt desc, role asc]\n      - [tags array, createdAt desc]`));
    expect(reversed.findings.filter(f => f.code === 'missing-composite-index').map(f => f.path))
      .toEqual(['models.posts.scopes.byRoleRecent']);

    // Wrong sort direction fails
    const wrongDir = diagnoseModelsYaml(base(`      - [role asc, createdAt asc]\n      - [tags array, createdAt desc]`));
    expect(wrongDir.findings.filter(f => f.code === 'missing-composite-index').map(f => f.path))
      .toEqual(['models.posts.scopes.byRoleRecent']);

    // Missing array mode fails
    const missingArray = diagnoseModelsYaml(base(`      - [role asc, createdAt desc]\n      - [tags asc, createdAt desc]`));
    expect(missingArray.findings.filter(f => f.code === 'missing-composite-index').map(f => f.path))
      .toEqual(['models.posts.scopes.byTagRecent']);
  });

  it('validates vectorConfig metadata, invalid dimensions, and pre-filtered nearest scopes', () => {
    // nearest referencing a non-vector field emits error even with autoIndexes: true
    const nonVectorNearest = diagnoseModelsConfig({
      autoIndexes: true,
      models: {
        docs: {
          name: 'docs',
          access: { read: 'public' },
          fields: { title: { kind: 'string' } },
          scopes: {
            similar: {
              nearest: { field: 'title', queryVector: [1, 2], limit: 5, distanceMeasure: 'COSINE' },
            },
          },
        },
      },
    });
    expect(nonVectorNearest.ok).toBe(false);
    expect(nonVectorNearest.findings).toContainEqual(
      expect.objectContaining({ code: 'invalid-vector-config', severity: 'error', path: 'models.docs.scopes.similar' }),
    );

    // Invalid vector dimensions (0, 3000) emit errors
    const badDims = diagnoseModelsConfig({
      autoIndexes: true,
      models: {
        docs: {
          name: 'docs',
          access: { read: 'public' },
          fields: {
            zeroVec: { kind: 'vector', dimension: 0 },
            hugeVec: { kind: 'vector', dimension: 3000 },
          },
        },
      },
    });
    expect(badDims.ok).toBe(false);
    expect(badDims.findings.filter(f => f.code === 'invalid-vector-config').map(f => f.path))
      .toEqual(['models.docs.fields.zeroVec', 'models.docs.fields.hugeVec']);

    // Pre-filtered nearest without autoIndexes warns missing-composite-index
    const prefiltered = diagnoseModelsConfig({
      models: {
        docs: {
          name: 'docs',
          access: { read: 'public' },
          fields: {
            category: { kind: 'string' },
            embedding: { kind: 'vector', dimension: 4 },
          },
          indexes: [['embedding']],
          scopes: {
            similarByCategory: {
              where: { category: '$cat' },
              nearest: { field: 'embedding', queryVector: '$vec', limit: 5, distanceMeasure: 'COSINE' },
            },
          },
        },
      },
    });
    expect(prefiltered.findings).toContainEqual(
      expect.objectContaining({ code: 'missing-composite-index', path: 'models.docs.scopes.similarByCategory' }),
    );
    expect(prefiltered.findings).toContainEqual(
      expect.objectContaining({
        code: 'missing-vector-index',
        path: 'models.docs.fields.embedding',
        message: expect.stringContaining('vectorConfig'),
      }),
    );
  });

  it('includes DoctorOptions.sourceFile in report, JSON, and text output', () => {
    const clean = diagnoseModelsYaml(`
autoIndexes: true
models:
  users:
    access:
      read: public
    fields:
      name: string
`, { sourceFile: 'models/clean.yaml' });
    expect(clean.sourceFile).toBe('models/clean.yaml');
    expect(formatDoctorReport(clean)).toBe('No issues found in models/clean.yaml.\n');
    expect(JSON.parse(formatDoctorReport(clean, { format: 'json' }))).toMatchObject({
      sourceFile: 'models/clean.yaml',
      ok: true,
    });

    const warned = diagnoseModelsYaml(`
models:
  items:
    fields:
      title: string
`, { sourceFile: 'models/warn.yaml' });
    expect(formatDoctorReport(warned)).toMatch(/^Source: models\/warn\.yaml\n/);
  });

  it('validates inequality suffix, queryScope mismatch, and nested vector dimension boundaries', () => {
    const ineqOk = diagnoseModelsConfig({
      models: {
        events: {
          name: 'events',
          access: { read: 'public' },
          fields: {
            kind: { kind: 'string' },
            score: { kind: 'number' },
          },
          indexes: [['kind asc', 'score asc']],
          scopes: {
            highScore: {
              where: { kind: 'a', score: { gte: 10 } },
            },
          },
        },
      },
    });
    expect(ineqOk.findings.filter(f => f.code === 'missing-composite-index')).toEqual([]);

    const groupScopeMismatch = diagnoseModelsConfig({
      models: {
        events: {
          name: 'events',
          access: { read: 'public' },
          fields: {
            kind: { kind: 'string' },
            score: { kind: 'number' },
          },
          indexes: [{ fields: ['kind asc', 'score asc'], queryScope: 'COLLECTION_GROUP' }],
          scopes: {
            highScore: {
              where: { kind: 'a', score: { gte: 10 } },
            },
          },
        },
      },
    });
    expect(groupScopeMismatch.findings.filter(f => f.code === 'missing-composite-index')).toHaveLength(1);

    const eqAndOrderBy = diagnoseModelsConfig({
      models: {
        events: {
          name: 'events',
          access: { read: 'public' },
          fields: {
            kind: { kind: 'string' },
            score: { kind: 'number' },
          },
          indexes: [['kind asc', 'score desc']],
          scopes: {
            sortedKind: {
              where: { kind: 'a' },
              orderBy: [{ field: 'kind', direction: 'asc' }, { field: 'score', direction: 'desc' }],
            },
          },
        },
      },
    });
    expect(eqAndOrderBy.findings.filter(f => f.code === 'missing-composite-index')).toEqual([]);

    const nonOpWhereObj = diagnoseModelsConfig({
      models: {
        events: {
          name: 'events',
          access: { read: 'public' },
          fields: {
            createdAt: { kind: 'date' },
            score: { kind: 'number' },
          },
          scopes: {
            byDateAndScore: {
              where: { createdAt: new Date('2026-01-01') as unknown as string },
              orderBy: [{ field: 'score', direction: 'desc' }],
            },
          },
        },
      },
    });
    expect(nonOpWhereObj.findings.filter(f => f.code === 'missing-composite-index')).toHaveLength(1);

    const nestedVector = diagnoseModelsConfig({
      autoIndexes: true,
      models: {
        docs: {
          name: 'docs',
          access: { read: 'public' },
          fields: {
            meta: {
              kind: 'object',
              fields: {
                vec: { kind: 'vector', dimension: 2048 },
                badVec: { kind: 'vector', dimension: 12.5 },
              },
            },
          },
        },
      },
    });
    expect(nestedVector.findings.filter(f => f.code === 'invalid-vector-config').map(f => f.path))
      .toEqual(['models.docs.fields.meta.badVec']);
  });

  it('does not duplicate invalid-vector-config when nearest references a vector field with invalid dimension', () => {
    const report = diagnoseModelsConfig({
      autoIndexes: true,
      models: {
        docs: {
          name: 'docs',
          access: { read: 'public' },
          fields: {
            embedding: { kind: 'vector', dimension: 0 },
          },
          scopes: {
            similar: {
              nearest: { field: 'embedding', queryVector: '$vec', limit: 5, distanceMeasure: 'COSINE' },
            },
          },
        },
      },
    });
    expect(report.ok).toBe(false);
    expect(report.findings.filter(f => f.code === 'invalid-vector-config').map(f => f.path))
      .toEqual(['models.docs.fields.embedding']);
  });
});
