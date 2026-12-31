import js from '@eslint/js'
import globals from 'globals'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import tseslint from 'typescript-eslint'
import { defineConfig, globalIgnores } from 'eslint/config'

export default defineConfig([
  globalIgnores([
    'dist',
    // React Native / Metro require CommonJS configs
    'packages/mobile/babel.config.js',
    'packages/mobile/metro.config.js',
  ]),
  {
    files: ['**/*.{js,jsx,ts,tsx}'],
    extends: [
      js.configs.recommended,
      ...tseslint.configs.recommended,
      reactHooks.configs.flat.recommended,
      reactRefresh.configs.vite,
    ],
    languageOptions: {
      ecmaVersion: 2020,
      globals: globals.browser,
      parserOptions: {
        ecmaVersion: 'latest',
        ecmaFeatures: { jsx: true },
        sourceType: 'module',
      },
    },
    rules: {
      'no-unused-vars': 'off',
      '@typescript-eslint/no-unused-vars': ['error', { varsIgnorePattern: '^[A-Z_]', argsIgnorePattern: '^_' }],
      // Pre-existing `any` usage in api/worker for dynamic JSON / DB / migration
      // payloads is too widespread to type properly in one pass. Downgrade to a
      // warning so it's still surfaced without blocking CI. Track-and-fix later.
      '@typescript-eslint/no-explicit-any': 'warn',
      'no-restricted-syntax': ['error', {
        selector: "TaggedTemplateExpression[tag.name='sql'] TemplateElement[value.raw=/ANY\\($/]",
        message: 'Drizzle spreads a list into ($1, $2), which Postgres refuses after ANY. Use inArray(column, list).',
      }],
    },
  },
])
