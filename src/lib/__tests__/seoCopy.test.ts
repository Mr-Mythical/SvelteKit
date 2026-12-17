import { describe, expect, it } from 'vitest';
import {
	allGuildsSeo,
	characterGradientSeo,
	characterSeoDescription,
	characterSeoTitle,
	DESCRIPTION_MAX,
	DESCRIPTION_MIN,
	extendDescription,
	PAGE_SEO,
	scoreLandingSeo,
	TITLE_MAX,
	topCharactersSeo
} from '$lib/data/seoCopy';
import { SITE_ROUTES } from '$lib/data/siteRoutes';
import { ALL_GUILDS_PATH, TOP_CHARACTERS_PATH } from '$lib/directory';

describe('pages in the sitemap', () => {
	it('have a title and a description within search-result lengths', () => {
		const outOfBounds = SITE_ROUTES.flatMap((route) => {
			const problems: string[] = [];
			if (route.title.length > TITLE_MAX) {
				problems.push(`${route.path}: title is ${route.title.length} characters`);
			}
			const length = route.description.length;
			if (length < DESCRIPTION_MIN || length > DESCRIPTION_MAX) {
				problems.push(`${route.path}: description is ${length} characters`);
			}
			return problems;
		});
		expect(outOfBounds).toEqual([]);
	});

	it('include the lists that link to every character and guild', () => {
		const paths = SITE_ROUTES.map((route) => route.path);
		expect(paths).toContain(TOP_CHARACTERS_PATH);
		expect(paths).toContain(ALL_GUILDS_PATH);
	});
});

describe('extendDescription', () => {
	const short = 'A'.repeat(100);

	it('leaves a description that is long enough alone', () => {
		const long = 'A'.repeat(DESCRIPTION_MIN);
		expect(extendDescription(long, ['More.'])).toBe(long);
	});

	it('adds the first extra that fits', () => {
		expect(extendDescription(short, ['B'.repeat(70), 'C'.repeat(40)])).toBe(
			`${short} ${'C'.repeat(40)}`
		);
		expect(extendDescription(short, ['B'.repeat(59), 'C'.repeat(40)])).toBe(
			`${short} ${'B'.repeat(59)}`
		);
	});

	it('stays short when nothing fits', () => {
		expect(extendDescription(short, ['B'.repeat(70)])).toBe(short);
	});
});

describe('character pages', () => {
	it('keep the title within 60 characters, dropping the brand when it has to', () => {
		expect(characterSeoTitle('Testpally', 'Sylvanas', 'eu')).toBe(
			'Testpally (Sylvanas EU) Mythic+ Score | Mr. Mythical'
		);
		const long = characterSeoTitle('Twelveletter', 'The Sha’tar and Friends', 'eu');
		expect(long).not.toContain('Mr. Mythical');
		for (const [name, realm] of [
			['Testhunter', 'Emerald Dream'],
			['Xx', 'Hyjal'],
			['Twelveletter', 'Burning Legion'],
			['Twelveletter', "Pozzo dell'Eternità"]
		]) {
			expect(characterSeoTitle(name, realm, 'us').length, `${name} ${realm}`).toBeLessThanOrEqual(
				TITLE_MAX
			);
		}
	});

	it('describe a character with a score, its next key and what else the page shows', () => {
		const description = characterSeoDescription({
			name: 'Testpally',
			spec: 'Holy Paladin',
			realm: 'Sylvanas',
			region: 'EU',
			score: 3512.4,
			next: { dungeon: 'Altar of Fangs', level: 26, gain: 28.2 }
		});
		expect(description).toBe(
			'Testpally, Holy Paladin on Sylvanas (EU): 3512 Mythic+ score. Next: Altar of Fangs +26 for +28 score. Plus the best gear upgrade to farm and raid progress.'
		);
	});

	it('stay within description lengths for short and long names', () => {
		const cases = [
			{ name: 'Xx', spec: 'Fury Warrior', realm: 'Hyjal', next: null },
			{
				name: 'Xx',
				spec: 'Mage',
				realm: 'Hyjal',
				next: { dungeon: 'Skyreach', level: 2, gain: 5 }
			},
			{
				name: 'Twelveletter',
				spec: 'Beast Mastery Hunter',
				realm: 'Burning Legion',
				next: { dungeon: 'The Blinding Vale of Sorrows', level: 21, gain: 104 }
			},
			// The longest realm names there are, in EU and TW.
			{
				name: 'Twelveletter',
				spec: 'Beast Mastery Hunter',
				realm: 'Culte de la Rive noire',
				next: { dungeon: 'The Blinding Vale', level: 21, gain: 104 }
			},
			{
				name: 'Twelveletter',
				spec: 'Beast Mastery Hunter',
				realm: 'Order of the Cloud Serpent',
				next: null
			}
		];
		for (const c of cases) {
			for (const score of [3692, null]) {
				const description = characterSeoDescription({ ...c, region: 'eu', score });
				expect(description.length, description).toBeLessThanOrEqual(DESCRIPTION_MAX);
				expect(description.length, description).toBeGreaterThanOrEqual(DESCRIPTION_MIN);
			}
		}
	});

	it('shorten the list of what a page without runs shows when the realm is long', () => {
		const short = characterSeoDescription({
			name: 'Testpally',
			spec: 'Holy Paladin',
			realm: 'Sylvanas',
			region: 'eu',
			score: null
		});
		expect(short).toBe(
			'Testpally, Holy Paladin on Sylvanas (EU): Mythic+ plan, gear upgrades to farm, missing enchants and gems, and raid progress on one page.'
		);
		const long = characterSeoDescription({
			name: 'Twelveletter',
			spec: 'Beast Mastery Hunter',
			realm: 'Order of the Cloud Serpent',
			region: 'tw',
			score: null
		});
		expect(long).toBe(
			'Twelveletter, Beast Mastery Hunter on Order of the Cloud Serpent (TW): Mythic+ plan, gear to farm, missing enchants and raid progress.'
		);
	});

	it('keep a gradient share title within 60 characters, dropping the brand, then the realm', () => {
		expect(
			characterGradientSeo({ name: 'Testpally', realm: 'Sylvanas', region: 'eu', characters: 4 })
				.title
		).toBe("Testpally's Mythic+ gradient (Sylvanas EU) | Mr. Mythical");
		const noBrand = characterGradientSeo({
			name: 'Twelveletter',
			realm: 'Burning Legion',
			region: 'eu',
			characters: 4
		}).title;
		expect(noBrand).toBe("Twelveletter's Mythic+ gradient (Burning Legion EU)");
		const noRealm = characterGradientSeo({
			name: 'Twelveletter',
			realm: 'Order of the Cloud Serpent',
			region: 'tw',
			characters: 4
		}).title;
		expect(noRealm).toBe("Twelveletter's Mythic+ gradient");
		for (const realm of ['Aggra (Português)', 'Emerald Dream', 'Culte de la Rive noire']) {
			for (const characters of [1, 7]) {
				const seo = characterGradientSeo({ name: 'Twelveletter', realm, region: 'eu', characters });
				expect(seo.title.length, seo.title).toBeLessThanOrEqual(TITLE_MAX);
				expect(seo.description.length, seo.description).toBeLessThanOrEqual(DESCRIPTION_MAX);
				expect(seo.description.length, seo.description).toBeGreaterThanOrEqual(DESCRIPTION_MIN);
			}
		}
	});
});

describe('list pages', () => {
	it('name the ranks a page of top characters holds', () => {
		expect(topCharactersSeo(1, { from: 1, to: 100 }).title).toBe(
			'Top Mythic+ Characters by Score | Mr. Mythical'
		);
		const last = topCharactersSeo(50, { from: 4901, to: 5000 });
		expect(last.title).toBe('Top Mythic+ Characters, Ranks 4901-5000 | Mr. Mythical');
		expect(last.title.length).toBeLessThanOrEqual(TITLE_MAX);
		expect(last.description.length).toBeLessThanOrEqual(DESCRIPTION_MAX);
		expect(last.description.length).toBeGreaterThanOrEqual(DESCRIPTION_MIN);
	});

	it('read the same on every page of guilds', () => {
		expect(allGuildsSeo(2, 9).description).toContain("every max-level member's score");
		expect(allGuildsSeo(999, 999).description.length).toBeLessThanOrEqual(DESCRIPTION_MAX);
	});

	it('gives every page of guilds its own title and description', () => {
		const first = allGuildsSeo(1, 50);
		const later = allGuildsSeo(50, 50);
		expect(first.title).not.toBe(later.title);
		expect(first.description).not.toBe(later.description);
		for (const seo of [first, later]) {
			expect(seo.title.length).toBeLessThanOrEqual(TITLE_MAX);
			expect(seo.description.length).toBeLessThanOrEqual(DESCRIPTION_MAX);
			expect(seo.description.length).toBeGreaterThanOrEqual(DESCRIPTION_MIN);
		}
	});
});

describe('score landings', () => {
	it('read correctly for any score, with no article before the number', () => {
		for (const score of [800, 1500, 8000]) {
			const { description } = scoreLandingSeo(score);
			expect(description).toContain(`a Mythic+ rating of ${score}`);
			expect(description).not.toMatch(/\ban? \d/);
			expect(description.length).toBeGreaterThanOrEqual(DESCRIPTION_MIN);
			expect(description.length).toBeLessThanOrEqual(DESCRIPTION_MAX);
		}
	});
});

describe('page copy', () => {
	it('does not say the same thing twice on the gearing page', () => {
		expect(PAGE_SEO.gearing.description).not.toMatch(/immediately|at once/);
	});

	it('describes the raid boss index without tying it to one raid or one moment', () => {
		const { title, description } = PAGE_SEO.raidBoss;
		for (const text of [title, description]) {
			expect(text).not.toMatch(/Venomous Abyss|Ula'tek|\blive\b|\bnow\b|PTR/);
		}
		expect(description).toMatch(/Heroic and Mythic/);
		expect(description.length).toBeGreaterThanOrEqual(DESCRIPTION_MIN);
		expect(description.length).toBeLessThanOrEqual(DESCRIPTION_MAX);
	});

	it('names /gearing as the menu does', () => {
		expect(PAGE_SEO.gearing.title.startsWith('Gearing')).toBe(true);
	});

	it('does not claim every addon is on CurseForge and Wago', () => {
		expect(PAGE_SEO.addons.description).not.toMatch(/CurseForge|Wago/);
	});
});
