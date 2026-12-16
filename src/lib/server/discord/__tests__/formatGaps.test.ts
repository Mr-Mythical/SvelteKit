import { describe, expect, it } from 'vitest';
import { formatTeamWeek, formatTitleLine } from '../format';
import type { TitleOutlook } from '$lib/calculations/titleCutoff';

describe('formatTitleLine gaps', () => {
	const below: TitleOutlook = {
		cutoff: 3412.5,
		gap: 0.3,
		inRange: false,
		projectedGap: 0.4,
		projected: 3412.6,
		projectedAt: '2027-01-04T00:00:00.000Z',
		toSeasonEnd: false
	};

	it('never says 0 below while the character is not there yet', () => {
		expect(formatTitleLine('eu', below)).toBe(
			'Season title: 1 below the cutoff of 3,412.5 (top 0.1% in EU), about 1 below where it is heading.'
		);
	});

	it('rounds a gap up, not to the nearest whole number', () => {
		expect(formatTitleLine('eu', { ...below, gap: 12.2, projectedGap: 20.1 })).toBe(
			'Season title: 13 below the cutoff of 3,412.5 (top 0.1% in EU), about 21 below where it is heading.'
		);
	});

	it('says so when the score is already past where the cutoff is heading', () => {
		expect(formatTitleLine('eu', { ...below, gap: 5, projectedGap: 0, projected: 3400 })).toBe(
			'Season title: 5 below the cutoff of 3,412.5 (top 0.1% in EU), but above where it is heading.'
		);
	});
});

describe('formatTeamWeek failed lookups', () => {
	const week = {
		teamName: 'Tuesday crew',
		level: 12,
		levelChosen: true,
		members: [{ name: 'Brindle', score: 2900 }],
		missing: [] as string[],
		rows: [],
		url: 'https://mrmythical.com/t/k7m2qp'
	};

	it('lists failed lookups apart from names that are not found', () => {
		const text = formatTeamWeek({ ...week, missing: ['Quillon'], failed: ['Marrow'] });
		expect(text).toContain('Not found right now: Quillon\n');
		expect(text).toContain('Could not look up right now: Marrow\n');
	});

	it('adds no line when nothing failed', () => {
		expect(formatTeamWeek(week)).not.toContain('Could not look up');
		expect(formatTeamWeek({ ...week, failed: [] })).not.toContain('Could not look up');
	});
});
