import { describe, expect, it } from 'vitest';
import {
	CLIENT_USAGE_EVENTS,
	USAGE_EVENTS,
	aggregateEvents,
	arrivalSource,
	normalizeLabel,
	normalizePath,
	parseUsageBatch,
	withoutArrivalParam
} from '../events';

describe('arrivalSource', () => {
	it('reads the source of a tagged link', () => {
		expect(arrivalSource('?src=addon')).toBe('addon');
		expect(arrivalSource('?scores=3250,2900&src=grinder')).toBe('grinder');
		expect(arrivalSource('?gradient&src=ADDON')).toBe('addon');
	});

	it('counts no source it does not know', () => {
		expect(arrivalSource('')).toBeNull();
		expect(arrivalSource('?score=3000')).toBeNull();
		expect(arrivalSource('?src=')).toBeNull();
		expect(arrivalSource('?src=newsletter')).toBeNull();
		expect(arrivalSource('?mysrc=addon')).toBeNull();
	});
});

describe('withoutArrivalParam', () => {
	it('takes the tag out and leaves the rest as written', () => {
		expect(withoutArrivalParam('?src=addon')).toBe('');
		expect(withoutArrivalParam('?gradient&src=addon')).toBe('?gradient');
		expect(withoutArrivalParam('?src=grinder&scores=3250,2900')).toBe('?scores=3250,2900');
		expect(withoutArrivalParam('?char=%C3%ABlf&src=unknown&region=eu')).toBe(
			'?char=%C3%ABlf&region=eu'
		);
	});

	it('leaves an untagged query string alone', () => {
		expect(withoutArrivalParam('')).toBe('');
		expect(withoutArrivalParam('?score=3000')).toBe('?score=3000');
	});
});

describe('normalizePath', () => {
	it('drops query strings and trailing slashes', () => {
		expect(normalizePath('/rating-calculator/?score=3000')).toBe('/rating-calculator');
		expect(normalizePath('/')).toBe('/');
	});

	it('collapses report codes into one path', () => {
		expect(normalizePath('/raid/logs=aBcD1234')).toBe('/raid/logs');
	});

	it('collapses character, guild and saved team pages', () => {
		expect(normalizePath('/character/eu/tarren-mill/thrall')).toBe('/character/page');
		expect(normalizePath('/character/eu/tarren-mill/thrall/card.png')).toBe('/character/page');
		expect(normalizePath('/guild/eu/tarren-mill/pugs-anonymous/')).toBe('/guild/page');
		expect(normalizePath('/t/x7k2')).toBe('/t/team');
		expect(normalizePath('/character')).toBe('/character');
		expect(normalizePath('/guild')).toBe('/guild');
	});

	it('never keeps the BattleTag of a player profile', () => {
		expect(normalizePath('/profile/Thrall-1234')).toBe('/profile/page');
		expect(normalizePath('/profile/Thrall-1234/')).toBe('/profile/page');
		expect(normalizePath('/profile/%C3%9Cn%C3%AFcode-21234/card.png?v=3')).toBe('/profile/page');
		// The account hub has no BattleTag in its address.
		expect(normalizePath('/profile')).toBe('/profile');
		expect(normalizePath('/profile/')).toBe('/profile');
	});
});

describe('normalizeLabel', () => {
	it('keeps host-like labels and strips everything else', () => {
		expect(normalizeLabel('Shop.RestedXP.com')).toBe('shop.restedxp.com');
		expect(normalizeLabel('<script>')).toBe('script');
		expect(normalizeLabel(42)).toBe('');
	});
});

describe('parseUsageBatch', () => {
	it('accepts known events and normalizes them', () => {
		expect(
			parseUsageBatch({ events: [{ event: 'outbound', path: '/about?x=1', label: 'Patreon.com' }] })
		).toEqual([{ event: 'outbound', path: '/about', label: 'patreon.com' }]);
	});

	it('rejects unknown events, empty batches and oversized batches', () => {
		expect(parseUsageBatch({ events: [{ event: 'nope', path: '/' }] })).toBeNull();
		expect(parseUsageBatch({ events: [] })).toBeNull();
		expect(parseUsageBatch(null)).toBeNull();
		const many = Array.from({ length: 31 }, () => ({ event: 'pageview', path: '/' }));
		expect(parseUsageBatch({ events: many })).toBeNull();
	});

	it('refuses a batch naming an event only the server records', () => {
		for (const event of [
			'sign_in',
			'sign_up',
			'discord_command',
			'discord_link',
			'discord_reminder',
			'patreon_linked'
		]) {
			expect(
				parseUsageBatch({
					events: [
						{ event: 'pageview', path: '/' },
						{ event, path: '/auth' }
					]
				}),
				event
			).toBeNull();
		}
	});

	it('accepts every event the browser sends', () => {
		for (const event of CLIENT_USAGE_EVENTS) {
			expect(parseUsageBatch({ events: [{ event, path: '/' }] }), event).not.toBeNull();
		}
		for (const event of CLIENT_USAGE_EVENTS) expect(USAGE_EVENTS).toContain(event);
	});
});

describe('aggregateEvents', () => {
	it('merges duplicate keys into one counted row', () => {
		const rows = aggregateEvents([
			{ event: 'pageview', path: '/', label: '' },
			{ event: 'pageview', path: '/', label: '' },
			{ event: 'pageview', path: '/gearing', label: '' }
		]);
		expect(rows).toEqual([
			{ event: 'pageview', path: '/', label: '', count: 2 },
			{ event: 'pageview', path: '/gearing', label: '', count: 1 }
		]);
	});
});
