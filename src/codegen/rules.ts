import { softDeleteField } from '../converters/soft-delete';
import { setOwnProperty } from '../types/plain-object';
import { pascalName, quote } from './generator';
import { explicitImmutableFieldsOf, flaggedPathSegments, parseModelsYaml } from './parser';
import { validateRuleExpr } from './yaml-validator';
import { YamlModelError } from './types';
import type { FieldSpec, ModelSpec, ModelsConfig, StringFormat } from './types';

export { validateRuleExpr };

const FORMAT_RULES: Record<StringFormat, string> = {
  email: String.raw`^[a-zA-Z0-9_+-]+(?:\.[a-zA-Z0-9_+-]+)*@[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)*\.[a-zA-Z]{2,}$`,
  url: String.raw`^[hH][tT][tT][pP][sS]?://[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)+(?:[/:?#][^\s]*)?$`,
  uuid: '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$',
};

export interface GenerateRulesOptions {
  readonly sourceFile?: string;
}

type Fields = Readonly<Record<string, FieldSpec>>;
type RuleStage = 'create' | 'update';

const list = (items: readonly string[]): string => `[${items.map(quote).join(', ')}]`;

function bounds(value: string, { min, max }: { min?: number; max?: number }): string[] {
  return [
    ...(min === undefined ? [] : [`${value} >= ${min}`]),
    ...(max === undefined ? [] : [`${value} <= ${max}`]),
  ];
}

/**
 * Rejects regex constructs unsupported or divergent in Google RE2.
 * Allowed escapes: \d \D \w \W \s \S \b \B \n \r \t \f \v \xHH and escaped punctuation; `.` is
 * allowed. Cumulative (nested) repetition is capped at RE2_MAX_REPEAT. Alternation branches are
 * summed (RE2 compiles every branch into the program), so `a{500}|b{600}` counts as 1100 and is rejected.
 */
const RE2_MAX_REPEAT = 1000;
const SHORTHAND_CLASSES = new Set(['d', 'D', 'w', 'W', 's', 'S']);
const ALLOWED_OUTSIDE_ESCAPES = new Set(['d', 'D', 'w', 'W', 's', 'S', 'b', 'B', 'n', 'r', 't', 'f', 'v', 'x']);
const ALLOWED_INSIDE_ESCAPES = new Set(['d', 'D', 'w', 'W', 's', 'S', 'n', 'r', 't', 'f', 'v', 'x']);
const ASCII_PUNCTUATION = /^[!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~]$/;

function validateRe2Pattern(pattern: string, path: string): void {
  let nonCapColon = -1;
  let inClass = false;
  let classFirst = false;
  let prevInClass: 'none' | 'char' | 'shorthand' | 'dash-after-char' = 'none';
  type SizeFrame = { committed: number; pending: number };
  const frames: SizeFrame[] = [{ committed: 0, pending: 0 }];
  const top = (): SizeFrame => frames[frames.length - 1]!;
  const checkSize = (frame: SizeFrame): void => {
    if (frame.pending > RE2_MAX_REPEAT || frame.committed + frame.pending > RE2_MAX_REPEAT) {
      throw new YamlModelError(
        `pattern contains nested repetition exceeding RE2 limit of ${RE2_MAX_REPEAT}`,
        path,
      );
    }
  };
  const startAtom = (): void => {
    const f = top();
    f.committed += f.pending;
    f.pending = 1;
    checkSize(f);
  };
  for (let i = 0; i < pattern.length; i++) {
    const char = pattern[i]!;
    if (!inClass && char !== '{') {
      if (char === '(') {
        const f = top();
        f.committed += f.pending;
        f.pending = 0;
        frames.push({ committed: 0, pending: 0 });
        if (pattern[i + 1] === '?' && pattern[i + 2] === ':') nonCapColon = i + 2;
      } else if (char === ')' && frames.length > 1) {
        const inner = frames.pop()!;
        const parent = top();
        parent.pending = inner.committed + inner.pending;
        checkSize(parent);
      } else if (char === '|') {
        const f = top();
        f.committed += f.pending;
        f.pending = 0;
      } else if (char === ':' && i === nonCapColon) {
        // `(?:` flag prefix is not an atom.
      } else if (char !== '*' && char !== '+' && char !== '?' && char !== ')' && char !== '^' && char !== '$') startAtom();
    }
    if (char === '\\') {
      const next = pattern[i + 1];
      if (!inClass && next !== undefined && next >= '1' && next <= '9') {
        throw new YamlModelError(`pattern contains backreference "\\${next}", which is not supported by RE2`, path);
      }
      if (inClass && (next === '8' || next === '9')) {
        throw new YamlModelError(`pattern contains invalid escape "\\${next}" inside character class, which is not supported by RE2`, path);
      }
      if (next === '0' && pattern[i + 2] !== undefined && pattern[i + 2]! >= '0' && pattern[i + 2]! <= '9') {
        throw new YamlModelError('pattern contains octal escape "\\0...", which differs between JavaScript and RE2', path);
      }
      if (inClass && next !== undefined && next >= '1' && next <= '7') {
        let end = i + 2;
        while (end < pattern.length && end < i + 4 && pattern[end]! >= '0' && pattern[end]! <= '7') {
          end++;
        }
        const octal = pattern.slice(i + 1, end);
        if (parseInt(octal, 8) > 0o377) {
          throw new YamlModelError(
            `pattern contains out-of-range octal escape "\\${octal}" inside character class, which is not supported by RE2`,
            path,
          );
        }
        prevInClass = prevInClass === 'dash-after-char' ? 'none' : 'char';
        classFirst = false;
        i = end - 1;
        continue;
      }
      if (!inClass && next === 'k' && pattern[i + 2] === '<') {
        throw new YamlModelError('pattern contains named backreference "\\k<...>", which is not supported by RE2', path);
      }
      if (next === 'u') {
        throw new YamlModelError('pattern contains Unicode escape "\\u", which is not supported by RE2', path);
      }
      if (next === 'p' || next === 'P') {
        throw new YamlModelError(`pattern contains Unicode property escape "\\${next}{...}", which differs between JavaScript and RE2`, path);
      }
      if (next === 'c') {
        throw new YamlModelError('pattern contains control escape "\\cX", which is not supported by RE2', path);
      }
      if (next === 'Q' || next === 'E') {
        throw new YamlModelError(`pattern contains RE2 quote escape "\\${next}", which differs from JavaScript`, path);
      }
      if (next === 'A' || next === 'z' || next === 'Z') {
        throw new YamlModelError(`pattern contains RE2 anchor escape "\\${next}", which differs from JavaScript`, path);
      }
      if (inClass && next === 'b') {
        throw new YamlModelError('pattern contains "[\\b]" backspace escape inside character class, which is not supported by RE2', path);
      }
      if (next !== undefined && next !== '0') {
        const allowed = inClass ? ALLOWED_INSIDE_ESCAPES : ALLOWED_OUTSIDE_ESCAPES;
        if (!allowed.has(next) && !ASCII_PUNCTUATION.test(next)) {
          throw new YamlModelError(
            `pattern contains unsupported or divergent escape "\\${next}"`,
            path,
          );
        }
      }
      if (next === 'x') {
        const rest = pattern.slice(i + 2);
        if (rest.startsWith('{')) {
          throw new YamlModelError(
            'pattern contains braced hex escape "\\x{...}", which differs between JavaScript and RE2 (use "\\xHH")',
            path,
          );
        }
        if (!/^[\da-fA-F]{2}/.test(rest)) {
          throw new YamlModelError('pattern contains invalid hex escape "\\x", expected "\\xHH"', path);
        }
        i += 3;
        if (inClass) {
          prevInClass = prevInClass === 'dash-after-char' ? 'none' : 'char';
        }
        classFirst = false;
        continue;
      }
      if (inClass) {
        if (next !== undefined && SHORTHAND_CLASSES.has(next)) {
          if (prevInClass === 'dash-after-char') {
            throw new YamlModelError(
              `pattern contains shorthand class "\\${next}" as range endpoint inside character class, which is not supported by RE2`,
              path,
            );
          }
          prevInClass = 'shorthand';
        } else {
          prevInClass = prevInClass === 'dash-after-char' ? 'none' : 'char';
        }
      }
      classFirst = false;
      i++;
      continue;
    }
    if (char === '[' && !inClass) {
      inClass = true;
      classFirst = true;
      prevInClass = 'none';
      if (pattern[i + 1] === '^') i++;
      continue;
    }
    if (inClass) {
      if (char === ']') {
        if (classFirst) {
          throw new YamlModelError(
            'pattern contains unescaped "]" at start of character class, which differs between JavaScript and RE2 (use "\\]")',
            path,
          );
        }
        inClass = false;
        prevInClass = 'none';
        continue;
      }
      if (char === '[' && pattern[i + 1] === ':') {
        const end = pattern.indexOf(':]', i + 2);
        if (end !== -1) {
          throw new YamlModelError(
            'pattern contains POSIX character class "[:...:]", which is not supported by JavaScript RegExp and differs from RE2',
            path,
          );
        }
      }
      if (char === '-' && pattern[i + 1] !== ']') {
        if (prevInClass === 'shorthand') {
          throw new YamlModelError(
            'pattern contains shorthand class as range start inside character class, which is not supported by RE2',
            path,
          );
        }
        prevInClass = prevInClass === 'char' ? 'dash-after-char' : 'char';
      } else {
        prevInClass = prevInClass === 'dash-after-char' ? 'none' : 'char';
      }
      classFirst = false;
      continue;
    }
    if (char === '{') {
      const repeat = /^\{(\d+)(?:,(\d*))?\}/.exec(pattern.slice(i));
      if (repeat) {
        const min = Number(repeat[1]);
        const max = repeat[2] !== undefined && repeat[2] !== '' ? Number(repeat[2]) : undefined;
        if (min > RE2_MAX_REPEAT || (max !== undefined && max > RE2_MAX_REPEAT)) {
          throw new YamlModelError(
            `pattern contains repetition count exceeding RE2 limit of ${RE2_MAX_REPEAT}`,
            path,
          );
        }
        const f = top();
        const mult = max !== undefined ? max : repeat[2] === '' ? Math.max(min, 1) : min;
        f.pending *= mult;
        checkSize(f);
        i += repeat[0].length - 1;
        continue;
      }
      // Not a valid quantifier: a literal `{` is its own atom.
      startAtom();
    }
    if (char === '(' && pattern[i + 1] === '?') {
      const c2 = pattern[i + 2];
      const c3 = pattern[i + 3];
      if (c2 === '=' || c2 === '!') {
        throw new YamlModelError(`pattern contains lookahead "(?${c2}", which is not supported by RE2`, path);
      }
      if (c2 === '<') {
        if (c3 === '=' || c3 === '!') {
          throw new YamlModelError(`pattern contains lookbehind "(?<${c3}", which is not supported by RE2`, path);
        }
        throw new YamlModelError(
          'pattern contains named capturing group "(?<...>", which is not supported by RE2 (use non-capturing "(?:...)" or unnamed "(...)")',
          path,
        );
      }
      if (c2 === 'P' && c3 === '<') {
        throw new YamlModelError(
          'pattern contains Python-style named capturing group "(?P<...>", which is not supported by JavaScript RegExp (use non-capturing "(?:...)" or unnamed "(...)")',
          path,
        );
      }
      if (c2 !== ':') {
        throw new YamlModelError(
          `pattern contains unsupported inline flag or group "(?${c2 ?? ''}", which differs between JavaScript and RE2`,
          path,
        );
      }
    }
  }
}

function shape(data: string, fields: Fields, stage: RuleStage, path: string): string[] {
  const entries = Object.entries(fields);
  const disallowedOnCreate = stage === 'create'
    ? entries.filter(([, spec]) => spec.readOnly === true)
    : [];
  const allowedEntries = stage === 'create'
    ? entries.filter(([, spec]) => spec.readOnly !== true)
    : entries;
  const required = allowedEntries.filter(([, spec]) => {
    if (spec.optional || spec.readOnly || spec.default !== undefined) return false;
    if (stage === 'update' && spec.writeOnly === true) return false;
    return true;
  });

  return [
    `${data}.keys().hasAll(${list(required.map(([key]) => key))})`,
    `${data}.keys().hasOnly(${list(allowedEntries.map(([key]) => key))})`,
    ...disallowedOnCreate.map(([key]) => `!(${quote(key)} in ${data})`),
    ...allowedEntries.flatMap(([key, spec]) => {
      const checks = fieldChecks(`${data}[${quote(key)}]`, spec, stage, `${path}.${key}`);
      if (checks.length === 0) return [];
      const check = checks.join(' && ');
      return [required.some(([name]) => name === key) ? check : `(!(${quote(key)} in ${data}) || (${check}))`];
    }),
  ];
}

function fieldChecks(value: string, spec: FieldSpec, stage: RuleStage, path: string): string[] {
  const checks = baseChecks(value, spec, stage, path);
  return spec.nullable && checks.length > 0
    ? [`(${value} == null || (${checks.join(' && ')}))`]
    : checks;
}

function baseChecks(value: string, spec: FieldSpec, stage: RuleStage, path: string): string[] {
  switch (spec.kind) {
    case 'string': {
      if (spec.pattern !== undefined) validateRe2Pattern(spec.pattern, path);
      return [
        `${value} is string`,
        ...bounds(`${value}.size()`, spec),
        ...(spec.format === undefined ? [] : [`${value}.matches(${quote(FORMAT_RULES[spec.format])})`]),
        // JavaScript tests for a substring, whereas Rules matches the entire string.
        ...(spec.pattern === undefined ? [] : [`${value}.matches(${quote(`(?s:.*)(?:${spec.pattern})(?s:.*)`)})`]),
      ];
    }
    case 'number':
    case 'int': return [`${value} is ${spec.kind}`, ...bounds(value, spec)];
    case 'boolean': return [`${value} is bool`];
    case 'date':
    case 'timestamp': return [`${value} is timestamp`];
    case 'unknown': return [];
    case 'ref': return [`${value} is string`, `${value}.size() > 0`];
    case 'enum': return [`${value} in ${list(spec.values)}`];
    case 'array': return [`${value} is list`, ...bounds(`${value}.size()`, spec)];
    case 'record': return [`${value} is map`];
    case 'object': return [`${value} is map`, ...shape(value, spec.fields, stage, path)];
    case 'union': {
      const variants = Object.entries(spec.variants).map(([tag, fields]) => [
        `${value}[${quote(spec.discriminator)}] == ${quote(tag)}`,
        ...shape(value, { [spec.discriminator]: { kind: 'unknown' }, ...fields }, stage, `${path}.${tag}`),
      ].join(' && '));
      return [
        `${value} is map`,
        `${quote(spec.discriminator)} in ${value}`,
        `((${variants.join(') || (')}))`,
      ];
    }
  }
}

function storedFields(model: ModelSpec, depth: number): Fields {
  const fields = { ...model.fields };
  const timestamps = typeof model.timestamps === 'object' ? model.timestamps : undefined;
  if (model.timestamps !== false && timestamps?.enabled !== false) {
    for (const key of [timestamps?.createdAtField ?? 'createdAt', timestamps?.updatedAtField ?? 'updatedAt']) {
      if (!Object.hasOwn(fields, key)) setOwnProperty(fields, key, { kind: 'timestamp', optional: true });
    }
    if (timestamps?.archivedAtField !== undefined || model.archiveCollectionName !== undefined) {
      const archivedAt = timestamps?.archivedAtField ?? 'archivedAt';
      if (!Object.hasOwn(fields, archivedAt)) setOwnProperty(fields, archivedAt, { kind: 'timestamp', optional: true });
    }
  }
  const versionField = model.versionField ?? 'schemaVersion';
  if (model.schemaVersion !== undefined && !Object.hasOwn(fields, versionField)) {
    setOwnProperty(fields, versionField, { kind: 'int', optional: true });
  }
  const deletedAt = softDeleteField(model.softDelete);
  if (deletedAt !== undefined && !Object.hasOwn(fields, deletedAt)) {
    setOwnProperty(fields, deletedAt, { kind: 'timestamp', optional: true, nullable: true });
  }
  const parent = model.parentalIdField ?? 'parentalId';
  if (parent !== false && (depth > 1 || model.parentalIdField !== undefined) && !Object.hasOwn(fields, parent)) {
    setOwnProperty(fields, parent, { kind: 'string', optional: true });
  }
  if (model.injectId !== false) delete fields.id;
  return fields;
}

function resolvePathSegments(path: string, fields: Fields): string[][] {
  const match = (rest: string, current: Fields): string[][] => {
    const out: string[][] = [];
    if (Object.hasOwn(current, rest)) out.push([rest]);
    for (let i = rest.indexOf('.'); i !== -1; i = rest.indexOf('.', i + 1)) {
      const head = rest.slice(0, i);
      if (!Object.hasOwn(current, head)) continue;
      const spec = current[head]!;
      const tail = rest.slice(i + 1);
      if (spec.kind === 'object') {
        for (const sub of match(tail, spec.fields)) out.push([head, ...sub]);
      } else if (spec.kind === 'union') {
        for (const variant of Object.values(spec.variants)) {
          for (const sub of match(tail, variant)) out.push([head, ...sub]);
        }
      }
    }
    return out;
  };
  const all = match(path, fields);
  return all.length > 0 ? all : [path.split('.')];
}

function immutableChecks(model: ModelSpec): string[] {
  const timestampsEnabled = model.timestamps === undefined
    ? true
    : typeof model.timestamps === 'boolean'
      ? model.timestamps
      : model.timestamps.enabled !== false;
  const createdAtField = typeof model.timestamps === 'object'
    ? model.timestamps.createdAtField ?? 'createdAt'
    : 'createdAt';
  const defaultImmutable = timestampsEnabled ? [createdAtField] : [];
  const flaggedSegs = [
    ...flaggedPathSegments(model.fields, 'immutable'),
    ...flaggedPathSegments(model.fields, 'createOnly'),
    ...flaggedPathSegments(model.fields, 'readOnly'),
  ];
  const flaggedByJoined = new Map<string, string[][]>();
  for (const segments of flaggedSegs) {
    const joined = segments.join('.');
    if (!flaggedByJoined.has(joined)) flaggedByJoined.set(joined, []);
    flaggedByJoined.get(joined)!.push(segments);
  }
  const groups = new Map<string, { parent: readonly string[]; keys: Set<string> }>();
  const addSegments = (segments: readonly string[]): void => {
    if (segments.length === 0) return;
    const parent = segments.slice(0, -1);
    const key = segments[segments.length - 1]!;
    const groupKey = JSON.stringify(parent);
    if (!groups.has(groupKey)) groups.set(groupKey, { parent, keys: new Set() });
    groups.get(groupKey)!.keys.add(key);
  };
  const explicitImmutable = explicitImmutableFieldsOf(model);
  for (const path of explicitImmutable ?? model.immutableFields ?? defaultImmutable) {
    const exact = flaggedByJoined.get(path);
    const hasTopLevel = Object.hasOwn(model.fields, path);
    if (hasTopLevel) addSegments([path]);
    if (exact) {
      for (const segments of exact) addSegments(segments);
    }
    for (const segments of resolvePathSegments(path, model.fields)) addSegments(segments);
  }
  for (const segments of flaggedSegs) addSegments(segments);
  return Array.from(groups.values(), ({ parent, keys }) => {
    const map = (name: string) => parent.reduce(
      (data, segment) => `mapOrEmpty(${data}.get(${quote(segment)}, {}))`,
      name,
    );
    return `!${map('after')}.diff(${map('before')}).affectedKeys().hasAny(${list([...keys])})`;
  });
}

function wrapUserExpr(expr: string, path: string): string {
  validateRuleExpr(expr, path);
  return expr.includes('//') || /[\r\n]/.test(expr) ? `(\n${expr}\n)` : `(${expr})`;
}

export function generateFirestoreRules(config: ModelsConfig, options: GenerateRulesOptions = {}): string {
  const lines = [
    "rules_version = '2';",
    '// Auto-generated by typed-firestore-odm codegen. Do not edit manually.',
    ...(options.sourceFile ? [`// Source: ${options.sourceFile.replace(/\s+/g, ' ')}`] : []),
    'service cloud.firestore {',
    '  match /databases/{database}/documents {',
  ];
  const validators: string[] = [];
  const names = new Set<string>();
  let needsMapHelper = false;

  function matches(models: Readonly<Record<string, ModelSpec>>, path: readonly string[], guards: readonly string[]): string[] {
    const collections = new Set<string>();
    return Object.entries(models).flatMap(([key, model]) => {
      const modelPath = [...path, key];
      const modelPathStr = modelPath.join('.');
      if (collections.has(model.name)) {
        throw new YamlModelError(`duplicate Rules match for collection "${model.name}"`, modelPathStr);
      }
      collections.add(model.name);

      const base = pascalName(modelPath).replace(/[^a-zA-Z0-9_]/gu, char => `_${char.codePointAt(0)!.toString(16)}_`);
      let name = base;
      for (let suffix = 2; names.has(`${name}Create`) || names.has(`${name}Update`); suffix++) name = `${base}${suffix}`;
      names.add(`${name}Create`);
      names.add(`${name}Update`);
      const createValidator = `isValid${name}Create`;
      const updateValidator = `isValid${name}Update`;
      const fields = storedFields(model, modelPath.length);
      const checks = immutableChecks(model);
      needsMapHelper ||= checks.some(check => check.startsWith('!mapOrEmpty'));
      validators.push(
        `    function ${createValidator}(data) {`,
        `      return ${shape('data', fields, 'create', modelPathStr).join('\n        && ')};`,
        '    }',
        '',
        `    function ${updateValidator}(before, after) {`,
        `      return ${[...checks, ...shape('after', fields, 'update', modelPathStr)].join('\n        && ')};`,
        '    }',
        '',
      );

      const depth = modelPath.length;
      const indent = '  '.repeat(depth + 1);
      const docId = depth === 1 ? 'docId' : `docId${depth}`;
      // Arbitrary Firestore collection IDs can contain punctuation the Rules path grammar reserves.
      const literalPath = /^[A-Za-z_][A-Za-z0-9_-]*$/.test(model.name);
      const collection = literalPath ? model.name : `{collection${depth}}`;
      const matchGuards = literalPath ? guards : [...guards, `collection${depth} == ${quote(model.name)}`];
      const guard = matchGuards.map(check => `${check} && `).join('');
      const rules = model.rules;
      return [
        `${indent}match /${collection}/{${docId}} {`,
        ...(rules === undefined ? [
          `${indent}  // Use ${createValidator} and ${updateValidator} in your write rules.`,
          `${indent}  allow read, write: if false;`,
        ] : [
          `${indent}  allow read: if ${guard}${wrapUserExpr(rules.read ?? 'false', `${modelPathStr}.rules.read`)};`,
          `${indent}  allow create: if ${guard}${wrapUserExpr(rules.create ?? rules.write ?? 'false', `${modelPathStr}.rules.${rules.create !== undefined ? 'create' : 'write'}`)} && ${createValidator}(request.resource.data);`,
          `${indent}  allow update: if ${guard}${wrapUserExpr(rules.update ?? rules.write ?? 'false', `${modelPathStr}.rules.${rules.update !== undefined ? 'update' : 'write'}`)} && ${updateValidator}(resource.data, request.resource.data);`,
          `${indent}  allow delete: if ${guard}${wrapUserExpr(rules.delete ?? rules.write ?? 'false', `${modelPathStr}.rules.${rules.delete !== undefined ? 'delete' : 'write'}`)};`,
        ]),
        ...matches(model.subcollections ?? {}, modelPath, matchGuards),
        `${indent}}`,
      ];
    });
  }

  const blocks = matches(config.models, [], []);
  return [...lines,
    '    // Lists and records are checked as containers. Patterns use RE2 syntax.',
    ...(needsMapHelper ? ['    function mapOrEmpty(value) {', '      return value is map ? value : {};', '    }', ''] : []),
    ...validators, ...blocks, '  }', '}', '',
  ].join('\n');
}

export function generateRulesFromYaml(yaml: string, options?: GenerateRulesOptions): string {
  return generateFirestoreRules(parseModelsYaml(yaml), options);
}
