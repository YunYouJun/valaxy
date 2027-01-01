import antfu from '@antfu/eslint-config'

export default antfu(
  {
    vue: {
      a11y: true,
    },
    ignores: [
      'cache',
      'dist',
      '**/public',
      'packages/valaxy/index.d.ts',
      // Reviewed upstream distribution snapshots; see vendor/README.md.
      'packages/valaxy/vendor',
      // generated
      '**/.valaxy/**',
      // Local HyperFrames video projects (kept off git; checked with `hyperframes lint`).
      'promo',
      // Interrupted integration test fixtures written under test/fixtures.
      'test/fixtures/.publishing-build-*',
      'test/fixtures/valaxy-*',
    ],
    rules: {
      'no-dupe-keys': 'off',
      'e18e/prefer-static-regex': 'off',
      // Keep keyboard & focus rules at error; scope unrelated pre-existing vue-a11y findings to warn.
      'vue-a11y/click-events-have-key-events': 'error',
      'vue-a11y/interactive-supports-focus': 'error',
      'vue-a11y/alt-text': 'warn',
      'vue-a11y/anchor-has-content': 'warn',
      'vue-a11y/heading-has-content': 'warn',
      'vue-a11y/label-has-for': 'warn',
      'vue-a11y/no-aria-hidden-on-focusable': 'warn',
      'vue-a11y/no-static-element-interactions': 'warn',
    },
  },
  {
    files: ['**/*.md'],
    rules: {
      'style/no-trailing-spaces': 'off',
    },
  },
  {
    files: [
      'demo/**/pages/**/*.md',
      'docs/pages/**/*.md',
      'packages/create-valaxy/template-blog/pages/**/*.md',
      'packages/valaxy-theme-yun/docs/**/*.md',
    ],
    rules: {
      // Valaxy markdown files use YAML frontmatter with `#` comments
      // that ESLint incorrectly interprets as H1 headings
      'markdown/no-multiple-h1': 'off',
      // Valaxy uses `{lang="..."}` heading attributes that affect anchor IDs
      // in ways the ESLint rule doesn't understand
      'markdown/no-missing-link-fragments': 'off',
      // Demo/test files may contain intentional empty images for testing
      'markdown/no-empty-images': 'off',
      // Content files may intentionally omit alt text for testing purposes
      'markdown/require-alt-text': 'off',
    },
  },
  {
    files: ['**/*.ts'],
    rules: {
      'regexp/no-super-linear-backtracking': 'warn',
      'regexp/no-unused-capturing-group': 'warn',
      'regexp/no-dupe-disjunctions': 'warn',
      'regexp/optimal-quantifier-concatenation': 'warn',
    },
  },
  {
    files: ['packages/create-valaxy/**/*'],
    rules: {
      'pnpm/json-enforce-catalog': 'off',
    },
  },
  {
    files: ['packages/create-valaxy/package.json'],
    rules: {
      // pnpm applies `files` patterns in order: exclusions must follow includes.
      'jsonc/sort-array-values': 'off',
    },
  },
)
