import Editor from 'valaxy/preview/client/Editor.vue'
import { createApp } from 'vue'

createApp(Editor, {
  sites: [
    { label: 'Yun', manifest: './themes/yun/manifest.json' },
    { label: 'Press', manifest: './themes/press/manifest.json' },
  ],
}).mount('#app')
