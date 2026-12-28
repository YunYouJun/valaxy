<script setup lang="ts">
import { useI18n } from 'vue-i18n'

const { t } = useI18n()
</script>

<template>
  <span class="VABadge experimental">
    <span class="i-ri-flask-line" aria-hidden="true" />
    {{ t('theme.experimental') }}
  </span>
</template>

<style scoped>
.experimental {
  display: inline-flex;
  white-space: nowrap;
  letter-spacing: normal;
  align-items: center;
  gap: 0.25em;
  padding: 0.1em 0.6em;
  border-radius: 0.5em;
  background: color-mix(in srgb, #e99b16 15%, transparent);
  color: #915000;
  font-size: 0.8125rem;
  font-weight: 600;
  line-height: 1.65;
  vertical-align: middle;
}

:is(h2, h3, h4) > .experimental {
  position: relative;
  top: -0.15em;
}

.dark .experimental {
  color: #ffca72;
}
</style>
