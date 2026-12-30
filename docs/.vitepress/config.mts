import { defineConfig } from 'vitepress';
import { withMermaid } from 'vitepress-plugin-mermaid';

const repoUrl = 'https://github.com/BlueHeartsWorkShop/typed-firestore-odm';
const siteUrl = 'https://blueheartsworkshop.github.io/typed-firestore-odm';
const ogImageUrl = `${siteUrl}/og-image.png`;
const seoKeywords =
  '@blueheartsworkshop/typed-firestore-odm, typed-firestore-odm, firestore, firebase, firestore odm, typescript, standard schema, zod, valibot, arktype, yaml-first, yaml, zero-codegen, vite, vite-plugin, browser, edge, dts, firebase admin, firebase web sdk, cursor pagination, schema validation, nosql, orm, init, generate, validate, seed';

const jsonLd = JSON.stringify({
  '@context': 'https://schema.org',
  '@type': 'SoftwareSourceCode',
  name: '@blueheartsworkshop/typed-firestore-odm',
  alternateName: 'typed-firestore-odm',
  softwareVersion: '0.6.0',
  description:
    'Type-safe, YAML-First Firestore ODM for TypeScript with zero-codegen static typing (--types-only, Register), browser/edge runtime (./yaml/runtime), Vite plugin (./vite), Standard Schema v1 (Zod, Valibot, ArkType), converter pipelines, cursor pagination, and Admin/Web/Memory adapters.',
  url: `${siteUrl}/`,
  codeRepository: repoUrl,
  programmingLanguage: 'TypeScript',
  runtimePlatform: 'Node.js >= 20, Browser, Edge',
  license: 'https://opensource.org/licenses/MIT',
  author: {
    '@type': 'Organization',
    name: 'BlueHeartsWorkShop',
    url: 'https://github.com/BlueHeartsWorkShop',
  },
  keywords: [
    'firestore',
    'firebase',
    'odm',
    'typescript',
    'standard-schema',
    'zod',
    'valibot',
    'arktype',
    'yaml-first',
    'yaml',
    'zero-codegen',
    'vite',
    'vite-plugin',
    'edge',
    'browser',
    'dts',
    'firebase-admin',
    'init',
    'generate',
    'validate',
    'seed',
  ],
});

export default withMermaid(
  defineConfig({
    base: '/typed-firestore-odm/',
    cleanUrls: true,
    lastUpdated: true,

    sitemap: {
      hostname: `${siteUrl}/`,
    },

    rewrites: {
      ':page.ko.md': 'ko/:page.md',
    },

    head: [
      ['link', { rel: 'icon', type: 'image/svg+xml', href: '/typed-firestore-odm/favicon.svg' }],
      ['link', { rel: 'preconnect', href: 'https://fonts.googleapis.com' }],
      ['link', { rel: 'preconnect', href: 'https://fonts.gstatic.com', crossorigin: '' }],
      [
        'link',
        {
          rel: 'stylesheet',
          href: 'https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&family=JetBrains+Mono:wght@400;500;600&display=swap',
        },
      ],
      ['meta', { name: 'theme-color', content: '#f59e0b' }],
      ['meta', { name: 'keywords', content: seoKeywords }],
      ['meta', { name: 'author', content: 'BlueHeartsWorkShop' }],
      ['meta', { property: 'og:site_name', content: 'typed-firestore-odm' }],
      ['meta', { property: 'og:image', content: ogImageUrl }],
      ['meta', { property: 'og:image:width', content: '1200' }],
      ['meta', { property: 'og:image:height', content: '630' }],
      ['meta', { property: 'og:image:alt', content: 'typed-firestore-odm — Type-safe Firestore ODM for TypeScript' }],
      ['meta', { name: 'twitter:card', content: 'summary_large_image' }],
      ['meta', { name: 'twitter:image', content: ogImageUrl }],
      ['script', { type: 'application/ld+json' }, jsonLd],
    ],

    transformHead({ pageData, title, description }) {
      const relativePath = pageData.relativePath
        .replace(/(?:^|\/)index\.md$/, '')
        .replace(/\.md$/, '');
      const cleanPath = relativePath ? `/${relativePath}` : '/';
      const isKo = cleanPath === '/ko' || cleanPath.startsWith('/ko/');
      const enPath = isKo ? (cleanPath.replace(/^\/ko/, '') || '/') : cleanPath;
      const koPath = enPath === '/' ? '/ko/' : `/ko${enPath}`;
      const canonicalPath = isKo ? koPath : enPath;
      const canonicalUrl = `${siteUrl}${canonicalPath}`;
      const enUrl = `${siteUrl}${enPath}`;
      const koUrl = `${siteUrl}${koPath}`;

      return [
        ['link', { rel: 'canonical', href: canonicalUrl }],
        ['link', { rel: 'alternate', hreflang: 'en', href: enUrl }],
        ['link', { rel: 'alternate', hreflang: 'ko', href: koUrl }],
        ['link', { rel: 'alternate', hreflang: 'x-default', href: enUrl }],
        ['meta', { property: 'og:type', content: enPath === '/' ? 'website' : 'article' }],
        ['meta', { property: 'og:url', content: canonicalUrl }],
        ['meta', { property: 'og:title', content: title }],
        ['meta', { property: 'og:description', content: description }],
        ['meta', { property: 'og:locale', content: isKo ? 'ko_KR' : 'en_US' }],
        ['meta', { property: 'og:locale:alternate', content: isKo ? 'en_US' : 'ko_KR' }],
        ['meta', { name: 'twitter:title', content: title }],
        ['meta', { name: 'twitter:description', content: description }],
      ];
    },

    locales: {
      root: {
        label: 'English',
        lang: 'en-US',
        title: 'typed-firestore-odm',
        description:
          'Type-safe, YAML-First Firestore ODM with zero-codegen static typing (--types-only, Register), browser/edge runtime (./yaml/runtime), Vite plugin (./vite), Standard Schema v1, and Admin/Web/Memory adapters.',
        themeConfig: {
          nav: [
            { text: 'Guide', link: '/architecture', activeMatch: '^/(architecture|converters|adapters|yaml-codegen|recipes|comparison)' },
            {
              text: 'Manuals',
              link: '/schemas-and-migrations',
              activeMatch: '^/(schemas-and-migrations|queries-and-performance|transactions-and-errors|testing)',
            },
            { text: 'Playground', link: '/playground', activeMatch: '^/playground' },
            { text: 'API', link: '/api', activeMatch: '^/api' },
            {
              text: 'v0.6.0',
              items: [
                { text: 'Changelog', link: `${repoUrl}/blob/main/CHANGELOG.md` },
                { text: 'GitHub Releases', link: `${repoUrl}/releases` },
                { text: 'npm Package', link: 'https://www.npmjs.com/package/@blueheartsworkshop/typed-firestore-odm' },
                { text: 'Releasing Guide', link: '/releasing' },
              ],
            },
          ],
          sidebar: [
            {
              text: 'Guide',
              items: [
                { text: 'Architecture', link: '/architecture' },
                { text: 'Converters', link: '/converters' },
                { text: 'Adapters', link: '/adapters' },
                { text: 'YAML-First Guide', link: '/yaml-codegen' },
                { text: 'Recipes', link: '/recipes' },
                { text: 'Playground', link: '/playground' },
                { text: 'Comparison', link: '/comparison' },
              ],
            },
            {
              text: 'Production Manuals',
              items: [
                { text: 'Schemas & Migrations', link: '/schemas-and-migrations' },
                { text: 'Queries & Performance', link: '/queries-and-performance' },
                { text: 'Transactions & Errors', link: '/transactions-and-errors' },
                { text: 'Testing & Benchmarks', link: '/testing' },
              ],
            },
            {
              text: 'Reference',
              items: [
                { text: 'API Reference', link: '/api' },
                { text: 'Releasing', link: '/releasing' },
              ],
            },
          ],
          editLink: {
            pattern: `${repoUrl}/edit/main/docs/:path`,
            text: 'Edit this page on GitHub',
          },
          footer: {
            message: 'Released under the MIT License.',
            copyright: 'Copyright © BlueHeartsWorkShop',
          },
        },
      },
      ko: {
        label: '한국어',
        lang: 'ko-KR',
        link: '/ko/',
        title: 'typed-firestore-odm',
        description:
          '제로-코드젠 정적 타입(--types-only, Register), 브라우저/Edge 런타임(./yaml/runtime), Vite 플러그인(./vite), Standard Schema v1, Admin/Web/Memory 어댑터를 지원하는 YAML-First 타입 안전 Firestore ODM.',
        themeConfig: {
          nav: [
            { text: '가이드', link: '/ko/architecture', activeMatch: '^/ko/(architecture|converters|adapters|yaml-codegen|recipes|comparison)' },
            {
              text: '매뉴얼',
              link: '/ko/schemas-and-migrations',
              activeMatch: '^/ko/(schemas-and-migrations|queries-and-performance|transactions-and-errors|testing)',
            },
            { text: '플레이그라운드', link: '/ko/playground', activeMatch: '^/ko/playground' },
            { text: 'API', link: '/ko/api', activeMatch: '^/ko/api' },
            {
              text: 'v0.6.0',
              items: [
                { text: '변경 이력 (Changelog)', link: `${repoUrl}/blob/main/CHANGELOG.ko.md` },
                { text: 'GitHub Releases', link: `${repoUrl}/releases` },
                { text: 'npm 패키지', link: 'https://www.npmjs.com/package/@blueheartsworkshop/typed-firestore-odm' },
                { text: '릴리스 가이드', link: '/ko/releasing' },
              ],
            },
          ],
          sidebar: [
            {
              text: '가이드',
              items: [
                { text: '아키텍처', link: '/ko/architecture' },
                { text: '컨버터', link: '/ko/converters' },
                { text: '어댑터', link: '/ko/adapters' },
                { text: 'YAML-First 가이드', link: '/ko/yaml-codegen' },
                { text: '레시피', link: '/ko/recipes' },
                { text: '플레이그라운드', link: '/ko/playground' },
                { text: '비교', link: '/ko/comparison' },
              ],
            },
            {
              text: '프로덕션 매뉴얼',
              items: [
                { text: '스키마와 마이그레이션', link: '/ko/schemas-and-migrations' },
                { text: '쿼리와 성능', link: '/ko/queries-and-performance' },
                { text: '트랜잭션과 에러', link: '/ko/transactions-and-errors' },
                { text: '테스트와 벤치마크', link: '/ko/testing' },
              ],
            },
            {
              text: '레퍼런스',
              items: [
                { text: 'API 레퍼런스', link: '/ko/api' },
                { text: '릴리스', link: '/ko/releasing' },
              ],
            },
          ],
          outline: {
            label: '이 페이지 목차',
          },
          docFooter: {
            prev: '이전 페이지',
            next: '다음 페이지',
          },
          lastUpdated: {
            text: '마지막 수정',
          },
          returnToTopLabel: '맨 위로',
          sidebarMenuLabel: '메뉴',
          darkModeSwitchLabel: '테마',
          editLink: {
            pattern: `${repoUrl}/edit/main/docs/:path`,
            text: 'GitHub에서 이 페이지 수정하기',
          },
          footer: {
            message: 'MIT 라이선스로 배포됩니다.',
            copyright: 'Copyright © BlueHeartsWorkShop',
          },
        },
      },
    },

    themeConfig: {
      logo: '/logo.svg',
      search: {
        provider: 'local',
      },
      socialLinks: [{ icon: 'github', link: repoUrl }],
    },

    markdown: {
      theme: {
        light: 'github-light',
        dark: 'github-dark',
      },
      config(md) {
        // Keep GitHub-native `./foo.ko.md` / `./foo.md` links in source markdown intact
        // while mapping them to VitePress rewritten routes (`:page.ko.md` -> `ko/:page.md`).
        md.core.ruler.after('inline', 'rewrite-bilingual-links', (state) => {
          const relativePath: string = state.env?.relativePath ?? '';
          const isKo = relativePath.startsWith('ko/') || relativePath.endsWith('.ko.md');
          for (const block of state.tokens) {
            if (block.type !== 'inline' || !block.children) continue;
            for (const token of block.children) {
              if (token.type !== 'link_open') continue;
              const href = token.attrGet('href');
              if (!href) continue;

              const koMatch = href.match(/^\.\/([^#?/]+)\.ko\.md([#?].*)?$/);
              if (koMatch) {
                const [, page, suffix = ''] = koMatch;
                token.attrSet('href', `/ko/${page}.md${suffix}`);
                continue;
              }

              if (isKo) {
                const enMatch = href.match(/^\.\/([^#?/]+)\.md([#?].*)?$/);
                if (enMatch) {
                  const [, page, suffix = ''] = enMatch;
                  token.attrSet('href', `/${page}.md${suffix}`);
                }
              }
            }
          }
        });
      },
    },
  }),
);
