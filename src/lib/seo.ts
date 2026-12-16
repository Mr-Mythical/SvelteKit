import { parseScoreParam } from '$lib/calculations/calculatorState';
import { ADDONS, DISCORD_URL } from '$lib/data/addons';
import {
	ADDONS_PAGE,
	BOSS_GUIDES,
	CHARACTER_LOOKUP,
	GEARING,
	GRADIENT_GRINDER,
	GUILD_LOOKUP,
	LOG_VISUALIZER,
	SCORE_CALCULATOR,
	TEAM_PLANNER,
	THIS_WEEK
} from '$lib/data/siteNav';
import { bosses } from '$lib/types/bossData';

export const SITE_ORIGIN = 'https://mrmythical.com';
export const SITE_NAME = 'Mr. Mythical';
export const SITE_LOGO = `${SITE_ORIGIN}/Logo.png`;

/** Breadcrumb names. Pages in the site menu use their menu name, so one page has one name. */
const SEGMENT_LABELS: Record<string, string> = {
	'rating-calculator': SCORE_CALCULATOR.label,
	team: TEAM_PLANNER.label,
	week: THIS_WEEK.label,
	gradient: GRADIENT_GRINDER.label,
	gearing: GEARING.label,
	addons: ADDONS_PAGE.label,
	character: CHARACTER_LOOKUP.label,
	guild: GUILD_LOOKUP.label,
	raid: LOG_VISUALIZER.label,
	boss: BOSS_GUIDES.label,
	about: 'About',
	privacy: 'Privacy',
	cookie: 'Cookies',
	support: 'Support',
	profile: 'Your profile',
	mythic: 'Mythic',
	heroic: 'Heroic',
	top: 'Top characters',
	all: 'All guilds'
};

/** Where the site's maker is found elsewhere, for search engines to tie the profiles together. */
const SITE_PROFILES = [
	DISCORD_URL,
	'https://www.patreon.com/MrMythical',
	'https://github.com/Mr-Mythical'
];
const SITE_DESCRIPTION =
	'Free World of Warcraft tools: Mythic+ score planning, character and guild lookups, farm priority, raid log charts and in-game addons.';

export type BreadcrumbItem = {
	name: string;
	url: string;
};

/** The one page with score landings (`/rating-calculator?score=2500`). */
const SCORE_LANDING_PATH = '/rating-calculator';

/**
 * Canonical URL: the pathname, plus a `score` query on the calculator only,
 * read with the same rule as the calculator and its page title
 * (`parseScoreParam`), so a score the page ignores is not kept here either.
 * Elsewhere a stray `?score=` folds into the bare page, so an outside link
 * cannot make a duplicate indexable URL.
 */
export function canonicalUrl(pathname: string, searchParams?: URLSearchParams): string {
	const path = pathname === '/' ? '/' : pathname.replace(/\/+$/, '');
	const score = path === SCORE_LANDING_PATH ? parseScoreParam(searchParams?.get('score')) : null;
	return score ? `${SITE_ORIGIN}${path}?score=${score}` : `${SITE_ORIGIN}${path}`;
}

/** Pathnames arrive percent-encoded ("%C3%A9"). A malformed escape is kept as it is. */
function decodeSegment(segment: string): string {
	try {
		return decodeURIComponent(segment);
	} catch {
		return segment;
	}
}

/** Upper-cases the first letter of each word, accented letters included. */
function titleCase(text: string): string {
	return text.replace(/(^|\s)(\p{L})/gu, (_, space: string, letter: string) => {
		return space + letter.toLocaleUpperCase();
	});
}

function labelForSegment(raw: string): string {
	const segment = decodeSegment(raw);
	if (SEGMENT_LABELS[segment]) return SEGMENT_LABELS[segment];
	const addon = ADDONS.find((entry) => entry.id === segment);
	if (addon) return addon.name;
	const boss = bosses.find((entry) => entry.slug === segment);
	if (boss) return boss.name;
	if (segment.startsWith('logs=')) return 'Log';
	if (/^\d+$/.test(segment)) return `Page ${segment}`;
	return titleCase(segment.replace(/[-_]/g, ' '));
}

/**
 * Character and guild pages live at /<kind>/<region>/<realm>/<name>. The
 * region and realm levels have no page, so the crumbs skip from the lookup
 * page straight to the character or guild.
 */
const REGION_REALM_KINDS = new Set(['character', 'guild']);

/**
 * Paths with no page of their own. A saved team (/t/<code>) sits under the
 * team planner; /discord only holds the account-link page.
 */
const PARENT_FOR_PATH: Record<string, BreadcrumbItem | null> = {
	'/t': { name: TEAM_PLANNER.label, url: `${SITE_ORIGIN}${TEAM_PLANNER.href}` },
	'/discord': null
};

/** Empty on `/` so the homepage does not emit a BreadcrumbList. */
export function breadcrumbItems(pathname: string): BreadcrumbItem[] {
	const segments = pathname.split('/').filter(Boolean);
	if (segments.length === 0) return [];

	const items: BreadcrumbItem[] = [{ name: 'Home', url: `${SITE_ORIGIN}/` }];
	const [first] = segments;

	if (REGION_REALM_KINDS.has(first) && segments.length === 4) {
		const name = decodeSegment(segments[3]);
		items.push({ name: SEGMENT_LABELS[first], url: `${SITE_ORIGIN}/${first}` });
		items.push({
			// Character names are capitalised in game; guild slugs read as words.
			name: first === 'character' ? titleCase(name) : titleCase(name.replace(/-/g, ' ')),
			url: `${SITE_ORIGIN}/${segments.join('/')}`
		});
		return items;
	}

	segments.forEach((segment, index) => {
		const path = `/${segments.slice(0, index + 1).join('/')}`;
		if (path in PARENT_FOR_PATH) {
			const parent = PARENT_FOR_PATH[path];
			if (parent) items.push(parent);
			return;
		}
		// Boss guides have their own menu entry, apart from the log visualizer at /raid.
		if (path === '/raid' && segments[1] === 'boss') return;
		// A team's share code means nothing to a reader.
		const name = first === 't' && index === 1 ? 'Saved team' : labelForSegment(segment);
		items.push({ name, url: `${SITE_ORIGIN}${path}` });
	});
	return items;
}

export function websiteJsonLd(): Record<string, unknown> {
	return {
		'@context': 'https://schema.org',
		'@type': 'WebSite',
		name: SITE_NAME,
		url: SITE_ORIGIN
	};
}

export function organizationJsonLd(): Record<string, unknown> {
	return {
		'@context': 'https://schema.org',
		'@type': 'Organization',
		name: SITE_NAME,
		url: SITE_ORIGIN,
		description: SITE_DESCRIPTION,
		logo: {
			'@type': 'ImageObject',
			url: SITE_LOGO
		},
		sameAs: SITE_PROFILES
	};
}

/** A guide as an article, with the date its content last changed (YYYY-MM-DD). */
export function articleJsonLd(article: {
	headline: string;
	description: string;
	url: string;
	dateModified: string;
}): Record<string, unknown> {
	const site = { '@type': 'Organization', name: SITE_NAME, url: SITE_ORIGIN };
	return {
		'@context': 'https://schema.org',
		'@type': 'Article',
		headline: article.headline,
		description: article.description,
		image: SITE_LOGO,
		dateModified: article.dateModified,
		mainEntityOfPage: article.url,
		author: site,
		publisher: { ...site, logo: { '@type': 'ImageObject', url: SITE_LOGO } }
	};
}

export function webPageJsonLd(
	title: string,
	description: string,
	url: string
): Record<string, unknown> {
	return {
		'@context': 'https://schema.org',
		'@type': 'WebPage',
		name: title,
		description,
		url,
		isPartOf: { '@type': 'WebSite', name: SITE_NAME, url: SITE_ORIGIN }
	};
}

export function breadcrumbListJsonLd(pathname: string): Record<string, unknown> | null {
	const items = breadcrumbItems(pathname);
	if (items.length === 0) return null;
	return {
		'@context': 'https://schema.org',
		'@type': 'BreadcrumbList',
		itemListElement: items.map((item, index) => ({
			'@type': 'ListItem',
			position: index + 1,
			name: item.name,
			item: item.url
		}))
	};
}

export function faqPageJsonLd(
	faqs: { question: string; answer: string }[]
): Record<string, unknown> | null {
	if (faqs.length === 0) return null;
	return {
		'@context': 'https://schema.org',
		'@type': 'FAQPage',
		mainEntity: faqs.map((faq) => ({
			'@type': 'Question',
			name: faq.question,
			acceptedAnswer: {
				'@type': 'Answer',
				text: faq.answer
			}
		}))
	};
}

export function howToJsonLd(
	name: string,
	steps: { name: string; text: string }[]
): Record<string, unknown> | null {
	if (steps.length === 0) return null;
	return {
		'@context': 'https://schema.org',
		'@type': 'HowTo',
		name,
		step: steps.map((step, index) => ({
			'@type': 'HowToStep',
			position: index + 1,
			name: step.name,
			text: step.text
		}))
	};
}
