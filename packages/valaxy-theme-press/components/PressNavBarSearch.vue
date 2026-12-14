<script lang="ts" setup>
import type { AlgoliaSearchOptions } from '../types/algolia'
import { onKeyStroke } from '@vueuse/core'
import { useAddonConfig, useSiteConfig } from 'valaxy'
import { computed, defineAsyncComponent, onMounted, ref } from 'vue'
import PressFuseSearchButton from './PressFuseSearchButton.vue'
import PressNavBarAskAiButton from './PressNavBarAskAiButton.vue'
import PressNavBarSearchButton from './PressNavBarSearchButton.vue'

const siteConfig = useSiteConfig()

const isAlgolia = computed(() => siteConfig.value.search.provider === 'algolia')
const isFuse = computed(() => siteConfig.value.search.provider === 'fuse')
const isLocal = computed(() => siteConfig.value.search.provider === 'local')

// Whether to show the Ask AI button (requires askAi config in addon-algolia)
const algoliaAddonConfig = useAddonConfig<AlgoliaSearchOptions>('valaxy-addon-algolia')
const showAskAi = computed(() => {
  if (!isAlgolia.value)
    return false
  const askAi = algoliaAddonConfig.value?.options?.askAi
  return typeof askAi === 'string' ? !!askAi : !!askAi?.agentId
})

const PressAlgoliaSearch = defineAsyncComponent(() => import('./PressAlgoliaSearch.vue'))
const PressFuseSearchModal = defineAsyncComponent(() => import('./PressFuseSearchModal.vue'))
const PressLocalSearchModal = defineAsyncComponent(() => import('./PressLocalSearchModal.vue'))

// #region Algolia lazy loading

type OpenTarget = 'search' | 'askAi' | 'toggleAskAi'
interface OpenRequest { target: OpenTarget, nonce: number }
const openRequest = ref<OpenRequest | null>(null)
let openNonce = 0

const loaded = ref(false)
const actuallyLoaded = ref(false)

// #endregion

// #region Fuse / Local lazy modal state

const modalOpen = ref(false)
const modalLoaded = ref(false)

function openModalSearch() {
  modalLoaded.value = true
  modalOpen.value = true
}

function closeModalSearch() {
  modalOpen.value = false
}

function toggleModalSearch() {
  if (modalOpen.value)
    closeModalSearch()
  else
    openModalSearch()
}

// #endregion

// Preconnect to Algolia DSN on idle
onMounted(() => {
  if (!isAlgolia.value)
    return

  const id = 'PressAlgoliaPreconnect'
  if (document.getElementById(id))
    return

  const appId = algoliaAddonConfig.value?.options?.appId
  if (!appId)
    return

  const rIC = window.requestIdleCallback || setTimeout
  rIC(() => {
    const preconnect = document.createElement('link')
    preconnect.id = id
    preconnect.rel = 'preconnect'
    preconnect.href = `https://${appId}-dsn.algolia.net`
    preconnect.crossOrigin = ''
    document.head.appendChild(preconnect)
  })
})

if (siteConfig.value.search.enable) {
  onKeyStroke('k', (event) => {
    if (!siteConfig.value.search.enable)
      return
    if (event.ctrlKey || event.metaKey) {
      event.preventDefault()
      if (isAlgolia.value)
        loadAndOpen('search')
      else if (isFuse.value || isLocal.value)
        toggleModalSearch()
    }
  })

  onKeyStroke('i', (event) => {
    if (siteConfig.value.search.enable && isAlgolia.value && (event.ctrlKey || event.metaKey) && showAskAi.value) {
      event.preventDefault()
      loadAndOpen('askAi')
    }
  })

  onKeyStroke('/', (event) => {
    if (!siteConfig.value.search.enable || isEditingContent(event))
      return
    event.preventDefault()
    if (isAlgolia.value)
      loadAndOpen('search')
    else if (isFuse.value || isLocal.value)
      openModalSearch()
  })
}

function loadAndOpen(target: OpenTarget) {
  if (!loaded.value)
    loaded.value = true

  openRequest.value = { target, nonce: ++openNonce }
}

function isEditingContent(event: KeyboardEvent): boolean {
  const element = event.target
  if (!(element instanceof HTMLElement))
    return false
  const tagName = element.tagName

  return (
    element.isContentEditable
    || tagName === 'INPUT'
    || tagName === 'SELECT'
    || tagName === 'TEXTAREA'
  )
}
</script>

<template>
  <div v-if="siteConfig.search.enable" class="press-nav-bar-search">
    <template v-if="isAlgolia">
      <PressNavBarSearchButton
        aria-keyshortcuts="/ control+k meta+k"
        @click="loadAndOpen('search')"
      />
      <PressNavBarAskAiButton
        v-if="showAskAi"
        aria-keyshortcuts="control+i meta+i"
        @click="actuallyLoaded ? loadAndOpen('toggleAskAi') : loadAndOpen('askAi')"
      />
      <ClientOnly>
        <PressAlgoliaSearch
          v-if="loaded"
          :open-request="openRequest"
          @vue:before-mount="actuallyLoaded = true"
        />
      </ClientOnly>
    </template>
    <template v-else-if="isFuse || isLocal">
      <PressFuseSearchButton :open="modalOpen" @toggle="toggleModalSearch" />
      <ClientOnly>
        <PressFuseSearchModal v-if="isFuse && modalLoaded" :open="modalOpen" @close="closeModalSearch" />
        <PressLocalSearchModal v-else-if="isLocal && modalLoaded" :open="modalOpen" @close="closeModalSearch" />
      </ClientOnly>
    </template>
  </div>
</template>

<style>
/* stylelint-disable selector-class-pattern */
.press-nav-bar-search {
  display: flex;
  align-items: center;
}

@media (width >= 768px) {
  .press-nav-bar-search {
    gap: 8px;
    flex-grow: 1;
    padding-left: 24px;
  }
}

@media (width >= 960px) {
  .press-nav-bar-search {
    padding-left: 32px;
  }
}

@media (768px <= width < 1280px) {
  .press-nav-bar-search {
    flex-grow: 0;
    gap: 0;
    padding-left: 8px;
  }
}
</style>
