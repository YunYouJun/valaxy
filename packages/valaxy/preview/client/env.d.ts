declare const __PREVIEW_MANIFEST__: import('valaxy/preview/protocol').PreviewManifest
declare const __PREVIEW_THEME__: object
declare const __PREVIEW_MARKDOWN__: import('valaxy/preview').PreviewMarkdownOptions
declare const __PREVIEW_BLOCKS__: Record<string, import('valaxy/preview').PreviewMarkdownOptions['blocks']>
declare const __PREVIEW_IMAGES__: string[]
declare const __PREVIEW_ORIGINS__: string[]

declare module 'virtual:valaxy-preview-components' {
  const registry: import('./definePreview').PreviewRegistry
  export default registry
}

declare module '#preview-theme' {
  const theme: import('vue').Component
  export default theme
}
