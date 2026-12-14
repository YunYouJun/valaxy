<script lang="ts" setup>
import { defineAsyncComponent, ref } from 'vue'
import PressFuseSearchButton from './PressFuseSearchButton.vue'

const PressLocalSearchModal = defineAsyncComponent(() => import('./PressLocalSearchModal.vue'))

const open = ref(false)
const loaded = ref(false)

function toggleSearch() {
  open.value = !open.value
  if (open.value)
    loaded.value = true
}

defineExpose({
  open,
  toggleSearch,
})
</script>

<template>
  <PressFuseSearchButton :open="open" @toggle="toggleSearch" />
  <ClientOnly>
    <PressLocalSearchModal v-if="loaded" :open="open" @close="open = false" />
  </ClientOnly>
</template>
