import type { UserConfig } from 'vite'

import path from 'node:path'
import Vue from '@vitejs/plugin-vue'
import Unocss from 'unocss/vite'
import VueComponents from 'unplugin-vue-components/vite'
import { defineConfig } from 'vite'
import VueDevtools from 'vite-plugin-vue-devtools'
import VueRouter from 'vue-router/vite'
import VueI18n from '../../../valaxy/node/plugins/i18n'

import { ValaxyDevtools } from '../node'

export default defineConfig((): UserConfig => {
  return {
    base: './',

    publicDir: path.resolve(import.meta.dirname, 'public'),

    resolve: {
      alias: {
        '~/': import.meta.dirname,
      },
    },

    devtools: { apply: 'serve', mcp: false },

    plugins: [
      VueRouter({
        routesFolder: path.join(import.meta.dirname, 'pages'),
        dts: path.join(import.meta.dirname, 'route-map.d.ts'),
        caseSensitive: false,
      }),
      Vue({
        include: [/\.vue$/, /\.md$/],
      }),
      VueComponents({
        dirs: [path.join(import.meta.dirname, 'components')],
        dts: path.join(import.meta.dirname, 'components.d.ts'),
      }),
      Unocss({ configFile: path.resolve(import.meta.dirname, 'uno.config.ts') }),

      // https://github.com/intlify/bundle-tools/tree/main/packages/unplugin-vue-i18n
      VueI18n({
        runtimeOnly: true,
        compositionOnly: true,
        fullInstall: true,
        include: [path.resolve(import.meta.dirname, 'locales/**')],
      }),

      VueDevtools(),

      ValaxyDevtools({
        userRoot: path.resolve(import.meta.dirname, '../../../../demo/yun'),
      }),
    ],

    optimizeDeps: {
      include: [
        'dayjs',
        'dayjs/locale/zh-cn',
        'dayjs/plugin/relativeTime',
        '@vueuse/core',
      ],
      exclude: [
        'valaxy',
        '@valaxyjs/devtools',
      ],
    },

    build: {
      outDir: path.resolve(import.meta.dirname, '../../dist/client'),
    },

    ssr: {
      // TODO: workaround until they support native ESM
      noExternal: ['workbox-window', /vue-i18n/],
    },
  }
})
