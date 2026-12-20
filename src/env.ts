import { defineEnvVars } from '@sveltejs/kit/env';

/**
 * Every variable the site reads. SvelteKit hands the server only the ones
 * listed here: one that is missing from this list is undefined at run time
 * even when it is set in Cloudflare. All are private, read when the server
 * starts, and optional, so a build or a test run needs none of them; the code
 * that uses one says what happens without it.
 */
const optional = { schema: (value: string | undefined) => value };

export const variables = defineEnvVars({
	DATABASE_USER_URL: optional,

	AUTH_SECRET: optional,
	// Read by Auth.js itself: the site's address for local OAuth, and the old
	// secrets still accepted while AUTH_SECRET is being changed.
	AUTH_URL: optional,
	AUTH_SECRET_1: optional,
	AUTH_SECRET_2: optional,
	AUTH_SECRET_3: optional,
	AUTH_REDIRECT_PROXY_URL: optional,
	AUTH_BATTLENET_ID: optional,
	AUTH_BATTLENET_SECRET: optional,
	AUTH_BATTLENET_ISSUER: optional,

	BLIZZARD_CLIENT_ID: optional,
	BLIZZARD_CLIENT_SECRET: optional,
	WCL_CLIENT_ID: optional,
	WCL_CLIENT_SECRET: optional,

	DISCORD_APPLICATION_ID: optional,
	DISCORD_PUBLIC_KEY: optional,
	DISCORD_BOT_TOKEN: optional,
	DISCORD_CRON_SECRET: optional,

	PATREON_CLIENT_ID: optional,
	PATREON_CLIENT_SECRET: optional,
	PATREON_CAMPAIGN_ID: optional,

	ADDON_DATA_SECRET: optional,
	COLLECTOR_SECRET: optional,
	CHARACTER_SITEMAP_MAX: optional
});
