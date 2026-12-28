import type { RequestHandler } from './$types';
import { apiOk } from '$lib/server/apiResponses';
import { keptResponse } from '$lib/server/edgeCache';
import { handleApiError } from '$lib/server/logger';
import { searchSite } from '$lib/server/siteSearch';
import { isSearchRegion, type SearchResponse } from '$lib/calculations/siteSearch';

/** Characters, guilds and saved teams for the site search. `r` is the visitor's likely region. */
export const GET: RequestHandler = async ({ url, platform }) => {
	const query = url.searchParams.get('q') ?? '';
	const region = url.searchParams.get('r');
	// One copy per search, whatever else is in the address.
	const key = `${url.origin}${url.pathname}?${new URLSearchParams({ q: query, r: region ?? '' })}`;
	const cache = platform?.caches?.default;
	try {
		const kept = await keptResponse(cache, key);
		if (kept) return kept;

		const results = await searchSite(query, isSearchRegion(region) ? region : null);
		// Results are the same for everyone; a short cache absorbs retyping.
		const response = apiOk<SearchResponse>({ results });
		response.headers.set('cache-control', 'public, max-age=60');
		if (cache) {
			platform?.ctx?.waitUntil(cache.put(key, response.clone()).catch(() => undefined));
		}
		return response;
	} catch (error) {
		return handleApiError('api/search', error, 'Search failed.');
	}
};
