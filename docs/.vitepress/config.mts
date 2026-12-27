import { defineConfig } from 'vitepress';
import { withMermaid } from 'vitepress-plugin-mermaid';

const repoUrl = 'https://github.com/BlueHeartsWorkShop/typed-firestore-odm';

export default withMermaid(
  defineConfig({
    base: '/typed-firestore-odm/',
    cleanUrls: true,
    lastUpdated: true,

    rewrites: {
      ':page.ko.md': 'ko/:page.md',
    },

    head: [
      ['meta', { name: 'theme-color', content: '#f59e0b' }],
    ],

    locales: {
      root: {
        label: 'English',
        lang: 'en-US',
        title: 'typed-firestore-odm',
        description:
          'Type-safe Firestore ODM with Standard Schema v1, converter pipelines, and Admin/Web/Memory adapters.',
        themeConfig: {
          nav: [
            { text: 'Guide', link: '/architecture', activeMatch: '^/(architecture|converters|adapters)' },
            {
              text: 'Production Manuals',
              link: '/schemas-and-migrations',
              activeMatch: '^/(schemas-and-migrations|queries-and-performance|transactions-and-errors|testing)',
            },
            { text: 'API Reference', link: '/api', activeMatch: '^/api' },
            { text: 'Releasing', link: '/releasing' },
          ],
          sidebar: [
            {
              text: 'Guide',
              items: [
                { text: 'Architecture', link: '/architecture' },
                { text: 'Converters', link: '/converters' },
                { text: 'Adapters', link: '/adapters' },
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
          'Standard Schema v1, 컨버터 파이프라인, Admin/Web/Memory 어댑터를 지원하는 타입 안전 Firestore ODM.',
        themeConfig: {
          nav: [
            { text: '가이드', link: '/ko/architecture', activeMatch: '^/ko/(architecture|converters|adapters)' },
            {
              text: '프로덕션 매뉴얼',
              link: '/ko/schemas-and-migrations',
              activeMatch: '^/ko/(schemas-and-migrations|queries-and-performance|transactions-and-errors|testing)',
            },
            { text: 'API 레퍼런스', link: '/ko/api', activeMatch: '^/ko/api' },
            { text: '릴리스', link: '/ko/releasing' },
          ],
          sidebar: [
            {
              text: '가이드',
              items: [
                { text: '아키텍처', link: '/ko/architecture' },
                { text: '컨버터', link: '/ko/converters' },
                { text: '어댑터', link: '/ko/adapters' },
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
