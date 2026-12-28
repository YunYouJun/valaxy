<script setup lang="ts">
import { createDraftRenderer } from 'valaxy/preview'
import { computed, onMounted, shallowRef } from 'vue'

const props = defineProps<{ zh?: boolean }>()

const sample = props.zh
  ? `---
title: 山间来信
---

穿过**松林**，就能看见湖。

> 记得带上相机。`
  : `---
title: A mountain letter
---

Past the **pines** lies a lake.

> Bring your camera.`

const source = shallowRef(sample)
const render = shallowRef<ReturnType<typeof createDraftRenderer>>()
onMounted(() => {
  render.value = createDraftRenderer(new Set(), {}, { katex: false })
})
const draft = computed(() => render.value?.(source.value, new URL(location.href)))
</script>

<template>
  <div class="draft-demo">
    <div class="editor">
      <div class="bar">
        <span>Markdown</span>
        <button type="button" :disabled="source === sample" @click="source = sample">
          <span class="i-ri-restart-line" aria-hidden="true" />
          {{ zh ? '重置' : 'Reset' }}
        </button>
      </div>
      <textarea v-model="source" aria-label="Markdown" spellcheck="false" maxlength="5000" />
    </div>
    <div>
      <div class="bar">
        {{ zh ? '实时预览' : 'Live preview' }}
      </div>
      <div class="output" role="region" :aria-label="zh ? '实时预览' : 'Live preview'" tabindex="0">
        <div v-if="draft?.title" class="title">
          {{ draft.title }}
        </div>
        <!-- Only insert filtered output from Valaxy's preview renderer. -->
        <div inert v-html="draft?.html" />
        <small v-for="message in draft?.diagnostics" :key="message">{{ message }}</small>
      </div>
    </div>
  </div>
</template>

<style scoped>
.draft-demo {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 17rem), 1fr));
  gap: 1px;
  overflow: hidden;
  border: 1px solid var(--pr-c-divider-light);
  border-radius: 12px;
  background: var(--pr-c-divider-light);
}

.draft-demo > div {
  min-width: 0;
  background: var(--pr-c-bg);
}

.bar, button {
  display: flex;
  align-items: center;
  gap: 0.35rem;
}

.bar {
  justify-content: space-between;
  padding: 0 1rem;
  height: 2.5rem;
  border-bottom: 1px solid var(--pr-c-divider-light);
  color: var(--pr-c-text-2);
  font-size: 0.8125rem;
  font-weight: 600;
}

button:enabled {
  cursor: pointer;
  color: var(--pr-c-brand);
}

textarea, .output {
  display: block;
  box-sizing: border-box;
  width: 100%;
  height: 13rem;
  overflow: auto;
  padding: 1rem;
  overflow-wrap: anywhere;
  outline-offset: -2px;
}

textarea {
  background: var(--pr-c-brand-soft);
  color: inherit;
  font: 0.875rem/1.6 var(--va-font-mono, monospace);
  resize: none;
}

.draft-demo :focus-visible {
  outline: 2px solid var(--pr-c-brand);
}

.title {
  font-size: 1.375rem;
  line-height: 1.4;
  font-weight: 700;
}

small {
  display: block;
  color: var(--pr-c-text-2);
}
</style>
