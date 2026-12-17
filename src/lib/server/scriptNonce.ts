import { SCRIPT_NONCE_PLACEHOLDER } from '$lib/ui/scriptNonce';

/**
 * ModeWatcher's theme script, as it renders with the placeholder nonce (no
 * quotes). It is the last thing the root layout puts in the head, so
 * everything before its end is app.html, SvelteKit's own tags and the root
 * layout: nothing a page, a load or a visitor's text can add to.
 */
const ROOT_HEAD_END = `<script nonce=${SCRIPT_NONCE_PLACEHOLDER}>`;

/** The placeholder, quoted (a Svelte attribute) or bare (ModeWatcher). */
const PLACEHOLDER_ATTRIBUTE = new RegExp(`nonce="?${SCRIPT_NONCE_PLACEHOLDER}"?`, 'g');

/**
 * SvelteKit's nonce for this page, from app.html's first script, which comes
 * before anything a component renders. SvelteKit writes it as base64.
 */
const KIT_NONCE = /<script nonce="([A-Za-z0-9+/=]+)"/;

/**
 * Give the root layout's head scripts the request's CSP nonce, so they run
 * under kit.csp's nonce policy. Only the part of the page up to ModeWatcher's
 * script is changed. A page's own text comes after it, so a placeholder a
 * visitor manages to get into the page (in a name, say) is never turned into
 * the real nonce. With no nonce on the page (no CSP), the attribute is
 * dropped. Called with the first chunk of the page, which holds the head.
 */
export function fillScriptNonces(html: string): string {
	const at = html.indexOf(ROOT_HEAD_END);
	if (at === -1) return html;
	const end = at + ROOT_HEAD_END.length;
	const head = html.slice(0, end);
	const nonce = KIT_NONCE.exec(head)?.[1];
	const filled = head.replace(PLACEHOLDER_ATTRIBUTE, nonce ? `nonce="${nonce}"` : '');
	return filled + html.slice(end);
}
