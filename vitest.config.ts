import { defineConfig } from 'vitest/config';
import { sveltekit } from '@sveltejs/kit/vite';

export default defineConfig({
	plugins: [sveltekit()],
	resolve: {
		conditions: process.env.VITEST ? ['browser'] : undefined
	},
	test: {
		include: ['src/**/*.{test,spec}.{js,ts}'],
		exclude: ['node_modules', 'dist', '.svelte-kit'],
		environment: 'jsdom',
		setupFiles: ['./src/test-setup.ts'],
		globals: true,
		watch: false,
		reporters: ['verbose', 'html', 'json'],
		outputFile: {
			html: './test-results/index.html',
			json: './test-results/results.json'
		},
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
