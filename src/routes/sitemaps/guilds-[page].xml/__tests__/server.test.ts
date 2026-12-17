import { beforeEach, describe, expect, it, vi } from 'vitest';

const guildsDb = vi.hoisted(() => ({
	SITEMAP_GUILDS_MAX: 5000,
	SITEMAP_GUILDS_PER_PAGE: 2000,
	sitemapGuildPage: vi.fn()
}));
const logger = vi.hoisted(() => ({ logServerError: vi.fn() }));

vi.mock('$lib/db/guilds', () => guildsDb);
vi.mock('$lib/server/logger', () => logger);

import { GET } from '../+server';

/** Cloudflare's cache holding `kept` (or nothing). */
function platformWith(kept?: Response) {
	const match = vi.fn(async () => kept);
	const put = vi.fn(async () => undefined);
	const platform = {
		caches: { default: { match, put } },
		ctx: { waitUntil: vi.fn() }
	} as unknown as App.Platform;
	return { platform, put };
}

async function get(page: string, platform?: App.Platform) {
	const request = new Request(`https://mrmythical.com/sitemaps/guilds-${page}.xml`);
	try {
		return (await GET({ request, params: { page }, platform } as unknown as Parameters<
			typeof GET
		>[0])) as Response;
	} catch (err) {
		// SvelteKit's error() throws; read its status like a response.
		return new Response(null, { status: (err as { status: number }).status });
	}
}

const guild = (realm: string, slug: string, rosterAt = '2026-12-14T22:15:00Z') => ({
	region: 'eu',
	realm,
	slug,
	rosterAt: new Date(rosterAt)
});

beforeEach(() => {
	vi.clearAllMocks();
});

describe('GET /sitemaps/guilds-[page].xml', () => {
	it('lists each guild of the page with the day its roster was read', async () => {
		guildsDb.sitemapGuildPage.mockResolvedValue([
			guild('tarren-mill', 'pugs-anonymous'),
			guild('draenor', 'late-night-keys', '2026-11-30T01:00:00Z')
		]);
		const response = await get('2');
		expect(guildsDb.sitemapGuildPage).toHaveBeenCalledWith(2000, 2000, 5000);
		expect(response.status).toBe(200);
		expect(response.headers.get('content-type')).toContain('application/xml');
		const xml = await response.text();
		expect(xml).toMatch(/^<\?xml version="1\.0" encoding="UTF-8"\?>\n<urlset /);
		expect(xml).toContain(
			'<loc>https://mrmythical.com/guild/eu/tarren-mill/pugs-anonymous</loc>\n    <lastmod>2026-12-14</lastmod>'
		);
		expect(xml).toContain('<lastmod>2026-11-30</lastmod>');
		expect(xml.match(/<url>/g)).toHaveLength(2);
	});

	it('escapes a guild slug from Battle.net that holds an apostrophe or an ampersand', async () => {
		guildsDb.sitemapGuildPage.mockResolvedValue([guild('tarren-mill', "keys-&-cake's")]);
		const xml = await (await get('1')).text();
		expect(xml).not.toMatch(/<loc>[^<]*['&](?!amp;|apos;)/);
		expect(xml).toMatch(/<loc>[^<]*(&amp;|%26)[^<]*(&apos;|%27)[^<]*<\/loc>/);
	});

	it('answers page 1 with an empty list when no guild is stored', async () => {
		guildsDb.sitemapGuildPage.mockResolvedValue([]);
		const response = await get('1');
		expect(response.status).toBe(200);
		expect(await response.text()).not.toContain('<url>');
	});

	it('answers 404 for a page past the guilds, past the cap or not a page number', async () => {
		guildsDb.sitemapGuildPage.mockResolvedValue([]);
		expect((await get('2')).status).toBe(404);
		for (const page of ['4', '0', '01', 'x']) expect((await get(page)).status).toBe(404);
		// Only page 2 got as far as reading.
		expect(guildsDb.sitemapGuildPage).toHaveBeenCalledTimes(1);
	});

	it('answers 503 when the guilds cannot be read, and does not keep that answer', async () => {
		guildsDb.sitemapGuildPage.mockRejectedValue(new Error('database down'));
		const { platform, put } = platformWith();
		const response = await get('1', platform);
		expect(response.status).toBe(503);
		expect(put).not.toHaveBeenCalled();
		expect(logger.logServerError).toHaveBeenCalledWith(
			'sitemaps/guilds',
			'page failed',
			expect.any(Error)
		);
	});
});
