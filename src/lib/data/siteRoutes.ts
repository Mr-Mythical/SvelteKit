import { ADDONS } from '$lib/data/addons';
import {
	allGuildsSeo,
	bossSeoDescription,
	bossSeoTitle,
	PAGE_SEO,
	SCORE_LANDINGS,
	scoreLandingSeo,
	topCharactersSeo
} from '$lib/data/seoCopy';
import { ALL_GUILDS_PATH, DIRECTORY_PAGE_SIZE, TOP_CHARACTERS_PATH } from '$lib/directory';
import { SITE_ORIGIN } from '$lib/seo';
import {
	bossGuidePath,
	bosses,
	hasSplitGuides,
	listedBossGuides,
	RAIDS
} from '$lib/types/bossData';

export { SITE_ORIGIN };

export type SiteRoute = {
	path: string;
	/** ISO date (YYYY-MM-DD) when this URL's content last meaningfully changed */
	lastmod: string;
	changefreq: 'always' | 'hourly' | 'daily' | 'weekly' | 'monthly' | 'yearly' | 'never';
	priority: number;
	/** Used by the RSS feed. (static/llms.txt is written by hand and does not read this.) */
	title: string;
	description: string;
	/** Include in the public RSS feed */
	inFeed?: boolean;
};

/**
 * Canonical public routes with stable lastmod stamps.
 * Bump lastmod only when that page's content actually changes.
 */
export const SITE_ROUTES: SiteRoute[] = [
	{
		path: '/',
		lastmod: '2026-12-12',
		changefreq: 'weekly',
		priority: 1,
		...PAGE_SEO.home,
		inFeed: true
	},
	{
		path: '/rating-calculator',
		lastmod: '2026-12-07',
		changefreq: 'weekly',
		priority: 0.9,
		...PAGE_SEO.calculator,
		inFeed: true
	},
	...SCORE_LANDINGS.map((score) => ({
		path: `/rating-calculator?score=${score}`,
		lastmod: '2026-12-16',
		changefreq: 'monthly' as const,
		priority: 0.5,
		...scoreLandingSeo(score)
	})),
	{
		path: '/raid',
		lastmod: '2026-09-06',
		changefreq: 'weekly',
		priority: 0.9,
		...PAGE_SEO.raid,
		inFeed: true
	},
	{
		path: '/raid/boss',
		lastmod: '2026-12-16',
		changefreq: 'weekly',
		priority: 0.85,
		...PAGE_SEO.raidBoss,
		inFeed: true
	},
	...bosses.flatMap((boss) => {
		const split = hasSplitGuides(boss);
		const current = RAIDS[boss.raidId].current;
		// Same list the guide pages and their tests use. A boss with one guide
		// has it at the plain path, labelled Mythic.
		return listedBossGuides(boss).map(({ difficulty, guide }) => ({
			path: bossGuidePath(boss.slug, split ? difficulty : 'heroic'),
			lastmod: boss.lastmod ?? (split ? '2026-08-18' : '2026-08-16'),
			changefreq: 'weekly' as const,
			priority: current ? (difficulty === 'heroic' ? 0.8 : 0.75) : 0.7,
			title: bossSeoTitle(boss.name, difficulty),
			description: bossSeoDescription(boss.name, guide.teaser ?? boss.teaser, difficulty),
			inFeed: !split || difficulty === 'heroic'
		}));
	}),
	{
		path: '/team',
		lastmod: '2026-12-07',
		changefreq: 'weekly',
		priority: 0.85,
		...PAGE_SEO.team,
		inFeed: true
	},
	{
		path: '/week',
		lastmod: '2026-12-07',
		changefreq: 'daily',
		priority: 0.85,
		...PAGE_SEO.week,
		inFeed: true
	},
	{
		path: '/gradient',
		lastmod: '2026-12-08',
		changefreq: 'weekly',
		priority: 0.8,
		...PAGE_SEO.gradient,
		inFeed: true
	},
	{
		path: '/character',
		lastmod: '2026-12-07',
		changefreq: 'weekly',
		priority: 0.85,
		...PAGE_SEO.character,
		inFeed: true
	},
	{
		path: TOP_CHARACTERS_PATH,
		lastmod: '2026-12-11',
		changefreq: 'daily',
		priority: 0.6,
		...topCharactersSeo(1, { from: 1, to: DIRECTORY_PAGE_SIZE })
	},
	{
		path: '/guild',
		lastmod: '2026-12-07',
		changefreq: 'weekly',
		priority: 0.8,
		...PAGE_SEO.guild,
		inFeed: true
	},
	{
		path: ALL_GUILDS_PATH,
		lastmod: '2026-12-11',
		changefreq: 'daily',
		priority: 0.5,
		...allGuildsSeo()
	},
	{
		path: '/support',
		lastmod: '2026-12-07',
		changefreq: 'monthly',
		priority: 0.4,
		...PAGE_SEO.support
	},
	{
		path: '/gearing',
		lastmod: '2026-12-16',
		changefreq: 'weekly',
		priority: 0.9,
		...PAGE_SEO.gearing,
		inFeed: true
	},
	{
		path: '/addons',
		lastmod: '2026-12-16',
		changefreq: 'weekly',
		priority: 0.9,
		...PAGE_SEO.addons,
		inFeed: true
	},
	...ADDONS.map((addon) => ({
		path: `/addons/${addon.id}`,
		lastmod: addon.lastmod,
		changefreq: 'weekly' as const,
		priority: 0.8,
		title: addon.seoTitle,
		description: addon.seoDescription,
		inFeed: true
	})),
	{
		path: '/about',
		lastmod: '2026-12-16',
		changefreq: 'monthly',
		priority: 0.6,
		...PAGE_SEO.about,
		inFeed: true
	},
	{
		path: '/privacy',
		lastmod: '2026-12-16',
		changefreq: 'yearly',
		priority: 0.3,
		...PAGE_SEO.privacy
	},
	{
		path: '/cookie',
		lastmod: '2026-12-16',
		changefreq: 'yearly',
		priority: 0.3,
		...PAGE_SEO.cookie
	}
];

export function absoluteUrl(path: string): string {
	return `${SITE_ORIGIN}${path}`;
}

export function feedRoutes(): SiteRoute[] {
	return SITE_ROUTES.filter((route) => route.inFeed);
}
