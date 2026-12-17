import { describe, expect, it } from 'vitest';
import {
	cleanText,
	formatGoalDigest,
	formatGoalLine,
	formatGuildWeekly,
	formatPlanSteps,
	formatScoreBreakdown,
	formatTeamWeek,
	formatTitleLine,
	formatWeek,
	type GoalLine
} from '../format';
import type { GoalPlan } from '$lib/calculations/goalPlan';
import type { TitleOutlook } from '$lib/calculations/titleCutoff';
import type { WeekSummary, WeekTopRun } from '$lib/server/weekSummary';
import { dungeonCount } from '$lib/types/dungeons';

const plan: GoalPlan = {
	steps: [
		{ dungeon: 'Voidscar Arena', shortName: 'VA', fromLevel: 10, toLevel: 13, gain: 60 },
		{ dungeon: 'Murder Row', shortName: 'MR', fromLevel: 12, toLevel: 13, gain: 15 }
	],
	baseScore: 2800,
	projectedScore: 2875,
	reachable: true
};

const goal: GoalLine = {
	characterName: 'thrall',
	realm: 'tarren-mill',
	region: 'eu',
	score: 2812.4,
	targetScore: 3000,
	gain: 57.4,
	gainLabel: 'last week',
	plan
};

describe('cleanText', () => {
	it('strips mention and markdown characters', () => {
		expect(cleanText('@everyone **hi** `x`')).toBe('everyone hi x');
		expect(cleanText('<@123>')).toBe('123');
	});
});

describe('formatScoreBreakdown', () => {
	it('lists levels highest first with a calculator link', () => {
		const text = formatScoreBreakdown(3000, [
			{ level: 12, count: 3 },
			{ level: 13, count: 5 }
		]);
		expect(text).toContain('5 × **+13**, 3 × **+12**');
		expect(text).toContain('/rating-calculator?score=3000');
		expect(text).toContain(`across the ${dungeonCount} dungeons.`);
	});
});

describe('formatPlanSteps', () => {
	it('shows level, dungeon and gain per step', () => {
		expect(formatPlanSteps(plan)).toBe('**+13** VA (+60) · **+13** MR (+15)');
	});

	it('summarizes steps beyond the first five', () => {
		const many = { ...plan, steps: Array.from({ length: 7 }, () => plan.steps[0]) };
		expect(formatPlanSteps(many)).toContain('and 2 more');
	});
});

describe('formatGoalLine', () => {
	it('shows progress, gain and keys', () => {
		const text = formatGoalLine(goal);
		expect(text).toContain('**Thrall** · Tarren Mill EU: 2812 → 3000 (188 to go, +57 last week)');
		expect(text).toContain('Keys to time: **+13** VA (+60)');
	});

	it('reports a reached goal without a plan', () => {
		const text = formatGoalLine({ ...goal, score: 3005, plan: null, gain: null });
		expect(text).toContain('goal of 3000 reached');
		expect(text).not.toContain('Keys to time');
	});

	it('says so when runs are unavailable', () => {
		expect(formatGoalLine({ ...goal, plan: null })).toContain('Runs unavailable');
	});

	it('never shows a score that rounds up to an unreached target', () => {
		expect(formatGoalLine({ ...goal, score: 2999.6, gain: null })).toContain(
			'2999 → 3000 (1 to go)'
		);
	});

	it('leaves out a gain that would show as +0', () => {
		expect(formatGoalLine({ ...goal, gain: 0.3 })).not.toContain('last week');
		expect(formatGoalLine({ ...goal, gain: 0.6 })).toContain('+1 last week');
	});

	it("uses the realm's proper name when given, else one made from the slug", () => {
		expect(formatGoalLine({ ...goal, realm: 'kelthuzad', realmName: "Kel'Thuzad" })).toContain(
			"· Kel'Thuzad EU:"
		);
		expect(formatGoalLine({ ...goal, realm: 'azjol-nerub' })).toContain('· Azjol Nerub EU:');
		expect(formatGoalLine({ ...goal, realmName: '<@&1> Realm' })).not.toContain('@');
	});
});

describe('formatGoalDigest', () => {
	it('stays within the Discord message limit', () => {
		const long = { ...goal, characterName: 'x'.repeat(300) };
		const text = formatGoalDigest('Intro', Array(12).fill(long), 'Footer');
		expect(text.length).toBeLessThanOrEqual(2000);
		expect(text.endsWith('Footer')).toBe(true);
		// Every goal dropped to fit is counted.
		const shown = text.split('\n\n').filter((part) => part.startsWith('**')).length;
		expect(text).toContain(`And ${12 - shown} more goals on the site.`);
	});

	it('names goals the digest left out', () => {
		const text = formatGoalDigest('Intro', [goal], 'Footer', 1);
		expect(text).toBe(`Intro\n\n${formatGoalLine(goal)}\n\nAnd 1 more goal on the site.\n\nFooter`);
		expect(formatGoalDigest('Intro', [goal], 'Footer')).not.toContain('more goal');
	});
});

describe('formatGuildWeekly', () => {
	const week = {
		guildName: 'Pugs Anonymous',
		realmName: 'Tarren Mill',
		region: 'eu',
		weekOf: new Date('2026-12-02T04:00:00Z'),
		gainers: [
			{ displayName: 'Galdris', weekGain: 139.4, score: 2976.2 },
			{ displayName: 'Quiet', weekGain: null, score: 2000 }
		],
		top: [
			{ displayName: 'Zoltan', score: 3408 },
			{ displayName: 'Helka', score: 3339.4 }
		],
		url: 'https://mrmythical.com/guild/eu/tarren-mill/pugs-anonymous'
	};

	it("lists last week's gains and the top scores with a link", () => {
		const text = formatGuildWeekly(week);
		expect(text).toContain('**Pugs Anonymous** · Tarren Mill EU · Mythic+ week of 2 Dec');
		expect(text).toContain('1. Galdris **+139** (2,976)');
		expect(text).not.toContain('Quiet');
		expect(text).toContain('1. Zoltan 3,408\n2. Helka 3,339');
		expect(text.endsWith('<https://mrmythical.com/guild/eu/tarren-mill/pugs-anonymous>')).toBe(
			true
		);
	});

	it('leaves out gains that would show as +0', () => {
		const text = formatGuildWeekly({
			...week,
			gainers: [{ displayName: 'Mossbeard', weekGain: 0.3, score: 2400 }]
		});
		expect(text).not.toContain('Mossbeard');
		expect(text).toContain('No score gained that week.');
	});

	it('says so when nobody gained, and strips markup from names', () => {
		const text = formatGuildWeekly({
			...week,
			guildName: '@everyone **Raid**',
			gainers: [],
			top: []
		});
		expect(text).toContain('No score gained that week.');
		expect(text).toContain('No member has a Mythic+ score yet.');
		expect(text).not.toContain('@');
	});
});

describe('formatTeamWeek', () => {
	const week = {
		teamName: 'Tuesday crew',
		level: 14,
		levelChosen: false,
		members: [
			{ name: 'Thrall', score: 3120.4 },
			{ name: 'Jaina', score: 2988 }
		],
		missing: [],
		rows: [
			{ dungeon: 'Ruby Life Pools', total: 61.2, gainers: 2 },
			{ dungeon: 'Murder Row', total: 40, gainers: 2 },
			{ dungeon: 'Altar of Fangs', total: 12, gainers: 1 },
			{ dungeon: "Kings' Rest", total: 5, gainers: 1 },
			{ dungeon: 'Voidscar Arena', total: 0, gainers: 0 }
		],
		url: 'https://mrmythical.com/t/k7m2qp'
	};

	it('leads with the best key, then the next two, the team and the link', () => {
		expect(formatTeamWeek(week)).toBe(
			[
				"**Tuesday crew** · best keys at **+14** (suggested from the group's runs)",
				'Run **Ruby Life Pools** first: **+61** score across 2 players.',
				'Then: Murder Row +40 (2 players) · Altar of Fangs +12 (1 player)',
				'Team: Thrall 3,120 · Jaina 2,988',
				'Full plan: <https://mrmythical.com/t/k7m2qp>'
			].join('\n')
		);
	});

	it('drops the suggestion note for a picked level and lists who was not found', () => {
		const text = formatTeamWeek({ ...week, levelChosen: true, missing: ['Anduin'] });
		expect(text.split('\n')[0]).toBe('**Tuesday crew** · best keys at **+14**');
		expect(text).toContain('Not found right now: Anduin');
	});

	it('says so when nobody gains at the level', () => {
		const text = formatTeamWeek({
			...week,
			rows: week.rows.map((r) => ({ ...r, total: 0, gainers: 0 }))
		});
		expect(text).toContain('Nobody gains score at +14. Try a higher key.');
		expect(text).not.toContain('Then:');
	});

	it('strips mentions and markdown from the team name', () => {
		expect(formatTeamWeek({ ...week, teamName: '@everyone **crew**' })).toMatch(
			/^\*\*everyone crew\*\*/
		);
	});
});

describe('formatTitleLine', () => {
	const below: TitleOutlook = {
		cutoff: 3412.5,
		gap: 452.5,
		inRange: false,
		projectedGap: 540,
		projected: 3500,
		projectedAt: '2027-01-04T00:00:00.000Z',
		toSeasonEnd: false
	};

	it('gives the distance to the cutoff and to where it is heading', () => {
		expect(formatTitleLine('eu', below)).toBe(
			'Season title: 453 below the cutoff of 3,412.5 (top 0.1% in EU), about 540 below where it is heading.'
		);
		expect(formatTitleLine('us', { ...below, projectedGap: null, projected: null })).toBe(
			'Season title: 453 below the cutoff of 3,412.5 (top 0.1% in US).'
		);
	});

	it('warns a character in range when the cutoff is heading past it', () => {
		const inRange = { ...below, gap: 0, inRange: true };
		expect(formatTitleLine('eu', { ...inRange, projectedGap: 40 })).toBe(
			'Season title: above the cutoff of 3,412.5 (top 0.1% in EU) today, but it is heading for about 3,500.'
		);
		expect(formatTitleLine('eu', { ...inRange, projectedGap: 0 })).toBe(
			'Season title: above the cutoff of 3,412.5 (top 0.1% in EU). Stay there until the season ends.'
		);
	});
});

describe('formatWeek', () => {
	const unix = (iso: string) => Date.parse(iso) / 1000;
	const run = (id: number, level: number, names: string[]): WeekTopRun => ({
		id,
		dungeon: 'Den of Nalorakk',
		shortName: 'DON',
		level,
		upgrades: 2,
		durationMs: 1_302_000,
		timerMs: 1_920_000,
		completedAt: '2026-12-09T20:00:00.000Z',
		members: names.map((displayName) => ({
			displayName,
			className: 'Mage',
			specName: 'Frost',
			role: 'dps',
			realmName: 'Draenor',
			href: `/character/eu/draenor/${displayName.toLowerCase()}`
		}))
	});
	const summary: WeekSummary = {
		region: 'eu',
		weekStart: '2026-12-09T04:00:00.000Z',
		resets: [
			{ region: 'us', at: '2026-12-15T15:00:00.000Z' },
			{ region: 'eu', at: '2026-12-16T04:00:00.000Z' }
		],
		affixes: [
			{
				id: 1,
				name: "Xal'atath's Bargain: Ascendant",
				description: '',
				iconUrl: null,
				wowheadUrl: null
			},
			{ id: 2, name: 'Tyrannical', description: '', iconUrl: null, wowheadUrl: null }
		],
		title: {
			cutoffs: {
				region: 'eu',
				updatedAt: null,
				population: 1_000_000,
				title: { score: 3412.5, players: 1234 },
				top1: null,
				history: [],
				milestones: []
			},
			trend: {
				current: 3412.5,
				thisWeek: 38.2,
				perWeek: 40,
				projected: 3570,
				projectedAt: '2027-01-06T04:00:00.000Z',
				toSeasonEnd: false
			}
		},
		topRuns: [
			run(1, 22, ['Thrall', 'Jaina', '`Sneaky*', 'Anduin', 'Sylvanas']),
			...[21, 21, 20, 20, 19].map((level, i) => run(i + 2, level, ['Velen']))
		]
	};
	const url = 'https://mrmythical.com/week?region=eu';

	it("posts the region's reset, affixes, title cutoff and top five keys", () => {
		const text = formatWeek(summary, url);
		expect(text).toContain('**This week in Mythic+** · EU\n');
		const reset = unix('2026-12-16T04:00:00.000Z');
		expect(text).toContain(`Resets <t:${reset}:R> (<t:${reset}:f>)`);
		expect(text).toContain("Affixes: Xal'atath's Bargain: Ascendant · Tyrannical");
		expect(text).toContain(
			'**Season title** (top 0.1%): **3,412.5**, +38.2 since the reset. 1,234 players are above it.'
		);
		expect(text).toContain(
			`At this pace it reaches about **3,570** by <t:${unix('2027-01-06T04:00:00.000Z')}:D>.`
		);
		expect(text).toContain(
			'1. **+22** Den of Nalorakk (+2, 21:42) · Thrall, Jaina, Sneaky, Anduin, Sylvanas'
		);
		expect(text).toContain('5. **+20** Den of Nalorakk');
		expect(text).not.toContain('6. ');
		expect(text.endsWith(`<${url}>`)).toBe(true);
		expect(text.length).toBeLessThanOrEqual(2000);
	});

	it('names the season end when the projection runs to it', () => {
		const title = summary.title!;
		const text = formatWeek(
			{ ...summary, title: { ...title, trend: { ...title.trend, toSeasonEnd: true } } },
			url
		);
		expect(text).toContain('At this pace it ends the season near **3,570**');
	});

	it('says what is missing instead of failing', () => {
		const text = formatWeek({ ...summary, affixes: null, title: null, topRuns: null }, url);
		expect(text).toContain("Affixes: Raider.IO can't be reached right now.");
		expect(text).toContain("the cutoff can't be loaded right now");
		expect(text).toContain("The keys can't be loaded right now.");
		expect(formatWeek({ ...summary, topRuns: [] }, url)).toContain('No timed keys found yet.');
	});
});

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
