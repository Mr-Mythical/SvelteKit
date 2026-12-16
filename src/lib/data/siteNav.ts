/**
 * Site navigation. The header groups, the phone menu, the footer, the error
 * page and the breadcrumbs in search results ($lib/seo) take their names from
 * here, so one page has one name.
 */
export interface NavLink {
	href: string;
	label: string;
	/** One line under the label in the header dropdowns. */
	description?: string;
}

export interface NavGroup {
	label: string;
	links: NavLink[];
}

export const SCORE_CALCULATOR: NavLink = {
	href: '/rating-calculator',
	label: 'Score calculator',
	description: 'The keys that reach your target score'
};
export const TEAM_PLANNER: NavLink = {
	href: '/team',
	label: 'Team planner',
	description: 'The keys that lift your whole group'
};
export const THIS_WEEK: NavLink = {
	href: '/week',
	label: 'This week',
	description: 'Affixes, the title cutoff and the highest keys'
};
export const GRADIENT_GRINDER: NavLink = {
	href: '/gradient',
	label: 'Gradient Grinder',
	description: "One gradient from all your alts' scores"
};
export const LOG_VISUALIZER: NavLink = {
	href: '/raid',
	label: 'Log visualizer',
	description: 'Damage and healing from a Warcraft Logs report'
};
export const BOSS_GUIDES: NavLink = {
	href: '/raid/boss',
	label: 'Boss guides',
	description: 'Quick guides, damage profiles and death hotspots'
};
export const GEARING: NavLink = { href: '/gearing', label: 'Gearing' };
export const ADDONS_PAGE: NavLink = { href: '/addons', label: 'Addons' };
export const CHARACTER_LOOKUP: NavLink = { href: '/character', label: 'Character lookup' };
export const GUILD_LOOKUP: NavLink = { href: '/guild', label: 'Guild lookup' };

export const NAV_GROUPS: NavGroup[] = [
	{ label: 'Mythic+', links: [SCORE_CALCULATOR, TEAM_PLANNER, THIS_WEEK, GRADIENT_GRINDER] },
	{ label: 'Raid', links: [LOG_VISUALIZER, BOSS_GUIDES] }
];

/** Header entries without a dropdown. */
export const NAV_LINKS: NavLink[] = [GEARING, ADDONS_PAGE];

/** True when `pathname` is the page `href` names, or one of its own pages. */
export function isNavActive(href: string, pathname: string): boolean {
	// Log pages are /raid/logs=<code>; boss guides have their own entry.
	if (href === '/raid') return pathname === '/raid' || pathname.startsWith('/raid/logs');
	// Saved teams (/t/<code>) are team planner pages.
	if (href === '/team') return pathname === '/team' || pathname.startsWith('/t/');
	return pathname === href || pathname.startsWith(href + '/');
}
