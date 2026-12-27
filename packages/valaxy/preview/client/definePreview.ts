import type { PreviewDraft } from 'valaxy/preview/protocol'
import type { Component, PropType } from 'vue'
import type { PreviewTarget } from './receiver'
import { computed, defineComponent, h, shallowRef } from 'vue'
import PreviewDocument from './PreviewDocument.vue'

export type PreviewRegistry = Record<string, { component: Component, props: Record<string, string[]> }>

/** Adapt a precompiled theme presentation component without mounting the site application. */
export function definePreview(shell: Component) {
  return defineComponent({
    props: {
      theme: { type: Object, required: true },
      images: { type: Array as PropType<string[]>, required: true },
      registry: { type: Object as PropType<PreviewRegistry>, default: () => ({}) },
    },
    setup(props, { expose }) {
      const view = shallowRef<PreviewTarget & { diagnostics: string[] }>()
      expose({
        render: (draft: PreviewDraft) => view.value!.render(draft),
        clear: () => view.value!.clear(),
        diagnostics: computed(() => view.value?.diagnostics ?? []),
      })
      return () => h(PreviewDocument, { ...props, shell, ref: view })
    },
  })
}
