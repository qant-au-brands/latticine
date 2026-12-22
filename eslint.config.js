import reactHooks from 'eslint-plugin-react-hooks';
import tseslint from 'typescript-eslint';

// What the linter checks: the two rules of React hooks, a name that is declared and never
// used, and a comment that switches a rule off where nothing would be reported. It is not a
// formatter and holds no rule of style.
export default [
  // vendor/ holds unchanged third-party copies.
  {ignores: ['vendor/**', '**/dist/**', 'graphify-out/**']},
  {
    files: ['**/*.ts', '**/*.tsx'],
    languageOptions: {parser: tseslint.parser, parserOptions: {ecmaFeatures: {jsx: true}}},
    plugins: {'@typescript-eslint': tseslint.plugin, 'react-hooks': reactHooks},
    linterOptions: {reportUnusedDisableDirectives: 'error'},
    rules: {
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'error',
      // A name that starts with an underscore says the value is not wanted.
      '@typescript-eslint/no-unused-vars': ['error', {ignoreRestSiblings: true, varsIgnorePattern: '^_', argsIgnorePattern: '^_'}],
    },
  },
];
