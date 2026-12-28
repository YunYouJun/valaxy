import process from 'node:process'
import { defineValaxyConfig } from 'valaxy'

export default defineValaxyConfig({
  theme: process.env.VALAXY_TEST_THEME === 'press' ? 'press' : 'yun',
  preview: process.env.VALAXY_TEST_PREVIEW
    ? {
        enabled: true,
        path: process.env.VALAXY_TEST_PREVIEW_PATH,
        allowedOrigins: ['https://host.test', 'https://nested.test'],
        components: { TrailMarker: { file: 'components/TrailMarker.vue', props: { tone: ['sky', 'leaf'] } } },
      }
    : undefined,
  modules: { rss: { enable: false } },
  themeConfig: { colors: { primary: '#9a3472' } },
  vite: {
    base: process.env.VALAXY_TEST_BASE || '/blog/',
    plugins: [{
      name: 'check-ordinary-client-graph',
      applyToEnvironment: env => env.name === 'client',
      generateBundle(_, bundle) {
        for (const chunk of Object.values(bundle)) {
          if (chunk.type !== 'chunk')
            continue
          if (/__valaxy\/preview|dist\/preview\/(?:host|protocol|node|render)\./.test(chunk.code))
            this.error(`Preview output or package metadata leaked into ${chunk.fileName}`)
          for (const id of Object.keys(chunk.modules)) {
            if (/\/(?:markdown-exit|markdown-it|monaco-editor|codemirror|@codemirror|preview)\//.test(id))
              this.error(`Unexpected module in ordinary site: ${id}`)
          }
        }
      },
    }],
  },
})
