import { describe, expect, it } from 'vitest';
import {
	farmEmptyMessage,
	farmRankOutcome,
	gearingCharacterUrl,
	searchNoUpgradeMessage,
	seasonDisplayName,
	seasonLootName,
	type FarmEmptyState
} from '../gearingPage';
import { SEASON_LOOT_SEASON } from '../versions';

describe('seasonDisplayName', () => {
	it('turns the season slug into its name', () => {
		expect(seasonDisplayName('midnight-s2')).toBe('Midnight Season 2');
		expect(seasonDisplayName('the-war-within-s3')).toBe('The War Within Season 3');
		expect(seasonDisplayName('Midnight-S10')).toBe('Midnight Season 10');
	});

	it('gives null for a slug of another shape', () => {
		expect(seasonDisplayName(undefined)).toBeNull();
		expect(seasonDisplayName('')).toBeNull();
		expect(seasonDisplayName('midnight')).toBeNull();
		expect(seasonDisplayName('s2')).toBeNull();
	});
});

describe('seasonLootName', () => {
	it('names the season from the loot file once it loads', () => {
		expect(seasonLootName('the-war-within-s3')).toBe('The War Within Season 3');
	});

	it('names the published season before the file loads, so the server HTML has it', () => {
		expect(seasonLootName(undefined)).toBe(seasonDisplayName(SEASON_LOOT_SEASON));
		expect(seasonLootName(null)).not.toBe("this season's");
		expect(seasonLootName('odd-slug')).toBe(seasonDisplayName(SEASON_LOOT_SEASON));
	});
});

describe('gearingCharacterUrl', () => {
	it('puts the character in the query and keeps other parameters', () => {
		const url = gearingCharacterUrl(new URL('https://example.test/gearing?tab=bis&name=Old'), {
			region: 'EU',
			realm: 'test-realm',
			name: ' Testchar '
		});
		expect(url.pathname).toBe('/gearing');
		expect(url.searchParams.get('tab')).toBe('bis');
		expect(url.searchParams.get('region')).toBe('eu');
		expect(url.searchParams.get('realm')).toBe('test-realm');
		expect(url.searchParams.get('name')).toBe('Testchar');
	});

	it('keeps accented realm slugs', () => {
		const url = gearingCharacterUrl(new URL('https://example.test/gearing'), {
			region: 'eu',
			realm: 'chants-éternels',
			name: 'Testchar'
		});
		expect(url.searchParams.get('realm')).toBe('chants-éternels');
	});
});

describe('farmEmptyMessage', () => {
	const base: FarmEmptyState = {
		scoreError: false,
		scoring: false,
		gearReadable: true,
		itemCount: 40,
		selectedCount: 40,
		deselectedUpgrades: 0,
		hasEstimates: true
	};

	it('says nothing more when scoring failed', () => {
		expect(farmEmptyMessage({ ...base, scoreError: true, hasEstimates: false })).toBeNull();
	});

	it('does not ask for gear that is already loaded', () => {
		for (const state of [
			{ ...base, scoreError: true },
			{ ...base, gearReadable: false },
			{ ...base, selectedCount: 0 }
		]) {
			expect(farmEmptyMessage(state) ?? '').not.toMatch(/load equipped gear/i);
		}
	});

	it('says the gear could not be read when no equipped piece has a slot', () => {
		expect(farmEmptyMessage({ ...base, gearReadable: false })).toMatch(/could not read/);
	});

	it('says every item is deselected instead of "nothing to farm"', () => {
		const message = farmEmptyMessage({ ...base, selectedCount: 0 });
		expect(message).toBe('Every item is deselected. Select items in Season BiS to rank bosses.');
	});

	it('points at deselected upgrades', () => {
		expect(farmEmptyMessage({ ...base, selectedCount: 12, deselectedUpgrades: 1 })).toBe(
			'No upgrades among the selected items. 1 upgrade is deselected in Season BiS.'
		);
		expect(farmEmptyMessage({ ...base, selectedCount: 12, deselectedUpgrades: 3 })).toMatch(
			/3 upgrades are deselected/
		);
	});

	it('says there is nothing to farm only when nothing selected or deselected is an upgrade', () => {
		expect(farmEmptyMessage(base)).toMatch(/Nothing to farm/);
	});

	it('says it is still scoring while scoring runs', () => {
		expect(farmEmptyMessage({ ...base, scoring: true })).toBe('Scoring bosses…');
	});
});

describe('searchNoUpgradeMessage', () => {
	it('says the gear is optimal only after a full search', () => {
		expect(searchNoUpgradeMessage({ combinationsChecked: 500 })).toBe(
			'Already optimal vs the season catalogue at this track.'
		);
	});

	it('does not claim optimal for a stopped or capped search', () => {
		const partial = 'No upgrade found in the combinations checked. Run the full search to be sure.';
		expect(searchNoUpgradeMessage({ combinationsChecked: 5, stopped: true })).toBe(partial);
		expect(searchNoUpgradeMessage({ combinationsChecked: 5, combinationsCapped: true })).toBe(
			partial
		);
	});

	it('says nothing when no combination was checked', () => {
		expect(searchNoUpgradeMessage({ combinationsChecked: 0 })).toBeNull();
	});
});

describe('farmRankOutcome', () => {
	const ERROR = 'Could not score season loot.';

	it('returns the ranked groups and no error when ranking works', () => {
		expect(farmRankOutcome(() => ['a', 'b'], ERROR)).toEqual({ groups: ['a', 'b'], error: null });
	});

	it('returns no groups, the error text and the cause when ranking throws', () => {
		const cause = new Error('boom');
		const outcome = farmRankOutcome(() => {
			throw cause;
		}, ERROR);
		expect(outcome).toEqual({ groups: [], error: ERROR, failure: cause });
	});

	it('clears an earlier failure on the next pass that works', () => {
		let fail = true;
		const rank = () => {
			if (fail) throw new Error('boom');
			return [1];
		};
		expect(farmRankOutcome(rank, ERROR).error).toBe(ERROR);
		fail = false;
		expect(farmRankOutcome(rank, ERROR).error).toBeNull();
	});
});
