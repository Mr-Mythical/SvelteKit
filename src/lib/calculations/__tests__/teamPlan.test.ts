import { describe, expect, it } from 'vitest';
import {
	memberKey,
	parseMemberKey,
	suggestTeamLevel,
	teamGainsAtLevel,
	type TeamMember
} from '../teamPlan';
import { scoreFormula } from '../keystoneCalculations';
import { dungeons } from '$lib/types/dungeons';
import realmsData from '$lib/types/realms.json';

function member(name: string, levels: number[]): TeamMember {
	return {
		region: 'eu',
		realm: 'tarren-mill',
		name,
		className: null,
		score: 0,
		runs: levels
			.map((level, i) => ({
				dungeon: dungeons[i].value,
				mythic_level: level,
				num_keystone_upgrades: 1,
				score: level > 0 ? scoreFormula(level, 1) : 0
			}))
			.filter((run) => run.mythic_level > 0)
	};
}

describe('teamGainsAtLevel', () => {
	const a = member('a', [12, 12, 12, 12, 12, 12, 12, 10]);
	const b = member('b', [12, 12, 12, 12, 12, 12, 12, 0]);

	it('ranks the dungeon with the largest group gain first', () => {
		const ranked = teamGainsAtLevel([a, b], 12);
		expect(ranked[0].dungeon).toBe(dungeons[7].value);
		expect(ranked[0].gains).toEqual([
			scoreFormula(12, 1) - scoreFormula(10, 1),
			scoreFormula(12, 1)
		]);
		expect(ranked[0].currentLevels).toEqual([10, 0]);
		expect(ranked[0].gainers).toBe(2);
		expect(ranked[0].total).toBe(ranked[0].gains[0] + ranked[0].gains[1]);
	});

	it('gives no gain where a member already has that level or better', () => {
		const ranked = teamGainsAtLevel([a, b], 12);
		const done = ranked.find((row) => row.dungeon === dungeons[0].value)!;
		expect(done.gains).toEqual([0, 0]);
		expect(done.gainers).toBe(0);
	});

	it('covers every dungeon in the pool', () => {
		expect(teamGainsAtLevel([a], 13)).toHaveLength(dungeons.length);
	});
});

describe('suggestTeamLevel', () => {
	it('suggests one above the typical best key', () => {
		expect(suggestTeamLevel([member('a', Array(8).fill(12)), member('b', Array(8).fill(12))])).toBe(
			13
		);
	});

	it('is not dragged up by a single stronger member', () => {
		const team = [
			member('a', Array(8).fill(10)),
			member('b', Array(8).fill(10)),
			member('c', Array(8).fill(16))
		];
		expect(suggestTeamLevel(team)).toBe(11);
	});

	it('starts at +2 when nobody has a run', () => {
		expect(suggestTeamLevel([member('a', [])])).toBe(2);
	});
});

describe('member keys', () => {
	it('round-trips through parse', () => {
		const key = memberKey({ region: 'EU', realm: 'tarren-mill', name: 'Thrall' });
		expect(key).toBe('eu:tarren-mill:thrall');
		expect(parseMemberKey(key)).toEqual({ region: 'eu', realm: 'tarren-mill', name: 'thrall' });
	});

	it('accepts accented names and rejects malformed input', () => {
		expect(parseMemberKey('eu:draenor:Séréna')).not.toBeNull();
		expect(parseMemberKey('cn:draenor:thrall')).toBeNull();
		expect(parseMemberKey('eu:draenor')).toBeNull();
		expect(parseMemberKey('eu:dra enor:thrall')).toBeNull();
		expect(parseMemberKey('eu:draenor:thr4ll')).toBeNull();
		expect(parseMemberKey('eu:draenor:a')).toBeNull();
	});

	it('accepts the EU realms whose slugs keep their accents', () => {
		expect(parseMemberKey('eu:la-croisade-écarlate:thrall')).toEqual({
			region: 'eu',
			realm: 'la-croisade-écarlate',
			name: 'thrall'
		});
		expect(parseMemberKey('EU:Festung-der-Stürme:Jaina')?.realm).toBe('festung-der-stürme');
		// The same accent typed as a separate combining mark.
		expect(parseMemberKey('eu:chants-e\u0301ternels:thrall')?.realm).toBe('chants-éternels');
	});

	it('accepts every realm in the realm list', () => {
		const lists = realmsData as Record<string, { value: string }[]>;
		for (const [region, realms] of Object.entries(lists)) {
			for (const realm of realms) {
				const key = memberKey({ region, realm: realm.value, name: 'thrall' });
				expect(parseMemberKey(key), key).not.toBeNull();
			}
		}
	});
});
