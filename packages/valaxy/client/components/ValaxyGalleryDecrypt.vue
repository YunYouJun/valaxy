<script lang="ts" setup>
import { useDecrypt } from 'valaxy'
import { computed, ref } from 'vue'
import ValaxyDecryptForm from './ValaxyDecryptForm.vue'

const props = defineProps<{
  encryptedPhotos: string
}>()

const password = ref('')
const decryptedContent = ref('')

const hasError = ref(false)

const { decrypt } = useDecrypt()
async function decryptContent() {
  const ciphertext = props.encryptedPhotos
  if (!ciphertext)
    return
  try {
    const result = await decrypt(password.value, ciphertext)
    decryptedContent.value = result || ''
  }
  catch (e) {
    hasError.value = true
    console.error(e)
  }
}

function encryptAgain() {
  decryptedContent.value = ''
  password.value = ''
  hasError.value = false
}

const photos = computed(() => JSON.parse(decryptedContent.value || '[]') || [])

defineExpose({
  photos,
})
</script>

<template>
  <div>
    <div v-if="!decryptedContent" w-full pt-14 pb-10>
      <ValaxyDecryptForm
        v-model="password"
        :has-error="hasError"
        input-class="w-full border pl-5 pr-11 py-3 rounded hover:shadow transition"
        submit-button-class="inline-flex items-center justify-center bg-transparent border-0 p-0 cursor-pointer absolute text-2xl right-3 text-gray hover:text-black rounded-full focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-current"
        @submit="decryptContent"
        @clear-error="hasError = false"
      />
    </div>
    <div v-else>
      <slot :photos="photos" />
      <div class="decrypt-action mb-8 sm:mb-0" w-full text-center mt-8>
        <button m-auto class="btn" font-bold @click="encryptAgain">
          Encrypt Again
        </button>
      </div>
    </div>
  </div>
</template>
