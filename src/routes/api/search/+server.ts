import type { RequestHandler } from './$types';
import { apiOk } from '$lib/server/apiResponses';
import { handleApiError } from '$lib/server/logger';
import { searchSite } from '$lib/server/siteSearch';
import { isSearchRegion, type SearchResponse } from '$lib/calculations/siteSearch';

/** Characters, guilds and saved teams for the site search. `r` is the visitor's likely region. */
export const GET: RequestHandler = async ({ url, setHeaders }) => {
	const query = url.searchParams.get('q') ?? '';
	const region = url.searchParams.get('r');
	try {
		const results = await searchSite(query, isSearchRegion(region) ? region : null);
		// Results are the same for everyone; a short cache absorbs retyping.
		setHeaders({ 'cache-control': 'public, max-age=60' });
		return apiOk<SearchResponse>({ results });
	} catch (error) {
		return handleApiError('api/search', error, 'Search failed.');
	}
};
