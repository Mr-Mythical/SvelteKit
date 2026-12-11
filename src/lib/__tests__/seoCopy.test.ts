import { describe, expect, it } from 'vitest';
import {
	allGuildsSeo,
	characterSeoDescription,
	characterSeoTitle,
	DESCRIPTION_MAX,
	DESCRIPTION_MIN,
	extendDescription,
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
		expect(characterSeoTitle('Rooiben', 'Sylvanas', 'eu')).toBe(
			'Rooiben (Sylvanas EU) Mythic+ Score | Mr. Mythical'
		);
		const long = characterSeoTitle('Twelveletter', 'The Sha’tar and Friends', 'eu');
		expect(long).not.toContain('Mr. Mythical');
		for (const [name, realm] of [
			['Yuuarrow', 'Emerald Dream'],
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
			name: 'Rooiben',
			spec: 'Holy Paladin',
			realm: 'Sylvanas',
			region: 'EU',
			score: 4409.4,
			next: { dungeon: 'Altar of Fangs', level: 26, gain: 28.2 }
		});
		expect(description).toBe(
			'Rooiben, Holy Paladin on Sylvanas (EU): 4409 Mythic+ score. Next: Altar of Fangs +26 for +28 score. Plus the best gear upgrade to farm and raid progress.'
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
			}
		];
		for (const c of cases) {
			for (const score of [3692, null]) {
				const description = characterSeoDescription({ ...c, region: 'us', score });
				expect(description.length, description).toBeLessThanOrEqual(DESCRIPTION_MAX);
				if (c.name !== 'Xx' || score === null || c.next) {
					expect(description.length, description).toBeGreaterThanOrEqual(DESCRIPTION_MIN);
				}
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
