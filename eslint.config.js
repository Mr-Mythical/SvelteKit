import js from '@eslint/js';
import svelte from 'eslint-plugin-svelte';
import prettier from 'eslint-config-prettier';
import { defineConfig } from 'eslint/config';
import globals from 'globals';
import ts from 'typescript-eslint';

export default defineConfig(
	js.configs.recommended,
	// Parses .ts files, which ESLint otherwise skips, and checks them.
	ts.configs.recommended,
	svelte.configs['flat/recommended'],
	prettier,
	svelte.configs['flat/prettier'],
	{
		languageOptions: {
			globals: {
				...globals.browser,
				...globals.node,
				...globals.es2021
			}
		}
	},
	{
		// <script lang="ts"> blocks need the TypeScript parser too, or every
		// typed component fails with a parsing error.
		files: ['**/*.svelte', '**/*.svelte.ts', '**/*.svelte.js'],
		languageOptions: {
			parserOptions: {
				parser: ts.parser,
				extraFileExtensions: ['.svelte']
			}
		}
	},
	{
		rules: {
			// The site has no base path (kit.paths.base is unset), so wrapping every
			// internal link in resolve() would change nothing.
			'svelte/no-navigation-without-resolve': 'off',
			// Unused names starting with an underscore are deliberate (a parameter a
			// callback has to accept, a value pulled out of an object to drop it).
			'@typescript-eslint/no-unused-vars': [
				'error',
				{ argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrors: 'none' }
			]
		}
	},
	{
		ignores: [
			'.svelte-kit/**',
			'.wrangler/**',
			'.vitest/**',
			'build/**',
			'dist/**',
			'coverage/**',
			'test-results/**',
			'node_modules/**',
			'drizzle/**',
			'**/*.d.ts'
		]
	}
);
