import { describe, expect, it } from 'vitest';
import { fillScriptNonces } from '../scriptNonce';
import { SCRIPT_NONCE_PLACEHOLDER } from '$lib/ui/scriptNonce';

const appHtmlScript =
	'<script nonce="r4nd0m+/Nonce==">document.documentElement.classList.add("js");</script>';
const adsense = `<script async src="https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js" crossorigin="anonymous" nonce="${SCRIPT_NONCE_PLACEHOLDER}"></script>`;
const modeWatcher = `<script nonce=${SCRIPT_NONCE_PLACEHOLDER}>(function(){})();</script>`;

function page(head: string, body = '<p>A page</p>'): string {
	return `<!doctype html><html><head>${appHtmlScript}${head}<title>Page</title></head><body>${body}</body></html>`;
}

describe('fillScriptNonces', () => {
	it("gives the root layout's head scripts SvelteKit's nonce", () => {
		const html = fillScriptNonces(page(adsense + modeWatcher));
		expect(html).toContain('crossorigin="anonymous" nonce="r4nd0m+/Nonce=="></script>');
		expect(html).toContain('<script nonce="r4nd0m+/Nonce==">(function(){})();</script>');
		expect(html).not.toContain(SCRIPT_NONCE_PLACEHOLDER);
	});

	it('fills ModeWatcher alone when ads are off', () => {
		const html = fillScriptNonces(page(modeWatcher));
		expect(html).toContain('<script nonce="r4nd0m+/Nonce==">(function(){})();</script>');
	});

	it('never fills a placeholder that comes after the root layout head', () => {
		// Text a visitor got into the page, after the root layout's head scripts.
		const planted = `<script nonce="${SCRIPT_NONCE_PLACEHOLDER}">alert(1)</script>`;
		const html = fillScriptNonces(page(modeWatcher + `<meta content="x">`, planted));
		expect(html).toContain(planted);
		expect(html.match(/r4nd0m\+\/Nonce==/g)).toHaveLength(2);
	});

	it('drops the placeholder when the page has no nonce', () => {
		const html = fillScriptNonces(
			`<html><head><script nonce="">x</script>${adsense}${modeWatcher}</head></html>`
		);
		expect(html).not.toContain(SCRIPT_NONCE_PLACEHOLDER);
		expect(html).toContain('<script >(function(){})();</script>');
	});

	it('leaves a page without the theme script as it is', () => {
		const html = `<html><head>${appHtmlScript}${adsense}</head></html>`;
		expect(fillScriptNonces(html)).toBe(html);
	});
});
