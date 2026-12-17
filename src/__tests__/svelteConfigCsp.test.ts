import { describe, expect, it, vi } from 'vitest';
import config from '../../svelte.config.js';

// The real adapter and preprocessor load wrangler and vite, whose esbuild does
// not start under jsdom; the config only needs something to call.
vi.mock('@sveltejs/adapter-cloudflare', () => ({
	default: (options: unknown) => ({ name: 'adapter-stub', options })
}));
vi.mock('@sveltejs/vite-plugin-svelte', () => ({ vitePreprocess: () => ({}) }));

// hooks.server.ts only needs these at import time to hand over its CSP.
vi.mock('$app/environment', () => ({
	browser: false,
	building: false,
	dev: false,
	version: 'test'
}));
vi.mock('../auth', () => ({ handle: undefined }));

const { __cspHeaderForTests } = await import('../hooks.server');

type Directives = Record<string, string[]>;

/** The header's directives, with keyword quotes taken off as kit.csp writes them. */
function headerDirectives(header: string): Directives {
	const directives: Directives = {};
	for (const part of header.split(';')) {
		const [name, ...values] = part.trim().split(/\s+/);
		directives[name] = values.map((value) => value.replace(/^'(.*)'$/, '$1'));
	}
	return directives;
}

const csp = config.kit?.csp;
const directives = (csp?.directives ?? {}) as Directives;

describe('kit.csp in svelte.config.js', () => {
	it('uses a nonce with strict-dynamic, so only scripts SvelteKit trusts run', () => {
		expect(csp?.mode).toBe('nonce');
		expect(directives['script-src']).toContain('strict-dynamic');
		expect(directives['script-src']).toContain('self');
		expect(directives['object-src']).toEqual(['none']);
		expect(directives['base-uri']).toEqual(['self']);
		expect(directives['frame-ancestors']).toEqual(['self']);
	});

	it('lets sign-in post to Battle.net', () => {
		expect(directives['form-action']).toContain('self');
		expect(directives['form-action']).toContain('https://oauth.battle.net');
	});

	it('matches the header hooks.server.ts sends, apart from strict-dynamic', () => {
		const header = headerDirectives(__cspHeaderForTests);
		expect(Object.keys(directives).sort()).toEqual(Object.keys(header).sort());
		for (const [name, values] of Object.entries(header)) {
			const configured =
				name === 'script-src'
					? directives[name].filter((value) => value !== 'strict-dynamic')
					: directives[name];
			expect(configured.slice().sort(), name).toEqual(values.slice().sort());
		}
	});
});
