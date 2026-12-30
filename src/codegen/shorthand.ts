import { isValidPathSegment } from '../types/paths';
import { isSafeFieldName } from '../types/plain-object';
import { YamlModelError } from './types';
import type { FieldSpec, StringFormat } from './types';

export type YamlMap = Record<string, unknown>;
export type Fields = Readonly<Record<string, FieldSpec>>;
/** Looks up a named type from the `types:` block. */
export type Resolve = (name: string) => FieldSpec | undefined;

export const PRIMITIVES = ['string', 'number', 'int', 'boolean', 'date', 'timestamp', 'unknown'] as const;
export const FORMATS = ['email', 'url', 'uuid'] as const;
export const FORMAT_CHECKS: Record<StringFormat, RegExp> = {
  email: /^[a-z0-9_+-]+(?:\.[a-z0-9_+-]+)*@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}$/i,
  url: /^https?:\/\/[a-z0-9-]+(?:\.[a-z0-9-]+)+(?:[/:?#][^\s]*)?$/i,
  uuid: /^[\da-f]{8}-[\da-f]{4}-[1-8][\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i,
};

const REGEXP_IDENTIFIER_NAME = /^[$_\p{ID_Start}][$\u200c\u200d\p{ID_Continue}]*$/u;

/**
 * Validates an ECMAScript `RegExpIdentifierName`, decoding `\uXXXX` (including
 * surrogate pairs) and `\u{...}` `RegExpUnicodeEscapeSequence` tokens.
 */
function isRegExpIdentifierName(raw: string): boolean {
  if (raw.length === 0) return false;
  let decoded = '';
  for (let i = 0; i < raw.length;) {
    if (raw[i] === '\\') {
      if (raw[i + 1] !== 'u') return false;
      if (raw[i + 2] === '{') {
        const close = raw.indexOf('}', i + 3);
        if (close === -1) return false;
        const hex = raw.slice(i + 3, close);
        if (!/^[\da-fA-F]+$/.test(hex)) return false;
        const cp = parseInt(hex, 16);
        if (cp > 0x10ffff) return false;
        decoded += String.fromCodePoint(cp);
        i = close + 1;
        continue;
      }
      const hex = raw.slice(i + 2, i + 6);
      if (!/^[\da-fA-F]{4}$/.test(hex)) return false;
      const unit = parseInt(hex, 16);
      if (unit >= 0xd800 && unit <= 0xdbff && raw[i + 6] === '\\' && raw[i + 7] === 'u') {
        const lowHex = raw.slice(i + 8, i + 12);
        if (/^[\da-fA-F]{4}$/.test(lowHex)) {
          const low = parseInt(lowHex, 16);
          if (low >= 0xdc00 && low <= 0xdfff) {
            decoded += String.fromCodePoint(0x10000 + ((unit - 0xd800) << 10) + (low - 0xdc00));
            i += 12;
            continue;
          }
        }
      }
      decoded += String.fromCharCode(unit);
      i += 6;
      continue;
    }
    const cp = raw.codePointAt(i)!;
    const ch = String.fromCodePoint(cp);
    decoded += ch;
    i += ch.length;
  }
  return REGEXP_IDENTIFIER_NAME.test(decoded);
}

/**
 * Static detector for catastrophic-backtracking regex constructs such as nested
 * variable quantifiers (`(a+)+`, `(a*)*`, `(.+)+`, `(a{1,2})+`, `(a?)+`) or
 * repeated alternations (`(a|aa)+`).
 */
export function hasUnsafeQuantifiers(pattern: string): boolean {
  const readQuantifier = (index: number): { min: number; max: number; end: number } | undefined => {
    const ch = pattern[index];
    if (ch === '+') return { min: 1, max: Infinity, end: index + 1 };
    if (ch === '*') return { min: 0, max: Infinity, end: index + 1 };
    if (ch === '?') return { min: 0, max: 1, end: index + 1 };
    if (ch === '{') {
      const m = /^\{(\d+)(?:,(\d*))?\}/.exec(pattern.slice(index));
      if (m) {
        const min = Number(m[1]);
        const max = m[2] === undefined ? min : m[2] === '' ? Infinity : Number(m[2]);
        return { min, max, end: index + m[0].length };
      }
    }
    return undefined;
  };

  type Frame = { hasRepeat: boolean; hasAlternation: boolean; hasBackref: boolean; counts: Map<string, number>; maxCounts: Map<string, number>; headCounts: Map<string, number>; tailCounts: Map<string, number>; varChars: Set<string>; groupChars: Set<string>; sepChars: Set<string>; reset: boolean; hasOptional: boolean; branchSep: boolean; allSep: boolean; lookaround: boolean; leadPending: boolean; branchLeadChars: Set<string>; allLead: boolean; leadChars: Set<string>; trailChars?: Set<string> };
  const stack: Frame[] = [];
  const root: Frame = { hasRepeat: false, hasAlternation: false, hasBackref: false, counts: new Map(), maxCounts: new Map(), headCounts: new Map(), tailCounts: new Map(), varChars: new Set(), groupChars: new Set(), sepChars: new Set(), reset: false, hasOptional: false, branchSep: false, allSep: true, lookaround: false, leadPending: true, branchLeadChars: new Set(), allLead: true, leadChars: new Set() };
  const mergeMax = (target: Map<string, number>, source: Map<string, number>): void => {
    for (const [c, n] of source) {
      if (n > (target.get(c) ?? 0)) target.set(c, n);
    }
  };
  const addSepChars = (f: Frame, chars?: Iterable<string>): void => {
    if (chars === undefined) return;
    for (const c of chars) f.sepChars.add(c);
  };
  const markReset = (f: Frame, chars?: Iterable<string>): void => {
    addSepChars(f, chars);
    if (!f.branchSep) mergeMax(f.headCounts, f.counts);
    mergeMax(f.maxCounts, f.counts);
    f.counts = new Map();
    f.reset = true;
    f.branchSep = true;
  };
  const SAMPLE: string[] = [];
  const sampleSet = new Set<string>();
  const addSample = (ch: string): void => {
    if (!sampleSet.has(ch)) {
      sampleSet.add(ch);
      SAMPLE.push(ch);
    }
  };
  for (let c = 0; c < 128; c++) addSample(String.fromCharCode(c));
  addSample('\u00e9');
  addSample('\u4e2d');
  addSample('\u00a0');
  const addNeighbors = (code: number): void => {
    if (code >= 128) addSample(String.fromCharCode(code));
    if (code >= 127 && code < 0xffff) addSample(String.fromCharCode(code + 1));
    if (code > 128) addSample(String.fromCharCode(code - 1));
  };
  for (const m of pattern.matchAll(/\\u([\da-fA-F]{4})|\\x([\da-fA-F]{2})|([^\x00-\x7f])/gu)) {
    if (m[3] !== undefined) {
      addSample(m[3]);
      if (m[3].length === 1) addNeighbors(m[3].charCodeAt(0));
    } else {
      addNeighbors(parseInt((m[1] ?? m[2])!, 16));
    }
  }
  const emptyNegated = new Set<string>();
  const findNegatedSample = (re: RegExp): string | undefined => {
    // Prefer non-surrogate BMP characters first, then lone surrogates.
    const ranges: readonly [number, number][] = [
      [0x0100, 0xd7ff],
      [0xe000, 0xffff],
      [0x0080, 0x00ff],
      [0x0000, 0x007f],
      [0xd800, 0xdfff],
    ];
    for (const [start, end] of ranges) {
      for (let cp = start; cp <= end; cp++) {
        const ch = String.fromCharCode(cp);
        if (re.test(ch)) {
          addSample(ch);
          return ch;
        }
      }
    }
    return undefined;
  };
  const charsOf = (source: string | undefined): Set<string> => {
    if (source === undefined || source === '.') return new Set(SAMPLE);
    try {
      const re = new RegExp(`^(?:${source})$`, 's');
      const matched = new Set(SAMPLE.filter((c) => re.test(c)));
      if (matched.size === 0 && source.startsWith('[^') && !emptyNegated.has(source)) {
        const fallback = findNegatedSample(re);
        if (fallback !== undefined) matched.add(fallback);
        else emptyNegated.add(source);
      }
      return matched;
    } catch {
      return new Set(SAMPLE);
    }
  };
  // Adjacent variable quantified atoms that can match the same character (a+a+a+a+b) backtrack polynomially.
  const track = (q: { min: number; max: number } | undefined, source: string | undefined, groupChars?: Set<string>): boolean => {
    const top = stack.length > 0 ? stack[stack.length - 1]! : root;
    if (q !== undefined && q.min < 1) top.hasOptional = true;
    const variable = (q !== undefined && q.max > q.min) || (groupChars !== undefined && groupChars.size > 0);
    if (!variable) {
      // `x{0}` matches nothing, so it never separates a run.
      if (q !== undefined && q.max === 0) return false;
      const chars = source !== undefined ? charsOf(source) : undefined;
      if (chars !== undefined) {
        if (top.leadPending) {
          if (chars.size > 0) {
            for (const c of chars) top.branchLeadChars.add(c);
          }
          top.leadPending = false;
        }
        for (const c of chars) top.groupChars.add(c);
        top.trailChars = q === undefined || q.min >= 1 ? new Set(chars) : new Set();
        if (chars.size > 0) {
          if (top.counts.size > 0) {
            if ([...chars].every(c => !top.counts.has(c))) markReset(top, chars);
          } else {
            addSepChars(top, chars);
            top.reset = true;
            top.branchSep = true;
          }
        }
      } else if (top.leadPending) {
        top.leadPending = false;
      }
      return false;
    }
    if (top.leadPending) top.leadPending = false;
    top.trailChars = new Set();
    const chars = groupChars !== undefined && groupChars.size > 0 ? groupChars : charsOf(source);
    // A mandatory atom disjoint from the active run is a separator (a+\s+a+).
    if (q !== undefined && q.min >= 1 && chars.size > 0 && top.counts.size > 0 && [...chars].every(c => !top.counts.has(c))) {
      markReset(top, top.counts.keys());
    }
    for (const c of chars) {
      top.varChars.add(c);
      top.groupChars.add(c);
      const n = (top.counts.get(c) ?? 0) + 1;
      top.counts.set(c, n);
      if (n >= 4) return true;
    }
    return false;
  };
  let inClass = false;
  let classStart = 0;

  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i]!;
    if (ch === '\\') {
      const escStart = i;
      const next = pattern[i + 1];
      if (!inClass && (next === 'b' || next === 'B')) {
        // Zero-width assertion: consumes nothing, cannot separate a run.
        i++;
        continue;
      }
      if (!inClass && next !== undefined && next >= '1' && next <= '9') {
        let end = i + 2;
        while (end < pattern.length && pattern[end]! >= '0' && pattern[end]! <= '9') end++;
        const q = readQuantifier(end);
        if (q && q.max > 1) return true;
        const top = stack.length > 0 ? stack[stack.length - 1]! : root;
        top.hasOptional = true;
        top.leadPending = false;
        if (stack.length > 0) top.hasBackref = true;
        i = end - 1;
        if (q) {
          if (q.max > q.min && stack.length > 0) top.hasRepeat = true;
          i = q.end - 1;
          if (pattern[i + 1] === '?' || pattern[i + 1] === '+') i++;
        }
        continue;
      } else if (!inClass && next === 'k' && pattern[i + 2] === '<') {
        const close = pattern.indexOf('>', i + 3);
        if (close !== -1 && isRegExpIdentifierName(pattern.slice(i + 3, close))) {
          const q = readQuantifier(close + 1);
          if (q && q.max > 1) return true;
          const top = stack.length > 0 ? stack[stack.length - 1]! : root;
          top.hasOptional = true;
          top.leadPending = false;
          if (stack.length > 0) top.hasBackref = true;
          i = close;
          if (q) {
            if (q.max > q.min && stack.length > 0) top.hasRepeat = true;
            i = q.end - 1;
            if (pattern[i + 1] === '?' || pattern[i + 1] === '+') i++;
          }
          continue;
        }
      }
      if (next === 'x' && /^[\da-fA-F]{2}$/.test(pattern.slice(i + 2, i + 4))) {
        i += 3;
      } else if (next === 'u' && /^[\da-fA-F]{4}$/.test(pattern.slice(i + 2, i + 6))) {
        i += 5;
      } else if (i + 1 < pattern.length) {
        i++;
      }
      if (!inClass) {
        const q = readQuantifier(i + 1);
        if (track(q, pattern.slice(escStart, i + 1))) return true;
        if (q) {
          if (q.max > q.min && stack.length > 0) stack[stack.length - 1]!.hasRepeat = true;
          i = q.end - 1;
          if (pattern[i + 1] === '?' || pattern[i + 1] === '+') i++;
        }
      }
      continue;
    }

    if (ch === '[' && !inClass) {
      inClass = true;
      classStart = i;
      if (pattern[i + 1] === '^') i++;
      continue;
    }
    if (inClass) {
      if (ch === ']') {
        inClass = false;
        const q = readQuantifier(i + 1);
        if (track(q, pattern.slice(classStart, i + 1))) return true;
        if (q) {
          if (q.max > q.min && stack.length > 0) stack[stack.length - 1]!.hasRepeat = true;
          i = q.end - 1;
          if (pattern[i + 1] === '?' || pattern[i + 1] === '+') i++;
        }
      }
      continue;
    }

    if (ch === '(') {
      let lookaround = false;
      if (pattern[i + 1] === '?') {
        const c2 = pattern[i + 2];
        if (c2 === ':' || c2 === '=' || c2 === '!') {
          i += 2;
          if (c2 !== ':') lookaround = true;
        } else if (c2 === '<' && (pattern[i + 3] === '=' || pattern[i + 3] === '!')) {
          i += 3;
          lookaround = true;
        } else if (c2 === '<' || (c2 === 'P' && pattern[i + 3] === '<')) {
          const end = pattern.indexOf('>', i + 2);
          if (end !== -1) i = end;
        }
      }
      stack.push({ hasRepeat: false, hasAlternation: false, hasBackref: false, counts: new Map(), maxCounts: new Map(), headCounts: new Map(), tailCounts: new Map(), varChars: new Set(), groupChars: new Set(), sepChars: new Set(), reset: false, hasOptional: false, branchSep: false, allSep: true, lookaround, leadPending: true, branchLeadChars: new Set(), allLead: true, leadChars: new Set() });
      continue;
    }

    if (ch === '|') {
      if (stack.length > 0) stack[stack.length - 1]!.hasAlternation = true;
      {
        const f = stack.length > 0 ? stack[stack.length - 1]! : root;
        f.allSep &&= f.branchSep;
        f.allLead &&= !f.leadPending && f.branchLeadChars.size > 0;
        if (f.allLead) {
          for (const c of f.branchLeadChars) f.leadChars.add(c);
        }
        f.leadPending = true;
        f.branchLeadChars = new Set();
        mergeMax(f.maxCounts, f.counts);
        f.counts = new Map();
        f.branchSep = false;
      }
      continue;
    }

    if (ch === ')') {
      const frame = stack.pop();
      const q = readQuantifier(i + 1);
      if (frame) {
        frame.allSep &&= frame.branchSep;
        // Only an alternation whose every branch consumed a separator resets the parent.
        frame.reset = frame.hasAlternation ? frame.allSep : frame.reset;
        frame.allLead &&= !frame.leadPending && frame.branchLeadChars.size > 0;
        if (frame.allLead) {
          for (const c of frame.branchLeadChars) frame.leadChars.add(c);
        }
      }
      if (frame?.lookaround) {
        // Zero-width lookaround: no characters consumed, so no separator/reset effect.
        if (q) {
          if (q.max > 1 && (frame.hasRepeat || frame.hasAlternation || frame.hasBackref)) return true;
          i = q.end - 1;
          if (pattern[i + 1] === '?' || pattern[i + 1] === '+') i++;
        }
        const parent = stack.length > 0 ? stack[stack.length - 1]! : root;
        if (!(q && q.max === 0)) {
          const effectiveCounts = new Map(frame.maxCounts);
          mergeMax(effectiveCounts, frame.counts);
          const factor = q ? Math.max(q.min, 1) : 1;
          for (const [c, n] of effectiveCounts) {
            // Only propagate internal multi-quantifier runs so single-quantifier
            // lookaheads like `^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)[a-zA-Z\d]{8,}$` stay allowed.
            if (n < 2) continue;
            const total = (parent.counts.get(c) ?? 0) + n * factor;
            parent.counts.set(c, total);
            if (total >= 4) return true;
          }
        }
        if (stack.length > 0) {
          parent.hasRepeat ||= frame.hasRepeat || Boolean(q && q.max > q.min);
          parent.hasAlternation ||= frame.hasAlternation;
          parent.hasBackref ||= frame.hasBackref;
        }
        continue;
      }
      const groupVariable = q !== undefined && q.max > q.min;
      if (!frame || (q !== undefined && q.max > q.min && q.max > 1)) {
        const chars = frame ? (frame.varChars.size > 0 ? frame.varChars : frame.groupChars) : undefined;
        if (track(q, undefined, chars)) return true;
      } else if (groupVariable) {
        // Optional/bounded groups with max === 1 (`?`, `{0,1}`): do not propagate reset/sepChars.
        // Fixed-literal optional groups accumulate counts (`>= 4` triggers rejection).
        // Groups guarded by a leading mandatory separator disjoint from parent.counts merge via max.
        const parent = stack.length > 0 ? stack[stack.length - 1]! : root;
        parent.hasOptional = true;
        parent.leadPending = false;
        for (const c of frame.groupChars) {
          parent.groupChars.add(c);
          parent.varChars.add(c);
        }
        // Always accumulate effectiveCounts, even when varChars is empty
        // (fixed-literal optional groups like (?:a)?(?:a)?(?:a)?(?:a)?).
        const effectiveCounts = new Map(frame.maxCounts);
        mergeMax(effectiveCounts, frame.counts);
        for (const c of frame.varChars.size > 0 ? frame.varChars : frame.groupChars) {
          if (!effectiveCounts.has(c)) effectiveCounts.set(c, 1);
        }
        const leadDisjoint = frame.allLead && frame.leadChars.size > 0 && [...frame.leadChars].every(c => !parent.counts.has(c));
        if (leadDisjoint) {
          mergeMax(parent.counts, effectiveCounts);
        } else {
          for (const [c, n] of effectiveCounts) {
            const total = (parent.counts.get(c) ?? 0) + Math.max(n, 1);
            parent.counts.set(c, total);
            // Pure fixed-literal optional groups are only bounded-polynomial: allow up to 4 (r15), reject 5+.
            if (total >= (frame.varChars.size === 0 ? 5 : 4)) return true;
          }
        }
      } else {
        const parent = stack.length > 0 ? stack[stack.length - 1]! : root;
        for (const c of frame.varChars) parent.varChars.add(c);
        if (!(q && q.max === 0)) {
          for (const c of frame.groupChars) parent.groupChars.add(c);
          if (parent.leadPending) {
            if (frame.allLead && frame.leadChars.size > 0) {
              for (const c of frame.leadChars) parent.branchLeadChars.add(c);
              parent.leadPending = false;
            } else if (frame.groupChars.size > 0 || frame.hasOptional) {
              parent.leadPending = false;
            }
          }
        }
        if (frame.hasOptional || (q !== undefined && q.min < 1)) parent.hasOptional = true;
        // A mandatory group disjoint from the active run separates it (([a-z]+)([0-9]+)([a-z]+)).
        if (
          !frame.hasOptional && !frame.hasAlternation && !(q && q.min < 1) && frame.varChars.size > 0 &&
          parent.counts.size > 0 && [...frame.varChars].every(c => !parent.counts.has(c))
        ) {
          markReset(parent, frame.varChars);
        }
        const effectiveCounts = new Map(frame.maxCounts);
        mergeMax(effectiveCounts, frame.counts);
        if (!(q && q.max === 0)) {
          const sepDisjoint = frame.sepChars.size > 0 && [...frame.sepChars].every(c => !parent.counts.has(c));
          if (effectiveCounts.size === 0) {
            if (frame.reset && (parent.counts.size === 0 || sepDisjoint)) markReset(parent, frame.sepChars);
          } else if (frame.reset && (parent.counts.size === 0 || sepDisjoint)) {
            // Check headCounts against parent.counts for ReDoS detection
            // (e.g., a+a+a+(a+a+a+b) where parent.counts has a:3 and frame.headCounts has a:3).
            if (parent.counts.size === 0 && !parent.branchSep) {
              mergeMax(parent.headCounts, frame.headCounts);
            }
            for (const [c, n] of frame.headCounts) {
              if ((parent.counts.get(c) ?? 0) + n >= 4) return true;
            }
            if (parent.counts.size === 0) addSepChars(parent, frame.sepChars);
            parent.counts = effectiveCounts;
            parent.reset = true;
            parent.branchSep = true;
          } else {
            const factor = q ? Math.max(q.min, 1) : 1;
            for (const [c, n] of effectiveCounts) {
              const total = (parent.counts.get(c) ?? 0) + n * factor;
              parent.counts.set(c, total);
              if (total >= 4) return true;
            }
          }
        }
      }
      if (q) {
        i = q.end - 1;
        if (pattern[i + 1] === '?' || pattern[i + 1] === '+') i++;
      }
      if (frame) {
        if (q && q.max > 1 && (frame.hasRepeat || frame.hasAlternation || frame.hasBackref)) {
          // Separator-guarded linear repetition: `(?:-[a-z]+)*`, `(?:\d{1,3}\.){3}`.
          let safe = !/\\[xu]|\(\?[=!<]/.test(pattern) && frame.hasRepeat && frame.varChars.size > 0 && !frame.hasAlternation && !frame.hasBackref && !frame.hasOptional;
          if (safe) {
            const ec = new Map(frame.maxCounts);
            mergeMax(ec, frame.counts);
            for (const n of ec.values()) if (n > 1) safe = false;
          }
          if (safe) {
            const disjoint = (set: Iterable<string>): boolean => {
              const arr = [...set];
              return arr.length > 0 && arr.every(c => !frame.varChars.has(c));
            };
            const lead = frame.allLead && disjoint(frame.leadChars);
            const trail = frame.trailChars !== undefined && disjoint(frame.trailChars);
            safe = lead || trail;
          }
          if (!safe) return true;
        }
        if (stack.length > 0) {
          stack[stack.length - 1]!.trailChars = new Set();
          const parent = stack[stack.length - 1]!;
          parent.hasRepeat ||= frame.hasRepeat || Boolean(q && q.max > q.min);
          parent.hasAlternation ||= frame.hasAlternation;
          parent.hasBackref ||= frame.hasBackref;
        }
      }
      continue;
    }

    if (ch === '^' || ch === '$') continue;
    const unit = String.fromCodePoint(pattern.codePointAt(i)!);
    i += unit.length - 1;
    const q = readQuantifier(i + 1);
    if (track(q, unit === '.' ? '.' : unit.replace(/[\\^$.*+?()[\]{}|\/]/g, '\\$&'))) return true;
    if (q) {
      if (q.max > q.min && stack.length > 0) stack[stack.length - 1]!.hasRepeat = true;
      i = q.end - 1;
      if (pattern[i + 1] === '?' || pattern[i + 1] === '+') i++;
    }
  }
  return false;
}
export const TYPE_KEYS: Record<string, readonly string[]> = {
  string: ['format', 'min', 'max', 'trim', 'lowercase', 'uppercase', 'pattern'],
  number: ['min', 'max'],
  int: ['min', 'max'],
  boolean: [],
  date: [],
  timestamp: [],
  unknown: [],
  enum: ['values', 'transitions'],
  ref: ['target'],
  array: ['item', 'min', 'max'],
  record: ['value'],
  object: ['fields'],
  union: ['discriminator', 'variants'],
  vector: ['dimension', 'distanceMeasure'],
};
export const RESERVED_TYPE_NAMES = [...Object.keys(TYPE_KEYS), 'null'];

/** Validates a dot-separated collection path such as `users` or `users.posts`. */
export function refTarget(value: unknown, path: string): string {
  if (
    typeof value !== 'string' ||
    value === '' ||
    value.split('.').some(segment => !isValidPathSegment(segment) || !isSafeFieldName(segment))
  ) {
    fail('expected a ref target of dot-separated collection names (e.g. "users" or "users.posts")', path);
  }
  return value;
}

export function fail(message: string, path: string): never {
  throw new YamlModelError(message, path);
}

export const isMap = (value: unknown): value is YamlMap =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export const isOneOf = <T extends string>(list: readonly T[], value: unknown): value is T =>
  (list as readonly unknown[]).includes(value);

export const MAX_LITERAL_DEPTH = 64;

export function asMap(value: unknown, path: string): YamlMap {
  if (!isMap(value)) fail('expected a mapping', path);
  if (Object.hasOwn(value, '__proto__')) fail('"__proto__" is not an allowed key', path);
  return value;
}

export function checkLiteralValue(
  value: unknown,
  path: string,
  name: string,
  ancestors = new Set<object>(),
  depth = 0,
): void {
  if (depth > MAX_LITERAL_DEPTH) fail(`${name} value exceeds maximum nesting depth of ${MAX_LITERAL_DEPTH}`, path);
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) fail('expected a finite number', path);
    return;
  }
  if (typeof value !== 'object') fail('expected a YAML literal', path);
  if (ancestors.has(value)) fail(`circular ${name} value`, path);
  ancestors.add(value);
  const entries = Object.entries(Array.isArray(value) ? value : asMap(value, path));
  for (const [key, child] of entries) checkLiteralValue(child, `${path}.${key}`, name, ancestors, depth + 1);
  ancestors.delete(value);
}

export function assertKeys(map: YamlMap, allowed: readonly string[], path: string): void {
  for (const key of Object.keys(map)) {
    if (!allowed.includes(key)) fail(`unknown option "${key}"`, `${path}.${key}`);
  }
}

export function optional<T>(map: YamlMap, key: string, type: 'boolean' | 'string' | 'number', path: string): T | undefined {
  const value = map[key];
  if (value === undefined) return undefined;
  if (typeof value !== type || (type === 'number' && !Number.isFinite(value))) {
    fail(`expected a ${type}`, `${path}.${key}`);
  }
  return value as T;
}

/** Drops undefined entries so results satisfy exactOptionalPropertyTypes. */
export function compact<T extends object>(object: { [K in keyof T]: T[K] | undefined }): T {
  return Object.fromEntries(Object.entries(object).filter(([, value]) => value !== undefined)) as T;
}

/** Whether `value` is assignable to the schema's output type and satisfies its constraints, so the generated default compiles and parses. */
export function matches(spec: FieldSpec, value: unknown, path?: string): boolean {
  if (value === null) return spec.nullable === true || spec.kind === 'unknown';
  switch (spec.kind) {
    case 'string': {
      if (typeof value !== 'string') return false;
      let normalized = value;
      if (spec.trim) normalized = normalized.trim();
      if (spec.lowercase) normalized = normalized.toLowerCase();
      if (spec.uppercase) normalized = normalized.toUpperCase();
      if (spec.min !== undefined && normalized.length < spec.min) return false;
      if (spec.max !== undefined && normalized.length > spec.max) return false;
      if (spec.format !== undefined && !FORMAT_CHECKS[spec.format].test(normalized)) return false;
      if (spec.pattern !== undefined) {
        if (hasUnsafeQuantifiers(spec.pattern)) {
          throw new YamlModelError('pattern contains unsafe nested quantifiers and cannot validate default', path);
        }
        if (!new RegExp(spec.pattern).test(normalized)) return false;
      }
      return true;
    }
    case 'number':
      if (typeof value !== 'number' || !Number.isFinite(value)) return false;
      if (spec.min !== undefined && value < spec.min) return false;
      if (spec.max !== undefined && value > spec.max) return false;
      return true;
    case 'int':
      if (typeof value !== 'number' || !Number.isInteger(value)) return false;
      if (spec.min !== undefined && value < spec.min) return false;
      if (spec.max !== undefined && value > spec.max) return false;
      return true;
    case 'boolean': return typeof value === 'boolean';
    case 'ref': return typeof value === 'string' && value !== '';
    case 'vector':
      return Array.isArray(value) && value.length === spec.dimension &&
        value.every(item => typeof item === 'number' && Number.isFinite(item));
    case 'enum': return isOneOf(spec.values, value);
    case 'unknown': return true;
    case 'array':
      if (!Array.isArray(value)) return false;
      if (spec.min !== undefined && value.length < spec.min) return false;
      if (spec.max !== undefined && value.length > spec.max) return false;
      return value.every(item => matches(spec.item, item, path));
    case 'record': return isMap(value) && Object.values(value).every(item => matches(spec.value, item, path));
    case 'object': return isMap(value) && matchesFields(spec.fields, value, path);
    case 'union': {
      if (!isMap(value)) return false;
      const { [spec.discriminator]: tag, ...rest } = value;
      const fields = typeof tag === 'string' && Object.hasOwn(spec.variants, tag) ? spec.variants[tag] : undefined;
      return fields !== undefined && matchesFields(fields, rest, path);
    }
    default: return false; // date and timestamp have no literal form
  }
}

export function matchesFields(fields: Fields, value: YamlMap, path?: string): boolean {
  return Object.keys(value).every(key => Object.hasOwn(fields, key)) &&
    Object.entries(fields).every(([key, field]) => Object.hasOwn(value, key)
      ? matches(field, value[key], path)
      : field.optional === true && field.default === undefined);
}

/**
 * Recursively normalizes enum scalar defaults across nested containers, and
 * (when `normalizeStrings` is true, the default) also applies string
 * `trim`/`lowercase`/`uppercase` transforms.
 */
export function normalizeDefaultValue(
  spec: FieldSpec,
  value: unknown,
  options: { readonly normalizeStrings?: boolean } = {},
): unknown {
  const normalizeStrings = options.normalizeStrings ?? true;
  const walk = (current: FieldSpec, val: unknown, ancestors: Set<object>, depth: number): unknown => {
    if (val === null || val === undefined || depth > MAX_LITERAL_DEPTH) return val;
    switch (current.kind) {
      case 'string': {
        if (!normalizeStrings || typeof val !== 'string') return val;
        let result = val;
        if (current.trim) result = result.trim();
        if (current.lowercase) result = result.toLowerCase();
        if (current.uppercase) result = result.toUpperCase();
        return result;
      }
      case 'enum':
        return typeof val === 'boolean' || (typeof val === 'number' && Number.isFinite(val))
          ? String(val)
          : val;
      case 'array': {
        if (!Array.isArray(val) || ancestors.has(val)) return val;
        ancestors.add(val);
        try {
          return val.map(item => walk(current.item, item, ancestors, depth + 1));
        } finally {
          ancestors.delete(val);
        }
      }
      case 'record': {
        if (!isMap(val) || ancestors.has(val)) return val;
        ancestors.add(val);
        try {
          return Object.fromEntries(
            Object.entries(val).map(([key, item]) => [key, walk(current.value, item, ancestors, depth + 1)]),
          );
        } finally {
          ancestors.delete(val);
        }
      }
      case 'object': {
        if (!isMap(val) || ancestors.has(val)) return val;
        ancestors.add(val);
        try {
          return Object.fromEntries(
            Object.entries(val).map(([key, item]) => {
              const child = Object.hasOwn(current.fields, key) ? current.fields[key] : undefined;
              return [key, child ? walk(child, item, ancestors, depth + 1) : item];
            }),
          );
        } finally {
          ancestors.delete(val);
        }
      }
      case 'union': {
        if (!isMap(val) || ancestors.has(val)) return val;
        const tag = val[current.discriminator];
        const fields = typeof tag === 'string' && Object.hasOwn(current.variants, tag) ? current.variants[tag] : undefined;
        if (!fields) return val;
        ancestors.add(val);
        try {
          return Object.fromEntries(
            Object.entries(val).map(([key, item]) => {
              const child = Object.hasOwn(fields, key) ? fields[key] : undefined;
              return [key, child ? walk(child, item, ancestors, depth + 1) : item];
            }),
          );
        } finally {
          ancestors.delete(val);
        }
      }
      default: return val;
    }
  };
  return walk(spec, value, new Set(), 0);
}

export function withDefault(spec: FieldSpec, value: unknown, path: string): FieldSpec {
  if (value === undefined) return spec;
  checkLiteralValue(value, path, 'default');
  // Preserve raw string defaults in the AST while still aligning nested enum scalar defaults.
  const normalized = normalizeDefaultValue(spec, value, { normalizeStrings: false });
  if (!matches(spec, normalized, path)) {
    fail(`default ${JSON.stringify(value)} does not match type "${spec.kind}" or its constraints`, path);
  }
  return { ...spec, default: normalized };
}

/** Splits on `separator` outside quotes (respecting backslash escapes) and parentheses. */
export function split(text: string, separator: ',' | '='): string[] {
  const parts = [''];
  let depth = 0;
  let quote = '';
  let escaped = false;
  for (const char of text) {
    if (quote) {
      if (escaped) {
        escaped = false;
      } else if (char === '\\') {
        escaped = true;
      } else if (char === quote) {
        quote = '';
      }
    } else if (char === '"' || char === "'") {
      quote = char;
    } else if (char === '(') {
      depth++;
    } else if (char === ')') {
      depth--;
    } else if (char === separator && depth === 0) {
      parts.push('');
      continue;
    }
    parts[parts.length - 1] += char;
  }
  return parts.map(part => part.trim());
}

/** Unquotes a single- or double-quoted string literal, handling backslash escapes. */
export function unquote(text: string): string | undefined {
  if (text.length < 2) return undefined;
  const quote = text[0];
  if (quote !== '"' && quote !== "'") return undefined;
  let result = '';
  let escaped = false;
  for (let i = 1; i < text.length; i++) {
    const char = text[i]!;
    if (escaped) {
      if (char === '\\' || char === '"' || char === "'") result += char;
      else if (char === 'n') result += '\n';
      else if (char === 'r') result += '\r';
      else if (char === 't') result += '\t';
      else if (char === 'u') {
        const hex = text.slice(i + 1, i + 5);
        if (/^[\da-fA-F]{4}$/.test(hex)) {
          result += String.fromCharCode(parseInt(hex, 16));
          i += 4;
        } else {
          result += `\\${char}`;
        }
      } else {
        result += `\\${char}`;
      }
      escaped = false;
      continue;
    }
    if (char === '\\') {
      escaped = true;
      continue;
    }
    if (char === quote) {
      return i === text.length - 1 ? result : undefined;
    }
    result += char;
  }
  return undefined;
}

export function enumValues(values: unknown, path: string): string[] {
  if (
    !Array.isArray(values) ||
    values.length === 0 ||
    values.some(v => v === '' || v === null || v === undefined || typeof v === 'object' || (typeof v === 'number' && !Number.isFinite(v)))
  ) {
    fail('enum needs a non-empty list of finite scalar values', path);
  }
  const strings = values.map(String);
  if (new Set(strings).size !== strings.length) fail('enum values must be unique', path);
  return strings;
}

export function parseLiteral(text: string, spec: FieldSpec, path: string): unknown {
  const quoted = unquote(text);
  if (quoted !== undefined) return quoted;
  if (text === 'null') {
    if (spec.kind === 'enum' && !spec.nullable && spec.values.includes('null')) return 'null';
    return null;
  }
  if (text === '[]') return [];
  const bare = /^[\p{ID_Start}_][\p{ID_Continue}-]*$/u.test(text);
  const numeric = /^-?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?$/.test(text);
  if (!bare && !numeric) fail(`invalid default literal "${text}"`, path);
  // `enum(true, false) = true` and `string = 1` mean the string, not the boolean or number.
  if (spec.kind === 'string' || spec.kind === 'enum') return text;
  if (text === 'true' || text === 'false') return text === 'true';
  return numeric ? Number(text) : text;
}

export function dynamicField(spec: FieldSpec, path: string): FieldSpec {
  const check = (current: FieldSpec, at: string): void => {
    if (current.index === false) fail('index exemptions require a static field path', `${at}.index`);
    if (current.ttl === true) fail('TTL requires a static field path', `${at}.ttl`);
    if (current.readOnly === true) fail('readOnly requires a static field path', `${at}.readOnly`);
    if (current.immutable === true) fail('immutable requires a static field path', `${at}.immutable`);
    if (current.createOnly === true) fail('createOnly requires a static field path', `${at}.createOnly`);
    if (current.kind === 'object') {
      for (const [key, child] of Object.entries(current.fields)) check(child, `${at}.fields.${key}`);
    } else if (current.kind === 'union') {
      for (const [tag, variant] of Object.entries(current.variants)) {
        for (const [key, child] of Object.entries(variant)) check(child, `${at}.variants.${tag}.${key}`);
      }
    } else if (current.kind === 'array') {
      check(current.item, `${at}.item`);
    } else if (current.kind === 'record') {
      check(current.value, `${at}.value`);
    }
  };
  check(spec, path);
  return spec;
}

const MAX_TYPE_DEPTH = 64;

export function parseType(text: string, path: string, resolve: Resolve, depth = 0): FieldSpec {
  if (depth > MAX_TYPE_DEPTH) fail(`type exceeds maximum nesting depth of ${MAX_TYPE_DEPTH}`, path);
  let type = text.trim();
  const modifiers: { optional?: true; nullable?: true } = {};
  for (;;) {
    const nullable = /\|\s*null$/.exec(type);
    if (type.endsWith('?')) {
      modifiers.optional = true;
      type = type.slice(0, -1).trim();
    } else if (nullable) {
      modifiers.nullable = true;
      type = type.slice(0, nullable.index).trim();
    } else break;
  }
  if (type.endsWith('[]')) {
    const itemPath = `${path}.item`;
    return { kind: 'array', item: dynamicField(parseType(type.slice(0, -2), itemPath, resolve, depth + 1), itemPath), ...modifiers };
  }
  if (isOneOf(PRIMITIVES, type)) return { kind: type, ...modifiers };

  const [, call, argument = ''] = /^(\w+)\s*\((.*)\)$/.exec(type) ?? [];
  if (call === 'string') {
    const format = argument.trim();
    if (!isOneOf(FORMATS, format)) fail(`unknown string format "${format}"`, path);
    return { kind: 'string', format, ...modifiers };
  }
  if (call === 'ref') return { kind: 'ref', target: refTarget(argument.trim(), path), ...modifiers };
  if (call === 'enum') {
    const values = split(argument, ',').map(value => {
      if (value.startsWith('"') || value.startsWith("'")) {
        const parsed = unquote(value);
        if (parsed === undefined) fail(`unclosed or invalid quoted enum value "${value}"`, path);
        return parsed;
      }
      return value;
    });
    return { kind: 'enum', values: enumValues(values, path), ...modifiers };
  }
  if (call === 'vector') {
    const dimensionArg = argument.trim();
    if (!/^\d+$/.test(dimensionArg)) {
      fail(`vector dimension must be an integer between 1 and 2048`, path);
    }
    const dimension = Number(dimensionArg);
    if (!Number.isSafeInteger(dimension) || dimension < 1 || dimension > 2048) {
      fail(`vector dimension must be an integer between 1 and 2048`, path);
    }
    return { kind: 'vector', dimension, ...modifiers };
  }
  if (call === 'record') {
    const valuePath = `${path}.value`;
    return { kind: 'record', value: dynamicField(parseType(argument, valuePath, resolve, depth + 1), valuePath), ...modifiers };
  }
  const named = resolve(type);
  if (named) return { ...named, ...modifiers };
  return fail(`unknown type "${text}"`, path);
}

export function parseShorthand(text: string, path: string, resolve: Resolve): FieldSpec {
  const [type = '', literal, ...rest] = split(text, '=');
  if (rest.length > 0) fail(`more than one default in "${text}"`, path);
  const spec = parseType(type, path, resolve);
  return literal === undefined ? spec : withDefault(spec, parseLiteral(literal, spec, path), path);
}
