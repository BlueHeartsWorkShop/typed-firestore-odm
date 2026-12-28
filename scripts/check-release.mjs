#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const errors = [];

// Exact-case lookup, so a case mismatch also fails on case-insensitive filesystems.
function hasFile(path) {
  let current = root;
  for (const segment of path.split('/')) {
    if (!existsSync(current) || !readdirSync(current).includes(segment)) return false;
    current = join(current, segment);
  }
  return true;
}

const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));

// 1. The newest released heading in each changelog must match package.json.
for (const file of ['CHANGELOG.md', 'CHANGELOG.ko.md']) {
  if (!hasFile(file)) continue; // reported by the pair check below
  const headings = readFileSync(join(root, file), 'utf8').matchAll(/^## \[([^\]]+)\]/gm);
  const latest = [...headings].map(match => match[1]).find(version => version !== 'Unreleased');
  if (latest !== pkg.version) {
    errors.push(`${file}: latest release heading is ${latest ? `## [${latest}]` : 'missing'}, expected ## [${pkg.version}]`);
  }
}

// 2. Bilingual document pairs.
const documents = [
  'README',
  'CHANGELOG',
  ...[
    'architecture',
    'api',
    'converters',
    'adapters',
    'schemas-and-migrations',
    'queries-and-performance',
    'transactions-and-errors',
    'testing',
    'releasing',
    'yaml-codegen',
    'comparison',
    'recipes',
    'playground',
  ].map(name => `docs/${name}`),
];
for (const document of documents) {
  for (const file of [`${document}.md`, `${document}.ko.md`]) {
    if (!hasFile(file)) errors.push(`Missing document: ${file}`);
  }
}

// 3. Export targets must live in dist/, and exist once it has been built.
const hasDist = existsSync(join(root, 'dist'));
function checkTarget(label, target) {
  if (typeof target === 'string') {
    const path = target.replace(/^\.\//, '');
    if (!path.startsWith('dist/')) errors.push(`package.json ${label}: ${target} is not under dist/`);
    else if (hasDist && !hasFile(path)) errors.push(`package.json ${label}: ${target} does not exist`);
    return;
  }
  if (target === null || typeof target !== 'object') {
    errors.push(`package.json ${label}: invalid target`);
    return;
  }
  for (const [key, value] of Object.entries(target)) checkTarget(`${label} > ${key}`, value);
}
if (!pkg.exports) errors.push('package.json: missing "exports"');
else checkTarget('exports', pkg.exports);
for (const field of ['main', 'module', 'types']) {
  if (pkg[field] !== undefined) checkTarget(field, pkg[field]);
}

if (errors.length > 0) {
  console.error(`Release check failed (${errors.length}):\n${errors.map(error => `  - ${error}`).join('\n')}`);
  process.exit(1);
}
console.log(`Release check passed for ${pkg.name}@${pkg.version}${hasDist ? '' : ' (dist/ not built; export files not verified)'}.`);
