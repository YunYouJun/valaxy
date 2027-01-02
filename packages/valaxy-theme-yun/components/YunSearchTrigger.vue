<script lang="ts" setup>
import { useSiteConfig } from 'valaxy'
import { computed, defineAsyncComponent, onMounted, ref, shallowRef, watch } from 'vue'
import { useHotKey } from '../composables'

const siteConfig = useSiteConfig()

const isAlgolia = computed(() => siteConfig.value.search.provider === 'algolia')
const isFuse = computed(() => siteConfig.value.search.provider === 'fuse')
const isLocal = computed(() => siteConfig.value.search.provider === 'local')

const open = ref(false)
// Keep the dialog mounted after its first use to preserve the query and index.
const searchLoaded = ref(false)
const returnFocusEl = shallowRef<HTMLElement | null>(null)
watch(open, (value) => {
  if (value)
    searchLoaded.value = true
})

function captureReturnFocusEl() {
  if (typeof document === 'undefined') {
    returnFocusEl.value = null
    return
  }
  const active = document.activeElement
  returnFocusEl.value = active instanceof HTMLElement
    && active !== document.body
    && active !== document.documentElement
    ? active
    : document.querySelector<HTMLElement>('.yun-search-btn')
}

function togglePopup() {
  if (!open.value)
    captureReturnFocusEl()
  open.value = !open.value
}

const algoliaRef = ref()
onMounted(() => {
  // algolia has its own hotkey handling in YunAlgoliaSearch component
  if (isFuse.value || isLocal.value)
    useHotKey('k', togglePopup)
})

function openSearch() {
  captureReturnFocusEl()
  open.value = true

  if (isAlgolia.value) {
    algoliaRef.value.load()
    algoliaRef.value.dispatchEvent()
  }
}

function closeSearch() {
  open.value = false
}

const YunAlgoliaSearch = isAlgolia.value
  ? defineAsyncComponent(() => import('./third/YunAlgoliaSearch.vue'))
  : () => null
</script>

<template>
  <YunSearchBtn :open="open && !isAlgolia" :expandable="!isAlgolia" @open="openSearch" @close="closeSearch" />

  <YunAlgoliaSearch v-if="isAlgolia" ref="algoliaRef" :open="open" @close="closeSearch" />
  <YunFuseSearch v-else-if="isFuse && searchLoaded" :open="open" :return-focus-to="returnFocusEl" @close="closeSearch" />
  <YunLocalSearch v-else-if="isLocal && searchLoaded" :open="open" :return-focus-to="returnFocusEl" @close="closeSearch" />
</template>
