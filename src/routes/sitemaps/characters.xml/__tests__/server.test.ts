import { beforeEach, describe, expect, it, vi } from 'vitest';

const env = vi.hoisted(() => ({}) as Record<string, string | undefined>);
const collection = vi.hoisted(() => ({ countSitemapCharacters: vi.fn() }));
const logger = vi.hoisted(() => ({ logServerError: vi.fn() }));

vi.mock('$env/dynamic/private', () => ({ env }));
vi.mock('$lib/db/playerCollection', () => collection);
vi.mock('$lib/server/logger', () => logger);

import { GET } from '../+server';

const get = () => GET({} as Parameters<typeof GET>[0]) as Promise<Response>;
const files = async (response: Response) => (await response.text()).match(/<loc>/g)?.length ?? 0;

beforeEach(() => {
	vi.clearAllMocks();
	delete env.CHARACTER_SITEMAP_MAX;
});

describe('GET /sitemaps/characters.xml', () => {
	it('asks how many characters are listed, up to the cap, and names one file for them', async () => {
		collection.countSitemapCharacters.mockResolvedValue(5000);
		const response = await get();
		expect(collection.countSitemapCharacters).toHaveBeenCalledWith(5000);
		expect(response.status).toBe(200);
		expect(response.headers.get('content-type')).toContain('application/xml');
		expect(await response.text()).toContain(
			'<loc>https://mrmythical.com/sitemaps/characters-1.xml</loc>'
		);
	});

	it('names one file per 10,000 characters under a larger cap', async () => {
		env.CHARACTER_SITEMAP_MAX = '25000';
		collection.countSitemapCharacters.mockResolvedValue(20001);
		const response = await get();
		expect(collection.countSitemapCharacters).toHaveBeenCalledWith(25000);
		expect(await files(response)).toBe(3);
	});

	it('names no file when no character has a score yet, or the sitemap is turned off', async () => {
		collection.countSitemapCharacters.mockResolvedValue(0);
		expect(await files(await get())).toBe(0);
		env.CHARACTER_SITEMAP_MAX = '0';
		expect(await files(await get())).toBe(0);
		expect(collection.countSitemapCharacters).toHaveBeenLastCalledWith(0);
	});

	it('answers 503 when the characters cannot be counted', async () => {
		collection.countSitemapCharacters.mockRejectedValue(new Error('database down'));
		const response = await get();
		expect(response.status).toBe(503);
		expect(logger.logServerError).toHaveBeenCalledWith(
			'sitemaps/characters',
			'count failed',
			expect.any(Error)
		);
	});
});
