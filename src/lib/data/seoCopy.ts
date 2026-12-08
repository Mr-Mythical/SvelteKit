/** Shared titles and descriptions for pages, sitemap, and RSS. Keep titles ≤60 and descriptions ≤160. */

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
			"Build a gradient from your characters' Mythic+ scores: every alt lights a stretch of Raider.IO's score colours. See your score and what to push next."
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
			'Every Mr. Mythical tool is free. Support the site on Patreon, connect your account, and browse without ads.'
	},
	gearing: {
		title: 'Farm Priority | Mr. Mythical',
		description:
			'Load Battle.net gear and rank Midnight Season 2 dungeon and raid loot immediately. Typical farm scans finish at once. Not a full sim.'
	},
	addons: {
		title: 'WoW Addons for Mythic+ & Gearing | Mr. Mythical',
		description:
			'Free WoW addons for Mythic+ tooltips, in-game /mrdps gearing, Raider.IO leaderboards, and gear checks on CurseForge and Wago.'
	},
	raid: {
		title: 'Raid Log Visualizer | Mr. Mythical',
		description:
			'Paste a Warcraft Logs report for per-second damage and healing. Browse public Mythic logs and boss damage profiles.'
	},
	raidBoss: {
		title: 'Venomous Abyss Boss Guides | Mr. Mythical',
		description:
			"Heroic and Mythic Venomous Abyss guides plus damage curves, including the live Ula'tek walkthrough."
	},
	raidLog: {
		title: 'Raid Log | Mr. Mythical',
		description: 'Per-second damage and healing from a Warcraft Logs report, with ability overlays.'
	},
	about: {
		title: 'About Mr. Mythical | Mythic+ & Raid Tools',
		description:
			'Who builds Mr. Mythical: Mythic+ calculator, Battle.net farm priority, raid logs, boss profiles, and WoW addons.'
	},
	privacy: {
		title: 'Privacy Policy | Mr. Mythical',
		description: 'How Mr. Mythical handles data and uses cookies for advertising.'
	},
	cookie: {
		title: 'Cookie Policy | Mr. Mythical',
		description: 'How mrmythical.com uses cookies for Google AdSense advertising.'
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
		description: `See the keystones for a ${score} Mythic+ rating. Import a character and share the plan.`
	};
}

/**
 * A Gradient Grinder link that carries scores (`/gradient?scores=3250,2900`),
 * for previews of the link. `points` is its gradient score, like "41.3".
 */
export function gradientLinkSeo(
	points: string,
	scores: readonly number[]
): { title: string; description: string } {
	const whole = (score: number) => Math.round(score).toLocaleString('en-US');
	const lowest = whole(Math.min(...scores));
	const highest = whole(Math.max(...scores));
	const who =
		scores.length === 1
			? `One character with a Mythic+ score of ${highest} makes`
			: lowest === highest
				? `${scores.length} characters with a Mythic+ score of ${highest} make`
				: `${scores.length} characters with Mythic+ scores from ${lowest} to ${highest} make`;
	return {
		title: `Gradient Grinder: ${points} of 100 | Mr. Mythical`,
		description: `${who} a gradient worth ${points} of 100 on Raider.IO's score colours. See it and build your own.`
	};
}

/**
 * A player's profile (/profile/<BattleTag>), for the tab and for previews of
 * its link. `gradient` is the gradient score, like "41.3"; null without one.
 */
export function profileSeo(profile: {
	battletag: string;
	characters: number;
	highest: number | null;
	gradient: string | null;
}): { title: string; description: string } {
	const facts = [
		`${profile.characters} max-level ${profile.characters === 1 ? 'character' : 'characters'}`
	];
	if (profile.highest) {
		facts.push(`highest score ${Math.round(profile.highest).toLocaleString('en-US')}`);
	}
	if (profile.gradient) facts.push(`gradient ${profile.gradient} of 100`);
	return {
		title: `${profile.battletag} Mythic+ profile | Mr. Mythical`,
		description: `Mythic+ profile of ${profile.battletag}: ${facts.join(', ')}.`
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
		if (withTeaser.length <= 160) return withTeaser;
	}
	return `${label} ${name} guide plus damage and death timing from public logs.`;
}
