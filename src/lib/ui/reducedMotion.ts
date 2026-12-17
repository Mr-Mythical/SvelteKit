/**
 * True when the visitor asked the system for reduced motion. Charts read it
 * when they are set up so Chart.js skips its draw-in animation, which CSS
 * media queries cannot reach because Chart.js animates the canvas itself.
 * False on the server and in browsers without matchMedia.
 */
export function prefersReducedMotion(): boolean {
	if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
	return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * The Chart.js `animation` option: `false` turns every chart animation off
 * when reduced motion is set; `undefined` keeps Chart.js's default.
 */
export function chartAnimation(): false | undefined {
	return prefersReducedMotion() ? false : undefined;
}
