import { defineSiteConfig } from 'valaxy'

export default defineSiteConfig({
  title: 'Yun preview fixture',
  url: 'https://example.org/blog/',
  lang: 'en',
  frontmatter: { color: '#254862' },
  search: { enable: false, provider: 'local' },
  comment: { enable: true },
})
