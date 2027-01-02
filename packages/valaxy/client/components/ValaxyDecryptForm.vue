<script lang="ts" setup>
import { useId } from 'vue'
import { useI18n } from 'vue-i18n'

withDefaults(defineProps<{
  hasError?: boolean
  hint?: string
  showHttpsWarning?: boolean
  inputClass?: string
  submitButtonClass?: string
}>(), {
  hasError: false,
  hint: '',
  showHttpsWarning: false,
  inputClass: 'w-full border border-solid dark:border-dark-100 pl-5 pr-11 py-3 rounded-full hover:shadow transition',
  submitButtonClass: 'inline-flex items-center justify-center bg-transparent border-0 p-0 text-gray/70 hover:text-gray transition cursor-pointer absolute text-2xl right-3 rounded-full focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-current',
})

const emit = defineEmits<{
  submit: []
  clearError: []
}>()

const password = defineModel<string>({ default: '' })

const { t } = useI18n()
const inputId = useId()
const errorId = `${inputId}-error`
</script>

<template>
  <form
    class="decrypt-password-container w-full sm:w-1/2"
    m-auto
    @submit.prevent="emit('submit')"
  >
    <div v-if="hint" class="mb-2 text-center text-xs" op="50">
      <div v-html="hint" />
    </div>

    <div flex-center relative>
      <!-- eslint-disable-next-line vue-a11y/label-has-for -- explicitly linked to input via dynamic :for="inputId" -->
      <label :for="inputId" class="sr-only">
        {{ t('post.decrypt_password') }}
      </label>
      <input
        :id="inputId"
        v-model="password"
        type="password"
        :placeholder="t('post.decrypt_password')"
        :aria-invalid="hasError ? 'true' : undefined"
        :aria-describedby="hasError ? errorId : undefined"
        :class="[inputClass, hasError && 'border-red']"
        @input="emit('clearError')"
      >
      <button
        type="submit"
        :class="submitButtonClass"
        :aria-label="t('post.decrypt')"
      >
        <span i-ri-arrow-right-circle-line aria-hidden="true" />
      </button>
    </div>

    <p
      v-if="hasError"
      :id="errorId"
      role="alert"
      class="mt-2 text-center text-sm text-red-600 dark:text-red-400"
    >
      {{ t('post.decrypt_error') }}
    </p>

    <div v-if="showHttpsWarning" class="mt-2 text-center text-xs" op="50">
      <a href="https://developer.mozilla.org/en-US/docs/Web/API/Web_Crypto_API" target="_blank">
        <span>Web Crypto API</span>
      </a> Only works in HTTPS
    </div>
  </form>
</template>
