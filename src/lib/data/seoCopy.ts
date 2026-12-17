/**
 * Shared titles and descriptions for pages, sitemap, and RSS. Keep titles ≤60
 * and descriptions between 110 and 160: search results cut longer ones, and
 * site audits report shorter ones as too thin.
 */

export const TITLE_MAX = 60;
export const DESCRIPTION_MIN = 110;
export const DESCRIPTION_MAX = 160;

/**
 * `base`, then the first of `extras` (given longest first) that still fits in
 * a description, when `base` alone is too short.
 */
export function extendDescription(base: string, extras: string[]): string {
	if (base.length >= DESCRIPTION_MIN) return base;
	for (const extra of extras) {
		const longer = `${base} ${extra}`;
		if (longer.length <= DESCRIPTION_MAX) return longer;
	}
	return base;
}

export const PAGE_SEO = {
	home: {
		title: 'Mr. Mythical | Mythic+ & Raid Tools',
		description:
			'Look up any WoW character or guild, plan Mythic+ keys for you or your group, see what to farm, and read raid logs. Free tools and addons.'
	},
	calculator: {
		title: 'Mythic+ Score Calculator | Mr. Mythical',
		description:
			'Set a target Mythic+ rating and see the keystones that get you there. Import a character, plan keys for your group, and share the plan.'
	},
	team: {
		title: 'Mythic+ Team Planner | Mr. Mythical',
		description:
			'Add up to five characters and see which dungeons give your group the most Mythic+ score at a key level. Share the plan by link.'
	},
	week: {
		title: 'Mythic+ This Week: Affixes and Title Cutoff | Mr. Mythical',
		description:
			"This week's Mythic+ affixes, reset times for every region, the season title cutoff with its trend and projection, and the highest keys timed this week."
	},
	gradient: {
		title: 'Gradient Grinder: Mythic+ Alt Challenge | Mr. Mythical',
		description:
			"Build a gradient from your characters' Mythic+ scores: every alt lights a stretch of Raider.IO's score colours. See what to push next and the top 100 gradients."
	},
	character: {
		title: 'WoW Character Lookup: Mythic+ and Gear | Mr. Mythical',
		description:
			'Look up any World of Warcraft character: Mythic+ score, the next keys to run, the biggest gear upgrade to farm, and missing enchants or gems.'
	},
	guild: {
		title: 'WoW Guild Mythic+ Leaderboard | Mr. Mythical',
		description:
			"Look up any World of Warcraft guild: a Mythic+ leaderboard for every max-level member, with best timed keys and this week's biggest gains."
	},
	support: {
		title: 'Support Mr. Mythical | Go Ad-Free',
		description:
			'Every Mr. Mythical tool is free. Support the site on Patreon, connect your Patreon account here, and browse every page without ads.'
	},
	// Names the current season (Midnight Season 2). Update it each season: this
	// is rendered on the server before the season loot JSON loads, so it cannot
	// come from seasonLoot.season like the /gearing page copy does.
	gearing: {
		title: 'Gearing: Farm Priority | Mr. Mythical',
		description:
			'Load your Battle.net gear and rank Midnight Season 2 dungeon and raid loot by DPS gain, in your browser in seconds. A fast estimate, not a full sim.'
	},
	addons: {
		title: 'WoW Addons for Mythic+ & Gearing | Mr. Mythical',
		description:
			"Free WoW addons: Mythic+ keystone tooltips, in-game /mrdps gearing, your alts' score gradient, Raider.IO leaderboards on keystones, and group gear checks."
	},
	raid: {
		title: 'Raid Log Visualizer | Mr. Mythical',
		description:
			'Paste a Warcraft Logs report for per-second damage and healing. Browse public Mythic logs and boss damage profiles.'
	},
	raidBoss: {
		// The page lists every Midnight raid, so the copy names none of them.
		title: 'Raid Boss Guides | Mr. Mythical',
		description:
			'Heroic and Mythic raid boss guides for every Midnight raid, with phase walkthroughs, damage curves and death timing from public Warcraft Logs reports.'
	},
	raidLog: {
		title: 'Raid Log | Mr. Mythical',
		description:
			'Per-second raid damage and healing from a Warcraft Logs report, fight by fight, with ability overlays on the chart.'
	},
	about: {
		title: 'About Mr. Mythical | Mythic+ & Raid Tools',
		description:
			'Who builds Mr. Mythical: Mythic+ score and team planning, character and guild lookups, Gradient Grinder, farm priority, raid logs, boss guides and WoW addons.'
	},
	privacy: {
		title: 'Privacy Policy | Mr. Mythical',
		description:
			'Privacy policy for mrmythical.com: what data the site collects, how it is used and stored, and how cookies are used for advertising.'
	},
	cookie: {
		title: 'Cookie Policy | Mr. Mythical',
		description:
			'Cookie policy for mrmythical.com: which cookies the site uses, and how Google AdSense uses cookies for the advertising shown on it.'
	},
	profile: {
		title: 'Your profile | Mr. Mythical',
		description: 'Your WoW characters, saved Mythic+ teams and guilds in one place.'
	},
	notFound: {
		title: 'Page not found | Mr. Mythical',
		description: 'That page is missing. Open a Mr. Mythical tool from the home page.'
	},
	error: {
		title: 'Something went wrong | Mr. Mythical',
		description: 'That page failed to load. Try again or open a tool from the home page.'
	}
} as const;

export const SCORE_LANDINGS = [1500, 2000, 2500, 3000, 3400] as const;

export function scoreLandingSeo(score: number): { title: string; description: string } {
	return {
		title: `${score} Mythic+ Rating | Mr. Mythical`,
		// No article before the score: "a 800" and "an 800" are both wrong for some scores.
		description: `See which keystone levels reach a Mythic+ rating of ${score} in every dungeon. Import your character to see what is left, and share the plan.`
	};
}

export type BossSeoDifficulty = 'heroic' | 'mythic';

export function bossSeoTitle(name: string, difficulty: BossSeoDifficulty = 'mythic'): string {
	const label = difficulty === 'heroic' ? 'Heroic' : 'Mythic';
	return `${label} ${name} | Mr. Mythical`;
}

export function bossSeoDescription(
	name: string,
	teaser?: string,
	difficulty: BossSeoDifficulty = 'mythic'
): string {
	const label = difficulty === 'heroic' ? 'Heroic' : 'Mythic';
	if (teaser) {
		const withTeaser = `${label} ${name} guide: ${teaser}`;
		if (withTeaser.length <= DESCRIPTION_MAX) {
			return extendDescription(withTeaser, [
				'With damage and death timing from public logs.',
				'With damage curves from logs.'
			]);
		}
	}
	return `${label} ${name} guide for World of Warcraft: Midnight, with damage and death timing from public Warcraft Logs reports.`;
}

/** A character page's title: the brand goes when the name and realm leave no room for it. */
export function characterSeoTitle(name: string, realm: string, region: string): string {
	const title = `${name} (${realm} ${region.toUpperCase()}) Mythic+ Score`;
	const branded = `${title} | Mr. Mythical`;
	return branded.length <= TITLE_MAX ? branded : title;
}

/** A character page's description, from what the page shows. */
export function characterSeoDescription(c: {
	name: string;
	/** "Holy Paladin" */
	spec: string;
	realm: string;
	region: string;
	/** Mythic+ score; null for a character without Mythic+ runs this season. */
	score: number | null;
	/** The first step of the plan, when there is one. */
	next?: { dungeon: string; level: number; gain: number } | null;
}): string {
	const who = `${c.name}, ${c.spec} on ${c.realm} (${c.region.toUpperCase()})`;
	if (c.score === null) {
		// A long name, spec and realm leave less room, so the list of what the
		// page shows gets shorter until it fits.
		const tails = [
			': Mythic+ plan, gear upgrades to farm, missing enchants and gems, and raid progress on one page.',
			': Mythic+ plan, gear to farm, missing enchants and raid progress.',
			': Mythic+ plan, gear to farm and raid progress.'
		];
		return (
			tails.map((tail) => `${who}${tail}`).find((text) => text.length <= DESCRIPTION_MAX) ??
			`${who}${tails[tails.length - 1]}`
		);
	}
	const next = c.next
		? ` Next: ${c.next.dungeon} +${c.next.level} for +${c.next.gain.toFixed(0)} score.`
		: '';
	return extendDescription(`${who}: ${c.score.toFixed(0)} Mythic+ score.${next}`, [
		'Plus the best gear upgrade to farm, missing enchants and raid progress.',
		'Plus the best gear upgrade to farm and raid progress.',
		'Plus gear to farm and raid progress.'
	]);
}

/** /character/top and its later pages. */
export function topCharactersSeo(
	page: number,
	range: { from: number; to: number }
): { title: string; description: string } {
	return {
		title:
			page <= 1
				? 'Top Mythic+ Characters by Score | Mr. Mythical'
				: `Top Mythic+ Characters, Ranks ${range.from}-${range.to} | Mr. Mythical`,
		description: `The highest Mythic+ scores Mr. Mythical has collected across US, EU, KR and TW, ranks ${range.from} to ${range.to}. Open a character for its keys, gear and raid progress.`
	};
}

/** /guild/all and its later pages. */
export function allGuildsSeo(
	page: number = 1,
	pages: number = 1
): { title: string; description: string } {
	return {
		title:
			page <= 1
				? 'Browse WoW Guild Mythic+ Leaderboards | Mr. Mythical'
				: `WoW Guild Mythic+ Leaderboards, Page ${page} | Mr. Mythical`,
		description:
			page <= 1
				? "Guilds with a Mythic+ leaderboard on Mr. Mythical, most recently viewed first. Open one for every max-level member's score and this week's gains."
				: `Guilds with a Mythic+ leaderboard on Mr. Mythical, most recently viewed first (page ${page} of ${pages}). Open one for every max-level member's score and weekly gains.`
	};
}

/** Title and description of a character page opened with a gradient link (`?gradient`). */
export function characterGradientSeo(c: {
	name: string;
	realm: string;
	region: string;
	/** Characters on the account with a score. */
	characters: number;
}): { title: string; description: string } {
	const lighting =
		c.characters <= 1
			? 'one character lights'
			: `${c.characters} characters on ${c.name}'s account light`;
	// Like characterSeoTitle: the brand goes first, then the realm, when the
	// name and realm leave no room for them.
	const withRealm = `${c.name}'s Mythic+ gradient (${c.realm} ${c.region.toUpperCase()})`;
	const title =
		[`${withRealm} | Mr. Mythical`, withRealm].find((text) => text.length <= TITLE_MAX) ??
		`${c.name}'s Mythic+ gradient`;
	return {
		title,
		description: `The gradient ${lighting} on Raider.IO's score colours. See it, then build your own with Gradient Grinder.`
	};
}
