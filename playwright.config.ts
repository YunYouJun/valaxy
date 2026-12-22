import fs from 'node:fs'
import process from 'node:process'
import { defineConfig, devices } from '@playwright/test'
import { env, ports } from './e2e/env'

const suite = process.env.PLAYWRIGHT_SUITE || 'all'
const includeDocs = suite === 'all' || suite === 'docs'
const includeYun = suite === 'all' || suite === 'yun'

// These tests edit pages watched by the same Yun dev server.
const yunFileTests = '**/theme-yun/{hmr,hmr-list,print}.spec.ts'

/**
 * Read environment variables from file.
 * https://github.com/motdotla/dotenv
 */
// require('dotenv').config();

/**
 * See https://playwright.dev/docs/test-configuration.
 */
export default defineConfig({
  expect: {
    timeout: 10000,
  },

  testDir: './e2e',
  /* Run tests in files in parallel */
  fullyParallel: true,
  /* Fail the build on CI if you accidentally left test.only in the source code. */
  forbidOnly: !!process.env.CI,
  /* Retry on CI only */
  retries: process.env.CI ? 2 : 0,
  /* Opt out of parallel tests on CI. */
  workers: process.env.CI ? 2 : undefined,
  /* Reporter to use. See https://playwright.dev/docs/test-reporters */
  reporter: [['list'], ['html', { open: 'never' }]],
  /* Shared settings for all the projects below. See https://playwright.dev/docs/api/class-testoptions. */
  use: {
    locale: 'zh-CN',
    // set timezone for test
    timezoneId: 'Asia/Shanghai',

    /* Base URL to use in actions like `await page.goto('/')`. */
    // baseURL: 'http://127.0.0.1:3000',

    // docs
    baseURL: env.docs,

    /* Collect trace when retrying the failed test. See https://playwright.dev/docs/trace-viewer */
    trace: 'on-first-retry',

    // 全局网络拦截设置 - 为所有测试自动拦截特定 URL
    extraHTTPHeaders: {
      // 可以在这里添加全局请求头
    },
  },

  /* Configure projects for major browsers */
  projects: [
    {
      name: 'chromium',
      testMatch: [
        ...includeDocs ? ['**/e2e/docs/search.spec.ts'] : [],
        ...includeYun ? ['**/e2e/theme-yun/**/*.spec.ts', '**/e2e/valaxy/**/*.spec.ts', '**/e2e/create-valaxy/**/*.spec.ts'] : [],
      ],
      // Static HTML, hydration, and footnote tooltips run against production preview.
      testIgnore: [
        yunFileTests,
        '**/*.ssg.spec.ts',
        '**/footnote-tooltip.spec.ts',
      ],
      use: { ...devices['Desktop Chrome'] },
    },
    ...includeYun
      ? [
          {
            name: 'yun-file-edits',
            testMatch: yunFileTests,
            workers: 1,
            use: { ...devices['Desktop Chrome'] },
          },
          {
            name: 'yun-footnote-desktop',
            testDir: './e2e/theme-yun',
            testMatch: '**/footnote-tooltip.spec.ts',
            use: { ...devices['Desktop Chrome'], baseURL: env['theme-yun'] },
          },
          {
            name: 'yun-footnote-mobile',
            testDir: './e2e/theme-yun',
            testMatch: '**/footnote-tooltip.spec.ts',
            use: { ...devices['iPhone 13'], defaultBrowserType: 'chromium' as const, baseURL: env['theme-yun'] },
          },
        ]
      : [],

    // {
    //   name: 'firefox',
    //   use: { ...devices['Desktop Firefox'] },
    // },

    // {
    //   name: 'webkit',
    //   use: { ...devices['Desktop Safari'] },
    // },

    /* Test against mobile viewports. */
    // {
    //   name: 'Mobile Chrome',
    //   use: { ...devices['Pixel 5'] },
    // },
    // {
    //   name: 'Mobile Safari',
    //   use: { ...devices['iPhone 13'] },
    // },

    /* Test against branded browsers. */
    // {
    //   name: 'Microsoft Edge',
    //   use: { ...devices['Desktop Edge'], channel: 'msedge' },
    // },
    // {
    //   name: 'Google Chrome',
    //   use: { ...devices['Desktop Chrome'], channel: 'chrome' },
    // },
  ],

  /* Run your local dev server before starting the tests */
  webServer: [
    ...includeDocs
      ? [{
          command: `pnpm -C docs exec valaxy --port ${ports.docs}`,
          url: env.docs,
          reuseExistingServer: false,
        }]
      : [],
    ...includeYun
      ? [
          {
            command: `pnpm -C demo/yun run serve --port ${ports['theme-yun']} --strictPort`,
            url: env['theme-yun'],
            reuseExistingServer: false,
          },
          {
            command: `pnpm -C demo/yun exec valaxy --port ${ports['theme-yun-dev']}`,
            url: env['theme-yun-dev'],
            reuseExistingServer: false,
          },
          // valaxy-blog is an optional local checkout used by create-valaxy tests
          ...fs.existsSync('valaxy-blog')
            ? [{
                command: `pnpm -C valaxy-blog dev --port ${ports['create-valaxy']}`,
                url: env['create-valaxy'],
                reuseExistingServer: false,
              }]
            : [],
        ]
      : [],
  ],
})
