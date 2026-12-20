// ESLint (deferred since M1, configured in M7): typescript-eslint's recommended rules, without type information so it
// stays quick. Names starting with `_` mark a value left out on purpose. Tests may use `any` for response bodies they
// then check field by field. Generated output, dependencies and local-only folders are ignored.
import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['**/node_modules/**', '**/dist/**', '**/.aws-sam/**', 'e2e/.results/**', 'playwright-report/**', 'coverage/**', '**/*.min.*', '.github/modernize/**'] },
  ...tseslint.configs.recommended,
  {
    rules: {
      // `a && b()` / `c ? x() : y()` as statements, and `interface X extends Y {}` as a named alias, are kept styles.
      '@typescript-eslint/no-unused-expressions': ['error', { allowShortCircuit: true, allowTernary: true }],
      '@typescript-eslint/no-empty-object-type': ['error', { allowInterfaces: 'with-single-extends' }],
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_', destructuredArrayIgnorePattern: '^_', caughtErrors: 'none' }],
    },
  },
  {
    files: ['tests/**', 'e2e/**', '**/*.test.ts', '**/*.test.tsx'],
    rules: { '@typescript-eslint/no-explicit-any': 'off' },
  },
);
