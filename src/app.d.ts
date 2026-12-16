// See https://kit.svelte.dev/docs/types#app
// for information about these interfaces
import type { Session } from '@auth/core/types';
import type { ScoreTiers } from '$lib/calculations/scoreColor';

/** The part of Cloudflare's ExecutionContext the app uses. */
interface WaitUntilContext {
	waitUntil: (promise: Promise<unknown>) => void;
}

declare global {
	namespace App {
		// interface Error {}
		interface Locals {
			/** Set by Auth.js's handle. */
			auth?: () => Promise<Session | null>;
			getSession?: () => Promise<Session | null>;
			/**
			 * Set when Auth.js could not look the session up (the database failed),
			 * so a null session there means "unknown", not "signed out".
			 */
			sessionLookupFailed?: boolean;
		}
		interface PageData {
			session?: Session | null;
			/** Raider.IO's score colours, from the root layout. Null when they could not be loaded in time. */
			scoreTiers?: ScoreTiers | null;
		}
		// interface PageState {}
		interface Platform {
			/** Keeps work running after the response is sent. */
			ctx: WaitUntilContext;
			/** @deprecated adapter-cloudflare's old name for `ctx`; both are set. */
			context: WaitUntilContext;
			caches: CacheStorage & { default: Cache };
			/** Cloudflare's details about the request, such as the visitor's country. */
			cf?: { country?: string; continent?: string };
		}
	}
}

export {};
