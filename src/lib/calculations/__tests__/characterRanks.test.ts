import { describe, expect, it } from 'vitest';
import { rankLine, ranksFromRaiderIo } from '../characterRanks';

// Shaped like Raider.IO's `mythic_plus_ranks` for a Holy Paladin this season.
const raw = {
	overall: { world: 4, region: 4, realm: 1 },
	class: { world: 1, region: 1, realm: 1 },
	healer: { world: 1, region: 1, realm: 1 },
	dps: { world: 1103744, region: 334676, realm: 3357 },
	tank: { world: 0, region: 0, realm: 0 },
	spec_70: { world: 121249, region: 29988, realm: 300 },
	spec_65: { world: 1, region: 1, realm: 1 },
	spec_66: { world: 0, region: 0, realm: 0 }
};

describe('ranksFromRaiderIo', () => {
	it('keeps the overall rank and every ranked spec, best first', () => {
		expect(ranksFromRaiderIo(raw)).toEqual({
			overall: { world: 4, region: 4, realm: 1 },
			specs: [
				{ specName: 'Holy', world: 1, region: 1, realm: 1 },
				{ specName: 'Retribution', world: 121249, region: 29988, realm: 300 }
			]
		});
	});

	it('is null for a character without a rank', () => {
		const zero = { world: 0, region: 0, realm: 0 };
		expect(ranksFromRaiderIo({ overall: zero, spec_577: zero })).toBeNull();
		expect(ranksFromRaiderIo(undefined)).toBeNull();
		expect(ranksFromRaiderIo({})).toBeNull();
	});
});

describe('rankLine', () => {
	const ranks = ranksFromRaiderIo(raw)!;
	const paladin = { region: 'eu', realmName: 'Sylvanas', className: 'Paladin' };

	it('shows the region, spec and realm ranks', () => {
		expect(rankLine(ranks, { ...paladin, specName: 'Retribution' })).toBe(
			'#4 in EU · #29,988 Retribution Paladin in EU · #1 on Sylvanas'
		);
	});

	it('falls back to the best-ranked spec when the current one has no rank', () => {
		expect(rankLine(ranks, { ...paladin, specName: 'Protection' })).toBe(
			'#4 in EU · #1 Holy Paladin in EU · #1 on Sylvanas'
		);
	});

	it('leaves the realm out on request', () => {
		expect(rankLine(ranks, { ...paladin, specName: 'Holy' }, { realm: false })).toBe(
			'#4 in EU · #1 Holy Paladin in EU'
		);
	});

	it('leaves the spec out when no spec is ranked', () => {
		expect(rankLine({ ...ranks, specs: [] }, { ...paladin, specName: 'Holy' })).toBe(
			'#4 in EU · #1 on Sylvanas'
		);
	});
});
