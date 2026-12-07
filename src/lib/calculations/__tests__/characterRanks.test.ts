import { describe, expect, it } from 'vitest';
import { rankLine, ranksFromRaiderIo, scoreSpec } from '../characterRanks';

// Shaped like Raider.IO's `mythic_plus_ranks` for a Paladin this season.
const raw = {
	overall: { world: 4, region: 4, realm: 1 },
	class: { world: 1, region: 1, realm: 1 },
	healer: { world: 1, region: 1, realm: 1 },
	tank: { world: 0, region: 0, realm: 0 },
	spec_70: { world: 121249, region: 29988, realm: 300 },
	spec_65: { world: 1, region: 1, realm: 1 },
	spec_66: { world: 0, region: 0, realm: 0 }
};

const holy = { id: 65, name: 'Holy' };
const ret = { id: 70, name: 'Retribution' };
const run = (score: number, spec?: { id: number; name: string }) => ({ score, spec });

describe('scoreSpec', () => {
	it('picks the spec most of the best runs’ score was timed as', () => {
		expect(scoreSpec([run(560, holy), run(540, holy), run(550, ret)])).toEqual(holy);
		// More runs as Retribution outweigh one big Holy key.
		expect(scoreSpec([run(600, holy), run(500, ret), run(500, ret)])).toEqual(ret);
	});

	it('is null when the runs don’t name a spec', () => {
		expect(scoreSpec([run(500)])).toBeNull();
		expect(scoreSpec([])).toBeNull();
	});
});

describe('ranksFromRaiderIo', () => {
	it('ranks the spec the keys were timed as, not the best-ranked one', () => {
		expect(ranksFromRaiderIo(raw, [run(500, ret), run(500, ret), run(600, holy)])).toEqual({
			overall: { world: 4, region: 4, realm: 1 },
			spec: { specName: 'Retribution', world: 121249, region: 29988, realm: 300 }
		});
	});

	it('leaves the spec out when the runs don’t say or the spec has no rank', () => {
		expect(ranksFromRaiderIo(raw, [run(500)])?.spec).toBeNull();
		expect(ranksFromRaiderIo(raw, [run(500, { id: 66, name: 'Protection' })])?.spec).toBeNull();
	});

	it('names a spec from the run when the spec table lacks it', () => {
		const devourer = { id: 1480, name: 'Devourer' };
		const ranks = ranksFromRaiderIo(
			{ overall: raw.overall, spec_1480: { world: 50, region: 20, realm: 2 } },
			[run(500, devourer)]
		);
		expect(ranks?.spec?.specName).toBe('Devourer');
	});

	it('is null for a character without a rank', () => {
		const zero = { world: 0, region: 0, realm: 0 };
		expect(ranksFromRaiderIo({ overall: zero, spec_577: zero }, [])).toBeNull();
		expect(ranksFromRaiderIo(undefined)).toBeNull();
		expect(ranksFromRaiderIo({})).toBeNull();
	});
});

describe('rankLine', () => {
	const ranks = ranksFromRaiderIo(raw, [run(560, holy)])!;
	const paladin = { region: 'eu', realmName: 'Sylvanas', className: 'Paladin' };

	it('shows the region, spec and realm ranks', () => {
		expect(rankLine(ranks, paladin)).toBe('#4 in EU · #1 Holy Paladin in EU · #1 on Sylvanas');
	});

	it('leaves the realm out on request', () => {
		expect(rankLine(ranks, paladin, { realm: false })).toBe('#4 in EU · #1 Holy Paladin in EU');
	});

	it('leaves the spec out when there is none', () => {
		expect(rankLine({ ...ranks, spec: null }, paladin)).toBe('#4 in EU · #1 on Sylvanas');
		// Copies stored before the spec was picked from the runs.
		const older = { overall: ranks.overall } as unknown as typeof ranks;
		expect(rankLine(older, paladin)).toBe('#4 in EU · #1 on Sylvanas');
	});
});
