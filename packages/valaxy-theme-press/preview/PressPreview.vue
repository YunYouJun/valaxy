<script setup lang="ts">
import type { PreviewPage } from 'valaxy/preview'
import PressArticleShell from '../components/PressArticleShell.vue'

defineOptions({ inheritAttrs: false })
defineProps<{ page: PreviewPage }>()
</script>

<template>
  <div class="press-layout">
    <PressArticleShell :title="page.title">
      <template #meta>
        <div class="press-article-meta flex items-center justify-center gap-4 text-sm">
          <time v-if="page.frontmatter.date">{{ page.frontmatter.date }}</time>
          <span v-for="tag, index in page.frontmatter.tags" :key="index">#{{ tag }}</span>
        </div>
      </template>
      <div class="press-doc">
        <slot />
      </div>
    </PressArticleShell>
  </div>
</template>

<style scoped>
.press-layout :deep(.press-article-content) {
  grid-column: 3 / span 8;
}
</style>
