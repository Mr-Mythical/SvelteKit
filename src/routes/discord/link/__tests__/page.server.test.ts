import { beforeEach, describe, expect, it, vi } from 'vitest';

const links = vi.hoisted(() => ({ getLinkCode: vi.fn(), redeemLinkCode: vi.fn() }));
const analytics = vi.hoisted(() => ({ recordUsageEvents: vi.fn() }));

vi.mock('$lib/db/discordLinks', () => links);
vi.mock('$lib/db/analytics', () => analytics);
vi.mock('$lib/server/logger', () => ({ logServerError: vi.fn() }));

import { actions, load } from '../+page.server';

type LoadEvent = Parameters<typeof load>[0];
type ActionEvent = Parameters<typeof actions.default>[0];

const CODE = 'a'.repeat(36);

function loadPage(query: string, signedIn = true) {
	const url = new URL(`http://localhost/discord/link${query}`);
	const parent = async () => ({ session: signedIn ? { user: { id: 'u1' } } : null });
	return load({ url, parent } as unknown as LoadEvent);
}

beforeEach(() => {
	vi.clearAllMocks();
	analytics.recordUsageEvents.mockResolvedValue(undefined);
});

describe('/discord/link load', () => {
	it('tells a missing or cut-short code apart from an expired one', async () => {
		expect(await loadPage('')).toMatchObject({ status: 'malformed' });
		expect(await loadPage(`?link=${CODE.slice(0, 30)}`)).toMatchObject({ status: 'malformed' });
		expect(links.getLinkCode).not.toHaveBeenCalled();

		links.getLinkCode.mockResolvedValue(null);
		expect(await loadPage(`?link=${CODE}`)).toMatchObject({ status: 'expired' });
	});

	it('asks to confirm, or to sign in first', async () => {
		links.getLinkCode.mockResolvedValue({ discordUserId: 'd1', discordUsername: 'Quillfeather' });
		expect(await loadPage(`?link=${CODE}`)).toMatchObject({
			status: 'ready',
			discordUsername: 'Quillfeather'
		});
		expect(await loadPage(`?link=${CODE}`, false)).toMatchObject({ status: 'signin' });
	});

	it('keeps ads off the page, whose address holds the one-time code', async () => {
		links.getLinkCode.mockResolvedValue({ discordUserId: 'd1', discordUsername: 'Quillfeather' });
		expect(await loadPage(`?link=${CODE}`)).toMatchObject({ noAds: true });
		expect(await loadPage('')).toMatchObject({ noAds: true });
	});
});

describe('/discord/link action', () => {
	function submit(platform?: unknown) {
		const url = new URL(`http://localhost/discord/link?link=${CODE}`);
		const locals = { getSession: async () => ({ user: { id: 'u1' } }) };
		return actions.default({ url, locals, platform } as unknown as ActionEvent);
	}

	it('hands the usage count to waitUntil, so it is not cancelled after the response', async () => {
		links.redeemLinkCode.mockResolvedValue(true);
		const waitUntil = vi.fn();
		expect(await submit({ context: { waitUntil } })).toEqual({ linked: true });
		expect(analytics.recordUsageEvents).toHaveBeenCalledWith([
			{ event: 'discord_link', path: '/discord/link', label: '' }
		]);
		expect(waitUntil).toHaveBeenCalledWith(expect.any(Promise));
	});

	it('uses the adapter’s current ctx name too', async () => {
		links.redeemLinkCode.mockResolvedValue(true);
		const waitUntil = vi.fn();
		expect(await submit({ ctx: { waitUntil } })).toEqual({ linked: true });
		expect(waitUntil).toHaveBeenCalledWith(expect.any(Promise));
	});

	it('waits for the count itself where there is no waitUntil', async () => {
		links.redeemLinkCode.mockResolvedValue(true);
		let counted = false;
		analytics.recordUsageEvents.mockImplementation(async () => {
			await Promise.resolve();
			counted = true;
		});
		await submit();
		expect(counted).toBe(true);
	});

	it('links even when the count fails', async () => {
		links.redeemLinkCode.mockResolvedValue(true);
		analytics.recordUsageEvents.mockRejectedValue(new Error('db down'));
		expect(await submit()).toEqual({ linked: true });
	});
});
