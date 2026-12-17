import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const wowhead = vi.hoisted(() => ({ refreshWowheadLinks: vi.fn() }));
vi.mock('../wowhead', () => wowhead);

import { scheduleWowheadRefresh } from '../wowheadRefresh';

describe('scheduleWowheadRefresh', () => {
	beforeEach(() => {
		vi.useFakeTimers();
		wowhead.refreshWowheadLinks.mockClear();
	});

	afterEach(() => {
		vi.runOnlyPendingTimers();
		vi.useRealTimers();
	});

	it('runs one pass for every request made before it runs', () => {
		for (let i = 0; i < 300; i++) scheduleWowheadRefresh();
		expect(wowhead.refreshWowheadLinks).not.toHaveBeenCalled();
		vi.runAllTimers();
		expect(wowhead.refreshWowheadLinks).toHaveBeenCalledTimes(1);
	});

	it('lets later requests join a delayed pass', () => {
		scheduleWowheadRefresh(50);
		vi.advanceTimersByTime(20);
		scheduleWowheadRefresh();
		vi.advanceTimersByTime(29);
		expect(wowhead.refreshWowheadLinks).not.toHaveBeenCalled();
		vi.advanceTimersByTime(1);
		expect(wowhead.refreshWowheadLinks).toHaveBeenCalledTimes(1);
	});

	it('starts a new pass for a request made after the last one ran', () => {
		scheduleWowheadRefresh();
		vi.runAllTimers();
		scheduleWowheadRefresh();
		vi.runAllTimers();
		expect(wowhead.refreshWowheadLinks).toHaveBeenCalledTimes(2);
	});
});
