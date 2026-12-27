import type { previewLanguages } from 'valaxy/preview/protocol'
import { createHighlighterCore } from 'shiki/core'
import { createJavaScriptRegexEngine } from 'shiki/engine/javascript'

let highlighter: ReturnType<typeof createHighlighterCore> | undefined

function loadHighlighter() {
  return highlighter ??= createHighlighterCore({
    engine: createJavaScriptRegexEngine(),
    themes: [import('shiki/themes/github-light.mjs'), import('shiki/themes/github-dark.mjs')],
  }).catch((error) => {
    highlighter = undefined
    throw error
  })
}

const grammars = {
  javascript: () => import('shiki/langs/javascript.mjs'),
  typescript: () => import('shiki/langs/typescript.mjs'),
  json: () => import('shiki/langs/json.mjs'),
  html: () => import('shiki/langs/html.mjs'),
  css: () => import('shiki/langs/css.mjs'),
  python: () => import('shiki/langs/python.mjs'),
} satisfies Record<typeof previewLanguages[number], () => Promise<unknown>>
const aliases = new Map([['ts', 'typescript'], ['js', 'javascript'], ['py', 'python']])

export async function highlight(code: HTMLElement, language: string) {
  if (['txt', 'text', 'plain'].includes(language))
    return true
  const lang = aliases.get(language) ?? language
  if (!Object.hasOwn(grammars, lang))
    return false
  const shiki = await loadHighlighter()
  if (!shiki.getLoadedLanguages().includes(lang))
    await shiki.loadLanguage(grammars[lang as keyof typeof grammars]())
  if (!code.isConnected)
    return true
  const { tokens } = shiki.codeToTokens(code.textContent ?? '', {
    lang,
    themes: { light: 'github-light', dark: 'github-dark' },
    defaultColor: false,
  })
  const content = document.createDocumentFragment()
  for (const [index, line] of tokens.entries()) {
    if (index)
      content.append('\n')
    for (const token of line) {
      const span = document.createElement('span')
      span.textContent = token.content
      for (const key of ['--shiki-dark', '--shiki-light']) {
        const color = token.htmlStyle?.[key]
        if (color)
          span.style.setProperty(key, color)
      }
      content.append(span)
    }
  }
  code.parentElement!.classList.add('vp-code', 'shiki')
  code.replaceChildren(content)
  return true
}
