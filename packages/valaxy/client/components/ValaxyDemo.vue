<script setup lang="ts">
import { shallowRef } from 'vue'
import { useI18n } from 'vue-i18n'

defineProps<{ name: string }>()

const { t } = useI18n()
const revision = shallowRef(0)
</script>

<template>
  <section class="va-demo" :aria-label="name">
    <div class="va-demo-bar">
      <strong>{{ name }}</strong>
      <button type="button" @click="revision++">
        {{ t('demo.reset') }}
      </button>
    </div>
    <div :key="revision" class="va-demo-preview">
      <slot />
    </div>
    <details>
      <summary>{{ t('demo.source') }}</summary>
      <slot name="source" />
    </details>
  </section>
</template>

<style scoped>
.va-demo {
  margin: 1.5rem 0;
  border: 1px solid var(--va-c-divider, #8885);
  border-radius: 0.75rem;
}

.va-demo-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 1rem;
  padding: 0.75rem 1rem;
  font-size: 0.875rem;
  overflow-wrap: anywhere;
}

.va-demo-bar button,
.va-demo summary {
  cursor: pointer;
  color: var(--va-c-primary);
}

.va-demo-bar button:hover,
.va-demo summary:hover {
  text-decoration: underline;
}

.va-demo-preview {
  padding: 1.5rem 1rem;
  overflow: auto;
}

.va-demo details {
  margin: 0;
  padding: 0.75rem 1rem;
  border-top: 1px solid var(--va-c-divider, #8885);
  font-size: 0.875rem;
}
</style>
