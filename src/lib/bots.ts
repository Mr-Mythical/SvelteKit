/**
 * Crawlers, link-preview fetchers and headless browsers that say what they
 * are. Pages that start Battle.net lookups from the browser skip them, so
 * a crawl doesn't spend the site's API budget.
 */
const BOT_PATTERN =
	/bot|crawl|spider|slurp|preview|headless|lighthouse|facebookexternalhit|externalagent|cohere-ai|embedly|whatsapp|curl|wget|python|httpclient/i;

/**
 * Phone brands whose model names contain "bot". They are taken out before the
 * test so real visitors on those phones are not treated as crawlers. (A
 * lookbehind would do the same, but this module also runs in the browser and
 * Safari before 16.4 cannot parse one.)
 */
const BOT_NAMED_BRANDS = /cubot/gi;

export function isBotUserAgent(userAgent: string | null | undefined): boolean {
	return !userAgent || BOT_PATTERN.test(userAgent.replace(BOT_NAMED_BRANDS, ''));
}
