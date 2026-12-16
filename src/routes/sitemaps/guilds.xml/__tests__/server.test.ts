import { beforeEach, describe, expect, it, vi } from 'vitest';

const guildsDb = vi.hoisted(() => ({ SITEMAP_GUILDS_MAX: 5000, sitemapGuilds: vi.fn() }));
const logger = vi.hoisted(() => ({ logServerError: vi.fn() }));

vi.mock('$lib/db/guilds', () => guildsDb);
vi.mock('$lib/server/logger', () => logger);

import { GET } from '../+server';

const URL_ = 'https://mrmythical.com/sitemaps/guilds.xml';

/** Cloudflare's cache holding `kept` (or nothing). */
function platformWith(kept?: Response) {
	const match = vi.fn(async () => kept);
	const put = vi.fn(async () => undefined);
	const platform = {
		caches: { default: { match, put } },
		context: { waitUntil: vi.fn() }
	} as unknown as App.Platform;
	return { platform, put };
}

const get = (platform?: App.Platform) =>
	GET({ request: new Request(URL_), platform } as Parameters<typeof GET>[0]) as Promise<Response>;

const guild = (realm: string, slug: string, rosterAt = '2026-12-14T22:15:00Z') => ({
	region: 'eu',
	realm,
	slug,
	rosterAt: new Date(rosterAt)
});

beforeEach(() => {
	vi.clearAllMocks();
});

describe('GET /sitemaps/guilds.xml', () => {
	it('lists each guild page with the day its roster was read, up to the cap', async () => {
		guildsDb.sitemapGuilds.mockResolvedValue([
			guild('tarren-mill', 'pugs-anonymous'),
			guild('draenor', 'late-night-keys', '2026-11-30T01:00:00Z')
		]);
		const response = await get();
		expect(guildsDb.sitemapGuilds).toHaveBeenCalledWith(5000);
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
		guildsDb.sitemapGuilds.mockResolvedValue([guild('tarren-mill', "keys-&-cake's")]);
		const xml = await (await get()).text();
		expect(xml).not.toMatch(/<loc>[^<]*['&](?!amp;|apos;)/);
		expect(xml).toMatch(/<loc>[^<]*(&amp;|%26)[^<]*(&apos;|%27)[^<]*<\/loc>/);
	});

	it('answers 503 when the guilds cannot be read, and does not keep that answer', async () => {
		guildsDb.sitemapGuilds.mockRejectedValue(new Error('database down'));
		const { platform, put } = platformWith();
		const response = await get(platform);
		expect(response.status).toBe(503);
		expect(put).not.toHaveBeenCalled();
		expect(logger.logServerError).toHaveBeenCalledWith(
			'sitemaps/guilds',
			'list failed',
			expect.any(Error)
		);
	});

	it('keeps the list in Cloudflare’s cache, and answers from it without reading', async () => {
		guildsDb.sitemapGuilds.mockResolvedValue([guild('tarren-mill', 'pugs-anonymous')]);
		const empty = platformWith();
		await get(empty.platform);
		expect(empty.put).toHaveBeenCalledWith(URL_, expect.any(Response));

		guildsDb.sitemapGuilds.mockClear();
		const kept = platformWith(new Response('<urlset/>'));
		expect(await (await get(kept.platform)).text()).toBe('<urlset/>');
		expect(guildsDb.sitemapGuilds).not.toHaveBeenCalled();
	});
});
