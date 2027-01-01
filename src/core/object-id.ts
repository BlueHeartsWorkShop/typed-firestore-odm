const objectIdMap = new WeakMap<object, number>();
let nextObjectId = 1;

export function getObjectId(obj: object): number {
  let id = objectIdMap.get(obj);
  if (id === undefined) {
    id = nextObjectId++;
    objectIdMap.set(obj, id);
  }
  return id;
}
