import { beforeEach, describe, expect, it, vi } from 'vitest';

const guildsDb = vi.hoisted(() => ({
	SITEMAP_GUILDS_MAX: 5000,
	SITEMAP_GUILDS_PER_PAGE: 2000,
	countSitemapGuilds: vi.fn()
}));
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
		ctx: { waitUntil: vi.fn() }
	} as unknown as App.Platform;
	return { platform, put };
}

const get = (platform?: App.Platform) =>
	GET({ request: new Request(URL_), platform } as Parameters<typeof GET>[0]) as Promise<Response>;

beforeEach(() => {
	vi.clearAllMocks();
});

describe('GET /sitemaps/guilds.xml', () => {
	it('lists one guild sitemap file per 2,000 guilds', async () => {
		guildsDb.countSitemapGuilds.mockResolvedValue(4500);
		const response = await get();
		expect(response.status).toBe(200);
		expect(response.headers.get('content-type')).toContain('application/xml');
		const xml = await response.text();
		expect(xml).toMatch(/^<\?xml version="1\.0" encoding="UTF-8"\?>\n<sitemapindex /);
		expect(xml.match(/<sitemap>/g)).toHaveLength(3);
		expect(xml).toContain('<loc>https://mrmythical.com/sitemaps/guilds-1.xml</loc>');
		expect(xml).toContain('<loc>https://mrmythical.com/sitemaps/guilds-3.xml</loc>');
	});

	it('still lists one file when no guild is stored, so the index stays valid', async () => {
		guildsDb.countSitemapGuilds.mockResolvedValue(0);
		const xml = await (await get()).text();
		expect(xml.match(/<sitemap>/g)).toHaveLength(1);
		expect(xml).toContain('/sitemaps/guilds-1.xml');
	});

	it('answers 503 when the guilds cannot be counted, and does not keep that answer', async () => {
		guildsDb.countSitemapGuilds.mockRejectedValue(new Error('database down'));
		const { platform, put } = platformWith();
		const response = await get(platform);
		expect(response.status).toBe(503);
		expect(put).not.toHaveBeenCalled();
		expect(logger.logServerError).toHaveBeenCalledWith(
			'sitemaps/guilds',
			'count failed',
			expect.any(Error)
		);
	});

	it('keeps the index in Cloudflare’s cache, and answers from it without counting', async () => {
		guildsDb.countSitemapGuilds.mockResolvedValue(10);
		const empty = platformWith();
		await get(empty.platform);
		expect(empty.put).toHaveBeenCalledWith(URL_, expect.any(Response));

		guildsDb.countSitemapGuilds.mockClear();
		const kept = platformWith(new Response('<sitemapindex/>'));
		expect(await (await get(kept.platform)).text()).toBe('<sitemapindex/>');
		expect(guildsDb.countSitemapGuilds).not.toHaveBeenCalled();
	});
});
