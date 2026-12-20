import { afterEach, describe, expect, it, vi } from 'vitest';

const env = vi.hoisted(() => ({}) as Record<string, string | undefined>);
vi.mock('$lib/server/privateEnv', () => ({ env }));

import {
	characterUrlsetXml,
	sitemapCharacterLimit,
	sitemapFileCount,
	sitemapIndexXml,
	URLS_PER_FILE
} from '../characterSitemap';

afterEach(() => {
	delete env.CHARACTER_SITEMAP_MAX;
});

describe('character sitemap', () => {
	it('defaults to 5,000 characters and reads the setting', () => {
		expect(sitemapCharacterLimit()).toBe(5000);
		env.CHARACTER_SITEMAP_MAX = '0';
		expect(sitemapCharacterLimit()).toBe(0);
		env.CHARACTER_SITEMAP_MAX = '25000';
		expect(sitemapCharacterLimit()).toBe(25000);
		env.CHARACTER_SITEMAP_MAX = 'lots';
		expect(sitemapCharacterLimit()).toBe(5000);
	});

	it('keeps a file small enough to build within a request’s CPU time', () => {
		expect(URLS_PER_FILE).toBe(2000);
		// An index always lists one file, even before any character has a score.
		expect(sitemapFileCount(0)).toBe(1);
		expect(sitemapFileCount(1)).toBe(1);
		expect(sitemapFileCount(2000)).toBe(1);
		expect(sitemapFileCount(5000)).toBe(3);
	});

	it('lists one file per page', () => {
		const xml = sitemapIndexXml(2);
		expect(xml).toContain('<loc>https://mrmythical.com/sitemaps/characters-1.xml</loc>');
		expect(xml).toContain('<loc>https://mrmythical.com/sitemaps/characters-2.xml</loc>');
	});

	it('writes escaped character URLs with a lastmod date', () => {
		const xml = characterUrlsetXml([
			{
				region: 'eu',
				realm: 'tarren-mill',
				name: 'thrall',
				scoreAt: new Date('2026-12-01T10:00:00Z')
			},
			{ region: 'us', realm: 'area-52', name: 'ålvä', scoreAt: null }
		]);
		expect(xml).toContain('<loc>https://mrmythical.com/character/eu/tarren-mill/thrall</loc>');
		expect(xml).toContain('<lastmod>2026-12-01</lastmod>');
		expect(xml).toContain(`/character/us/area-52/${encodeURIComponent('ålvä')}</loc>`);
		expect(xml.match(/<lastmod>/g)).toHaveLength(1);
	});
});
