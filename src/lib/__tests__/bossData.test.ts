import { describe, expect, it } from 'vitest';
import { SITE_ROUTES } from '$lib/data/siteRoutes';
import { bossSeoDescription, bossSeoTitle } from '$lib/data/seoCopy';
import { spellsFromText } from '$lib/guideText';
import {
	bossGuidePath,
	bosses,
	currentSeasonBosses,
	groupedBosses,
	hasSplitGuides,
	listedBossGuides,
	defaultChartDifficulty,
	type BossGuide
} from '$lib/types/bossData';

function guideProse(guide: BossGuide): string {
	return [
		guide.intro,
		...(guide.overview ?? []),
		...(guide.changes ?? []),
		...(guide.phases ?? []).flatMap((phase) => phase.body),
		guide.kills,
		guide.quick?.tanks,
		guide.quick?.healers,
		guide.quick?.dps,
		...(guide.faqs ?? []).map((faq) => faq.answer)
	]
		.filter(Boolean)
		.join('\n');
}

const VENOMOUS_ABYSS_SLUGS = [
	'nekzali-the-soulcoiler',
	'entombed-sentinels',
	'the-lost-explorers',
	'vashnik-the-malignant',
	'sszorak',
	'the-twin-fangs',
	'the-coiled-altar',
	'ulatek'
] as const;

function walkthroughBosses() {
	return currentSeasonBosses();
}

describe('raid boss catalog', () => {
	it('keeps encounter ids and slugs unique', () => {
		const ids = bosses.map((boss) => boss.id);
		const slugs = bosses.map((boss) => boss.slug);
		expect(new Set(ids).size).toBe(ids.length);
		expect(new Set(slugs).size).toBe(slugs.length);
	});

	it('lists all eight Venomous Abyss bosses for Season 2', () => {
		const seasonBosses = currentSeasonBosses();
		expect(seasonBosses.map((boss) => boss.slug)).toEqual([...VENOMOUS_ABYSS_SLUGS]);
		expect(seasonBosses.every((boss) => hasSplitGuides(boss))).toBe(true);
		expect(seasonBosses.every((boss) => defaultChartDifficulty(boss) === 'heroic')).toBe(true);
	});

	it('writes Season 2 Heroic and Mythic guides as phase walkthroughs with inline spells', () => {
		for (const boss of walkthroughBosses()) {
			expect(hasSplitGuides(boss), boss.slug).toBe(true);
			for (const { difficulty, guide } of listedBossGuides(boss)) {
				const label = `${boss.slug} ${difficulty}`;
				expect(guide.overview?.length, label).toBeGreaterThanOrEqual(1);
				expect(guide.phases?.length, label).toBeGreaterThanOrEqual(2);
				expect(guide.quick, label).toBeDefined();
				expect(guide.faqs?.length, label).toBeGreaterThan(0);
				expect(guide.teaser, label).toBeTruthy();
				const copy = JSON.stringify(guide);
				expect(copy, label).toMatch(/\[\[\d+:[^\]]+\]\]/);
				expect(copy, label).not.toContain('—');
				expect(copy, label).not.toMatch(/Adds to Normal|on Heroic|On Mythic/);
			}
		}
	});

	// Checks full spell names, and the short forms the guides have used before
	// ("Injection" for Bloodvenom Injection). A new short form is not caught:
	// write the marker or the full name instead.
	it('never leaves the full name of a linked Season 2 ability as plain text', () => {
		const shortForms = /\b(?:Presence, Surge|Slam and Injection|Injection left|Crosswinds)\b/;
		for (const boss of walkthroughBosses()) {
			for (const { difficulty, guide } of listedBossGuides(boss)) {
				const prose = guideProse(guide);
				const spells = spellsFromText(prose);
				expect(spells.length, `${boss.slug} ${difficulty}`).toBeGreaterThanOrEqual(8);
				const leftover = prose.replace(/\[\[\d+:[^\]]+\]\]/g, '');
				expect(leftover, `${boss.slug} ${difficulty} short form`).not.toMatch(shortForms);
				for (const { name } of [...spells].sort((a, b) => b.name.length - a.name.length)) {
					expect(leftover.includes(name), `${boss.slug} ${difficulty} leftover ${name}`).toBe(
						false
					);
				}
			}
		}
	});

	it('lists each Season 2 ability under the same id and name the guide text links', () => {
		for (const boss of currentSeasonBosses()) {
			const linked = new Map<number, string>();
			for (const { guide } of listedBossGuides(boss)) {
				for (const { id, name } of spellsFromText(JSON.stringify(guide))) linked.set(id, name);
			}
			expect(boss.abilities.length, boss.slug).toBeGreaterThan(0);
			for (const ability of boss.abilities) {
				expect(linked.get(ability.id), `${boss.slug} ${ability.name} (${ability.id})`).toBe(
					ability.name
				);
			}
		}
	});

	it('keeps Heroic and Mythic teasers distinct for Season 2', () => {
		for (const boss of currentSeasonBosses()) {
			expect(boss.guides?.heroic.teaser, boss.slug).toBe(boss.teaser);
			expect(boss.guides?.mythic.teaser, boss.slug).not.toBe(boss.guides?.heroic.teaser);
		}
	});

	it('does not nickname Season 2 phases or intermissions', () => {
		for (const boss of currentSeasonBosses()) {
			for (const { difficulty, guide } of listedBossGuides(boss)) {
				for (const phase of guide.phases ?? []) {
					expect(phase.title, `${boss.slug} ${difficulty}`).not.toMatch(
						/^(Phase \d+|Intermission):/
					);
				}
			}
		}
	});

	it('lists Mythic-only change bullets on Season 2 guides', () => {
		for (const boss of walkthroughBosses()) {
			expect(boss.guides?.heroic.changes, boss.slug).toBeUndefined();
			expect(boss.guides?.mythic.changes?.length, boss.slug).toBeGreaterThanOrEqual(2);
		}
	});

	it("publishes an Ula'tek walkthrough instead of the PTR stub", () => {
		const boss = currentSeasonBosses().find((entry) => entry.slug === 'ulatek');
		expect(boss).toBeDefined();
		expect(hasSplitGuides(boss!), 'ulatek').toBe(true);
		expect(boss?.resources?.wowhead).toContain('ulatek');
		expect(boss?.resources?.icyVeins).toContain('ulatek');
		expect(boss?.resources?.method).toContain('ulatek');
		for (const { difficulty, guide } of listedBossGuides(boss!)) {
			const label = `ulatek ${difficulty}`;
			expect(guide.phases?.length, label).toBeGreaterThanOrEqual(4);
			expect(guide.quick, label).toBeDefined();
			expect(guide.intro, label).not.toMatch(/not on the PTR/i);
			expect(JSON.stringify(guide), label).not.toMatch(/PTR/);
			expect(
				bossSeoDescription(boss!.name, guide.teaser ?? boss!.teaser, difficulty),
				`${label} meta`
			).not.toMatch(/PTR/);
		}
		expect(boss?.guides?.mythic.changes?.length).toBeGreaterThanOrEqual(2);
	});

	it('groups raids with the current season first', () => {
		const groups = groupedBosses();
		expect(groups[0]?.raidId).toBe('venomous-abyss');
		expect(groups[0]?.bosses).toHaveLength(8);
	});

	it('keeps boss SEO copy inside SERP length bounds', () => {
		for (const boss of bosses) {
			const listings = listedBossGuides(boss);
			for (const { difficulty, guide } of listings) {
				expect(
					bossSeoTitle(boss.name, difficulty).length,
					`${boss.name} ${difficulty}`
				).toBeLessThanOrEqual(60);
				expect(
					bossSeoDescription(boss.name, guide.teaser ?? boss.teaser, difficulty).length,
					`${boss.slug} ${difficulty}`
				).toBeLessThanOrEqual(160);
			}
		}
	});

	it('publishes Heroic and Mythic Season 2 pages in the sitemap', () => {
		const paths = new Set(SITE_ROUTES.map((route) => route.path));
		for (const slug of VENOMOUS_ABYSS_SLUGS) {
			expect(paths.has(bossGuidePath(slug, 'heroic')), slug).toBe(true);
			expect(paths.has(bossGuidePath(slug, 'mythic')), `${slug} mythic`).toBe(true);
		}
		expect(paths.has('/raid/boss/nekzali-the-soulcoiler/heroic')).toBe(false);
		expect(paths.has('/raid/boss/imperator-averzian/mythic')).toBe(false);
		expect(paths.has('/raid/boss/imperator-averzian')).toBe(true);
		const heroic = SITE_ROUTES.find((route) => route.path === '/raid/boss/nekzali-the-soulcoiler');
		const mythic = SITE_ROUTES.find(
			(route) => route.path === '/raid/boss/nekzali-the-soulcoiler/mythic'
		);
		expect(heroic?.inFeed).toBe(true);
		expect(mythic?.inFeed).toBe(false);
		const ulatekHeroic = SITE_ROUTES.find((route) => route.path === '/raid/boss/ulatek');
		const ulatekMythic = SITE_ROUTES.find((route) => route.path === '/raid/boss/ulatek/mythic');
		expect(ulatekHeroic?.lastmod).toBe('2026-12-16');
		expect(ulatekMythic?.lastmod).toBe('2026-12-16');
		expect(ulatekHeroic?.description).toMatch(/Venomous Heart/);
		expect(ulatekMythic?.description).toMatch(/Hardened/);
		expect(ulatekHeroic?.description).not.toMatch(/PTR/);
		expect(ulatekMythic?.description).not.toMatch(/PTR/);
	});
});
