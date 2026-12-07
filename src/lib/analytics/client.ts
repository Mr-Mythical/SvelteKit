/**
 * Client side of the anonymous usage counters.
 *
 * Events are queued and sent in one request when the tab is hidden or a few
 * seconds after the first event, so a typical visit costs one request. Visitors
 * who send Do Not Track or Global Privacy Control are not counted at all.
 */
import { browser } from '$app/environment';
import { MAX_EVENTS_PER_BATCH, type UsageEventName } from './events';

const ENDPOINT = '/api/usage';
const FLUSH_DELAY_MS = 5000;

let queue: { event: UsageEventName; path: string; label: string }[] = [];
let flushTimer: ReturnType<typeof setTimeout> | undefined;
let initialized = false;

function optedOut(): boolean {
	const nav = navigator as Navigator & { globalPrivacyControl?: boolean };
	return nav.doNotTrack === '1' || nav.globalPrivacyControl === true;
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
				keepalive: true
			}).catch(() => {});
		}
	} catch {
		// Counting is best-effort; never surface a failure to the visitor.
	}
	if (queue.length > 0) flushTimer = setTimeout(flush, FLUSH_DELAY_MS);
}

/** Count one event against the current page. Safe to call anywhere; no-op on the server. */
export function track(event: UsageEventName, label = ''): void {
	if (!browser || optedOut()) return;
	queue.push({ event, path: window.location.pathname, label });
	if (queue.length >= MAX_EVENTS_PER_BATCH) flush();
	else if (!flushTimer) flushTimer = setTimeout(flush, FLUSH_DELAY_MS);
}

function onDocumentClick(e: MouseEvent) {
	const anchor = (e.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null;
	if (!anchor) return;
	let url: URL;
	try {
		url = new URL(anchor.href, window.location.href);
	} catch {
		return;
	}
	if (!/^https?:$/.test(url.protocol) || url.host === window.location.host) return;
	track('outbound', anchor.dataset.trackLabel || url.hostname.replace(/^www\./, ''));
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
