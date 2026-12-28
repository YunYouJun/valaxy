<script setup lang="ts">
import { watchEffect } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute } from 'vue-router'

const { t } = useI18n()
const route = useRoute()

// Keep the font out of the shared layout's SSG preload links.
if (!import.meta.env.SSR) {
  watchEffect(() => {
    if (route.meta.frontmatter?.end === false)
      void import('@fontsource/literata/latin-400-italic.css')
  })
}
</script>

<template>
  <Layout>
    <RouterView v-slot="{ Component }">
      <component :is="Component">
        <template #main-content-after>
          <div v-if="!route.meta.frontmatter?.api" class="prose dark:prose-invert mx-auto w-full max-w-4xl mb-4">
            <h2 :id="t('post.contributors')" class="mt-4!">
              <a :href="`#${t('post.contributors')}`" class="header-anchor" />
              <span>
                {{ t('post.contributors') }}
              </span>
            </h2>
            <GitLogContributor class="not-prose" />
          </div>
        </template>
      </component>
    </RouterView>
  </Layout>
</template>
