import { beforeEach, describe, expect, it, vi } from 'vitest';

const env = vi.hoisted(() => ({}) as Record<string, string | undefined>);
const collection = vi.hoisted(() => ({ countSitemapCharacters: vi.fn() }));
const logger = vi.hoisted(() => ({ logServerError: vi.fn() }));

vi.mock('$lib/server/privateEnv', () => ({ env }));
vi.mock('$lib/db/playerCollection', () => collection);
vi.mock('$lib/server/logger', () => logger);

import { GET } from '../+server';
import { URLS_PER_FILE } from '$lib/server/characterSitemap';

const URL_ = 'https://mrmythical.com/sitemaps/characters.xml';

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

const get = (platform?: App.Platform) =>
	GET({ request: new Request(URL_), platform } as Parameters<typeof GET>[0]) as Promise<Response>;
const files = async (response: Response) => (await response.text()).match(/<loc>/g)?.length ?? 0;

beforeEach(() => {
	vi.clearAllMocks();
	delete env.CHARACTER_SITEMAP_MAX;
});

describe('GET /sitemaps/characters.xml', () => {
	it('asks how many characters are listed, up to the cap, and names their files', async () => {
		collection.countSitemapCharacters.mockResolvedValue(URLS_PER_FILE);
		const response = await get();
		expect(collection.countSitemapCharacters).toHaveBeenCalledWith(5000);
		expect(response.status).toBe(200);
		expect(response.headers.get('content-type')).toContain('application/xml');
		expect(await response.text()).toContain(
			'<loc>https://mrmythical.com/sitemaps/characters-1.xml</loc>'
		);
	});

	it(`names one file per ${URLS_PER_FILE} characters under a larger cap`, async () => {
		env.CHARACTER_SITEMAP_MAX = '25000';
		collection.countSitemapCharacters.mockResolvedValue(2 * URLS_PER_FILE + 1);
		const response = await get();
		expect(collection.countSitemapCharacters).toHaveBeenCalledWith(25000);
		expect(await files(response)).toBe(3);
	});

	it('lists file 1 and keeps the answer when no character has a score yet', async () => {
		// An index with no file in it is not valid, and a 404 is not cached, so
		// every crawler fetch would count the characters again.
		collection.countSitemapCharacters.mockResolvedValue(0);
		const { platform, put } = platformWith();
		const response = await get(platform);
		expect(response.status).toBe(200);
		expect(await files(response)).toBe(1);
		expect(put).toHaveBeenCalledWith(URL_, expect.any(Response));
	});

	it('answers 404 without asking the database when the sitemap is turned off', async () => {
		// A 404 is not cached, so counting here would hit the database on every fetch.
		env.CHARACTER_SITEMAP_MAX = '0';
		await expect(get()).rejects.toMatchObject({ status: 404 });
		expect(collection.countSitemapCharacters).not.toHaveBeenCalled();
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

	it('keeps the index in Cloudflare’s cache, and answers from it without counting', async () => {
		collection.countSitemapCharacters.mockResolvedValue(1);
		const empty = platformWith();
		await get(empty.platform);
		expect(empty.put).toHaveBeenCalledWith(URL_, expect.any(Response));

		const kept = platformWith(new Response('<sitemapindex/>'));
		collection.countSitemapCharacters.mockClear();
		expect(await (await get(kept.platform)).text()).toBe('<sitemapindex/>');
		expect(collection.countSitemapCharacters).not.toHaveBeenCalled();
	});

	it('does not keep a failure', async () => {
		collection.countSitemapCharacters.mockRejectedValue(new Error('database down'));
		const { platform, put } = platformWith();
		expect((await get(platform)).status).toBe(503);
		expect(put).not.toHaveBeenCalled();
	});
});
