export type JoinPath<A extends string, B extends string> = `${A}/${B}`;

export function splitPath(path: string): string[] {
  return path.split('/').filter(segment => segment.length > 0);
}

export function joinPath(...segments: readonly string[]): string {
  return segments.flatMap(segment => splitPath(segment)).join('/');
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
