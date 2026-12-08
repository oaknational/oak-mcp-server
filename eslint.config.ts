import eslint from '@eslint/js';
import eslintComments from '@eslint-community/eslint-plugin-eslint-comments/configs';
import prettier from 'eslint-config-prettier';
import { defineConfig } from 'eslint/config';
import tseslint from 'typescript-eslint';

const importedRuleGaps: Record<string, string[]> = {
  codegen: [
    'no-base-to-string',
    'no-confusing-void-expression',
    'no-redundant-type-constituents',
    'no-unnecessary-condition',
    'no-unnecessary-type-conversion',
    'no-unsafe-assignment',
    'require-await',
    'restrict-template-expressions',
    'return-await',
  ],
  'curriculum-sdk': [
    'no-unnecessary-condition',
    'no-unnecessary-type-conversion',
    'restrict-template-expressions',
    'unbound-method',
    'use-unknown-in-catch-callback-variable',
  ],
  env: ['no-confusing-void-expression', 'no-unnecessary-condition'],
  logger: ['no-confusing-void-expression', 'no-unnecessary-condition'],
  observability: ['no-confusing-void-expression', 'no-unnecessary-type-arguments', 'require-await'],
  'graph-core': ['no-unnecessary-condition', 'require-await', 'restrict-template-expressions'],
  'graph-corpus-sdk': ['no-unnecessary-condition'],
  'posthog-node': [
    'no-confusing-void-expression',
    'no-unnecessary-condition',
    'no-unnecessary-type-parameters',
    'prefer-promise-reject-errors',
    'require-await',
    'unbound-method',
  ],
  search: [
    'no-unnecessary-boolean-literal-compare',
    'no-unnecessary-condition',
    'no-unnecessary-type-arguments',
    'no-unnecessary-type-conversion',
    'no-unsafe-argument',
    'no-unsafe-call',
    'no-unsafe-member-access',
    'require-await',
    'restrict-template-expressions',
    'return-await',
    'unbound-method',
  ],
  'sentry-node': ['require-await', 'restrict-template-expressions', 'unbound-method'],
};

const serverRuleGaps = [
  'no-base-to-string',
  'no-confusing-void-expression',
  'no-generated-empty-object-type',
  'no-implied-eval',
  'no-unnecessary-condition',
  'no-unnecessary-template-expression',
  'no-unnecessary-type-conversion',
  'no-unnecessary-type-parameters',
  'no-unsafe-assignment',
  'no-unsafe-call',
  'no-unsafe-enum-comparison',
  'no-unsafe-member-access',
  'require-await',
  'restrict-template-expressions',
  'unbound-method',
];

const searchBoundary =
  'Outside packages/search, import only @oaknational/oak-search-sdk/contract. Only the server composition root, apps/server/src/composition/search.ts, builds the search service.';
const searchOwners = ['packages/search/**', 'apps/server/src/composition/search.ts'];
const searchImports = {
  paths: [{ name: '@oaknational/oak-search-sdk', message: searchBoundary }],
  patterns: [{ regex: '^@oaknational/oak-search-sdk/(?!contract$)', message: searchBoundary }],
};

const graphCorpusSdkSource = {
  regex: '(^|/)graph-corpus-sdk/src(/|$)',
  message:
    'Import @oaknational/graph-corpus-sdk through a subpath its package.json exports, such as /store or /testing, never through its src/ folder.',
};
const graphRefreshCliInCodegen = [
  'packages/codegen/vocab-gen/scripts/graph-refresh.ts',
  'packages/codegen/vocab-gen/scripts/graph-refresh.integration.test.ts',
  'packages/codegen/vocab-gen/scripts/run-graph-refresh.ts',
];

export default defineConfig(
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/coverage/**',
      '**/.terraform/**',
      '.cache/**',
      '.claude/worktrees/**',
      'tools/import-from-ooce/supplied/**',
      'packages/widget-tokens/**',
      'apps/server/.widget-build/**',
      'apps/server/public/oak-ds/**',
      'apps/server/public/oak-assets/**',
      'apps/docs/.next/**',
      'apps/docs/out/**',
      'apps/docs/test-results/**',
      'apps/docs/playwright-report/**',
      'apps/docs/next-env.d.ts',
    ],
  },
  eslint.configs.recommended,
  tseslint.configs.strictTypeChecked,
  eslintComments.recommended,
  {
    languageOptions: {
      parserOptions: {
        project: ['./tsconfig.base.json'],
        tsconfigRootDir: import.meta.dirname,
      },
    },
    linterOptions: { reportUnusedDisableDirectives: 'error' },
    rules: {
      '@eslint-community/eslint-comments/require-description': 'error',
      'no-warning-comments': 'warn',
    },
  },
  {
    files: ['packages/**/*.ts'],
    languageOptions: {
      parserOptions: { project: ['./packages/*/tsconfig.json', './tsconfig.base.json'] },
    },
  },
  {
    files: ['apps/server/**/*.{ts,tsx,mts}'],
    languageOptions: {
      parserOptions: {
        project: [
          './apps/server/tsconfig.lint.json',
          './apps/server/widget/tsconfig.json',
          './apps/server/tests/tsconfig.json',
        ],
      },
    },
    rules: Object.fromEntries(
      serverRuleGaps.map((rule) => [`@typescript-eslint/${rule}`, 'off' as const]),
    ),
  },
  { files: ['apps/server/**/*.mjs'], languageOptions: { globals: { process: 'readonly' } } },
  {
    files: ['apps/docs/**/*.{ts,tsx,mts}'],
    languageOptions: { parserOptions: { project: ['./apps/docs/tsconfig.json'] } },
  },
  ...Object.entries(importedRuleGaps).map(([name, rules]) => ({
    files: [`packages/${name}/**/*.ts`],
    rules: Object.fromEntries(rules.map((rule) => [`@typescript-eslint/${rule}`, 'off' as const])),
  })),
  {
    files: ['**/*.{ts,tsx,mts,cts,js,mjs,cjs}'],
    ignores: [...searchOwners, ...graphRefreshCliInCodegen],
    rules: {
      'no-restricted-imports': [
        'error',
        { ...searchImports, patterns: [...searchImports.patterns, graphCorpusSdkSource] },
      ],
    },
  },
  {
    files: searchOwners,
    rules: { 'no-restricted-imports': ['error', { patterns: [graphCorpusSdkSource] }] },
  },
  { files: graphRefreshCliInCodegen, rules: { 'no-restricted-imports': ['error', searchImports] } },
  { files: ['**/*.mjs'], extends: [tseslint.configs.disableTypeChecked] },
  prettier,
);
