import { existsSync, readdirSync } from 'node:fs';
import adapter from '@sveltejs/adapter-cloudflare';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';

/**
 * The static files, as rules for `_routes.json`: what Cloudflare serves
 * without starting the server function. Cloudflare takes 100 rules, and one
 * for each file is over 200, which leaves the rest (the logo, robots.txt, most
 * icons) going through the function. So a folder of `static` that no page
 * shares its name with is one rule; elsewhere each file is one.
 */
function staticFileRules(folder = 'static', path = '') {
	const rules = [];
	for (const entry of readdirSync(folder, { withFileTypes: true })) {
		const url = `${path}/${entry.name}`;
		if (!entry.isDirectory()) rules.push(url);
		else if (path === '' && !existsSync(`src/routes/${entry.name}`)) rules.push(`${url}/*`);
		else rules.push(...staticFileRules(`${folder}/${entry.name}`, url));
	}
	return rules;
}

/** @type {import('@sveltejs/kit').Config} */
const config = {
	preprocess: vitePreprocess(),

	kit: {
		// The adapter writes the build to wrangler.toml's pages_build_output_dir
		// (build/); it takes no output directory option of its own.
		adapter: adapter({
			routes: {
				include: ['/*'],
				exclude: ['<build>', '<prerendered>', '<redirects>', ...staticFileRules()]
			}
		})
	}
};

export default config;
