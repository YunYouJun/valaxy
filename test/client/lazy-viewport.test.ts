// @vitest-environment jsdom
import type { Component } from 'vue'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import * as nodeModule from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { runInThisContext, constants as vmConstants } from 'node:vm'
import vue from '@vitejs/plugin-vue'
import { join } from 'pathe'
import { build as viteBuild } from 'vite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, createSlots, createSSRApp, defineComponent, Fragment, h, nextTick, onMounted, ref, Teleport, vShow, withDirectives } from 'vue'
import { createI18n } from 'vue-i18n'
import { renderToString } from 'vue/server-renderer'
import ValaxyLazyViewport, { VALAXY_LAZY_INTEGRITY_MAP_KEY } from '../../packages/valaxy/client/components/ValaxyLazyViewport.vue'
import { captureDocumentImportMapState, provideDefaultLazyIntegrityMap } from '../../packages/valaxy/client/utils/lazy-css-check'
import { createLazyComponents, patchVitePreloadHelper, resolveLazyViewportPath } from '../../packages/valaxy/node/plugins/lazyComponents'
import Components from '../../packages/valaxy/vendor/components/index.mjs'

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const requireFromValaxy = createRequire(resolve(rootDir, 'packages/valaxy/package.json'))
const yaml = requireFromValaxy('js-yaml') as { load: (src: string) => Record<string, any> }
const zhMessages = yaml.load(readFileSync(resolve(rootDir, 'packages/valaxy/client/locales/zh-CN.yml'), 'utf-8'))
const enMessages = yaml.load(readFileSync(resolve(rootDir, 'packages/valaxy/client/locales/en.yml'), 'utf-8'))

function makeI18n(locale: 'zh-CN' | 'en' = 'zh-CN') {
  return createI18n({
    legacy: false,
    locale,
    messages: {
      'zh-CN': zhMessages,
      'en': enMessages,
    },
  })
}

describe('valaxyLazyViewport', () => {
  const apps: Array<ReturnType<typeof createApp>> = []
  const containers: HTMLElement[] = []
  const extraLinks: HTMLLinkElement[] = []

  const globalKeys = [
    '__valaxyLazyComponentCache__',
    '__valaxyLazyLoaderStylesheets__',
    '__valaxyLazyComponentStylesheets__',
    '__valaxyLazyLoaderExternalStylesheets__',
    '__valaxyLazyComponentExternalStylesheets__',
    '__valaxyLazyFailedStylesheets__',
    '__valaxyLazyCssRetryTokens__',
    '__valaxyLazyInFlightStylesheets__',
    '__valaxyLazyCssDepCollector__',
    '__valaxyLazyModuleCssDeps__',
    '__valaxyLazyErrorCssDeps__',
    '__valaxyLazyCssPreloadErrors__',
    '__valaxyLazyCssLinkAttrsByDoc__',
    '__valaxyLazyManagedCssLinks__',
    '__valaxyLazyTerminalModuleErrors__',
    '__valaxyLazyNonReplayableEvalErrors__',
    '__valaxyLazyImportMapSnapshots__',
  ]

  beforeEach(() => {
    for (const key of globalKeys)
      delete (globalThis as Record<string, unknown>)[key]
  })

  afterEach(() => {
    while (apps.length)
      apps.pop()?.unmount()
    while (containers.length)
      containers.pop()?.remove()
    while (extraLinks.length)
      extraLinks.pop()?.remove()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  function mountViewport(
    props: Record<string, any>,
    options: {
      locale?: 'zh-CN' | 'en'
      slots?: Record<string, (...args: any[]) => any>
    } = {},
  ) {
    const container = document.createElement('div')
    document.body.append(container)
    containers.push(container)

    const i18n = makeI18n(options.locale ?? 'zh-CN')
    const app = createApp({
      render: () => h(ValaxyLazyViewport, props, options.slots),
    })
    app.use(i18n)
    app.mount(container)
    apps.push(app)

    return {
      container,
      host: container.querySelector('.lazy-viewport') as HTMLElement,
    }
  }

  it('renders localized idle, rich placeholder, and inline phrasing fallbacks cleanly and hydrates inside <p>', async () => {
    const noopLoader = async () => defineComponent({ setup: () => () => h('div') })

    const ssrZh = createSSRApp({
      render: () => h(ValaxyLazyViewport, {
        loader: noopLoader,
        componentName: 'DemoChart',
        minHeight: '320px',
        label: '图表',
      }),
    })
    ssrZh.use(makeI18n('zh-CN'))
    const htmlZh = await renderToString(ssrZh)
    expect(htmlZh).toContain('min-height:320px')
    expect(htmlZh).toContain('滚动至此或点击加载互动组件')
    expect(htmlZh).toContain('加载图表')

    const ssrEn = createSSRApp({
      render: () => h(ValaxyLazyViewport, {
        loader: noopLoader,
        componentName: 'DemoChart',
        label: 'Chart',
      }),
    })
    ssrEn.use(makeI18n('en'))
    const htmlEn = await renderToString(ssrEn)
    expect(htmlEn).toContain('Scroll here or click to load interactive component')
    expect(htmlEn).toContain('Load Chart')

    const ssrRich = createSSRApp({
      render: () => h(ValaxyLazyViewport, {
        loader: noopLoader,
        componentName: 'RichWidget',
      }, {
        placeholder: () => h('p', 'Static fallback summary'),
      }),
    })
    ssrRich.use(makeI18n('zh-CN'))
    const htmlRich = await renderToString(ssrRich)
    expect(htmlRich).toContain('is-rich')
    expect(htmlRich).toContain('Static fallback summary')
    expect(htmlRich).toContain('加载互动卡片')

    // Inline fallback uses phrasing elements inside <p>, omits overriding aria-label (WCAG 2.5.3),
    // and hydrates parsed HTML inside <p> without Vue hydration mismatch warnings.
    const inlineRootDef = {
      render: () => h('p', [
        'Before ',
        h(ValaxyLazyViewport, {
          loader: noopLoader,
          componentName: 'InlineTerm',
          inline: true,
          label: 'UnrelatedLabel',
        }, {
          default: () => 'Click term',
        }),
        ' after.',
      ]),
    }
    const ssrInlineApp = createSSRApp(inlineRootDef)
    ssrInlineApp.use(makeI18n('en'))
    const htmlInline = await renderToString(ssrInlineApp)
    expect(htmlInline).toContain('is-inline')
    expect(htmlInline).toContain('lazy-viewport-inline-trigger')
    expect(htmlInline).toContain('Click term')
    expect(htmlInline).not.toContain('aria-label=')

    const hydrationContainer = document.createElement('div')
    hydrationContainer.innerHTML = htmlInline
    document.body.append(hydrationContainer)
    containers.push(hydrationContainer)

    // Verify the HTML parser kept the widget inside <p> rather than closing <p> prematurely.
    const parsedParagraph = hydrationContainer.querySelector('p')
    expect(parsedParagraph).toBeTruthy()
    expect(parsedParagraph?.querySelector('.lazy-viewport.is-inline')).toBeTruthy()
    expect(parsedParagraph?.querySelector('div')).toBeNull()

    const hydrationLogs: string[] = []
    const errSpy = vi.spyOn(console, 'error').mockImplementation((...args) => hydrationLogs.push(args.join(' ')))
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation((...args) => hydrationLogs.push(args.join(' ')))

    const hydrateApp = createSSRApp(inlineRootDef)
    hydrateApp.use(makeI18n('en'))
    hydrateApp.mount(hydrationContainer)
    apps.push(hydrateApp)
    await nextTick()

    expect(hydrationLogs.filter(msg => /hydration|mismatch/i.test(msg))).toEqual([])
    expect(errSpy).not.toHaveBeenCalled()
    expect(warnSpy).not.toHaveBeenCalled()

    // Interactive #placeholder child (<button>) inside <p> must NOT be wrapped in an outer <button>.
    const interactiveInlineRootDef = {
      render: () => h('p', [
        'Before ',
        h(ValaxyLazyViewport, {
          loader: noopLoader,
          componentName: 'InlineButtonSlot',
          inline: true,
        }, {
          placeholder: () => h('button', { type: 'button', class: 'slot-inner-btn' }, 'Nested Button'),
        }),
        ' after.',
      ]),
    }
    const ssrInteractiveApp = createSSRApp(interactiveInlineRootDef)
    ssrInteractiveApp.use(makeI18n('en'))
    const htmlInteractive = await renderToString(ssrInteractiveApp)
    expect(htmlInteractive).not.toMatch(/<button[^>]*>[\s\S]*<button/i)

    const interactiveContainer = document.createElement('div')
    interactiveContainer.innerHTML = htmlInteractive
    document.body.append(interactiveContainer)
    containers.push(interactiveContainer)

    const interactiveP = interactiveContainer.querySelector('p')
    expect(interactiveP?.querySelector('button.slot-inner-btn')).toBeTruthy()
    expect(interactiveP?.querySelector('button.lazy-viewport-inline-trigger')).toBeNull()
    expect(interactiveP?.querySelector('.lazy-viewport-inline-trigger')?.getAttribute('tabindex')).toBeNull()

    const interactiveLogs: string[] = []
    errSpy.mockImplementation((...args) => interactiveLogs.push(args.join(' ')))
    warnSpy.mockImplementation((...args) => interactiveLogs.push(args.join(' ')))

    const hydrateInteractiveApp = createSSRApp(interactiveInlineRootDef)
    hydrateInteractiveApp.use(makeI18n('en'))
    hydrateInteractiveApp.mount(interactiveContainer)
    apps.push(hydrateInteractiveApp)
    await nextTick()

    expect(interactiveLogs.filter(msg => /hydration|mismatch/i.test(msg))).toEqual([])
    expect(interactiveLogs).toEqual([])

    // Slotless inline widget inside an existing <button> never emits a nested <button> and hydrates cleanly.
    const slotlessBtnParentDef = {
      render: () => h('button', { type: 'button', class: 'parent-btn' }, [
        'Prefix ',
        h(ValaxyLazyViewport, {
          loader: noopLoader,
          componentName: 'SlotlessInsideButton',
          inline: true,
          label: 'Trigger inside',
        }),
      ]),
    }
    const ssrBtnParentApp = createSSRApp(slotlessBtnParentDef)
    ssrBtnParentApp.use(makeI18n('en'))
    const htmlBtnParent = await renderToString(ssrBtnParentApp)
    expect((htmlBtnParent.match(/<button\b/gi) ?? []).length).toBe(1)

    const btnParentContainer = document.createElement('div')
    btnParentContainer.innerHTML = htmlBtnParent
    document.body.append(btnParentContainer)
    containers.push(btnParentContainer)
    const btnParentLogs: string[] = []
    errSpy.mockImplementation((...args) => btnParentLogs.push(args.join(' ')))
    warnSpy.mockImplementation((...args) => btnParentLogs.push(args.join(' ')))
    const hydrateBtnParent = createSSRApp(slotlessBtnParentDef)
    hydrateBtnParent.use(makeI18n('en'))
    hydrateBtnParent.mount(btnParentContainer)
    apps.push(hydrateBtnParent)
    await nextTick()
    expect(btnParentLogs.filter(msg => /hydration|mismatch/i.test(msg))).toEqual([])
    const mountedInlineTrigger = btnParentContainer.querySelector('.lazy-viewport-inline-trigger') as HTMLElement
    expect(mountedInlineTrigger.getAttribute('role')).toBeNull()
    expect(mountedInlineTrigger.getAttribute('tabindex')).toBeNull()

    // Block cold fallback for `<tr><td>...</td></tr>` renders plain text rather than invalid `<div><tr>...` HTML, avoiding hydration mismatch.
    const tableRowFallbackDef = {
      render: () => h(ValaxyLazyViewport, {
        loader: noopLoader,
        componentName: 'TableRowWidget',
      }, {
        default: () => h('tr', [h('td', 'Cold cell text')]),
      }),
    }
    const ssrTableRowApp = createSSRApp(tableRowFallbackDef)
    ssrTableRowApp.use(makeI18n('en'))
    const htmlTableRow = await renderToString(ssrTableRowApp)
    expect(htmlTableRow).not.toContain('<tr')
    expect(htmlTableRow).toContain('Cold cell text')
    const tableRowContainer = document.createElement('div')
    tableRowContainer.innerHTML = htmlTableRow
    document.body.append(tableRowContainer)
    containers.push(tableRowContainer)
    const tableRowLogs: string[] = []
    errSpy.mockImplementation((...args) => tableRowLogs.push(args.join(' ')))
    warnSpy.mockImplementation((...args) => tableRowLogs.push(args.join(' ')))
    const hydrateTableRow = createSSRApp(tableRowFallbackDef)
    hydrateTableRow.use(makeI18n('en'))
    hydrateTableRow.mount(tableRowContainer)
    apps.push(hydrateTableRow)
    await nextTick()
    expect(tableRowLogs.filter(msg => /hydration|mismatch/i.test(msg))).toEqual([])
  })

  it('activates on intersection, click, eager, and beforeprint, with cold print fallbacks and focus fallthrough', async () => {
    let observerCallback: IntersectionObserverCallback | undefined
    const disconnect = vi.fn()
    vi.stubGlobal('IntersectionObserver', class {
      constructor(cb: IntersectionObserverCallback) {
        observerCallback = cb
      }

      observe() {}
      disconnect() {
        disconnect()
      }

      unobserve() {}
      takeRecords() {
        return []
      }
    })

    const TargetWithUnfocusableFirst = defineComponent({
      props: { title: String },
      setup(props) {
        return () => h('div', [
          h('input', { type: 'hidden', value: 'secret' }),
          h('button', { type: 'button', hidden: true }, 'Hidden action'),
          h('div', { inert: '' }, [
            h('button', { type: 'button' }, 'Inert action'),
          ]),
          h('button', { class: 'loaded-action', type: 'button' }, props.title || 'Loaded'),
        ])
      },
    })

    const TargetWithoutFocusable = defineComponent({
      setup() {
        return () => h('div', { class: 'static-loaded' }, 'No controls')
      },
    })

    const TargetOnlyUnfocusable = defineComponent({
      setup() {
        return () => h('div', [
          h('input', { type: 'hidden', value: 'x' }),
          h('button', { type: 'button', hidden: true }, 'Still hidden'),
        ])
      },
    })

    // 1. IntersectionObserver trigger
    const ioLoader = vi.fn(async () => TargetWithUnfocusableFirst)
    const { host: ioHost } = mountViewport({
      loader: ioLoader,
      componentName: 'WidgetA',
      componentProps: { title: 'Interactive A' },
    })
    expect(ioHost.dataset.lazyState).toBe('idle')
    expect(ioLoader).not.toHaveBeenCalled()

    observerCallback?.([{ isIntersecting: true } as IntersectionObserverEntry], {} as IntersectionObserver)
    await vi.waitFor(() => expect(ioHost.dataset.lazyState).toBe('loaded'))
    expect(disconnect).toHaveBeenCalled()
    expect(ioHost.textContent).toContain('Interactive A')

    // 2. Manual click skips hidden input / hidden button / inert descendant and focuses real button.
    const clickLoader = vi.fn(async () => TargetWithUnfocusableFirst)
    const { host: clickHost } = mountViewport({
      loader: clickLoader,
      componentName: 'WidgetClick',
      componentProps: { title: 'Clicked Widget' },
    })
    const loadBtn = clickHost.querySelector('.lazy-viewport-load-btn') as HTMLButtonElement
    loadBtn.focus()
    loadBtn.click()
    await vi.waitFor(() => expect(clickHost.dataset.lazyState).toBe('loaded'))
    await nextTick()
    expect(document.activeElement).toBe(clickHost.querySelector('.loaded-action'))

    // 3. Only unfocusable candidates fall through to temporary host tabindex="-1".
    const unfocusableLoader = vi.fn(async () => TargetOnlyUnfocusable)
    const { host: fallthroughHost } = mountViewport({
      loader: unfocusableLoader,
      componentName: 'WidgetUnfocusable',
    })
    const fallthroughBtn = fallthroughHost.querySelector('.lazy-viewport-load-btn') as HTMLButtonElement
    fallthroughBtn.focus()
    fallthroughBtn.click()
    await vi.waitFor(() => expect(fallthroughHost.dataset.lazyState).toBe('loaded'))
    await nextTick()
    expect(document.activeElement).toBe(fallthroughHost)
    expect(fallthroughHost.getAttribute('tabindex')).toBe('-1')
    fallthroughHost.dispatchEvent(new Event('blur'))
    expect(fallthroughHost.hasAttribute('tabindex')).toBe(false)

    // 4. eager: true activates immediately even with IntersectionObserver present.
    const eagerLoader = vi.fn(async () => TargetWithoutFocusable)
    const { host: eagerHost } = mountViewport({
      loader: eagerLoader,
      componentName: 'WidgetEager',
      eager: true,
    })
    await vi.waitFor(() => expect(eagerHost.dataset.lazyState).toBe('loaded'))

    // 5. Synchronous cold-print fallbacks exist before beforeprint resolves, and beforeprint still activates idle widgets.
    const printLoader = vi.fn(async () => TargetWithoutFocusable)
    const { host: printHost } = mountViewport({
      loader: printLoader,
      componentName: 'WidgetPrintRich',
    }, {
      slots: {
        placeholder: () => h('p', { class: 'cold-print-content' }, 'Printable fallback'),
      },
    })
    expect(printHost.dataset.lazyState).toBe('idle')
    expect(printHost.querySelector('.cold-print-content')?.textContent).toBe('Printable fallback')
    window.dispatchEvent(new Event('beforeprint'))
    await vi.waitFor(() => expect(printHost.dataset.lazyState).toBe('loaded'))
    // Cold block print fallback: default-slot block widgets without #placeholder render static print text WITHOUT double-mounting stateful children.
    let slotChildMounts = 0
    const StatefulSlotChild = defineComponent({
      setup(_, { slots }) {
        onMounted(() => {
          slotChildMounts += 1
        })
        return () => h('span', { class: 'stateful-slot-child' }, slots.default?.())
      },
    })
    const SlotConsumerTarget = defineComponent({
      setup(_, { slots }) {
        return () => h('div', { class: 'slot-consumer-loaded' }, slots.default?.())
      },
    })
    const coldDefaultLoader = vi.fn(async () => SlotConsumerTarget)
    const { host: coldDefaultHost } = mountViewport({
      loader: coldDefaultLoader,
      componentName: 'WidgetPrintDefaultSlot',
    }, {
      slots: {
        default: () => [
          h('div', { class: 'cold-default-print-copy' }, 'Default print summary'),
          h(StatefulSlotChild, null, { default: () => 'Mounted once copy' }),
        ],
      },
    })
    expect(coldDefaultHost.dataset.lazyState).toBe('idle')
    expect(coldDefaultHost.classList.contains('has-print-fallback')).toBe(true)
    expect(coldDefaultHost.querySelector('.lazy-viewport-print-fallback')?.textContent?.trim()).toBe('Default print summary')
    expect(slotChildMounts).toBe(0)
    ;(coldDefaultHost.querySelector('.lazy-viewport-load-btn') as HTMLButtonElement).click()
    await vi.waitFor(() => expect(coldDefaultHost.dataset.lazyState).toBe('loaded'))
    expect(slotChildMounts).toBe(1)
    const viewportSfcSource = readFileSync(resolve(rootDir, 'packages/valaxy/client/components/ValaxyLazyViewport.vue'), 'utf-8')
    expect(viewportSfcSource).toContain('.lazy-viewport:not(.is-loaded, .is-inline, .is-rich, .has-print-fallback)')
    expect(viewportSfcSource).toContain('.lazy-viewport.has-print-fallback:not(.is-loaded) .lazy-viewport-print-fallback')
  })

  it('recovers from transient errors, preserves widget focus & dynamic slots, and isolates concurrent route CSS failures', async () => {
    vi.stubGlobal('IntersectionObserver', class {
      observe() {}
      disconnect() {}
      unobserve() {}
      takeRecords() {
        return []
      }
    })
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})

    const LoadedComp: Component = defineComponent({
      setup() {
        return () => h('div', { class: 'recovered-widget' }, 'Recovered')
      },
    })

    let calls = 0
    const flakyLoader = vi.fn(async () => {
      calls += 1
      if (calls === 1)
        throw new Error('Transient chunk failure')
      return LoadedComp
    })

    const { host } = mountViewport({
      loader: flakyLoader,
      componentName: 'FlakyWidget',
    }, { locale: 'en' })

    const trigger = host.querySelector('.lazy-viewport-load-btn') as HTMLButtonElement
    trigger.focus()
    trigger.click()

    await vi.waitFor(() => expect(host.dataset.lazyState).toBe('error'))
    expect(host.querySelector('.lazy-viewport-reload')?.textContent?.trim()).toBe('Reload page')
    const retryBtn = host.querySelector('.lazy-viewport-retry') as HTMLButtonElement
    expect(retryBtn.textContent?.trim()).toBe('Retry')
    expect(document.activeElement).toBe(retryBtn)

    retryBtn.click()
    await vi.waitFor(() => expect(host.dataset.lazyState).toBe('loaded'))
    expect(host.textContent).toContain('Recovered')
    expect(warnSpy).toHaveBeenCalled()

    // Reactive slot updates forward newly added slots, and widget-managed focus on teleported UI is not stolen back.
    const showDetail = ref(false)
    const SlotAndFocusWidget: Component = defineComponent({
      setup(_, { slots }) {
        const dialogBtn = shallowRefSafe()
        return () => h('div', { class: 'slot-widget' }, [
          h('div', { class: 'detail-wrap' }, slots.detail?.() ?? 'no-detail'),
          h(Teleport, { to: 'body' }, [
            h('button', {
              ref: (el: any) => {
                if (el && !dialogBtn.set) {
                  dialogBtn.set = true
                  queueMicrotask(() => {
                    el.focus()
                  })
                }
              },
              type: 'button',
              class: 'teleported-widget-btn',
            }, 'Dialog Action'),
          ]),
        ])
      },
    })

    function shallowRefSafe() {
      return { set: false }
    }

    const slotWidgetLoader = async () => SlotAndFocusWidget
    const reactiveContainer = document.createElement('div')
    document.body.append(reactiveContainer)
    containers.push(reactiveContainer)
    const reactiveApp = createApp({
      render: () => h(ValaxyLazyViewport, {
        loader: slotWidgetLoader,
        componentName: 'SlotAndFocusWidget',
      }, showDetail.value
        ? { detail: () => h('span', { class: 'dynamic-detail-slot' }, 'Live Detail') }
        : {}),
    })
    reactiveApp.use(makeI18n('en'))
    reactiveApp.mount(reactiveContainer)
    apps.push(reactiveApp)

    const reactiveLoadBtn = reactiveContainer.querySelector('.lazy-viewport-load-btn') as HTMLButtonElement
    reactiveLoadBtn.focus()
    reactiveLoadBtn.click()

    await vi.waitFor(() => expect(reactiveContainer.querySelector('.lazy-viewport')?.getAttribute('data-lazy-state')).toBe('loaded'))
    const teleportedBtn = document.querySelector('.teleported-widget-btn') as HTMLButtonElement
    expect(teleportedBtn).toBeTruthy()
    await nextTick()
    expect(document.activeElement).toBe(teleportedBtn)
    teleportedBtn.remove()

    expect(reactiveContainer.querySelector('.detail-wrap')?.textContent).toBe('no-detail')
    showDetail.value = true
    await nextTick()
    expect(reactiveContainer.querySelector('.dynamic-detail-slot')?.textContent).toBe('Live Detail')

    // Concurrent suspended async loader vs failing unrelated route preload using real patched Vite preload helper:
    // Widget A restores ONLY its own CSS on remount and never inherits Route B's failed CSS.
    const sampleViteHelper = [
      'const scriptRel = "modulepreload";',
      `const assetsURL = function(dep) { return ${JSON.stringify(`${window.location.origin}/`)} + dep };`,
      'const seen = {};',
      'const isCssPreloadUrl = function(url) { return url.pathname.endsWith(".css"); };',
      'const preloadOnce = function(seen, href, preload) {',
      '  if (href in seen) return seen[href];',
      '  const promise = preload();',
      '  if (!promise) {',
      '    seen[href] = void 0;',
      '    return;',
      '  }',
      '  const preloadPromise = promise.then(() => {',
      '    seen[href] = void 0;',
      '  }, (err) => {',
      '    seen[href] = void 0;',
      '    throw err;',
      '  });',
      '  seen[href] = preloadPromise;',
      '  return preloadPromise;',
      '};',
      'export const __vitePreload = function(baseModule, deps) {',
      '  let promise = Promise.resolve();',
      '  function handlePreloadError(err) {',
      '    const e = new Event("vite:preloadError", { cancelable: true });',
      '    e.payload = err;',
      '    window.dispatchEvent(e);',
      '    if (!e.defaultPrevented) throw err;',
      '  }',
      '  if (deps && deps.length > 0) {',
      '    let preloadedHrefs;',
      '    const allSettled = (ps) => Promise.all(ps.map((p) => Promise.resolve(p).then((value) => ({ status: "fulfilled", value }), (reason) => ({ status: "rejected", reason }))));',
      '    promise = allSettled(deps.map((depString) => {',
      '      depString = assetsURL(depString);',
      '      const dep = new URL(depString);',
      '      const isCss = isCssPreloadUrl(dep);',
      '      return preloadOnce(seen, dep.href, () => {',
      '        if (preloadedHrefs === void 0) {',
      '          preloadedHrefs = { all: /* @__PURE__ */ new Set(), styles: /* @__PURE__ */ new Set() };',
      '          const links = document.getElementsByTagName("link");',
      '          for (let i = links.length - 1; i >= 0; i--) {',
      '            const link = links[i];',
      '            preloadedHrefs.all.add(link.href);',
      '            if (link.rel === "stylesheet") preloadedHrefs.styles.add(link.href);',
      '          }',
      '        }',
      '        if ((isCss ? preloadedHrefs.styles : preloadedHrefs.all).has(dep.href)) return;',
      '        const link = document.createElement("link");',
      '        link.rel = isCss ? "stylesheet" : scriptRel;',
      '        if (!isCss) link.as = "script";',
      '        link.crossOrigin = "";',
      '        link.href = dep.href;',
      '        document.head.appendChild(link);',
      '        if (isCss) return new Promise((res, rej) => {',
      '          const handleSettle = (e) => {',
      '            link.removeEventListener("load", handleSettle);',
      '            link.removeEventListener("error", handleSettle);',
      '            if (e.type === "error") rej(/* @__PURE__ */ new Error(`Unable to preload CSS for $' + '{dep}`));',
      '            else res(e);',
      '          };',
      '          link.addEventListener("load", handleSettle);',
      '          link.addEventListener("error", handleSettle);',
      '        });',
      '      });',
      '    }).filter((p) => p !== void 0));',
      '  }',
      '  return promise.then((res) => {',
      '    for (const item of res || []) {',
      '      if (item.status !== "rejected") continue;',
      '      handlePreloadError(item.reason);',
      '    }',
      '    return baseModule().catch(handlePreloadError);',
      '  });',
      '};',
    ].join('\n')

    const patchedHelper = patchVitePreloadHelper(sampleViteHelper)
    expect(patchedHelper).not.toBe(sampleViteHelper)
    const helperMod = await import(`data:text/javascript;charset=utf-8,${encodeURIComponent(patchedHelper)}`) as {
      __vitePreload: <T>(fn: () => Promise<T>, deps?: string[]) => Promise<T>
    }

    const appendedLinks: HTMLLinkElement[] = []
    const origAppend = document.head.appendChild.bind(document.head)
    vi.spyOn(document.head, 'appendChild').mockImplementation((<T extends Node>(node: T) => {
      const res = origAppend(node)
      if (node instanceof HTMLLinkElement && node.rel === 'stylesheet') {
        appendedLinks.push(node)
        extraLinks.push(node)
      }
      return res
    }) as typeof document.head.appendChild)

    let releaseAsyncWidget!: () => void
    const asyncWidgetGate = new Promise<void>((resolve) => {
      releaseAsyncWidget = resolve
    })

    const asyncIsolatedLoader = vi.fn(async () => {
      await asyncWidgetGate
      return await helperMod.__vitePreload(async () => LoadedComp, ['assets/AsyncIsolatedWidget.css'])
    })

    const { host: isolatedMount1 } = mountViewport({
      loader: asyncIsolatedLoader,
      componentName: 'AsyncIsolatedWidget',
      eager: true,
    })

    // While Widget A is suspended before calling __vitePreload, an unrelated Route B CSS preload fails.
    const routeBFailPromise = helperMod.__vitePreload(async () => LoadedComp, ['assets/UnrelatedRouteB.css'])
    await vi.waitFor(() => expect(appendedLinks.some(l => l.href.includes('UnrelatedRouteB.css'))).toBe(true))
    const routeBLink = appendedLinks.find(l => l.href.includes('UnrelatedRouteB.css'))!
    routeBLink.dispatchEvent(new Event('error'))
    await expect(routeBFailPromise).rejects.toThrow(/Unable to preload CSS/)

    // Now resume Widget A and let its own CSS load cleanly.
    releaseAsyncWidget()
    await vi.waitFor(() => expect(appendedLinks.some(l => l.href.includes('AsyncIsolatedWidget.css'))).toBe(true))
    const widgetALink1 = appendedLinks.find(l => l.href.includes('AsyncIsolatedWidget.css'))!
    Object.defineProperty(widgetALink1, 'sheet', { value: {}, configurable: true })
    widgetALink1.dispatchEvent(new Event('load'))
    await vi.waitFor(() => expect(isolatedMount1.dataset.lazyState).toBe('loaded'))

    // Simulate SPA navigation removing Widget A's CSS, then remount Widget A via cached component:
    // ONLY AsyncIsolatedWidget.css may be restored, never UnrelatedRouteB.css.
    widgetALink1.remove()
    const appendedCountBeforeRemount = appendedLinks.length

    const { host: isolatedMount2 } = mountViewport({
      loader: asyncIsolatedLoader,
      componentName: 'AsyncIsolatedWidget',
      eager: true,
    })

    await vi.waitFor(() => expect(appendedLinks.length).toBeGreaterThan(appendedCountBeforeRemount))
    const remountLinks = appendedLinks.slice(appendedCountBeforeRemount)
    expect(remountLinks.some(l => l.href.includes('UnrelatedRouteB.css'))).toBe(false)
    const widgetARetryLink = remountLinks.find(l => l.href.includes('AsyncIsolatedWidget.css'))!
    expect(widgetARetryLink).toBeTruthy()
    Object.defineProperty(widgetARetryLink, 'sheet', { value: {}, configurable: true })
    widgetARetryLink.dispatchEvent(new Event('load'))

    await vi.waitFor(() => expect(isolatedMount2.dataset.lazyState).toBe('loaded'))
    expect(asyncIsolatedLoader).toHaveBeenCalledTimes(1)

    // Signed CSS URL ending with `.` (`?signature=abc.`): failed preload + retry must NOT record truncated `?signature=abc`.
    const signedDotLoader = vi.fn(async () => await helperMod.__vitePreload(async () => LoadedComp, ['assets/SignedDot.css?signature=abc.']))
    const { host: signedDotHost } = mountViewport({
      loader: signedDotLoader,
      componentName: 'SignedDotWidget',
      eager: true,
    })
    await vi.waitFor(() => expect(appendedLinks.some(l => l.href.includes('SignedDot.css?signature=abc.'))).toBe(true))
    const signedDotLink0 = appendedLinks.find(l => l.href.includes('SignedDot.css?signature=abc.'))!
    signedDotLink0.dispatchEvent(new Event('error'))
    await vi.waitFor(() => expect(signedDotHost.dataset.lazyState).toBe('error'))

    const appendedBeforeSignedRetry = appendedLinks.length
    ;(signedDotHost.querySelector('.lazy-viewport-retry') as HTMLButtonElement).click()
    await vi.waitFor(() => expect(appendedLinks.length).toBeGreaterThan(appendedBeforeSignedRetry))
    const signedRetryLinks = appendedLinks.slice(appendedBeforeSignedRetry)
    expect(signedRetryLinks).toHaveLength(1)
    expect(signedRetryLinks[0].href).toContain('SignedDot.css?signature=abc.&lazy-retry=1')
    expect(signedRetryLinks[0].href).not.toContain('?signature=abc&lazy-retry=')
    Object.defineProperty(signedRetryLinks[0], 'sheet', { value: {}, configurable: true })
    signedRetryLinks[0].dispatchEvent(new Event('load'))
    await vi.waitFor(() => expect(signedDotHost.dataset.lazyState).toBe('loaded'))

    // SHOULD_FIX 1 (Round 15): Failed stylesheet for entry /a does NOT block entry /b when reusing a stable loader.
    const scopedCssContainer = document.createElement('div')
    document.body.append(scopedCssContainer)
    containers.push(scopedCssContainer)
    const reactiveCssUrl = ref('/a')
    const reactiveCssLoader = vi.fn(async () => {
      if (reactiveCssUrl.value === '/a')
        return await helperMod.__vitePreload(async () => LoadedComp, ['assets/EntryOnlyA2.css'])
      return LoadedComp
    })
    const scopedCssApp = createApp({
      render: () => h(ValaxyLazyViewport, {
        loader: reactiveCssLoader,
        entryUrl: reactiveCssUrl.value,
        componentName: 'ScopedCssReactiveWidget',
      }),
    })
    scopedCssApp.use(makeI18n('en'))
    scopedCssApp.mount(scopedCssContainer)
    apps.push(scopedCssApp)
    await nextTick()
    const scopedHost = scopedCssContainer.querySelector('.lazy-viewport') as HTMLElement
    ;(scopedHost.querySelector('.lazy-viewport-load-btn') as HTMLButtonElement).click()
    await vi.waitFor(() => expect(appendedLinks.some(l => l.href.includes('EntryOnlyA2.css'))).toBe(true))
    appendedLinks.find(l => l.href.includes('EntryOnlyA2.css'))!.dispatchEvent(new Event('error'))
    await vi.waitFor(() => expect(scopedHost.dataset.lazyState).toBe('error'))

    const linksBeforeEntryB = appendedLinks.length
    reactiveCssUrl.value = '/b'
    await nextTick()
    expect(scopedHost.dataset.lazyState).toBe('idle')
    ;(scopedHost.querySelector('.lazy-viewport-load-btn') as HTMLButtonElement).click()
    await vi.waitFor(() => expect(scopedHost.dataset.lazyState).toBe('loaded'))
    expect(appendedLinks.slice(linksBeforeEntryB).some(l => l.href.includes('EntryOnlyA2.css'))).toBe(false)
    expect(reactiveCssLoader).toHaveBeenCalledTimes(2)

    // SHOULD_FIX 1 (Round 16 & Round 17): Without `entryUrl`, two loaders under the same `componentName`
    // keep stylesheet failures isolated by loader identity (genuine factories without `.toString()` overrides).
    const loaderNoEntryA = vi.fn(async () => await helperMod.__vitePreload(async () => LoadedComp, ['assets/NoEntryFailA.css']))
    const loaderNoEntryB = vi.fn(async () => defineComponent({ render: () => h('div', { class: 'no-entry-b-ok' }, 'NoEntryBOk') }))
    const activeNoEntryLoader = ref(loaderNoEntryA)
    const noEntryContainer = document.createElement('div')
    document.body.append(noEntryContainer)
    containers.push(noEntryContainer)
    const noEntryApp = createApp({
      render: () => h(ValaxyLazyViewport, {
        loader: activeNoEntryLoader.value,
        loaderBaseUrl: `${origin}/assets/main.js`,
        componentName: 'SharedComponentNameOnly',
      }),
    })
    noEntryApp.use(makeI18n('en'))
    noEntryApp.mount(noEntryContainer)
    apps.push(noEntryApp)
    await nextTick()

    const noEntryHost = noEntryContainer.querySelector('.lazy-viewport') as HTMLElement
    ;(noEntryHost.querySelector('.lazy-viewport-load-btn') as HTMLButtonElement).click()
    await vi.waitFor(() => expect(appendedLinks.some(l => l.href.includes('NoEntryFailA.css'))).toBe(true))
    appendedLinks.find(l => l.href.includes('NoEntryFailA.css'))!.dispatchEvent(new Event('error'))
    await vi.waitFor(() => expect(noEntryHost.dataset.lazyState).toBe('error'))

    const linksBeforeNoEntryB = appendedLinks.length
    activeNoEntryLoader.value = loaderNoEntryB
    await nextTick()
    expect(noEntryHost.dataset.lazyState).toBe('idle')
    ;(noEntryHost.querySelector('.lazy-viewport-load-btn') as HTMLButtonElement).click()
    await vi.waitFor(() => expect(noEntryHost.dataset.lazyState).toBe('loaded'))
    expect(appendedLinks.slice(linksBeforeNoEntryB).some(l => l.href.includes('NoEntryFailA.css'))).toBe(false)
    expect(loaderNoEntryB).toHaveBeenCalledTimes(1)
    expect(noEntryHost.querySelector('.no-entry-b-ok')?.textContent).toBe('NoEntryBOk')
  })

  it('evaluates cold slot fallbacks once per render, avoids double-mounting stateful children, and forwards $attrs', async () => {
    vi.stubGlobal('IntersectionObserver', class {
      observe() {}
      unobserve() {}
      disconnect() {}
      takeRecords() {
        return []
      }
    })

    let statefulMounts = 0
    const StatefulInlineChild = defineComponent({
      setup() {
        statefulMounts += 1
        return () => h('em', { class: 'stateful-inline-child' }, 'live')
      },
    })

    const InlineTarget = defineComponent({
      render() {
        return h('span', { class: 'inline-target' }, this.$slots.default?.())
      },
    })

    let inlineSlotCalls = 0
    const inlineContainer = document.createElement('div')
    document.body.append(inlineContainer)
    containers.push(inlineContainer)

    const inlineApp = createApp({
      render: () => h(ValaxyLazyViewport, {
        'loader': async () => InlineTarget,
        'componentName': 'InlineStatefulTest',
        'inline': true,
        'id': 'viewport-attrs-id',
        'class': 'extra-viewport-class',
        'data-custom-attr': 'forwarded',
      } as any, {
        default: () => {
          inlineSlotCalls += 1
          return [
            h('span', { class: 'inline-static-text' }, 'Inline fallback text'),
            h(StatefulInlineChild),
          ]
        },
      }),
    })
    inlineApp.use(makeI18n('en'))
    inlineApp.mount(inlineContainer)
    apps.push(inlineApp)
    await nextTick()

    const inlineHost = inlineContainer.querySelector('.lazy-viewport') as HTMLElement
    expect(inlineHost.id).toBe('viewport-attrs-id')
    expect(inlineHost.classList.contains('extra-viewport-class')).toBe(true)
    expect(inlineHost.getAttribute('data-custom-attr')).toBe('forwarded')
    expect(inlineHost.textContent).toContain('Inline fallback text')
    // Stateful default-slot children must NOT mount while cold, and cold slot runs once per render.
    expect(statefulMounts).toBe(0)
    expect(inlineSlotCalls).toBe(1)

    ;(inlineHost.querySelector('.lazy-viewport-inline-trigger') as HTMLElement).click()
    await vi.waitFor(() => expect(inlineHost.dataset.lazyState).toBe('loaded'))
    expect(statefulMounts).toBe(1)

    let blockMounts = 0
    let blockSlotCalls = 0
    const StatefulBlockChild = defineComponent({
      setup() {
        blockMounts += 1
        return () => h('div', { class: 'stateful-block-child' }, 'mounted')
      },
    })
    const BlockTarget = defineComponent({
      render() {
        return h('section', { class: 'block-target' }, this.$slots.default?.())
      },
    })

    const blockContainer = document.createElement('div')
    document.body.append(blockContainer)
    containers.push(blockContainer)

    const blockApp = createApp({
      render: () => h(ValaxyLazyViewport, {
        loader: async () => BlockTarget,
        componentName: 'BlockStatefulTest',
      }, {
        default: () => {
          blockSlotCalls += 1
          return [
            h('p', 'Cold block print summary'),
            h(StatefulBlockChild),
          ]
        },
      }),
    })
    blockApp.use(makeI18n('en'))
    blockApp.mount(blockContainer)
    apps.push(blockApp)
    await nextTick()

    const blockHost = blockContainer.querySelector('.lazy-viewport') as HTMLElement
    expect(blockHost.classList.contains('has-print-fallback')).toBe(true)
    expect(blockHost.querySelector('.lazy-viewport-print-fallback')?.textContent).toContain('Cold block print summary')
    expect(blockMounts).toBe(0)
    expect(blockSlotCalls).toBe(1)

    ;(blockHost.querySelector('.lazy-viewport-load-btn') as HTMLButtonElement).click()
    await vi.waitFor(() => expect(blockHost.dataset.lazyState).toBe('loaded'))
    expect(blockMounts).toBe(1)

    // SHOULD_FIX 3 (Round 8): Inline `#placeholder` evaluates once per render and renders those exact VNodes (never conflicting interactive role vs <button>).
    let alternatingSpanFirstCalls = 0
    const ssrAlternatingSpanApp = createSSRApp({
      render: () => h(ValaxyLazyViewport, {
        loader: async () => InlineTarget,
        componentName: 'AlternatingInlinePlaceholderSpanSsr',
        inline: true,
      }, {
        placeholder: () => {
          alternatingSpanFirstCalls += 1
          return alternatingSpanFirstCalls % 2 === 1
            ? h('span', { class: 'alt-span' }, 'Span label')
            : h('button', { type: 'button', class: 'alt-btn' }, 'Button label')
        },
      }),
    })
    ssrAlternatingSpanApp.use(makeI18n('en'))
    const alternatingSpanHtml = await renderToString(ssrAlternatingSpanApp)
    expect(alternatingSpanFirstCalls).toBe(1)
    expect(alternatingSpanHtml).toContain('alt-span')
    expect(alternatingSpanHtml).toContain('role="button"')
    expect(alternatingSpanHtml).not.toContain('<button')

    let alternatingBtnFirstCalls = 0
    const ssrAlternatingBtnApp = createSSRApp({
      render: () => h(ValaxyLazyViewport, {
        loader: async () => InlineTarget,
        componentName: 'AlternatingInlinePlaceholderBtnSsr',
        inline: true,
      }, {
        placeholder: () => {
          alternatingBtnFirstCalls += 1
          return alternatingBtnFirstCalls % 2 === 1
            ? h('button', { type: 'button', class: 'alt-btn' }, 'Button label')
            : h('span', { class: 'alt-span' }, 'Span label')
        },
      }),
    })
    ssrAlternatingBtnApp.use(makeI18n('en'))
    const alternatingBtnHtml = await renderToString(ssrAlternatingBtnApp)
    expect(alternatingBtnFirstCalls).toBe(1)
    expect(alternatingBtnHtml).toContain('alt-btn')
    expect(alternatingBtnHtml).not.toContain('role="button"')

    let alternatingCsrCalls = 0
    const altContainer = document.createElement('div')
    document.body.append(altContainer)
    containers.push(altContainer)
    const altApp = createApp({
      render: () => h(ValaxyLazyViewport, {
        loader: async () => InlineTarget,
        componentName: 'AlternatingInlinePlaceholderCsr',
        inline: true,
      }, {
        placeholder: () => {
          alternatingCsrCalls += 1
          return alternatingCsrCalls % 2 === 1
            ? h('span', { class: 'alt-span' }, 'Span label')
            : h('button', { type: 'button', class: 'alt-btn' }, 'Button label')
        },
      }),
    })
    altApp.use(makeI18n('en'))
    altApp.mount(altContainer)
    apps.push(altApp)
    await nextTick()
    expect(alternatingCsrCalls).toBe(1)
    expect(altContainer.querySelector('.alt-span')).toBeTruthy()
    expect(altContainer.querySelector('button.alt-btn')).toBeNull()
    expect(altContainer.querySelector('.lazy-viewport-inline-trigger')?.getAttribute('role')).toBe('button')

    // MUST_FIX 4 (Round 9): Conditional `#placeholder` slot branches (`createSlots` array `.key` AND element `.key`)
    // preserve Vue slot branch identity so switching branches remounts stateful children cleanly.
    let branchChildMounts = 0
    const BranchStatefulChild = defineComponent({
      props: { label: String },
      setup(props) {
        onMounted(() => {
          branchChildMounts += 1
        })
        return () => h('span', { class: 'branch-child' }, props.label)
      },
    })
    const showFirstBranch = ref(true)
    const branchContainer = document.createElement('div')
    document.body.append(branchContainer)
    containers.push(branchContainer)
    const branchTick = ref(0)
    const branchApp = createApp({
      render: () => {
        void branchTick.value
        return h(
          ValaxyLazyViewport,
          { loader: async () => InlineTarget, componentName: 'BranchIdentityPlaceholder', inline: true },
          createSlots({ _: 2 }, [
            showFirstBranch.value
              ? { name: 'placeholder', fn: () => [h(BranchStatefulChild, { label: 'Branch A' })], key: '0' }
              : { name: 'placeholder', fn: () => [h(BranchStatefulChild, { label: 'Branch B' })], key: '1' },
          ]),
        )
      },
    })
    branchApp.use(makeI18n('en'))
    branchApp.mount(branchContainer)
    apps.push(branchApp)
    await nextTick()
    expect(branchChildMounts).toBe(1)
    expect(branchContainer.querySelector('.branch-child')?.textContent).toBe('Branch A')

    // Re-rendering the same branch key preserves the mounted instance.
    branchTick.value += 1
    await nextTick()
    expect(branchChildMounts).toBe(1)

    // Switching branch key MUST remount BranchStatefulChild rather than patching in place.
    showFirstBranch.value = false
    await nextTick()
    expect(branchChildMounts).toBe(2)
    expect(branchContainer.querySelector('.branch-child')?.textContent).toBe('Branch B')

    // Element-keyed v-if/v-else VNodes returned from a standard function #placeholder slot must also preserve/remount by key.
    branchChildMounts = 0
    const showFirstElBranch = ref(true)
    const elBranchTick = ref(0)
    const elBranchContainer = document.createElement('div')
    document.body.append(elBranchContainer)
    containers.push(elBranchContainer)
    const elBranchApp = createApp({
      render: () => {
        void elBranchTick.value
        return h(ValaxyLazyViewport, {
          loader: async () => InlineTarget,
          componentName: 'ElementKeyedPlaceholder',
          inline: true,
        }, {
          placeholder: () => [
            showFirstElBranch.value
              ? h(BranchStatefulChild, { key: 0, label: 'El A' })
              : h(BranchStatefulChild, { key: 1, label: 'El B' }),
          ],
        })
      },
    })
    elBranchApp.use(makeI18n('en'))
    elBranchApp.mount(elBranchContainer)
    apps.push(elBranchApp)
    await nextTick()
    expect(branchChildMounts).toBe(1)
    expect(elBranchContainer.querySelector('.branch-child')?.textContent).toBe('El A')

    elBranchTick.value += 1
    await nextTick()
    expect(branchChildMounts).toBe(1)

    showFirstElBranch.value = false
    await nextTick()
    expect(branchChildMounts).toBe(2)
    expect(elBranchContainer.querySelector('.branch-child')?.textContent).toBe('El B')

    // SHOULD_FIX 2 (Round 9): Dynamic child toggling between <span> and <button> inside inline #placeholder syncs trigger role/tabindex,
    // and inline error UI inside an interactive ancestor omits any nested focusable reload control.
    const childIsButton = ref(false)
    const DynamicPlaceholderChild = defineComponent({
      setup() {
        return () => childIsButton.value
          ? h('button', { type: 'button', class: 'dyn-inner-btn' }, 'Inner action')
          : h('span', { class: 'dyn-inner-span' }, 'Inner label')
      },
    })
    const dynContainer = document.createElement('div')
    document.body.append(dynContainer)
    containers.push(dynContainer)
    const dynApp = createApp({
      render: () => h(ValaxyLazyViewport, {
        loader: async () => InlineTarget,
        componentName: 'DynamicInlinePlaceholder',
        inline: true,
      }, {
        placeholder: () => h(DynamicPlaceholderChild),
      }),
    })
    dynApp.use(makeI18n('en'))
    dynApp.mount(dynContainer)
    apps.push(dynApp)
    await nextTick()
    const dynTrigger = dynContainer.querySelector('.lazy-viewport-inline-trigger') as HTMLElement
    expect(dynTrigger.getAttribute('role')).toBe('button')
    expect(dynTrigger.getAttribute('tabindex')).toBe('0')

    childIsButton.value = true
    await vi.waitFor(() => expect(dynTrigger.getAttribute('role')).toBeNull())
    expect(dynTrigger.getAttribute('tabindex')).toBeNull()

    childIsButton.value = false
    await vi.waitFor(() => expect(dynTrigger.getAttribute('role')).toBe('button'))
    expect(dynTrigger.getAttribute('tabindex')).toBe('0')

    const nestedErrContainer = document.createElement('div')
    document.body.append(nestedErrContainer)
    containers.push(nestedErrContainer)
    const nestedErrApp = createApp({
      render: () => h('button', { type: 'button', class: 'outer-action-btn' }, [
        'Wrap ',
        h(ValaxyLazyViewport, {
          loader: async () => {
            throw new TypeError('Nested inline error')
          },
          componentName: 'NestedErrorInsideButton',
          inline: true,
          label: 'Trigger',
        }),
      ]),
    })
    nestedErrApp.use(makeI18n('en'))
    nestedErrApp.mount(nestedErrContainer)
    apps.push(nestedErrApp)
    await nextTick()
    ;(nestedErrContainer.querySelector('.lazy-viewport-inline-trigger') as HTMLElement).click()
    await vi.waitFor(() => expect(nestedErrContainer.querySelector('.lazy-viewport-inline-error')).toBeTruthy())
    expect(nestedErrContainer.querySelector('.lazy-viewport-inline-error button')).toBeNull()
    expect(nestedErrContainer.querySelector('.lazy-viewport-inline-error [role="button"]')).toBeNull()
    expect(nestedErrContainer.querySelector('.lazy-viewport-inline-error [tabindex="0"]')).toBeNull()
  })

  it('extracts entry URLs across quotes/backticks using loaderBaseUrl and mounts entry instead of failed dependency on retry', async () => {
    const {
      canonicalizeSameOriginModuleUrl,
      isRecoverableModuleLoadError,
      resolveDynamicImportEntryUrl,
    } = await import('../../packages/valaxy/client/utils/lazy-module-retry')

    // MUST_FIX 1 (Round 15): Malformed diagnostic URLs must NOT trigger module replay.
    expect(isRecoverableModuleLoadError(new TypeError('Error loading dynamically imported module: https://[bad'))).toBe(false)
    expect(isRecoverableModuleLoadError(new TypeError('Failed to fetch dynamically imported module: https://[bad'))).toBe(false)
    expect(isRecoverableModuleLoadError(new TypeError('Failed to fetch dynamically imported module: http://'))).toBe(false)
    expect(isRecoverableModuleLoadError(new TypeError('Error loading dynamically imported module: blob:https://[bad'))).toBe(false)
    expect(isRecoverableModuleLoadError(new TypeError('Error loading dynamically imported module: data:not-a-valid-data-url'))).toBe(false)
    expect(isRecoverableModuleLoadError(new TypeError('Failed to fetch dynamically imported module: https://www.yunyoujun.cn/assets/Valid.js'))).toBe(true)
    expect(isRecoverableModuleLoadError(new TypeError('Error loading dynamically imported module: /assets/Valid.js.'))).toBe(true)
    expect(isRecoverableModuleLoadError(new TypeError('Loading module from "https://www.yunyoujun.cn/assets/Blocked.js" was blocked because of a disallowed MIME type ("text/html").'))).toBe(true)

    const origin = window.location.origin
    const chunkBaseUrl = `${origin}/assets/chunk-main.js`

    const singleQuoteLoader = runInThisContext('(() => import(\'./SingleChunk.js?lazy-retry=2\'))')
    const doubleQuoteLoader = runInThisContext('(() => import("./DoubleChunk.js"))')
    const backtickLoader = runInThisContext('(() => import(`./BacktickChunk.js`))')
    const rootRelLoader = runInThisContext('(() => import("/@fs/demo/RootWidget.vue"))')

    expect(canonicalizeSameOriginModuleUrl(`${origin}/assets/Signed.js?lazy-retry=3`)).toBe(`${origin}/assets/Signed.js`)
    expect(resolveDynamicImportEntryUrl(singleQuoteLoader, chunkBaseUrl)).toBe(`${origin}/assets/SingleChunk.js`)
    expect(resolveDynamicImportEntryUrl(doubleQuoteLoader, chunkBaseUrl)).toBe(`${origin}/assets/DoubleChunk.js`)
    expect(resolveDynamicImportEntryUrl(backtickLoader, chunkBaseUrl)).toBe(`${origin}/assets/BacktickChunk.js`)
    expect(resolveDynamicImportEntryUrl(singleQuoteLoader)).toBeNull()
    expect(resolveDynamicImportEntryUrl(rootRelLoader)).toBe(`${origin}/@fs/demo/RootWidget.vue`)

    const nativeRegisterHooks = (nodeModule as {
      registerHooks?: (hooks: {
        resolve?: (specifier: string, context: { parentURL?: string }, nextResolve: (specifier: string, context: { parentURL?: string }) => unknown) => unknown
        load?: (url: string, context: unknown, nextLoad: (url: string, context: unknown) => unknown) => unknown
      }) => { deregister: () => void }
    }).registerHooks
    if (typeof nativeRegisterHooks !== 'function')
      return

    const httpSources = new Map<string, string>()
    const hooks = nativeRegisterHooks({
      resolve(specifier, context, nextResolve) {
        if (specifier.startsWith(`${origin}/`))
          return { shortCircuit: true, url: specifier }
        if (
          (specifier.startsWith('./') || specifier.startsWith('../') || specifier.startsWith('/'))
          && context.parentURL?.startsWith(`${origin}/`)
        ) {
          return { shortCircuit: true, url: new URL(specifier, context.parentURL).href }
        }
        return nextResolve(specifier, context)
      },
      load(url, context, nextLoad) {
        if (url.startsWith(`${origin}/`)) {
          const source = httpSources.get(url)
          if (source !== undefined)
            return { shortCircuit: true, format: 'module', source }
          throw new TypeError(`Failed to fetch dynamically imported module: ${url}`)
        }
        return nextLoad(url, context)
      },
    })

    const OrigBlob = globalThis.Blob
    const origFetch = globalThis.fetch
    const origCreateObjectURL = URL.createObjectURL
    const origRevokeObjectURL = URL.revokeObjectURL
    const blobTextSymbol = Symbol('viewportBlobText')
    class MemoryBlob extends OrigBlob {
      [blobTextSymbol]: string
      constructor(parts: BlobPart[] = [], options?: BlobPropertyBag) {
        super(parts, options)
        this[blobTextSymbol] = parts.map(part => String(part)).join('')
      }
    }

    const revokedBlobs: string[] = []
    let blobSeq = 0
    ;(globalThis as Record<string, unknown>).__testViewportH__ = h
    globalThis.Blob = MemoryBlob
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      const body = httpSources.get(url)
      if (!body)
        return new Response('Not Found', { status: 404, headers: { 'content-type': 'text/html' } })
      return new Response(body, { status: 200, headers: { 'content-type': 'text/javascript' } })
    }) as typeof fetch
    URL.createObjectURL = ((blob: Blob) => {
      blobSeq += 1
      const source = (blob as MemoryBlob)[blobTextSymbol] ?? ''
      return `data:text/javascript;charset=utf-8,${encodeURIComponent(`// vp-blob-${blobSeq}\n${source}`)}`
    }) as typeof URL.createObjectURL
    URL.revokeObjectURL = ((url: string) => {
      revokedBlobs.push(url)
    }) as typeof URL.revokeObjectURL

    try {
      vi.stubGlobal('IntersectionObserver', class {
        observe() {}
        unobserve() {}
        disconnect() {}
        takeRecords() {
          return []
        }
      })

      // Case 1: Dependency failure naming ChildDep.js retries EntryWidget.js via loaderBaseUrl and mounts EntryWidget (never ChildDep).
      const entryHooks = nativeRegisterHooks({
        resolve(specifier, context, nextResolve) {
          if (specifier === './EntryWidget.js' && context.parentURL?.endsWith('lazy-viewport.test.ts'))
            return { shortCircuit: true, url: `${origin}/assets/EntryWidget.js` }
          return nextResolve(specifier, context)
        },
      })
      try {
        const canonicalEntrySource = 'import { depTag } from "./ChildDep.js"; export default { render() { return globalThis.__testViewportH__("div", { class: "recovered-true-entry" }, "Entry:" + depTag); } };'
        httpSources.set(`${origin}/assets/EntryWidget.js`, canonicalEntrySource)
        httpSources.set(`${origin}/assets/EntryWidget.js?lazy-retry=1`, canonicalEntrySource)
        httpSources.set(
          `${origin}/assets/ChildDep.js?lazy-retry=1`,
          'export const depTag = "ok"; export default { render() { return globalThis.__testViewportH__("div", { class: "wrong-dep-default" }, "WrongDep"); } };',
        )

        const baseLoaderFn = runInThisContext(
          '(() => import("./EntryWidget.js"))',
          { importModuleDynamically: vmConstants.USE_MAIN_CONTEXT_DEFAULT_LOADER },
        )

        const directContainer = document.createElement('div')
        document.body.append(directContainer)
        containers.push(directContainer)
        const directApp = createApp({
          render: () => h(ValaxyLazyViewport, {
            loader: baseLoaderFn,
            loaderBaseUrl: chunkBaseUrl,
            componentName: 'EntryWidget',
          }),
        })
        directApp.use(makeI18n('en'))
        directApp.provide(VALAXY_LAZY_INTEGRITY_MAP_KEY, {})
        directApp.mount(directContainer)
        apps.push(directApp)

        const directHost = directContainer.querySelector('.lazy-viewport') as HTMLElement
        ;(directHost.querySelector('.lazy-viewport-load-btn') as HTMLButtonElement).click()
        await vi.waitFor(() => expect(directHost.dataset.lazyState).toBe('error'))
        ;(directHost.querySelector('.lazy-viewport-retry') as HTMLButtonElement).click()
        await vi.waitFor(() => expect(directHost.dataset.lazyState).toBe('loaded'))
        expect(directHost.querySelector('.recovered-true-entry')?.textContent).toBe('Entry:ok')
        expect(directHost.querySelector('.wrong-dep-default')).toBeNull()
        expect(revokedBlobs.length).toBeGreaterThan(0)
      }
      finally {
        entryHooks.deregister()
      }

      // Case 2: URL-less import error uses entryUrl / loaderBaseUrl on retry without looping on failing loader.
      const urlLessEntryUrl = `${origin}/assets/UrlLessEntry.js`
      httpSources.set(
        `${urlLessEntryUrl}?lazy-retry=1`,
        'export default { render() { return globalThis.__testViewportH__("div", { class: "recovered-url-less" }, "UrlLessOk"); } };',
      )
      let urlLessCalls = 0
      const urlLessHooks = nativeRegisterHooks({
        resolve(specifier, context, nextResolve) {
          if (specifier === urlLessEntryUrl && !context.parentURL?.startsWith('data:'))
            urlLessCalls += 1
          return nextResolve(specifier, context)
        },
        load(url, context, nextLoad) {
          if (url === urlLessEntryUrl)
            throw new TypeError('Failed to fetch dynamically imported module')
          return nextLoad(url, context)
        },
      })
      try {
        const urlLessLoader = runInThisContext(
          `(() => import(${JSON.stringify(urlLessEntryUrl)}))`,
          { importModuleDynamically: vmConstants.USE_MAIN_CONTEXT_DEFAULT_LOADER },
        )
        const urlLessContainer = document.createElement('div')
        document.body.append(urlLessContainer)
        containers.push(urlLessContainer)
        const urlLessApp = createApp({
          render: () => h(ValaxyLazyViewport, {
            loader: urlLessLoader,
            entryUrl: urlLessEntryUrl,
            componentName: 'UrlLessEntry',
          }),
        })
        urlLessApp.use(makeI18n('en'))
        urlLessApp.provide(VALAXY_LAZY_INTEGRITY_MAP_KEY, {})
        urlLessApp.mount(urlLessContainer)
        apps.push(urlLessApp)

        const urlLessHost = urlLessContainer.querySelector('.lazy-viewport') as HTMLElement
        ;(urlLessHost.querySelector('.lazy-viewport-load-btn') as HTMLButtonElement).click()
        await vi.waitFor(() => expect(urlLessHost.dataset.lazyState).toBe('error'))
        expect(urlLessCalls).toBe(1)
        ;(urlLessHost.querySelector('.lazy-viewport-retry') as HTMLButtonElement).click()
        await vi.waitFor(() => expect(urlLessHost.dataset.lazyState).toBe('loaded'))
        expect(urlLessCalls).toBe(1)
        expect(urlLessHost.querySelector('.recovered-url-less')?.textContent).toBe('UrlLessOk')
      }
      finally {
        urlLessHooks.deregister()
      }

      // Case 3 (MUST_FIX 3): Cross-origin CDN stylesheet failure must NOT be misclassified as a module failure
      // and retry must still wait on props.loader() instead of bypassing CDN CSS via importModuleWithRetry().
      httpSources.set(
        `${origin}/assets/CdnStyledWidget.js`,
        'export default { render() { return globalThis.__testViewportH__("div", { class: "cdn-styled-ok" }, "CdnStyledOk"); } };',
      )
      httpSources.set(
        `${origin}/assets/CdnStyledWidget.js?lazy-retry=1`,
        'export default { render() { return globalThis.__testViewportH__("div", { class: "cdn-styled-bypass" }, "ShouldNotBypass"); } };',
      )
      let cdnCssLoaded = false
      let cdnLoaderCalls = 0
      ;(globalThis as Record<string, unknown>).__viewportCdnCheck__ = () => {
        cdnLoaderCalls += 1
        if (!cdnCssLoaded)
          throw new Error('Unable to preload CSS for https://cdn.example.com/widget.css')
        return true
      }
      const cdnLoaderFn = runInThisContext(
        `(() => globalThis.__viewportCdnCheck__() && import(${JSON.stringify(`${origin}/assets/CdnStyledWidget.js`)}))`,
        { importModuleDynamically: vmConstants.USE_MAIN_CONTEXT_DEFAULT_LOADER },
      )
      const cdnContainer = document.createElement('div')
      document.body.append(cdnContainer)
      containers.push(cdnContainer)
      const cdnApp = createApp({
        render: () => h(ValaxyLazyViewport, {
          loader: cdnLoaderFn,
          loaderBaseUrl: chunkBaseUrl,
          componentName: 'CdnStyledWidget',
        }),
      })
      cdnApp.use(makeI18n('en'))
      cdnApp.provide(VALAXY_LAZY_INTEGRITY_MAP_KEY, {})
      cdnApp.mount(cdnContainer)
      apps.push(cdnApp)

      const cdnHost = cdnContainer.querySelector('.lazy-viewport') as HTMLElement
      ;(cdnHost.querySelector('.lazy-viewport-load-btn') as HTMLButtonElement).click()
      await vi.waitFor(() => expect(cdnHost.dataset.lazyState).toBe('error'))
      expect(cdnLoaderCalls).toBe(1)

      // Retry while CDN CSS still fails MUST re-invoke props.loader() and remain in error without mounting CdnStyledWidget.
      ;(cdnHost.querySelector('.lazy-viewport-retry') as HTMLButtonElement).click()
      await vi.waitFor(() => {
        expect(cdnLoaderCalls).toBe(2)
        expect(cdnHost.dataset.lazyState).toBe('error')
        expect(cdnHost.querySelector('.lazy-viewport-retry')).toBeTruthy()
      })
      expect(cdnHost.querySelector('.cdn-styled-bypass')).toBeNull()
      expect(cdnHost.querySelector('.cdn-styled-ok')).toBeNull()

      // Once CDN CSS recovers, clicking Retry mounts cleanly via props.loader().
      cdnCssLoaded = true
      ;(cdnHost.querySelector('.lazy-viewport-retry') as HTMLButtonElement).click()
      await vi.waitFor(() => expect(cdnHost.dataset.lazyState).toBe('loaded'))
      expect(cdnLoaderCalls).toBe(3)
      expect(cdnHost.querySelector('.cdn-styled-ok')?.textContent).toBe('CdnStyledOk')
      delete (globalThis as Record<string, unknown>).__viewportCdnCheck__

      // Case 4 (MUST_FIX 4): Ordinary runtime evaluation error must NOT replay top-level side effects via cache-bust or Blob retry.
      ;(globalThis as Record<string, unknown>).__viewportEvalReplayCount__ = 0
      httpSources.set(
        `${origin}/assets/EvalCrashWidget.js`,
        'globalThis.__viewportEvalReplayCount__ += 1; throw new Error("Eval init boom");',
      )
      httpSources.set(
        `${origin}/assets/EvalCrashWidget.js?lazy-retry=1`,
        'globalThis.__viewportEvalReplayCount__ += 1; throw new Error("Eval init boom");',
      )
      const fetchCallsBeforeEval = (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls.length
      let evalCrashLoaderCalls = 0
      const evalCrashBaseLoaderFn = runInThisContext(
        `(() => import(${JSON.stringify(`${origin}/assets/EvalCrashWidget.js`)}))`,
        { importModuleDynamically: vmConstants.USE_MAIN_CONTEXT_DEFAULT_LOADER },
      )
      const evalCrashContainer = document.createElement('div')
      document.body.append(evalCrashContainer)
      containers.push(evalCrashContainer)
      const evalCrashApp = createApp({
        render: () => h(ValaxyLazyViewport, {
          loader: () => {
            evalCrashLoaderCalls += 1
            return evalCrashBaseLoaderFn()
          },
          entryUrl: `${origin}/assets/EvalCrashWidget.js`,
          loaderBaseUrl: chunkBaseUrl,
          componentName: 'EvalCrashWidget',
        }),
      })
      evalCrashApp.use(makeI18n('en'))
      evalCrashApp.provide(VALAXY_LAZY_INTEGRITY_MAP_KEY, {})
      evalCrashApp.mount(evalCrashContainer)
      apps.push(evalCrashApp)

      const evalCrashHost = evalCrashContainer.querySelector('.lazy-viewport') as HTMLElement
      ;(evalCrashHost.querySelector('.lazy-viewport-load-btn') as HTMLButtonElement).click()
      await vi.waitFor(() => {
        expect(evalCrashHost.dataset.lazyState).toBe('error')
        expect(evalCrashHost.querySelector('.lazy-viewport-retry')).toBeTruthy()
      })
      expect((globalThis as Record<string, unknown>).__viewportEvalReplayCount__).toBe(1)

      ;(evalCrashHost.querySelector('.lazy-viewport-retry') as HTMLButtonElement).click()
      await vi.waitFor(() => {
        expect(evalCrashLoaderCalls).toBe(2)
        expect(evalCrashHost.dataset.lazyState).toBe('error')
      })
      expect((globalThis as Record<string, unknown>).__viewportEvalReplayCount__).toBe(1)
      expect((globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls.length).toBe(fetchCallsBeforeEval)
      delete (globalThis as Record<string, unknown>).__viewportEvalReplayCount__

      // Case 5 (MUST_FIX 3, Round 11): Loaded CDN CSS attached to a JS chunk failure must NOT block JS recovery.
      const loadedCdnUrl = 'https://cdn.example.com/loaded-cdn.css'
      const loadedCdnLink = document.createElement('link')
      loadedCdnLink.rel = 'stylesheet'
      loadedCdnLink.href = loadedCdnUrl
      Object.defineProperty(loadedCdnLink, 'sheet', { configurable: true, value: {} })
      document.head.append(loadedCdnLink)
      extraLinks.push(loadedCdnLink)

      const loadedCdnEntryUrl = `${origin}/assets/LoadedCdnWidget.js`
      httpSources.set(
        `${loadedCdnEntryUrl}?lazy-retry=1`,
        'export default { render() { return globalThis.__testViewportH__("div", { class: "loaded-cdn-js-ok" }, "LoadedCdnJsOk"); } };',
      )
      const loadedCdnJsContainer = document.createElement('div')
      document.body.append(loadedCdnJsContainer)
      containers.push(loadedCdnJsContainer)
      let loadedCdnJsCalls = 0
      const loadedCdnHooks = nativeRegisterHooks({
        resolve(specifier, context, nextResolve) {
          if (specifier === loadedCdnEntryUrl && !context.parentURL?.startsWith('data:'))
            loadedCdnJsCalls += 1
          return nextResolve(specifier, context)
        },
        load(url, context, nextLoad) {
          if (url === loadedCdnEntryUrl) {
            const err = new TypeError(`Failed to fetch dynamically imported module: ${loadedCdnEntryUrl}`)
            const scope = globalThis as Record<string, unknown>
            if (!(scope.__valaxyLazyErrorCssDeps__ instanceof WeakMap))
              scope.__valaxyLazyErrorCssDeps__ = new WeakMap()
            ;(scope.__valaxyLazyErrorCssDeps__ as WeakMap<object, Set<string>>).set(err, new Set([loadedCdnUrl]))
            throw err
          }
          return nextLoad(url, context)
        },
      })
      try {
        const loadedCdnLoader = runInThisContext(
          `(() => import(${JSON.stringify(loadedCdnEntryUrl)}))`,
          { importModuleDynamically: vmConstants.USE_MAIN_CONTEXT_DEFAULT_LOADER },
        )
        const loadedCdnJsApp = createApp({
          render: () => h(ValaxyLazyViewport, {
            loader: loadedCdnLoader,
            entryUrl: loadedCdnEntryUrl,
            componentName: 'LoadedCdnWidget',
          }),
        })
        loadedCdnJsApp.use(makeI18n('en'))
        loadedCdnJsApp.provide(VALAXY_LAZY_INTEGRITY_MAP_KEY, {})
        loadedCdnJsApp.mount(loadedCdnJsContainer)
        apps.push(loadedCdnJsApp)

        const loadedCdnHost = loadedCdnJsContainer.querySelector('.lazy-viewport') as HTMLElement
        ;(loadedCdnHost.querySelector('.lazy-viewport-load-btn') as HTMLButtonElement).click()
        await vi.waitFor(() => {
          expect(loadedCdnHost.dataset.lazyState).toBe('error')
          expect(loadedCdnHost.querySelector('.lazy-viewport-retry')).toBeTruthy()
        })
        expect(loadedCdnJsCalls).toBe(1)

        ;(loadedCdnHost.querySelector('.lazy-viewport-retry') as HTMLButtonElement).click()
        await vi.waitFor(() => expect(loadedCdnHost.dataset.lazyState).toBe('loaded'))
        expect(loadedCdnJsCalls).toBe(1)
        expect(loadedCdnHost.querySelector('.loaded-cdn-js-ok')?.textContent).toBe('LoadedCdnJsOk')
      }
      finally {
        loadedCdnHooks.deregister()
      }

      // Case 6 (MUST_FIX 4, Round 11): Fetch error followed by eval error on retry must clear module recovery state and never cache-bust again.
      ;(globalThis as Record<string, unknown>).__viewportFetchThenEvalCount__ = 0
      const fetchThenEvalUrl = `${origin}/assets/FetchThenEval.js`
      httpSources.set(
        `${fetchThenEvalUrl}?lazy-retry=1`,
        'globalThis.__viewportFetchThenEvalCount__ += 1; throw new Error("Eval failed after fetch recovery");',
      )
      httpSources.set(
        `${fetchThenEvalUrl}?lazy-retry=2`,
        'globalThis.__viewportFetchThenEvalCount__ += 1; throw new Error("Eval failed after fetch recovery");',
      )
      let fetchThenEvalCalls = 0
      const fetchThenEvalHooks = nativeRegisterHooks({
        resolve(specifier, context, nextResolve) {
          if (specifier === fetchThenEvalUrl && !context.parentURL?.startsWith('data:'))
            fetchThenEvalCalls += 1
          return nextResolve(specifier, context)
        },
        load(url, context, nextLoad) {
          if (url === fetchThenEvalUrl)
            throw new TypeError(`Failed to fetch dynamically imported module: ${fetchThenEvalUrl}`)
          return nextLoad(url, context)
        },
      })
      try {
        const fetchThenEvalLoader = runInThisContext(
          `(() => import(${JSON.stringify(fetchThenEvalUrl)}))`,
          { importModuleDynamically: vmConstants.USE_MAIN_CONTEXT_DEFAULT_LOADER },
        )
        const fetchThenEvalContainer = document.createElement('div')
        document.body.append(fetchThenEvalContainer)
        containers.push(fetchThenEvalContainer)
        const fetchThenEvalApp = createApp({
          render: () => h(ValaxyLazyViewport, {
            loader: fetchThenEvalLoader,
            entryUrl: fetchThenEvalUrl,
            componentName: 'FetchThenEvalWidget',
          }),
        })
        fetchThenEvalApp.use(makeI18n('en'))
        fetchThenEvalApp.provide(VALAXY_LAZY_INTEGRITY_MAP_KEY, {})
        fetchThenEvalApp.mount(fetchThenEvalContainer)
        apps.push(fetchThenEvalApp)

        const fetchThenEvalHost = fetchThenEvalContainer.querySelector('.lazy-viewport') as HTMLElement
        ;(fetchThenEvalHost.querySelector('.lazy-viewport-load-btn') as HTMLButtonElement).click()
        await vi.waitFor(() => {
          expect(fetchThenEvalHost.dataset.lazyState).toBe('error')
          expect(fetchThenEvalHost.querySelector('.lazy-viewport-retry')).toBeTruthy()
        })
        expect(fetchThenEvalCalls).toBe(1)

        ;(fetchThenEvalHost.querySelector('.lazy-viewport-retry') as HTMLButtonElement).click()
        await vi.waitFor(() => {
          expect((globalThis as Record<string, unknown>).__viewportFetchThenEvalCount__).toBe(1)
          expect(fetchThenEvalHost.dataset.lazyState).toBe('error')
          expect(fetchThenEvalHost.querySelector('.lazy-viewport-retry')).toBeTruthy()
        })

        ;(fetchThenEvalHost.querySelector('.lazy-viewport-retry') as HTMLButtonElement).click()
        await vi.waitFor(() => expect(fetchThenEvalHost.dataset.lazyState).toBe('error'))
        expect((globalThis as Record<string, unknown>).__viewportFetchThenEvalCount__).toBe(1)
        expect(fetchThenEvalCalls).toBe(1)
      }
      finally {
        fetchThenEvalHooks.deregister()
        delete (globalThis as Record<string, unknown>).__viewportFetchThenEvalCount__
      }

      // Case 7 (MUST_FIX 2, Round 12 & Round 13): Application errors mentioning "dynamically imported module"
      // (including embedded "error loading dynamically imported module ...") or a ".css" URL
      // must NOT trigger Blob replay or bypass the fatal-error guard.
      httpSources.set(`${origin}/assets/AppBroadMsg.js?lazy-retry=1`, 'export default { render() { return null; } };')
      let broadAppCalls = 0
      const broadAppContainer = document.createElement('div')
      document.body.append(broadAppContainer)
      containers.push(broadAppContainer)
      const broadApp = createApp({
        render: () => h(ValaxyLazyViewport, {
          loader: async () => {
            broadAppCalls += 1
            if (broadAppCalls === 1)
              throw new Error('Feature initialization failed in dynamically imported module')
            if (broadAppCalls === 2)
              throw new Error('Widget startup: error loading dynamically imported module metadata from configuration')
            throw new Error('Error loading dynamically imported module: metadata')
          },
          entryUrl: `${origin}/assets/AppBroadMsg.js`,
          componentName: 'AppBroadMsgWidget',
        }),
      })
      broadApp.use(makeI18n('en'))
      broadApp.provide(VALAXY_LAZY_INTEGRITY_MAP_KEY, {})
      broadApp.mount(broadAppContainer)
      apps.push(broadApp)

      const broadHost = broadAppContainer.querySelector('.lazy-viewport') as HTMLElement
      const fetchBeforeBroad = (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls.length
      ;(broadHost.querySelector('.lazy-viewport-load-btn') as HTMLButtonElement).click()
      await vi.waitFor(() => expect(broadHost.dataset.lazyState).toBe('error'))
      expect(broadAppCalls).toBe(1)
      ;(broadHost.querySelector('.lazy-viewport-retry') as HTMLButtonElement).click()
      await vi.waitFor(() => expect(broadAppCalls).toBe(2))
      expect(broadHost.dataset.lazyState).toBe('error')
      ;(broadHost.querySelector('.lazy-viewport-retry') as HTMLButtonElement).click()
      await vi.waitFor(() => expect(broadAppCalls).toBe(3))
      expect(broadHost.dataset.lazyState).toBe('error')
      expect((globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls.length).toBe(fetchBeforeBroad)

      // Application error mentioning a .css URL on retry locks fatalModuleRetryError.
      ;(globalThis as Record<string, unknown>).__viewportCssMentionCount__ = 0
      const cssMentionUrl = `${origin}/assets/AppCssMention.js`
      httpSources.set(`${cssMentionUrl}?lazy-retry=1`, 'globalThis.__viewportCssMentionCount__ += 1; throw new Error("Theme parser rejected https://example.com/custom.css");')
      let cssMentionCalls = 0
      const cssMentionHooks = nativeRegisterHooks({
        resolve(specifier, context, nextResolve) {
          if (specifier === cssMentionUrl && !context.parentURL?.startsWith('data:'))
            cssMentionCalls += 1
          return nextResolve(specifier, context)
        },
        load(url, context, nextLoad) {
          if (url === cssMentionUrl)
            throw new TypeError(`Failed to fetch dynamically imported module: ${cssMentionUrl}`)
          return nextLoad(url, context)
        },
      })
      try {
        const cssMentionLoader = runInThisContext(
          `(() => import(${JSON.stringify(cssMentionUrl)}))`,
          { importModuleDynamically: vmConstants.USE_MAIN_CONTEXT_DEFAULT_LOADER },
        )
        const cssMentionContainer = document.createElement('div')
        document.body.append(cssMentionContainer)
        containers.push(cssMentionContainer)
        const cssMentionApp = createApp({
          render: () => h(ValaxyLazyViewport, {
            loader: cssMentionLoader,
            entryUrl: cssMentionUrl,
            componentName: 'AppCssMentionWidget',
          }),
        })
        cssMentionApp.use(makeI18n('en'))
        cssMentionApp.provide(VALAXY_LAZY_INTEGRITY_MAP_KEY, {})
        cssMentionApp.mount(cssMentionContainer)
        apps.push(cssMentionApp)

        const cssMentionHost = cssMentionContainer.querySelector('.lazy-viewport') as HTMLElement
        ;(cssMentionHost.querySelector('.lazy-viewport-load-btn') as HTMLButtonElement).click()
        await vi.waitFor(() => {
          expect(cssMentionCalls).toBe(1)
          expect(cssMentionHost.dataset.lazyState).toBe('error')
          expect(cssMentionHost.querySelector('.lazy-viewport-retry')).toBeTruthy()
        })
        ;(cssMentionHost.querySelector('.lazy-viewport-retry') as HTMLButtonElement).click()
        await vi.waitFor(() => {
          expect((globalThis as Record<string, unknown>).__viewportCssMentionCount__).toBe(1)
          expect(cssMentionHost.dataset.lazyState).toBe('error')
          expect(cssMentionHost.querySelector('.lazy-viewport-retry')).toBeTruthy()
        })
        const fetchAfterFirstRetry = (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls.length
        ;(cssMentionHost.querySelector('.lazy-viewport-retry') as HTMLButtonElement).click()
        await vi.waitFor(() => expect(cssMentionHost.dataset.lazyState).toBe('error'))
        expect((globalThis as Record<string, unknown>).__viewportCssMentionCount__).toBe(1)
        expect(cssMentionCalls).toBe(1)
        expect((globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls.length).toBe(fetchAfterFirstRetry)
      }
      finally {
        cssMentionHooks.deregister()
        delete (globalThis as Record<string, unknown>).__viewportCssMentionCount__
      }

      // Case 8 (MUST_FIX 1, Round 12): Concurrent viewports retrying after HTTP 503 remain recoverable on both viewports.
      const shared503Url = `${origin}/assets/Concurrent503.js`
      let release503Gate!: () => void
      const gate503 = new Promise<void>((res) => {
        release503Gate = res
      })
      let return503 = true
      let count503Fetches = 0
      const origFetchBefore503 = globalThis.fetch
      globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input)
        if (url.startsWith(shared503Url)) {
          count503Fetches += 1
          if (return503) {
            if (count503Fetches === 1)
              await gate503
            return new Response('Service Unavailable', { status: 503, headers: { 'content-type': 'text/plain' } })
          }
          return new Response(
            'export default { render() { return globalThis.__testViewportH__("div", { class: "recovered-503" }, "Recovered503"); } };',
            { status: 200, headers: { 'content-type': 'text/javascript' } },
          )
        }
        return origFetchBefore503(input, init)
      }) as typeof fetch

      try {
        const make503Viewport = () => {
          const c = document.createElement('div')
          document.body.append(c)
          containers.push(c)
          const loader503 = runInThisContext(
            `(() => import(${JSON.stringify(shared503Url)}))`,
            { importModuleDynamically: vmConstants.USE_MAIN_CONTEXT_DEFAULT_LOADER },
          )
          const a = createApp({
            render: () => h(ValaxyLazyViewport, {
              loader: loader503,
              entryUrl: shared503Url,
              componentName: 'Concurrent503Widget',
            }),
          })
          a.use(makeI18n('en'))
          a.provide(VALAXY_LAZY_INTEGRITY_MAP_KEY, {})
          a.mount(c)
          apps.push(a)
          return c.querySelector('.lazy-viewport') as HTMLElement
        }

        const vp503A = make503Viewport()
        const vp503B = make503Viewport()
        ;(vp503A.querySelector('.lazy-viewport-load-btn') as HTMLButtonElement).click()
        ;(vp503B.querySelector('.lazy-viewport-load-btn') as HTMLButtonElement).click()
        await vi.waitFor(() => {
          expect(vp503A.dataset.lazyState).toBe('error')
          expect(vp503B.dataset.lazyState).toBe('error')
        })

        ;(vp503A.querySelector('.lazy-viewport-retry') as HTMLButtonElement).click()
        ;(vp503B.querySelector('.lazy-viewport-retry') as HTMLButtonElement).click()
        await vi.waitFor(() => expect(count503Fetches).toBe(1))
        release503Gate()
        await vi.waitFor(() => {
          expect(vp503A.dataset.lazyState).toBe('error')
          expect(vp503B.dataset.lazyState).toBe('error')
        })

        return503 = false
        ;(vp503A.querySelector('.lazy-viewport-retry') as HTMLButtonElement).click()
        ;(vp503B.querySelector('.lazy-viewport-retry') as HTMLButtonElement).click()
        await vi.waitFor(() => {
          expect(vp503A.dataset.lazyState).toBe('loaded')
          expect(vp503B.dataset.lazyState).toBe('loaded')
        })
        expect(vp503A.querySelector('.recovered-503')?.textContent).toBe('Recovered503')
        expect(vp503B.querySelector('.recovered-503')?.textContent).toBe('Recovered503')

        // MUST_FIX 1 (Round 16): Retrying a shared-chunk `.then(n => n.n)` loader preserves the export selection and renders the widget.
        const sharedChunkUrl = `${origin}/assets/SharedWidgetsChunk.js`
        const sharedChunkSource = [
          'const CompA = { render() { return globalThis.__testViewportH__("div", { class: "shared-chunk-a" }, "SharedChunkA"); } };',
          'const CompB = { render() { return globalThis.__testViewportH__("div", { class: "shared-chunk-b" }, "SharedChunkB"); } };',
          'export { CompA as n, CompB as t };',
        ].join('\n')
        httpSources.set(`${sharedChunkUrl}?lazy-retry=1`, sharedChunkSource)
        const sharedChunkLoader = runInThisContext(
          `(() => import(${JSON.stringify(sharedChunkUrl)}).then(n => n.n))`,
          { importModuleDynamically: vmConstants.USE_MAIN_CONTEXT_DEFAULT_LOADER },
        )
        const sharedChunkContainer = document.createElement('div')
        document.body.append(sharedChunkContainer)
        containers.push(sharedChunkContainer)
        const sharedChunkApp = createApp({
          render: () => h(ValaxyLazyViewport, {
            loader: sharedChunkLoader,
            loaderBaseUrl: chunkBaseUrl,
            componentName: 'SharedChunkWidgetA',
          }),
        })
        sharedChunkApp.use(makeI18n('en'))
        sharedChunkApp.provide(VALAXY_LAZY_INTEGRITY_MAP_KEY, {})
        sharedChunkApp.mount(sharedChunkContainer)
        apps.push(sharedChunkApp)
        const sharedChunkHost = sharedChunkContainer.querySelector('.lazy-viewport') as HTMLElement
        ;(sharedChunkHost.querySelector('.lazy-viewport-load-btn') as HTMLButtonElement).click()
        await vi.waitFor(() => expect(sharedChunkHost.dataset.lazyState).toBe('error'))
        ;(sharedChunkHost.querySelector('.lazy-viewport-retry') as HTMLButtonElement).click()
        await vi.waitFor(() => expect(sharedChunkHost.dataset.lazyState).toBe('loaded'))
        expect(sharedChunkHost.querySelector('.shared-chunk-a')?.textContent).toBe('SharedChunkA')

        // MUST_FIX 2 (Round 17): `async () => (await import(...)).WidgetB` preserves export selection on retry,
        // and unsupported transforms do not bypass `loader()` to mount default export `CompA`.
        const asyncMemberChunkUrl = `${origin}/assets/AsyncMemberWidgets.js`
        httpSources.set(`${asyncMemberChunkUrl}?lazy-retry=1`, [
          'export default { render() { return globalThis.__testViewportH__("div", { class: "wrong-default-a" }, "DefaultA"); } };',
          'export const WidgetB = { render() { return globalThis.__testViewportH__("div", { class: "async-member-b" }, "AsyncMemberB"); } };',
        ].join('\n'))
        const asyncMemberLoader = runInThisContext(
          `(async () => (await import(${JSON.stringify(asyncMemberChunkUrl)})).WidgetB)`,
          { importModuleDynamically: vmConstants.USE_MAIN_CONTEXT_DEFAULT_LOADER },
        )
        const asyncMemberContainer = document.createElement('div')
        document.body.append(asyncMemberContainer)
        containers.push(asyncMemberContainer)
        const asyncMemberApp = createApp({
          render: () => h(ValaxyLazyViewport, {
            loader: asyncMemberLoader,
            loaderBaseUrl: chunkBaseUrl,
            componentName: 'AsyncMemberWidgetB',
          }),
        })
        asyncMemberApp.use(makeI18n('en'))
        asyncMemberApp.provide(VALAXY_LAZY_INTEGRITY_MAP_KEY, {})
        asyncMemberApp.mount(asyncMemberContainer)
        apps.push(asyncMemberApp)
        const asyncMemberHost = asyncMemberContainer.querySelector('.lazy-viewport') as HTMLElement
        ;(asyncMemberHost.querySelector('.lazy-viewport-load-btn') as HTMLButtonElement).click()
        await vi.waitFor(() => expect(asyncMemberHost.dataset.lazyState).toBe('error'))
        ;(asyncMemberHost.querySelector('.lazy-viewport-retry') as HTMLButtonElement).click()
        await vi.waitFor(() => expect(asyncMemberHost.dataset.lazyState).toBe('loaded'))
        expect(asyncMemberHost.querySelector('.async-member-b')?.textContent).toBe('AsyncMemberB')
        expect(asyncMemberHost.querySelector('.wrong-default-a')).toBeNull()

        const unsupportedChunkUrl = `${origin}/assets/UnsupportedShapeChunk.js`
        httpSources.set(`${unsupportedChunkUrl}?lazy-retry=1`, [
          'export default { render() { return globalThis.__testViewportH__("div", { class: "should-never-render-default" }, "Default"); } };',
          'export const WidgetB = { render() { return globalThis.__testViewportH__("div", { class: "should-render-b" }, "WrappedB"); } };',
        ].join('\n'))
        const unsupportedLoader = runInThisContext(
          `(async () => ({ ...(await import(${JSON.stringify(unsupportedChunkUrl)})).WidgetB }))`,
          { importModuleDynamically: vmConstants.USE_MAIN_CONTEXT_DEFAULT_LOADER },
        )
        const unsupportedContainer = document.createElement('div')
        document.body.append(unsupportedContainer)
        containers.push(unsupportedContainer)
        const unsupportedApp = createApp({
          render: () => h(ValaxyLazyViewport, {
            loader: unsupportedLoader,
            loaderBaseUrl: chunkBaseUrl,
            componentName: 'UnsupportedShapeWidget',
          }),
        })
        unsupportedApp.use(makeI18n('en'))
        unsupportedApp.provide(VALAXY_LAZY_INTEGRITY_MAP_KEY, {})
        unsupportedApp.mount(unsupportedContainer)
        apps.push(unsupportedApp)
        const unsupportedHost = unsupportedContainer.querySelector('.lazy-viewport') as HTMLElement
        ;(unsupportedHost.querySelector('.lazy-viewport-load-btn') as HTMLButtonElement).click()
        await vi.waitFor(() => expect(unsupportedHost.dataset.lazyState).toBe('error'))
        ;(unsupportedHost.querySelector('.lazy-viewport-retry') as HTMLButtonElement).click()
        await nextTick()
        await new Promise(resolve => setTimeout(resolve, 20))
        expect(unsupportedHost.dataset.lazyState).toBe('error')
        expect(unsupportedHost.querySelector('.should-never-render-default')).toBeNull()

        // MUST_FIX 1 (Round 17): Under simulated `script-src 'self'` CSP where blob probing is blocked,
        // a widget that initialized once and failed loading an optional cross-origin module must NOT replay to count 2 on retry.
        const cspEntryUrl = `${origin}/assets/CspInitWidget.js`
        const blockedCrossOriginUrl = 'https://cdn.blocked.example/opt.js'
        ;(globalThis as Record<string, unknown>).__vpCspInitCount__ = 0
        httpSources.set(cspEntryUrl, `globalThis.__vpCspInitCount__ += 1; await import(${JSON.stringify(blockedCrossOriginUrl)}); export default { render() { return null; } };`)
        httpSources.set(`${cspEntryUrl}?lazy-retry=1`, httpSources.get(cspEntryUrl)!)
        let blockedProbes = 0
        const origCreateObjectURLForCsp = URL.createObjectURL
        URL.createObjectURL = ((blob: Blob) => {
          const url = origCreateObjectURLForCsp(blob)
          const src = (blob as MemoryBlob)[blobTextSymbol] ?? ''
          if (src.includes('__valaxy_link_probe_nonexistent__') || src.includes('__valaxy_blob_probe_ok__')) {
            blobSeq += 1
            return `data:text/javascript;charset=utf-8,//csp-blocked-${blobSeq}`
          }
          return url
        }) as typeof URL.createObjectURL
        const cspHooks = nativeRegisterHooks({
          resolve(specifier, context, nextResolve) {
            if (specifier === blockedCrossOriginUrl)
              return { shortCircuit: true, url: specifier }
            return nextResolve(specifier, context)
          },
          load(url, context, nextLoad) {
            if (url === blockedCrossOriginUrl)
              throw new TypeError(`Failed to fetch dynamically imported module: ${url}`)
            if (url.includes('//csp-blocked-')) {
              blockedProbes += 1
              throw new TypeError(`Failed to fetch dynamically imported module: ${url}`)
            }
            return nextLoad(url, context)
          },
        })
        try {
          const cspLoader = runInThisContext(
            `(() => import(${JSON.stringify(cspEntryUrl)}))`,
            { importModuleDynamically: vmConstants.USE_MAIN_CONTEXT_DEFAULT_LOADER },
          )
          const cspContainer = document.createElement('div')
          document.body.append(cspContainer)
          containers.push(cspContainer)
          const cspApp = createApp({
            render: () => h(ValaxyLazyViewport, {
              loader: cspLoader,
              entryUrl: cspEntryUrl,
              componentName: 'CspInitWidget',
            }),
          })
          cspApp.use(makeI18n('en'))
          cspApp.provide(VALAXY_LAZY_INTEGRITY_MAP_KEY, {})
          cspApp.mount(cspContainer)
          apps.push(cspApp)
          const cspHost = cspContainer.querySelector('.lazy-viewport') as HTMLElement
          ;(cspHost.querySelector('.lazy-viewport-load-btn') as HTMLButtonElement).click()
          await vi.waitFor(() => expect(cspHost.dataset.lazyState).toBe('error'))
          expect((globalThis as Record<string, unknown>).__vpCspInitCount__).toBe(1)
          ;(cspHost.querySelector('.lazy-viewport-retry') as HTMLButtonElement).click()
          await vi.waitFor(() => expect(blockedProbes).toBeGreaterThan(0))
          await vi.waitFor(() => expect(cspHost.dataset.lazyState).toBe('error'))
          expect((globalThis as Record<string, unknown>).__vpCspInitCount__).toBe(1)
        }
        finally {
          cspHooks.deregister()
          URL.createObjectURL = origCreateObjectURLForCsp
          delete (globalThis as Record<string, unknown>).__vpCspInitCount__
        }

        // MUST_FIX 3 (Round 16) & MUST_FIX 1 (Round 18): Genuine nested dynamic import failure in an already-linked module
        // does NOT replay initialization on retry AND immediately propagates terminal error to sibling viewports for the same entryUrl.
        ;(globalThis as Record<string, unknown>).__vpNestedInitCount__ = 0
        const nestedEntryUrl = `${origin}/assets/NestedInitWidget.js`
        const nestedHelperUrl = `${origin}/assets/NestedInitHelper.js`
        httpSources.set(nestedHelperUrl, `export async function runHelper() { return await import(${JSON.stringify(`${origin}/assets/NestedMissingDep.js`)}); }`)
        httpSources.set(nestedEntryUrl, `import { runHelper } from "./NestedInitHelper.js"; globalThis.__vpNestedInitCount__ += 1; await runHelper(); export default { render() { return null; } };`)
        httpSources.set(`${nestedEntryUrl}?lazy-retry=1`, httpSources.get(nestedEntryUrl)!)
        const nestedDynLoader = runInThisContext(
          `(() => import(${JSON.stringify(nestedEntryUrl)}))`,
          { importModuleDynamically: vmConstants.USE_MAIN_CONTEXT_DEFAULT_LOADER },
        )
        const nestedDynContainer = document.createElement('div')
        document.body.append(nestedDynContainer)
        containers.push(nestedDynContainer)
        const nestedDynApp = createApp({
          render: () => h(ValaxyLazyViewport, {
            loader: nestedDynLoader,
            entryUrl: nestedEntryUrl,
            componentName: 'NestedDynWidget',
          }),
        })
        nestedDynApp.use(makeI18n('en'))
        nestedDynApp.provide(VALAXY_LAZY_INTEGRITY_MAP_KEY, {})
        nestedDynApp.mount(nestedDynContainer)
        apps.push(nestedDynApp)
        const nestedDynHost = nestedDynContainer.querySelector('.lazy-viewport') as HTMLElement
        ;(nestedDynHost.querySelector('.lazy-viewport-load-btn') as HTMLButtonElement).click()
        await vi.waitFor(() => expect(nestedDynHost.dataset.lazyState).toBe('error'))
        expect((globalThis as Record<string, unknown>).__vpNestedInitCount__).toBe(1)
        ;(nestedDynHost.querySelector('.lazy-viewport-retry') as HTMLButtonElement).click()
        await nextTick()
        await new Promise(resolve => setTimeout(resolve, 20))
        expect(nestedDynHost.dataset.lazyState).toBe('error')
        expect((globalThis as Record<string, unknown>).__vpNestedInitCount__).toBe(1)

        const nestedSiblingCalls = { count: 0 }
        const nestedSiblingContainer = document.createElement('div')
        document.body.append(nestedSiblingContainer)
        containers.push(nestedSiblingContainer)
        const nestedSiblingApp = createApp({
          render: () => h(ValaxyLazyViewport, {
            loader: () => {
              nestedSiblingCalls.count += 1
              return nestedDynLoader()
            },
            entryUrl: nestedEntryUrl,
            componentName: 'NestedDynWidgetSibling',
          }),
        })
        nestedSiblingApp.use(makeI18n('en'))
        nestedSiblingApp.provide(VALAXY_LAZY_INTEGRITY_MAP_KEY, {})
        nestedSiblingApp.mount(nestedSiblingContainer)
        apps.push(nestedSiblingApp)
        const nestedSiblingHost = nestedSiblingContainer.querySelector('.lazy-viewport') as HTMLElement
        ;(nestedSiblingHost.querySelector('.lazy-viewport-load-btn') as HTMLButtonElement).click()
        await vi.waitFor(() => expect(nestedSiblingHost.dataset.lazyState).toBe('error'))
        expect(nestedSiblingCalls.count).toBe(1)
        ;(nestedSiblingHost.querySelector('.lazy-viewport-retry') as HTMLButtonElement).click()
        await nextTick()
        await new Promise(resolve => setTimeout(resolve, 20))
        expect(nestedSiblingHost.dataset.lazyState).toBe('error')
        expect(nestedSiblingCalls.count).toBe(1)
        expect((globalThis as Record<string, unknown>).__vpNestedInitCount__).toBe(1)
        delete (globalThis as Record<string, unknown>).__vpNestedInitCount__
      }
      finally {
        globalThis.fetch = origFetchBefore503
      }

      // MUST_FIX 2 (Round 18): Loader containing a commented-out `import(...)` retries the genuine real module URL.
      const commentRealUrl = `${origin}/assets/CommentRealWidget.js`
      httpSources.set(`${commentRealUrl}?lazy-retry=1`, `export default { render() { return globalThis.__testViewportH__('div', { class: 'comment-real-ok' }, 'CommentRealOk') } };`)
      const commentLoader = runInThisContext(
        `(() => { /* import(${JSON.stringify(`${origin}/assets/CommentIgnored.js`)}); */ return import(${JSON.stringify(commentRealUrl)}); })`,
        { importModuleDynamically: vmConstants.USE_MAIN_CONTEXT_DEFAULT_LOADER },
      )
      const commentContainer = document.createElement('div')
      document.body.append(commentContainer)
      containers.push(commentContainer)
      const commentApp = createApp({
        render: () => h(ValaxyLazyViewport, {
          loader: commentLoader,
          componentName: 'CommentIgnoredImportWidget',
        }),
      })
      commentApp.use(makeI18n('en'))
      commentApp.provide(VALAXY_LAZY_INTEGRITY_MAP_KEY, {})
      commentApp.mount(commentContainer)
      apps.push(commentApp)
      const commentHost = commentContainer.querySelector('.lazy-viewport') as HTMLElement
      ;(commentHost.querySelector('.lazy-viewport-load-btn') as HTMLButtonElement).click()
      await vi.waitFor(() => expect(commentHost.dataset.lazyState).toBe('error'))
      ;(commentHost.querySelector('.lazy-viewport-retry') as HTMLButtonElement).click()
      await vi.waitFor(() => expect(commentHost.dataset.lazyState).toBe('loaded'))
      expect(commentHost.querySelector('.comment-real-ok')?.textContent).toBe('CommentRealOk')

      // SHOULD_FIX 1 (Round 16 & Round 18): Genuine same-chunk dynamic import factories with different `.then(...)` exports
      // keep stylesheet failures isolated without overriding `.toString()`.
      const sameChunkSharedUrl = `${origin}/assets/SameChunkReal.js`
      const sameChunkImporterUrl = `${origin}/assets/SameChunkImporter.js`
      httpSources.set(sameChunkSharedUrl, `export const A = { render() { return globalThis.__testViewportH__('div', { class: 'same-a' }, 'SameA') } }; export const B = { render() { return globalThis.__testViewportH__('div', { class: 'same-b' }, 'SameB') } };`)
      httpSources.set(sameChunkImporterUrl, [
        'const __vitePreload = (baseModule, deps) => {',
        '  if (deps && deps.length) {',
        '    return Promise.all(deps.map((dep) => {',
        '      const link = document.createElement("link");',
        '      link.rel = "stylesheet";',
        '      link.href = new URL(dep, location.href).href;',
        '      document.head.appendChild(link);',
        '      return new Promise((res, rej) => {',
        '        const onDone = (e) => {',
        '          link.removeEventListener("load", onDone);',
        '          link.removeEventListener("error", onDone);',
        '          if (e.type === "error") rej(new Error("Unable to preload CSS for " + dep));',
        '          else res(e);',
        '        };',
        '        link.addEventListener("load", onDone);',
        '        link.addEventListener("error", onDone);',
        '      });',
        '    })).then(() => baseModule());',
        '  }',
        '  return baseModule();',
        '};',
        `export const loadA = () => __vitePreload(() => import("./SameChunkReal.js").then(m => m.A), [${JSON.stringify(`${origin}/assets/SameChunkFailA.css`)}]);`,
        'export const loadB = () => import("./SameChunkReal.js").then(m => m.B);',
      ].join('\n'))
      const sameChunkImporter = await import(sameChunkImporterUrl) as { loadA: () => Promise<unknown>, loadB: () => Promise<unknown> }
      const sameChunkLinks: HTMLLinkElement[] = []
      const origSameHeadAppend = document.head.appendChild.bind(document.head)
      const headAppendSpy = vi.spyOn(document.head, 'appendChild').mockImplementation((<T extends Node>(node: T) => {
        const res = origSameHeadAppend(node)
        if (node instanceof HTMLLinkElement && node.rel === 'stylesheet') {
          sameChunkLinks.push(node)
          extraLinks.push(node)
        }
        return res
      }) as typeof document.head.appendChild)
      try {
        const activeSameChunkLoader = ref(sameChunkImporter.loadA)
        const sameChunkContainer = document.createElement('div')
        document.body.append(sameChunkContainer)
        containers.push(sameChunkContainer)
        const sameChunkApp = createApp({
          render: () => h(ValaxyLazyViewport, {
            loader: activeSameChunkLoader.value,
            loaderBaseUrl: sameChunkImporterUrl,
            componentName: 'SameChunkRealWidget',
          }),
        })
        sameChunkApp.use(makeI18n('en'))
        sameChunkApp.provide(VALAXY_LAZY_INTEGRITY_MAP_KEY, {})
        sameChunkApp.mount(sameChunkContainer)
        apps.push(sameChunkApp)
        await nextTick()
        const sameChunkHost = sameChunkContainer.querySelector('.lazy-viewport') as HTMLElement
        ;(sameChunkHost.querySelector('.lazy-viewport-load-btn') as HTMLButtonElement).click()
        await vi.waitFor(() => expect(sameChunkLinks.some(l => l.href.includes('SameChunkFailA.css'))).toBe(true))
        sameChunkLinks.find(l => l.href.includes('SameChunkFailA.css'))!.dispatchEvent(new Event('error'))
        await vi.waitFor(() => expect(sameChunkHost.dataset.lazyState).toBe('error'))

        const linksBeforeSameB = sameChunkLinks.length
        activeSameChunkLoader.value = sameChunkImporter.loadB
        await nextTick()
        expect(sameChunkHost.dataset.lazyState).toBe('idle')
        ;(sameChunkHost.querySelector('.lazy-viewport-load-btn') as HTMLButtonElement).click()
        await vi.waitFor(() => expect(sameChunkHost.dataset.lazyState).toBe('loaded'))
        expect(sameChunkLinks.slice(linksBeforeSameB).some(l => l.href.includes('SameChunkFailA.css'))).toBe(false)
        expect(sameChunkHost.querySelector('.same-b')?.textContent).toBe('SameB')
      }
      finally {
        headAppendSpy.mockRestore()
      }

      // MUST_FIX 1 (Round 19): Blob recovery evaluation failure records terminal state so sibling viewports never replay initializer.
      ;(globalThis as Record<string, unknown>).__vpBlobEvalCount__ = 0
      const blobEvalMissingDep = `${origin}/assets/BlobEvalMissingDep.js`
      const blobEvalEntryUrl = `${origin}/assets/BlobEvalEntry.js`
      httpSources.set(`${blobEvalMissingDep}?lazy-retry=1`, 'export const ok = 1;')
      httpSources.set(`${blobEvalEntryUrl}?lazy-retry=1`, `import { ok } from "./BlobEvalMissingDep.js"; void ok; globalThis.__vpBlobEvalCount__ += 1; throw new Error("blob eval crash");`)
      const blobEvalHooks = nativeRegisterHooks({
        load(url, context, nextLoad) {
          if (url === blobEvalEntryUrl) {
            return {
              shortCircuit: true,
              format: 'module',
              source: 'import { ok } from "./BlobEvalMissingDep.js"; export default { ok };',
            }
          }
          return nextLoad(url, context)
        },
      })
      try {
        const makeBlobEvalVp = () => {
          const c = document.createElement('div')
          document.body.append(c)
          containers.push(c)
          const blobEvalLoader = runInThisContext(
            `(() => import(${JSON.stringify(blobEvalEntryUrl)}))`,
            { importModuleDynamically: vmConstants.USE_MAIN_CONTEXT_DEFAULT_LOADER },
          )
          const a = createApp({
            render: () => h(ValaxyLazyViewport, {
              loader: blobEvalLoader,
              componentName: 'BlobEvalCrashWidget',
            }),
          })
          a.use(makeI18n('en'))
          a.provide(VALAXY_LAZY_INTEGRITY_MAP_KEY, {})
          a.mount(c)
          apps.push(a)
          return c.querySelector('.lazy-viewport') as HTMLElement
        }

        const blobEvalVp1 = makeBlobEvalVp()
        const blobEvalVp2 = makeBlobEvalVp()
        ;(blobEvalVp1.querySelector('.lazy-viewport-load-btn') as HTMLButtonElement).click()
        ;(blobEvalVp2.querySelector('.lazy-viewport-load-btn') as HTMLButtonElement).click()
        await vi.waitFor(() => {
          expect(blobEvalVp1.dataset.lazyState).toBe('error')
          expect(blobEvalVp2.dataset.lazyState).toBe('error')
        })

        ;(blobEvalVp1.querySelector('.lazy-viewport-retry') as HTMLButtonElement).click()
        await vi.waitFor(() => {
          expect((globalThis as Record<string, unknown>).__vpBlobEvalCount__).toBe(1)
          expect(blobEvalVp1.dataset.lazyState).toBe('error')
        })
        ;(blobEvalVp2.querySelector('.lazy-viewport-retry') as HTMLButtonElement).click()
        await nextTick()
        await new Promise(resolve => setTimeout(resolve, 20))
        expect(blobEvalVp2.dataset.lazyState).toBe('error')
        expect((globalThis as Record<string, unknown>).__vpBlobEvalCount__).toBe(1)
      }
      finally {
        blobEvalHooks.deregister()
        delete (globalThis as Record<string, unknown>).__vpBlobEvalCount__
      }

      // MUST_FIX 2 (Round 19): Custom wrapper `selectWidget(() => import(...), ['WidgetB'])` and opaque loader with `entryUrl`
      // never overwrite custom export selection with `default` WidgetA on retry.
      const customWidgetsUrl = `${origin}/assets/CustomSelectedWidgets.js`
      const customMetaWidgetsUrl = `${origin}/assets/CustomMetaThreeArgWidgets.js`
      const customWidgetsSrc = [
        'export default { render() { return globalThis.__testViewportH__("div", { class: "wrong-default-a" }, "WrongDefaultA"); } };',
        'export const WidgetB = { render() { return globalThis.__testViewportH__("div", { class: "custom-widget-b" }, "CustomWidgetB"); } };',
      ].join('\n')
      httpSources.set(`${customWidgetsUrl}?lazy-retry=1`, customWidgetsSrc)
      httpSources.set(`${customMetaWidgetsUrl}?lazy-retry=1`, customWidgetsSrc)
      let failCustomWidgets = true
      const customSelectHooks = nativeRegisterHooks({
        load(url, context, nextLoad) {
          if (url === customWidgetsUrl || url === customMetaWidgetsUrl) {
            if (failCustomWidgets)
              throw new TypeError(`Failed to fetch dynamically imported module: ${url}`)
            return { shortCircuit: true, format: 'module', source: customWidgetsSrc }
          }
          return nextLoad(url, context)
        },
      })
      try {
        ;(globalThis as Record<string, unknown>).__vpSelectWidgetFn__ = async (fn: () => Promise<{ WidgetB: Component }>, picks: string[]) => {
          const mod = await fn()
          return (mod as Record<string, unknown>)[picks[0]]
        }
        const selectArrayLoader = runInThisContext(
          `(() => globalThis.__vpSelectWidgetFn__(() => import(${JSON.stringify(customWidgetsUrl)}), ["WidgetB"]))`,
          { importModuleDynamically: vmConstants.USE_MAIN_CONTEXT_DEFAULT_LOADER },
        )
        const opaqueContainer = document.createElement('div')
        document.body.append(opaqueContainer)
        containers.push(opaqueContainer)
        const opaqueApp = createApp({
          render: () => h(ValaxyLazyViewport, {
            loader: selectArrayLoader,
            entryUrl: customWidgetsUrl,
            componentName: 'CustomSelectedWidget',
          }),
        })
        opaqueApp.use(makeI18n('en'))
        opaqueApp.provide(VALAXY_LAZY_INTEGRITY_MAP_KEY, {})
        opaqueApp.mount(opaqueContainer)
        apps.push(opaqueApp)
        const opaqueHost = opaqueContainer.querySelector('.lazy-viewport') as HTMLElement
        ;(opaqueHost.querySelector('.lazy-viewport-load-btn') as HTMLButtonElement).click()
        await vi.waitFor(() => expect(opaqueHost.dataset.lazyState).toBe('error'))

        failCustomWidgets = false
        ;(opaqueHost.querySelector('.lazy-viewport-retry') as HTMLButtonElement).click()
        await vi.waitFor(() => expect(opaqueHost.dataset.lazyState).toBe('loaded'))
        expect(opaqueHost.querySelector('.custom-widget-b')?.textContent).toBe('CustomWidgetB')
        expect(opaqueHost.querySelector('.wrong-default-a')).toBeNull()

        // MUST_FIX 3 (Round 20 / R19 M2): `selectWidget(() => import(...), [], import.meta.url)` in a mounted viewport
        // also preserves WidgetB instead of matching preload heuristics on the 3rd arg.
        failCustomWidgets = true
        ;(globalThis as Record<string, unknown>).__vpSelectMetaFn__ = async (fn: () => Promise<{ WidgetB: Component }>) => {
          const mod = await fn()
          return mod.WidgetB
        }
        const selectMetaMod = await import(`data:text/javascript;charset=utf-8,${encodeURIComponent(`export const loader = () => globalThis.__vpSelectMetaFn__(() => import(${JSON.stringify(customMetaWidgetsUrl)}), [], import.meta.url);`)}`) as { loader: () => Promise<Component> }
        const selectMetaContainer = document.createElement('div')
        document.body.append(selectMetaContainer)
        containers.push(selectMetaContainer)
        const selectMetaApp = createApp({
          render: () => h(ValaxyLazyViewport, {
            loader: selectMetaMod.loader,
            componentName: 'SelectMetaThreeArgWidget',
          }),
        })
        selectMetaApp.use(makeI18n('en'))
        selectMetaApp.provide(VALAXY_LAZY_INTEGRITY_MAP_KEY, {})
        selectMetaApp.mount(selectMetaContainer)
        apps.push(selectMetaApp)
        const selectMetaHost = selectMetaContainer.querySelector('.lazy-viewport') as HTMLElement
        ;(selectMetaHost.querySelector('.lazy-viewport-load-btn') as HTMLButtonElement).click()
        await vi.waitFor(() => expect(selectMetaHost.dataset.lazyState).toBe('error'))

        failCustomWidgets = false
        ;(selectMetaHost.querySelector('.lazy-viewport-retry') as HTMLButtonElement).click()
        await vi.waitFor(() => expect(selectMetaHost.dataset.lazyState).toBe('loaded'))
        expect(selectMetaHost.querySelector('.custom-widget-b')?.textContent).toBe('CustomWidgetB')
        expect(selectMetaHost.querySelector('.wrong-default-a')).toBeNull()
        delete (globalThis as Record<string, unknown>).__vpSelectMetaFn__
      }
      finally {
        customSelectHooks.deregister()
        delete (globalThis as Record<string, unknown>).__vpSelectWidgetFn__
      }

      // MUST_FIX 3 (Round 19): `<script type="importmap">` SRI is verified during viewport Blob recovery and refuses tampered bytes.
      const sriViewportUrl = `${origin}/assets/SriVpWidget.js`
      const sriViewportSource = 'export default { render() { return globalThis.__testViewportH__("div", { class: "sri-vp-ok" }, "SriVpOk"); } };'
      const sriViewportHash = `sha256-${createHash('sha256').update(sriViewportSource).digest('base64')}`
      const importMapScript = document.createElement('script')
      importMapScript.type = 'importmap'
      importMapScript.textContent = JSON.stringify({
        integrity: {
          [sriViewportUrl]: sriViewportHash,
        },
      })
      document.head.append(importMapScript)
      try {
        httpSources.set(`${sriViewportUrl}?lazy-retry=1`, 'globalThis.__sriVpTamperedRan = true; export default { render() { return null; } };')
        const sriLoader = runInThisContext(
          `(() => import(${JSON.stringify(sriViewportUrl)}))`,
          { importModuleDynamically: vmConstants.USE_MAIN_CONTEXT_DEFAULT_LOADER },
        )
        const sriVpContainer = document.createElement('div')
        document.body.append(sriVpContainer)
        containers.push(sriVpContainer)
        const sriVpApp = createApp({
          render: () => h(ValaxyLazyViewport, {
            loader: sriLoader,
            componentName: 'SriVpWidget',
          }),
        })
        sriVpApp.use(makeI18n('en'))
        sriVpApp.provide(VALAXY_LAZY_INTEGRITY_MAP_KEY, { [sriViewportUrl]: sriViewportHash })
        sriVpApp.mount(sriVpContainer)
        apps.push(sriVpApp)
        const sriVpHost = sriVpContainer.querySelector('.lazy-viewport') as HTMLElement
        ;(sriVpHost.querySelector('.lazy-viewport-load-btn') as HTMLButtonElement).click()
        await vi.waitFor(() => expect(sriVpHost.dataset.lazyState).toBe('error'))

        ;(sriVpHost.querySelector('.lazy-viewport-retry') as HTMLButtonElement).click()
        await nextTick()
        await new Promise(resolve => setTimeout(resolve, 25))
        expect(sriVpHost.dataset.lazyState).toBe('error')
        expect((globalThis as Record<string, unknown>).__sriVpTamperedRan).toBeUndefined()

        httpSources.set(`${sriViewportUrl}?lazy-retry=1`, sriViewportSource)
        httpSources.set(`${sriViewportUrl}?lazy-retry=2`, sriViewportSource)
        const sriOkContainer = document.createElement('div')
        document.body.append(sriOkContainer)
        containers.push(sriOkContainer)
        const sriOkApp = createApp({
          render: () => h(ValaxyLazyViewport, {
            loader: sriLoader,
            componentName: 'SriVpWidgetOk',
          }),
        })
        sriOkApp.use(makeI18n('en'))
        sriOkApp.provide(VALAXY_LAZY_INTEGRITY_MAP_KEY, { [sriViewportUrl]: sriViewportHash })
        sriOkApp.mount(sriOkContainer)
        apps.push(sriOkApp)
        const sriOkHost = sriOkContainer.querySelector('.lazy-viewport') as HTMLElement
        ;(sriOkHost.querySelector('.lazy-viewport-load-btn') as HTMLButtonElement).click()
        await vi.waitFor(() => expect(sriOkHost.dataset.lazyState).toBe('error'))
        ;(sriOkHost.querySelector('.lazy-viewport-retry') as HTMLButtonElement).click()
        await vi.waitFor(() => expect(sriOkHost.dataset.lazyState).toBe('loaded'))
        expect(sriOkHost.querySelector('.sri-vp-ok')?.textContent).toBe('SriVpOk')

        // Round 21 M1: Without authoritative integrityMap in a DOM document, Retry stays on canonical `props.loader()` (zero `?lazy-retry=` requests).
        const noAuthUrl = `${origin}/assets/NoAuthPolicyWidget.js`
        let canonicalAuthCalls = 0
        const unknownPolicyContainer = document.createElement('div')
        document.body.append(unknownPolicyContainer)
        containers.push(unknownPolicyContainer)
        const unknownPolicyApp = createApp({
          render: () => h(ValaxyLazyViewport, {
            loader: async () => {
              canonicalAuthCalls += 1
              if (canonicalAuthCalls === 1)
                throw new TypeError(`Failed to fetch dynamically imported module: ${noAuthUrl}`)
              return defineComponent({ render: () => h('div', { class: 'canonical-no-auth-ok' }, 'CanonicalNoAuthOk') })
            },
            entryUrl: noAuthUrl,
            componentName: 'NoAuthPolicyWidget',
          }),
        })
        unknownPolicyApp.use(makeI18n('en'))
        unknownPolicyApp.mount(unknownPolicyContainer)
        apps.push(unknownPolicyApp)
        const unknownHost = unknownPolicyContainer.querySelector('.lazy-viewport') as HTMLElement
        ;(unknownHost.querySelector('.lazy-viewport-load-btn') as HTMLButtonElement).click()
        await vi.waitFor(() => expect(unknownHost.dataset.lazyState).toBe('error'))
        expect(canonicalAuthCalls).toBe(1)
        const fetchMock = globalThis.fetch as ReturnType<typeof vi.fn>
        const fetchCountBeforeRetry = fetchMock.mock.calls.length
        ;(unknownHost.querySelector('.lazy-viewport-retry') as HTMLButtonElement).click()
        await vi.waitFor(() => expect(unknownHost.dataset.lazyState).toBe('loaded'))
        expect(canonicalAuthCalls).toBe(2)
        expect(fetchMock.mock.calls.length).toBe(fetchCountBeforeRetry)
        expect(unknownHost.querySelector('.canonical-no-auth-ok')?.textContent).toBe('CanonicalNoAuthOk')

        // Round 21 M3: Unknown helper `selectWidget(() => import(...), __vite__mapDeps([0]))` reruns original helper and preserves WidgetB.
        const mapDepsHelperUrl = `${origin}/assets/CustomMapDepsHelperWidgets.js`
        const mapDepsHelperSrc = [
          'export default { render() { return globalThis.__testViewportH__("div", { class: "wrong-default-a" }, "WrongDefaultA"); } };',
          'export const WidgetB = { render() { return globalThis.__testViewportH__("div", { class: "mapdeps-widget-b" }, "MapDepsWidgetB"); } };',
        ].join('\n')
        let failMapDepsWidget = true
        const mapDepsHooks = nativeRegisterHooks({
          load(url, context, nextLoad) {
            if (url === mapDepsHelperUrl) {
              if (failMapDepsWidget)
                throw new TypeError(`Failed to fetch dynamically imported module: ${mapDepsHelperUrl}`)
              return { shortCircuit: true, format: 'module', source: mapDepsHelperSrc }
            }
            return nextLoad(url, context)
          },
        })
        ;(globalThis as Record<string, unknown>).__vpSelectWithMapDeps__ = async (fn: () => Promise<{ WidgetB: Component }>) => {
          const mod = await fn()
          return mod.WidgetB
        }
        try {
          const mapDepsLoaderMod = await import(`data:text/javascript;charset=utf-8,${encodeURIComponent(`const __vite__mapDeps = i => i; export const loader = () => globalThis.__vpSelectWithMapDeps__(() => import(${JSON.stringify(mapDepsHelperUrl)}), __vite__mapDeps([0]));`)}`) as { loader: () => Promise<Component> }
          const mapDepsContainer = document.createElement('div')
          document.body.append(mapDepsContainer)
          containers.push(mapDepsContainer)
          const mapDepsApp = createApp({
            render: () => h(ValaxyLazyViewport, {
              loader: mapDepsLoaderMod.loader,
              componentName: 'CustomMapDepsSelectWidget',
            }),
          })
          mapDepsApp.use(makeI18n('en'))
          mapDepsApp.provide(VALAXY_LAZY_INTEGRITY_MAP_KEY, {})
          mapDepsApp.mount(mapDepsContainer)
          apps.push(mapDepsApp)
          const mapDepsHost = mapDepsContainer.querySelector('.lazy-viewport') as HTMLElement
          ;(mapDepsHost.querySelector('.lazy-viewport-load-btn') as HTMLButtonElement).click()
          await vi.waitFor(() => expect(mapDepsHost.dataset.lazyState).toBe('error'))

          failMapDepsWidget = false
          ;(mapDepsHost.querySelector('.lazy-viewport-retry') as HTMLButtonElement).click()
          await vi.waitFor(() => expect(mapDepsHost.dataset.lazyState).toBe('loaded'))
          expect(mapDepsHost.querySelector('.mapdeps-widget-b')?.textContent).toBe('MapDepsWidgetB')
          expect(mapDepsHost.querySelector('.wrong-default-a')).toBeNull()
        }
        finally {
          mapDepsHooks.deregister()
          delete (globalThis as Record<string, unknown>).__vpSelectWithMapDeps__
        }

        // Round 21 M5: Exact entry mapping in `<script type="importmap">` remaps Retry target to `widgets-v2.js` instead of fetching stale `widgets.js`.
        const remappedOrigUrl = `${origin}/assets/remapped-widgets.js`
        const remappedV2Url = `${origin}/assets/remapped-widgets-v2.js`
        httpSources.set(`${remappedOrigUrl}?lazy-retry=1`, 'export default { render() { return globalThis.__testViewportH__("div", { class: "wrong-orig" }, "WrongOrig"); } };')
        httpSources.set(`${remappedV2Url}?lazy-retry=1`, 'export default { render() { return globalThis.__testViewportH__("div", { class: "mapped-v2-ok" }, "MappedV2Ok"); } };')
        const entryMapScript = document.createElement('script')
        entryMapScript.type = 'importmap'
        entryMapScript.textContent = JSON.stringify({
          imports: {
            [remappedOrigUrl]: remappedV2Url,
          },
        })
        document.head.append(entryMapScript)
        try {
          const remapLoader = runInThisContext(
            `(() => import(${JSON.stringify(remappedOrigUrl)}))`,
            { importModuleDynamically: vmConstants.USE_MAIN_CONTEXT_DEFAULT_LOADER },
          )
          const remapContainer = document.createElement('div')
          document.body.append(remapContainer)
          containers.push(remapContainer)
          const remapApp = createApp({
            render: () => h(ValaxyLazyViewport, {
              loader: remapLoader,
              entryUrl: remappedOrigUrl,
              componentName: 'RemappedEntryWidget',
            }),
          })
          remapApp.use(makeI18n('en'))
          remapApp.provide(VALAXY_LAZY_INTEGRITY_MAP_KEY, {})
          remapApp.mount(remapContainer)
          apps.push(remapApp)
          const remapHost = remapContainer.querySelector('.lazy-viewport') as HTMLElement
          ;(remapHost.querySelector('.lazy-viewport-load-btn') as HTMLButtonElement).click()
          await vi.waitFor(() => expect(remapHost.dataset.lazyState).toBe('error'))
          ;(remapHost.querySelector('.lazy-viewport-retry') as HTMLButtonElement).click()
          await vi.waitFor(() => expect(remapHost.dataset.lazyState).toBe('loaded'))
          expect(remapHost.querySelector('.mapped-v2-ok')?.textContent).toBe('MappedV2Ok')
          expect(remapHost.querySelector('.wrong-orig')).toBeNull()
        }
        finally {
          entryMapScript.remove()
        }
      }
      finally {
        importMapScript.remove()
        delete (globalThis as Record<string, unknown>).__sriVpTamperedRan
      }
    }
    finally {
      delete (globalThis as Record<string, unknown>).__testViewportH__
      delete (globalThis as Record<string, unknown>).__viewportMockEntryReject__
      globalThis.Blob = OrigBlob
      globalThis.fetch = origFetch
      URL.createObjectURL = origCreateObjectURL
      URL.revokeObjectURL = origRevokeObjectURL
      hooks.deregister()
    }
  })

  it('resyncs viewport IntersectionObserver on host swap and reacts to ancestor role mutations', async () => {
    const LoadedComp = defineComponent({
      render: () => h('div', { class: 'swapped-loaded' }, 'SwappedOk'),
    })

    const observedElements: Element[] = []
    const observerCallbacks: IntersectionObserverCallback[] = []
    vi.stubGlobal('IntersectionObserver', class {
      constructor(cb: IntersectionObserverCallback) {
        observerCallbacks.push(cb)
      }

      observe(el: Element) {
        observedElements.push(el)
      }

      unobserve(el: Element) {
        const idx = observedElements.indexOf(el)
        if (idx !== -1)
          observedElements.splice(idx, 1)
      }

      disconnect() {
        observedElements.length = 0
      }

      takeRecords() {
        return []
      }
    })

    const isInlineRef = ref(false)
    const rootMarginRef = ref('600px 0px')
    const loader = vi.fn(async () => LoadedComp)
    const swapContainer = document.createElement('div')
    document.body.append(swapContainer)
    containers.push(swapContainer)

    const swapApp = createApp({
      render: () => h(ValaxyLazyViewport, {
        loader,
        componentName: 'SwapHostWidget',
        inline: isInlineRef.value,
        rootMargin: rootMarginRef.value,
        label: 'Swap trigger',
      }),
    })
    swapApp.use(makeI18n('en'))
    swapApp.mount(swapContainer)
    apps.push(swapApp)
    await nextTick()

    const initialHost = swapContainer.querySelector('.lazy-viewport') as HTMLElement
    expect(initialHost.tagName).toBe('DIV')
    expect(observedElements).toEqual([initialHost])

    isInlineRef.value = true
    await nextTick()
    const inlineHost = swapContainer.querySelector('.lazy-viewport') as HTMLElement
    expect(inlineHost.tagName).toBe('SPAN')
    expect(inlineHost).not.toBe(initialHost)
    expect(observedElements).toEqual([inlineHost])

    // SHOULD_FIX 1 (Round 11): Queued intersecting entry targeting the replaced old host must be ignored.
    const firstObserverCb = observerCallbacks[0]
    firstObserverCb?.([{ isIntersecting: true, target: initialHost } as unknown as IntersectionObserverEntry], {} as IntersectionObserver)
    await nextTick()
    expect(inlineHost.dataset.lazyState).toBe('idle')
    expect(loader).toHaveBeenCalledTimes(0)

    isInlineRef.value = false
    rootMarginRef.value = '100px 0px'
    await nextTick()
    const restoredBlockHost = swapContainer.querySelector('.lazy-viewport') as HTMLElement
    expect(restoredBlockHost.tagName).toBe('DIV')
    expect(observedElements).toEqual([restoredBlockHost])

    // Stale observer callback after rootMargin replacement must also be ignored even for the current host element.
    firstObserverCb?.([{ isIntersecting: true, target: restoredBlockHost } as unknown as IntersectionObserverEntry], {} as IntersectionObserver)
    await nextTick()
    expect(restoredBlockHost.dataset.lazyState).toBe('idle')
    expect(loader).toHaveBeenCalledTimes(0)

    const currentObserverCb = observerCallbacks[observerCallbacks.length - 1]
    currentObserverCb?.([{ isIntersecting: true, target: restoredBlockHost } as unknown as IntersectionObserverEntry], {} as IntersectionObserver)
    await vi.waitFor(() => expect(restoredBlockHost.dataset.lazyState).toBe('loaded'))
    expect(loader).toHaveBeenCalledTimes(1)

    // Ancestor attribute changes (e.g. toggling `role="button"` on an outer wrapper without mutating trigger subtree)
    // must immediately update inline trigger `role`/`tabindex`.
    const ancestorRole = ref<string | undefined>(undefined)
    const ancestorContainer = document.createElement('div')
    document.body.append(ancestorContainer)
    containers.push(ancestorContainer)
    const ancestorApp = createApp({
      render: () => h('div', { class: 'outer-wrap', role: ancestorRole.value }, [
        h(ValaxyLazyViewport, {
          loader: async () => LoadedComp,
          componentName: 'AncestorMutationWidget',
          inline: true,
        }, {
          placeholder: () => h('span', { class: 'inner-static-label' }, 'Click me'),
        }),
      ]),
    })
    ancestorApp.use(makeI18n('en'))
    ancestorApp.mount(ancestorContainer)
    apps.push(ancestorApp)
    await nextTick()

    const trigger = ancestorContainer.querySelector('.lazy-viewport-inline-trigger') as HTMLElement
    expect(trigger.getAttribute('role')).toBe('button')
    expect(trigger.getAttribute('tabindex')).toBe('0')

    ancestorRole.value = 'button'
    await vi.waitFor(() => expect(trigger.getAttribute('role')).toBeNull())
    expect(trigger.getAttribute('tabindex')).toBeNull()

    ancestorRole.value = undefined
    await vi.waitFor(() => expect(trigger.getAttribute('role')).toBe('button'))
    expect(trigger.getAttribute('tabindex')).toBe('0')
  })

  it('discards stale loader completions when loader switches mid-flight without poisoning shared cache', async () => {
    vi.stubGlobal('IntersectionObserver', class {
      observe() {}
      unobserve() {}
      disconnect() {}
      takeRecords() {
        return []
      }
    })

    const CompA = defineComponent({
      render: () => h('div', { class: 'comp-a' }, 'ComponentA'),
    })
    const CompB = defineComponent({
      render: () => h('div', { class: 'comp-b' }, 'ComponentB'),
    })

    let resolveA!: (comp: Component) => void
    const loaderA = vi.fn(() => new Promise<Component>((res) => {
      resolveA = res
    }))
    const loaderB = vi.fn(async () => CompB)

    const currentLoader = ref(loaderA)
    const switchContainer = document.createElement('div')
    document.body.append(switchContainer)
    containers.push(switchContainer)

    const switchApp = createApp({
      render: () => h(ValaxyLazyViewport, {
        loader: currentLoader.value,
        componentName: 'SwitchLoaderWidget',
      }),
    })
    switchApp.use(makeI18n('en'))
    switchApp.mount(switchContainer)
    apps.push(switchApp)
    await nextTick()

    const switchHost = switchContainer.querySelector('.lazy-viewport') as HTMLElement
    ;(switchHost.querySelector('.lazy-viewport-load-btn') as HTMLButtonElement).click()
    await vi.waitFor(() => expect(loaderA).toHaveBeenCalledTimes(1))
    expect(switchHost.dataset.lazyState).toBe('loading')

    // Switch loader prop from A to B while A is still pending, then resolve A.
    currentLoader.value = loaderB
    await nextTick()
    expect(switchHost.dataset.lazyState).toBe('idle')

    resolveA(CompA)
    await nextTick()
    await nextTick()
    expect(switchHost.dataset.lazyState).toBe('idle')
    expect(switchHost.querySelector('.comp-a')).toBeNull()

    // Fresh viewport using B MUST invoke B and render B (never A from a poisoned cache).
    const freshBContainer = document.createElement('div')
    document.body.append(freshBContainer)
    containers.push(freshBContainer)
    const freshBApp = createApp({
      render: () => h(ValaxyLazyViewport, {
        loader: loaderB,
        componentName: 'FreshBWidget',
      }),
    })
    freshBApp.use(makeI18n('en'))
    freshBApp.mount(freshBContainer)
    apps.push(freshBApp)
    await nextTick()

    const freshBHost = freshBContainer.querySelector('.lazy-viewport') as HTMLElement
    ;(freshBHost.querySelector('.lazy-viewport-load-btn') as HTMLButtonElement).click()
    await vi.waitFor(() => expect(freshBHost.dataset.lazyState).toBe('loaded'))
    expect(loaderB).toHaveBeenCalledTimes(1)
    expect(freshBHost.querySelector('.comp-b')?.textContent).toBe('ComponentB')
    expect(freshBHost.querySelector('.comp-a')).toBeNull()

    // SHOULD_FIX 1 (Round 13): Switching loader on an already-loaded viewport clears A, resets to idle, and loads B on activation.
    const loadedLoaderA = vi.fn(async () => CompA)
    const loadedLoaderB = vi.fn(async () => CompB)
    const activeLoadedLoader = ref(loadedLoaderA)
    const loadedSwitchContainer = document.createElement('div')
    document.body.append(loadedSwitchContainer)
    containers.push(loadedSwitchContainer)
    const loadedSwitchApp = createApp({
      render: () => h(ValaxyLazyViewport, {
        loader: activeLoadedLoader.value,
        componentName: 'LoadedSwitchWidget',
      }),
    })
    loadedSwitchApp.use(makeI18n('en'))
    loadedSwitchApp.mount(loadedSwitchContainer)
    apps.push(loadedSwitchApp)
    await nextTick()

    const loadedSwitchHost = loadedSwitchContainer.querySelector('.lazy-viewport') as HTMLElement
    ;(loadedSwitchHost.querySelector('.lazy-viewport-load-btn') as HTMLButtonElement).click()
    await vi.waitFor(() => expect(loadedSwitchHost.dataset.lazyState).toBe('loaded'))
    expect(loadedSwitchHost.querySelector('.comp-a')?.textContent).toBe('ComponentA')
    expect(loadedLoaderA).toHaveBeenCalledTimes(1)

    activeLoadedLoader.value = loadedLoaderB
    await nextTick()
    expect(loadedSwitchHost.dataset.lazyState).toBe('idle')
    expect(loadedSwitchHost.querySelector('.comp-a')).toBeNull()
    expect(loadedLoaderB).toHaveBeenCalledTimes(0)

    ;(loadedSwitchHost.querySelector('.lazy-viewport-load-btn') as HTMLButtonElement).click()
    await vi.waitFor(() => expect(loadedSwitchHost.dataset.lazyState).toBe('loaded'))
    expect(loadedLoaderB).toHaveBeenCalledTimes(1)
    expect(loadedSwitchHost.querySelector('.comp-b')?.textContent).toBe('ComponentB')

    // SHOULD_FIX 4 (Round 14): Changing `entryUrl` with a stable loader function does not reuse the cached component from the old entryUrl.
    const currentEntryUrl = ref('/a')
    const stableEntryLoader = vi.fn(async () => (currentEntryUrl.value === '/a' ? CompA : CompB))
    const entryCacheContainer = document.createElement('div')
    document.body.append(entryCacheContainer)
    containers.push(entryCacheContainer)
    const entryCacheApp = createApp({
      render: () => h(ValaxyLazyViewport, {
        loader: stableEntryLoader,
        entryUrl: currentEntryUrl.value,
        componentName: 'StableLoaderEntryWidget',
      }),
    })
    entryCacheApp.use(makeI18n('en'))
    entryCacheApp.mount(entryCacheContainer)
    apps.push(entryCacheApp)
    await nextTick()

    const entryCacheHost = entryCacheContainer.querySelector('.lazy-viewport') as HTMLElement
    ;(entryCacheHost.querySelector('.lazy-viewport-load-btn') as HTMLButtonElement).click()
    await vi.waitFor(() => expect(entryCacheHost.dataset.lazyState).toBe('loaded'))
    expect(entryCacheHost.querySelector('.comp-a')?.textContent).toBe('ComponentA')
    expect(stableEntryLoader).toHaveBeenCalledTimes(1)

    currentEntryUrl.value = '/b'
    await nextTick()
    expect(entryCacheHost.dataset.lazyState).toBe('idle')
    ;(entryCacheHost.querySelector('.lazy-viewport-load-btn') as HTMLButtonElement).click()
    await vi.waitFor(() => expect(entryCacheHost.dataset.lazyState).toBe('loaded'))
    expect(stableEntryLoader).toHaveBeenCalledTimes(2)
    expect(entryCacheHost.querySelector('.comp-b')?.textContent).toBe('ComponentB')
    expect(entryCacheHost.querySelector('.comp-a')).toBeNull()

    // SHOULD_FIX 8 (Round 14): Inline placeholder `<a id="term">` without `href` keeps role="button" and tabindex="0",
    // whereas `<a href="/term">` suppresses them.
    const anchorNoHrefContainer = document.createElement('div')
    document.body.append(anchorNoHrefContainer)
    containers.push(anchorNoHrefContainer)
    const anchorNoHrefApp = createApp({
      render: () => h(ValaxyLazyViewport, {
        loader: async () => CompA,
        componentName: 'AnchorNoHrefWidget',
        inline: true,
      }, {
        placeholder: () => h('a', { id: 'term' }, 'Read term'),
      }),
    })
    anchorNoHrefApp.use(makeI18n('en'))
    anchorNoHrefApp.mount(anchorNoHrefContainer)
    apps.push(anchorNoHrefApp)
    await nextTick()
    const noHrefTrigger = anchorNoHrefContainer.querySelector('.lazy-viewport-inline-trigger') as HTMLElement
    expect(noHrefTrigger.getAttribute('role')).toBe('button')
    expect(noHrefTrigger.getAttribute('tabindex')).toBe('0')

    const anchorWithHrefContainer = document.createElement('div')
    document.body.append(anchorWithHrefContainer)
    containers.push(anchorWithHrefContainer)
    const anchorWithHrefApp = createApp({
      render: () => h(ValaxyLazyViewport, {
        loader: async () => CompA,
        componentName: 'AnchorWithHrefWidget',
        inline: true,
      }, {
        placeholder: () => h('a', { href: '/term' }, 'Read term'),
      }),
    })
    anchorWithHrefApp.use(makeI18n('en'))
    anchorWithHrefApp.mount(anchorWithHrefContainer)
    apps.push(anchorWithHrefApp)
    await nextTick()
    const withHrefTrigger = anchorWithHrefContainer.querySelector('.lazy-viewport-inline-trigger') as HTMLElement
    expect(withHrefTrigger.getAttribute('role')).toBeNull()
    expect(withHrefTrigger.getAttribute('tabindex')).toBeNull()

    // SHOULD_FIX 3 (Round 15): Hidden inputs and <audio>/<video> without `controls` keep wrapper button role & tabindex in SSR and CSR (including inside child components),
    // while `<audio controls>` and `<input type="text">` suppress them.
    const hiddenInputType = ref('hidden')
    const DynamicMediaChild = defineComponent({
      render: () => h('span', [
        h('input', { type: hiddenInputType.value, name: 'csrf', value: '1' }),
        h('audio', { src: '/demo.mp3' }),
      ]),
    })
    const nonInteractiveMediaSsr = createSSRApp({
      render: () => h(ValaxyLazyViewport, {
        loader: async () => CompA,
        componentName: 'HiddenInputAudioNoControlsSsr',
        inline: true,
      }, {
        placeholder: () => [h('input', { type: 'hidden', name: 'k' }), h('audio', { src: '/a.mp3' }), 'Listen'],
      }),
    })
    nonInteractiveMediaSsr.use(makeI18n('en'))
    const nonInteractiveHtml = await renderToString(nonInteractiveMediaSsr)
    expect(nonInteractiveHtml).toContain('role="button"')
    expect(nonInteractiveHtml).toContain('tabindex="0"')

    const controlsAudioSsr = createSSRApp({
      render: () => h(ValaxyLazyViewport, {
        loader: async () => CompA,
        componentName: 'AudioWithControlsSsr',
        inline: true,
      }, {
        placeholder: () => h('audio', { controls: true, src: '/a.mp3' }),
      }),
    })
    controlsAudioSsr.use(makeI18n('en'))
    const controlsAudioHtml = await renderToString(controlsAudioSsr)
    expect(controlsAudioHtml).not.toContain('role="button"')
    expect(controlsAudioHtml).not.toContain('tabindex="0"')

    const hiddenCsrContainer = document.createElement('div')
    document.body.append(hiddenCsrContainer)
    containers.push(hiddenCsrContainer)
    const hiddenCsrApp = createApp({
      render: () => h(ValaxyLazyViewport, {
        loader: async () => CompA,
        componentName: 'HiddenInputDynamicCsr',
        inline: true,
      }, {
        placeholder: () => h(DynamicMediaChild),
      }),
    })
    hiddenCsrApp.use(makeI18n('en'))
    hiddenCsrApp.mount(hiddenCsrContainer)
    apps.push(hiddenCsrApp)
    await nextTick()
    const hiddenTrigger = hiddenCsrContainer.querySelector('.lazy-viewport-inline-trigger') as HTMLElement
    expect(hiddenTrigger.getAttribute('role')).toBe('button')
    expect(hiddenTrigger.getAttribute('tabindex')).toBe('0')

    hiddenInputType.value = 'text'
    await vi.waitFor(() => expect(hiddenTrigger.getAttribute('role')).toBeNull())
    expect(hiddenTrigger.getAttribute('tabindex')).toBeNull()

    // SHOULD_FIX 2 (Round 16): Disabled button, standalone <label>, and buttons inside hidden containers keep wrapper button role & tabindex.
    for (const [caseName, vnodeFactory] of [
      ['DisabledButtonSsr', () => h('button', { type: 'button', disabled: true }, 'Disabled')],
      ['StandaloneLabelSsr', () => h('label', 'Read label')],
      ['HiddenAncestorButtonSsr', () => h('div', { hidden: true }, h('button', { type: 'button' }, 'HiddenBtn'))],
      ['DisplayNoneButtonSsr', () => h('div', { style: 'display: none' }, h('button', { type: 'button' }, 'NoneBtn'))],
    ] as Array<[string, () => ReturnType<typeof h>]>) {
      const ssrApp = createSSRApp({
        render: () => h(ValaxyLazyViewport, {
          loader: async () => CompA,
          componentName: caseName,
          inline: true,
        }, { placeholder: vnodeFactory }),
      })
      ssrApp.use(makeI18n('en'))
      const ssrHtml = await renderToString(ssrApp)
      expect(ssrHtml).toContain('role="button"')
      expect(ssrHtml).toContain('tabindex="0"')
    }

    const containerHiddenRef = ref(true)
    const UnfocusableChild = defineComponent({
      render: () => h('span', [
        h('button', { type: 'button', disabled: true }, 'DisabledBtn'),
        h('label', 'PlainLabel'),
        h('div', { hidden: containerHiddenRef.value }, [
          h('button', { type: 'button', class: 'toggled-inner-btn' }, 'ConditionalBtn'),
        ]),
      ]),
    })
    const unfocusableCsr = document.createElement('div')
    document.body.append(unfocusableCsr)
    containers.push(unfocusableCsr)
    const unfocusableApp = createApp({
      render: () => h(ValaxyLazyViewport, {
        loader: async () => CompA,
        componentName: 'UnfocusableChildrenCsr',
        inline: true,
      }, { placeholder: () => h(UnfocusableChild) }),
    })
    unfocusableApp.use(makeI18n('en'))
    unfocusableApp.mount(unfocusableCsr)
    apps.push(unfocusableApp)
    await nextTick()
    const unfocusableTrigger = unfocusableCsr.querySelector('.lazy-viewport-inline-trigger') as HTMLElement
    expect(unfocusableTrigger.getAttribute('role')).toBe('button')
    expect(unfocusableTrigger.getAttribute('tabindex')).toBe('0')

    containerHiddenRef.value = false
    await vi.waitFor(() => expect(unfocusableTrigger.getAttribute('role')).toBeNull())
    expect(unfocusableTrigger.getAttribute('tabindex')).toBeNull()

    // SHOULD_FIX 4 (Round 15): `beforeprint` keeps activating new entries after prior print + entry switch.
    const printEntryUrl = ref('/print-a')
    const printLoader = vi.fn(async () => (printEntryUrl.value === '/print-a' ? CompA : CompB))
    const multiPrintContainer = document.createElement('div')
    document.body.append(multiPrintContainer)
    containers.push(multiPrintContainer)
    const multiPrintApp = createApp({
      render: () => h(ValaxyLazyViewport, {
        loader: printLoader,
        entryUrl: printEntryUrl.value,
        componentName: 'MultiPrintWidget',
      }),
    })
    multiPrintApp.use(makeI18n('en'))
    multiPrintApp.mount(multiPrintContainer)
    apps.push(multiPrintApp)
    await nextTick()

    const multiPrintHost = multiPrintContainer.querySelector('.lazy-viewport') as HTMLElement
    window.dispatchEvent(new Event('beforeprint'))
    await vi.waitFor(() => expect(multiPrintHost.dataset.lazyState).toBe('loaded'))
    expect(multiPrintHost.querySelector('.comp-a')?.textContent).toBe('ComponentA')

    printEntryUrl.value = '/print-b'
    await nextTick()
    expect(multiPrintHost.dataset.lazyState).toBe('idle')
    window.dispatchEvent(new Event('beforeprint'))
    await vi.waitFor(() => expect(multiPrintHost.dataset.lazyState).toBe('loaded'))
    expect(multiPrintHost.querySelector('.comp-b')?.textContent).toBe('ComponentB')
    expect(printLoader).toHaveBeenCalledTimes(2)

    // SHOULD_FIX 2 (Round 17) & SHOULD_FIX 1 (Round 18): CSS-class hidden buttons, `tabindex="-1"`, and ancestor class mutations
    // recompute inline wrapper role & tabindex dynamically after mount.
    const cssRuleStyle = document.createElement('style')
    cssRuleStyle.textContent = '.lazy-test-css-hidden, .lazy-ancestor-hidden .lazy-nested-link { display: none; }'
    document.head.append(cssRuleStyle)
    const cssHiddenContainer = document.createElement('div')
    document.body.append(cssHiddenContainer)
    containers.push(cssHiddenContainer)
    try {
      const cssHiddenApp = createApp({
        render: () => h(ValaxyLazyViewport, {
          loader: async () => CompA,
          componentName: 'CssHiddenAndNegTabIndexWidget',
          inline: true,
        }, {
          placeholder: () => h('span', [
            h('button', { type: 'button', class: 'lazy-test-css-hidden' }, 'CssHiddenBtn'),
            h('button', { type: 'button', tabindex: '-1' }, 'NegTabBtn'),
            h('span', 'VisibleLabel'),
          ]),
        }),
      })
      cssHiddenApp.use(makeI18n('en'))
      cssHiddenApp.mount(cssHiddenContainer)
      apps.push(cssHiddenApp)
      await nextTick()
      const cssHiddenTrigger = cssHiddenContainer.querySelector('.lazy-viewport-inline-trigger') as HTMLElement
      await vi.waitFor(() => {
        expect(cssHiddenTrigger.getAttribute('role')).toBe('button')
        expect(cssHiddenTrigger.getAttribute('tabindex')).toBe('0')
      })

      const ancestorClassRef = ref('')
      const ancestorClassContainer = document.createElement('div')
      document.body.append(ancestorClassContainer)
      containers.push(ancestorClassContainer)
      const ancestorClassApp = createApp({
        render: () => h('div', { class: ancestorClassRef.value }, [
          h(ValaxyLazyViewport, {
            loader: async () => CompA,
            componentName: 'AncestorClassHiddenWidget',
            inline: true,
          }, {
            placeholder: () => h('span', [
              h('a', { href: '/nested', class: 'lazy-nested-link' }, 'NestedLink'),
            ]),
          }),
        ]),
      })
      ancestorClassApp.use(makeI18n('en'))
      ancestorClassApp.mount(ancestorClassContainer)
      apps.push(ancestorClassApp)
      await nextTick()
      const ancestorTrigger = ancestorClassContainer.querySelector('.lazy-viewport-inline-trigger') as HTMLElement
      await vi.waitFor(() => {
        expect(ancestorTrigger.getAttribute('role')).toBeNull()
        expect(ancestorTrigger.getAttribute('tabindex')).toBeNull()
      })
      ancestorClassRef.value = 'lazy-ancestor-hidden'
      await vi.waitFor(() => {
        expect(ancestorTrigger.getAttribute('role')).toBe('button')
        expect(ancestorTrigger.getAttribute('tabindex')).toBe('0')
      })

      // SHOULD_FIX 2 (Round 19): Late stylesheet insertion + resize restores inline trigger focusability when CSS hides control.
      const lateCssContainer = document.createElement('div')
      document.body.append(lateCssContainer)
      containers.push(lateCssContainer)
      const lateCssApp = createApp({
        render: () => h(ValaxyLazyViewport, {
          loader: async () => CompA,
          componentName: 'LateCssControlWidget',
          inline: true,
        }, {
          placeholder: () => h('button', { type: 'button', class: 'late-hide-btn' }, 'LateHideBtn'),
        }),
      })
      lateCssApp.use(makeI18n('en'))
      lateCssApp.mount(lateCssContainer)
      apps.push(lateCssApp)
      await nextTick()
      const lateCssTrigger = lateCssContainer.querySelector('.lazy-viewport-inline-trigger') as HTMLElement
      await vi.waitFor(() => expect(lateCssTrigger.getAttribute('tabindex')).toBeNull())
      const lateStyleEl = document.createElement('style')
      lateStyleEl.textContent = '.late-hide-btn { display: none; }'
      document.body.append(lateStyleEl)
      const bodyLinkEl = document.createElement('link')
      bodyLinkEl.rel = 'stylesheet'
      bodyLinkEl.href = '/body-late.css'
      document.body.append(bodyLinkEl)
      bodyLinkEl.dispatchEvent(new Event('load'))
      try {
        await vi.waitFor(() => {
          expect(lateCssTrigger.getAttribute('role')).toBe('button')
          expect(lateCssTrigger.getAttribute('tabindex')).toBe('0')
        })

        // R20 S2 (Round 21 & Round 22): Case-insensitive `rel="StyleSheet"` load event restores focusability
        // without any DOM mutation: assert initial non-focusable state, switch computed visibility cleanly,
        // dispatch ONLY `load`, and await focusability restoration.
        const caseTrigger = lateCssContainer.querySelector('.lazy-viewport-inline-trigger') as HTMLElement
        lateStyleEl.remove()
        const caseLinkEl = document.createElement('link')
        caseLinkEl.setAttribute('rel', 'StyleSheet')
        caseLinkEl.href = '/case-rel.css'
        document.body.append(caseLinkEl)
        let hideCaseBtn = false
        const origGetComputedStyle = window.getComputedStyle.bind(window)
        const getComputedStyleSpy = vi.spyOn(window, 'getComputedStyle').mockImplementation((el, pseudo) => {
          const realStyle = origGetComputedStyle(el, pseudo)
          if (hideCaseBtn && (el as Element).classList?.contains('late-hide-btn')) {
            return new Proxy(realStyle, {
              get(target, prop) {
                if (prop === 'display')
                  return 'none'
                const val = Reflect.get(target, prop, target)
                return typeof val === 'function' ? val.bind(target) : val
              },
            })
          }
          return realStyle
        })
        try {
          await vi.waitFor(() => expect(caseTrigger.getAttribute('tabindex')).toBeNull())
          hideCaseBtn = true
          await nextTick()
          expect(caseTrigger.getAttribute('tabindex')).toBeNull()
          caseLinkEl.dispatchEvent(new Event('load'))
          await vi.waitFor(() => {
            expect(caseTrigger.getAttribute('role')).toBe('button')
            expect(caseTrigger.getAttribute('tabindex')).toBe('0')
          })
        }
        finally {
          getComputedStyleSpy.mockRestore()
          caseLinkEl.remove()
        }
      }
      finally {
        lateStyleEl.remove()
        bodyLinkEl.remove()
      }

      // Shared document stylesheet observer: 50 idle inline widgets perform at most 1 subtree query for an unrelated 500-item article.
      const multiInlineContainers: HTMLElement[] = []
      const multiInlineApps: ReturnType<typeof createApp>[] = []
      for (let i = 0; i < 50; i += 1) {
        const c = document.createElement('div')
        document.body.append(c)
        multiInlineContainers.push(c)
        containers.push(c)
        const app = createApp({
          render: () => h(ValaxyLazyViewport, {
            loader: async () => CompA,
            componentName: `PerfInlineWidget${i}`,
            inline: true,
          }, {
            placeholder: () => h('span', `Slot${i}`),
          }),
        })
        app.use(makeI18n('en'))
        app.mount(c)
        multiInlineApps.push(app)
        apps.push(app)
      }
      await nextTick()
      const bulkArticle = document.createElement('article')
      for (let i = 0; i < 500; i += 1) {
        const p = document.createElement('p')
        p.textContent = `Paragraph ${i}`
        bulkArticle.append(p)
      }
      const querySpy = vi.spyOn(bulkArticle, 'querySelector')
      document.body.append(bulkArticle)
      containers.push(bulkArticle)
      await nextTick()
      await new Promise(resolve => setTimeout(resolve, 10))
      expect(querySpy.mock.calls.length).toBeLessThanOrEqual(1)
      querySpy.mockRestore()
      for (const app of multiInlineApps)
        app.unmount()
      for (const c of multiInlineContainers)
        c.remove()
    }
    finally {
      cssRuleStyle.remove()
    }

    // SHOULD_FIX 5 (Round 20): Nested Fragment placeholder traversal must be linear, not exponential.
    let fragmentPropReads = 0
    const leafProps = {}
    Object.defineProperty(leafProps, 'style', {
      enumerable: true,
      get() {
        fragmentPropReads += 1
        return 'color: inherit'
      },
    })
    let nestedFrag = h(Fragment, [h('span', leafProps, 'NestedLeaf')])
    for (let depth = 0; depth < 12; depth += 1)
      nestedFrag = h(Fragment, [nestedFrag])
    const fragContainer = document.createElement('div')
    document.body.append(fragContainer)
    containers.push(fragContainer)
    const fragApp = createApp({
      render: () => h(ValaxyLazyViewport, {
        loader: async () => CompA,
        componentName: 'LinearFragmentWidget',
        inline: true,
      }, {
        placeholder: () => nestedFrag,
      }),
    })
    fragApp.use(makeI18n('en'))
    fragApp.mount(fragContainer)
    apps.push(fragApp)
    await nextTick()
    expect(fragmentPropReads).toBeLessThanOrEqual(10)

    // MUST_FIX 5 (Round 19): Directives with SSR-only `getSSRProps` (e.g. `useSSRContext()`) are NOT invoked during client placeholder inspection.
    const ssrOnlyDir = {
      getSSRProps: () => {
        throw new Error('useSSRContext unavailable during client render')
      },
    }
    const csrSsrDirContainer = document.createElement('div')
    document.body.append(csrSsrDirContainer)
    containers.push(csrSsrDirContainer)
    const csrSsrDirApp = createApp({
      render: () => h(ValaxyLazyViewport, {
        loader: async () => CompA,
        componentName: 'SsrOnlyDirectiveCsrWidget',
        inline: true,
      }, {
        default: () => withDirectives(h('span', 'ClientDirLabel'), [[ssrOnlyDir, true]]),
      }),
    })
    csrSsrDirApp.use(makeI18n('en'))
    csrSsrDirApp.mount(csrSsrDirContainer)
    apps.push(csrSsrDirApp)
    await nextTick()
    const csrSsrTrigger = csrSsrDirContainer.querySelector('.lazy-viewport-inline-trigger') as HTMLElement
    expect(csrSsrTrigger.getAttribute('role')).toBe('button')
    expect(csrSsrTrigger.textContent).toContain('ClientDirLabel')

    // SHOULD_FIX 8 (Round 17), SHOULD_FIX 4 (Round 18) & SHOULD_FIX 4 (Round 19): Explicitly `hidden`, `visibility: collapse`,
    // and `v-show="false"` subtrees are excluded from SSR/CSR inline triggers and print fallback text.
    const ssrHiddenFallbackApp = createSSRApp({
      render: () => h(ValaxyLazyViewport, {
        loader: async () => CompA,
        componentName: 'HiddenFallbackBlock',
      }, {
        default: () => [
          h('span', 'Visible summary'),
          h('span', { hidden: true }, 'Hidden answer'),
          h('span', { style: 'display: none' }, 'Secret display none'),
          h('span', { style: 'visibility: collapse' }, 'CollapsedHidden'),
          h('span', { style: { visibility: 'collapse !important' } }, 'CollapsedImportantObj'),
          withDirectives(h('span', 'VShowHidden'), [[vShow, false]]),
        ],
      }),
    })
    ssrHiddenFallbackApp.use(makeI18n('en'))
    const ssrHiddenBlockHtml = await renderToString(ssrHiddenFallbackApp)
    expect(ssrHiddenBlockHtml).toContain('Visible summary')
    expect(ssrHiddenBlockHtml).not.toContain('Hidden answer')
    expect(ssrHiddenBlockHtml).not.toContain('Secret display none')
    expect(ssrHiddenBlockHtml).not.toContain('CollapsedHidden')
    expect(ssrHiddenBlockHtml).not.toContain('CollapsedImportantObj')
    expect(ssrHiddenBlockHtml).not.toContain('VShowHidden')

    const ssrHiddenInlineApp = createSSRApp({
      render: () => h(ValaxyLazyViewport, {
        loader: async () => CompA,
        componentName: 'HiddenFallbackInline',
        inline: true,
      }, {
        default: () => [
          h('span', 'Inline visible'),
          h('span', { style: 'display: none; display: block' }, 'CascadeVisible'),
          h('span', { style: 'display: none !important; display: block' }, 'CascadeImportantHidden'),
          h('span', { hidden: true }, 'Hidden answer'),
          h('span', { style: 'visibility: collapse' }, 'CollapsedHidden'),
          h('span', { style: { visibility: 'collapse !important' } }, 'CollapsedImportantObj'),
          withDirectives(h('span', 'VShowHidden'), [[vShow, false]]),
        ],
      }),
    })
    ssrHiddenInlineApp.use(makeI18n('en'))
    const ssrHiddenInlineHtml = await renderToString(ssrHiddenInlineApp)
    expect(ssrHiddenInlineHtml).toContain('Inline visible')
    expect(ssrHiddenInlineHtml).toContain('CascadeVisible')
    expect(ssrHiddenInlineHtml).not.toContain('CascadeImportantHidden')
    expect(ssrHiddenInlineHtml).not.toContain('Hidden answer')
    expect(ssrHiddenInlineHtml).not.toContain('CollapsedHidden')
    expect(ssrHiddenInlineHtml).not.toContain('CollapsedImportantObj')
    expect(ssrHiddenInlineHtml).not.toContain('VShowHidden')

    const csrVShowContainer = document.createElement('div')
    document.body.append(csrVShowContainer)
    containers.push(csrVShowContainer)
    const csrVShowApp = createApp({
      render: () => h(ValaxyLazyViewport, {
        loader: async () => CompA,
        componentName: 'VShowCsrInline',
        inline: true,
      }, {
        default: () => [
          h('span', 'Inline visible'),
          withDirectives(h('span', 'VShowHidden'), [[vShow, false]]),
        ],
      }),
    })
    csrVShowApp.use(makeI18n('en'))
    csrVShowApp.mount(csrVShowContainer)
    apps.push(csrVShowApp)
    await nextTick()
    expect(csrVShowContainer.textContent).toContain('Inline visible')
    expect(csrVShowContainer.textContent).not.toContain('VShowHidden')

    // Round 22: CSS-aware declaration tokenizer handles CSS comments and quoted custom properties in SSR fallback text.
    const ssrTokenizedApp = createSSRApp({
      render: () => h(ValaxyLazyViewport, {
        loader: async () => CompA,
        componentName: 'TokenizedFallbackInline',
        inline: true,
      }, {
        default: () => [
          h('span', { style: 'display:none; /* reveal */ display:block' }, 'CommentRevealVisible'),
          h('span', { style: '--custom: "a; display:none;"; color: red' }, 'QuotedPropVisible'),
          h('span', { style: 'display:none; /* ; display:block */' }, 'CommentedOutBlockHidden'),
          h('span', { style: 'display: none ! important; display: block' }, 'SpacedImportantHidden'),
        ],
      }),
    })
    ssrTokenizedApp.use(makeI18n('en'))
    const ssrTokenizedHtml = await renderToString(ssrTokenizedApp)
    expect(ssrTokenizedHtml).toContain('CommentRevealVisible')
    expect(ssrTokenizedHtml).toContain('QuotedPropVisible')
    expect(ssrTokenizedHtml).not.toContain('CommentedOutBlockHidden')
    expect(ssrTokenizedHtml).not.toContain('SpacedImportantHidden')

    // R23 #10: Inline `<div style="visibility: hidden"><button style="visibility: visible">` has a visibly restored interactive child,
    // so the outer inline trigger MUST NOT gain `tabindex="0"` in SSR or mounted DOM.
    const visRestoreInlineApp = createSSRApp({
      render: () => h(ValaxyLazyViewport, {
        loader: async () => CompA,
        componentName: 'VisibilityRestoreInlineSsr',
        inline: true,
      }, {
        placeholder: () => h('div', { style: 'visibility: hidden' }, [
          h('button', { type: 'button', style: 'visibility: visible' }, 'VisibleBtn'),
        ]),
      }),
    })
    visRestoreInlineApp.use(makeI18n('en'))
    const visRestoreSsrHtml = await renderToString(visRestoreInlineApp)
    expect(visRestoreSsrHtml).not.toMatch(/class="lazy-viewport-inline-trigger"[^>]*tabindex="0"/)

    const visRestoreInlineContainer = document.createElement('div')
    document.body.append(visRestoreInlineContainer)
    containers.push(visRestoreInlineContainer)
    const visRestoreDomApp = createApp({
      render: () => h(ValaxyLazyViewport, {
        loader: async () => CompA,
        componentName: 'VisibilityRestoreInline',
        inline: true,
      }, {
        placeholder: () => h('div', { style: 'visibility: hidden' }, [
          h('button', { type: 'button', style: 'visibility: visible' }, 'VisibleBtn'),
        ]),
      }),
    })
    visRestoreDomApp.use(makeI18n('en'))
    visRestoreDomApp.mount(visRestoreInlineContainer)
    apps.push(visRestoreDomApp)
    await nextTick()
    const visRestoreTrigger = visRestoreInlineContainer.querySelector('.lazy-viewport-inline-trigger') as HTMLElement
    await vi.waitFor(() => expect(visRestoreTrigger.getAttribute('tabindex')).toBeNull())
  })

  it('builds real shared production chunks with ValaxyLazyViewport and renders both widgets cleanly after retry', async () => {
    const nativeRegisterHooks = (nodeModule as {
      registerHooks?: (hooks: {
        resolve?: (specifier: string, context: { parentURL?: string }, nextResolve: (specifier: string, context: { parentURL?: string }) => unknown) => unknown
        load?: (url: string, context: unknown, nextLoad: (url: string, context: unknown) => unknown) => unknown
      }) => { deregister: () => void }
    }).registerHooks
    if (typeof nativeRegisterHooks !== 'function')
      return

    const rawSharedRoot = await mkdtemp(join(tmpdir(), 'valaxy-lazy-prod-'))
    try {
      const sharedRoot = await realpath(rawSharedRoot)
      const sharedCompDir = join(sharedRoot, 'components')
      await mkdir(sharedCompDir, { recursive: true })
      await writeFile(join(sharedCompDir, 'WidgetA.vue'), '<template><div class="shared-widget-a">WidgetA</div></template>')
      await writeFile(join(sharedCompDir, 'WidgetB.vue'), '<template><div class="shared-widget-b">WidgetB</div></template>')
      const sharedConsumer = join(sharedRoot, 'SharedConsumer.vue')
      await writeFile(sharedConsumer, '<template><div><LazyWidgetA /><LazyWidgetB /></div></template>')
      const sharedMain = join(sharedRoot, 'main.js')
      await writeFile(sharedMain, 'import SharedConsumer from "./SharedConsumer.vue"; export default SharedConsumer;')

      const realViewportPath = resolveLazyViewportPath([resolve(rootDir, 'packages/valaxy/client/components')])
      const lazyShared = createLazyComponents(sharedCompDir, { lazyViewportPath: realViewportPath })
      const componentsShared = Components({ dirs: [sharedCompDir], dts: false, resolvers: [lazyShared.resolver] })
      lazyShared.bindComponentsPlugin(componentsShared)
      const prodOrigin = window.location.origin
      const sharedBuild = await viteBuild({
        configFile: false,
        root: sharedRoot,
        base: `${prodOrigin}/`,
        logLevel: 'silent',
        plugins: [vue(), lazyShared.plugin, componentsShared],
        build: {
          write: false,
          outDir: join(sharedRoot, 'dist'),
          rollupOptions: {
            input: sharedMain,
            external: ['vue', 'vue-i18n'],
            preserveEntrySignatures: 'allow-extension',
            output: {
              manualChunks(id) {
                if (id.includes('export-helper'))
                  return 'export-helper'
                if (id.endsWith('WidgetA.vue') || id.endsWith('WidgetB.vue'))
                  return 'shared-widgets'
              },
            },
          },
        },
      })
      const sharedOutputs = Array.isArray(sharedBuild) ? sharedBuild : [sharedBuild]
      const sharedChunks = sharedOutputs
        .flatMap(o => 'output' in o ? o.output : [])
        .filter((item): item is Extract<typeof item, { type: 'chunk' }> => item.type === 'chunk')
      const sharedEntryChunk = sharedChunks.find(c => c.isEntry)!
      const sharedWidgetsChunk = sharedChunks.find(c => c.fileName.includes('shared-widgets'))!
      expect(sharedEntryChunk.code).toContain('.then(')
      expect(sharedEntryChunk.code).not.toContain('parseDynamicImportLoader')
      expect(sharedChunks.some(c => c.fileName.includes('lazy-module-retry'))).toBe(true)

      const chunkCodeMap = new Map<string, string>()
      for (const ch of sharedChunks)
        chunkCodeMap.set(`${prodOrigin}/${ch.fileName}`, ch.code)
      const sharedChunkHttpUrl = `${prodOrigin}/${sharedWidgetsChunk.fileName}`
      const dataSources = new Map<string, string>()
      const loadedRetryUrls: string[] = []
      let canonicalFailures = 0
      let prodBlobSeq = 0
      const blobTextSym = Symbol('prodBlobText')
      const OrigBlobCtor = globalThis.Blob
      const origFetch = globalThis.fetch
      const origCreateObjectURL = URL.createObjectURL
      const origRevokeObjectURL = URL.revokeObjectURL
      class ProdTestBlob extends OrigBlobCtor {
        [blobTextSym]: string
        constructor(parts?: BlobPart[], options?: BlobPropertyBag) {
          super(parts, options)
          this[blobTextSym] = (parts ?? []).map(p => typeof p === 'string' ? p : '').join('')
        }
      }
      const prodHooks = nativeRegisterHooks({
        resolve(specifier, context, nextResolve) {
          if (specifier.startsWith(`${prodOrigin}/`))
            return { shortCircuit: true, url: specifier }
          if ((specifier.startsWith('./') || specifier.startsWith('../') || specifier.startsWith('/')) && context.parentURL?.startsWith(`${prodOrigin}/`))
            return { shortCircuit: true, url: new URL(specifier, context.parentURL).href }
          if (!specifier.startsWith('node:') && !specifier.includes(':') && (context.parentURL?.startsWith(`${prodOrigin}/`) || context.parentURL?.startsWith('data:')))
            return nextResolve(specifier, { ...context, parentURL: import.meta.url })
          return nextResolve(specifier, context)
        },
        load(url, context, nextLoad) {
          if (dataSources.has(url))
            return { shortCircuit: true, format: 'module', source: dataSources.get(url)! }
          if (chunkCodeMap.has(url)) {
            if (url === sharedChunkHttpUrl) {
              canonicalFailures += 1
              throw new TypeError(`Failed to fetch dynamically imported module: ${sharedChunkHttpUrl}`)
            }
            return { shortCircuit: true, format: 'module', source: chunkCodeMap.get(url)! }
          }
          const noQueryUrl = url.split('?', 1)[0]
          if (chunkCodeMap.has(noQueryUrl)) {
            if (url.includes('lazy-retry='))
              loadedRetryUrls.push(url)
            return { shortCircuit: true, format: 'module', source: chunkCodeMap.get(noQueryUrl)! }
          }
          return nextLoad(url, context)
        },
      })
      try {
        vi.stubGlobal('IntersectionObserver', class {
          observe() {}
          unobserve() {}
          disconnect() {}
          takeRecords() { return [] }
        })
        const fetchedRetryUrls: string[] = []
        globalThis.Blob = ProdTestBlob as unknown as typeof Blob
        globalThis.fetch = (async (input: RequestInfo | URL) => {
          const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
          if (url.includes('lazy-retry='))
            fetchedRetryUrls.push(url)
          const code = chunkCodeMap.get(url) ?? chunkCodeMap.get(url.split('?', 1)[0])
          if (code !== undefined)
            return new Response(code, { status: 200, headers: { 'content-type': 'text/javascript' } })
          return new Response('Not Found', { status: 404, headers: { 'content-type': 'text/html' } })
        }) as typeof fetch
        URL.createObjectURL = ((blob: Blob) => {
          prodBlobSeq += 1
          const src = (blob as ProdTestBlob)[blobTextSym] ?? ''
          const dataUrl = `data:text/javascript;charset=utf-8,${encodeURIComponent(`// prod-blob-${prodBlobSeq}\n${src}`)}`
          dataSources.set(dataUrl, src)
          return dataUrl
        }) as typeof URL.createObjectURL
        URL.revokeObjectURL = (() => {}) as typeof URL.revokeObjectURL

        const entryMod = await import(`${prodOrigin}/${sharedEntryChunk.fileName}`) as { default: object }
        const prodMount = document.createElement('div')
        document.body.append(prodMount)
        containers.push(prodMount)
        const prodIntegrityMap: Record<string, string> = {
          [sharedChunkHttpUrl]: `sha256-${createHash('sha256').update(sharedWidgetsChunk.code).digest('base64')}`,
        }
        const prodApp = createApp({ render: () => h(entryMod.default as any) })
        prodApp.use(makeI18n('en'))
        prodApp.provide(VALAXY_LAZY_INTEGRITY_MAP_KEY, prodIntegrityMap)
        prodApp.mount(prodMount)
        apps.push(prodApp)
        await nextTick()

        const loadButtons = Array.from(prodMount.querySelectorAll('.lazy-viewport-load-btn')) as HTMLButtonElement[]
        expect(loadButtons).toHaveLength(2)
        for (const btn of loadButtons)
          btn.click()

        await vi.waitFor(() => {
          const states = Array.from(prodMount.querySelectorAll('.lazy-viewport')).map(el => (el as HTMLElement).dataset.lazyState)
          expect(states).toEqual(['error', 'error'])
        })

        for (const retryBtn of Array.from(prodMount.querySelectorAll('.lazy-viewport-retry')) as HTMLButtonElement[])
          retryBtn.click()

        await vi.waitFor(() => {
          const states = Array.from(prodMount.querySelectorAll('.lazy-viewport')).map(el => (el as HTMLElement).dataset.lazyState)
          expect(states).toEqual(['loaded', 'loaded'])
        })
        expect(canonicalFailures).toBeGreaterThanOrEqual(2)
        expect(loadedRetryUrls).toHaveLength(0)
        expect(fetchedRetryUrls.some(url => url.startsWith(`${sharedChunkHttpUrl}?lazy-retry=1`))).toBe(true)
        expect(prodMount.querySelector('.shared-widget-a')?.textContent).toBe('WidgetA')
        expect(prodMount.querySelector('.shared-widget-b')?.textContent).toBe('WidgetB')
      }
      finally {
        prodHooks.deregister()
        globalThis.Blob = OrigBlobCtor
        globalThis.fetch = origFetch
        URL.createObjectURL = origCreateObjectURL
        URL.revokeObjectURL = origRevokeObjectURL
      }
    }
    finally {
      await rm(rawSharedRoot, { recursive: true, force: true })
    }
  })

  it('falls back to original loader on retry when lazy-module-retry chunk fails to load', async () => {
    vi.stubGlobal('IntersectionObserver', class {
      observe() {}
      unobserve() {}
      disconnect() {}
      takeRecords() { return [] }
    })

    vi.resetModules()
    vi.doMock('../../packages/valaxy/client/utils/lazy-module-retry', () => {
      throw new Error('Failed to fetch recovery chunk')
    })
    try {
      const FreshViewport = (await import('../../packages/valaxy/client/components/ValaxyLazyViewport.vue')).default
      let calls = 0
      const fallbackContainer = document.createElement('div')
      document.body.append(fallbackContainer)
      containers.push(fallbackContainer)
      const fallbackApp = createApp({
        render: () => h(FreshViewport, {
          loader: async () => {
            calls += 1
            if (calls === 1)
              throw new TypeError('Transient failure')
            return defineComponent({ render: () => h('div', { class: 'fallback-retry-ok' }, 'FallbackOk') })
          },
          componentName: 'OfflineRetryUtilsWidget',
        }),
      })
      fallbackApp.use(makeI18n('en'))
      fallbackApp.mount(fallbackContainer)
      apps.push(fallbackApp)
      await nextTick()

      const host = fallbackContainer.querySelector('.lazy-viewport') as HTMLElement
      ;(host.querySelector('.lazy-viewport-load-btn') as HTMLButtonElement).click()
      await vi.waitFor(() => expect(host.dataset.lazyState).toBe('error'))
      expect(calls).toBe(1)

      ;(host.querySelector('.lazy-viewport-retry') as HTMLButtonElement).click()
      await vi.waitFor(() => expect(host.dataset.lazyState).toBe('loaded'))
      expect(calls).toBe(2)
      expect(host.querySelector('.fallback-retry-ok')?.textContent).toBe('FallbackOk')

      // SHOULD_FIX 4 (Round 20 / R19 S5): Same-origin stylesheet failure also falls back to original loader when recovery chunk is unavailable.
      let cssCalls = 0
      const offlineCssUrl = `${window.location.origin}/assets/OfflineCssFallback.css`
      const offlineCssContainer = document.createElement('div')
      document.body.append(offlineCssContainer)
      containers.push(offlineCssContainer)
      const offlineCssApp = createApp({
        render: () => h(FreshViewport, {
          loader: async () => {
            cssCalls += 1
            const link = document.createElement('link')
            link.rel = 'stylesheet'
            link.href = offlineCssUrl
            if (cssCalls === 1) {
              document.head.append(link)
              extraLinks.push(link)
              throw new Error(`Unable to preload CSS for ${offlineCssUrl}`)
            }
            for (const existing of Array.from(document.getElementsByTagName('link'))) {
              if (existing.href === offlineCssUrl)
                Object.defineProperty(existing, 'sheet', { configurable: true, value: {} })
            }
            return defineComponent({ render: () => h('div', { class: 'fallback-css-ok' }, 'FallbackCssOk') })
          },
          componentName: 'OfflineCssRetryFallbackWidget',
        }),
      })
      offlineCssApp.use(makeI18n('en'))
      offlineCssApp.mount(offlineCssContainer)
      apps.push(offlineCssApp)
      await nextTick()

      const offlineCssHost = offlineCssContainer.querySelector('.lazy-viewport') as HTMLElement
      ;(offlineCssHost.querySelector('.lazy-viewport-load-btn') as HTMLButtonElement).click()
      await vi.waitFor(() => expect(offlineCssHost.dataset.lazyState).toBe('error'))
      expect(cssCalls).toBe(1)

      ;(offlineCssHost.querySelector('.lazy-viewport-retry') as HTMLButtonElement).click()
      await vi.waitFor(() => expect(offlineCssHost.dataset.lazyState).toBe('loaded'))
      expect(cssCalls).toBe(2)
      expect(offlineCssHost.querySelector('.fallback-css-ok')?.textContent).toBe('FallbackCssOk')

      // Round 21 S4: (a) Cached widget that lost its CSS link when recovery chunk is unavailable reruns `props.loader()` (count 2) and recovers;
      let cachedCssCalls = 0
      const cachedOfflineCssUrl = `${window.location.origin}/assets/CachedOfflineCss.css`
      let cachedLinkEl: HTMLLinkElement | undefined
      const cachedOfflineContainer = document.createElement('div')
      document.body.append(cachedOfflineContainer)
      containers.push(cachedOfflineContainer)
      const cachedSharedLoader = async () => {
        cachedCssCalls += 1
        if (cachedCssCalls === 1) {
          cachedLinkEl = document.createElement('link')
          cachedLinkEl.rel = 'stylesheet'
          cachedLinkEl.href = cachedOfflineCssUrl
          Object.defineProperty(cachedLinkEl, 'sheet', { configurable: true, writable: true, value: {} })
          document.head.append(cachedLinkEl)
          extraLinks.push(cachedLinkEl)
        }
        else if (cachedLinkEl) {
          Object.defineProperty(cachedLinkEl, 'sheet', { configurable: true, writable: true, value: {} })
        }
        return defineComponent({ render: () => h('div', { class: 'cached-css-ok' }, 'CachedCssOk') })
      }
      const cachedOfflineApp = createApp({
        render: () => h(Fragment, [
          h(FreshViewport, { loader: cachedSharedLoader, componentName: 'CachedOfflineCss1' }),
          h(FreshViewport, { loader: cachedSharedLoader, componentName: 'CachedOfflineCss2' }),
        ]),
      })
      cachedOfflineApp.use(makeI18n('en'))
      cachedOfflineApp.mount(cachedOfflineContainer)
      apps.push(cachedOfflineApp)
      await nextTick()
      const cachedHosts = Array.from(cachedOfflineContainer.querySelectorAll('.lazy-viewport')) as HTMLElement[]
      ;(cachedHosts[0].querySelector('.lazy-viewport-load-btn') as HTMLButtonElement).click()
      await vi.waitFor(() => expect(cachedHosts[0].dataset.lazyState).toBe('loaded'))
      expect(cachedCssCalls).toBe(1)

      // Drop stylesheet before second widget loads from cache while recovery chunk is unavailable.
      Object.defineProperty(cachedLinkEl!, 'sheet', { configurable: true, writable: true, value: null })
      ;(cachedHosts[1].querySelector('.lazy-viewport-load-btn') as HTMLButtonElement).click()
      await vi.waitFor(() => expect(cachedHosts[1].dataset.lazyState).toBe('loaded'))
      expect(cachedCssCalls).toBe(2)
      expect(cachedHosts[1].querySelector('.cached-css-ok')?.textContent).toBe('CachedCssOk')

      // (b) Uncached loader whose CSS fails after a microtask with recovery chunk unavailable stays `error` while `link.sheet === null`.
      let microtaskCalls = 0
      const microtaskCssUrl = `${window.location.origin}/assets/MicrotaskOfflineCss.css`
      const microtaskContainer = document.createElement('div')
      document.body.append(microtaskContainer)
      containers.push(microtaskContainer)
      const microtaskApp = createApp({
        render: () => h(FreshViewport, {
          loader: async () => {
            microtaskCalls += 1
            await Promise.resolve()
            let link = Array.from(document.getElementsByTagName('link')).find(l => l.href === microtaskCssUrl)
            if (!link) {
              link = document.createElement('link')
              link.rel = 'stylesheet'
              link.href = microtaskCssUrl
              Object.defineProperty(link, 'sheet', { configurable: true, writable: true, value: null })
              document.head.append(link)
              extraLinks.push(link)
            }
            const comp = defineComponent({ render: () => h('div', { class: 'microtask-css-widget' }, 'MicrotaskWidget') })
            const cssStore = ((globalThis as Record<string, unknown>).__valaxyLazyModuleCssDeps__ ??= new WeakMap()) as WeakMap<object, string[]>
            cssStore.set(comp, [microtaskCssUrl])
            if (microtaskCalls <= 2)
              return comp
            Object.defineProperty(link, 'sheet', { configurable: true, writable: true, value: {} })
            return comp
          },
          componentName: 'MicrotaskOfflineCssWidget',
        }),
      })
      microtaskApp.use(makeI18n('en'))
      microtaskApp.mount(microtaskContainer)
      apps.push(microtaskApp)
      await nextTick()
      const microtaskHost = microtaskContainer.querySelector('.lazy-viewport') as HTMLElement
      ;(microtaskHost.querySelector('.lazy-viewport-load-btn') as HTMLButtonElement).click()
      await vi.waitFor(() => expect(microtaskHost.dataset.lazyState).toBe('error'))
      expect(microtaskCalls).toBe(1)

      ;(microtaskHost.querySelector('.lazy-viewport-retry') as HTMLButtonElement).click()
      await vi.waitFor(() => expect(microtaskCalls).toBe(2))
      await nextTick()
      await new Promise(resolve => setTimeout(resolve, 15))
      expect(microtaskHost.dataset.lazyState).toBe('error')

      ;(microtaskHost.querySelector('.lazy-viewport-retry') as HTMLButtonElement).click()
      await vi.waitFor(() => expect(microtaskHost.dataset.lazyState).toBe('loaded'))
      expect(microtaskCalls).toBe(3)
      expect(microtaskHost.querySelector('.microtask-css-widget')?.textContent).toBe('MicrotaskWidget')

      // Round 22 R21 S4: Failed CDN stylesheet prevents `loaded` while its `<link>` still has `sheet === null`.
      let cdnCalls = 0
      const cdnCssUrl = 'https://cdn.example.com/r22-cdn-fail.css'
      const cdnCssContainer = document.createElement('div')
      document.body.append(cdnCssContainer)
      containers.push(cdnCssContainer)
      const cdnCssApp = createApp({
        render: () => h(FreshViewport, {
          loader: async () => {
            cdnCalls += 1
            let link = Array.from(document.getElementsByTagName('link')).find(l => l.href === cdnCssUrl)
            if (!link) {
              link = document.createElement('link')
              link.rel = 'stylesheet'
              link.href = cdnCssUrl
              Object.defineProperty(link, 'sheet', { configurable: true, writable: true, value: null })
              document.head.append(link)
              extraLinks.push(link)
            }
            if (cdnCalls === 1)
              throw new Error(`Unable to preload CSS for ${cdnCssUrl}`)
            if (cdnCalls >= 3)
              Object.defineProperty(link, 'sheet', { configurable: true, writable: true, value: {} })
            return defineComponent({ render: () => h('div', { class: 'cdn-css-ok' }, 'CdnCssOk') })
          },
          componentName: 'CdnFailCssWidget',
        }),
      })
      cdnCssApp.use(makeI18n('en'))
      cdnCssApp.mount(cdnCssContainer)
      apps.push(cdnCssApp)
      await nextTick()
      const cdnHost = cdnCssContainer.querySelector('.lazy-viewport') as HTMLElement
      ;(cdnHost.querySelector('.lazy-viewport-load-btn') as HTMLButtonElement).click()
      await vi.waitFor(() => expect(cdnHost.dataset.lazyState).toBe('error'))
      expect(cdnCalls).toBe(1)
      ;(cdnHost.querySelector('.lazy-viewport-retry') as HTMLButtonElement).click()
      await vi.waitFor(() => expect(cdnCalls).toBe(2))
      await nextTick()
      expect(cdnHost.dataset.lazyState).toBe('error')
      ;(cdnHost.querySelector('.lazy-viewport-retry') as HTMLButtonElement).click()
      await vi.waitFor(() => expect(cdnHost.dataset.lazyState).toBe('loaded'))
      expect(cdnCalls).toBe(3)
      expect(cdnHost.querySelector('.cdn-css-ok')?.textContent).toBe('CdnCssOk')

      // Round 22 New: Unrelated stylesheet inserted mid-load is NOT adopted as this widget's own CSS dependency.
      let releaseParallelLoader!: () => void
      const parallelLoaderGate = new Promise<void>((res) => {
        releaseParallelLoader = res
      })
      let parallelCalls = 0
      const parallelSharedLoader = async () => {
        parallelCalls += 1
        await parallelLoaderGate
        return defineComponent({ render: () => h('div', { class: 'no-css-parallel' }, 'NoCssParallel') })
      }
      const parallelContainer1 = document.createElement('div')
      document.body.append(parallelContainer1)
      containers.push(parallelContainer1)
      const parallelApp1 = createApp({
        render: () => h(FreshViewport, { loader: parallelSharedLoader, componentName: 'ParallelNoCss1' }),
      })
      parallelApp1.use(makeI18n('en'))
      parallelApp1.mount(parallelContainer1)
      apps.push(parallelApp1)
      await nextTick()
      const parallelHost1 = parallelContainer1.querySelector('.lazy-viewport') as HTMLElement
      ;(parallelHost1.querySelector('.lazy-viewport-load-btn') as HTMLButtonElement).click()
      await vi.waitFor(() => expect(parallelCalls).toBe(1))

      const unrelatedLink = document.createElement('link')
      unrelatedLink.rel = 'stylesheet'
      unrelatedLink.href = `${window.location.origin}/assets/unrelated-parallel.css`
      Object.defineProperty(unrelatedLink, 'sheet', { configurable: true, writable: true, value: {} })
      document.head.append(unrelatedLink)
      releaseParallelLoader()
      await vi.waitFor(() => expect(parallelHost1.dataset.lazyState).toBe('loaded'))
      unrelatedLink.remove()

      const parallelContainer2 = document.createElement('div')
      document.body.append(parallelContainer2)
      containers.push(parallelContainer2)
      const parallelApp2 = createApp({
        render: () => h(FreshViewport, { loader: parallelSharedLoader, componentName: 'ParallelNoCss2' }),
      })
      parallelApp2.use(makeI18n('en'))
      parallelApp2.mount(parallelContainer2)
      apps.push(parallelApp2)
      await nextTick()
      const parallelHost2 = parallelContainer2.querySelector('.lazy-viewport') as HTMLElement
      ;(parallelHost2.querySelector('.lazy-viewport-load-btn') as HTMLButtonElement).click()
      await vi.waitFor(() => expect(parallelHost2.dataset.lazyState).toBe('loaded'))
      expect(parallelCalls).toBe(1)

      // Round 22 R21 M1: Component cache keys include integrityMap scope so differing integrity policies do not collide.
      let scopeCacheCalls = 0
      const scopeSharedLoader = async () => {
        scopeCacheCalls += 1
        return defineComponent({ render: () => h('div', { class: 'scope-cached' }, `ScopeRun${scopeCacheCalls}`) })
      }
      const scopeEntry = `${window.location.origin}/assets/scope-cached.js`
      const scopeContainerA = document.createElement('div')
      const scopeContainerB = document.createElement('div')
      document.body.append(scopeContainerA, scopeContainerB)
      containers.push(scopeContainerA, scopeContainerB)
      const scopeAppA = createApp({
        render: () => h(FreshViewport, {
          loader: scopeSharedLoader,
          entryUrl: scopeEntry,
          integrityMap: { [scopeEntry]: 'sha256-ScopeA' },
          componentName: 'ScopeCacheA',
        }),
      })
      const scopeAppB = createApp({
        render: () => h(FreshViewport, {
          loader: scopeSharedLoader,
          entryUrl: scopeEntry,
          integrityMap: { [scopeEntry]: 'sha256-ScopeB' },
          componentName: 'ScopeCacheB',
        }),
      })
      scopeAppA.use(makeI18n('en'))
      scopeAppB.use(makeI18n('en'))
      scopeAppA.mount(scopeContainerA)
      scopeAppB.mount(scopeContainerB)
      apps.push(scopeAppA, scopeAppB)
      await nextTick()
      const scopeHostA = scopeContainerA.querySelector('.lazy-viewport') as HTMLElement
      const scopeHostB = scopeContainerB.querySelector('.lazy-viewport') as HTMLElement
      ;(scopeHostA.querySelector('.lazy-viewport-load-btn') as HTMLButtonElement).click()
      await vi.waitFor(() => expect(scopeHostA.dataset.lazyState).toBe('loaded'))
      ;(scopeHostB.querySelector('.lazy-viewport-load-btn') as HTMLButtonElement).click()
      await vi.waitFor(() => expect(scopeHostB.dataset.lazyState).toBe('loaded'))
      expect(scopeCacheCalls).toBe(2)
      expect(scopeHostB.querySelector('.scope-cached')?.textContent).toBe('ScopeRun2')

      // R23 #5: Cached component remounted after its tracked CDN stylesheet `<link>` is removed stays `error` (not `loaded`) and remains retryable.
      let cachedCdnCalls = 0
      const cachedCdnUrl = 'https://cdn.example.com/r23-cached-cdn.css'
      let cachedCdnLink: HTMLLinkElement | undefined
      const cachedCdnContainer = document.createElement('div')
      document.body.append(cachedCdnContainer)
      containers.push(cachedCdnContainer)
      const cachedCdnLoader = async () => {
        cachedCdnCalls += 1
        if (!cachedCdnLink || !cachedCdnLink.isConnected) {
          cachedCdnLink = document.createElement('link')
          cachedCdnLink.rel = 'stylesheet'
          cachedCdnLink.href = cachedCdnUrl
          Object.defineProperty(cachedCdnLink, 'sheet', { configurable: true, writable: true, value: cachedCdnCalls === 1 ? {} : null })
          document.head.append(cachedCdnLink)
          extraLinks.push(cachedCdnLink)
        }
        else if (cachedCdnCalls >= 3) {
          Object.defineProperty(cachedCdnLink, 'sheet', { configurable: true, writable: true, value: {} })
        }
        return defineComponent({ render: () => h('div', { class: 'cached-cdn-widget' }, 'CachedCdnWidget') })
      }
      const cachedCdnApp1 = createApp({
        render: () => h(FreshViewport, {
          loader: cachedCdnLoader,
          componentName: 'CachedCdnRemount1',
          stylesheets: [cachedCdnUrl],
        }),
      })
      cachedCdnApp1.use(makeI18n('en'))
      cachedCdnApp1.mount(cachedCdnContainer)
      apps.push(cachedCdnApp1)
      await nextTick()
      const cachedCdnHost1 = cachedCdnContainer.querySelector('.lazy-viewport') as HTMLElement
      ;(cachedCdnHost1.querySelector('.lazy-viewport-load-btn') as HTMLButtonElement).click()
      await vi.waitFor(() => expect(cachedCdnHost1.dataset.lazyState).toBe('loaded'))

      cachedCdnLink?.remove()
      const cachedCdnContainer2 = document.createElement('div')
      document.body.append(cachedCdnContainer2)
      containers.push(cachedCdnContainer2)
      const cachedCdnApp2 = createApp({
        render: () => h(FreshViewport, {
          loader: cachedCdnLoader,
          componentName: 'CachedCdnRemount2',
          stylesheets: [cachedCdnUrl],
        }),
      })
      cachedCdnApp2.use(makeI18n('en'))
      cachedCdnApp2.mount(cachedCdnContainer2)
      apps.push(cachedCdnApp2)
      await nextTick()
      const cachedCdnHost2 = cachedCdnContainer2.querySelector('.lazy-viewport') as HTMLElement
      ;(cachedCdnHost2.querySelector('.lazy-viewport-load-btn') as HTMLButtonElement).click()
      await vi.waitFor(() => expect(cachedCdnHost2.dataset.lazyState).toBe('error'))
      ;(cachedCdnHost2.querySelector('.lazy-viewport-retry') as HTMLButtonElement).click()
      await vi.waitFor(() => expect(cachedCdnHost2.dataset.lazyState).toBe('loaded'))
      expect(cachedCdnHost2.querySelector('.cached-cdn-widget')?.textContent).toBe('CachedCdnWidget')

      // R23 #2: Changing `integrityMap` mid-load resets and recovers cleanly rather than wedging in `'loading'`.
      let releaseMidLoad!: () => void
      const midLoadGate = new Promise<void>((res) => {
        releaseMidLoad = res
      })
      let midCalls = 0
      const midEntryUrl = `${window.location.origin}/assets/mid-switch-entry.js`
      const midLoader = async () => {
        midCalls += 1
        if (midCalls === 1)
          await midLoadGate
        return defineComponent({ render: () => h('div', { class: 'mid-switch-ok' }, `MidRun${midCalls}`) })
      }
      const midMapRef = ref<Record<string, string>>({ [midEntryUrl]: 'sha256-First' })
      const midContainer = document.createElement('div')
      document.body.append(midContainer)
      containers.push(midContainer)
      const midApp = createApp({
        render: () => h(FreshViewport, {
          loader: midLoader,
          entryUrl: midEntryUrl,
          integrityMap: midMapRef.value,
          componentName: 'MidSwitchWidget',
        }),
      })
      midApp.use(makeI18n('en'))
      midApp.mount(midContainer)
      apps.push(midApp)
      await nextTick()
      const midHost = midContainer.querySelector('.lazy-viewport') as HTMLElement
      ;(midHost.querySelector('.lazy-viewport-load-btn') as HTMLButtonElement).click()
      await vi.waitFor(() => expect(midCalls).toBe(1))
      midMapRef.value = { [midEntryUrl]: 'sha256-Second' }
      await nextTick()
      releaseMidLoad()
      await vi.waitFor(() => expect(midHost.dataset.lazyState).toBe('idle'))
      ;(midHost.querySelector('.lazy-viewport-load-btn') as HTMLButtonElement).click()
      await vi.waitFor(() => expect(midHost.dataset.lazyState).toBe('loaded'))
      expect(midHost.querySelector('.mid-switch-ok')?.textContent).toBe('MidRun2')

      // R24 #2b: Mutating `<link rel="modulepreload" integrity>` in DOM resets an already-loaded viewport cleanly.
      const domPreloadUrl = `${window.location.origin}/assets/dom-policy-entry.js`
      const domPolicyLink = document.createElement('link')
      domPolicyLink.rel = 'modulepreload'
      domPolicyLink.href = domPreloadUrl
      domPolicyLink.setAttribute('integrity', 'sha256-DomOne')
      document.head.append(domPolicyLink)
      let domPolicyCalls = 0
      const domPolicyLoader = async () => {
        domPolicyCalls += 1
        return defineComponent({ render: () => h('div', { class: 'dom-policy-ok' }, `DomPolicy${domPolicyCalls}`) })
      }
      const domPolicyContainer = document.createElement('div')
      document.body.append(domPolicyContainer)
      containers.push(domPolicyContainer)
      const domPolicyApp = createApp({
        render: () => h(FreshViewport, {
          loader: domPolicyLoader,
          entryUrl: domPreloadUrl,
          integrityMap: {},
          componentName: 'DomPolicyWidget',
        }),
      })
      domPolicyApp.use(makeI18n('en'))
      domPolicyApp.mount(domPolicyContainer)
      apps.push(domPolicyApp)
      await nextTick()
      const domPolicyHost = domPolicyContainer.querySelector('.lazy-viewport') as HTMLElement
      ;(domPolicyHost.querySelector('.lazy-viewport-load-btn') as HTMLButtonElement).click()
      await vi.waitFor(() => expect(domPolicyHost.dataset.lazyState).toBe('loaded'))
      expect(domPolicyHost.querySelector('.dom-policy-ok')?.textContent).toBe('DomPolicy1')

      domPolicyLink.setAttribute('integrity', 'sha256-DomTwo')
      await vi.waitFor(() => expect(domPolicyHost.dataset.lazyState).toBe('idle'))
      ;(domPolicyHost.querySelector('.lazy-viewport-load-btn') as HTMLButtonElement).click()
      await vi.waitFor(() => expect(domPolicyHost.dataset.lazyState).toBe('loaded'))
      expect(domPolicyHost.querySelector('.dom-policy-ok')?.textContent).toBe('DomPolicy2')

      // R25 #2: Synchronous `getEffectiveIntegrityPolicyKey` read immediately after DOM link insertion still wakes viewport watcher.
      const { getEffectiveIntegrityPolicyKey } = await import('../../packages/valaxy/client/utils/lazy-css-check')
      const syncRaceLink = document.createElement('link')
      syncRaceLink.rel = 'modulepreload'
      syncRaceLink.href = `${window.location.origin}/assets/dom-sync-race.js`
      syncRaceLink.setAttribute('integrity', 'sha256-SyncRaceOne')
      document.head.append(syncRaceLink)
      expect(getEffectiveIntegrityPolicyKey({})).toContain('sha256-SyncRaceOne')
      await vi.waitFor(() => expect(domPolicyHost.dataset.lazyState).toBe('idle'))
      ;(domPolicyHost.querySelector('.lazy-viewport-load-btn') as HTMLButtonElement).click()
      await vi.waitFor(() => expect(domPolicyHost.dataset.lazyState).toBe('loaded'))
      syncRaceLink.remove()
      domPolicyLink.remove()
    }
    finally {
      vi.doUnmock('../../packages/valaxy/client/utils/lazy-module-retry')
      vi.resetModules()
    }
  })

  it('keeps missing-export link SyntaxError retryable across Retry clicks until export recovers', async () => {
    const nativeRegisterHooks = (nodeModule as {
      registerHooks?: (hooks: {
        resolve?: (specifier: string, context: { parentURL?: string }, nextResolve: (specifier: string, context: { parentURL?: string }) => unknown) => unknown
        load?: (url: string, context: unknown, nextLoad: (url: string, context: unknown) => unknown) => unknown
      }) => { deregister: () => void }
    }).registerHooks
    if (typeof nativeRegisterHooks !== 'function')
      return

    const { default: LinkRetryViewport, VALAXY_LAZY_INTEGRITY_MAP_KEY: FreshIntegrityKey } = await import('../../packages/valaxy/client/components/ValaxyLazyViewport.vue')
    const linkRetryEntry = `${window.location.origin}/assets/link-retry-entry.js`
    const linkRetryDep = `${window.location.origin}/assets/link-retry-dep.js`
    const brokenEntrySrc = 'import { missingExp } from "./link-retry-dep.js"; export default missingExp;'
    const recoveredEntrySrc = 'export default { render() { return globalThis.__testLinkRetryH__("div", { class: "link-retry-ok" }, "LinkRecovered"); } };'
    const dataSources = new Map<string, string>()
    let canonicalLoads = 0
    let retryAttempt1Loads = 0
    let retryAttempt2Loads = 0
    let blobSeq = 0
    const blobTextSym = Symbol('linkRetryBlobText')
    const OrigBlobCtor = globalThis.Blob
    const origFetch = globalThis.fetch
    const origCreateObjectURL = URL.createObjectURL
    const origRevokeObjectURL = URL.revokeObjectURL
    class LinkRetryBlob extends OrigBlobCtor {
      [blobTextSym]: string
      constructor(parts?: BlobPart[], options?: BlobPropertyBag) {
        super(parts, options)
        this[blobTextSym] = (parts ?? []).map(p => typeof p === 'string' ? p : '').join('')
      }
    }
    ;(globalThis as Record<string, unknown>).__testLinkRetryH__ = h
    const linkHooks = nativeRegisterHooks({
      resolve(specifier, context, nextResolve) {
        if (specifier.startsWith(linkRetryEntry) || specifier === linkRetryDep)
          return { shortCircuit: true, url: specifier }
        if (specifier === './link-retry-dep.js' && context.parentURL?.startsWith(linkRetryEntry))
          return { shortCircuit: true, url: linkRetryDep }
        return nextResolve(specifier, context)
      },
      load(url, context, nextLoad) {
        if (dataSources.has(url))
          return { shortCircuit: true, format: 'module', source: dataSources.get(url)! }
        if (url === linkRetryEntry) {
          canonicalLoads += 1
          return { shortCircuit: true, format: 'module', source: brokenEntrySrc }
        }
        if (url.startsWith(`${linkRetryEntry}?lazy-retry=1`)) {
          retryAttempt1Loads += 1
          return { shortCircuit: true, format: 'module', source: brokenEntrySrc }
        }
        if (url.startsWith(`${linkRetryEntry}?lazy-retry=2`)) {
          retryAttempt2Loads += 1
          return { shortCircuit: true, format: 'module', source: recoveredEntrySrc }
        }
        if (url === linkRetryDep)
          return { shortCircuit: true, format: 'module', source: 'export const present = 1;' }
        return nextLoad(url, context)
      },
    })
    globalThis.Blob = LinkRetryBlob as unknown as typeof Blob
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      if (url.startsWith(`${linkRetryEntry}?lazy-retry=2`))
        return new Response(recoveredEntrySrc, { status: 200, headers: { 'content-type': 'text/javascript' } })
      if (url.startsWith(linkRetryEntry))
        return new Response(brokenEntrySrc, { status: 200, headers: { 'content-type': 'text/javascript' } })
      if (url === linkRetryDep)
        return new Response('export const present = 1;', { status: 200, headers: { 'content-type': 'text/javascript' } })
      return new Response('Not Found', { status: 404, headers: { 'content-type': 'text/html' } })
    }) as typeof fetch
    URL.createObjectURL = ((blob: Blob) => {
      blobSeq += 1
      const src = (blob as LinkRetryBlob)[blobTextSym] ?? ''
      const dataUrl = `data:text/javascript;charset=utf-8,${encodeURIComponent(`// link-retry-blob-${blobSeq}\n${src}`)}`
      dataSources.set(dataUrl, src)
      return dataUrl
    }) as typeof URL.createObjectURL
    URL.revokeObjectURL = (() => {}) as typeof URL.revokeObjectURL
    const linkLoader = runInThisContext(
      `() => import(${JSON.stringify(linkRetryEntry)})`,
      { importModuleDynamically: vmConstants.USE_MAIN_CONTEXT_DEFAULT_LOADER },
    ) as () => Promise<Component>
    try {
      const linkContainer = document.createElement('div')
      document.body.append(linkContainer)
      containers.push(linkContainer)
      const linkApp = createApp({
        render: () => h(LinkRetryViewport, {
          loader: linkLoader,
          loaderBaseUrl: linkRetryEntry,
          componentName: 'LinkRetryWidget',
        }),
      })
      linkApp.use(makeI18n('en'))
      linkApp.provide(FreshIntegrityKey, {})
      linkApp.mount(linkContainer)
      apps.push(linkApp)
      await nextTick()
      const linkHost = linkContainer.querySelector('.lazy-viewport') as HTMLElement
      ;(linkHost.querySelector('.lazy-viewport-load-btn') as HTMLButtonElement).click()
      await vi.waitFor(() => expect(linkHost.dataset.lazyState).toBe('error'))
      expect(canonicalLoads).toBe(1)
      ;(linkHost.querySelector('.lazy-viewport-retry') as HTMLButtonElement).click()
      await vi.waitFor(() => expect(retryAttempt1Loads).toBeGreaterThanOrEqual(1))
      await vi.waitFor(() => expect(linkHost.dataset.lazyState).toBe('error'))
      ;(linkHost.querySelector('.lazy-viewport-retry') as HTMLButtonElement).click()
      await vi.waitFor(() => expect(linkHost.dataset.lazyState).toBe('loaded'))
      expect(retryAttempt2Loads).toBeGreaterThanOrEqual(1)
      expect(linkHost.querySelector('.link-retry-ok')?.textContent).toBe('LinkRecovered')
    }
    finally {
      linkHooks.deregister()
      globalThis.Blob = OrigBlobCtor
      globalThis.fetch = origFetch
      URL.createObjectURL = origCreateObjectURL
      URL.revokeObjectURL = origRevokeObjectURL
      delete (globalThis as Record<string, unknown>).__testLinkRetryH__
    }
  })

  it('provideDefaultLazyIntegrityMap enables Retry on normal sites while preserving importmap hashes, user overrides, and uncertain fail-closed state', async () => {
    const nativeRegisterHooks = (nodeModule as {
      registerHooks?: (hooks: {
        resolve?: (specifier: string, context: { parentURL?: string }, nextResolve: (specifier: string, context: { parentURL?: string }) => unknown) => unknown
        load?: (url: string, context: unknown, nextLoad: (url: string, context: unknown) => unknown) => unknown
      }) => { deregister: () => void }
    }).registerHooks
    if (typeof nativeRegisterHooks !== 'function')
      return

    const origin = window.location.origin
    const defaultEntry = `${origin}/assets/default-boot-integrity-entry.js`
    const recoveredSrc = 'export default { render() { return globalThis.__testDefaultMapH__("div", { class: "default-boot-ok" }, "DefaultBootOk"); } };'
    const importMapTargetUrl = `${origin}/assets/importmap-boot-target.js`
    const importMapHash = `sha256-${createHash('sha256').update('export const ok = 1;').digest('base64')}`

    let canonicalFails = 0
    let retryFetchCalls = 0
    const dataSources = new Map<string, string>()
    const blobTextSym = Symbol('defaultBootBlobText')
    const OrigBlobCtor = globalThis.Blob
    const origFetch = globalThis.fetch
    const origCreateObjectURL = URL.createObjectURL
    const origRevokeObjectURL = URL.revokeObjectURL
    let blobSeq = 0

    class DefaultBootBlob extends OrigBlobCtor {
      [blobTextSym]: string
      constructor(parts?: BlobPart[], options?: BlobPropertyBag) {
        super(parts, options)
        this[blobTextSym] = (parts ?? []).map(p => typeof p === 'string' ? p : '').join('')
      }
    }

    ;(globalThis as Record<string, unknown>).__testDefaultMapH__ = h
    const hooks = nativeRegisterHooks({
      resolve(specifier, context, nextResolve) {
        if (specifier.startsWith(defaultEntry))
          return { shortCircuit: true, url: specifier }
        return nextResolve(specifier, context)
      },
      load(url, context, nextLoad) {
        if (dataSources.has(url))
          return { shortCircuit: true, format: 'module', source: dataSources.get(url)! }
        if (url.startsWith(defaultEntry)) {
          if (url === defaultEntry)
            canonicalFails += 1
          throw new TypeError(`Failed to fetch dynamically imported module: ${defaultEntry}`)
        }
        return nextLoad(url, context)
      },
    })

    globalThis.Blob = DefaultBootBlob as unknown as typeof Blob
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      if (url.startsWith(`${defaultEntry}?lazy-retry=`)) {
        retryFetchCalls += 1
        return new Response(recoveredSrc, { status: 200, headers: { 'content-type': 'text/javascript' } })
      }
      return new Response('Not Found', { status: 404, headers: { 'content-type': 'text/html' } })
    }) as typeof fetch
    URL.createObjectURL = ((blob: Blob) => {
      blobSeq += 1
      const src = (blob as DefaultBootBlob)[blobTextSym] ?? ''
      const dataUrl = `data:text/javascript;charset=utf-8,${encodeURIComponent(`// default-boot-${blobSeq}\n${src}`)}`
      dataSources.set(dataUrl, src)
      return dataUrl
    }) as typeof URL.createObjectURL
    URL.revokeObjectURL = (() => {}) as typeof URL.revokeObjectURL

    const importMapScript = document.createElement('script')
    importMapScript.type = 'importmap'
    importMapScript.textContent = JSON.stringify({
      integrity: {
        [importMapTargetUrl]: importMapHash,
      },
    })

    try {
      // 1) Clean document without importmap/SRI -> empty Map provided, Retry recovers without manual provide.
      const cleanSnapshot = captureDocumentImportMapState(document, origin)
      const cleanContainer = document.createElement('div')
      document.body.append(cleanContainer)
      containers.push(cleanContainer)

      const cleanLoader = runInThisContext(
        `() => import(${JSON.stringify(defaultEntry)})`,
        { importModuleDynamically: vmConstants.USE_MAIN_CONTEXT_DEFAULT_LOADER },
      ) as () => Promise<Component>

      const cleanApp = createApp({
        render: () => h(ValaxyLazyViewport, {
          loader: cleanLoader,
          loaderBaseUrl: defaultEntry,
          componentName: 'DefaultBootWidget',
        }),
      })
      cleanApp.use(makeI18n('en'))
      expect(provideDefaultLazyIntegrityMap(cleanApp, cleanSnapshot)).toBe(true)
      const providedClean = (cleanApp as unknown as { _context?: { provides?: Record<PropertyKey, unknown> } })._context?.provides?.[VALAXY_LAZY_INTEGRITY_MAP_KEY]
      expect(providedClean).toBeInstanceOf(Map)
      expect((providedClean as ReadonlyMap<string, string>).size).toBe(0)
      cleanApp.mount(cleanContainer)
      apps.push(cleanApp)
      await nextTick()

      const cleanHost = cleanContainer.querySelector('.lazy-viewport') as HTMLElement
      ;(cleanHost.querySelector('.lazy-viewport-load-btn') as HTMLButtonElement).click()
      await vi.waitFor(() => expect(cleanHost.dataset.lazyState).toBe('error'))
      expect(canonicalFails).toBe(1)
      ;(cleanHost.querySelector('.lazy-viewport-retry') as HTMLButtonElement).click()
      await vi.waitFor(() => expect(cleanHost.dataset.lazyState).toBe('loaded'))
      expect(retryFetchCalls).toBe(1)
      expect(cleanHost.querySelector('.default-boot-ok')?.textContent).toBe('DefaultBootOk')

      // 2) Document with <script type="importmap"> integrity -> preserved in Map even after script removal.
      delete (globalThis as Record<string, unknown>).__valaxyLazyImportMapSnapshots__
      document.head.append(importMapScript)
      const importMapSnapshot = captureDocumentImportMapState(document, origin)
      importMapScript.remove()

      const mapApp = createApp({ render: () => null })
      expect(provideDefaultLazyIntegrityMap(mapApp, importMapSnapshot)).toBe(true)
      const providedMap = (mapApp as unknown as { _context?: { provides?: Record<PropertyKey, unknown> } })._context?.provides?.[VALAXY_LAZY_INTEGRITY_MAP_KEY] as ReadonlyMap<string, string>
      expect(providedMap).toBeInstanceOf(Map)
      expect(providedMap.get(importMapTargetUrl)).toBe(importMapHash)

      // 3) Uncertain integrity snapshot -> fail-closed (returns false and provides nothing).
      const uncertainApp = createApp({ render: () => null })
      expect(provideDefaultLazyIntegrityMap(uncertainApp, {
        ...importMapSnapshot!,
        hasUncertainIntegrity: true,
      })).toBe(false)
      expect(provideDefaultLazyIntegrityMap(uncertainApp, null)).toBe(false)
      const uncertainProvides = (uncertainApp as unknown as { _context?: { provides?: Record<PropertyKey, unknown> } })._context?.provides
      expect(Boolean(uncertainProvides && Object.hasOwn(uncertainProvides, VALAXY_LAZY_INTEGRITY_MAP_KEY))).toBe(false)

      // 4) User setup already provided VALAXY_LAZY_INTEGRITY_MAP_KEY -> does not overwrite custom map.
      const customMap = { [`${origin}/assets/custom.js`]: 'sha256-CustomHash' }
      const customApp = createApp({ render: () => null })
      customApp.provide(VALAXY_LAZY_INTEGRITY_MAP_KEY, customMap)
      expect(provideDefaultLazyIntegrityMap(customApp, importMapSnapshot)).toBe(false)
      const preserved = (customApp as unknown as { _context?: { provides?: Record<PropertyKey, unknown> } })._context?.provides?.[VALAXY_LAZY_INTEGRITY_MAP_KEY]
      expect(preserved).toBe(customMap)
    }
    finally {
      importMapScript.remove()
      hooks.deregister()
      globalThis.Blob = OrigBlobCtor
      globalThis.fetch = origFetch
      URL.createObjectURL = origCreateObjectURL
      URL.revokeObjectURL = origRevokeObjectURL
      delete (globalThis as Record<string, unknown>).__testDefaultMapH__
    }
  })
})
