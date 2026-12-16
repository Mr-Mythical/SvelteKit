import { describe, expect, it } from 'vitest';
import * as route from '../+server';
import { absoluteUrl, SITE_ROUTES } from '$lib/data/siteRoutes';

describe('GET /sitemap.xml', () => {
	it('is written once at build time', () => {
		expect(route.prerender).toBe(true);
	});

	it('gives each page its priority exactly as the route list sets it', async () => {
		const xml = await route.GET().text();
		for (const page of SITE_ROUTES) {
			expect(xml).toContain(
				`<loc>${absoluteUrl(page.path)}</loc>\n    <lastmod>${page.lastmod}</lastmod>\n    <changefreq>${page.changefreq}</changefreq>\n    <priority>${page.priority}</priority>`
			);
		}
		// 0.85, 0.8 and 0.75 stay apart instead of all rounding to 0.8.
		const priorities = new Set(xml.match(/<priority>[^<]+<\/priority>/g));
		expect(priorities.size).toBe(new Set(SITE_ROUTES.map((page) => page.priority)).size);
	});
});
