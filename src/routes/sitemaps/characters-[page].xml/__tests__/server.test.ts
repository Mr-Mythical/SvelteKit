import { beforeEach, describe, expect, it, vi } from 'vitest';

const env = vi.hoisted(() => ({}) as Record<string, string | undefined>);
const collection = vi.hoisted(() => ({ sitemapCharacters: vi.fn() }));
const logger = vi.hoisted(() => ({ logServerError: vi.fn() }));

vi.mock('$lib/server/privateEnv', () => ({ env }));
vi.mock('$lib/db/playerCollection', () => collection);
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
	return { platform, match, put };
}

const urlOf = (page: string) => `https://mrmythical.com/sitemaps/characters-${page}.xml`;
const get = (page: string, platform?: App.Platform) =>
	GET({
		params: { page },
		request: new Request(urlOf(page)),
		platform
	} as unknown as Parameters<typeof GET>[0]) as Promise<Response>;
const character = (name: string) => ({
	region: 'eu',
	realm: 'tarren-mill',
	name,
	scoreAt: new Date('2026-12-01T10:00:00Z')
});

beforeEach(() => {
	vi.clearAllMocks();
	delete env.CHARACTER_SITEMAP_MAX;
	collection.sitemapCharacters.mockResolvedValue([character('thrall'), character('jaina')]);
});

describe('GET /sitemaps/characters-<page>.xml', () => {
	it('lists the first file’s characters, read within the cap', async () => {
		const response = await get('1');
		// From the start, one file's worth, of a list capped at 5,000.
		expect(collection.sitemapCharacters).toHaveBeenCalledWith(0, 2000, 5000);
		expect(response.status).toBe(200);
		expect(response.headers.get('content-type')).toContain('application/xml');
		const xml = await response.text();
		expect(xml).toContain('<loc>https://mrmythical.com/character/eu/tarren-mill/thrall</loc>');
		expect(xml).toContain('<loc>https://mrmythical.com/character/eu/tarren-mill/jaina</loc>');
		expect(xml).toContain('<lastmod>2026-12-01</lastmod>');
	});

	it('reads a later file from where the one before it ends', async () => {
		env.CHARACTER_SITEMAP_MAX = '25000';
		await get('2');
		expect(collection.sitemapCharacters).toHaveBeenLastCalledWith(2000, 2000, 25_000);
		await get('13');
		// The last file holds what is left under the cap.
		expect(collection.sitemapCharacters).toHaveBeenLastCalledWith(24_000, 1000, 25_000);
	});

	it('answers 404 for a file beyond the cap, without reading anything', async () => {
		// File 4 would start at 6,000, past the default cap of 5,000.
		await expect(get('4')).rejects.toMatchObject({ status: 404 });
		env.CHARACTER_SITEMAP_MAX = '0';
		await expect(get('1')).rejects.toMatchObject({ status: 404 });
		expect(collection.sitemapCharacters).not.toHaveBeenCalled();
	});

	it.each(['0', '-1', '1.5', 'x', '01', ''])('answers 404 for the page "%s"', async (page) => {
		await expect(get(page)).rejects.toMatchObject({ status: 404 });
		expect(collection.sitemapCharacters).not.toHaveBeenCalled();
	});

	it('answers file 1 with an empty urlset when no character has a score yet', async () => {
		// The index always lists file 1, so it must not be a 404.
		collection.sitemapCharacters.mockResolvedValue([]);
		const response = await get('1');
		expect(response.status).toBe(200);
		expect(await response.text()).not.toContain('<url>');
	});

	it('answers 404 for a later file with no characters', async () => {
		collection.sitemapCharacters.mockResolvedValue([]);
		await expect(get('2')).rejects.toMatchObject({ status: 404 });
	});

	it('answers 503 when the characters cannot be read', async () => {
		collection.sitemapCharacters.mockRejectedValue(new Error('database down'));
		const response = await get('1');
		expect(response.status).toBe(503);
		expect(logger.logServerError).toHaveBeenCalledWith(
			'sitemaps/characters',
			'page failed',
			expect.any(Error)
		);
	});

	it('keeps the file in Cloudflare’s cache, and answers from it without reading', async () => {
		const empty = platformWith();
		await get('1', empty.platform);
		expect(empty.put).toHaveBeenCalledWith(urlOf('1'), expect.any(Response));

		const kept = platformWith(new Response('<urlset/>'));
		collection.sitemapCharacters.mockClear();
		expect(await (await get('1', kept.platform)).text()).toBe('<urlset/>');
		expect(collection.sitemapCharacters).not.toHaveBeenCalled();
	});

	it('does not keep a failure or a missing file', async () => {
		const { platform, put } = platformWith();
		collection.sitemapCharacters.mockRejectedValue(new Error('database down'));
		expect((await get('1', platform)).status).toBe(503);
		collection.sitemapCharacters.mockResolvedValue([]);
		await expect(get('2', platform)).rejects.toMatchObject({ status: 404 });
		expect(put).not.toHaveBeenCalled();
	});
});
