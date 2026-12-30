import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createMemoryAdapter, defineModel } from '../../src';
import { applyComputed, applyDerive, compileTemplate } from '../../src/converters/derive';
import { defineDatabaseFromYaml } from '../../src/yaml';

describe('declarative computed, derive, and composite key', () => {
  it('supports all derive operations, dot-notation paths, missing/non-string guards, and compileTemplate', () => {
    const base = { title: '  Hello, Café! Hello  ' };
    expect(applyDerive(base, undefined, false)).toBe(base);
    expect(applyDerive(base, {}, false)).toBe(base);

    const result = applyDerive({
      title: '  Hello, World!!  ',
      dashed: '---foo---   bar---',
      unicodeText: '안녕 세계! Hello',
      longWord: 'a'.repeat(40),
      nullField: null,
      profile: { first: 'Ada', last: 'Lovelace' },
      count: 42,
    }, {
      lower: { from: 'title', op: 'lowercase' },
      upper: { from: 'title', op: 'uppercase' },
      trimmed: { from: 'title', op: 'trim' },
      slug: { from: 'title', op: 'slug' },
      tokens: { from: 'title', op: 'tokens' },
      prefixes: { from: 'title', op: 'prefixes' },
      longPrefix: { from: 'longWord', op: 'prefixes' },
      fullName: { from: ['profile.first', 'profile.last'], op: 'concat' },
      csvName: { from: ['profile.first', 'missing', 'nullField', 'profile.last'], op: 'concat', separator: '-' },
      fromNonString: { from: 'count', op: 'lowercase' },
      fromMissing: { from: 'absent', op: 'slug' },
      fromNestedLower: { from: 'profile.first', op: 'lowercase' },
      fromDashSlug: { from: 'dashed', op: 'slug' },
      fromUnicodeTokens: { from: 'unicodeText', op: 'tokens' },
    }, true);

    expect(result).toMatchObject({
      lower: '  hello, world!!  ',
      upper: '  HELLO, WORLD!!  ',
      trimmed: 'Hello, World!!',
      slug: 'hello-world',
      tokens: ['hello', 'world'],
      fullName: 'Ada Lovelace',
      csvName: 'Ada-Lovelace',
      fromNestedLower: 'ada',
      fromDashSlug: 'foo-bar',
      fromUnicodeTokens: ['안녕', '세계', 'hello'],
    });
    expect(result.prefixes).toContain('h');
    expect(result.prefixes).toContain('hello');
    expect(result.prefixes).toContain('world');
    expect((result.longPrefix as string[]).length).toBe(32);
    expect('fromNonString' in result).toBe(false);
    expect('fromMissing' in result).toBe(false);

    // Non-dot missing source should not match
    expect(applyDerive({ a: 1 }, { x: { from: 'missing', op: 'slug' } }, true)).toEqual({ a: 1 });
    // Chained derive reads from previously derived value on copy
    const chained = applyDerive({ name: '  Ada Byron  ' }, {
      clean: { from: 'name', op: 'trim' },
      slug: { from: 'clean', op: 'slug' },
    }, false);
    expect(chained.slug).toBe('ada-byron');

    // No source present returns original object reference
    const untouched = { unrelated: 1 };
    expect(applyDerive(untouched, { slug: { from: 'title', op: 'slug' } }, true)).toBe(untouched);

    // applyComputed guards
    expect(applyComputed(untouched, undefined)).toBe(untouched);
    expect(applyComputed(untouched, {})).toBe(untouched);
    expect(applyComputed(null as any, { a: () => 1 })).toBeNull();
    expect(applyComputed({ a: 2 }, { doubled: d => d.a * 2, plusOne: d => d.doubled + 1 })).toEqual({
      a: 2,
      doubled: 4,
      plusOne: 5,
    });

    // compileTemplate with nested path, null, and undefined
    const tpl = compileTemplate('${user.name} <${user.email}> [${missing}/${empty}]');
    expect(tpl({ user: { name: 'Ada', email: 'a@b.co' }, empty: null })).toBe('Ada <a@b.co> [/]');
  });

  it('computes derived write fields, read-only computed fields, and deterministic composite keys', async () => {
    const Post = defineModel({
      name: 'posts',
      key: ['orgId', 'slug'],
      derive: {
        slug: { from: 'title', op: 'slug' },
        searchTokens: { from: 'title', op: 'tokens' },
      },
      computed: {
        label: (doc: { orgId: string; title: string }) => `[${doc.orgId}] ${doc.title}`,
      },
      schema: z.object({
        orgId: z.string(),
        title: z.string(),
        slug: z.string(),
        searchTokens: z.array(z.string()),
      }),
    });

    const col = Post.collection(createMemoryAdapter());
    const created = await col.create({
      orgId: 'acme',
      title: 'Hello World!',
      slug: '',
      searchTokens: [],
    });
    expect(created.id).toBe('acme:hello-world');
    expect(await col.docByKey({ orgId: 'acme', slug: 'hello-world' }).get()).toMatchObject({
      id: 'acme:hello-world',
      slug: 'hello-world',
      searchTokens: ['hello', 'world'],
      label: '[acme] Hello World!',
    });

    await created.update({ title: 'Updated Title' });
    expect(await created.get()).toMatchObject({
      slug: 'updated-title',
      searchTokens: ['updated', 'title'],
      label: '[acme] Updated Title',
    });
  });

  it('supports computed templates, derive, and key templates in YAML runtime loader', async () => {
    const db = defineDatabaseFromYaml(`
models:
  users:
    key: "\${orgId}:\${handle}"
    derive:
      handle: { from: name, op: slug }
    computed:
      display: "\${name} (@\${handle})"
    fields:
      orgId: string
      name: string
      handle: string
`, createMemoryAdapter());

    const doc = await db.collections.users!.create({ orgId: 'org1', name: 'Ada Lovelace', handle: 'tmp' });
    expect(doc.id).toBe('org1:ada-lovelace');
    expect(await db.collections.users!.docByKey({ orgId: 'org1', handle: 'ada-lovelace' }).get()).toMatchObject({
      handle: 'ada-lovelace',
      display: 'Ada Lovelace (@ada-lovelace)',
    });
  });
});
