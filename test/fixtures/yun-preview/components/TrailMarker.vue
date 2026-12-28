<script setup lang="ts">
defineProps<{ tone: 'sky' | 'leaf' }>()
</script>

<template>
  <span class="trail-marker" :class="tone === 'sky' ? 'text-blue-600' : 'text-green-600'">
    <slot />
  </span>
</template>
