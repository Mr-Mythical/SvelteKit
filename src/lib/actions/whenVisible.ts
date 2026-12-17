/**
 * An attachment (`{@attach whenVisible(callback)}`) that calls `callback`
 * once, the first time the element comes near the viewport.
 *
 * Used to mount boss preview charts lazily: each preview asks the server for
 * two damage series, and a list of every boss would otherwise send them all
 * on load, most of them for rows below the fold.
 *
 * Without IntersectionObserver (old browsers, tests) the callback runs at
 * once, so content is never held back.
 */
export function whenVisible(
	onVisible: () => void,
	options: { rootMargin?: string } = {}
): (node: Element) => void | (() => void) {
	const { rootMargin = '200px 0px' } = options;
	return (node) => {
		if (typeof IntersectionObserver === 'undefined') {
			onVisible();
			return;
		}
		let done = false;
		const observer = new IntersectionObserver(
			(entries) => {
				if (done || !entries.some((entry) => entry.isIntersecting)) return;
				done = true;
				observer.disconnect();
				onVisible();
			},
			{ rootMargin }
		);
		observer.observe(node);
		return () => observer.disconnect();
	};
}
