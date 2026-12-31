// Lint for the phone app: the rules of the web's config (apps/web/eslint.config.js), for TypeScript.
const js = require('@eslint/js')
const react = require('eslint-plugin-react')
const reactHooks = require('eslint-plugin-react-hooks')
const globals = require('globals')
const ts = require('typescript-eslint')

const unused = { argsIgnorePattern: '^_', varsIgnorePattern: '^_', ignoreRestSiblings: true }

module.exports = [
  { ignores: ['node_modules/**', 'dist/**', 'coverage/**', '.expo/**', 'android/**', 'ios/**', 'expo-env.d.ts'] },
  { linterOptions: { reportUnusedDisableDirectives: 'error' } },
  js.configs.recommended,
  ...ts.configs.recommended.map((c) => ({ ...c, files: ['**/*.{ts,tsx}'] })),
  {
    files: ['**/*.{ts,tsx}'],
    plugins: { react, 'react-hooks': reactHooks },
    settings: { react: { version: 'detect' } },
    rules: {
      ...react.configs.recommended.rules,
      ...react.configs['jsx-runtime'].rules,
      'react/no-unescaped-entities': ['error', { forbid: ['>', '}'] }], // apostrophes in JSX text are fine
      'react/prop-types': 'off', // TypeScript checks them
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'error', // left out on purpose: say why, next to it
      '@typescript-eslint/no-unused-vars': ['error', unused],
      '@typescript-eslint/no-explicit-any': 'error', // the shapes of the tables are in src/data/rows.ts
      'no-console': ['error', { allow: ['warn', 'error'] }],
      eqeqeq: ['error', 'always', { null: 'ignore' }],
      'no-restricted-properties': ['error', { property: 'localeCompare', message: 'The phone builds a new comparer in Java for every pair. Use compareText (dates, times, ids) or compareNames (names) from @lifetrack/utils.' }],
    },
  },
  {
    // Tests hand a function no more of a row than it reads.
    files: ['tests/**/*.{ts,tsx}', 'tests-rn/**/*.{ts,tsx}'],
    rules: {
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/no-require-imports': 'off', // jest.mock factories run before any import
      'react/display-name': 'off',
      'react/jsx-key': 'off', // elements in it.each tables are not lists on a screen
    },
  },
  {
    files: ['e2e/**/*.mjs'], // run by Node, beside the app: apps/mobile/e2e/README.md
    languageOptions: { globals: globals.node },
  },
  {
    files: ['*.config.js', 'plugins/**/*.js'],
    languageOptions: { sourceType: 'commonjs', globals: globals.node },
  },
]
