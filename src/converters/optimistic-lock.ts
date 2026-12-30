import { isSafeTopLevelFieldName } from '../types/plain-object';

export type OptimisticLockConfig =
  | boolean
  | {
      readonly enabled?: boolean | undefined;
      readonly field?: string | undefined;
    };

export const DEFAULT_OPTIMISTIC_LOCK_FIELD = '_rev';

export function optimisticLockField(config: OptimisticLockConfig | undefined): string | undefined {
  if (config === undefined || config === false) return undefined;
  if (config === true) return DEFAULT_OPTIMISTIC_LOCK_FIELD;
  if (config.enabled === false) return undefined;
  const field = config.field ?? DEFAULT_OPTIMISTIC_LOCK_FIELD;
  if (!isSafeTopLevelFieldName(field)) {
    throw new RangeError(`Invalid optimisticLock field name "${field}"`);
  }
  return field;
}
