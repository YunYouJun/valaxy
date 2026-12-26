import { defineValaxyConfig } from 'valaxy'

export default defineValaxyConfig({
  theme: 'yun',
  modules: { rss: { enable: false } },
  themeConfig: { colors: { primary: '#9a3472' } },
  vite: {
    base: '/blog/',
    plugins: [{
      name: 'check-ordinary-client-graph',
      applyToEnvironment: env => env.name === 'client',
      generateBundle(_, bundle) {
        for (const chunk of Object.values(bundle)) {
          if (chunk.type !== 'chunk')
            continue
          for (const id of Object.keys(chunk.modules)) {
            if (/\/(?:markdown-exit|markdown-it|monaco-editor|codemirror|@codemirror|preview)\//.test(id))
              this.error(`Unexpected module in ordinary site: ${id}`)
          }
        }
      },
    }],
  },
})
