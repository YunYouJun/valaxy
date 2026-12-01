<script lang="ts" setup>
import { getAddonModule, isEmptyAddon, useRuntimeConfig } from 'valaxy'
import * as addonWalineModule from 'valaxy-addon-waline'
import { computed, defineAsyncComponent, getCurrentInstance, onBeforeUnmount, watch } from 'vue'
import { useRoute } from 'vue-router'

defineOptions({ inheritAttrs: false })

const AsyncYunWaline = defineAsyncComponent(() => import('../../client/components/YunWaline.vue'))

const route = useRoute()
const runtimeConfig = useRuntimeConfig()
const currentApp = getCurrentInstance()?.appContext.app

const addonWaline = computed(() => runtimeConfig.value.addons['valaxy-addon-waline'])
const walineOptions = computed(() => {
  const walineConfig = addonWaline.value
  return walineConfig && typeof walineConfig === 'object' ? walineConfig.options : undefined
})
const syncServerURL = computed(() => {
  const raw = typeof walineOptions.value?.serverURL === 'string' ? walineOptions.value.serverURL : ''
  if (!raw)
    return ''
  if (!isEmptyAddon(addonWalineModule)) {
    const mod = getAddonModule<typeof import('valaxy-addon-waline')>(addonWalineModule)
    if (typeof mod.normalizeWalineServerURL === 'function')
      return mod.normalizeWalineServerURL(raw)
  }
  return raw.trim().replace(/\/+$/u, '')
})
const syncPageview = computed(() => Boolean(walineOptions.value?.pageview))
const routeVisitPath = computed(() => route.path.replace(/\/$/, '') || '/')
const effectivePath = computed(() => {
  const options = walineOptions.value
  if (options && typeof options.path === 'string' && options.path)
    return options.path
  return routeVisitPath.value
})
const activeVisitKey = computed(() => (
  syncServerURL.value
    ? `${syncServerURL.value}|${routeVisitPath.value}|${effectivePath.value}`
    : ''
))

let retainedVisitKey = ''
let cleanupPageviewClaim: (() => void) | undefined

function releaseVisitClaim() {
  cleanupPageviewClaim?.()
  cleanupPageviewClaim = undefined
  retainedVisitKey = ''
}

function retainVisitClaim() {
  if (typeof window === 'undefined' || !syncPageview.value || !activeVisitKey.value || isEmptyAddon(addonWalineModule))
    return
  if (retainedVisitKey === activeVisitKey.value && cleanupPageviewClaim)
    return
  const mod = getAddonModule<typeof import('valaxy-addon-waline')>(addonWalineModule)
  if (typeof mod.retainWalinePageviewVisit !== 'function')
    return
  const ownerApp = mod.bindWalineAppVisitScope?.(currentApp, route)
  const retained = mod.retainWalinePageviewVisit(syncServerURL.value, effectivePath.value, routeVisitPath.value, ownerApp)
  if (!retained)
    return
  const prevClaim = cleanupPageviewClaim
  cleanupPageviewClaim = retained
  retainedVisitKey = activeVisitKey.value
  prevClaim?.()
}

// Retain synchronously before the async inner component resolves so same-update header unmounts keep the visit claim alive.
retainVisitClaim()

watch(
  [activeVisitKey, syncPageview],
  ([nextVisitKey, pageview]) => {
    if (!nextVisitKey || (retainedVisitKey && retainedVisitKey !== nextVisitKey))
      releaseVisitClaim()
    if (nextVisitKey && pageview)
      retainVisitClaim()
  },
  { flush: 'pre' },
)

onBeforeUnmount(() => {
  releaseVisitClaim()
})
</script>

<template>
  <AsyncYunWaline v-bind="$attrs">
    <template v-for="(_, slotName) in $slots" :key="slotName" #[slotName]="slotProps">
      <slot :name="slotName" v-bind="slotProps || {}" />
    </template>
  </AsyncYunWaline>
</template>
