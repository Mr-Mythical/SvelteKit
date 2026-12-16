import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/svelte';
import { tick } from 'svelte';
import { invalidateAll } from '$app/navigation';
import ResetCountdowns from '../week/resetCountdowns.svelte';

vi.mock('$app/navigation', () => ({ invalidateAll: vi.fn(async () => undefined) }));

// A Tuesday afternoon, one minute before the made-up EU reset below.
const NOW = Date.parse('2026-12-15T14:59:00Z');
const EU_RESET = '2026-12-15T15:00:00Z';
const US_RESET = '2026-12-16T04:00:00Z';

describe('ResetCountdowns', () => {
	beforeEach(() => {
		vi.useFakeTimers();
		vi.setSystemTime(NOW);
		vi.mocked(invalidateAll).mockClear();
	});

	afterEach(() => {
		vi.useRealTimers();
	});

	it('counts down to each region and writes the UTC time in British order', () => {
		render(ResetCountdowns, {
			resets: [
				{ region: 'eu', at: EU_RESET },
				{ region: 'us', at: US_RESET }
			],
			selected: 'eu'
		});

		const eu = screen.getByText('in 1m');
		expect(eu.getAttribute('datetime')).toBe(EU_RESET);
		expect(eu.getAttribute('title')).toBe('Tue 15:00 UTC');
		expect(screen.getByText('in 13h 1m').getAttribute('title')).toBe('Wed 04:00 UTC');
	});

	it('reloads the page data once when the chosen region resets', async () => {
		const { rerender } = render(ResetCountdowns, {
			resets: [
				{ region: 'eu', at: EU_RESET },
				{ region: 'us', at: US_RESET }
			],
			selected: 'eu'
		});
		expect(invalidateAll).not.toHaveBeenCalled();

		// Two 30-second ticks take the clock to the reset.
		await vi.advanceTimersByTimeAsync(60_000);
		await tick();
		expect(invalidateAll).toHaveBeenCalledTimes(1);
		expect(screen.getByText('resetting now')).toBeTruthy();

		// Later ticks with the same reset time do not reload again.
		await vi.advanceTimersByTimeAsync(90_000);
		await tick();
		expect(invalidateAll).toHaveBeenCalledTimes(1);

		// The reloaded data brings next week's reset, which is still ahead.
		await rerender({
			resets: [
				{ region: 'eu', at: '2026-12-22T15:00:00Z' },
				{ region: 'us', at: US_RESET }
			],
			selected: 'eu'
		});
		await vi.advanceTimersByTimeAsync(30_000);
		expect(invalidateAll).toHaveBeenCalledTimes(1);
	});

	it('does not reload when another region resets', async () => {
		render(ResetCountdowns, {
			resets: [
				{ region: 'eu', at: EU_RESET },
				{ region: 'us', at: US_RESET }
			],
			selected: 'us'
		});

		await vi.advanceTimersByTimeAsync(120_000);
		await tick();
		expect(invalidateAll).not.toHaveBeenCalled();
	});
});
