/**
 * Hides the images inside an element that fail to load.
 *
 * An onerror={...} handler, or an action, on an <img> makes Svelte render
 * inline onload/onerror="this.__e=event" attributes so it can replay events
 * that happen before hydration. The site's nonce-based Content-Security-Policy
 * blocks inline handlers, so the browser logs a violation and the replay never
 * happens. Put this action on the images' container instead: it hides images
 * that already failed, then catches later errors in the capture phase (error
 * events do not bubble).
 */
export function hideBrokenImages(container: HTMLElement) {
	const failed = (img: HTMLImageElement) =>
		img.complete && img.naturalWidth === 0 && img.getAttribute('src');
	for (const img of container.querySelectorAll('img')) {
		if (failed(img)) img.hidden = true;
	}
	const onError = (event: Event) => {
		if (event.target instanceof HTMLImageElement) event.target.hidden = true;
	};
	container.addEventListener('error', onError, true);
	return {
		destroy() {
			container.removeEventListener('error', onError, true);
		}
	};
}
