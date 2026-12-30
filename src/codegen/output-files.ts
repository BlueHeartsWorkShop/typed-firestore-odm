import { lstatSync, readFileSync, readlinkSync, realpathSync, statSync } from 'node:fs';
import { isAbsolute, parse, sep } from 'node:path';

export function readIfExists(file: string): string | undefined {
  try {
    return readFileSync(file, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
}

function fileIdentity(file: string): string | undefined {
  try {
    const stat = statSync(file, { bigint: true });
    return stat.ino === 0n ? undefined : `${stat.dev}:${stat.ino}`;
  } catch {
    return undefined;
  }
}

const CASE_INSENSITIVE_FS = process.platform === 'darwin' || process.platform === 'win32';

function splitRawPath(file: string): { root: string; segments: string[] } {
  const normalized = process.platform === 'win32' ? file.replace(/\//g, sep) : file;
  const { root } = parse(normalized);
  const segments = normalized.slice(root.length).split(sep).filter(Boolean);
  return { root, segments };
}

export function resolveSymlinks(file: string): string {
  const MAX_HOPS = 40;
  const initial = isAbsolute(file) ? file : `${process.cwd()}${sep}${file}`;
  let { root, segments: pending } = splitRawPath(initial);
  let resolved: string[] = [];
  let hops = 0;

  // Walk left-to-right so `link/..` expands `link` before applying `..`.
  while (pending.length > 0) {
    const segment = pending.shift()!;
    if (segment === '.') continue;
    if (segment === '..') {
      resolved.pop();
      continue;
    }
    const candidate = `${root}${resolved.join(sep)}${resolved.length > 0 ? sep : ''}${segment}`;
    let target: string | undefined;
    try {
      if (lstatSync(candidate).isSymbolicLink()) {
        target = readlinkSync(candidate);
      }
    } catch {
      // Missing path or unreadable entry: keep segment lexically and continue.
    }
    if (target !== undefined) {
      if (++hops > MAX_HOPS) {
        throw new Error(`too many symbolic links while resolving ${file}`);
      }
      const targetParts = splitRawPath(target);
      if (targetParts.root !== '') {
        root = targetParts.root;
        resolved = [];
      }
      pending = [...targetParts.segments, ...pending];
      continue;
    }
    resolved.push(segment);
  }

  return `${root}${resolved.join(sep)}`;
}

export function resolveExistingPath(file: string): string {
  const expanded = resolveSymlinks(file);
  try {
    return realpathSync(expanded);
  } catch {
    return expanded;
  }
}

function canonicalPath(file: string): string {
  let normalized = resolveExistingPath(file);
  if (process.platform === 'darwin') normalized = normalized.normalize('NFC');
  return CASE_INSENSITIVE_FS ? normalized.toLowerCase() : normalized;
}

export function assertDistinctOutputs(inputs: readonly string[], outputs: readonly (string | undefined)[]): void {
  const inputPaths = new Set(inputs.map(canonicalPath));
  const inputIds = new Set(inputs.map(fileIdentity).filter((x): x is string => x !== undefined));
  const paths = new Set<string>();
  const identities = new Set<string>();
  for (const file of outputs) {
    if (file === undefined) continue;
    const path = canonicalPath(file);
    const id = fileIdentity(file);
    if (inputPaths.has(path) || (id !== undefined && inputIds.has(id))) {
      throw new Error(`${file} would overwrite the input file`);
    }
    if (paths.has(path) || (id !== undefined && identities.has(id))) {
      throw new Error(`output paths must differ: ${file}`);
    }
    paths.add(path);
    if (id !== undefined) identities.add(id);
  }
}
