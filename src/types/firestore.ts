import type { DotUpdateData } from './field-paths';

export * from './firestore-values';

export type UpdateData<T extends object> = DotUpdateData<T>;
