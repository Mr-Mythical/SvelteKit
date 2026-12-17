import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/svelte';
import ScreenshotCarousel from '../addons/screenshotCarousel.svelte';

const shots = [1, 2, 3].map((n) => ({
	src: `/shot-${n}.png`,
	alt: `Screenshot ${n}`,
	caption: `Caption ${n}`
}));

const position = () => document.querySelector('.count')?.textContent;

// jsdom has no Web Animations; Svelte's slide transitions only need an object
// that finishes at once.
function stubAnimate() {
	const animation = { cancel: vi.fn(), finish: vi.fn(), onfinish: null as (() => void) | null };
	Element.prototype.animate = vi.fn(() => {
		queueMicrotask(() => animation.onfinish?.());
		return animation as unknown as Animation;
	});
}

describe('ScreenshotCarousel', () => {
	beforeEach(() => {
		vi.useFakeTimers();
		stubAnimate();
	});

	afterEach(() => {
		vi.useRealTimers();
		delete (Element.prototype as { animate?: unknown }).animate;
	});

	it('moves on by itself and keeps its counter quiet while it does', async () => {
		render(ScreenshotCarousel, { shots });
		expect(position()).toBe('1 / 3');
		expect(document.querySelector('figcaption')?.getAttribute('aria-live')).toBe('off');
		await vi.advanceTimersByTimeAsync(5000);
		expect(position()).toBe('2 / 3');
	});

	it('keeps stepping on the same interval and wraps round to the first slide', async () => {
		render(ScreenshotCarousel, { shots });
		await vi.advanceTimersByTimeAsync(5000);
		expect(position()).toBe('2 / 3');
		await vi.advanceTimersByTimeAsync(5000);
		expect(position()).toBe('3 / 3');
		await vi.advanceTimersByTimeAsync(5000);
		expect(position()).toBe('1 / 3');
	});

	it('plays on from the slide picked by hand once play is pressed', async () => {
		render(ScreenshotCarousel, { shots });
		await fireEvent.click(screen.getByRole('button', { name: 'Next screenshot' }));
		await fireEvent.click(screen.getByRole('button', { name: 'Play the slideshow' }));
		await vi.advanceTimersByTimeAsync(5000);
		expect(position()).toBe('3 / 3');
	});

	it('has a pause button that stops and restarts the slides', async () => {
		render(ScreenshotCarousel, { shots });
		const pause = screen.getByRole('button', { name: 'Pause the slideshow' });
		await fireEvent.click(pause);
		await vi.advanceTimersByTimeAsync(15000);
		expect(position()).toBe('1 / 3');
		expect(document.querySelector('figcaption')?.getAttribute('aria-live')).toBe('polite');

		await fireEvent.click(screen.getByRole('button', { name: 'Play the slideshow' }));
		await vi.advanceTimersByTimeAsync(5000);
		expect(position()).toBe('2 / 3');
	});

	it('stays put after the user moves it by hand, even once the mouse leaves', async () => {
		render(ScreenshotCarousel, { shots });
		const region = screen.getByRole('region', { name: 'Addon screenshots' });
		await fireEvent.mouseEnter(region);
		await fireEvent.click(screen.getByRole('button', { name: 'Next screenshot' }));
		await fireEvent.mouseLeave(region);
		await vi.advanceTimersByTimeAsync(15000);
		expect(position()).toBe('2 / 3');
		expect(screen.getByRole('button', { name: 'Play the slideshow' })).toBeInTheDocument();
	});

	it('does not restart when the mouse leaves while focus is still inside', async () => {
		render(ScreenshotCarousel, { shots });
		const region = screen.getByRole('region', { name: 'Addon screenshots' });
		await fireEvent.mouseEnter(region);
		await fireEvent.focusIn(screen.getByRole('button', { name: 'Previous screenshot' }));
		await fireEvent.mouseLeave(region);
		await vi.advanceTimersByTimeAsync(15000);
		expect(position()).toBe('1 / 3');
	});

	it('marks the shown screenshot with plain buttons, not tabs', async () => {
		render(ScreenshotCarousel, { shots });
		expect(screen.queryByRole('tab')).toBeNull();
		const group = screen.getByRole('group', { name: 'Choose screenshot' });
		const dots = [...group.querySelectorAll('button')];
		expect(dots.map((d) => d.getAttribute('aria-current'))).toEqual(['true', null, null]);
		await fireEvent.click(screen.getByRole('button', { name: 'Screenshot 3: Caption 3' }));
		expect(position()).toBe('3 / 3');
		expect(dots.map((d) => d.getAttribute('aria-current'))).toEqual([null, null, 'true']);
	});

	it('moves with the arrow keys from its buttons, and the region itself is not a tab stop', async () => {
		render(ScreenshotCarousel, { shots });
		const region = screen.getByRole('region', { name: 'Addon screenshots' });
		expect(region).not.toHaveAttribute('tabindex');

		await fireEvent.keyDown(screen.getByRole('button', { name: 'Next screenshot' }), {
			key: 'ArrowRight'
		});
		expect(position()).toBe('2 / 3');
		await fireEvent.keyDown(screen.getByRole('button', { name: 'Screenshot 1: Caption 1' }), {
			key: 'ArrowLeft'
		});
		expect(position()).toBe('1 / 3');
		// Moving by hand pauses the slides, as the buttons do.
		expect(screen.getByRole('button', { name: 'Play the slideshow' })).toBeInTheDocument();
	});

	it('does not rotate or offer a pause button under reduced motion', async () => {
		vi.mocked(window.matchMedia).mockImplementationOnce(
			(query: string) => ({ matches: true, media: query }) as MediaQueryList
		);
		render(ScreenshotCarousel, { shots });
		await vi.advanceTimersByTimeAsync(15000);
		expect(position()).toBe('1 / 3');
		expect(screen.queryByRole('button', { name: /slideshow/ })).toBeNull();
	});
});
