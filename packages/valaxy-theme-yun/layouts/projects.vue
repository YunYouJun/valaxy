<script setup lang="ts">
import { useFrontmatter, useSiteConfig } from 'valaxy'

// layout
const siteConfig = useSiteConfig()
const fm = useFrontmatter()
</script>

<template>
  <YunLayoutWrapper>
    <RouterView v-slot="slotProps">
      <component :is="slotProps?.Component" v-if="slotProps?.Component">
        <template #main>
          <div flex="~ col" class="w-full">
            <YunProjects />
            <YunSponsor class="mt-4" />
            <YunComment
              v-if="siteConfig.comment.enable && fm.comment !== false"
              class="max-w-4xl m-auto"
            />
          </div>
        </template>
      </component>
      <main v-else id="valaxy-main-content" tabindex="-1" flex="~ col" class="w-full">
        <YunProjects />
        <YunSponsor class="mt-4" />
        <YunComment
          v-if="siteConfig.comment.enable && fm.comment !== false"
          class="max-w-4xl m-auto"
        />
      </main>
    </RouterView>
  </YunLayoutWrapper>
</template>
