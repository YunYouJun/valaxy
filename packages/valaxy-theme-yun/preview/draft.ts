import { createPreviewRenderer } from 'valaxy/preview'

function list(value: unknown) {
  if (typeof value === 'string')
    return [value]
  return Array.isArray(value) && value.every(v => typeof v === 'string') ? value : undefined
}

function titleColor(value: unknown) {
  if (typeof value !== 'string' || !/^(?:#[\da-f]{3,8}|[a-z]+)$/i.test(value))
    return
  const style = document.createElement('span').style
  style.color = value
  return style.color ? value : undefined
}

/** Only display data crosses into the article shell. Never forward arbitrary props. */
export function createYunDraftRenderer(images: ReadonlySet<string>) {
  const render = createPreviewRenderer(images)
  return (source: string, article: URL) => {
    const { fields, diagnostics, ...page } = render(source, article)
    const { prose, type, color, date, aside } = fields
    const display = {
      prose: prose === 'technical' || prose === 'editorial' || prose === 'yun' ? prose : undefined,
      type: typeof type === 'string' ? type : undefined,
      color: titleColor(color),
      date: typeof date === 'string' ? date : undefined,
      aside: typeof aside === 'boolean' ? aside : undefined,
      categories: list(fields.categories),
      tags: list(fields.tags),
    } as const
    for (const key of Object.keys(fields)) {
      if (key === 'title')
        continue
      if (!Object.hasOwn(display, key))
        diagnostics.push(`Unsupported frontmatter: ${key}`)
      else if (display[key as keyof typeof display] === undefined)
        diagnostics.push(`Invalid frontmatter: ${key}`)
    }
    const frontmatter = { ...display, categories: display.categories ?? [], tags: display.tags ?? [] }
    return { ...page, frontmatter, diagnostics }
  }
}
