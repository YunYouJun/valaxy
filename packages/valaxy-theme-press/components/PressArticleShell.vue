<script setup lang="ts">
import { provide } from 'vue'

defineProps<{ title?: string }>()

provide('valaxy-has-main', true)
</script>

<template>
  <main id="valaxy-main-content" tabindex="-1" class="press-article-main w-full">
    <article class="press-article max-w-7xl m-auto" p="x-6" w="full">
      <header class="press-article-header pt-20 xl:pb-10 text-center">
        <h1
          class="
            text-3xl
            leading-9
            font-extrabold
            tracking-tight
            sm:text-4xl sm:leading-10
            md:text-5xl md:leading-14
            mb-4
          "
        >
          {{ title }}
        </h1>
        <slot name="meta" />
      </header>

      <div
        class="
          press-article-body
          xl:grid xl:grid-cols-12 xl:gap-x-6
          pb-16
          xl:pb-20
        "
        style="grid-template-rows: auto 1fr"
      >
        <slot name="author" />
        <div class="press-article-content xl:pb-0 xl:col-span-8 xl:row-span-2">
          <slot />
        </div>
        <slot name="footer" />
      </div>
    </article>
  </main>
</template>

<style scoped>
.press-article-body {
  border-top: 1px solid var(--pr-c-divider-light);
}

@media (width < 1280px) {
  .press-article-body {
    border-top: 0;
  }

  .press-article-content {
    border-top: 1px solid var(--pr-c-divider-light);
  }
}
</style>
