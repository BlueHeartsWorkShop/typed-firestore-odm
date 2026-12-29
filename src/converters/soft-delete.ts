import { isSafeTopLevelFieldName } from '../types/plain-object';

export type SoftDeleteConfig = boolean | { readonly enabled?: boolean; readonly field?: string };

export function softDeleteField(config: SoftDeleteConfig | undefined): string | undefined {
  if (config !== null && typeof config === 'object') {
    const field = config.field;
    if (field !== undefined && !isSafeTopLevelFieldName(field)) {
      throw new RangeError('softDelete.field must be a non-empty string without dots or reserved names');
    }
    return config.enabled === false ? undefined : field ?? 'deletedAt';
  }
  return config === true ? 'deletedAt' : undefined;
}
