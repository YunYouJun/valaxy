import type { PressTheme } from 'valaxy-theme-press'
import process from 'node:process'
import { defineValaxyConfig } from 'valaxy'
import { addonAlgolia } from 'valaxy-addon-algolia'
import { addonComponents } from 'valaxy-addon-components'
import { addonGirls } from 'valaxy-addon-girls'
import { addonGitLog } from 'valaxy-addon-git-log'
import { addonMermaid } from 'valaxy-addon-mermaid'
import { addonMeting } from 'valaxy-addon-meting'
import { addonTypeDoc } from 'valaxy-addon-typedoc'

import { localIconLoader } from 'vitepress-plugin-group-icons'

import pkg from '../packages/valaxy/package.json'
import { addons, getAddonDocsPath, officialAddons } from './data/addons'
import { themes } from './data/themes'

const COMMIT_ID = process.env.CF_PAGES_COMMIT_SHA || process.env.COMMIT_REF
const commitRef = COMMIT_ID?.slice(0, 8) || 'dev'

const safelist = [
  ...addons.map(addon => addon.icon),
  ...themes.map(theme => theme.icon),

  'i-ri-home-line',

  'i-ri-github-line',

  'i-ri-sparkle-line',
  'i-ri-file-copy-line',
  'i-ri-file-text-line',
  'i-ri-check-line',
  'i-ri-arrow-down-s-line',
  'i-ri-link',
  'i-ri-external-link-line',
  'i-ri-arrow-right-up-line',
  'i-ri-arrow-right-line',
  'i-ri-code-box-line',
  'i-ri-layout-masonry-line',
  'i-ri-puzzle-2-line',
  'i-ri-rocket-2-line',
  'i-ri-bubble-chart-line',
  'i-ri-heart-3-line',
  'i-ri-layout-grid-line',
  'i-ri-planet-line',
  'i-simple-icons-openai',
  'i-simple-icons-claude',
  'i-simple-icons-hexo',
  'i-simple-icons-vitepress',
  'i-simple-icons-hugo',
  'i-simple-icons-astro',
]

const themePressChildItems: PressTheme.SidebarItem[] = [
  { text: 'Config Reference', link: '/themes/press/config' },
  { text: 'Navigation And Sidebar', link: '/themes/press/sidebar-nav' },
  { text: 'Search And i18n', link: '/themes/press/search-i18n' },
  { text: 'Migrating From VitePress', link: '/themes/press/migration' },
]

const themeYunChildItems: PressTheme.SidebarItem[] = [
  { text: 'Config Reference', link: '/themes/yun/config' },
  { text: 'Layout And Visuals', link: '/themes/yun/layout' },
  { text: 'Widgets And Pages', link: '/themes/yun/widgets' },
  { text: 'Customization', link: '/themes/yun/customization' },
]

const themeOverviewItems: PressTheme.SidebarItem[] = [
  { text: 'nav.use-a-theme', link: '/themes/use' },
  { text: 'nav.write-a-theme', link: '/themes/write' },
  {
    text: 'Theme Press',
    link: '/themes/press',
    collapsed: true,
    items: themePressChildItems,
  },
  {
    text: 'Theme Yun',
    link: '/themes/yun',
    collapsed: true,
    items: themeYunChildItems,
  },
  { text: 'Arknights · AI example', link: '/themes/arknights' },
  { text: 'nav.themes-gallery', link: '/themes/gallery' },
]

const officialAddonLinks = [
  { text: 'Overview', link: '/addons/official' },
  ...officialAddons.map(addon => ({
    text: addon.name,
    link: getAddonDocsPath(addon, 'en')!,
  })),
]

const addonOverviewItems: PressTheme.SidebarItem[] = [
  { text: 'nav.why-need-addons', link: '/addons/why' },
  { text: 'nav.use-an-addon', link: '/addons/use' },
  { text: 'nav.write-an-addon', link: '/addons/write' },
  { text: 'nav.addons-gallery', link: '/addons/gallery' },
  {
    text: 'Official Addons',
    collapsed: false,
    items: officialAddonLinks,
  },
]

const defaultSidebar: PressTheme.SidebarEntry[] = [
  'getting-started',
  {
    text: 'category.guide',
    collapsed: false,
    items: [
      { text: 'How to Choose', link: '/guide/choose' },
      { text: 'VitePress as a blog', link: '/guide/vitepress' },
      { text: 'Commands', link: '/guide/commands/' },
      { text: 'Layout', link: '/guide/layout' },
      { text: 'Page', link: '/guide/page' },
      { text: 'Post', link: '/guide/post' },
      { text: 'Static draft preview', link: '/guide/preview' },
      { text: 'Markdown Extensions', link: '/guide/markdown' },
      { text: 'Split a Markdown article', link: '/guide/markdown-includes' },
      { text: 'Vue in Markdown', link: '/guide/markdown-vue' },
      { text: 'Components', link: '/guide/built-ins/' },
      { text: 'i18n', link: '/guide/i18n' },
      { text: 'Work with AI', link: '/guide/work-with-ai' },
      { text: 'SSR Compatibility', link: '/guide/ssr-compat' },
      { text: 'Best Practices', link: '/guide/best-pratice' },
      { text: 'FAQ', link: '/faq/' },
    ],
  },
  {
    text: 'category.config',
    collapsed: false,
    items: [
      {
        text: 'toc.base-config',
        link: '/guide/config/',
      },
      {
        text: 'toc.extend-config',
        link: '/guide/config/extend',
      },
      {
        text: 'toc.unocss-options',
        link: '/guide/config/unocss-options',
      },
    ],
  },
  'migration',
  'built-ins',
  'third',
  'custom',
  'examples',
  {
    text: 'nav.theme',
    items: themeOverviewItems,
  },
  {
    text: 'nav.addon',
    items: addonOverviewItems,
  },
  'dev',
  {
    text: 'nav.blog',
    link: '/posts/',
  },
]

const themePressSidebar: PressTheme.SidebarEntry[] = [
  {
    text: 'Theme Press',
    items: [
      { text: 'Overview', link: '/themes/press' },
      ...themePressChildItems,
    ],
  },
]

const themeYunSidebar: PressTheme.SidebarEntry[] = [
  {
    text: 'Theme Yun',
    items: [
      { text: 'Overview', link: '/themes/yun' },
      ...themeYunChildItems,
    ],
  },
]

const zhThemePressChildItems: PressTheme.SidebarItem[] = [
  { text: '配置参考', link: '/zh/themes/press/config' },
  { text: '导航栏与侧边栏', link: '/zh/themes/press/sidebar-nav' },
  { text: '搜索与多语言', link: '/zh/themes/press/search-i18n' },
  { text: '从 VitePress 迁移', link: '/zh/themes/press/migration' },
]

const zhThemeYunChildItems: PressTheme.SidebarItem[] = [
  { text: '配置参考', link: '/zh/themes/yun/config' },
  { text: '布局与视觉', link: '/zh/themes/yun/layout' },
  { text: '功能组件与页面', link: '/zh/themes/yun/widgets' },
  { text: '自定义', link: '/zh/themes/yun/customization' },
]

const zhThemeOverviewItems: PressTheme.SidebarItem[] = [
  { text: '使用主题', link: '/zh/themes/use' },
  { text: '编写主题', link: '/zh/themes/write' },
  {
    text: '主题 Press',
    link: '/zh/themes/press',
    collapsed: true,
    items: zhThemePressChildItems,
  },
  {
    text: '主题 Yun',
    link: '/zh/themes/yun',
    collapsed: true,
    items: zhThemeYunChildItems,
  },
  { text: 'Arknights · AI 示例', link: '/zh/themes/arknights' },
  { text: '主题橱窗', link: '/zh/themes/gallery' },
]

const zhOfficialAddonLinks = [
  { text: '概览', link: '/zh/addons/official' },
  ...officialAddons.map(addon => ({
    text: addon.name,
    link: getAddonDocsPath(addon, 'zh-CN')!,
  })),
]

const zhAddonOverviewItems: PressTheme.SidebarItem[] = [
  { text: '为什么需要插件？', link: '/zh/addons/why' },
  { text: '使用插件', link: '/zh/addons/use' },
  { text: '编写插件', link: '/zh/addons/write' },
  { text: '插件橱窗', link: '/zh/addons/gallery' },
  {
    text: '官方插件',
    collapsed: false,
    items: zhOfficialAddonLinks,
  },
]

const zhDefaultSidebar: PressTheme.SidebarEntry[] = [
  'getting-started',
  {
    text: '指南',
    collapsed: false,
    items: [
      { text: '如何选择', link: '/zh/guide/choose' },
      { text: 'VitePress 能做博客吗', link: '/zh/guide/vitepress' },
      { text: '命令行', link: '/zh/guide/commands/' },
      { text: '布局', link: '/zh/guide/layout' },
      { text: '页面', link: '/zh/guide/page' },
      { text: '文章', link: '/zh/guide/post' },
      { text: '静态草稿预览', link: '/zh/guide/preview' },
      { text: 'Markdown 扩展', link: '/zh/guide/markdown' },
      { text: '拆分与复用文章片段', link: '/zh/guide/markdown-includes' },
      { text: '在 Markdown 中使用 Vue', link: '/zh/guide/markdown-vue' },
      { text: '组件', link: '/zh/guide/built-ins/' },
      { text: '国际化', link: '/zh/guide/i18n' },
      { text: '与 AI 协作', link: '/zh/guide/work-with-ai' },
      { text: 'SSR 兼容性', link: '/zh/guide/ssr-compat' },
      { text: '最佳实践', link: '/zh/guide/best-pratice' },
      { text: '常见问题', link: '/zh/faq/' },
    ],
  },
  {
    text: '配置',
    collapsed: false,
    items: [
      {
        text: '基础配置',
        link: '/zh/guide/config/',
      },
      {
        text: '扩展配置',
        link: '/zh/guide/config/extend',
      },
      {
        text: 'UnoCSS 配置',
        link: '/zh/guide/config/unocss-options',
      },
    ],
  },
  'migration',
  'built-ins',
  'third',
  'custom',
  'examples',
  {
    text: '主题',
    items: zhThemeOverviewItems,
  },
  {
    text: '插件',
    items: zhAddonOverviewItems,
  },
  'dev',
  {
    text: '博客',
    link: '/zh/posts/',
  },
]

const zhThemePressSidebar: PressTheme.SidebarEntry[] = [
  {
    text: '主题 Press',
    items: [
      { text: '概览', link: '/zh/themes/press' },
      ...zhThemePressChildItems,
    ],
  },
]

const zhThemeYunSidebar: PressTheme.SidebarEntry[] = [
  {
    text: '主题 Yun',
    items: [
      { text: '概览', link: '/zh/themes/yun' },
      ...zhThemeYunChildItems,
    ],
  },
]

export default defineValaxyConfig<PressTheme.Config>({
  siteConfig: {
    title: 'VALAXY',
    url: 'https://valaxy.site',
    description: 'Valaxy is a next-generation static blog framework powered by Vue, Vite, and TypeScript.',

    search: {
      enable: true,
      provider: 'algolia',
    },
    encrypt: {
      enable: true,
    },

    mediumZoom: {
      enable: true,
    },

    lastUpdated: true,

    llms: {
      enable: true,
      files: true,
      include: ['**/*.md'],
      // API trees are one index link and are left out of llms-full.txt.
      // The bilingual guide prose is still larger than 100 KB, so the full
      // file stays the corpus and llms.txt stays the map. Symbol .md files remain.
      prompt: [
        'Valaxy is a Vue, Vite, and TypeScript static blog framework for writing and publishing a blog.',
        'Prefer these guides before the generated API reference.',
        '- Getting Started: https://valaxy.site/guide/getting-started.md',
        '- Why Valaxy: https://valaxy.site/guide/why.md',
        '- How to Choose: https://valaxy.site/guide/choose.md',
        '- Work with AI: https://valaxy.site/guide/work-with-ai.md',
        '- Migration: https://valaxy.site/migration.md',
        'Chinese guides use the same paths under /zh/. Symbol pages are not listed one by one; start at https://valaxy.site/api/ and open the linked Markdown files.',
      ].join('\n'),
      locales: ['zh'],
      featured: {
        title: 'Guides',
        paths: [
          '/guide/getting-started',
          '/guide/why',
          '/guide/choose',
          '/guide/work-with-ai',
          '/migration',
          '/zh/guide/getting-started',
          '/zh/guide/why',
          '/zh/guide/choose',
          '/zh/guide/work-with-ai',
          '/zh/migration',
        ],
      },
      sectionOrder: [
        'Guides',
        'Guide',
        'Migration',
        'Posts',
        'Themes',
        'Addons',
        'Examples',
        'Ecosystem',
        'Dev',
        'Guide (zh)',
        'Migration (zh)',
        'Posts (zh)',
        'Themes (zh)',
        'Addons (zh)',
        'Examples (zh)',
        'Ecosystem (zh)',
        'Dev (zh)',
        'Pages',
        'Pages (zh)',
        'Api',
        'Api (zh)',
      ],
      collapse: [
        {
          match: 'api/**/*.md',
          title: 'API Reference',
          href: '/api/',
          description: 'Generated TypeDoc reference. Each symbol is also published as Markdown under /api/.',
        },
        {
          match: 'zh/api/**/*.md',
          title: 'API 参考',
          href: '/zh/api/',
          description: '生成的 API 参考。各符号页面仍以 Markdown 发布在 /zh/api/ 下。',
        },
      ],
    },
  },

  addons: [
    addonTypeDoc({
      options: './typedoc.json',
      watch: ['../packages/valaxy/{client,node,types}/**/*.{ts,tsx,vue,json}', '../packages/@valaxyjs/utils/src/**/*.ts', '../tsconfig.json', '../pnpm-lock.yaml'],
      excludeIndex: true,
    }),
    addonAlgolia({
      appId: '7MV77DWO4A',
      apiKey: '9b9438ca112ab7c044c985c2daa1190b',
      indexName: 'valaxysite',
    }),
    addonComponents(),
    addonMermaid(),
    addonGirls(),
    addonMeting({
      global: false,
    }),
    addonGitLog({
      contributor: {
        strategy: 'prebuilt',
        // Seed GitHub username resolution from a small, committed cache so
        // builds make near-zero GitHub API calls (no rate-limit / token needed).
        githubCache: 'git-log-contributors.json',
      },
      repositoryUrl: 'https://github.com/YunYouJun/valaxy.git',
    }),
  ],

  theme: 'press',
  themeConfig: {
    logo: '/favicon.svg',
    colors: {
      // logo purple; theme-press derives its whole brand palette from it
      primary: '#7c3aed',
    },
    sidebar: {
      '/themes/press': themePressSidebar,
      '/themes/yun': themeYunSidebar,
      '/': defaultSidebar,
    },
    socialLinks: [
      { icon: 'i-ri-github-line', link: 'https://github.com/YunYouJun/valaxy', ariaLabel: 'Valaxy on GitHub' },
    ],
    nav: [
      {
        text: 'nav.guide',
        items: [
          {
            text: 'nav.getting-started',
            link: '/guide/getting-started',
          },
          {
            text: 'How to Choose',
            link: '/guide/choose',
          },
          {
            text: 'nav.migrate-from-other',
            link: '/migration/',
          },
        ],
      },
      {
        text: 'nav.config',
        link: '/guide/config/',
      },
      {
        text: 'API',
        link: '/api/',
      },
      {
        text: 'nav.theme',
        items: [
          {
            text: 'Theme Press',
            link: '/themes/press',
          },
          {
            text: 'Theme Yun',
            link: '/themes/yun',
          },
          {
            text: 'nav.use-a-theme',
            link: '/themes/use',
          },
          {
            text: 'nav.write-a-theme',
            link: '/themes/write',
          },
          {
            text: 'nav.themes-gallery',
            link: '/themes/gallery',
          },
        ],
      },
      {
        text: 'nav.addon',
        items: [
          {
            text: 'nav.why-need-addons',
            link: '/addons/why',
          },
          {
            text: 'nav.use-an-addon',
            link: '/addons/use',
          },
          {
            text: 'nav.write-an-addon',
            link: '/addons/write',
          },
          {
            text: 'nav.addons-gallery',
            link: '/addons/gallery',
          },
          {
            text: 'Official Addons',
            items: officialAddonLinks,
          },
        ],
      },
      {
        text: 'nav.ecosystem',
        items: [
          {
            text: 'nav.vscode',
            link: '/ecosystem/vscode',
          },
          {
            text: 'nav.client',
            link: '/ecosystem/client',
          },
          {
            text: 'nav.news',
            link: '/ecosystem/news',
          },
          {
            text: 'nav.community',
            link: '/ecosystem/community',
          },
          {
            text: 'nav.dev',
            link: '/dev',
          },
          {
            text: 'nav.blog',
            link: '/posts/',
          },
          {
            text: 'nav.examples.site',
            link: '/examples/site',
          },
        ],
      },
      {
        text: pkg.version,
        items: [
          {
            text: 'Valaxy 1.0',
            link: '/release/v1/',
          },
          {
            text: 'Release Notes',
            link: 'https://github.com/YunYouJun/valaxy/releases',
          },
        ],
      },
    ],

    footer: {
      message: `Released under the MIT License. (<a href="https://github.com/YunYouJun/valaxy/commit/${commitRef}" target="_blank" alt=${commitRef}>${commitRef}</a>)`,
      copyright:
        'Copyright © 2022-present <a href="https://github.com/YunYouJun" target="_blank">YunYouJun</a> & <a href="https://github.com/YunYouJun/valaxy/graphs/contributors" target="_blank">Valaxy Contributors</a>',
    },

    i18nRouting: true,
    locales: {
      root: {
        label: 'English',
        lang: 'en',
      },
      zh: {
        label: '简体中文',
        lang: 'zh-CN',
        link: '/zh/',
        themeConfig: {
          nav: [
            {
              text: '指南',
              items: [
                {
                  text: '起步',
                  link: '/zh/guide/getting-started',
                },
                {
                  text: '如何选择',
                  link: '/zh/guide/choose',
                },
                {
                  text: '从其他框架迁移',
                  link: '/zh/migration/',
                },
              ],
            },
            {
              text: '配置',
              link: '/zh/guide/config/',
            },
            {
              text: 'API',
              link: '/zh/api/',
            },
            {
              text: '主题',
              items: [
                {
                  text: '主题 Press',
                  link: '/zh/themes/press',
                },
                {
                  text: '主题 Yun',
                  link: '/zh/themes/yun',
                },
                {
                  text: '使用主题',
                  link: '/zh/themes/use',
                },
                {
                  text: '编写主题',
                  link: '/zh/themes/write',
                },
                {
                  text: '主题橱窗',
                  link: '/zh/themes/gallery',
                },
              ],
            },
            {
              text: '插件',
              items: [
                {
                  text: '为什么需要插件？',
                  link: '/zh/addons/why',
                },
                {
                  text: '使用插件',
                  link: '/zh/addons/use',
                },
                {
                  text: '编写插件',
                  link: '/zh/addons/write',
                },
                {
                  text: '插件橱窗',
                  link: '/zh/addons/gallery',
                },
                {
                  text: '官方插件',
                  items: zhOfficialAddonLinks,
                },
              ],
            },
            {
              text: '生态',
              items: [
                {
                  text: 'VSCode 插件',
                  link: '/zh/ecosystem/vscode',
                },
                {
                  text: '云栈客户端（公开预览）',
                  link: '/zh/ecosystem/client',
                },
                {
                  text: '项目动态',
                  link: '/zh/ecosystem/news',
                },
                {
                  text: '社区',
                  link: '/zh/ecosystem/community',
                },
                {
                  text: '参与开发',
                  link: '/zh/dev',
                },
                {
                  text: '博客',
                  link: '/zh/posts/',
                },
                {
                  text: '示例站点',
                  link: '/zh/examples/site',
                },
              ],
            },
            {
              text: pkg.version,
              items: [
                {
                  text: 'Valaxy 1.0',
                  link: '/zh/release/v1/',
                },
                {
                  text: 'Release Notes',
                  link: 'https://github.com/YunYouJun/valaxy/releases',
                },
              ],
            },
          ],
          sidebar: {
            '/zh/themes/press': zhThemePressSidebar,
            '/zh/themes/yun': zhThemeYunSidebar,
            '/zh/': zhDefaultSidebar,
          },
        },
      },
    },
  },

  vite: {
    base: '/',
    build: {
      // Load page-specific styles and release fonts only on routes that use them.
      cssCodeSplit: true,
    },
  },
  unocss: {
    safelist,
  },

  features: {
    // Keep single-page CSS i18n demos active in historical blog posts across the planned v2 default change.
    cssI18n: true,
  },

  math: true,

  markdown: {
    // The postprocessor below is pure, so repeated API signatures can be reused.
    highlightCache: true,
    blocks: {
      tip: {
        icon: 'i-carbon-thumbs-up',
      },
      warning: {
        icon: 'i-carbon-warning-alt',
      },
      danger: {
        icon: 'i-carbon-warning',
      },
      info: {
        icon: 'i-carbon-information',
      },
    },

    codeTransformers: [
      // We use `[!!code` in demo to prevent transformation, here we revert it back.
      {
        postprocess(code) {
          return code.replace(/\[!!code/g, '[!code')
        },
      },
    ],
    // theme: 'material-theme-palenight',
  },

  groupIcons: {
    customIcon: {
      valaxy: localIconLoader(import.meta.url, './public/favicon.svg'),
      docker: 'vscode-icons:file-type-docker',
      nginx: 'vscode-icons:file-type-nginx',
      toml: 'vscode-icons:file-type-toml',
    },
  },
})
