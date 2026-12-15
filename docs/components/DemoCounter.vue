<script setup lang="ts">
import { ref } from 'vue'

const count = ref(0)
</script>

<template>
  <button type="button" @click="count++">
    +1 · {{ count }}
  </button>
</template>

<style scoped>
button {
  display: block;
  margin: auto;
  padding: 0.5rem 1.25rem;
  border: 1px solid currentcolor;
  border-radius: 2rem;
  color: var(--va-c-primary);
  font-variant-numeric: tabular-nums;
  cursor: pointer;
}
</style>
