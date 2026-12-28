/**
 * Client side of the anonymous usage counters.
 *
 * Events are queued and sent in one request when the tab is hidden or a few
 * seconds after the first event, so a typical visit costs one request. Visitors
 * who send Do Not Track or Global Privacy Control are not counted at all, nor
 * are crawlers that say what they are: some run the page's scripts, and would
 * otherwise drown out the players on character and guild pages. The user agent
 * is only checked here in the browser; it is not put in the event or stored.
 */
import { browser } from '$app/env';
import { replaceState } from '$app/navigation';
import { page } from '$app/state';
import { isBotUserAgent } from '$lib/bots';
import {
	ARRIVAL_PARAM,
	MAX_EVENTS_PER_BATCH,
	arrivalSource,
	withoutArrivalParam,
	type ClientUsageEventName
} from './events';

const ENDPOINT = '/api/usage';
const FLUSH_DELAY_MS = 5000;

const queue: { event: ClientUsageEventName; path: string; label: string }[] = [];
let flushTimer: ReturnType<typeof setTimeout> | undefined;
let initialized = false;

/** Whether this visitor is left out: they asked not to be tracked, or are a known crawler. */
function notCounted(): boolean {
	const nav = navigator as Navigator & { globalPrivacyControl?: boolean };
	return (
		nav.doNotTrack === '1' || nav.globalPrivacyControl === true || isBotUserAgent(nav.userAgent)
	);
}

function flush() {
	if (flushTimer) {
		clearTimeout(flushTimer);
		flushTimer = undefined;
	}
	if (queue.length === 0) return;
	const body = JSON.stringify({ events: queue.splice(0, MAX_EVENTS_PER_BATCH) });
	try {
		const blob = new Blob([body], { type: 'application/json' });
		if (!navigator.sendBeacon?.(ENDPOINT, blob)) {
			void fetch(ENDPOINT, {
				method: 'POST',
				body,
				headers: { 'Content-Type': 'application/json' },
				keepalive: true,
				// The counters need no cookies. sendBeacon cannot leave them out,
				// but /api/usage never reads them.
				credentials: 'omit'
			}).catch(() => {});
		}
	} catch {
		// Counting is best-effort; never surface a failure to the visitor.
	}
	if (queue.length > 0) flushTimer = setTimeout(flush, FLUSH_DELAY_MS);
}

/** Count one event against the current page. Safe to call anywhere; no-op on the server. */
export function track(event: ClientUsageEventName, label = ''): void {
	if (!browser || notCounted()) return;
	queue.push({ event, path: window.location.pathname, label });
	if (queue.length >= MAX_EVENTS_PER_BATCH) flush();
	else if (!flushTimer) flushTimer = setTimeout(flush, FLUSH_DELAY_MS);
}

function onDocumentClick(e: MouseEvent) {
	// auxclick fires for every button but the main one. Only the middle button
	// (open in a new tab) follows the link; a right-click opens a menu.
	if (e.type === 'auxclick' && e.button !== 1) return;
	const anchor = (e.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null;
	if (!anchor) return;
	let url: URL;
	try {
		url = new URL(anchor.href, window.location.href);
	} catch {
		return;
	}
	if (!/^https?:$/.test(url.protocol)) return;
	if (url.host === window.location.host) {
		// A link to another part of the site counts only when it is tagged.
		if (anchor.dataset.trackLabel) track('next_step', anchor.dataset.trackLabel);
		return;
	}
	track('outbound', anchor.dataset.trackLabel || url.hostname.replace(/^www\./, ''));
}

/**
 * Count a visit that came in through a tagged link (`?src=addon`), then take
 * the tag out of the address bar so a link copied from there does not carry
 * it on. Call when the site is first entered.
 */
export function trackArrival(): void {
	if (!browser) return;
	const { pathname, search, hash } = window.location;
	if (!new RegExp(`[?&]${ARRIVAL_PARAM}=`).test(search)) return;
	const source = arrivalSource(search);
	if (source) track('arrival', source);
	// The router accepts address changes only once it has started.
	setTimeout(async () => {
		try {
			await replaceState(pathname + withoutArrivalParam(search) + hash, page.state);
		} catch {
			// The tag stays in the address bar; nothing else depends on it.
		}
	}, 0);
}

/** Wire up outbound-link counting and flush-on-hide. Call once from the root layout. */
export function initUsageTracking(): void {
	if (!browser || initialized) return;
	initialized = true;
	document.addEventListener('click', onDocumentClick, { capture: true });
	document.addEventListener('auxclick', onDocumentClick, { capture: true });
	document.addEventListener('visibilitychange', () => {
		if (document.visibilityState === 'hidden') flush();
	});
	window.addEventListener('pagehide', flush);
}
