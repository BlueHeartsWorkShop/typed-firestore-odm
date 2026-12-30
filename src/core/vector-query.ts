import { QueryConstraintError } from './errors';
import type { VectorQuerySpec } from '../adapters/types';

const VECTOR_DISTANCE_MEASURES: ReadonlySet<unknown> = new Set(['EUCLIDEAN', 'COSINE', 'DOT_PRODUCT']);
const MAX_VECTOR_QUERY_LIMIT = 1000;

function safeString(value: unknown): string {
  try {
    return String(value);
  } catch {
    return '[Unstringifiable value]';
  }
}

export function validateVectorQuerySpec(spec: VectorQuerySpec): void {
  const fail = (message: string): never => {
    throw new QueryConstraintError(message, { operation: 'findNearest' });
  };
  const { vectorField, queryVector, limit, distanceMeasure, distanceResultField, distanceThreshold } = spec;

  if (typeof vectorField !== 'string' || vectorField.trim() === '') {
    fail('Vector query requires a non-empty vectorField');
  }
  if (vectorField.split('.').includes('')) {
    fail(`Vector query vectorField must not contain empty path segments (got ${vectorField})`);
  }
  if (distanceResultField !== undefined && (typeof distanceResultField !== 'string' ||
    distanceResultField !== distanceResultField.trim() || distanceResultField.split('.').includes(''))) {
    fail(`Invalid vector distanceResultField: ${safeString(distanceResultField)}`);
  }
  // Array.from turns holes into undefined so that sparse vectors are rejected.
  if (!Array.isArray(queryVector) || queryVector.length === 0 || !Array.from(queryVector).every(n => Number.isFinite(n))) {
    fail('Vector query requires queryVector to be a non-empty array of finite numbers');
  }
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_VECTOR_QUERY_LIMIT) {
    fail(`Vector query limit must be an integer between 1 and ${MAX_VECTOR_QUERY_LIMIT} (got ${safeString(limit)})`);
  }
  if (!VECTOR_DISTANCE_MEASURES.has(distanceMeasure)) {
    fail(`Invalid vector distanceMeasure: ${safeString(distanceMeasure)}`);
  }
  if (distanceThreshold !== undefined && !Number.isFinite(distanceThreshold)) {
    fail(`Vector query distanceThreshold must be a finite number (got ${safeString(distanceThreshold)})`);
  }
}
