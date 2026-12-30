import { parseIndexField, parseModelsYaml } from './parser';
import type { FieldSpec, IndexQueryScope, IndexSpec, ModelSpec, ModelsConfig } from './types';

export type DoctorSeverity = 'error' | 'warning' | 'info';

export interface DoctorFinding {
  readonly code: string;
  readonly severity: DoctorSeverity;
  readonly path: string;
  readonly message: string;
  readonly suggestion?: string;
}

export interface DoctorReport {
  readonly findings: readonly DoctorFinding[];
  readonly errors: number;
  readonly warnings: number;
  readonly infos: number;
  readonly ok: boolean;
  readonly sourceFile?: string;
}

export interface DoctorOptions {
  readonly sourceFile?: string;
}

function isOptimisticLockEnabled(lock: ModelSpec['optimisticLock']): boolean {
  if (lock === true) return true;
  if (lock && typeof lock === 'object') return lock.enabled !== false;
  return false;
}

interface ParsedIndexField {
  readonly fieldPath: string;
  readonly mode: 'asc' | 'desc' | 'array';
}

interface ParsedIndex {
  readonly queryScope: IndexQueryScope;
  readonly fields: readonly ParsedIndexField[];
}

function parseIndexSpec(spec: IndexSpec, path: string): ParsedIndex {
  const isObj = !Array.isArray(spec);
  const raw = isObj ? (spec as { fields: readonly string[] }).fields : spec;
  const queryScope: IndexQueryScope = isObj ? ((spec as { queryScope?: IndexQueryScope }).queryScope ?? 'COLLECTION') : 'COLLECTION';
  const fields = raw.map((entry, idx) => {
    const parsed = parseIndexField(entry, `${path}.fields.${idx}`);
    const mode: 'asc' | 'desc' | 'array' =
      parsed.arrayConfig === 'CONTAINS'
        ? 'array'
        : parsed.order === 'DESCENDING'
          ? 'desc'
          : 'asc';
    return { fieldPath: parsed.fieldPath, mode };
  });
  return { queryScope, fields };
}

function findVectorFieldSpec(fields: Readonly<Record<string, FieldSpec>>, fieldPath: string): FieldSpec | undefined {
  const segments = fieldPath.split('.');
  let current: FieldSpec | undefined = fields[segments[0]!];
  for (let i = 1; i < segments.length; i++) {
    if (!current) return undefined;
    if (current.kind === 'object') {
      current = current.fields[segments[i]!];
    } else {
      return undefined;
    }
  }
  return current;
}

function isValidVectorDimension(dim: number): boolean {
  return Number.isInteger(dim) && dim > 0 && dim <= 2048;
}

function collectKnownTargets(
  models: Readonly<Record<string, ModelSpec>>,
  keyPrefix: string,
  namePrefix: string,
  targets: Set<string>,
): void {
  for (const [key, model] of Object.entries(models)) {
    const keyPath = keyPrefix ? `${keyPrefix}.${key}` : key;
    const namePath = namePrefix ? `${namePrefix}.${model.name}` : model.name;
    targets.add(key);
    targets.add(model.name);
    targets.add(keyPath);
    targets.add(namePath);
    if (model.subcollections) {
      collectKnownTargets(model.subcollections, keyPath, namePath, targets);
    }
  }
}

function collectRefTargets(
  field: FieldSpec,
  fieldPath: string,
  out: Array<{ path: string; target: string }>,
): void {
  if (field.kind === 'ref') {
    out.push({ path: fieldPath, target: field.target });
    return;
  }
  if (field.kind === 'array') {
    collectRefTargets(field.item, `${fieldPath}[]`, out);
    return;
  }
  if (field.kind === 'record') {
    collectRefTargets(field.value, `${fieldPath}.*`, out);
    return;
  }
  if (field.kind === 'object') {
    for (const [k, v] of Object.entries(field.fields)) {
      collectRefTargets(v, `${fieldPath}.${k}`, out);
    }
    return;
  }
  if (field.kind === 'union') {
    for (const [variant, fields] of Object.entries(field.variants)) {
      for (const [k, v] of Object.entries(fields)) {
        collectRefTargets(v, `${fieldPath}<${variant}>.${k}`, out);
      }
    }
  }
}

function collectVectorFields(fields: Readonly<Record<string, FieldSpec>>, prefix = ''): { path: string; dimension: number }[] {
  const out: { path: string; dimension: number }[] = [];
  for (const [name, spec] of Object.entries(fields)) {
    const path = prefix ? `${prefix}.${name}` : name;
    if (spec.kind === 'vector') {
      const dim = spec.dimension ?? 0;
      out.push({ path, dimension: dim });
    } else if (spec.kind === 'object') {
      out.push(...collectVectorFields(spec.fields, path));
    }
  }
  return out;
}

function hasFieldTransitions(fields: Readonly<Record<string, FieldSpec>>): boolean {
  for (const spec of Object.values(fields)) {
    if (spec.kind === 'enum' && spec.transitions && Object.keys(spec.transitions).length > 0) {
      return true;
    }
  }
  return false;
}

function matchesCompositeIndex(
  parsedIndex: ParsedIndex,
  equality: readonly string[],
  arrays: readonly string[],
  orderBy: readonly { readonly field: string; readonly direction: 'asc' | 'desc' }[],
  inequalities: readonly string[],
): boolean {
  if (parsedIndex.queryScope !== 'COLLECTION') return false;
  const fields = parsedIndex.fields;
  const orderedFields = new Set(orderBy.map(o => o.field));
  const prefixEq = equality.filter(f => !orderedFields.has(f));
  const prefixLen = prefixEq.length + arrays.length;
  if (fields.length < prefixLen + orderBy.length) return false;
  const prefix = fields.slice(0, prefixLen);
  if (!prefixEq.every(field => prefix.some(p => p.fieldPath === field && p.mode !== 'array'))) return false;
  if (!arrays.every(field => prefix.some(p => p.fieldPath === field && p.mode === 'array'))) return false;
  for (let i = 0; i < orderBy.length; i++) {
    const expected = orderBy[i]!;
    const actual = fields[prefixLen + i];
    if (!actual || actual.fieldPath !== expected.field || actual.mode !== expected.direction) return false;
  }
  const suffix = fields.slice(prefixLen);
  for (const field of inequalities) {
    if (!orderedFields.has(field) && !suffix.some(p => p.fieldPath === field && p.mode !== 'array')) {
      return false;
    }
  }
  return true;
}

function checkModel(
  model: ModelSpec,
  path: string,
  config: ModelsConfig,
  knownTargets: ReadonlySet<string>,
  findings: DoctorFinding[],
): void {
  // 1. missing-security-rules (warning)
  const hasRules = model.rules !== undefined && Object.keys(model.rules).length > 0;
  const hasAccess = model.access !== undefined && Object.keys(model.access).length > 0;
  if (!hasRules && !hasAccess) {
    findings.push({
      code: 'missing-security-rules',
      severity: 'warning',
      path,
      message: `Model "${model.name}" defines neither rules nor access policies.`,
      suggestion: 'Add an `access:` or `rules:` block so generated firestore.rules protects this collection.',
    });
  }

  const parsedIndexes = (model.indexes ?? []).map((spec, idx) => parseIndexSpec(spec, `${path}.indexes.${idx}`));
  const allIndexedFields = new Set(parsedIndexes.flatMap(idx => idx.fields.map(f => f.fieldPath)));

  // 2. missing-composite-index (warning) & nearest vectorConfig check (error)
  if (model.scopes) {
    for (const [scopeName, scope] of Object.entries(model.scopes)) {
      const equality: string[] = [];
      const arrays: string[] = [];
      const inequalities: string[] = [];
      const seenWhere = new Set<string>();
      for (const [field, condition] of Object.entries(scope.where ?? {})) {
        if (condition === undefined || seenWhere.has(field)) continue;
        seenWhere.add(field);
        if (typeof condition === 'object' && condition !== null && !Array.isArray(condition)) {
          const ops = Object.keys(condition);
          const isArrayOp = ops.some(op => op === 'arrayContains' || op === 'arrayContainsAny' || op === 'array-contains' || op === 'array-contains-any');
          const isEqOp = ops.some(op => op === 'eq' || op === '==' || op === 'in');
          const isIneqOp = ops.some(op => op === 'lt' || op === 'lte' || op === 'gt' || op === 'gte' || op === 'ne' || op === 'notIn' || op === '<' || op === '<=' || op === '>' || op === '>=' || op === '!=' || op === 'not-in');
          if (isArrayOp) arrays.push(field);
          else if (isIneqOp) inequalities.push(field);
          else if (isEqOp) equality.push(field);
          else equality.push(field);
        } else {
          equality.push(field);
        }
      }

      const orderBy: Array<{ field: string; direction: 'asc' | 'desc' }> = [];
      if (Array.isArray(scope.orderBy)) {
        for (const o of scope.orderBy) {
          orderBy.push({ field: o.field, direction: o.direction === 'desc' ? 'desc' : 'asc' });
        }
      } else if (scope.orderBy && typeof scope.orderBy === 'object') {
        for (const [field, direction] of Object.entries(scope.orderBy)) {
          if (direction === undefined) continue;
          orderBy.push({ field, direction: direction === 'desc' ? 'desc' : 'asc' });
        }
      }

      if (scope.nearest !== undefined) {
        const vectorField = scope.nearest.field;
        const vecSpec = findVectorFieldSpec(model.fields, vectorField);
        if (!vecSpec || vecSpec.kind !== 'vector' || !isValidVectorDimension(vecSpec.dimension)) {
          findings.push({
            code: 'invalid-vector-config',
            severity: 'error',
            path: `${path}.scopes.${scopeName}`,
            message: `Scope "${scopeName}" uses nearest-neighbor search on "${vectorField}", which must reference a vector field with an integer dimension between 1 and 2048.`,
            suggestion: `Declare "${vectorField}" as a vector field with a valid dimension (1..2048) so vectorConfig can be generated.`,
          });
        }
        if (!config.autoIndexes && (equality.length + arrays.length + inequalities.length) > 0) {
          findings.push({
            code: 'missing-composite-index',
            severity: 'warning',
            path: `${path}.scopes.${scopeName}`,
            message: `Scope "${scopeName}" uses pre-filtered nearest-neighbor search on "${vectorField}", which requires a composite vectorConfig index.`,
            suggestion: 'Enable `autoIndexes: true` in YAML or pass `--auto-indexes` to `generate`.',
          });
        }
        continue;
      }

      if (config.autoIndexes) continue;

      const uniqueFields = new Set([
        ...equality,
        ...arrays,
        ...inequalities,
        ...orderBy.map(o => o.field),
      ]);
      if (uniqueFields.size <= 1) continue;

      const matched = parsedIndexes.some(idx => matchesCompositeIndex(idx, equality, arrays, orderBy, inequalities));
      if (!matched) {
        const orderedSet = new Set(orderBy.map(o => o.field));
        const expectedParts = [
          ...equality.map(f => `${f} asc`),
          ...arrays.map(f => `${f} array`),
          ...orderBy.map(o => `${o.field} ${o.direction}`),
          ...inequalities.filter(f => !orderedSet.has(f)).map(f => `${f} asc`),
        ];
        findings.push({
          code: 'missing-composite-index',
          severity: 'warning',
          path: `${path}.scopes.${scopeName}`,
          message: `Scope "${scopeName}" queries multiple fields (${[...uniqueFields].join(', ')}) without a matching composite index (expected [${expectedParts.join(', ')}]).`,
          suggestion: `Add [${expectedParts.join(', ')}] to \`indexes:\`, enable \`autoIndexes: true\`, or pass \`--auto-indexes\` to \`generate\`.`,
        });
      }
    }
  }

  // 3. missing-vector-index (warning) & invalid-vector-config (error)
  // Note: generateFirestoreIndexes unconditionally emits single-field vectorConfig indexes
  // for every `kind: 'vector'` field even when autoIndexes is false; only warn when a vector
  // field is listed in plain `indexes:` (asc/desc/array), which does not emit vectorConfig.
  for (const vec of collectVectorFields(model.fields)) {
    if (!isValidVectorDimension(vec.dimension)) {
      findings.push({
        code: 'invalid-vector-config',
        severity: 'error',
        path: `${path}.fields.${vec.path}`,
        message: `Vector field "${vec.path}" has invalid dimension ${vec.dimension}; Firestore requires an integer between 1 and 2048.`,
        suggestion: 'Set `dimension` to an integer between 1 and 2048.',
      });
    }
    if (allIndexedFields.has(vec.path)) {
      findings.push({
        code: 'missing-vector-index',
        severity: 'warning',
        path: `${path}.fields.${vec.path}`,
        message: `Vector field "${vec.path}" is listed in plain \`indexes:\` (asc/desc/array), which does not emit \`vectorConfig\`.`,
        suggestion: 'Remove it from plain `indexes:` (single-field `vectorConfig` is emitted automatically) or enable `autoIndexes: true` for pre-filtered scopes.',
      });
    }
  }

  // 4. unknown-ref-target (error)
  const refs: Array<{ path: string; target: string }> = [];
  for (const [fieldName, spec] of Object.entries(model.fields)) {
    collectRefTargets(spec, `${path}.fields.${fieldName}`, refs);
  }
  for (const ref of refs) {
    if (!knownTargets.has(ref.target)) {
      findings.push({
        code: 'unknown-ref-target',
        severity: 'error',
        path: ref.path,
        message: `Reference target "${ref.target}" does not match any model in this configuration.`,
        suggestion: 'Check the target collection name or define the referenced model.',
      });
    }
  }

  // 5. transitions-without-optimistic-lock (warning)
  const hasModelTransitions = model.transitions !== undefined && Object.keys(model.transitions).length > 0;
  const usesTransitions = hasModelTransitions || hasFieldTransitions(model.fields);
  if (usesTransitions && !isOptimisticLockEnabled(model.optimisticLock)) {
    findings.push({
      code: 'transitions-without-optimistic-lock',
      severity: 'warning',
      path,
      message: `Model "${model.name}" defines state transitions without optimisticLock enabled.`,
      suggestion: 'Set `optimisticLock: true` to prevent lost updates during concurrent transitions.',
    });
  }

  // 6. invalid-transition-field (error)
  if (model.transitions) {
    for (const fieldName of Object.keys(model.transitions)) {
      if (!(fieldName in model.fields)) {
        findings.push({
          code: 'invalid-transition-field',
          severity: 'error',
          path: `${path}.transitions.${fieldName}`,
          message: `Transition field "${fieldName}" is not declared in "${model.name}.fields".`,
          suggestion: `Declare "${fieldName}" in fields or remove it from transitions.`,
        });
      }
    }
  }

  // 7. derive-unknown-source (warning)
  if (model.derive) {
    for (const [targetField, spec] of Object.entries(model.derive)) {
      const sources = Array.isArray(spec.from) ? spec.from : [spec.from];
      for (const src of sources) {
        const root = src.split('.')[0]!;
        if (!(root in model.fields)) {
          findings.push({
            code: 'derive-unknown-source',
            severity: 'warning',
            path: `${path}.derive.${targetField}`,
            message: `Derived field "${targetField}" references unknown source field "${src}".`,
            suggestion: `Declare "${root}" in fields or update the derive.from path.`,
          });
        }
      }
    }
  }

  if (model.subcollections) {
    for (const [subKey, subModel] of Object.entries(model.subcollections)) {
      checkModel(subModel, `${path}.subcollections.${subKey}`, config, knownTargets, findings);
    }
  }
}

export function diagnoseModelsConfig(config: ModelsConfig, options?: DoctorOptions): DoctorReport {
  const findings: DoctorFinding[] = [];
  const knownTargets = new Set<string>();
  collectKnownTargets(config.models, '', '', knownTargets);

  for (const [key, model] of Object.entries(config.models)) {
    checkModel(model, `models.${key}`, config, knownTargets, findings);
  }

  let errors = 0;
  let warnings = 0;
  let infos = 0;
  for (const finding of findings) {
    if (finding.severity === 'error') errors++;
    else if (finding.severity === 'warning') warnings++;
    else infos++;
  }

  return {
    findings,
    errors,
    warnings,
    infos,
    ok: errors === 0,
    ...(options?.sourceFile !== undefined ? { sourceFile: options.sourceFile } : {}),
  };
}

export function diagnoseModelsYaml(yamlText: string, options?: DoctorOptions): DoctorReport {
  return diagnoseModelsConfig(parseModelsYaml(yamlText), options);
}

export function formatDoctorReport(report: DoctorReport, options?: { format?: 'text' | 'json' }): string {
  if (options?.format === 'json') {
    return `${JSON.stringify(report, null, 2)}\n`;
  }
  if (report.findings.length === 0) {
    return report.sourceFile ? `No issues found in ${report.sourceFile}.\n` : 'No issues found.\n';
  }
  const lines: string[] = [];
  if (report.sourceFile) {
    lines.push(`Source: ${report.sourceFile}`);
  }
  for (const f of report.findings) {
    lines.push(`[${f.severity}] ${f.code} (${f.path}): ${f.message}`);
    if (f.suggestion) lines.push(`  suggestion: ${f.suggestion}`);
  }
  lines.push('');
  lines.push(`Doctor found ${report.errors} error(s), ${report.warnings} warning(s), ${report.infos} info(s).`);
  return `${lines.join('\n')}\n`;
}
