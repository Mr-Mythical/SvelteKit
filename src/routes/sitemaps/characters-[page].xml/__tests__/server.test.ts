import { beforeEach, describe, expect, it, vi } from 'vitest';

const env = vi.hoisted(() => ({}) as Record<string, string | undefined>);
const collection = vi.hoisted(() => ({ sitemapCharacters: vi.fn() }));
const logger = vi.hoisted(() => ({ logServerError: vi.fn() }));

vi.mock('$env/dynamic/private', () => ({ env }));
vi.mock('$lib/db/playerCollection', () => collection);
vi.mock('$lib/server/logger', () => logger);

import { GET } from '../+server';

const get = (page: string) =>
	GET({ params: { page } } as unknown as Parameters<typeof GET>[0]) as Promise<Response>;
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
		// From the start, as many as the cap allows, of a list capped at 5,000.
		expect(collection.sitemapCharacters).toHaveBeenCalledWith(0, 5000, 5000);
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
		expect(collection.sitemapCharacters).toHaveBeenLastCalledWith(10_000, 10_000, 25_000);
		await get('3');
		// The last file holds what is left under the cap.
		expect(collection.sitemapCharacters).toHaveBeenLastCalledWith(20_000, 5000, 25_000);
	});

	it('answers 404 for a file beyond the cap, without reading anything', async () => {
		await expect(get('2')).rejects.toMatchObject({ status: 404 });
		env.CHARACTER_SITEMAP_MAX = '0';
		await expect(get('1')).rejects.toMatchObject({ status: 404 });
		expect(collection.sitemapCharacters).not.toHaveBeenCalled();
	});

	it.each(['0', '-1', '1.5', 'x', '01', ''])('answers 404 for the page "%s"', async (page) => {
		await expect(get(page)).rejects.toMatchObject({ status: 404 });
		expect(collection.sitemapCharacters).not.toHaveBeenCalled();
	});

	it('answers 404 for a file with no characters', async () => {
		collection.sitemapCharacters.mockResolvedValue([]);
		await expect(get('1')).rejects.toMatchObject({ status: 404 });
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
});
