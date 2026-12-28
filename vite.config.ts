import adapter from '@sveltejs/adapter-cloudflare';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vite';
import tailwindcss from '@tailwindcss/vite';
import { kitOptions, staticFileRules } from './kit.config.js';

export default defineConfig({
	plugins: [
		tailwindcss(),
		sveltekit({
			...kitOptions,
			// The adapter writes the build to wrangler.toml's pages_build_output_dir
			// (build/); it takes no output directory option of its own. Version 8 is
			// the last that can deploy to Cloudflare Pages.
			adapter: adapter({
				routes: {
					include: ['/*'],
					exclude: ['<build>', '<prerendered>', '<redirects>', ...staticFileRules()]
				}
			})
		})
	],
	ssr: {
		// Ensure postgres package is only used on server-side
		external: ['postgres']
	},
	optimizeDeps: {
		// Exclude postgres from client-side optimization
		exclude: ['postgres']
	}
});
