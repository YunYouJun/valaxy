<script setup lang="ts">
import type { CollectionConfig } from 'valaxy'

defineProps<{
  collection: CollectionConfig
  currentIndex: number
}>()
</script>

<template>
  <div
    v-if="collection?.items"
    class="collection-nav"
    flex="~ items-center gap-2" p="x-4 y-2" text="sm"
  >
    <div i-ri-book-2-line />
    <RouterLink v-if="collection.key" :to="`/collections/${collection.key}/`" class="collection-nav-link transition-colors">
      {{ collection.title || collection.name || collection.key }}
    </RouterLink>
    <span v-if="currentIndex >= 0" class="collection-nav-count">
      ({{ currentIndex + 1 }} / {{ collection.items.length }})
    </span>
  </div>
</template>

<style lang="scss" scoped>
.collection-nav {
  color: var(--va-c-text-2);
}

.collection-nav-link {
  color: var(--va-c-text-2);

  &:hover {
    color: var(--va-c-text-1);
  }
}

.collection-nav-count {
  color: var(--va-c-text-2);
}
</style>
