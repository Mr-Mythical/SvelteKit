import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('$app/env', () => ({ browser: true }));
vi.mock('$app/navigation', () => ({ replaceState: vi.fn() }));
vi.mock('$app/state', () => ({ page: { state: {} } }));

import { initUsageTracking, track } from '../client';

const sendBeacon = vi.fn((url: string, data: Blob) => {
	void url;
	void data;
	return true;
});

/** The events sent so far, read from the beacons. */
async function sentEvents(): Promise<{ event: string; label: string }[]> {
	const bodies = await Promise.all(sendBeacon.mock.calls.map(([, blob]) => blob.text()));
	return bodies.flatMap((body) => JSON.parse(body).events);
}

function flush() {
	window.dispatchEvent(new Event('pagehide'));
}

function link(href: string): HTMLAnchorElement {
	const anchor = document.createElement('a');
	anchor.href = href;
	anchor.textContent = 'link';
	document.body.appendChild(anchor);
	return anchor;
}

beforeAll(() => {
	Object.defineProperty(navigator, 'sendBeacon', { configurable: true, value: sendBeacon });
	initUsageTracking();
});

afterEach(() => {
	vi.restoreAllMocks();
	sendBeacon.mockClear();
	document.body.innerHTML = '';
});

describe('outbound link counting', () => {
	it('counts a left click and a middle click on an outbound link', async () => {
		const anchor = link('https://www.patreon.com/somewhere');
		anchor.addEventListener('click', (e) => e.preventDefault());
		anchor.dispatchEvent(new MouseEvent('click', { bubbles: true, button: 0 }));
		anchor.dispatchEvent(new MouseEvent('auxclick', { bubbles: true, button: 1 }));
		flush();
		expect(await sentEvents()).toEqual([
			expect.objectContaining({ event: 'outbound', label: 'patreon.com' }),
			expect.objectContaining({ event: 'outbound', label: 'patreon.com' })
		]);
	});

	it('does not count a right click, which only opens the menu', async () => {
		const anchor = link('https://www.patreon.com/somewhere');
		anchor.dispatchEvent(new MouseEvent('auxclick', { bubbles: true, button: 2 }));
		flush();
		expect(await sentEvents()).toEqual([]);
	});
});

describe('crawlers', () => {
	it.each([
		'Mozilla/5.0 (Linux; Android 6.0.1; Nexus 5X Build/MMB29P) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
		'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/140.0.0.0 Safari/537.36'
	])('counts nothing for %s', async (userAgent) => {
		vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(userAgent);
		track('pageview');
		link('https://example.org/').dispatchEvent(
			new MouseEvent('auxclick', { bubbles: true, button: 1 })
		);
		flush();
		expect(await sentEvents()).toEqual([]);
	});

	it('still counts an ordinary browser', async () => {
		vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(
			'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36'
		);
		track('pageview');
		flush();
		expect(await sentEvents()).toEqual([expect.objectContaining({ event: 'pageview' })]);
	});
});

describe('sending', () => {
	it('sends no cookies when it has to fall back to fetch', () => {
		const fetchMock = vi.fn(() => Promise.resolve(new Response(null, { status: 204 })));
		vi.stubGlobal('fetch', fetchMock);
		sendBeacon.mockReturnValueOnce(false);
		try {
			link('https://example.org/').dispatchEvent(
				new MouseEvent('auxclick', { bubbles: true, button: 1 })
			);
			flush();
			expect(fetchMock).toHaveBeenCalledWith(
				'/api/usage',
				expect.objectContaining({ credentials: 'omit', keepalive: true })
			);
		} finally {
			vi.unstubAllGlobals();
		}
	});
});
