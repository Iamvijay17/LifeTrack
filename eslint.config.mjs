// Lint for the code that is neither of the two apps: the shared packages, the MCP server, the Edge Functions, the database tests and the scripts. The rules are
// those of the apps (apps/web/eslint.config.js, apps/mobile/eslint.config.js), which have their own files because they lint React.
import js from '@eslint/js'
import globals from 'globals'
import ts from 'typescript-eslint'

const unused = { argsIgnorePattern: '^_', varsIgnorePattern: '^_', ignoreRestSiblings: true }

export default [
  // .claude holds other checkouts of this repository (git worktrees). The two folders in _shared are copies of the packages: scripts/sync-function-core.mjs writes them.
  { ignores: ['apps/web/**', 'apps/mobile/**', '.claude/**', '**/dist/**', '**/coverage/**', 'supabase/functions/_shared/auto/**', 'supabase/functions/_shared/utils/**'] },
  { linterOptions: { reportUnusedDisableDirectives: 'error' } },
  js.configs.recommended,
  ...ts.configs.recommended.map((c) => ({ ...c, files: ['**/*.ts'] })),
  {
    files: ['**/*.{js,mjs,ts}'],
    // The shared code runs in a browser, on the phone, in Node and in Deno, so it may only use names that all of them know: `document` or `process` would stop one of them.
    languageOptions: { globals: globals['shared-node-browser'] },
    rules: {
      'no-unused-vars': ['error', unused],
      'no-console': ['error', { allow: ['warn', 'error'] }],
      eqeqeq: ['error', 'always', { null: 'ignore' }],
    },
  },
  { files: ['**/*.ts'], rules: { 'no-unused-vars': 'off', '@typescript-eslint/no-unused-vars': ['error', unused], '@typescript-eslint/no-explicit-any': 'error' } },
  { files: ['supabase/functions/**'], languageOptions: { globals: { Deno: 'readonly' } } },
  { files: ['**/scripts/**', '**/tests/**', 'apps/mcp-server/**', '**/*.config.{mjs,ts}'], languageOptions: { globals: globals.node } },
  // What a script, a test or an Edge Function prints is its result or its log.
  { files: ['**/scripts/**', '**/tests/**', 'supabase/functions/**'], rules: { 'no-console': 'off' } },
  // Tests hand a function no more of a row than it reads.
  { files: ['**/tests/**/*.ts', '**/*.test.ts'], rules: { '@typescript-eslint/no-explicit-any': 'off' } },
]
