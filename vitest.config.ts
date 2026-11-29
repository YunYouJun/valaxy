import { availableParallelism } from 'node:os'
import process from 'node:process'
import vue from '@vitejs/plugin-vue'
import { configDefaults, defineConfig } from 'vitest/config'
import { createCoverComponentsPlugin } from './packages/valaxy/node/plugins/coverComponents'

const demoDistTests = ['test/build/demo.test.ts', 'test/build/fuse.test.ts']
const slowIntegrationTests = [
  'test/publishing-artifacts.test.ts',
  'test/release.test.ts',
  'test/excerpt-assets.test.ts',
  'test/onboarding-cleanup.test.ts',
  'test/build/**',
]
const runDemoDistTests = process.env.VALAXY_TEST_DEMO_DIST === '1'
const runUnitTestsOnly = process.env.VALAXY_TEST_UNIT === '1'
const excludedTests = [
  ...demoDistTests,
  ...runUnitTestsOnly ? slowIntegrationTests : [],
]

export default defineConfig({
  plugins: [vue(), createCoverComponentsPlugin([])],
  test: {
    // Integration tests also start TypeDoc/Vite/tsx children; bound CPU and memory use while avoiding subprocess starvation.
    maxWorkers: process.env.CI ? 3 : Math.min(6, Math.max(4, Math.floor(availableParallelism() / 2))),
    deps: {
      optimizer: {
        ssr: {
          include: ['@vue', '@vueuse'],
        },
      },
    },

    include: runDemoDistTests ? demoDistTests : ['test/**/*.test.ts'],
    ...runDemoDistTests ? {} : { exclude: [...configDefaults.exclude, ...excludedTests] },
  },
})
