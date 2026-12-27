import type { ThemeConfig } from 'valaxy-theme-yun'
import YunPreview from 'valaxy-theme-yun/preview'
import { createApp } from 'vue'
import 'uno.css'
import 'valaxy/client/styles/index.ts'
import 'valaxy-theme-yun/styles/index.ts'

declare const __YUN_THEME__: Pick<ThemeConfig, 'types' | 'prose'>
declare const __PUBLIC_IMAGES__: string[]

const mode = matchMedia('(prefers-color-scheme: dark)')
function updateMode() {
  document.documentElement.classList.toggle('dark', mode.matches)
}
updateMode()
mode.addEventListener('change', updateMode)

const preview = createApp(YunPreview, { theme: __YUN_THEME__, images: __PUBLIC_IMAGES__ }).mount('#app')
Object.assign(window, { yunPreview: preview })
