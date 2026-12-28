import type { PreviewDraft } from 'valaxy/preview/protocol'
import type { PreviewTarget } from '../receiver'
import registry from 'virtual:valaxy-preview-components'
import { createApp } from 'vue'
import Theme from '#preview-theme'
import { createPreviewReceiver } from '../receiver'
import 'uno.css'
import 'valaxy/client/styles/index.ts'
import '#preview-styles'

const manifest = __PREVIEW_MANIFEST__
const view = createApp(Theme, { theme: __PREVIEW_THEME__, images: __PREVIEW_IMAGES__, registry }).mount('#app') as unknown as PreviewTarget
const scheme = matchMedia('(prefers-color-scheme: dark)')
let appearance: PreviewDraft['appearance']

function applyScheme() {
  document.documentElement.classList.toggle('dark', appearance === 'dark' || (appearance !== 'light' && scheme.matches))
}
scheme.addEventListener('change', applyScheme)
applyScheme()

const receive = createPreviewReceiver(manifest, {
  clear: () => view.clear(),
  render: (draft) => {
    document.documentElement.lang = draft.locale ?? manifest.site.lang
    appearance = draft.appearance
    applyScheme()
    return view.render(draft)
  },
})

if (window.parent === window) {
  // WKWebView supplies the message as a callAsyncJavaScript argument in its main frame.
  // This object exposes no native capabilities.
  Object.assign(window, { valaxyPreview: { receive: (message: unknown) => receive(message) } })
  window.dispatchEvent(new Event('valaxy-preview-ready'))
}
else {
  const allowed = new Set([location.origin, ...__PREVIEW_ORIGINS__])
  window.addEventListener('message', async (event: MessageEvent<unknown>) => {
    if (event.source !== window.parent || event.origin === 'null' || !allowed.has(event.origin))
      return
    const reply = await receive(event.data, event.origin)
    if (reply)
      window.parent.postMessage(reply, event.origin)
  })
}
