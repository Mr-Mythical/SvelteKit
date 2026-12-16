import { describe, expect, it } from 'vitest';
import * as route from '../+server';
import { feedRoutes } from '$lib/data/siteRoutes';

describe('GET /feed.xml', () => {
	it('is written once at build time', () => {
		expect(route.prerender).toBe(true);
	});

	it('declares the British English the site is written in', async () => {
		const rss = await route.GET().text();
		expect(rss).toContain('<language>en-gb</language>');
	});

	it('has one escaped item per page in the feed', async () => {
		const rss = await route.GET().text();
		expect(rss.match(/<item>/g)).toHaveLength(feedRoutes().length);
		// Titles and descriptions carry no raw markup characters.
		for (const text of rss.match(/<(title|description)>[^<]*<\/\1>/g) ?? []) {
			expect(text.replace(/&(amp|lt|gt|quot|apos);/g, '')).not.toMatch(/&/);
		}
	});
});
