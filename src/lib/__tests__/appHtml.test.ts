import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = process.cwd();
const html = readFileSync(join(root, 'src/app.html'), 'utf8');
const head = html.slice(html.indexOf('<head>'), html.indexOf('</head>'));

describe('src/app.html', () => {
	it('marks html.js in the head, before the page content, so reveal styles only hide with scripts', () => {
		const script = head.indexOf("document.documentElement.classList.add('js')");
		expect(script).toBeGreaterThan(-1);
		expect(script).toBeLessThan(head.indexOf('%sveltekit.head%'));
	});

	it('links only icons that ship in static/', () => {
		const hrefs = [
			...head.matchAll(/<link rel="(?:icon|mask-icon|apple-touch-icon)"[^>]*href="([^"]+)"/g)
		].map((m) => m[1]);
		expect(hrefs).toEqual(
			expect.arrayContaining(['/favicon-16x16.png', '/favicon-32x32.png', '/safari-pinned-tab.svg'])
		);
		for (const href of hrefs) expect(existsSync(join(root, 'static', href))).toBe(true);
	});
});
