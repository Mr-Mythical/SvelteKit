import { beforeEach, describe, expect, it, vi } from 'vitest';

const upsert = vi.fn();

vi.mock('$lib/db/users', () => ({
	createOrUpdateUserProfile: (...args: unknown[]) => upsert(...args)
}));

vi.mock('$lib/server/logger', () => ({
	logServerError: vi.fn()
}));

import { PROFILE_TOUCH_MS, resetProfileTouches, touchUserProfile } from '../profileTouch';

describe('touchUserProfile', () => {
	beforeEach(() => {
		upsert.mockReset();
		upsert.mockResolvedValue(undefined);
		resetProfileTouches();
	});

	it('writes the profile once with the battletag', async () => {
		await touchUserProfile('u1', 'Tester#1234', 1_000);
		expect(upsert).toHaveBeenCalledTimes(1);
		expect(upsert).toHaveBeenCalledWith('u1', { battletag: 'Tester#1234' });
	});

	it('skips writes for the same user within the hour', async () => {
		await touchUserProfile('u1', 'Tester#1234', 1_000);
		await touchUserProfile('u1', 'Tester#1234', 1_000 + PROFILE_TOUCH_MS - 1);
		expect(upsert).toHaveBeenCalledTimes(1);
	});

	it('writes again once the hour has passed', async () => {
		await touchUserProfile('u1', 'Tester#1234', 1_000);
		await touchUserProfile('u1', 'Tester#1234', 1_000 + PROFILE_TOUCH_MS);
		expect(upsert).toHaveBeenCalledTimes(2);
	});

	it('tracks each user separately', async () => {
		await touchUserProfile('u1', 'Tester#1234', 1_000);
		await touchUserProfile('u2', 'Other#5678', 1_000);
		expect(upsert).toHaveBeenCalledTimes(2);
	});

	it('writes once when requests arrive together', async () => {
		let finish: () => void = () => {};
		upsert.mockReturnValueOnce(new Promise<void>((resolve) => (finish = resolve)));
		const first = touchUserProfile('u1', 'Tester#1234', 1_000);
		const second = touchUserProfile('u1', 'Tester#1234', 1_001);
		finish();
		await Promise.all([first, second]);
		expect(upsert).toHaveBeenCalledTimes(1);
	});

	it('tries again on the next request after a failed write', async () => {
		upsert.mockRejectedValueOnce(new Error('db down'));
		await expect(touchUserProfile('u1', 'Tester#1234', 1_000)).resolves.toBeUndefined();
		await touchUserProfile('u1', 'Tester#1234', 2_000);
		expect(upsert).toHaveBeenCalledTimes(2);
	});
});
