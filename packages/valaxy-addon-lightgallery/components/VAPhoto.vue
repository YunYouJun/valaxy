<script lang="ts" setup>
import type { Photo } from 'valaxy'
import { escapeHtml } from 'valaxy'
import { computed } from 'vue'

const props = defineProps<{
  photo: Photo
}>()

const subHtml = computed(() => {
  return `<h4>${escapeHtml(props.photo.caption ?? '')}</h4><p>${escapeHtml(props.photo.desc ?? '')}</p>`
})
</script>

<template>
  <figure class="va-photo-list-item">
    <button
      type="button"
      class="va-photo-trigger"
      :data-src="photo.src"
      :data-sub-html="subHtml"
      :aria-label="photo.caption || photo.desc || photo.src"
    >
      <img class="va-photo-list-cover" :src="photo.src" loading="lazy" :alt="photo.caption">
    </button>
    <figcaption class="yun-title-effects text-$va-c-text op-80 hover:op-100">
      {{ photo.caption }}
    </figcaption>
  </figure>
</template>

<style lang="scss">
.va-photo-list-item {
  display: inline-flex;
  position: relative;
  width: 15rem;
  margin: 1.8rem;

  .va-photo-trigger {
    display: inline-flex;
    width: 100%;
    padding: 0;
    border: 0;
    background: transparent;
    cursor: pointer;

    &:focus-visible {
      outline: 2px solid var(--va-c-primary, currentColor);
      outline-offset: 2px;
    }
  }

  img {
    box-sizing: border-box;
    vertical-align: bottom;
    display: inline-flex;
    border: 0.25rem solid white;
    box-shadow: 0 8px 10px rgba(#000, 0.1);
    width: 100%;
    height: 10rem;
    object-fit: cover;
    background-color: #eee;
  }

  figcaption {
    position: absolute;
    bottom: -2.2rem;
    display: block;
    text-align: center;
    width: 100%;
    font-size: 0.9rem;
  }
}
</style>
