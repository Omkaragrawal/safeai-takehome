import js from '@eslint/js';
import globals from 'globals';
import { configs as tseslintConfigs } from 'typescript-eslint';
import { defineConfig } from 'eslint/config';
import { importX } from 'eslint-plugin-import-x';
import stylistic from '@stylistic/eslint-plugin';
import eslintConfigPrettier from 'eslint-config-prettier/flat';

export default defineConfig([
	{ ignores: ['build', 'scratchpad'] },
	{
		files: ['**/*.{js,mjs,cjs,ts,mts,cts}'],
		plugins: { js },
		extends: ['js/recommended'],
		languageOptions: { globals: globals.node },
	},
	tseslintConfigs.recommended,
	importX.flatConfigs.recommended,
	importX.flatConfigs.typescript,
	{
		// Type-aware rules below need type information; projectService asks TypeScript
		// for it per file. eslint.config.ts is excluded from tsconfig, so allow it a
		// default project instead of failing.
		files: ['**/*.{ts,mts,cts}'],
		languageOptions: {
			parserOptions: {
				projectService: { allowDefaultProject: ['eslint.config.ts'] },
				tsconfigRootDir: import.meta.dirname,
			},
		},
	},
	{
		plugins: { '@stylistic': stylistic },
		rules: {
			'no-console': ['error', { allow: ['error', 'warn'] }],
			'no-duplicate-imports': 'error',

			'import-x/newline-after-import': 'error',
			'import-x/no-unresolved': 'error',
			'import-x/no-cycle': ['error'],

			'@stylistic/lines-between-class-members': ['error', 'always'],

			// Object shapes are `type` aliases, never `interface`: one way to declare a shape, and no silent
			// declaration merging between same-named interfaces. Adding fields to a library's existing
			// interface still needs `interface`; disable this rule on that line with a reason.
			'@typescript-eslint/consistent-type-definitions': ['error', 'type'],

			'@typescript-eslint/explicit-function-return-type': 'error',
			'@typescript-eslint/prefer-optional-chain': 'error',
			'@typescript-eslint/adjacent-overload-signatures': 'warn',
			'@typescript-eslint/array-type': [
				'warn',
				{ default: 'array', readonly: 'array' },
			],
			'@typescript-eslint/ban-ts-comment': [
				'error',
				{
					'minimumDescriptionLength': 3,
					'ts-check': 'allow-with-description',
					'ts-expect-error': 'allow-with-description',
					'ts-ignore': 'allow-with-description',
					'ts-nocheck': 'allow-with-description',
				},
			],
			'@typescript-eslint/class-literal-property-style': ['warn', 'getters'],
			'@typescript-eslint/consistent-type-exports': 'warn',
			// The base rule must be off, or it reports wrongly on TypeScript code.
			'default-param-last': 'off',
			'@typescript-eslint/default-param-last': 'error',
			'@typescript-eslint/explicit-member-accessibility': [
				'error',
				{
					overrides: {
						accessors: 'explicit',
						constructors: 'explicit',
						methods: 'explicit',
						properties: 'explicit',
						parameterProperties: 'off',
					},
				},
			],
			'@typescript-eslint/explicit-module-boundary-types': [
				'error',
				{
					allowHigherOrderFunctions: false,
					allowTypedFunctionExpressions: false,
					allowOverloadFunctions: true,
				},
			],
			// The base rule must be off, or it reports wrongly on TypeScript code.
			'max-params': 'off',
			'@typescript-eslint/max-params': 'warn',
			'@typescript-eslint/no-base-to-string': 'error',
			'@typescript-eslint/no-confusing-non-null-assertion': 'warn',
			'@typescript-eslint/prefer-nullish-coalescing': 'error',
			'@typescript-eslint/prefer-includes': 'warn',
			'@typescript-eslint/prefer-function-type': 'warn',
			'@typescript-eslint/prefer-for-of': 'warn',
			'@typescript-eslint/prefer-find': 'error',
			'@typescript-eslint/no-wrapper-object-types': 'error',
			'@typescript-eslint/no-require-imports': [
				'error',
				{ allow: [], allowAsImport: true },
			],
			'@typescript-eslint/no-useless-empty-export': 'error',
			// The base rule must be off, or it reports wrongly on TypeScript code.
			'no-unused-expressions': 'off',
			'@typescript-eslint/no-unused-expressions': 'error',
			'@typescript-eslint/no-unnecessary-type-assertion': 'warn',
			'@typescript-eslint/no-unnecessary-condition': 'warn',

			'@typescript-eslint/no-deprecated': 'error',
			'@typescript-eslint/no-explicit-any': 'error',
			'@typescript-eslint/no-unsafe-argument': 'error',
			'@typescript-eslint/no-unsafe-assignment': 'error',
			'@typescript-eslint/no-unsafe-call': 'error',
			'@typescript-eslint/no-unsafe-declaration-merging': 'error',
			'@typescript-eslint/no-unsafe-member-access': 'error',
			'@typescript-eslint/no-unsafe-return': 'error',
			'@typescript-eslint/no-unsafe-unary-minus': 'error',
			'@typescript-eslint/no-unnecessary-qualifier': 'error',

			'curly': ['error', 'all'],
		},
	},
	// Pure JS/config files aren't in the TS project; turn off rules that need type info.
	{ files: ['**/*.{js,mjs,cjs}'], ...tseslintConfigs.disableTypeChecked },
	// Build tooling and config files: console output is expected and these aren't a public API.
	{
		files: ['.husky/**', '*.config.{js,cjs,mjs,ts}'],
		rules: {
			'no-console': 'off',
			'@typescript-eslint/explicit-function-return-type': 'off',
			'@typescript-eslint/explicit-module-boundary-types': 'off',
		},
	},
	eslintConfigPrettier,
]);
