<script lang="ts" setup>
import { getAddonModule, isEmptyAddon, useRuntimeConfig } from 'valaxy'
import * as addonTwikooModule from 'valaxy-addon-twikoo'
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'

const runtimeConfig = useRuntimeConfig()

const addonTwikoo = computed(() => runtimeConfig.value.addons['valaxy-addon-twikoo'])
const twikooOptions = computed(() => {
  const twikooConfig = addonTwikoo.value
  return twikooConfig && typeof twikooConfig === 'object' ? twikooConfig.options : undefined
})
const showVisitors = computed(() => Boolean(twikooOptions.value?.visitors && twikooOptions.value.envId))

// Access the addon through the virtual fallback so a site without Twikoo never breaks.
const addonTwikooMod = getAddonModule<typeof import('valaxy-addon-twikoo')>(addonTwikooModule)
const visitorsRef = !isEmptyAddon(addonTwikooModule) && typeof addonTwikooMod.useTwikooVisitors === 'function'
  ? addonTwikooMod.useTwikooVisitors(
      twikooOptions as Parameters<typeof addonTwikooMod.useTwikooVisitors>[0],
    )
  : ref<number>()

const visitors = computed(() => (visitorsRef.value === undefined ? '' : String(visitorsRef.value)))

const { t } = useI18n()
</script>

<template>
  <div v-if="showVisitors" class="inline-flex gap-4" text="sm" h="5">
    <div
      inline-flex justify="center" items="center"
      :title="t('post.pageview_count')"
    >
      <div inline-flex i-ri-eye-line />
      <span ml-1 inline-flex class="twikoo-visitors-count op-80">{{ visitors }}</span>
    </div>
  </div>
</template>
