import { describe, expect, it } from 'vitest';
import { generateFirestoreRules, generateTypeScript, parseModelsYaml } from '../../src/codegen';
import { hasUnsafeQuantifiers } from '../../src/codegen/shorthand';

describe('r16 codegen security fixes', () => {
  // ---- Fix 1: [P0-1] optional/bounded groups with max === 1 ----
  describe('P0-1: fixed-literal optional groups accumulate counts', () => {
    it('should reject (?:a)?(?:a)?(?:a)?(?:a)? repeated many times (counts >= 4)', () => {
      const pattern = '(?:a)?'.repeat(20);
      expect(hasUnsafeQuantifiers(pattern), pattern).toBe(true);
    });

    it('should allow safe patterns with leading separator', () => {
      for (const safe of [
        '^(?:-rc)?$',
        '^(?:\\.\\d+)?$',
        '^(?:\\.[a-z]+)?$',
        '^(?:-rc)?(?:-rc)?$',
        '^api(?:-v\\d+)?$',
      ]) {
        expect(hasUnsafeQuantifiers(safe), safe).toBe(false);
      }
    });

    it('should allow unguarded optional fixed-literal groups with < 4 reps', () => {
      expect(hasUnsafeQuantifiers('(?:a)?(?:a)?(?:a)?'), '(?:a)?(?:a)?(?:a)?').toBe(false);
    });

    it('should reject unguarded optional fixed-literal groups with >= 5 reps', () => {
      expect(hasUnsafeQuantifiers('(?:a)?'.repeat(5) + 'b')).toBe(true);
      expect(hasUnsafeQuantifiers('(?:a)?'.repeat(4) + 'b')).toBe(false);
    });
  });

  // ---- Fix 2: [P1-1] headCounts tracking when frame.reset is true ----
  describe('P1-1: headCounts tracking across group reset', () => {
    it('should reject a+a+a+(a+a+a+b) - parent counts + group headCounts >= 4', () => {
      expect(hasUnsafeQuantifiers('a+a+a+(a+a+a+b)'), 'a+a+a+(a+a+a+b)').toBe(true);
    });

    it('should reject (?:a+a+)(?:a+a+b) - nested groups with headCounts accumulation', () => {
      expect(hasUnsafeQuantifiers('(?:a+a+)(?:a+a+b)'), '(?:a+a+)(?:a+a+b)').toBe(true);
    });

    it('should allow ([a-z]+)([0-9]+)([a-z]+) - disjoint groups correctly separated', () => {
      expect(hasUnsafeQuantifiers('([a-z]+)([0-9]+)([a-z]+)'), '([a-z]+)([0-9]+)([a-z]+)').toBe(false);
    });

    it('should allow standard safe regexes', () => {
      for (const safe of [
        '^[a-z]+$',
        '^a+b+$',
        '^(.+)$',
        '^\\d{3}-\\d{2}-\\d{4}$',
        '^user/\\d+$',
      ]) {
        expect(hasUnsafeQuantifiers(safe), safe).toBe(false);
      }
    });
  });

  // ---- Fix 3: [P1-2] {min,} unbounded upper repeat ----
  describe('P1-2: {min,} unbounded upper repeat validation', () => {
    it('should reject nested repeats exceeding RE2_MAX_REPEAT through {0,}', () => {
      expect(() => {
        generateTypeScript(parseModelsYaml(`
models:
  docs:
    fields:
      s:
        type: string
        pattern: '(?:a{100}){11}{0,}'
      `));
      }).toThrow();
    });

    it('should allow {5} - exact repeat', () => {
      expect(() => {
        generateTypeScript(parseModelsYaml(`
models:
  docs:
    fields:
      s:
        type: string
        pattern: 'a{5}'
      `));
      }).not.toThrow();
    });

    it('should allow {0} - zero repeat (matches nothing, exact)', () => {
      expect(() => {
        generateTypeScript(parseModelsYaml(`
models:
  docs:
    fields:
      s:
        type: string
        pattern: 'a{0}'
      `));
      }).not.toThrow();
    });

    it('should allow standard safe patterns with repeats', () => {
      for (const safe of [
        '^a{1,3}$',
        '^a{3,5}$',
        '^a{2,4}b{1,3}$',
        '^https?://[a-z0-9-]+$',
        '^\\d{3,5}$',
      ]) {
        expect(() => {
          generateTypeScript(parseModelsYaml(`
models:
  docs:
    fields:
      s:
        type: string
        pattern: ${JSON.stringify(safe)}
      `));
        }).not.toThrow();
      }
    });
  });
  describe('R17 separator-guarded repeated groups', () => {
    it('allows linear-time separator-guarded patterns', () => {
      for (const safe of [
        '^[a-z]+(?:-[a-z]+)*$',
        '^[a-z]+(-[a-z]+)*$',
        '^[a-z0-9]+(?:_[a-z0-9]+)*$',
        '^(?:[A-Za-z0-9]+-)*[A-Za-z0-9]+$',
        '^[a-z]+(?:\\.[a-z]+)+$',
        '^(?:\\d{1,3}\\.){3}\\d{1,3}$',
        '^(?:[a-z]+\\.){1,3}[a-z]+$',
      ]) {
        expect(hasUnsafeQuantifiers(safe), safe).toBe(false);
      }
    });

    it('still rejects adversarial near-misses', () => {
      for (const bad of [
        '(a+)+', '([a-z]+)*', '(?:a+a+)*', '(?:-a+a+)*', '(?:a+-?)+', '(?:-a|-a)+',
        '(\\w+\\s?)+', '(?:a+b?)+', '(a|a)+', '(a|aa)+', '(?:a(?:\\.a)?)+',
        '(?:-[a-z]+)*'.repeat(4),
      ]) {
        expect(hasUnsafeQuantifiers(bad), bad).toBe(true);
      }
    });
  });
});
