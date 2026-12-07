import { describe, expect, it } from 'vitest';
import { parsePatreonIdentity, patreonAuthorizeUrl } from '../patreon';

const member = (campaignId: string, status: string | null) => ({
	type: 'member',
	attributes: { patron_status: status },
	relationships: { campaign: { data: { id: campaignId } } }
});

describe('parsePatreonIdentity', () => {
	it('counts an active patron of our campaign as a supporter', () => {
		const identity = parsePatreonIdentity(
			{ data: { id: 'p1' }, included: [member('111', 'active_patron')] },
			'111'
		);
		expect(identity).toEqual({
			patreonUserId: 'p1',
			patronStatus: 'active_patron',
			isSupporter: true
		});
	});

	it('ignores memberships of other campaigns', () => {
		const identity = parsePatreonIdentity(
			{ data: { id: 'p1' }, included: [member('999', 'active_patron')] },
			'111'
		);
		expect(identity?.isSupporter).toBe(false);
		expect(identity?.patronStatus).toBeNull();
	});

	it('does not count former or declined patrons', () => {
		for (const status of ['former_patron', 'declined_patron', null]) {
			const identity = parsePatreonIdentity(
				{ data: { id: 'p1' }, included: [member('111', status)] },
				'111'
			);
			expect(identity?.isSupporter).toBe(false);
		}
	});

	it('handles users with no memberships and malformed payloads', () => {
		expect(parsePatreonIdentity({ data: { id: 'p1' } }, '111')?.isSupporter).toBe(false);
		expect(parsePatreonIdentity({}, '111')).toBeNull();
	});
});

describe('patreonAuthorizeUrl', () => {
	it('builds the authorize URL with state and callback', () => {
		const url = new URL(
			patreonAuthorizeUrl(
				{ clientId: 'cid', clientSecret: 's', campaignId: '111' },
				'https://mrmythical.com',
				'st4te'
			)
		);
		expect(url.origin + url.pathname).toBe('https://www.patreon.com/oauth2/authorize');
		expect(url.searchParams.get('client_id')).toBe('cid');
		expect(url.searchParams.get('state')).toBe('st4te');
		expect(url.searchParams.get('redirect_uri')).toBe(
			'https://mrmythical.com/api/patreon/callback'
		);
		expect(url.searchParams.get('scope')).toContain('identity.memberships');
	});
});
