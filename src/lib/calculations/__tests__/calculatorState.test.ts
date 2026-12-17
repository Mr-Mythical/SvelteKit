import { describe, expect, it } from 'vitest';
import {
	MAX_KEY_LEVEL,
	MAX_PLANNABLE_SCORE,
	MAX_TARGET_SCORE,
	assignDungeon,
	decodeRuns,
	encodeRuns,
	goalDelta,
	parseScoreInput,
	parseScoreParam,
	parseTargetParam,
	rowsFromParam,
	withTeamParamsFrom,
	withoutTeamParams
} from '../calculatorState';
import { calculateKeystoneBreakdown, scoreFormula } from '../keystoneCalculations';
import { Dungeons, dungeons, type Run } from '$lib/types/dungeons';

function row(dungeon: string, level: number, stars: number, score?: number): Run {
	const info = dungeons.find((d) => d.value === dungeon);
	return {
		dungeon,
		short_name: info?.short_name ?? '',
		mythic_level: level,
		par_time_ms: 0,
		num_keystone_upgrades: stars,
		score: score ?? scoreFormula(level, stars)
	};
}

describe('MAX_PLANNABLE_SCORE', () => {
	it('is the highest target the calculator pages plan, every dungeon at +29', () => {
		expect(MAX_PLANNABLE_SCORE).toBe(4960);
		expect(calculateKeystoneBreakdown(MAX_PLANNABLE_SCORE)).toEqual([{ level: 29, count: 8 }]);
	});

	it("is the pages' cap, not the planner's: a higher target still gets a plan", () => {
		expect(calculateKeystoneBreakdown(MAX_PLANNABLE_SCORE + 1).length).toBeGreaterThan(0);
	});
});

describe('parseScoreParam', () => {
	it('accepts whole positive scores up to the cap', () => {
		expect(parseScoreParam('2000')).toBe(2000);
		expect(parseScoreParam(String(MAX_PLANNABLE_SCORE))).toBe(MAX_PLANNABLE_SCORE);
	});

	it('rejects exponents, decimals, zero, junk and scores above the cap', () => {
		for (const value of ['1e3', '1500.7', '0', '-5', 'abc', '', ' 2000', '4961', '99999999']) {
			expect(parseScoreParam(value)).toBeNull();
		}
		expect(parseScoreParam(null)).toBeNull();
	});
});

describe('parseTargetParam', () => {
	it('reads links up to the highest goal, above the highest plan', () => {
		expect(parseTargetParam('5000')).toBe(MAX_TARGET_SCORE);
		expect(parseTargetParam('4961')).toBe(4961);
		expect(parseTargetParam('2000')).toBe(2000);
	});

	it('rejects the same junk as parseScoreParam and anything above 5000', () => {
		for (const value of ['1e3', '1500.7', '0', '-5', 'abc', '', ' 2000', '5001']) {
			expect(parseTargetParam(value)).toBeNull();
		}
		expect(parseTargetParam(null)).toBeNull();
	});
});

describe('team params', () => {
	it('leaves the team planner out of what the calculator saves', () => {
		expect(withoutTeamParams('?runs=AOF121&team=us:a:b&teamLevel=12')).toBe('runs=AOF121');
	});

	it('puts the current team back on restored calculator params', () => {
		expect(withTeamParamsFrom('score=2000&team=us:old:x', '?team=us:a:b&team=us:a:c')).toBe(
			'score=2000&team=us%3Aa%3Ab&team=us%3Aa%3Ac'
		);
	});
});

describe('parseScoreInput', () => {
	it('rounds decimals instead of joining the digits', () => {
		expect(parseScoreInput('2500.5')).toBe(2501);
		expect(parseScoreInput('2487.3')).toBe(2487);
	});

	it('drops thousands separators and spaces', () => {
		expect(parseScoreInput('2,500')).toBe(2500);
		expect(parseScoreInput(' 3 200 ')).toBe(3200);
	});

	it('returns null for empty, zero or non-numeric text', () => {
		expect(parseScoreInput('')).toBeNull();
		expect(parseScoreInput('0')).toBeNull();
		expect(parseScoreInput('abc')).toBeNull();
	});
});

describe('goalDelta', () => {
	it('says the goal is reached when the total matches it', () => {
		expect(goalDelta(3000, 3000)).toEqual({ text: 'Goal reached', reached: true });
	});

	it('does not call a total just under the goal reached', () => {
		expect(goalDelta(2999.6, 3000)).toEqual({ text: '1 to go', reached: false });
	});

	it('words totals above and below the goal', () => {
		expect(goalDelta(3050, 3000)).toEqual({ text: '+50 over goal', reached: true });
		expect(goalDelta(2950, 3000)).toEqual({ text: '50 to go', reached: false });
	});
});

describe('share link runs', () => {
	it('round-trips timed runs, including a score between star values', () => {
		const runs = [
			row("Kings' Rest", 15, 2),
			row('Altar of Fangs', 12, 1, scoreFormula(12, 1) + 4.2)
		];
		const encoded = encodeRuns(runs);
		expect(encoded).toBe('KR152AOF121-4.2');
		const decoded = decodeRuns(encoded);
		expect(decoded.map((r) => [r.dungeon, r.mythic_level, r.num_keystone_upgrades])).toEqual([
			["Kings' Rest", 15, 2],
			['Altar of Fangs', 12, 1]
		]);
		expect(decoded[1].score).toBeCloseTo(scoreFormula(12, 1) + 4.2, 5);
	});

	it('keeps an untimed run untimed with its lower score', () => {
		const encoded = encodeRuns([row("Kings' Rest", 10, 0, 200)]);
		expect(encoded).toBe('KR100m120.0');
		const [run] = decodeRuns(encoded);
		expect(run.num_keystone_upgrades).toBe(0);
		expect(run.score).toBe(200);
	});

	it('reads older links that wrote untimed runs without a difference as untimed', () => {
		const [run] = decodeRuns('KR100');
		expect(run.num_keystone_upgrades).toBe(0);
		expect(run.score).toBe(scoreFormula(10, 0));
	});

	it('skips rows with no dungeon or no level', () => {
		expect(encodeRuns([row('', 10, 1), row('Murder Row', 0, 1)])).toBe('');
	});

	it('caps the level at two digits so the link can be read back', () => {
		const encoded = encodeRuns([row('Altar of Fangs', 150, 1)]);
		expect(encoded.startsWith(`AOF${MAX_KEY_LEVEL}1`)).toBe(true);
		expect(decodeRuns(encoded)[0].mythic_level).toBe(MAX_KEY_LEVEL);
	});

	it('skips parts with a bad level or stars and keeps reading', () => {
		const decoded = decodeRuns('AOF014BV105DON12xMR101');
		expect(decoded.map((r) => r.dungeon)).toEqual(['Murder Row']);
	});

	it('keeps the first run of a dungeon that is linked twice', () => {
		const decoded = decodeRuns('TOS152TOS101');
		expect(decoded).toHaveLength(1);
		expect(decoded[0].mythic_level).toBe(15);
	});
});

describe('rowsFromParam', () => {
	it('puts each linked run on its own dungeon row and keeps every dungeon once', () => {
		const rows = rowsFromParam('TOS152');
		expect(rows.map((r) => r.dungeon)).toEqual(dungeons.map((d) => d.value));
		const temple = rows.find((r) => r.dungeon === 'Temple of Sethraliss');
		expect(temple?.mythic_level).toBe(15);
		expect(rows.filter((r) => r.mythic_level > 0)).toHaveLength(1);
	});
});

describe('a fresh calculator', () => {
	it('starts from the season dungeons with one star, unplayed', () => {
		const rows = new Dungeons().runs;
		expect(rows.map((r) => r.dungeon)).toEqual(dungeons.map((d) => d.value));
		expect(rows.every((r) => r.num_keystone_upgrades === 1 && r.mythic_level === 0)).toBe(true);
	});
});

describe('assignDungeon', () => {
	it('swaps dungeons when the picked one is already on another row', () => {
		const rows = new Dungeons().runs;
		const next = assignDungeon(rows, 1, dungeons[0].value);
		expect(next[1].dungeon).toBe(dungeons[0].value);
		expect(next[1].short_name).toBe(dungeons[0].short_name);
		expect(next[0].dungeon).toBe(dungeons[1].value);
		expect(new Set(next.map((r) => r.dungeon)).size).toBe(8);
		// The input is left as it was.
		expect(rows[0].dungeon).toBe(dungeons[0].value);
	});

	it('just sets the dungeon when no other row has it', () => {
		const rows = [row('', 0, 1), row('Murder Row', 5, 1)];
		const next = assignDungeon(rows, 0, 'Altar of Fangs');
		expect(next.map((r) => r.dungeon)).toEqual(['Altar of Fangs', 'Murder Row']);
	});
});
