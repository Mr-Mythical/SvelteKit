import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';
import { sveltekit } from '@sveltejs/kit/vite';
import { kitOptions } from './kit.config.js';

export default defineConfig({
	plugins: [sveltekit(kitOptions)],
	resolve: {
		alias: {
			// Only exists in Cloudflare's runtime.
			'cloudflare:workers': fileURLToPath(
				new URL('./src/lib/server/__tests__/stubs/cloudflareWorkers.ts', import.meta.url)
			)
		},
		conditions: process.env.VITEST ? ['browser'] : undefined
	},
	test: {
		include: ['src/**/*.{test,spec}.{js,ts}'],
		exclude: ['node_modules', 'dist', '.svelte-kit'],
		environment: 'jsdom',
		setupFiles: ['./src/test-setup.ts'],
		globals: true,
		watch: false,
		reporters: ['verbose', ['html', { outputDir: './test-results' }], 'json'],
		outputFile: { json: './test-results/results.json' },
		pool: 'threads',
		coverage: {
			provider: 'v8',
			reporter: ['text', 'json', 'html', 'lcov'],
			reportsDirectory: './coverage',
			include: ['src/**/*.{js,ts,svelte}'],
			// Only paths under src/ can match: the include above already leaves out
			// the root config files, node_modules and build output.
			exclude: [
				'**/*.d.ts',
				'**/*.test.*',
				'**/*.spec.*',
				'src/test-*',
				'src/**/__tests__/**',
				'src/app.html'
			],
			// Current thresholds based on existing coverage
			thresholds: {
				branches: 10,
				functions: 7,
				lines: 4,
				statements: 4
			}
		}
	}
});
