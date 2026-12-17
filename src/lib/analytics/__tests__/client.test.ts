import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('$app/environment', () => ({ browser: true }));
vi.mock('$app/navigation', () => ({ replaceState: vi.fn() }));
vi.mock('$app/state', () => ({ page: { state: {} } }));

import { initUsageTracking } from '../client';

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
