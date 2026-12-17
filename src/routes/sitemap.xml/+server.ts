import { absoluteUrl, SITE_ROUTES } from '$lib/data/siteRoutes';

// Built only from the route list in the code, so it is written once at build
// time and served as a static file, without starting the server function.
export const prerender = true;

export const GET = () => {
	const urls = SITE_ROUTES.map(
		(route) => `  <url>
    <loc>${absoluteUrl(route.path)}</loc>
    <lastmod>${route.lastmod}</lastmod>
    <changefreq>${route.changefreq}</changefreq>
    <priority>${route.priority}</priority>
  </url>`
	).join('\n');

	const sitemap = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls}
</urlset>`;

	return new Response(sitemap, {
		headers: {
			'Content-Type': 'application/xml; charset=utf-8',
			'Cache-Control': 'public, max-age=3600'
		}
	});
};
