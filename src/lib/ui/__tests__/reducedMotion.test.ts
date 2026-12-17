import { afterEach, describe, expect, it, vi } from 'vitest';
import { chartAnimation, prefersReducedMotion } from '../reducedMotion';

function mockReducedMotion(reduce: boolean) {
	vi.spyOn(window, 'matchMedia').mockImplementation(
		(query: string) =>
			({
				matches: reduce && query === '(prefers-reduced-motion: reduce)',
				media: query
			}) as MediaQueryList
	);
}

describe('prefersReducedMotion', () => {
	afterEach(() => {
		vi.restoreAllMocks();
	});

	it('follows the reduced motion media query', () => {
		mockReducedMotion(true);
		expect(prefersReducedMotion()).toBe(true);
		expect(chartAnimation()).toBe(false);
	});

	it('keeps the Chart.js default when motion is allowed', () => {
		mockReducedMotion(false);
		expect(prefersReducedMotion()).toBe(false);
		expect(chartAnimation()).toBeUndefined();
	});

	it('treats a browser without matchMedia as allowing motion', () => {
		const original = window.matchMedia;
		// @ts-expect-error simulate an environment without matchMedia
		window.matchMedia = undefined;
		try {
			expect(prefersReducedMotion()).toBe(false);
		} finally {
			window.matchMedia = original;
		}
	});
});
