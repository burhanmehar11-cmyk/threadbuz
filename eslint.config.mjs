import js from '@eslint/js';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';
import tseslint from 'typescript-eslint';

const NO_MARKUP = [
  { selector: 'JSXAttribute[name.name="dangerouslySetInnerHTML"]', message: 'Text is never markup.' },
  { selector: 'AssignmentExpression[left.property.name=/^(inner|outer)HTML$/]', message: 'Text is never markup.' },
];

export default tseslint.config(
  { ignores: ['.vercel/**', '**/dist/**', '**/node_modules/**', 'prototype/**', 'docs/**', 'var/**', 'test-results/**', 'playwright-report/**', 'coverage/**', 'apps/web/public/**'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['**/*.{ts,tsx}'],
    languageOptions: { parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname } },
    rules: {
      '@typescript-eslint/no-floating-promises': ['error', { allowForKnownSafeCalls: [{ from: 'package', package: 'node:test', name: ['test', 'it', 'describe'] }] }],
      '@typescript-eslint/no-misused-promises': ['error', { checksVoidReturn: { attributes: false } }],
      '@typescript-eslint/await-thenable': 'error',
      '@typescript-eslint/switch-exhaustiveness-check': 'error',
      '@typescript-eslint/consistent-type-imports': ['error', { fixStyle: 'inline-type-imports' }],
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrors: 'none' }],
      '@typescript-eslint/no-non-null-assertion': 'off',
      eqeqeq: 'error',
      'no-console': ['error', { allow: ['error'] }],
    },
  },
  {
    files: ['scripts/**', 'packages/db/src/cli.ts', 'apps/server/src/{cli,seed}.ts', 'infra/**', 'tests/**', 'apps/web/site/**', '**/build*.ts'],
    languageOptions: { globals: globals.node },
    rules: { 'no-console': 'off' },
  },
  {
    files: ['apps/web/**/*.{ts,tsx}'],
    plugins: { 'react-hooks': reactHooks },
    languageOptions: { globals: globals.browser },
    rules: {
      ...reactHooks.configs.recommended.rules,
      'no-restricted-imports': ['error', { patterns: [{ group: ['@threadbuz/db', '@threadbuz/server', '**/server/**', 'node:*'], message: 'Browser code uses only @threadbuz/contracts.' }] }],
      'no-restricted-syntax': ['error', ...NO_MARKUP],
    },
  },
  {
    // Public pages are finished HTML whose parts start separately in the browser.
    files: ['apps/web/src/marketing/**/*.tsx'],
    rules: {
      'no-restricted-syntax': [
        'error',
        ...NO_MARKUP,
        { selector: 'JSXAttribute[name.name="style"]', message: 'The content policy blocks inline styles in finished HTML. Use a class.' },
        { selector: 'CallExpression[callee.name="useId"]', message: 'Parts of one page would get the same id. Name it instead.' },
      ],
    },
  },
  { files: ['apps/web/vite.config.ts', 'apps/web/site/**', 'apps/web/test/**'], languageOptions: { globals: globals.node }, rules: { 'no-restricted-imports': 'off' } },
  {
    files: ['packages/contracts/src/**/*.ts'],
    ignores: ['packages/contracts/src/zod.ts'],
    rules: { 'no-restricted-imports': ['error', { paths: [{ name: 'zod', message: 'Import it from ./zod.ts, which prepares it for the content policy.' }] }] },
  },
  // Values reach SQL only as parameters: raw query() calls stay inside the database package and tests.
  {
    files: ['apps/server/src/modules/**/*.ts'],
    rules: { 'no-restricted-syntax': ['error', { selector: 'CallExpression[callee.property.name="query"]', message: 'Use the sql tag through Db.' }] },
  },
);
