import { existsSync, readdirSync } from 'node:fs';
import adapter from '@sveltejs/adapter-cloudflare';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';

/**
 * The static files, as rules for `_routes.json`: what Cloudflare serves
 * without starting the server function. Cloudflare takes 100 rules, and one
 * for each file is over 200, which leaves the rest (the logo, robots.txt, most
 * icons) going through the function. So a folder of `static` that no page
 * shares its name with is one rule; elsewhere each file is one.
 * @returns {string[]}
 */
function staticFileRules(folder = 'static', path = '') {
	/** @type {string[]} */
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
		}),

		// A nonce-based policy: SvelteKit puts a fresh nonce on its own scripts
		// and in this header, and with 'strict-dynamic' browsers then run only
		// those scripts and what they load, so an injected <script> or onerror=
		// does not run. Browsers that know nonces ignore 'unsafe-inline' and
		// https: here; they stay for older browsers.
		// The other scripts in a page carry the nonce too: app.html's 'js' class
		// script through %sveltekit.nonce%, and ModeWatcher's theme script and
		// the AdSense loader in +layout.svelte through a placeholder that
		// hooks.server.ts fills in. Responses SvelteKit does not render (Auth.js,
		// endpoints) get the same directives without a nonce from hooks.server.ts.
		csp: {
			mode: 'nonce',
			directives: {
				'default-src': ['self'],
				'script-src': ['self', 'strict-dynamic', 'unsafe-inline', 'unsafe-eval', 'https:'],
				'worker-src': ['self', 'blob:'],
				'style-src': ['self', 'unsafe-inline', 'https:'],
				'img-src': ['self', 'data:', 'https:'],
				'font-src': ['self', 'data:', 'https:'],
				'connect-src': ['self', 'https:'],
				'frame-src': ['self', 'https:'],
				'frame-ancestors': ['self'],
				'object-src': ['none'],
				'base-uri': ['self'],
				// Auth.js posts and redirects to Battle.net during sign-in; the same
				// hosts as BATTLE_NET_FORM_ACTIONS in hooks.server.ts.
				'form-action': [
					'self',
					'https://battle.net',
					'https://www.battle.net',
					'https://oauth.battle.net',
					'https://account.battle.net',
					'https://eu.battle.net',
					'https://us.battle.net',
					'https://kr.battle.net',
					'https://tw.battle.net',
					'https://*.battle.net'
				]
			}
		}
	}
};

export default config;
