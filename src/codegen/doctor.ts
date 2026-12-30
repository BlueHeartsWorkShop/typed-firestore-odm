import { parseModelsYaml } from './parser';
import type { FieldSpec, IndexSpec, ModelSpec, ModelsConfig } from './types';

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
}

export interface DoctorOptions {
  readonly sourceFile?: string;
}

function isOptimisticLockEnabled(lock: ModelSpec['optimisticLock']): boolean {
  if (lock === true) return true;
  if (lock && typeof lock === 'object') return lock.enabled !== false;
  return false;
}

function indexFieldsOf(spec: IndexSpec): string[] {
  const raw = Array.isArray(spec) ? spec : (spec as { fields: readonly string[] }).fields;
  return raw.map(entry => entry.trim().split(/\s+/)[0]!).filter(Boolean);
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

function collectVectorFields(fields: Readonly<Record<string, FieldSpec>>, prefix = ''): string[] {
  const out: string[] = [];
  for (const [name, spec] of Object.entries(fields)) {
    const path = prefix ? `${prefix}.${name}` : name;
    if (spec.kind === 'vector') out.push(path);
    else if (spec.kind === 'object') out.push(...collectVectorFields(spec.fields, path));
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

  const indexFieldSets = (model.indexes ?? []).map(indexFieldsOf);
  const allIndexedFields = new Set(indexFieldSets.flat());

  // 2. missing-composite-index (warning)
  if (!config.autoIndexes && model.scopes) {
    for (const [scopeName, scope] of Object.entries(model.scopes)) {
      const whereFields = scope.where ? Object.keys(scope.where) : [];
      const orderFields = Array.isArray(scope.orderBy)
        ? scope.orderBy.map(o => o.field)
        : scope.orderBy && typeof scope.orderBy === 'object'
          ? Object.keys(scope.orderBy)
          : [];
      const uniqueFields = new Set([...whereFields, ...orderFields]);
      const needsComposite = uniqueFields.size > 1 || scope.nearest !== undefined;
      if (!needsComposite) continue;

      if (scope.nearest !== undefined) {
        const vectorField = scope.nearest.field;
        const matched = indexFieldSets.some(
          fields => fields.includes(vectorField) && whereFields.every(w => fields.includes(w)),
        );
        if (!matched) {
          findings.push({
            code: 'missing-composite-index',
            severity: 'warning',
            path: `${path}.scopes.${scopeName}`,
            message: `Scope "${scopeName}" uses nearest-neighbor search on "${vectorField}" without a matching index.`,
            suggestion: 'Enable `autoIndexes: true` in YAML or pass `--auto-indexes` to `generate`.',
          });
        }
        continue;
      }

      const matched = indexFieldSets.some(fields => [...uniqueFields].every(f => fields.includes(f)));
      if (!matched) {
        findings.push({
          code: 'missing-composite-index',
          severity: 'warning',
          path: `${path}.scopes.${scopeName}`,
          message: `Scope "${scopeName}" queries multiple fields (${[...uniqueFields].join(', ')}) without a matching composite index.`,
          suggestion: 'Enable `autoIndexes: true` or pass `--auto-indexes` to generate composite indexes.',
        });
      }
    }
  }

  // 3. missing-vector-index (warning)
  if (!config.autoIndexes) {
    for (const vectorField of collectVectorFields(model.fields)) {
      if (!allIndexedFields.has(vectorField)) {
        findings.push({
          code: 'missing-vector-index',
          severity: 'warning',
          path: `${path}.fields.${vectorField}`,
          message: `Vector field "${vectorField}" has no matching index entry.`,
          suggestion: 'Enable `autoIndexes: true` or add a vector index in `indexes:`.',
        });
      }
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

export function diagnoseModelsConfig(config: ModelsConfig, _options?: DoctorOptions): DoctorReport {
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
    return 'No issues found.\n';
  }
  const lines: string[] = [];
  for (const f of report.findings) {
    lines.push(`[${f.severity}] ${f.code} (${f.path}): ${f.message}`);
    if (f.suggestion) lines.push(`  suggestion: ${f.suggestion}`);
  }
  lines.push('');
  lines.push(`Doctor found ${report.errors} error(s), ${report.warnings} warning(s), ${report.infos} info(s).`);
  return `${lines.join('\n')}\n`;
}
