<script lang="ts" setup>
import type { Post } from 'valaxy'
import { usePostCollections, useValaxyI18n } from 'valaxy'
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { usePostProperty, useThemeConfig } from '../composables'
import { normalizeTransitionPath, resolveCategoryPath } from '../utils'

const props = defineProps<{
  post: Post
}>()

const themeConfig = useThemeConfig()
const { t } = useI18n()
const { $tO } = useValaxyI18n()
const hasCover = computed(() => Boolean(props.post.cover || props.post.coverComponent))

const { icon, styles, color } = usePostProperty(props.post.type)

const postCollections = usePostCollections(computed(() => props.post.path || ''))

const statusCount = computed(() =>
  Number(Boolean(props.post.draft)) + Number(Boolean(props.post.hide)) + Number(Boolean(props.post.top)),
)
const cardStyle = computed(() => {
  const result: Record<string, string | number> = {}
  if (styles.value && typeof styles.value === 'object' && !Array.isArray(styles.value))
    Object.assign(result, styles.value)
  if (statusCount.value > 0)
    result['--yun-post-status-count'] = statusCount.value
  return Object.keys(result).length ? result : undefined
})

const hasCategories = computed(() => Boolean(resolveCategoryPath(props.post.categories)))
const hasTags = computed(() => Boolean(props.post.tags?.length))
const hasActions = computed(() => hasCategories.value || postCollections.value.length > 0 || hasTags.value)

const gradientClasses = ref('bg-gradient-to-r gradient-text from-$va-c-primary to-$va-c-primary-lighter dark:from-$va-c-link dark:to-$va-c-primary-lighter')
const postTitleClass = computed(() => {
  if (color.value) {
    return ''
  }
  return props.post.postTitleClass ?? themeConfig.value.postCard?.titleClass ?? gradientClasses.value
})
</script>

<template>
  <div class="post-card-link flex-center w-full">
    <YunCard
      class="post-card-wrapper w-full"
      mx="4"
      :class="[hasCover ? 'post-card-image' : 'post-card', { 'is-draft': post.draft, 'has-post-status': statusCount > 0 }]"
      overflow="hidden" v-bind="cardStyle ? { style: cardStyle } : {}"
    >
      <!-- Overlay link covers the entire card -->
      <AppLink class="post-card-overlay" :to="post.path || ''" :aria-label="$tO(post.title)" tabindex="0" />

      <div class="flex flex-1 of-hidden justify-start items-start post-card-info" w="full">
        <YunCover
          v-if="hasCover" :src="post.cover" :alt="t('post.cover')"
          :component="post.coverComponent" :component-props="post.coverProps" context="card"
          class="post-card-cover cover md:shadow"
        />

        <div class="post-card-body flex flex-col items-center relative" :class="hasCover && 'post-card-body-with-cover'" w="full">
          <AppLink class="post-title-link" :to="post.path || ''" m="t-3" :class="postTitleClass" tabindex="-1">
            <div class="post-card-title flex-center title text-2xl" text="center" font="serif semibold">
              <div v-if="post.type" class="inline-flex" m="r-1" :class="icon" />
              <span :data-yun-vt-post-path="normalizeTransitionPath(post.path)">{{ $tO(post.title) }}</span>
            </div>
          </AppLink>

          <YunPostMeta :frontmatter="post" in-card />

          <div class="post-card-excerpt" flex="~ grow col" w="full" justify="center" items="center">
            <div v-if="post.excerpt_type === 'text'" py="1" />
            <template v-if="post.excerpt">
              <div
                v-if="post.excerpt_type === 'html'"
                class="post-card-excerpt-content markdown-body" text="left" w="full" p="x-6 y-2"
              >
                <ValaxyDynamicComponent :template-str="post.excerpt" />
              </div>
              <div
                v-else
                class="post-card-excerpt-content markdown-body" text="left" w="full" p="x-6 y-2"
                v-html="post.excerpt"
              />
            </template>
            <div v-else m="b-5" />
          </div>

          <YunExcerptBottomGradient v-if="post.excerpt && themeConfig.postCard?.excerptGradient !== false" />

          <a
            v-if="post.url" :href="post.url" class="post-link-btn shadow hover:shadow-md" rounded target="_blank"
            rel="noopener noreferrer"
            m="b-4"
          >
            {{ t('post.view_link') }}
          </a>
        </div>
      </div>

      <div v-if="hasActions" w="full" class="yun-card-actions flex items-center justify-between" p="x-4 y-2" text="sm">
        <div class="post-categories inline-flex gap-2" flex="wrap 1" items="center">
          <YunPostCategories :categories="post.categories" />
          <YunPostCollectionBadge v-if="postCollections.length" :collections="postCollections" />
        </div>

        <YunPostTags v-if="hasTags" m="l-2" :tags="post.tags" />
      </div>
    </YunCard>
  </div>
</template>

<style lang="scss">
.post-card-body {
  gap: 0.15rem;
}

.post-card-link {
  // max-w-$yun-post-card-max-width
  max-width: calc(var(--yun-post-card-max-width) + 2rem);
}

// Overlay link covers the entire card as the click target
// Sits above normal content but below interactive elements
.post-card-overlay {
  position: absolute;
  inset: 0;
  z-index: 1;

  &:focus-visible {
    outline: 2px solid var(--yun-focus-color);
    outline-offset: -3px;
    border-radius: var(--va-card-border-radius, 0.5rem);
  }
}

// Component covers own their interactions; the rest of the card remains a link.
.post-card-cover .valaxy-cover-content {
  z-index: 2;
}

// Interactive elements float above the overlay while empty action-bar space
// remains part of the card's main click target.
.post-title-link,
.yun-card-actions a,
.post-link-btn {
  position: relative;
  z-index: 2;
}

.post-card-excerpt-content {
  font-size: 0.875rem;
  line-height: var(--yun-post-excerpt-line-height, 1.7);
  color: var(--yun-post-excerpt-color, inherit);
  opacity: var(--yun-post-excerpt-opacity, 0.9);
}
</style>
