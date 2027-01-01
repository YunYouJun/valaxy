<script setup lang="ts">
import type { PreviewPage } from 'valaxy/preview'
import type { PreviewDraft } from 'valaxy/preview/protocol'
import type { Component } from 'vue'
import type { PreviewRegistry } from './definePreview'
import { createDraftRenderer } from 'valaxy/preview'
import { nextTick, onBeforeUnmount, shallowRef } from 'vue'
import { checkImages, enhanceArticle } from './enhance'

const props = defineProps<{
  shell: Component
  theme: object
  images: string[]
  registry: PreviewRegistry
}>()

const images = new Set(props.images)
const blocks = __PREVIEW_BLOCKS__
let renderDraft: ReturnType<typeof createDraftRenderer>
let language: string
const page = shallowRef<PreviewPage>()
const article = shallowRef<HTMLElement>()
const diagnostics = shallowRef<string[]>([])
const slots = shallowRef<{ node: PreviewPage['components'][number], target: Element }[]>([])
let revision = 0
let loading: AbortController | undefined

onBeforeUnmount(() => loading?.abort())

function clear() {
  loading?.abort()
  revision++
  slots.value = []
  diagnostics.value = []
  page.value = undefined
  document.title = 'Valaxy Preview'
}

async function render({ source, path = `${__PREVIEW_MANIFEST__.base}posts/draft`, media }: PreviewDraft) {
  // Bundled WKWebView resources may have an opaque URL scheme. Use a
  // synthetic origin for path resolution only. Images still use local paths.
  const origin = location.protocol === 'valaxy-preview:' ? 'https://preview.invalid' : location.origin
  const url = new URL(path, origin)
  if (url.origin !== origin)
    throw new Error('Expected a local publish path')
  const lang = document.documentElement.lang.toLowerCase()
  if (lang !== language) {
    language = lang
    renderDraft = createDraftRenderer(images, props.registry, {
      ...__PREVIEW_MARKDOWN__,
      blocks: blocks[lang] ?? blocks[lang.split('-')[0]],
    })
  }
  const next = renderDraft(source, url, media)
  loading?.abort()
  loading = new AbortController()
  const current = ++revision
  slots.value = []
  page.value = next
  diagnostics.value = next.diagnostics
  document.title = next.title
  await nextTick()
  if (revision !== current || !article.value)
    return []

  const root = article.value
  slots.value = Array.from(root.querySelectorAll('[data-preview-component]'), target => ({
    target,
    node: next.components[Number(target.getAttribute('data-preview-component'))],
  }))
  const [notes, imageNotes] = await Promise.all([enhanceArticle(root), checkImages(root, loading.signal)])
  if (revision !== current)
    return []
  if (notes.length || imageNotes.length)
    diagnostics.value = [...diagnostics.value, ...notes, ...imageNotes]
  return diagnostics.value
}

type Header = PreviewPage['headers'][number]
function outline(headers: Header[]): Header[] {
  return headers.flatMap(header => [header, ...outline(header.children || [])])
}

// Scrolling within the draft must never write the heading or footnote to the URL.
function follow(event: MouseEvent) {
  const href = (event.target as Element).closest('a')?.getAttribute('href')
  if (!href)
    return
  event.preventDefault()
  if (event.type !== 'click' || !href.startsWith('#'))
    return
  let id = href.slice(1)
  try {
    id = decodeURIComponent(id)
  }
  catch {
    // A malformed percent escape can still be part of a literal ID.
  }
  document.getElementById(id)?.scrollIntoView()
}

defineExpose({ render, clear, diagnostics })
</script>

<template>
  <!-- eslint-disable-next-line vue-a11y/click-events-have-key-events -- delegates clicks from rendered markdown links -->
  <div v-if="page" class="valaxy-preview" @click="follow" @auxclick="follow">
    <component :is="shell" :theme="theme" :page="page">
      <article :key="revision" ref="article" class="markdown-body" v-html="page.html" />
      <Teleport v-for="({ node, target }, i) in slots" :key="i" :to="target">
        <component :is="registry[node.name].component" v-bind="node.props">
          {{ node.content }}
        </component>
      </Teleport>
    </component>
    <nav v-if="page.frontmatter.aside !== false && page.headers.length" aria-label="Outline">
      <a v-for="header in outline(page.headers)" :key="header.slug" :href="header.link" class="block" :style="{ paddingInlineStart: `${header.level - 2}em` }">
        {{ header.title }}
      </a>
    </nav>
    <ul v-if="diagnostics.length" role="status">
      <li v-for="message, i in diagnostics" :key="i">
        {{ message }}
      </li>
    </ul>
  </div>
</template>

<style>
.valaxy-preview {
  max-width: 72rem;
  margin: 0 auto;
  padding-block: 1.5rem;
  overflow-wrap: anywhere;
}

.valaxy-preview > :is(nav, ul) {
  max-width: 46rem;
  margin: 1.5rem auto;
  padding: 0.75rem 1.5rem;
  line-height: 1.8;
  font-size: 0.9rem;
  border-left: 2px solid var(--va-c-primary);
}

.valaxy-preview [role="status"] {
  color: var(--va-c-text-2);
}

.valaxy-preview pre {
  overflow-x: auto;
}
</style>
