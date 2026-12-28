<script setup lang="ts">
import type { PreviewPage } from 'valaxy/preview'
import type { ThemeConfig } from '../types'
import YunArticleShell from '../client/YunArticleShell.vue'

defineProps<{
  theme: Pick<ThemeConfig, 'types' | 'prose'>
  page: PreviewPage
}>()
</script>

<template>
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
    <slot />
  </YunArticleShell>
</template>
