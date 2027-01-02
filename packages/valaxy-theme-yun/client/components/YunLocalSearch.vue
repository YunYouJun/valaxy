<script lang="ts" setup>
import type { LocalSearchResult } from 'valaxy/client/composables/search/useLocalSearch'
import { isClient, useScrollLock } from '@vueuse/core'
import {
  DialogContent,
  DialogDescription,
  DialogOverlay,
  DialogPortal,
  DialogRoot,
  DialogTitle,
  VisuallyHidden,
} from 'reka-ui'
import { nextTick, onUnmounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute } from 'vue-router'

const props = defineProps<{
  open: boolean
  returnFocusTo?: HTMLElement | null
}>()
const emit = defineEmits(['close'])

const isLocked = useScrollLock(isClient ? document.documentElement : null)
const { t } = useI18n()
const route = useRoute()

const searchInputRef = ref<HTMLInputElement>()
let returnFocusEl: HTMLElement | null = null
let pendingNavigationFrom: string | null = null
let navigatedAway = false
let restoreFocusTimer: ReturnType<typeof setTimeout> | undefined

function captureReturnFocusTarget(): HTMLElement | null {
  if (!isClient)
    return null
  const active = document.activeElement
  return active instanceof HTMLElement
    && active !== document.body
    && active !== document.documentElement
    ? active
    : document.querySelector<HTMLElement>('.yun-search-btn')
}

function clearRestoreFocusTimer() {
  if (restoreFocusTimer !== undefined) {
    clearTimeout(restoreFocusTimer)
    restoreFocusTimer = undefined
  }
}

function focusSearchInput() {
  if (searchInputRef.value) {
    searchInputRef.value.focus()
    return
  }
  nextTick(() => {
    searchInputRef.value?.focus()
  })
}

function onBackdrop(event: MouseEvent) {
  if (event.target === event.currentTarget)
    emit('close')
}

function handleNavigate(navigate: (result: LocalSearchResult) => void, result: LocalSearchResult) {
  pendingNavigationFrom = route.fullPath
  navigatedAway = false
  navigate(result)
}

function handleInputKeydown(onKeydown: (e: KeyboardEvent) => void, event: KeyboardEvent) {
  if (event.key === 'Enter') {
    pendingNavigationFrom = route.fullPath
    navigatedAway = false
  }
  onKeydown(event)
}

function resolveReturnFocusTarget(saved: HTMLElement | null) {
  return saved?.isConnected
    ? saved
    : document.querySelector<HTMLElement>('.yun-search-btn')
}

function onCloseAutoFocus(event: Event) {
  event.preventDefault()
  const saved = returnFocusEl
  returnFocusEl = null
  const navFrom = pendingNavigationFrom
  pendingNavigationFrom = null
  if (navFrom !== null) {
    clearRestoreFocusTimer()
    restoreFocusTimer = setTimeout(() => {
      restoreFocusTimer = undefined
      const stayedOnSamePage = !navigatedAway && route.fullPath === navFrom
      navigatedAway = false
      if (stayedOnSamePage && !props.open) {
        const active = document.activeElement
        if (!active || active === document.body || active === document.documentElement)
          resolveReturnFocusTarget(saved)?.focus()
      }
    }, 0)
    return
  }
  resolveReturnFocusTarget(saved)?.focus()
}

watch(() => props.open, (val) => {
  isLocked.value = val
  if (val) {
    clearRestoreFocusTimer()
    pendingNavigationFrom = null
    navigatedAway = false
    returnFocusEl = props.returnFocusTo ?? captureReturnFocusTarget()
    nextTick(() => {
      searchInputRef.value?.focus()
    })
  }
}, { immediate: true })

watch(() => route.fullPath, () => {
  if (pendingNavigationFrom !== null)
    navigatedAway = true
})

onUnmounted(() => {
  clearRestoreFocusTimer()
  isLocked.value = false
})
</script>

<template>
  <DialogRoot :open="open" @update:open="value => !value && emit('close')">
    <DialogPortal to="#valaxy-teleports">
      <Transition name="fade" appear>
        <DialogOverlay v-if="open" force-mount class="yun-local-search-overlay" />
      </Transition>
      <Transition name="fade" appear>
        <DialogContent
          v-if="open"
          force-mount
          as-child
          @open-auto-focus.prevent="focusSearchInput"
          @close-auto-focus="onCloseAutoFocus"
        >
          <!-- eslint-disable-next-line vue-a11y/click-events-have-key-events -- backdrop click dismissal; modal closes on Escape -->
          <div
            class="yun-popup yun-search-popup yun-local-search flex-center pointer-events-auto" flex="col"
            justify="start"
            pt-12
            aria-modal="true"
            @click="onBackdrop"
          >
            <VisuallyHidden as-child>
              <DialogTitle>{{ t('menu.search') }}</DialogTitle>
            </VisuallyHidden>
            <VisuallyHidden as-child>
              <DialogDescription>{{ t('search.placeholder') }}</DialogDescription>
            </VisuallyHidden>
            <ValaxyLocalSearch :open="open" @close="emit('close')">
              <template #default="{ query, results, loading, selectedIndex, updateQuery, navigate, onKeydown, getPageTitle, getSectionTitle }">
                <div class="yun-search-input-container flex-center" w="full">
                  <input
                    ref="searchInputRef"
                    :value="query"
                    type="search"
                    class="yun-search-input"
                    :placeholder="t('search.placeholder')"
                    :aria-label="t('menu.search')"
                    @input="updateQuery(($event.target as HTMLInputElement).value)"
                    @keydown="handleInputKeydown(onKeydown, $event)"
                  >
                </div>
                <div
                  role="status"
                  aria-live="polite"
                  :class="loading || query ? 'flex-center w-full py-4' : 'sr-only'"
                >
                  <template v-if="loading">
                    {{ t('search.loading') }}
                  </template>
                  <template v-else-if="query">
                    {{ t('search.hits', results.length || 0) }}
                  </template>
                </div>
                <div v-if="results.length > 0" overflow="auto" flex="~" w="full" class="justify-center">
                  <div class="yun-local-result-container max-w-3xl" flex="~ col" w="full">
                    <a
                      v-for="(result, index) in results" :key="result.id"
                      class="yun-local-result-item text-left p-2 cursor-pointer"
                      :class="{ 'yun-local-result-active': index === selectedIndex }"
                      href="javascript:void(0)"
                      @click="handleNavigate(navigate, result)"
                    >
                      <div class="yun-local-result-titles" text="xs" font="light" opacity="60">
                        {{ getPageTitle(result.id) }}
                        <template v-if="result.titles.length > 0">
                          <span v-for="(title, i) in result.titles" :key="i">
                            &rsaquo; {{ title }}
                          </span>
                        </template>
                      </div>
                      <h3 font="medium">
                        {{ result.title }}
                      </h3>
                      <div class="flex justify-between op-50" text-xs mt="1" font="light">
                        <span>{{ getSectionTitle(result) }}</span>
                        <span flex="~ gap-1">
                          <span>Score:</span>
                          <div class="text-right w-8">{{ result.score.toFixed(1) }}</div>
                        </span>
                      </div>
                    </a>

                    <div class="flex op-30 justify-end text-xs p-4">
                      Search by MiniSearch
                    </div>
                  </div>
                </div>
              </template>
            </ValaxyLocalSearch>
          </div>
        </DialogContent>
      </Transition>
    </DialogPortal>
  </DialogRoot>
</template>

<style lang="scss">
.yun-local-search-overlay {
  position: fixed;
  inset: 0;
  z-index: var(--yun-z-search-popup);
}

.yun-local-search {
  .yun-local-result-item {
    cursor: pointer;
    border-top: 1px dashed #ccc;
    color: var(--va-c-text);

    &:hover,
    &.yun-local-result-active {
      color: var(--va-c-bg);
      background-color: var(--va-c-text-dark);
    }
  }

  .yun-local-result-titles {
    margin-bottom: 0.25rem;
  }
}
</style>
