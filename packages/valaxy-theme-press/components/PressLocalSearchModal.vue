<script lang="ts" setup>
import type { LocalSearchResult } from 'valaxy/client/composables/search/useLocalSearch'
import { isClient, useScrollLock } from '@vueuse/core'
import {
  DialogClose,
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
    : document.querySelector<HTMLElement>('.press-search-btn')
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

function handleModalClick(event: Event) {
  if (event.target === event.currentTarget) {
    emit('close')
  }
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
    : document.querySelector<HTMLElement>('.press-search-btn')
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
    returnFocusEl = captureReturnFocusTarget()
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
      <Transition name="modal" appear>
        <DialogOverlay v-if="open" force-mount class="press-search-overlay" />
      </Transition>
      <Transition name="modal" appear>
        <DialogContent
          v-if="open"
          force-mount
          as-child
          @open-auto-focus.prevent="focusSearchInput"
          @close-auto-focus="onCloseAutoFocus"
        >
          <!-- eslint-disable-next-line vue-a11y/click-events-have-key-events -- backdrop click dismissal; modal closes on Escape -->
          <div
            class="press-search-modal"
            aria-modal="true"
            @click="handleModalClick"
          >
            <VisuallyHidden as-child>
              <DialogTitle>{{ t('menu.search') }}</DialogTitle>
            </VisuallyHidden>
            <VisuallyHidden as-child>
              <DialogDescription>{{ t('search.placeholder') }}</DialogDescription>
            </VisuallyHidden>
            <div class="press-search-content">
              <ValaxyLocalSearch :open="open" @close="emit('close')">
                <template #default="{ query, results, loading, selectedIndex, updateQuery, navigate, onKeydown, getPageTitle, getSectionTitle }">
                  <div class="press-search-header">
                    <div class="press-search-input-wrapper">
                      <div class="press-search-icon" aria-hidden="true">
                        <svg width="20" height="20" viewBox="0 0 20 20" fill="none" xmlns="http://www.w3.org/2000/svg">
                          <path d="M8 4a4 4 0 100 8 4 4 0 000-8zM2 8a6 6 0 1110.89 3.476l4.817 4.817a1 1 0 01-1.414 1.414l-4.816-4.816A6 6 0 012 8z" fill="currentColor" />
                        </svg>
                      </div>
                      <input
                        ref="searchInputRef"
                        :value="query"
                        type="search"
                        class="press-search-input"
                        :placeholder="t('search.placeholder')"
                        :aria-label="t('menu.search')"
                        @input="updateQuery(($event.target as HTMLInputElement).value)"
                        @keydown="handleInputKeydown(onKeydown, $event)"
                      >
                      <DialogClose
                        type="button"
                        class="press-search-close"
                        :aria-label="t('theme.closeSearch')"
                      >
                        <svg width="20" height="20" viewBox="0 0 20 20" fill="none" xmlns="http://www.w3.org/2000/svg">
                          <path d="M6.28 5.72a.75.75 0 00-1.06 1.06L8.94 10l-3.72 3.72a.75.75 0 101.06 1.06L10 11.06l3.72 3.72a.75.75 0 101.06-1.06L11.06 10l3.72-3.72a.75.75 0 00-1.06-1.06L10 8.94 6.28 5.72z" fill="currentColor" />
                        </svg>
                      </DialogClose>
                    </div>
                  </div>

                  <div
                    role="status"
                    aria-live="polite"
                    :class="loading || query ? 'press-search-hits' : 'sr-only'"
                  >
                    <span v-if="loading" class="press-search-hits-text">{{ t('search.loading') }}</span>
                    <span v-else-if="query" class="press-search-hits-text">
                      {{ t('search.hits', results.length || 0) }}
                    </span>
                  </div>

                  <div v-if="results.length > 0" class="press-search-results">
                    <div class="press-search-container">
                      <div class="press-result-list">
                        <a
                          v-for="(result, index) in (results as LocalSearchResult[])"
                          :key="result.id"
                          class="press-result-item"
                          :class="{ 'press-result-item-active': index === selectedIndex }"
                          :style="{ animationDelay: `${index * 50}ms` }"
                          href="javascript:void(0)"
                          @click="handleNavigate(navigate, result)"
                        >
                          <div class="press-result-content">
                            <div class="press-result-breadcrumb">
                              <span class="press-result-page">{{ getPageTitle(result.id) }}</span>
                              <span v-for="(title, i) in result.titles" :key="i" class="press-result-crumb">
                                &rsaquo; {{ title }}
                              </span>
                            </div>
                            <h3 class="press-result-title">
                              {{ result.title }}
                            </h3>
                            <div class="press-result-meta">
                              <span class="press-result-link">
                                {{ getSectionTitle(result) }}
                              </span>
                              <span class="press-result-score">
                                <span class="press-result-score-label">Score:</span>
                                <span class="press-result-score-value">{{ result.score.toFixed(1) }}</span>
                              </span>
                            </div>
                          </div>
                          <div class="press-result-arrow">
                            <svg width="16" height="16" viewBox="0 0 20 20" fill="none" xmlns="http://www.w3.org/2000/svg">
                              <path d="M7.5 4.5L12.5 9.5L7.5 14.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" />
                            </svg>
                          </div>
                        </a>
                      </div>
                    </div>

                    <div class="press-search-footer">
                      <div class="press-search-footer-content">
                        <span class="press-search-powered-by">Search by MiniSearch</span>
                      </div>
                    </div>
                  </div>

                  <div v-else-if="query && results.length === 0 && !loading" class="press-search-empty">
                    <div class="press-search-empty-icon">
                      <svg width="48" height="48" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
                        <path d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />
                      </svg>
                    </div>
                    <p class="press-search-empty-text">
                      {{ t('search.no_results') }}
                    </p>
                    <p class="press-search-empty-subtext">
                      {{ t('search.no_results_hint') }}
                    </p>
                  </div>
                </template>
              </ValaxyLocalSearch>
            </div>
          </div>
        </DialogContent>
      </Transition>
    </DialogPortal>
  </DialogRoot>
</template>

<style lang="scss" scoped>
.press-search-overlay {
  position: fixed;
  inset: 0;
  backdrop-filter: blur(20px);
  z-index: var(--pr-z-search);
  background-color: rgb(0 0 0 / 0.4);
}

.press-search-modal {
  position: fixed;
  top: 0;
  left: 0;
  width: 100%;
  height: 100%;
  display: flex;
  flex-direction: column;
  align-items: center;
  padding-top: 2rem;
  z-index: var(--pr-z-search);
  pointer-events: auto;
}

.press-search-content {
  width: 100%;
  max-width: 680px;
  padding: 0 1.5rem;
  display: flex;
  flex-direction: column;
  align-items: center;
}

.press-search-header {
  width: 100%;
  margin-bottom: 1.5rem;
}

.press-search-input-wrapper {
  position: relative;
  width: 100%;
  max-width: 600px;
  margin: 0 auto;
  display: flex;
  align-items: center;
  background: var(--press-c-bg);
  border-radius: 12px;
  border: 2px solid var(--press-c-divider);
  box-shadow: 0 4px 20px rgb(0 0 0 / 0.1);
  transition: border-color var(--va-transition-duration-fast), box-shadow var(--va-transition-duration-fast);

  &:focus-within {
    border-color: var(--press-c-brand);
    box-shadow: 0 4px 20px color-mix(in srgb, var(--press-c-brand) 15%, transparent);
  }
}

.press-search-icon {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 48px;
  height: 48px;
  color: var(--press-c-text-3);
  flex-shrink: 0;
}

.press-search-input {
  flex: 1;
  padding: 0.875rem 0;
  font-size: 1.125rem;
  line-height: 1.5;
  color: var(--press-c-text-1);
  background: transparent;
  border: none;
  outline: none;
  font-weight: 500;

  &::placeholder {
    color: var(--press-c-text-3);
    font-weight: 400;
  }
}

.press-search-close {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 48px;
  height: 48px;
  color: var(--press-c-text-3);
  background: transparent;
  border: none;
  cursor: pointer;
  border-radius: 8px;
  transition: color var(--va-transition-duration-fast), background-color var(--va-transition-duration-fast);
  flex-shrink: 0;

  &:hover {
    color: var(--press-c-text-1);
  }
}

.press-search-hits {
  width: 100%;
  max-width: 600px;
  padding: 0.75rem 0;
  margin-bottom: 1rem;
}

.press-search-hits-text {
  color: var(--press-c-text-2);
  font-size: 0.875rem;
  font-weight: 500;
}

.press-search-results {
  width: 100%;
  max-width: 600px;
  max-height: calc(100vh - 280px);
  display: flex;
  flex-direction: column;
  border-radius: 12px;
  background: var(--press-c-bg);
  box-shadow: 0 4px 20px rgb(0 0 0 / 0.1);
  overflow: hidden;
}

.press-search-container {
  flex: 1;
  overflow-y: auto;
  min-height: 0;
}

.press-result-list {
  width: 100%;
  flex: 1;
}

.press-result-item {
  display: flex;
  align-items: center;
  padding: 1rem 1.25rem;
  color: var(--press-c-text-1);
  text-decoration: none;
  transition: color var(--va-transition-duration-fast), background-color var(--va-transition-duration-fast);
  animation: slide-in-up var(--va-transition-duration) var(--pr-ease-out) forwards;
  opacity: 0;
  transform: translateY(10px);

  &:hover,
  &.press-result-item-active {
    background-color: var(--press-c-bg-soft);
    transform: translateY(-1px);
  }

  &:not(:last-child) {
    border-bottom: 1px solid var(--press-c-divider);
  }
}

.press-result-content {
  flex: 1;
  min-width: 0;
}

.press-result-breadcrumb {
  margin-bottom: 0.25rem;
  font-size: 0.75rem;
  color: var(--press-c-text-3);
}

.press-result-page {
  font-weight: 500;
}

.press-result-crumb {
  margin-left: 0.125rem;
}

.press-result-title {
  margin: 0 0 0.5rem;
  font-size: 1rem;
  font-weight: 600;
  line-height: 1.4;
  color: var(--press-c-text-1);
  display: -webkit-box;
  line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.press-result-meta {
  display: flex;
  justify-content: space-between;
  align-items: center;
  font-size: 0.75rem;
  line-height: 1.4;
  color: var(--press-c-text-3);
}

.press-result-link {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.press-result-score {
  display: flex;
  align-items: center;
  gap: 0.25rem;
  flex-shrink: 0;
  margin-left: 1rem;
}

.press-result-score-label {
  color: var(--press-c-text-3);
}

.press-result-score-value {
  color: var(--press-c-brand);
  font-weight: 600;
}

.press-result-arrow {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  color: var(--press-c-text-3);
  margin-left: 0.75rem;
  flex-shrink: 0;
  transition: color var(--va-transition-duration-fast), transform var(--va-transition-duration-fast) var(--pr-ease-out);
}

.press-result-item:hover .press-result-arrow {
  color: var(--press-c-brand);
  transform: translateX(2px);
}

.press-search-footer {
  width: 100%;
  padding: 0.75rem 1.25rem;
  border-top: 1px solid var(--press-c-divider);
  background: var(--press-c-bg-soft);
  flex-shrink: 0;
  border-bottom-left-radius: 12px;
  border-bottom-right-radius: 12px;
}

.press-search-footer-content {
  display: flex;
  justify-content: flex-end;
  align-items: center;
}

.press-search-powered-by {
  font-size: 0.75rem;
  color: var(--press-c-text-3);
  font-weight: 500;
}

.press-search-empty {
  width: 100%;
  max-width: 600px;
  padding: 3rem 1rem;
  text-align: center;
}

.press-search-empty-icon {
  display: flex;
  justify-content: center;
  margin-bottom: 1rem;
  color: var(--press-c-text-3);
}

.press-search-empty-text {
  margin: 0 0 0.5rem;
  font-size: 1.125rem;
  font-weight: 600;
  color: var(--press-c-text-1);
}

.press-search-empty-subtext {
  margin: 0;
  font-size: 0.875rem;
  color: var(--press-c-text-2);
}

@keyframes slide-in-up {
  to {
    opacity: 1;
    transform: translateY(0);
  }
}

.modal-enter-active,
.modal-leave-active {
  transition: opacity var(--va-transition-duration) var(--pr-ease-standard), transform var(--va-transition-duration) var(--pr-ease-standard);
}

.modal-enter-from {
  opacity: 0;
  transform: scale(0.95);
}

.modal-leave-to {
  opacity: 0;
  transform: scale(0.95);
}

// Scrollbar styling
.press-search-container::-webkit-scrollbar {
  width: 6px;
}

.press-search-container::-webkit-scrollbar-track {
  background: transparent;
}

.press-search-container::-webkit-scrollbar-thumb {
  background: var(--press-c-divider);
  border-radius: 3px;
}

.press-search-container::-webkit-scrollbar-thumb:hover {
  background: var(--press-c-text-3);
}

@media (width <= 768px) {
  .press-search-modal {
    padding-top: 1rem;
  }

  .press-search-content {
    padding: 0 1rem;
  }

  .press-search-input-wrapper {
    max-width: 100%;
  }

  .press-search-results {
    max-height: calc(100vh - 240px);
  }

  .press-result-item {
    padding: 0.875rem 1rem;
  }

  .press-result-title {
    font-size: 0.9375rem;
  }
}
</style>
