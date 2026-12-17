/**
 * Stands in for the request's CSP nonce on the scripts the root layout puts
 * in the head (the AdSense loader and ModeWatcher's theme script). Components
 * never see SvelteKit's nonce, so hooks.server.ts swaps the real one in
 * (fillScriptNonces in $lib/server/scriptNonce). It means nothing to a
 * browser: a script left with it is blocked, never let through.
 */
export const SCRIPT_NONCE_PLACEHOLDER = 'mm-script-nonce';
