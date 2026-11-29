<script lang="ts" setup>
import { getAddonModule, isEmptyAddon, useRuntimeConfig } from 'valaxy'
import * as addonWalineModule from 'valaxy-addon-waline'
import { computed, getCurrentInstance, onBeforeUnmount, onMounted, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { useRoute } from 'vue-router'

const props = withDefaults(defineProps<{
  sync?: boolean
}>(), {
  sync: true,
})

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
const syncPageview = computed(() => walineOptions.value?.pageview ?? false)
const syncComment = computed(() => walineOptions.value?.comment ?? false)
const syncLang = computed(() => (typeof walineOptions.value?.lang === 'string' ? walineOptions.value.lang : ''))

const routeVisitPath = computed(() => route.path.replace(/\/$/, '') || '/')
const effectivePath = computed(() => {
  const options = walineOptions.value
  if (options && typeof options.path === 'string' && options.path)
    return options.path
  return routeVisitPath.value
})

const { t } = useI18n()

let activeVisitKey = ''
let cleanupPageviewClaim: (() => void) | undefined
let cleanupCommentSync: (() => void) | undefined

function releasePageviewClaim() {
  cleanupPageviewClaim?.()
  cleanupPageviewClaim = undefined
}

function releaseCommentSync() {
  cleanupCommentSync?.()
  cleanupCommentSync = undefined
}

function runMetaSync() {
  const prevCommentCleanup = cleanupCommentSync
  cleanupCommentSync = undefined

  const options = walineOptions.value
  const serverURL = syncServerURL.value
  const currentPath = effectivePath.value
  // Track route visit separately from custom `options.path` so navigating between routes
  // that share a counter path never reuses the prior page's visit claim.
  const visitKey = props.sync && serverURL ? `${serverURL}|${routeVisitPath.value}|${currentPath}` : ''

  if (!visitKey || (activeVisitKey && activeVisitKey !== visitKey)) {
    releasePageviewClaim()
    prevCommentCleanup?.()
    activeVisitKey = ''
  }

  try {
    if (!visitKey || !options || isEmptyAddon(addonWalineModule))
      return

    activeVisitKey = visitKey
    const mod = getAddonModule<typeof import('valaxy-addon-waline')>(addonWalineModule)
    if (typeof mod.syncWalineMetaCounts !== 'function')
      return

    const ownerApp = mod.bindWalineAppVisitScope?.(currentApp, route)
    const baseOptions = {
      ...options,
      serverURL,
    } as Parameters<typeof mod.syncWalineMetaCounts>[0]

    if (options.pageview) {
      const prevPageviewCleanup = cleanupPageviewClaim
      cleanupPageviewClaim = undefined
      try {
        cleanupPageviewClaim = mod.syncWalineMetaCounts({ ...baseOptions, comment: false }, currentPath, routeVisitPath.value, ownerApp)
      }
      finally {
        // Release the prior handle after acquiring the next claim so active/failed visit ownership survives same-visit updates.
        prevPageviewCleanup?.()
      }
    }
    else if (cleanupPageviewClaim) {
      const prevPageviewCleanup = cleanupPageviewClaim
      cleanupPageviewClaim = undefined
      try {
        // Detach stale pageview selectors while preserving single-increment visit ownership when toggled off mid-visit.
        cleanupPageviewClaim = mod.retainWalinePageviewVisit?.(serverURL, currentPath, routeVisitPath.value, ownerApp)
      }
      finally {
        prevPageviewCleanup?.()
      }
    }

    if (options.comment)
      cleanupCommentSync = mod.syncWalineMetaCounts({ ...baseOptions, pageview: false }, currentPath, routeVisitPath.value, ownerApp)
  }
  finally {
    if (activeVisitKey === visitKey)
      prevCommentCleanup?.()
  }
}

onMounted(() => {
  runMetaSync()
})

watch(
  [() => props.sync, syncServerURL, syncPageview, syncComment, syncLang, routeVisitPath, effectivePath],
  () => {
    if (typeof window !== 'undefined')
      runMetaSync()
  },
  { flush: 'post' },
)

onBeforeUnmount(() => {
  activeVisitKey = ''
  releasePageviewClaim()
  releaseCommentSync()
})
</script>

<template>
  <div v-if="addonWaline && addonWaline.options" class="inline-flex gap-4" text="sm" h="5">
    <div
      v-if="addonWaline.options.pageview" inline-flex justify="center" items="center"
      :title="t('post.pageview_count')"
    >
      <div inline-flex i-ri-eye-line />
      <span
        :key="`pageview-${effectivePath}`"
        ml-1 inline-flex class="waline-pageview-count op-80"
        :data-path="effectivePath"
      />
    </div>
    <div
      v-if="addonWaline.options.comment" inline-flex justify="center" items="center"
      :title="t('post.comment_count')"
    >
      <div inline-flex i-ri-chat-4-line />
      <span
        :key="`comment-${effectivePath}`"
        ml-1 inline-flex class="waline-comment-count op-80"
        :data-path="effectivePath"
      />
    </div>
  </div>
</template>
