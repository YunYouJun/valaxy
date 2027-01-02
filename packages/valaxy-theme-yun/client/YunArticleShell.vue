<script setup lang="ts">
import type { Post } from 'valaxy'
import type { ThemeConfig } from '../types'
import { computed, inject } from 'vue'
import { resolvePostType } from '../utils/postType'

const props = defineProps<{
  frontmatter: Post
  title: string
  theme: Pick<ThemeConfig, 'types' | 'prose'>
}>()

const hasParentMain = inject<boolean>('valaxy-has-main', false)
const postType = computed(() => resolvePostType(props.theme.types, props.frontmatter.type))
const prosePreset = computed(() => props.frontmatter.prose || props.theme.prose)
</script>

<template>
  <component
    :is="hasParentMain ? 'div' : 'main'"
    :id="hasParentMain ? undefined : 'valaxy-main-content'"
    :tabindex="hasParentMain ? undefined : -1"
    class="yun-main lt-md:w-full" flex="~ center"
  >
    <slot name="main">
      <div
        class="content w-full md:w-3xl lg:w-2xl xl:w-2xl 2xl:w-4xl"
        :class="{
          'no-aside': frontmatter.aside === false,
        }"
        flex="~ col grow"
        p="lt-md:0"
      >
        <YunCard
          :cover="frontmatter.cover" :cover-component="frontmatter.coverComponent" :cover-props="frontmatter.coverProps"
          class="yun-main-card"
          :class="{ 'is-draft': frontmatter.draft, 'has-post-status': Boolean(frontmatter.draft || frontmatter.hide || frontmatter.top) }"
          :data-yun-prose="prosePreset && prosePreset !== 'yun' ? prosePreset : undefined"
          m="0" :style="postType?.color ? { '--card-c-primary': postType.color } : undefined"
        >
          <slot name="actions" />
          <div class="mt-8 mb-4">
            <slot name="main-header">
              <YunPageHeader
                :title="title"
                :icon="frontmatter.icon || postType?.icon"
                :color="frontmatter.color || postType?.color"
                :cover="frontmatter.cover"
                :page-title-class="frontmatter.pageTitleClass"
              />
            </slot>
          </div>

          <slot name="main-header-after" />

          <div p="x-4 b-8" class="sm:px-6 md:px-10 lg:px-12 2xl:px-16" w="full">
            <slot />
          </div>
        </YunCard>

        <slot name="footer" />
      </div>
    </slot>
  </component>
</template>

<style lang="scss">
@use 'valaxy/client/styles/mixins/index.scss' as *;

@include screen('xl') {
  .content{
    // 8px scrollbar width
    // max-width: calc(100vw - 2 * var(--va-sidebar-width) - 1rem - 8px);

    &.no-aside {
      max-width: calc(100vw - var(--va-sidebar-width));
    }
  }
}

@media (width < 768px) {
  .yun-main > .content > .yun-card:first-child {
    border-inline: 0;
    border-radius: 0;
  }

  .yun-layout-wrapper-content:is(.has-local-outline, .has-local-menu) .yun-main > .content > .yun-card:first-child {
    border-top: 0;
  }

  .yun-main > .content > :is(.yun-comment, .yun-main-ad-board) {
    width: auto;
    margin-inline: 0.75rem;
  }
}

@media (width >= 1024px) {
  .yun-main > .content > .yun-main-ad-board {
    display: none;
  }
}
</style>
