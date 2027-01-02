<script lang="ts" setup>
import { defineWebPage, useSchemaOrg } from '@unhead/schema-org/vue'
import { useFrontmatter, usePostTitle, useSiteStore, useValaxyI18n } from 'valaxy'
import { computed, nextTick } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import { useThemeConfig, useYunTags } from '../composables'

useSchemaOrg([
  defineWebPage({
    '@type': 'CollectionPage',
  }),
])

const route = useRoute()
const router = useRouter()

const themeConfig = useThemeConfig()

const { t } = useI18n()
const { $tTag } = useValaxyI18n()
const frontmatter = useFrontmatter()
const { tags, getTagStyle } = useYunTags({
  primary: themeConfig.value.colors.primary,
})

const curTag = computed(() => route.query.tag as string || '')
const site = useSiteStore()

const posts = computed(() => {
  const list = site.postList.filter((post) => {
    if (post.tags) {
      if (typeof post.tags === 'string')
        return post.tags === curTag.value
      else
        return post.tags.includes(curTag.value)
    }
    return false
  })
  return list
})

async function displayTag(tag: string) {
  await router.push({
    query: {
      tag,
    },
  })
  await nextTick()

  let postCollapseEl = document.querySelector<HTMLElement>('.post-collapse-container')
  if (!postCollapseEl) {
    await nextTick()
    postCollapseEl = document.querySelector<HTMLElement>('.post-collapse-container')
  }
  if (!postCollapseEl)
    return

  const rect = postCollapseEl.getBoundingClientRect()
  const isVisible = rect.top >= 0 && rect.top < window.innerHeight && rect.bottom > 0
  if (!isVisible) {
    const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    postCollapseEl.scrollIntoView({
      behavior: reducedMotion ? 'auto' : 'smooth',
      block: 'start',
    })
  }
}

const title = usePostTitle(frontmatter)

const tagArr = computed(() => [...tags.value].sort())

// use flex to fix `overflow-wrap: break-words;` not working in Safari
</script>

<template>
  <YunLayoutWrapper outline-nav>
    <YunLayoutLeft />

    <RouterView v-slot="{ Component }">
      <component :is="Component">
        <template #main-header>
          <YunPageHeader
            :title="title || t('menu.tags')"
            :icon="frontmatter.icon || 'i-ri-tag-line'"
            :color="frontmatter.color"
            :page-title-class="frontmatter.pageTitleClass"
          />
        </template>
        <template #main-content>
          <Transition
            enter-active-class="animate-fade-in animate-duration-400"
            appear
          >
            <div class="yun-text-light" text="center" p="2">
              {{ t('counter.tags', tagArr.length) }}
            </div>
          </Transition>

          <div class="justify-center items-end" flex="~ wrap" gap="1">
            <YunLayoutPostTag
              v-for="([key, tag], i) in tagArr"
              :key="key"
              :i="i"
              :title="key"
              :count="tag.count"
              :style="getTagStyle(tag.count)"
              :aria-pressed="curTag === key.toString()"
              @click="displayTag(key.toString())"
            />
          </div>

          <RouterView />
        </template>

        <template #main-nav-before>
          <ClientOnly>
            <YunCard v-if="curTag" class="post-collapse-container" m="t-4" w="full">
              <YunPageHeader :title="$tTag(curTag)" icon="i-ri-hashtag" :level="2" />
              <YunPostCollapse w="full" m="b-4" p="x-20 lt-sm:x-5" :posts="posts" />
            </YunCard>
          </ClientOnly>
        </template>
      </component>
    </RouterView>

    <YunLayoutRight :floating-trigger="false" />
  </YunLayoutWrapper>
</template>

<style scoped>
.post-collapse-container {
  scroll-margin-top: calc(var(--yun-margin-top, 68px) + 1rem);
}
</style>
