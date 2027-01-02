import type { ThemeConfig } from 'valaxy-theme-yun'
import { defineValaxyConfig } from 'valaxy'

import { addonAbbrlink } from 'valaxy-addon-abbrlink'
import { addonAlgolia } from 'valaxy-addon-algolia'
import { addonBangumi } from 'valaxy-addon-bangumi'
import { addonComponents } from 'valaxy-addon-components'
import { addonGirls } from 'valaxy-addon-girls'
import { addonLightGallery } from 'valaxy-addon-lightgallery'
import { addonMermaid } from 'valaxy-addon-mermaid'
import { addonMoments } from 'valaxy-addon-moments'
import { addonTest } from 'valaxy-addon-test'

import { localIconLoader } from 'vitepress-plugin-group-icons'
// import { addonMeting } from 'valaxy-addon-meting'
// import { addonTwikoo } from 'valaxy-addon-twikoo'

const safelist = [
  'i-ri-home-line',
]

export default defineValaxyConfig<ThemeConfig>({
  devtools: true,
  // site config see site.config.ts or write in siteConfig
  // siteConfig: {},

  theme: 'yun',
  // see theme.config.ts or write in themeConfig
  // themeConfig in theme.config.ts

  build: {
    ssgForPagination: true,
  },

  features: {
    // Keep single-page CSS i18n examples active across the planned v2 default change.
    cssI18n: true,
  },

  unocss: {
    safelist,
  },

  markdown: {
    // default material-theme-palenight
    // theme: 'material-theme-palenight',
    theme: {
      // light: 'material-theme-lighter',
      light: 'github-light-high-contrast',
      // dark: 'material-theme-darker',
      dark: 'github-dark-high-contrast',
    },

    blocks: {
      tip: {
        icon: 'i-carbon-thumbs-up',
        text: 'ヒント',
      },
      warning: {
        icon: 'i-carbon-warning-alt',
        text: '注意',
      },
      danger: {
        icon: 'i-carbon-warning',
        text: '警告',
      },
      info: {
        text: 'información',
      },

      custom: {
        icon: 'i-ri:info-i',
        text: 'CUSTOM',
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
  },

  addons: [
    addonAbbrlink({
      // override: true,
    }),

    addonAlgolia({
      appId: 'UVMHTMG1T5',
      apiKey: '805f2584a8866388aa1631ff0348ddae',
      indexName: 'valaxy',
    }),
    addonBangumi({
      api: 'https://yi_xiao_jiu-bangumi.web.val.run',
      bilibiliUid: '1579790',
      bgmEnabled: false,
      customCss: '.bbc-bangumi-title a { color: red; }',
    }),
    addonComponents(),
    addonMermaid(),
    addonGirls(),
    addonMoments({
      title: '小随想',
      description: '记录生活里的小事',
      initialCount: 5,
      batchSize: 5,
      likes: {
        enabled: true,
        endpoint: '/api/moments-like',
      },
    }),

    // comments
    // addonWaline({
    //   serverURL: 'https://waline.yunyoujun.cn',
    //   pageview: true,
    //   comment: true,
    // }),

    // addonTwikoo({
    //   envId: 'https://twikoo.vercel.app',
    //   visitors: true,
    // }),

    addonLightGallery(),
    // addonMeting({
    //   global: true,
    //   props: {
    //     id: '2049540645',
    //     server: 'netease',
    //     type: 'song',
    //   },
    // }),
    addonTest(),
  ],

  groupIcons: {
    customIcon: {
      // valaxy: 'https://valaxy.site/favicon.svg',
      'valaxy': localIconLoader(import.meta.url, '../../docs/public/favicon.svg'),
      'valaxy.config': localIconLoader(import.meta.url, '../../docs/public/favicon.svg'),
      'dockerfile': 'vscode-icons:file-type-docker',
      'java': 'vscode-icons:file-type-java',
      'xml': 'vscode-icons:file-type-xml',
      'yml': 'vscode-icons:file-type-yaml',
    },
  },

})
