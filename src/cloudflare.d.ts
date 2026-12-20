/** The part of Cloudflare's runtime module the site uses. */
declare module 'cloudflare:workers' {
	/** Keeps work running after the response is sent, for the request in progress. */
	export function waitUntil(promise: Promise<unknown>): void;
}
