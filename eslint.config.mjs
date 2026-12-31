// Lint for the code that is not a page: the shared packages, the MCP server, the Edge Functions and the scripts. The rules are those of the two apps
// (apps/web/eslint.config.js, apps/mobile/eslint.config.js), which have their own files because they lint React.
import js from '@eslint/js'
import globals from 'globals'
import ts from 'typescript-eslint'

const unused = { argsIgnorePattern: '^_', varsIgnorePattern: '^_', ignoreRestSiblings: true }

export default [
  { ignores: ['apps/web/**', 'apps/mobile/**', '**/dist/**', '**/coverage/**', 'supabase/functions/_shared/auto/**', 'supabase/functions/_shared/utils/**'] },
  { linterOptions: { reportUnusedDisableDirectives: 'error' } },
  js.configs.recommended,
  ...ts.configs.recommended.map((c) => ({ ...c, files: ['**/*.ts'] })),
  {
    files: ['**/*.{js,mjs,ts}'],
    languageOptions: { globals: { ...globals.node, ...globals.browser, Deno: 'readonly' } },
    rules: {
      'no-unused-vars': ['error', unused],
      'no-console': ['error', { allow: ['warn', 'error'] }],
      eqeqeq: ['error', 'always', { null: 'ignore' }],
    },
  },
  { files: ['**/*.ts'], rules: { 'no-unused-vars': 'off', '@typescript-eslint/no-unused-vars': ['error', unused], '@typescript-eslint/no-explicit-any': 'error' } },
  { files: ['scripts/**', 'packages/*/tests/**', 'apps/mcp-server/**'], rules: { 'no-console': 'off' } },
]
