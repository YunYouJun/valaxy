<script lang="ts" setup>
import type { PageData, Post } from 'valaxy'
import { onClickHref, scrollTo, useFrontmatter, useLayout, useSidebar, useSiteConfig, useValaxyI18n } from 'valaxy'
import { computed, inject, nextTick, onMounted, onUnmounted } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { targetPadding } from '../client'
import { useThemeConfig } from '../composables'

defineProps<{
  frontmatter: Post
  data?: PageData
}>()

const siteConfig = useSiteConfig()
const themeConfig = useThemeConfig()
const frontmatter = useFrontmatter()

const { hasSidebar } = useSidebar()
const isHome = useLayout('home')
const layout = useLayout()
const hasParentMain = inject<boolean>('valaxy-has-main', false)
const isNestedMain = computed(() => isHome.value || layout.value === 'post' || hasParentMain)

const { $tO } = useValaxyI18n()
const $title = computed(() => $tO(frontmatter.value.title))

const showComment = computed(() =>
  !isHome.value
  && themeConfig.value.comment?.enable !== false
  && siteConfig.value.comment.enable
  && frontmatter.value.comment !== false,
)

const route = useRoute()
const router = useRouter()

nextTick(() => {
  if (route.hash) {
    setTimeout(() => {
      scrollTo(document.body, route.hash, {
        smooth: true,
        targetPadding,
      })
    }, 0)
  }
})

let cleanupClickHref: (() => void) | undefined

onMounted(() => {
  cleanupClickHref = onClickHref(router)
})

onUnmounted(() => {
  cleanupClickHref?.()
  cleanupClickHref = undefined
})
</script>

<template>
  <component
    :is="isNestedMain ? 'div' : 'main'"
    :id="isNestedMain ? undefined : 'valaxy-main-content'"
    :tabindex="isNestedMain ? undefined : -1"
    class="press-main flex" :class="{
      'has-sidebar': hasSidebar && layout !== 'post',
      'press-api-document': frontmatter.api === true,
    }"
  >
    <div
      w="full" flex="~" :class="{
        'px-6 md:pl-12': hasSidebar,
        'has-aside': !isHome && frontmatter.aside !== false,
      }" p="t-4"
      class="relative"
    >
      <div class="container" flex="~ grow" justify="between">
        <slot name="main">
          <div class="press-doc content" w="full" :class="{ 'm-auto': !hasSidebar, 'no-aside': frontmatter.aside === false }" flex="~ col grow" p="lt-md:0">
            <slot name="main-header" />
            <slot name="main-header-after" />

            <slot name="main-content">
              <slot name="main-content-before" />

              <ValaxyMd class="mx-auto w-full max-w-4xl" :frontmatter="frontmatter">
                <div v-if="hasSidebar && !isHome && $title && frontmatter.pageTitle !== false" class="press-doc-header flex items-center justify-between flex-wrap gap-3">
                  <div :class="frontmatter.experimental === true ? 'experimental-title' : 'contents'">
                    <h1 :id="$title" tabindex="-1" class="!mt-0">
                      {{ $title }}
                      <a class="header-anchor" :href="`#${$title}`" aria-hidden="true" />
                    </h1>
                    <PressExperimentalBadge v-if="frontmatter.experimental === true" />
                  </div>
                  <PressPostActions />
                </div>
                <slot name="main-content-md" />
                <slot />
              </ValaxyMd>
              <slot name="main-content-after" />
              <PressDocFooter v-if="!isHome" class="pb-8 max-w-4xl" w="full" m="auto" />
            </slot>

            <slot v-if="showComment" name="comment">
              <PressComment v-if="layout == null || layout === 'default'" :key="route.path" />
            </slot>
          </div>

          <slot name="main-nav-before" />

          <slot name="main-nav" />

          <slot name="main-nav-after" />

          <slot name="footer" />
        </slot>

        <slot name="aside">
          <PressAside v-if="!isHome && frontmatter.aside !== false" />
        </slot>
      </div>
    </div>
  </component>
</template>

<style lang="scss" scoped>
@use 'valaxy/client/styles/mixins/index.scss' as *;

@media (width >= 960px) {
  .press-main {
    &.has-sidebar {
      padding-left: var(--va-sidebar-width);
    }
  }
}

@include screen('xl') {
  .content{
    // 8px scrollbar width
    max-width: calc(100vw - 2 * var(--va-sidebar-width) - 2.5rem);

    &.no-aside {
      max-width: calc(100vw - var(--va-sidebar-width));
    }
  }
}

.experimental-title {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.25rem 0.625rem;
}

@media (width < 480px) {
  .press-doc .experimental-title h1 {
    font-size: clamp(1.5rem, 6.5vw, 1.875rem);
  }

  .experimental-title {
    column-gap: 0.5rem;
  }

  .experimental-title .header-anchor {
    position: absolute;
    inset-inline-end: 100%;
    margin: 0;
  }

  .experimental-title .experimental {
    font-size: 0.75rem;
  }
}
</style>
