<script lang="ts" setup>
import type { PageData, Post } from 'valaxy'
import { onClickHref, scrollTo, usePostTitle, useSiteConfig } from 'valaxy'
import { computed, onMounted, onUnmounted } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import YunArticleShell from '../client/YunArticleShell.vue'
import { useThemeConfig } from '../composables'

const props = defineProps<{
  frontmatter: Post
  data?: PageData
}>()

const siteConfig = useSiteConfig()
const themeConfig = useThemeConfig()

const title = usePostTitle(computed(() => props.frontmatter))

const route = useRoute()
const router = useRouter()

let cleanupClickHref: (() => void) | undefined

onMounted(() => {
  cleanupClickHref = onClickHref(router)
  if (route.hash) {
    setTimeout(() => {
      scrollTo(document.body, route.hash, {
        smooth: true,
      })
    }, 0)
  }
})

onUnmounted(() => {
  cleanupClickHref?.()
  cleanupClickHref = undefined
})
</script>

<template>
  <YunArticleShell :frontmatter="frontmatter" :title="title" :theme="themeConfig">
    <template v-if="$slots.main" #main>
      <slot name="main" />
    </template>
    <template #actions>
      <div class="yun-reading-actions">
        <div data-yun-author-note-actions />
        <YunPostActions />
      </div>
    </template>
    <template v-if="$slots['main-header']" #main-header>
      <slot name="main-header" />
    </template>
    <template #main-header-after>
      <slot name="main-header-after" />
    </template>
    <template #default>
      <slot name="main-content-before" />

      <slot name="main-content">
        <ValaxyMd :frontmatter="frontmatter">
          <YunAiExcerpt v-if="frontmatter.excerpt_type === 'ai' && frontmatter.excerpt" />
          <ClientOnly>
            <YunMdTimeWarning />
          </ClientOnly>

          <slot />
          <slot name="main-content-md" />
        </ValaxyMd>
      </slot>

      <slot name="main-content-after" />
    </template>
    <template #footer>
      <slot name="main-nav-before" />

      <slot name="main-nav">
        <YunPostNav v-if="frontmatter.nav !== false" />
      </slot>

      <slot name="main-nav-after" />

      <slot v-if="siteConfig.comment.enable && frontmatter.comment !== false" name="comment">
        <YunComment :class="frontmatter.nav === false ? 'mt-4' : 0" />
      </slot>

      <YunAdBoard class="yun-main-ad-board mt-4 lg:hidden" />

      <slot name="main-footer-before" />
      <slot name="main-footer-after" />
    </template>
  </YunArticleShell>
</template>

<style>
.yun-reading-actions {
  position: absolute;
  inset-block-start: 0.75rem;
  inset-inline-end: 0.75rem;
  z-index: 1;
  display: flex;
  align-items: center;
  gap: 0.125rem;
}
</style>
