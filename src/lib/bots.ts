/**
 * Crawlers, link-preview fetchers and headless browsers that say what they
 * are. Pages that start Battle.net lookups from the browser skip them, so
 * a crawl doesn't spend the site's API budget.
 */
const BOT_PATTERN =
	/bot|crawl|spider|slurp|preview|headless|lighthouse|facebookexternalhit|externalagent|cohere-ai|embedly|whatsapp|curl|wget|python|httpclient/i;

export function isBotUserAgent(userAgent: string | null | undefined): boolean {
	return !userAgent || BOT_PATTERN.test(userAgent);
}
