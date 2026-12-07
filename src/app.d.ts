// See https://kit.svelte.dev/docs/types#app
// for information about these interfaces
import type { Session } from '@auth/core/types';

declare global {
	namespace App {
		// interface Error {}
		interface Locals {
			session?: Session;
			auth?: () => Promise<Session | null>;
			getSession?: () => Promise<Session | null>;
		}
		interface PageData {
			session?: Session;
		}
		// interface PageState {}
		interface Platform {
			env: {
				COUNTER: DurableObjectNamespace;
			};
			context: {
				waitUntil: (promise: Promise<unknown>) => void;
			};
			caches: CacheStorage & { default: Cache };
			/** Cloudflare's details about the request, such as the visitor's country. */
			cf?: { country?: string; continent?: string };
		}
	}
}

export {};
