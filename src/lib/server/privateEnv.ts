import * as declared from '$app/env/private';

/**
 * The server's environment variables. Only those listed in src/env.ts are
 * here; reading any other name is a type error.
 */
export const env: typeof declared = declared;
