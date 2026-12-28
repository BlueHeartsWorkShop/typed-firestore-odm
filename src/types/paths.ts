export type JoinPath<A extends string, B extends string> = `${A}/${B}`;

export function splitPath(path: string): string[] {
  return path.split('/').filter(segment => segment.length > 0);
}

export function joinPath(...segments: readonly string[]): string {
  return segments.flatMap(segment => splitPath(segment)).join('/');
}

const RESERVED_SEGMENT = /^__.*__$/;

export function isValidPathSegment(segment: string): boolean {
  return segment.length > 0 &&
    !segment.includes('/') &&
    !segment.includes('\0') &&
    segment !== '.' &&
    segment !== '..' &&
    !RESERVED_SEGMENT.test(segment);
}

export function assertPathSegment(value: string, label: string): void {
  if (!isValidPathSegment(value)) {
    throw new TypeError(
      `${label} must be a valid single Firestore path segment (non-empty, no "/" or "\\0", not "." or "..", and not matching /^__.*__$/)`,
    );
  }
}

export function assertCollectionPath(path: string): string {
  const segments = splitPath(path);
  for (const segment of segments) {
    assertPathSegment(segment, 'Collection path segment');
  }
  if (segments.length % 2 === 0) {
    throw new TypeError(`Invalid Firestore collection path "${path}": expected an odd number of non-empty segments`);
  }
  return segments.join('/');
}

export function getDocumentParentId(documentPath: string): string | undefined {
  let end = documentPath.length;
  let start: number;
  // Walk past the document ID and its collection name, ignoring empty segments.
  for (let segment = 0; segment < 3; segment++) {
    while (end > 0 && documentPath[end - 1] === '/') end--;
    if (end === 0) return undefined;
    start = documentPath.lastIndexOf('/', end - 1) + 1;
    if (segment === 2) {
      let parentCollectionEnd = start;
      while (parentCollectionEnd > 0 && documentPath[parentCollectionEnd - 1] === '/') parentCollectionEnd--;
      return parentCollectionEnd === 0 ? undefined : documentPath.slice(start, end);
    }
    end = start;
  }
  return undefined;
}

export function getDocumentIdFromPath(docPath: string): string {
  const segments = splitPath(docPath);
  return segments.length >= 2 && segments.length % 2 === 0
    ? segments[segments.length - 1] ?? ''
    : '';
}

export function getCollectionNameFromPath(path: string): string {
  const segments = splitPath(path);
  if (segments.length === 0) {
    return '';
  }
  return segments[segments.length % 2 === 0 ? segments.length - 2 : segments.length - 1] ?? '';
}

export function getParentDocumentId(collectionPath: string): string | undefined {
  const segments = splitPath(collectionPath);
  if (segments.length < 2) {
    return undefined;
  }

  for (let index = segments.length - 2; index >= 1; index -= 2) {
    return segments[index];
  }
  return undefined;
}

export function getParentCollectionPath(docPath: string): string {
  const segments = splitPath(docPath);
  if (segments.length < 2) {
    return '';
  }
  return segments.slice(0, -1).join('/');
}
