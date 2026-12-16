import { describe, expect, it } from 'vitest';
import { ADDONS } from '$lib/data/addons';
import { PAGE_SEO, bossSeoDescription, bossSeoTitle, scoreLandingSeo } from '$lib/data/seoCopy';
import {
	BOSS_GUIDES,
	GEARING,
	LOG_VISUALIZER,
	SCORE_CALCULATOR,
	THIS_WEEK
} from '$lib/data/siteNav';
import {
	breadcrumbItems,
	canonicalUrl,
	faqPageJsonLd,
	howToJsonLd,
	SITE_LOGO,
	SITE_NAME
} from '$lib/seo';

describe('canonicalUrl', () => {
	it('uses the site origin and pathname', () => {
		expect(canonicalUrl('/gearing')).toBe('https://mrmythical.com/gearing');
	});

	it('keeps a numeric score query', () => {
		expect(canonicalUrl('/rating-calculator', new URLSearchParams('score=1500'))).toBe(
			'https://mrmythical.com/rating-calculator?score=1500'
		);
	});

	it('drops tracking params and non-numeric scores', () => {
		expect(
			canonicalUrl('/rating-calculator', new URLSearchParams('score=abc&utm_source=discord'))
		).toBe('https://mrmythical.com/rating-calculator');
	});

	it('reads the score the way the calculator does', () => {
		const url = (score: string) =>
			canonicalUrl('/rating-calculator', new URLSearchParams(`score=${score}`));
		// Leading zeros fold into the plain number, as the page title reads it.
		expect(url('02500')).toBe('https://mrmythical.com/rating-calculator?score=2500');
		// Zero, and anything above the highest plan the calculator makes, is no score.
		expect(url('0')).toBe('https://mrmythical.com/rating-calculator');
		expect(url('4960')).toBe('https://mrmythical.com/rating-calculator?score=4960');
		expect(url('4961')).toBe('https://mrmythical.com/rating-calculator');
		expect(url('1500.5')).toBe('https://mrmythical.com/rating-calculator');
	});

	it('keeps the score only on the calculator, the one page with score landings', () => {
		expect(canonicalUrl('/gearing', new URLSearchParams('score=3000'))).toBe(
			'https://mrmythical.com/gearing'
		);
		expect(canonicalUrl('/', new URLSearchParams('score=3000'))).toBe('https://mrmythical.com/');
		expect(canonicalUrl('/rating-calculator/', new URLSearchParams('score=3000'))).toBe(
			'https://mrmythical.com/rating-calculator?score=3000'
		);
	});

	it('gives every shared gradient the one Gradient Grinder page', () => {
		expect(canonicalUrl('/gradient', new URLSearchParams('scores=3250,2900,2650'))).toBe(
			'https://mrmythical.com/gradient'
		);
	});
});

describe('breadcrumbItems', () => {
	it('is empty on the homepage', () => {
		expect(breadcrumbItems('/')).toEqual([]);
	});

	it('labels a Mythic boss guide breadcrumb with the menu name for boss guides', () => {
		expect(breadcrumbItems('/raid/boss/nekzali-the-soulcoiler/mythic')).toEqual([
			{ name: 'Home', url: 'https://mrmythical.com/' },
			{ name: BOSS_GUIDES.label, url: 'https://mrmythical.com/raid/boss' },
			{
				name: "Nek'zali the Soulcoiler",
				url: 'https://mrmythical.com/raid/boss/nekzali-the-soulcoiler'
			},
			{ name: 'Mythic', url: 'https://mrmythical.com/raid/boss/nekzali-the-soulcoiler/mythic' }
		]);
	});

	it('names pages as the site menu does', () => {
		const last = (path: string) => breadcrumbItems(path).at(-1)?.name;
		expect(last('/rating-calculator')).toBe(SCORE_CALCULATOR.label);
		expect(last('/gearing')).toBe(GEARING.label);
		expect(last('/week')).toBe(THIS_WEEK.label);
		expect(last('/raid/boss')).toBe(BOSS_GUIDES.label);
		expect(last('/team')).toBe('Team planner');
		expect(last('/support')).toBe('Support');
		expect(breadcrumbItems('/raid/logs=abc123').map((item) => item.name)).toEqual([
			'Home',
			LOG_VISUALIZER.label,
			'Log'
		]);
	});

	it('goes from the lookup page straight to a character, decoding the name', () => {
		expect(breadcrumbItems('/character/eu/tarren-mill/l%C3%A9a')).toEqual([
			{ name: 'Home', url: 'https://mrmythical.com/' },
			{ name: 'Character lookup', url: 'https://mrmythical.com/character' },
			{ name: 'Léa', url: 'https://mrmythical.com/character/eu/tarren-mill/l%C3%A9a' }
		]);
	});

	it('goes from the lookup page straight to a guild', () => {
		expect(breadcrumbItems('/guild/us/area-52/pugs-anonymous')).toEqual([
			{ name: 'Home', url: 'https://mrmythical.com/' },
			{ name: 'Guild lookup', url: 'https://mrmythical.com/guild' },
			{ name: 'Pugs Anonymous', url: 'https://mrmythical.com/guild/us/area-52/pugs-anonymous' }
		]);
	});

	it('keeps the list pages under the lookups', () => {
		expect(breadcrumbItems('/character/top/2').map((item) => item.url)).toEqual([
			'https://mrmythical.com/',
			'https://mrmythical.com/character',
			'https://mrmythical.com/character/top',
			'https://mrmythical.com/character/top/2'
		]);
		expect(breadcrumbItems('/guild/all').map((item) => item.name)).toEqual([
			'Home',
			'Guild lookup',
			'All guilds'
		]);
	});

	it('puts a saved team under the team planner, as /t has no page', () => {
		expect(breadcrumbItems('/t/x7k2mq')).toEqual([
			{ name: 'Home', url: 'https://mrmythical.com/' },
			{ name: 'Team planner', url: 'https://mrmythical.com/team' },
			{ name: 'Saved team', url: 'https://mrmythical.com/t/x7k2mq' }
		]);
	});

	it('keeps a malformed escape instead of throwing', () => {
		expect(breadcrumbItems('/character/eu/tarren-mill/%E0%A4%A').at(-1)?.name).toBe('%E0%A4%A');
	});

	it('names Gradient Grinder in full', () => {
		expect(breadcrumbItems('/gradient').map((item) => item.name)).toEqual([
			'Home',
			'Gradient Grinder'
		]);
	});

	it('starts with Home and uses human labels', () => {
		expect(breadcrumbItems('/addons/dps-predictor')).toEqual([
			{ name: 'Home', url: 'https://mrmythical.com/' },
			{ name: 'Addons', url: 'https://mrmythical.com/addons' },
			{
				name: 'DPS Predictor & Gearing Dashboard',
				url: 'https://mrmythical.com/addons/dps-predictor'
			}
		]);
	});
});

describe('SEO copy bounds', () => {
	it('keeps shared titles and descriptions in SERP length bounds', () => {
		for (const page of Object.values(PAGE_SEO)) {
			expect(page.title.length, page.title).toBeLessThanOrEqual(60);
			expect(page.description.length, page.description).toBeLessThanOrEqual(160);
		}
		for (const addon of ADDONS) {
			expect(addon.seoTitle.length, addon.seoTitle).toBeLessThanOrEqual(60);
			expect(addon.seoDescription.length, addon.seoDescription).toBeLessThanOrEqual(160);
			expect(addon.seoDescription).not.toContain('—');
		}
		expect(SITE_NAME).toBe('Mr. Mythical');
		expect(SITE_LOGO).toBe('https://mrmythical.com/Logo.png');
		expect(scoreLandingSeo(1500).title.length).toBeLessThanOrEqual(60);
		expect(bossSeoTitle('Lightblinded Vanguard').length).toBeLessThanOrEqual(60);
		expect(bossSeoTitle("Nek'zali the Soulcoiler", 'heroic').length).toBeLessThanOrEqual(60);
		expect(bossSeoDescription('Lightblinded Vanguard').length).toBeLessThanOrEqual(160);
		expect(PAGE_SEO.raidBoss.description).toMatch(/Heroic and Mythic/);
		expect(PAGE_SEO.raidBoss.description).not.toMatch(/PTR/);
		expect(
			bossSeoDescription(
				"Nek'zali the Soulcoiler",
				'Keep Restless Amani off the Soulcoil Well or she enrages at 100 energy.',
				'heroic'
			).length
		).toBeLessThanOrEqual(160);
	});
});

describe('structured data helpers', () => {
	it('builds FAQPage JSON-LD from questions', () => {
		expect(
			faqPageJsonLd([
				{
					question: "Was Ula'tek on the PTR?",
					answer: 'No. The guide will be updated when it is tested.'
				}
			])
		).toMatchObject({
			'@type': 'FAQPage',
			mainEntity: [{ '@type': 'Question', name: "Was Ula'tek on the PTR?" }]
		});
	});

	it('builds HowTo JSON-LD from role steps', () => {
		expect(
			howToJsonLd("Mythic Nek'zali the Soulcoiler quick guide", [
				{ name: 'Tanks', text: 'Face her away.' }
			])
		).toMatchObject({
			'@type': 'HowTo',
			name: "Mythic Nek'zali the Soulcoiler quick guide",
			step: [{ '@type': 'HowToStep', position: 1, name: 'Tanks' }]
		});
	});
});
