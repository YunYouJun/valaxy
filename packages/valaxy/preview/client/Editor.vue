<script setup lang="ts">
import type { PreviewManifest } from 'valaxy/preview/host'
import type { PreviewSite } from './editor'
import ValaxyLogo from 'valaxy/client/components/ValaxySvgLogo.vue'
import { computed, shallowRef, useTemplateRef } from 'vue'
import { useEditor } from './editor'
import './editor.css'

const props = defineProps<{
  manifest?: PreviewManifest
  sites?: PreviewSite[]
  sample?: string
}>()

const zh = (props.manifest?.site.lang || navigator.language).startsWith('zh')
const t = (en: string, cn: string) => zh ? cn : en
document.documentElement.lang = zh ? 'zh-CN' : 'en'
const initial = props.sample ?? t(`---
title: The quiet side of the hill
tags: [Walking, Spring]
---

## After the rain

The first drop landed on my notebook. By the time I looked up, the clouds had opened over the ridge.

::: tip Field note
Look for the old stone steps beside the **tea garden**.
:::

## On the way back

We reached the bridge just before dusk.[^1]

[^1]: The last bus leaves at seven.`, `---
title: 山那边的春天
tags: [散步, 山野]
---

## 雨停以后

第一滴水落在笔记本上。抬起头时，山脊上的云刚好散开，露出一条很窄的路。

::: tip 山路笔记
沿着**茶园**旁的石阶，一直走到溪边。
:::

## 下山

傍晚回到桥边，赶上了最后一班车。[^1]

[^1]: 末班车晚上七点发车。`)

const iframe = useTemplateRef<HTMLIFrameElement>('iframe')
const {
  source,
  path,
  appearance,
  selected,
  recipient,
  manifest,
  status,
  diagnostics,
  error,
  generation,
  select,
  approve,
  start,
  retry,
} = useEditor(iframe, initial, props.manifest, props.sites)

const compact = shallowRef(false)
const previewing = shallowRef(false)
const dialog = shallowRef<HTMLDialogElement>()
const address = shallowRef('')
const origin = location.origin
const statusText = computed(() => ({
  loading: t('Connecting…', '连接中…'),
  consent: t('Waiting for permission', '等待授权'),
  rendering: t('Rendering…', '渲染中…'),
  editing: t('Live preview', '实时预览'),
  error: t('Preview unavailable', '预览不可用'),
})[status.value])

function connect() {
  if (!address.value.trim())
    return
  dialog.value?.close()
  previewing.value = true
  select('custom', address.value.trim())
}
</script>

<template>
  <div class="studio" :data-mode="appearance" :data-previewing="previewing">
    <header class="studio-bar">
      <h1><ValaxyLogo aria-hidden="true" />Valaxy <span>Playground</span></h1>
      <div v-if="sites" class="sites">
        <div class="switch">
          <button
            v-for="site in sites" :key="site.label" type="button" :aria-pressed="selected === site.label"
            @click="select(site.label, site.manifest)"
          >
            {{ site.label }}
          </button>
        </div>
        <button type="button" class="connect" :aria-pressed="selected === 'custom'" @click="dialog?.showModal()">
          <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M12 5v14M5 12h14" /></svg>
          {{ t('Connect site', '连接站点') }}
        </button>
      </div>
      <strong v-else>{{ manifest?.site.title || props.manifest?.site.title }}</strong>
      <label class="mode">
        <svg aria-hidden="true" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" /><path d="M12 3a9 9 0 0 1 0 18Z" fill="currentColor" /></svg>
        <select v-model="appearance" :aria-label="t('Appearance', '外观')">
          <option value="auto">{{ t('System', '系统') }}</option>
          <option value="light">{{ t('Light', '浅色') }}</option>
          <option value="dark">{{ t('Dark', '深色') }}</option>
        </select>
      </label>
    </header>

    <div class="mobile-tabs switch">
      <button type="button" :aria-pressed="!previewing" @click="previewing = false">
        {{ t('Edit', '编辑') }}
      </button>
      <button type="button" :aria-pressed="previewing" @click="previewing = true">
        {{ t('Preview', '预览') }}
      </button>
    </div>

    <main class="workspace">
      <section class="source-pane">
        <div class="tools">
          <h2>
            <svg viewBox="0 0 24 24"><path d="M14 5l5 5M4 20l5-1L21 7l-5-5L4 14Z" /></svg>
            Markdown
          </h2>
          <input
            v-model="path" :disabled="!manifest" :aria-label="t('Publish path', '文章发布路径')" :title="t('Publish path', '文章发布路径')"
            autocomplete="off" autocapitalize="off" spellcheck="false"
          >
        </div>
        <textarea
          v-model="source" aria-label="Markdown" autocomplete="off" autocorrect="off" autocapitalize="off"
          spellcheck="false" :placeholder="t('Start writing…', '写下第一行…')"
        />
        <footer>
          <span>{{ source.length.toLocaleString() }} {{ t('characters', '字符') }}</span>
          <span>{{ t('Session only · Reload clears the draft', '仅保留在本页，刷新后清空') }}</span>
        </footer>
      </section>

      <section class="preview-pane">
        <div class="tools">
          <h2>
            <svg viewBox="0 0 24 24"><path d="M2 12Q12-4 22 12 12 28 2 12Z" /><circle cx="12" cy="12" r="3" /></svg>
            {{ t('Preview', '预览') }}
          </h2>
          <span v-if="recipient && selected === 'custom'" class="recipient">{{ recipient }}</span>
          <div class="devices switch">
            <button type="button" :aria-pressed="!compact" :aria-label="t('Full width', '完整宽度')" @click="compact = false">
              <svg viewBox="0 0 24 24"><rect x="2" y="3" width="20" height="14" rx="2" /><path d="M7 21h10m-5 0v-4" /></svg>
            </button>
            <button type="button" :aria-pressed="compact" :aria-label="t('Phone width', '手机宽度')" @click="compact = true">
              <svg viewBox="0 0 24 24"><rect x="6" y="2" width="12" height="20" rx="2" /><path d="M11 18h2" /></svg>
            </button>
          </div>
          <button type="button" :aria-label="t('Reconnect', '重新连接')" @click="retry">
            <svg viewBox="0 0 24 24"><path d="M20 10A8 8 0 1 0 19 16M20 4v6h-6" /></svg>
          </button>
        </div>
        <div class="canvas" :class="{ compact }">
          <iframe
            :key="generation" ref="iframe" :title="t('Draft preview', '草稿预览')"
            :class="{ concealed: status !== 'editing' && status !== 'rendering' }"
          />
          <div v-if="status === 'consent'" class="notice">
            <h3>{{ t('Share this draft?', '允许此站点读取草稿吗？') }}</h3>
            <b>{{ recipient }}</b>
            <p>{{ t('This site’s scripts can read the entire draft, its path and subsequent edits until you switch sites or reload.', '该站点的脚本将能读取整篇草稿、文章路径和后续编辑，直到切站或刷新。') }}</p>
            <button type="button" @click="start">
              {{ t('Cancel', '取消') }}
            </button>
            <button class="primary" type="button" @click="approve">
              {{ t('Share with this site', '允许此站点读取') }}
            </button>
          </div>
          <div v-else-if="status === 'error'" class="notice" role="alert">
            <h3>{{ statusText }}</h3>
            <p>{{ error }}</p>
            <template v-if="!manifest">
              <p>{{ t('Enable preview in valaxy.config.ts and rebuild the site.', '请在目标站点的 valaxy.config.ts 中开启预览，再重新构建。') }}</p>
              <code v-if="selected === 'custom'">preview: { enabled: true, allowedOrigins: ['{{ origin }}'] }</code>
              <p v-if="selected === 'custom'">
                {{ t('Allow this origin to fetch the manifest and embed the preview.', '静态托管服务还需允许此来源跨域读取清单并嵌入预览。') }}
              </p>
              <a :href="t('https://valaxy.site/guide/preview', 'https://valaxy.site/zh/guide/preview')" target="_blank" rel="noopener noreferrer">{{ t('Setup guide', '接入指南') }}</a>
            </template>
            <button type="button" class="primary" @click="retry">
              {{ t('Retry', '重试') }}
            </button>
          </div>
          <div v-else-if="status === 'loading'" class="notice">
            {{ statusText }}
          </div>
        </div>
        <details v-if="diagnostics.length">
          <summary>{{ t('Diagnostics', '诊断') }} ({{ diagnostics.length }})</summary>
          <ul>
            <li v-for="(note, i) in diagnostics" :key="i">
              {{ note }}
            </li>
          </ul>
        </details>
        <footer>
          <span role="status" :data-status="status">{{ statusText }}</span>
          <span v-if="manifest" :title="manifest.buildId">{{ manifest.theme.name }} {{ manifest.theme.version }}</span>
        </footer>
      </section>
    </main>

    <dialog ref="dialog">
      <form @submit.prevent="connect">
        <h3>{{ t('Connect a Valaxy site', '连接 Valaxy 站点') }}</h3>
        <label>
          {{ t('Site URL including its base, or a manifest URL', '含部署前缀的站点地址或 manifest 地址') }}
          <input v-model="address" type="url" placeholder="https://example.org/blog/" autocomplete="off" required autofocus>
        </label>
        <p>{{ t('We check the site’s preview capabilities first. You decide whether to share your draft.', '先检查站点的预览能力，确认后再发送草稿。') }}</p>
        <button type="button" @click="dialog?.close()">
          {{ t('Cancel', '取消') }}
        </button>
        <button class="primary" type="submit">
          {{ t('Connect', '连接') }}
        </button>
      </form>
    </dialog>
  </div>
</template>
