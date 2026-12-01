import type { TwikooOptions } from '../types'
import { isClient } from '@vueuse/core'

export interface TwikooScript {
  init?: (options: TwikooOptions) => unknown
  getVisitorsCount?: (options: TwikooOptions & { title: string, href: string }) => Promise<{ time?: number } | undefined>
}

declare global {
  interface Window {
    twikoo?: TwikooScript
  }
}

function trackScript(script: HTMLScriptElement, owned: boolean) {
  let cancel!: () => void
  const ready = new Promise<TwikooScript | undefined>((resolve) => {
    function finish(api?: TwikooScript) {
      script.removeEventListener('load', loaded)
      script.removeEventListener('error', failed)
      resolve(api)
    }
    function failed() {
      script.remove()
      finish()
    }
    function loaded() {
      if (window.twikoo)
        finish(window.twikoo)
      else
        failed()
    }
    cancel = () => {
      if (owned)
        script.remove()
      finish()
    }
    script.addEventListener('load', loaded)
    script.addEventListener('error', failed)
  })
  return { ready, cancel, users: 0, keep: !owned }
}

const loads = new WeakMap<HTMLScriptElement, ReturnType<typeof trackScript>>()

/** Share the SDK download between article metadata and the comment widget. */
export function loadTwikooScript(src: string, signal?: AbortSignal): Promise<TwikooScript | undefined> {
  if (!isClient || signal?.aborted)
    return Promise.resolve(undefined)

  const existing = [...document.scripts].find(script => script.getAttribute('src') === src)
  const script = existing ?? document.createElement('script')
  let load = loads.get(script)
  if (!load) {
    // A site may already have loaded the SDK outside the addon.
    if (window.twikoo && (existing || !signal))
      return Promise.resolve(window.twikoo)

    load = trackScript(script, !existing)
    loads.set(script, load)
    if (!existing) {
      script.src = src
      script.async = true
      document.head.append(script)
    }
  }

  const entry = load
  if (signal) {
    entry.users++
    signal.addEventListener('abort', () => {
      if (--entry.users === 0 && !entry.keep)
        entry.cancel()
    }, { once: true })
  }
  else {
    // The lazy comment widget can reuse the script after the header unmounts.
    entry.keep = true
  }
  return entry.ready
}
