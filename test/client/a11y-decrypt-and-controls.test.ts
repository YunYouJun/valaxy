// @vitest-environment jsdom
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, defineComponent, h, nextTick, reactive, ref } from 'vue'
import MermaidViewer from '../../packages/valaxy-addon-mermaid/client/MermaidViewer.vue'
import PressSwitchAppearance from '../../packages/valaxy-theme-press/components/PressSwitchAppearance.vue'
import YunStratoSidebar from '../../packages/valaxy-theme-yun/components/theme/strato/YunStratoSidebar.vue'
import ValaxyDecrypt from '../../packages/valaxy/client/components/ValaxyDecrypt.vue'
import ValaxyGalleryDecrypt from '../../packages/valaxy/client/components/ValaxyGalleryDecrypt.vue'
import { useCollapseCode } from '../../packages/valaxy/client/composables/features/collapse-code'
import { preWrapperPlugin } from '../../packages/valaxy/node/plugins/markdown/plugins/markdown-it/preWrapper'
import { createMarkdownEngine } from '../../packages/valaxy/node/plugins/markdown/renderer'

const decryptSpy = vi.hoisted(() => vi.fn())
const renderDiagramSpy = vi.hoisted(() => vi.fn())
const appStoreState = vi.hoisted(() => ({ ref: null as any }))
const yunAppState = vi.hoisted(() => ({ ref: null as any }))
const frontmatterState = vi.hoisted(() => ({ ref: null as any }))
const siteConfigState = vi.hoisted(() => ({ ref: null as any }))

const messages: Record<string, string> = {
  'post.decrypt': 'DECRYPT',
  'post.decrypt_password': 'Enter password',
  'post.decrypt_error': 'Incorrect password. Please try again.',
  'sidebar.overview': 'Overview',
  'sidebar.toc': 'Table of Contents',
}

vi.mock('vue-i18n', () => ({
  useI18n: () => ({
    t: (key: string) => messages[key] ?? key,
  }),
}))

vi.mock('vue-router', () => ({
  useRoute: () => reactive({ fullPath: '/posts/test' }),
}))

vi.mock('valaxy', () => ({
  runContentUpdated: vi.fn(),
  useAppStore: () => appStoreState.ref ??= reactive({
    isDark: false,
    toggleDarkWithTransition() {
      this.isDark = !this.isDark
    },
  }),
  useDecrypt: () => ({ decrypt: decryptSpy }),
  useFrontmatter: () => frontmatterState.ref ??= ref({ codeHeightLimit: 300 }),
  useSiteConfig: () => siteConfigState.ref ??= ref({ codeHeightLimit: 300 }),
}))

vi.mock('../../packages/valaxy-theme-yun/stores', () => ({
  useYunAppStore: () => yunAppState.ref ??= reactive({
    leftSidebar: {
      isOpen: false,
      toggle() {
        this.isOpen = !this.isOpen
      },
    },
  }),
}))

vi.mock('../../packages/valaxy-addon-mermaid/client/render', () => ({
  renderDiagram: renderDiagramSpy,
}))

describe('decrypt form and control semantics', () => {
  const cleanups: (() => void)[] = []

  beforeEach(() => {
    setActivePinia(createPinia())
    if (!HTMLDialogElement.prototype.close) {
      HTMLDialogElement.prototype.close = () => {}
    }
    vi.stubGlobal('ResizeObserver', class {
      observe() {}
      unobserve() {}
      disconnect() {}
    })
    decryptSpy.mockReset()
    renderDiagramSpy.mockReset()
    if (appStoreState.ref)
      appStoreState.ref.isDark = false
    if (yunAppState.ref)
      yunAppState.ref.leftSidebar.isOpen = false
    if (frontmatterState.ref)
      frontmatterState.ref.value = { codeHeightLimit: 300 }
    if (siteConfigState.ref)
      siteConfigState.ref.value = { codeHeightLimit: 300 }
    document.body.innerHTML = ''
  })

  afterEach(() => {
    for (const fn of cleanups.splice(0))
      fn()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  function mountComponent(component: any, props: Record<string, any> = {}, slots?: Record<string, () => any>) {
    const container = document.createElement('div')
    document.body.appendChild(container)
    const app = createApp(defineComponent({
      setup: () => () => h(component, props, slots),
    }))
    app.component('ValaxyDynamicComponent', defineComponent({ setup: () => () => h('div', 'Decrypted') }))
    app.component('YunOverlay', defineComponent({ props: { show: Boolean }, setup: () => () => h('div') }))
    app.component('YunOverview', defineComponent({ setup: () => () => h('div', 'Overview Panel') }))
    app.mount(container)
    cleanups.push(() => app.unmount())
    return container
  }

  it('links label to password input and announces decryption errors in ValaxyDecrypt', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    decryptSpy.mockRejectedValueOnce(new Error('wrong password'))

    const container = mountComponent(ValaxyDecrypt, { encryptedContent: 'cipher', hint: 'Try 1234' })
    const form = container.querySelector('form.decrypt-password-container')!
    const label = form.querySelector('label')!
    const input = form.querySelector<HTMLInputElement>('input[type="password"]')!
    const submit = form.querySelector<HTMLButtonElement>('button[type="submit"]')!

    expect(label.getAttribute('for')).toBeTruthy()
    expect(input.getAttribute('id')).toBe(label.getAttribute('for'))
    expect(label.textContent?.trim()).toBe('Enter password')
    expect(submit.getAttribute('aria-label')).toBe('DECRYPT')
    expect(input.getAttribute('aria-invalid')).toBeNull()
    expect(input.getAttribute('aria-describedby')).toBeNull()

    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    await nextTick()
    await nextTick()

    const alert = form.querySelector('[role="alert"]')!
    expect(alert).not.toBeNull()
    expect(alert.textContent?.trim()).toBe('Incorrect password. Please try again.')
    expect(input.getAttribute('aria-invalid')).toBe('true')
    expect(input.getAttribute('aria-describedby')).toBe(alert.getAttribute('id'))
    expect(input.classList.contains('border-red')).toBe(true)

    input.value = 'next-try'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    await nextTick()

    expect(form.querySelector('[role="alert"]')).toBeNull()
    expect(input.getAttribute('aria-invalid')).toBeNull()
    expect(input.getAttribute('aria-describedby')).toBeNull()
    expect(errorSpy).toHaveBeenCalledTimes(1)
  })

  it('reuses ValaxyDecryptForm with label and alert error state in ValaxyGalleryDecrypt', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    decryptSpy.mockRejectedValueOnce(new Error('bad gallery password'))

    const container = mountComponent(ValaxyGalleryDecrypt, { encryptedPhotos: 'cipher-gallery' })
    const form = container.querySelector('form.decrypt-password-container')!
    const label = form.querySelector('label')!
    const input = form.querySelector<HTMLInputElement>('input[type="password"]')!
    const submit = form.querySelector<HTMLButtonElement>('button[type="submit"]')!

    expect(label.getAttribute('for')).toBeTruthy()
    expect(input.getAttribute('id')).toBe(label.getAttribute('for'))
    expect(submit.getAttribute('aria-label')).toBe('DECRYPT')

    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    await nextTick()
    await nextTick()

    const alert = form.querySelector('[role="alert"]')!
    expect(alert).not.toBeNull()
    expect(alert.textContent?.trim()).toBe('Incorrect password. Please try again.')
    expect(input.getAttribute('aria-invalid')).toBe('true')
    expect(input.getAttribute('aria-describedby')).toBe(alert.getAttribute('id'))
    expect(errorSpy).toHaveBeenCalledTimes(1)
  })

  it('exposes localized aria-label, type="button", aria-pressed, and decorative icon aria-hidden in YunStratoSidebar', async () => {
    const container = mountComponent(YunStratoSidebar, {}, {
      default: () => h('div', 'TOC Panel'),
    })
    const buttons = Array.from(container.querySelectorAll<HTMLButtonElement>('.sidebar-nav > button.sidebar-nav-item'))
    expect(buttons).toHaveLength(2)

    const [overviewBtn, tocBtn] = buttons
    expect(overviewBtn.getAttribute('type')).toBe('button')
    expect(tocBtn.getAttribute('type')).toBe('button')
    expect(overviewBtn.getAttribute('aria-label')).toBe('Overview')
    expect(tocBtn.getAttribute('aria-label')).toBe('Table of Contents')
    expect(overviewBtn.getAttribute('aria-pressed')).toBe('false')
    expect(tocBtn.getAttribute('aria-pressed')).toBe('true')
    expect(overviewBtn.querySelector('div')?.getAttribute('aria-hidden')).toBe('true')
    expect(tocBtn.querySelector('div')?.getAttribute('aria-hidden')).toBe('true')

    overviewBtn.click()
    await nextTick()

    expect(overviewBtn.getAttribute('aria-pressed')).toBe('true')
    expect(tocBtn.getAttribute('aria-pressed')).toBe('false')

    tocBtn.click()
    await nextTick()

    expect(overviewBtn.getAttribute('aria-pressed')).toBe('false')
    expect(tocBtn.getAttribute('aria-pressed')).toBe('true')
  })

  it('exposes switch role, live aria-checked, and decorative icon aria-hidden in PressSwitchAppearance', async () => {
    const container = mountComponent(PressSwitchAppearance)
    const button = container.querySelector<HTMLButtonElement>('button.switch-appearance')!

    expect(button.getAttribute('type')).toBe('button')
    expect(button.getAttribute('role')).toBe('switch')
    expect(button.getAttribute('aria-checked')).toBe('false')
    expect(button.querySelector('.icon')?.getAttribute('aria-hidden')).toBe('true')

    button.click()
    await nextTick()

    expect(button.getAttribute('aria-checked')).toBe('true')
    expect(button.querySelector('.icon')?.getAttribute('aria-hidden')).toBe('true')
  })

  it('emits accessible code-block-unfold-btn attributes and updates aria-expanded on unfold', async () => {
    const md = createMarkdownEngine({ html: true })
    md.use(preWrapperPlugin, { siteConfig: { codeHeightLimit: 300 } })
    const defaultHtml = md.render('```ts\nconst a = 1\n```')

    expect(defaultHtml).toContain('<button type="button" class="code-block-unfold-btn" aria-label="Expand code" aria-expanded="false"></button>')

    const customMd = createMarkdownEngine({ html: true })
    customMd.use(preWrapperPlugin, { codeUnfoldButtonTitle: 'Show "full" code' })
    const customHtml = customMd.render('```ts\nconst a = 1\n```')
    expect(customHtml).toContain('aria-label="Show &quot;full&quot; code"')
    expect(customHtml).toContain('aria-expanded="false"')

    const wrapperHost = document.createElement('div')
    wrapperHost.innerHTML = defaultHtml
    document.body.appendChild(wrapperHost)
    const codeBlock = wrapperHost.querySelector('div.language-ts')!
    codeBlock.classList.add('folded')
    const unfoldBtn = codeBlock.querySelector<HTMLButtonElement>('button.code-block-unfold-btn')!

    const Harness = defineComponent({
      setup() {
        useCollapseCode()
        return () => h('div')
      },
    })
    mountComponent(Harness)
    await nextTick()

    expect(unfoldBtn.getAttribute('aria-expanded')).toBe('false')
    unfoldBtn.click()
    await nextTick()

    expect(codeBlock.classList.contains('folded')).toBe(false)
    expect(codeBlock.classList.contains('max-h-300px')).toBe(false)
    expect(unfoldBtn.getAttribute('aria-expanded')).toBe('true')
  })

  it('assigns a localized aria-label to Shadow DOM Mermaid SVGs without title or aria-label', async () => {
    renderDiagramSpy.mockResolvedValueOnce({
      svg: '<svg role="img" aria-roledescription="flowchart-v2" viewBox="0 0 100 50"><rect width="100" height="50" /></svg>',
    })

    const locale = ref('en')
    const container = document.createElement('div')
    document.body.appendChild(container)
    const app = createApp(defineComponent({
      setup: () => () => h(MermaidViewer, {
        source: 'graph TD; A-->B',
        locale: locale.value,
      }),
    }))
    app.mount(container)
    cleanups.push(() => app.unmount())

    await vi.waitFor(() => {
      const host = container.querySelector('.diagram-svg')
      expect(host?.shadowRoot?.querySelector('svg')).toBeTruthy()
    })

    const svg = container.querySelector('.diagram-svg')!.shadowRoot!.querySelector('svg')!
    expect(svg.getAttribute('aria-label')).toBe('Diagram: flowchart-v2')

    locale.value = 'zh-CN'
    await nextTick()
    expect(svg.getAttribute('aria-label')).toBe('图表: flowchart-v2')
  })

  it('preserves existing title or aria-label on Shadow DOM Mermaid SVGs', async () => {
    renderDiagramSpy.mockResolvedValueOnce({
      svg: '<svg role="img" aria-roledescription="sequence" viewBox="0 0 100 50"><title>Auth sequence</title><rect width="100" height="50" /></svg>',
    })

    const container = mountComponent(MermaidViewer, {
      source: 'sequenceDiagram\nA->>B: Hi',
      locale: 'en',
    })

    await vi.waitFor(() => {
      const host = container.querySelector('.diagram-svg')
      expect(host?.shadowRoot?.querySelector('svg')).toBeTruthy()
    })

    const svg = container.querySelector('.diagram-svg')!.shadowRoot!.querySelector('svg')!
    expect(svg.getAttribute('aria-label')).toBeNull()
    expect(svg.querySelector('title')?.textContent).toBe('Auth sequence')
  })
})
