<script setup lang="ts">
import type { ThemeConfig } from '../types'
import { computed, shallowRef } from 'vue'
import YunArticleShell from '../client/YunArticleShell.vue'
import { createYunDraftRenderer } from './draft'

const props = defineProps<{
  theme: Pick<ThemeConfig, 'types' | 'prose'>
  images: string[]
}>()

const renderDraft = createYunDraftRenderer(new Set(props.images))
type Draft = ReturnType<typeof renderDraft>
type Header = Draft['headers'][number]
const page = shallowRef<Draft>()
const missing = shallowRef<string[]>([])
const diagnostics = computed(() => [...page.value?.diagnostics || [], ...missing.value])

function render(source: string, path: string) {
  const article = new URL(path, location.origin)
  if (article.origin !== location.origin)
    throw new Error('Expected a local publish path')
  const next = renderDraft(source, article)
  missing.value = []
  page.value = next
  document.title = next.title
}

function imageError(event: Event) {
  if (event.target instanceof HTMLImageElement)
    missing.value = [...missing.value, `Missing image: ${event.target.src}`]
}

function outline(headers: Header[]): Header[] {
  return headers.flatMap(header => [header, ...outline(header.children || [])])
}

// Keep the host URL unchanged, including when following footnotes and headings.
function follow(event: MouseEvent) {
  const href = (event.target as Element).closest('a')?.getAttribute('href')
  if (!href)
    return
  event.preventDefault()
  if (!href.startsWith('#'))
    return

  // Authored links are URL-encoded, while generated TOC links use literal IDs.
  let id = href.slice(1)
  try {
    id = decodeURIComponent(id)
  }
  catch {
    // A malformed percent escape can still be part of a literal ID.
  }
  document.getElementById(id)?.scrollIntoView()
}

defineExpose({ render, diagnostics })
</script>

<template>
  <div v-if="page" @click="follow">
    <YunArticleShell :theme="theme" :frontmatter="page.frontmatter" :title="page.title">
      <template #main-header-after>
        <div v-if="page.frontmatter.date" class="post-meta text-sm">
          <time class="op-80">{{ page.frontmatter.date }}</time>
        </div>
        <div class="inline-flex gap-2 mt-2">
          <span v-if="page.frontmatter.categories.length" class="yun-post-badge post-category inline-flex-center text-xs" px-2 h="7" border rounded-full>
            {{ page.frontmatter.categories.join(' / ') }}
          </span>
          <span v-for="tag, i in page.frontmatter.tags" :key="i" class="yun-post-badge post-tag inline-flex-center text-xs" px-2 h="7" border rounded-full>
            {{ tag }}
          </span>
        </div>
      </template>
      <article class="markdown-body" @error.capture="imageError" v-html="page.html" />
    </YunArticleShell>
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
