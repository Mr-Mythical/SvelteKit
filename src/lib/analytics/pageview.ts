import type { AfterNavigate } from '@sveltejs/kit';

/**
 * Whether a navigation is a new page view. Pages that keep their state in the
 * query string call goto(..., { replaceState: true }) on the same path (the
 * raid log on each fight, the calculator on reset or import); counting those
 * would count one visit to a tool many times.
 */
export function isNewPageview(navigation: Pick<AfterNavigate, 'type' | 'from' | 'to'>): boolean {
	if (navigation.type === 'enter') return true;
	return navigation.from?.url.pathname !== navigation.to?.url.pathname;
}
