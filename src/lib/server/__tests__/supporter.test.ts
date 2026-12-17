import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PatreonLink } from '$lib/db/patreonLinks';

const links = vi.hoisted(() => ({ getPatreonLink: vi.fn(), updatePatreonLink: vi.fn() }));
const patreon = vi.hoisted(() => ({
	getPatreonConfig: vi.fn(),
	refreshPatreonTokens: vi.fn(),
	fetchPatreonIdentity: vi.fn()
}));
vi.mock('$lib/db/patreonLinks', () => links);
vi.mock('../patreon', () => patreon);

import {
	checkSupporterStatus,
	clearRecheckState,
	FAILED_RECHECK_BACKOFF_MS,
	getSupporterStatus,
	recheckHeldBack,
	refreshSupporterStatus
} from '../supporter';

const DAY_MS = 24 * 60 * 60 * 1000;
const now = new Date('2026-12-10T12:00:00Z');

const link = (over: Partial<PatreonLink> = {}): PatreonLink => ({
	userId: 'user-1',
	patreonUserId: 'p-1',
	patronStatus: 'active_patron',
	isSupporter: true,
	accessToken: 'access',
	refreshToken: 'refresh',
	tokenExpiresAt: new Date(now.getTime() + 30 * DAY_MS),
	checkedAt: new Date(now.getTime() - 2 * DAY_MS),
	linkedAt: new Date(now.getTime() - 60 * DAY_MS),
	...over
});

/** Calls getSupporterStatus and waits for any background work it started. */
async function view(): Promise<{ supporter: boolean; started: number }> {
	const background: Promise<unknown>[] = [];
	const supporter = await getSupporterStatus('user-1', (p) => background.push(p));
	await Promise.all(background);
	return { supporter, started: background.length };
}

beforeEach(() => {
	vi.useFakeTimers();
	vi.setSystemTime(now);
	vi.clearAllMocks();
	clearRecheckState();
	patreon.getPatreonConfig.mockReturnValue({ clientId: 'x' });
	links.getPatreonLink.mockResolvedValue(link());
	vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
});

describe('getSupporterStatus', () => {
	it('re-checks a day-old status in the background and stores the answer', async () => {
		patreon.fetchPatreonIdentity.mockResolvedValue({
			kind: 'ok',
			identity: { patronStatus: 'former_patron', isSupporter: false }
		});
		expect(await view()).toEqual({ supporter: true, started: 1 });
		expect(links.updatePatreonLink).toHaveBeenCalledWith('user-1', {
			patronStatus: 'former_patron',
			isSupporter: false
		});
	});

	it('backs off after a failed re-check instead of asking Patreon on every view', async () => {
		patreon.fetchPatreonIdentity.mockResolvedValue({ kind: 'error' });
		expect((await view()).started).toBe(1);
		expect((await view()).started).toBe(0);
		expect(patreon.fetchPatreonIdentity).toHaveBeenCalledTimes(1);
		// Nothing is stored: checkedAt still means Patreon's last confirmation.
		expect(links.updatePatreonLink).not.toHaveBeenCalled();

		vi.setSystemTime(now.getTime() + FAILED_RECHECK_BACKOFF_MS);
		expect((await view()).started).toBe(1);
		expect(patreon.fetchPatreonIdentity).toHaveBeenCalledTimes(2);
	});

	it('starts one re-check at a time for a user', async () => {
		let answer: (value: unknown) => void = () => {};
		patreon.fetchPatreonIdentity.mockReturnValue(new Promise((resolve) => (answer = resolve)));
		const first: Promise<unknown>[] = [];
		await getSupporterStatus('user-1', (p) => first.push(p));
		const second: Promise<unknown>[] = [];
		await getSupporterStatus('user-1', (p) => second.push(p));
		expect(first).toHaveLength(1);
		expect(second).toHaveLength(0);
		answer({ kind: 'unauthorized' });
		await Promise.all(first);
		expect(links.updatePatreonLink).toHaveBeenCalledWith('user-1', { isSupporter: false });
	});

	it('does not re-check a fresh status', async () => {
		links.getPatreonLink.mockResolvedValue(link({ checkedAt: now }));
		expect(await view()).toEqual({ supporter: true, started: 0 });
	});
});

describe('recheckHeldBack', () => {
	it('holds a user back while a re-check runs and for an hour after one fails', async () => {
		expect(recheckHeldBack('user-1')).toBe(false);
		let answer: (value: unknown) => void = () => {};
		patreon.fetchPatreonIdentity.mockReturnValue(new Promise((resolve) => (answer = resolve)));
		const running: Promise<unknown>[] = [];
		await getSupporterStatus('user-1', (p) => running.push(p));
		expect(recheckHeldBack('user-1')).toBe(true);
		answer({ kind: 'error' });
		await Promise.all(running);
		expect(recheckHeldBack('user-1')).toBe(true);
		expect(recheckHeldBack('user-2')).toBe(false);
		vi.setSystemTime(now.getTime() + FAILED_RECHECK_BACKOFF_MS);
		expect(recheckHeldBack('user-1')).toBe(false);
	});
});

describe('refreshSupporterStatus', () => {
	it('always asks Patreon when called directly, even during a back-off', async () => {
		patreon.fetchPatreonIdentity.mockResolvedValue({ kind: 'error' });
		await refreshSupporterStatus(link());
		await refreshSupporterStatus(link());
		expect(patreon.fetchPatreonIdentity).toHaveBeenCalledTimes(2);
	});

	it('counts a thrown error as a failure for the back-off', async () => {
		patreon.fetchPatreonIdentity.mockRejectedValueOnce(new Error('timeout'));
		await expect(refreshSupporterStatus(link())).rejects.toThrow('timeout');
		expect((await view()).started).toBe(0);
	});
});

describe('checkSupporterStatus', () => {
	it('says Patreon answered, with its answer', async () => {
		patreon.fetchPatreonIdentity.mockResolvedValue({
			kind: 'ok',
			identity: { patronStatus: 'former_patron', isSupporter: false }
		});
		expect(await checkSupporterStatus(link())).toEqual({ isSupporter: false, kind: 'ok' });
	});

	it('tells revoked access apart from no pledge', async () => {
		patreon.fetchPatreonIdentity.mockResolvedValue({ kind: 'unauthorized' });
		expect(await checkSupporterStatus(link())).toEqual({
			isSupporter: false,
			kind: 'unauthorized'
		});
		expect(links.updatePatreonLink).toHaveBeenCalledWith('user-1', { isSupporter: false });
	});

	it('keeps the stored answer and says Patreon was not reached when it is down', async () => {
		patreon.fetchPatreonIdentity.mockResolvedValue({ kind: 'error' });
		expect(await checkSupporterStatus(link({ isSupporter: true }))).toEqual({
			isSupporter: true,
			kind: 'unavailable'
		});
	});

	it('says Patreon was not reached when it is not configured', async () => {
		patreon.getPatreonConfig.mockReturnValueOnce(null);
		expect(await checkSupporterStatus(link({ isSupporter: false }))).toEqual({
			isSupporter: false,
			kind: 'unavailable'
		});
		expect(patreon.fetchPatreonIdentity).not.toHaveBeenCalled();
	});
});
