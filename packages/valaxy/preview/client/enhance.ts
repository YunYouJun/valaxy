/** Resolve against the actual image requests. The public file inventory can be stale. */
export async function checkImages(root: HTMLElement, signal: AbortSignal) {
  const images = Array.from(root.querySelectorAll<HTMLImageElement>('img[src]'))
  const pending = new Set(images.filter(image => !image.complete))
  if (pending.size) {
    await new Promise<void>((resolve) => {
      // Leave time for the host to process the result even if an asset stalls.
      const timer = setTimeout(finish, 2500)
      function finish() {
        clearTimeout(timer)
        root.removeEventListener('load', settled, true)
        root.removeEventListener('error', settled, true)
        signal.removeEventListener('abort', finish)
        resolve()
      }
      function settled(event: Event) {
        if (event.target instanceof HTMLImageElement && pending.delete(event.target) && !pending.size)
          finish()
      }
      root.addEventListener('load', settled, true)
      root.addEventListener('error', settled, true)
      signal.addEventListener('abort', finish, { once: true })
    })
  }
  const notes = new Set<string>()
  for (const image of images) {
    if (!image.complete)
      notes.add('Image loading timed out')
    else if (!image.naturalWidth)
      notes.add(image.src.startsWith('data:') ? 'Invalid local image' : `Missing image file: ${image.getAttribute('src')}`)
  }
  return [...notes]
}

/** Upgrade only the DOM belonging to this revision. Removed articles cannot be reattached. */
export async function enhanceArticle(root: HTMLElement) {
  const notes = new Set<string>()
  const math = root.querySelectorAll<HTMLElement>('.preview-math')
  const blocks = root.querySelectorAll<HTMLElement>('pre > code[class^="language-"]')
  if (math.length) {
    try {
      const [{ default: katex }] = await Promise.all([import('katex'), import('katex/dist/katex.min.css')])
      if (Array.from(math).some(node => /\\(?:ce|pu)\b/.test(node.textContent ?? '')))
        await import('katex/contrib/mhchem')
      for (const node of math) {
        if (!root.isConnected)
          break
        const source = node.textContent ?? ''
        try {
          katex.render(source, node, { displayMode: node.localName === 'div', trust: false, maxExpand: 500, maxSize: 20, throwOnError: true })
        }
        catch {
          node.textContent = source
          notes.add('Invalid or unsupported formula')
        }
      }
    }
    catch {
      notes.add('Unable to load KaTeX')
    }
  }
  if (blocks.length && root.isConnected) {
    try {
      const { highlight } = await import('./highlight')
      for (const node of blocks) {
        if (!root.isConnected)
          break
        const language = node.className.slice('language-'.length)
        if (!await highlight(node, language))
          notes.add(`Unsupported code language: ${language}`)
      }
    }
    catch {
      notes.add('Unable to highlight this code block')
    }
  }
  return [...notes]
}
