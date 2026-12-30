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
});
