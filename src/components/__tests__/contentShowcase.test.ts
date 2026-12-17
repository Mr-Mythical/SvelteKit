import { fireEvent, render, screen } from '@testing-library/svelte';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import ContentShowcase from '../layout/contentShowcase.svelte';

describe('ContentShowcase', () => {
	beforeEach(() => {
		vi.useFakeTimers();
	});

	afterEach(() => {
		vi.useRealTimers();
		vi.clearAllMocks();
	});

	it('renders the first banner image on initial load', () => {
		const { container } = render(ContentShowcase);

		const image = container.querySelector('img');
		expect(image).toBeTruthy();
		expect(image?.src).toContain('content-default.png');
		expect(image?.alt).toBe('RXP premium guides: level ultra-fast. Claim 10% off now!');
	});

	it('renders the content link with correct href', () => {
		const { container } = render(ContentShowcase);

		const link = container.querySelector('a');
		expect(link).toBeTruthy();
		expect(link?.href).toBe('https://shop.restedxp.com/ref/Braunerr/');
		expect(link?.target).toBe('_blank');
		expect(link?.rel).toBe('sponsored noopener noreferrer');
	});

	it('names the advertiser and says it is an ad that opens a new tab', () => {
		render(ContentShowcase);
		const link = screen.getByRole('link', {
			name: 'Ad: RXP premium guides: level ultra-fast. Claim 10% off now! (RestedXP affiliate link, opens in a new tab)'
		});
		// The words on the banner are part of the name (label in name), so a
		// voice-control user can say what they see.
		expect(link).not.toHaveAttribute('aria-label');
		expect(link).toBeInTheDocument();
		expect(screen.getByText('Ad')).toBeInTheDocument();
	});

	it('has correct structure', () => {
		const { container } = render(ContentShowcase);

		const contentDiv = container.querySelector('div');
		const link = container.querySelector('a');
		const image = container.querySelector('img');

		expect(contentDiv).toBeTruthy();
		expect(link).toBeTruthy();
		expect(image).toBeTruthy();
	});

	it('has proper image dimensions', () => {
		const { container } = render(ContentShowcase);

		const image = container.querySelector('img');
		expect(image?.width).toBe(728);
		expect(image?.height).toBe(90);
	});

	it('applies hover effects and has proper styling', () => {
		const { container } = render(ContentShowcase);

		const link = container.querySelector('a');
		expect(link?.className).toContain('hover:scale-105');
		expect(link?.className).toContain('transition-transform');

		const image = container.querySelector('img');
		expect(image?.className).toContain('block');
		expect(image?.className).toContain('h-full');
		expect(image?.className).toContain('w-full');
	});

	it('keeps the box the same shape as the 728x90 banner', () => {
		const { container } = render(ContentShowcase);

		const box = container.querySelector('img')?.closest('a')?.parentElement;
		expect(box?.className).toContain('aspect-[728/90]');
		expect(box?.className).toContain('max-w-[728px]');
		expect(box?.className).not.toContain('h-[90px]');
	});

	/**
	 * jsdom lays nothing out, so the ad-blocker probe always reads as blocked.
	 * Give elements a size so the banner behaves as it does without a blocker.
	 */
	function withoutAdBlocker() {
		vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(1);
		vi.spyOn(HTMLElement.prototype, 'offsetParent', 'get').mockReturnValue(document.body);
	}

	afterEach(() => {
		vi.restoreAllMocks();
	});

	it('shows only the Patreon panel, with no rotation controls, behind an ad blocker', async () => {
		const { container } = render(ContentShowcase);
		await vi.advanceTimersByTimeAsync(100);
		expect(container.querySelector('a[href="/support"]')).not.toBeNull();
		expect(container.querySelector('img')).toBeNull();
		expect(screen.queryByRole('button')).toBeNull();
	});

	const shownSrc = (container: HTMLElement) => container.querySelector('img')?.getAttribute('src');
	const patreonShown = (container: HTMLElement) =>
		container.querySelector('a[href="/support"]') !== null;

	it('rotates every 15 seconds and every second turn shows the Patreon panel', async () => {
		withoutAdBlocker();
		const { container } = render(ContentShowcase);
		await vi.advanceTimersByTimeAsync(100);
		expect(shownSrc(container)).toContain('content-default.png');
		await vi.advanceTimersByTimeAsync(15_000);
		expect(shownSrc(container)).toContain('content-classic.png');
		await vi.advanceTimersByTimeAsync(15_000);
		expect(patreonShown(container)).toBe(true);
	});

	it('marks the shown banner and restarts the wait when one is picked', async () => {
		withoutAdBlocker();
		const { container } = render(ContentShowcase);
		await vi.advanceTimersByTimeAsync(100);
		const dots = screen.getAllByRole('button', { name: /^Show RestedXP ad/ });
		expect(dots).toHaveLength(5);
		expect(dots.map((d) => d.getAttribute('aria-current'))).toEqual([
			'true',
			null,
			null,
			null,
			null
		]);
		await vi.advanceTimersByTimeAsync(10_000);
		await fireEvent.click(screen.getByRole('button', { name: 'Show RestedXP ad 4 of 5' }));
		expect(shownSrc(container)).toContain('content-expansion.png');
		expect(dots[3].getAttribute('aria-current')).toBe('true');
		// 10 s after the pick would have been the old timer's turn.
		await vi.advanceTimersByTimeAsync(10_000);
		expect(shownSrc(container)).toContain('content-expansion.png');
	});

	it('stops rotating while the pointer is over it, and on request', async () => {
		withoutAdBlocker();
		const { container } = render(ContentShowcase);
		await vi.advanceTimersByTimeAsync(100);
		const section = container.querySelector('section')!;
		await fireEvent.mouseEnter(section);
		await vi.advanceTimersByTimeAsync(60_000);
		expect(shownSrc(container)).toContain('content-default.png');
		await fireEvent.mouseLeave(section);

		await fireEvent.click(screen.getByRole('button', { name: 'Stop rotating the banner' }));
		await vi.advanceTimersByTimeAsync(60_000);
		expect(shownSrc(container)).toContain('content-default.png');
		expect(screen.getByRole('button', { name: 'Start rotating the banner' })).toBeInTheDocument();
	});

	it('does not rotate when reduced motion is asked for', async () => {
		withoutAdBlocker();
		vi.mocked(window.matchMedia).mockImplementationOnce(
			(query: string) => ({ matches: true, media: query }) as MediaQueryList
		);
		const { container } = render(ContentShowcase);
		await vi.advanceTimersByTimeAsync(60_000);
		expect(shownSrc(container)).toContain('content-default.png');
		expect(screen.queryByRole('button', { name: /rotating the banner/ })).toBeNull();
	});
});
