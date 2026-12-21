<script lang="ts" setup>
import { useFrontmatter, useRuntimeConfig, useSiteConfig } from 'valaxy'
import { computed, defineAsyncComponent, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useThemeConfig } from '../composables'

const AsyncPressWaline = defineAsyncComponent(() => import('./PressWaline.vue'))
const AsyncPressTwikoo = defineAsyncComponent(() => import('./PressTwikoo.vue'))

const siteConfig = useSiteConfig()
const themeConfig = useThemeConfig()
const frontmatter = useFrontmatter()
const runtimeConfig = useRuntimeConfig()
const { t } = useI18n()

const commentProvider = computed(() => {
  const addons = runtimeConfig.value.addons || {}
  if (addons['valaxy-addon-waline'])
    return 'waline'
  if (addons['valaxy-addon-twikoo'])
    return 'twikoo'
  return ''
})

const commentEnabled = computed(() =>
  themeConfig.value.comment?.enable !== false
  && siteConfig.value.comment.enable
  && frontmatter.value.comment !== false
  && Boolean(commentProvider.value),
)

const shouldLazyMount = computed(() => {
  if (typeof frontmatter.value.lazyComment === 'boolean')
    return frontmatter.value.lazyComment
  return siteConfig.value.comment?.lazy === true
})

const hostRef = ref<HTMLElement>()
const isActivated = ref(!shouldLazyMount.value)
let observer: IntersectionObserver | undefined

function activateComments() {
  isActivated.value = true
  observer?.disconnect()
  observer = undefined
}

function observeLazyMount() {
  if (!commentEnabled.value || isActivated.value)
    return

  if (typeof IntersectionObserver === 'undefined') {
    activateComments()
    return
  }

  const currentObserver = new IntersectionObserver(
    (entries) => {
      if (observer !== currentObserver)
        return
      if (entries.some(entry => entry.isIntersecting))
        activateComments()
    },
    { rootMargin: '600px 0px' },
  )
  observer = currentObserver

  if (hostRef.value)
    observer.observe(hostRef.value)
}

onMounted(() => {
  observeLazyMount()
})

watch(shouldLazyMount, (lazy) => {
  if (!lazy)
    activateComments()
})

onBeforeUnmount(() => {
  observer?.disconnect()
  observer = undefined
})
</script>

<template>
  <section
    v-if="commentEnabled"
    ref="hostRef"
    class="comment press-comment max-w-4xl"
    w="full" m="auto"
    :aria-label="t('theme.comment')"
  >
    <ClientOnly>
      <div v-if="!shouldLazyMount || isActivated" class="press-comment-content">
        <AsyncPressWaline v-if="commentProvider === 'waline'" />
        <AsyncPressTwikoo v-else-if="commentProvider === 'twikoo'" />
      </div>
      <div v-else class="press-comment-placeholder">
        <p class="press-comment-placeholder-text">
          {{ t('theme.commentPlaceholder') }}
        </p>
        <button type="button" class="press-comment-load-btn" @click="activateComments">
          {{ t('theme.loadComments') }}
        </button>
      </div>
      <template v-if="shouldLazyMount" #fallback>
        <div class="press-comment-placeholder">
          <p class="press-comment-placeholder-text">
            {{ t('theme.commentPlaceholder') }}
          </p>
        </div>
      </template>
    </ClientOnly>
  </section>
</template>

<style scoped>
.press-comment {
  margin-top: 1.5rem;
  padding-top: 1.5rem;
  border-top: 1px solid var(--pr-c-divider-light, var(--va-c-divider-light));
}

.press-comment-content {
  width: 100%;
}

.press-comment-placeholder {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0.75rem;
  padding: 1.5rem 0;
  color: var(--pr-c-text-2, var(--va-c-text-2));
  font-size: 14px;
  text-align: center;
}

.press-comment-placeholder-text {
  margin: 0;
}

.press-comment-load-btn {
  padding: 0.5rem 1.25rem;
  border: 1px solid var(--pr-c-divider-light, var(--va-c-divider-light));
  border-radius: 9999px;
  background: var(--press-c-bg-soft, var(--va-c-bg-soft));
  color: var(--pr-c-text-1, var(--va-c-text-1));
  font-size: 14px;
  line-height: 1.4;
  cursor: pointer;
  transition:
    border-color var(--va-transition-duration),
    color var(--va-transition-duration);
}

.press-comment-load-btn:hover {
  border-color: var(--pr-c-brand, var(--va-c-primary));
  color: var(--pr-c-brand, var(--va-c-primary));
}

@media print {
  .press-comment-placeholder {
    display: none;
  }
}
</style>
