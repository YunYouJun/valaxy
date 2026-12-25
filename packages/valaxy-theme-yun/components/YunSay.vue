<script lang="ts" setup>
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useThemeConfig } from '../composables'

const themeConfig = useThemeConfig()

const sayContent = ref('')
const sayAuthor = ref('')
const sayFrom = ref('')

let requestId = 0
let abortController: AbortController | null = null
let isMounted = false

function resetSay() {
  sayContent.value = ''
  sayAuthor.value = ''
  sayFrom.value = ''
}

function cancelPending() {
  requestId += 1
  abortController?.abort()
  abortController = null
}

function resolveSaySource(say: typeof themeConfig.value.say): { useHitokoto: boolean, api: string } | null {
  if (!say?.enable)
    return null

  const useHitokoto = Boolean(say.hitokoto?.enable)
  const api = useHitokoto ? say.hitokoto?.api : say.api
  if (!api)
    return null

  return { useHitokoto, api }
}

/**
 * 获取在线 API 语录
 */
async function fetchApiToSay() {
  cancelPending()

  const source = resolveSaySource(themeConfig.value.say)
  if (!source) {
    resetSay()
    return
  }

  const { useHitokoto, api } = source
  const currentRequestId = requestId
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null
  abortController = controller

  try {
    const res = await fetch(api, controller ? { signal: controller.signal } : undefined)
    if (!res.ok)
      throw new Error(`${api}, HTTP error, status = ${res.status}`)

    const data: unknown = await res.json()
    if (!isMounted || currentRequestId !== requestId)
      return

    const activeSource = resolveSaySource(themeConfig.value.say)
    if (!activeSource || activeSource.useHitokoto !== useHitokoto || activeSource.api !== api)
      return

    if (useHitokoto) {
      if (!data || typeof data !== 'object' || Array.isArray(data)) {
        resetSay()
        return
      }
      const record = data as Record<string, unknown>
      sayContent.value = typeof record.hitokoto === 'string' ? record.hitokoto : ''
      sayAuthor.value = typeof record.from_who === 'string' ? record.from_who : ''
      sayFrom.value = typeof record.from === 'string' ? record.from : ''
    }
    else {
      if (!Array.isArray(data) || data.length === 0) {
        resetSay()
        return
      }
      const sentence = data[Math.floor(Math.random() * data.length)]
      if (typeof sentence === 'string') {
        sayContent.value = sentence
        sayAuthor.value = ''
        sayFrom.value = ''
      }
      else if (sentence && typeof sentence === 'object') {
        const record = sentence as Record<string, unknown>
        sayContent.value = typeof record.content === 'string' ? record.content : ''
        sayAuthor.value = typeof record.author === 'string' ? record.author : ''
        sayFrom.value = typeof record.from === 'string' ? record.from : ''
      }
      else {
        resetSay()
      }
    }
  }
  catch (err) {
    if (controller?.signal.aborted || (typeof err === 'object' && err !== null && 'name' in err && err.name === 'AbortError'))
      return
    if (!isMounted || currentRequestId !== requestId)
      return
    resetSay()
    console.error(err instanceof Error ? err.message : String(err))
  }
  finally {
    if (abortController === controller)
      abortController = null
  }
}

onMounted(() => {
  isMounted = true
  void fetchApiToSay()
})

onBeforeUnmount(() => {
  isMounted = false
  cancelPending()
})

watch(
  () => {
    const source = resolveSaySource(themeConfig.value.say)
    return source ? `${source.useHitokoto ? 'hitokoto' : 'custom'}:${source.api}` : 'disabled'
  },
  () => {
    if (!isMounted)
      return
    void fetchApiToSay()
  },
)
</script>

<template>
  <div v-if="themeConfig.say?.enable" class="say">
    <span v-if="sayContent" class="say-content animate-fade-in animate-iteration-1">{{ sayContent }}</span>
    <span v-if="sayAuthor" class="say-author"> {{ sayAuthor }}</span>
    <span v-if="sayFrom" class="say-from">{{ sayFrom }}</span>
  </div>
</template>

<style lang="scss">
.say {
  color: var(--yun-say-color, var(--va-c-text));
  display: block;
  text-align: center;
  font-family: var(--va-font-serif);
  font-weight: var(--yun-say-font-weight, bold);
  padding: 0.5rem;

  // border-top: var(--va-border-width) solid var(--va-c-text-light);
  border-bottom: var(--va-border-width) solid var(--yun-say-border-color, var(--va-c-text-light));

  .say-content {
    display: block;
  }

  .say-from {
    display: block;
  }
}
</style>
