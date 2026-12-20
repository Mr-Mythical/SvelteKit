/**
 * Shared shape + validation for anonymous usage events.
 *
 * Events are counted per day, per page path and per label. Nothing that
 * identifies a visitor is read or stored: no id, cookie, IP or user agent.
 * (The browser still sends its cookies, address and user agent with the
 * request, as with any request; /api/usage ignores them.)
 */

export const USAGE_EVENTS = [
	'pageview',
	/** Click on a link that leaves the site; label is the destination host. */
	'outbound',
	/** Click on a sign-in button; label is where the button sits. */
	'sign_in_click',
	/** Server-side: a Battle.net sign-in completed. */
	'sign_in',
	/** Server-side: a new account was created. */
	'sign_up',
	'character_import',
	'share_link',
	/** A score goal was saved on the calculator; label is `tracker` or `after_import`. */
	'goal_saved',
	'goal_removed',
	/** Server-side: a Discord slash command ran; label is the command name. */
	'discord_command',
	/** Server-side: a Discord account was linked to a site account. */
	'discord_link',
	/** Server-side: a weekly reset message was delivered by DM. */
	'discord_reminder',
	/** Click on "Connect Patreon". */
	'patreon_connect_click',
	/** Server-side: a Patreon account was connected; label is `supporter` or `not_supporter`. */
	'patreon_linked',
	/** A team plan was loaded; label is the number of members. */
	'team_plan',
	/** A team was saved under a short link; label is `new` or `copy`. */
	'team_saved',
	/** A site search result was opened; label is `<type>:<where>`, e.g. `character:header`. */
	'site_search',
	/** A player made their profile public or private; label is `public` or `private`. */
	'profile_visibility',
	/** Click on a tagged link to another part of the site; label is the destination, e.g. `gearing`. */
	'next_step',
	/** A visit that came in through a tagged link (`?src=addon`); label is the source. */
	'arrival'
] as const;

export type UsageEventName = (typeof USAGE_EVENTS)[number];

/**
 * The events the browser sends. The rest (sign_in, sign_up, discord_*,
 * patreon_linked) are recorded by server code when the thing itself happens,
 * so /api/usage refuses a batch that names one: anyone could otherwise
 * inflate those counters with a hand-made request.
 */
export const CLIENT_USAGE_EVENTS = [
	'pageview',
	'outbound',
	'sign_in_click',
	'character_import',
	'share_link',
	'goal_saved',
	'goal_removed',
	'patreon_connect_click',
	'team_plan',
	'team_saved',
	'site_search',
	'profile_visibility',
	'next_step',
	'arrival'
] as const satisfies readonly UsageEventName[];

export type ClientUsageEventName = (typeof CLIENT_USAGE_EVENTS)[number];

export interface UsageEvent {
	event: UsageEventName;
	path: string;
	label: string;
}

/** The link parameter that says where a visit came from: `?src=addon`. */
export const ARRIVAL_PARAM = 'src';
/**
 * The sources counted: `addon` is a link copied in a Mr. Mythical addon,
 * `grinder` one copied in Gradient Grinder. Anything else is not counted.
 */
export const ARRIVAL_SOURCES = ['addon', 'grinder'] as const;
export type ArrivalSource = (typeof ARRIVAL_SOURCES)[number];

function searchParts(search: string): string[] {
	return search.replace(/^\?/, '').split('&').filter(Boolean);
}

/** The source a tagged address names (`?src=addon`), or null when it names none that is counted. */
export function arrivalSource(search: string): ArrivalSource | null {
	for (const part of searchParts(search)) {
		const [name, value = ''] = part.split('=');
		if (name !== ARRIVAL_PARAM) continue;
		const source = value.toLowerCase();
		return (ARRIVAL_SOURCES as readonly string[]).includes(source)
			? (source as ArrivalSource)
			: null;
	}
	return null;
}

/**
 * The same query string without the source tag, every other parameter left
 * exactly as written (`?gradient&src=addon` gives `?gradient`). Empty when
 * nothing else is left.
 */
export function withoutArrivalParam(search: string): string {
	const kept = searchParts(search).filter((part) => part.split('=')[0] !== ARRIVAL_PARAM);
	return kept.length > 0 ? `?${kept.join('&')}` : '';
}

export const MAX_EVENTS_PER_BATCH = 30;
const MAX_PATH_LEN = 120;
const MAX_LABEL_LEN = 64;
const CLIENT_EVENT_SET: ReadonlySet<string> = new Set(CLIENT_USAGE_EVENTS);

/**
 * Reduce a pathname to a stable, low-cardinality key: no query string, and
 * report codes, characters, guilds and saved teams collapsed so they don't
 * each get their own row. Anything under /profile/ is collapsed too: player
 * profiles used to live there under a BattleTag, and an old link that is
 * still followed must not put one in the counters.
 */
export function normalizePath(raw: string): string {
	let path = raw.split(/[?#]/)[0] || '/';
	if (!path.startsWith('/')) path = '/' + path;
	path = path.replace(/^\/raid\/logs=[^/]+/, '/raid/logs');
	// One row per kind of page, not per character, guild or saved team.
	path = path.replace(/^\/(character|guild)\/[^/]+\/[^/]+\/[^/]+(\/.*)?$/, '/$1/page');
	path = path.replace(/^\/t\/[^/]+$/, '/t/team');
	path = path.replace(/^\/profile\/.+$/, '/profile/page');
	if (path.length > 1) path = path.replace(/\/+$/, '');
	return path.slice(0, MAX_PATH_LEN) || '/';
}

export function normalizeLabel(raw: unknown): string {
	if (typeof raw !== 'string') return '';
	return raw
		.toLowerCase()
		.replace(/[^a-z0-9._\-/]/g, '')
		.slice(0, MAX_LABEL_LEN);
}

/**
 * Validate a POST body of `{ events: [...] }` from the browser. Returns null
 * when malformed or when it names an event only the server records.
 */
export function parseUsageBatch(body: unknown): UsageEvent[] | null {
	if (!body || typeof body !== 'object') return null;
	const { events } = body as Record<string, unknown>;
	if (!Array.isArray(events) || events.length === 0 || events.length > MAX_EVENTS_PER_BATCH) {
		return null;
	}

	const parsed: UsageEvent[] = [];
	for (const item of events) {
		if (!item || typeof item !== 'object') return null;
		const { event, path, label } = item as Record<string, unknown>;
		if (typeof event !== 'string' || !CLIENT_EVENT_SET.has(event)) return null;
		if (typeof path !== 'string' || path.length === 0 || path.length > 512) return null;
		parsed.push({
			event: event as ClientUsageEventName,
			path: normalizePath(path),
			label: normalizeLabel(label)
		});
	}
	return parsed;
}

/** Merge duplicate (event, path, label) rows so one upsert can't hit a key twice. */
export function aggregateEvents(events: UsageEvent[]): (UsageEvent & { count: number })[] {
	const byKey = new Map<string, UsageEvent & { count: number }>();
	for (const e of events) {
		const key = `${e.event}\u0000${e.path}\u0000${e.label}`;
		const existing = byKey.get(key);
		if (existing) existing.count += 1;
		else byKey.set(key, { ...e, count: 1 });
	}
	return Array.from(byKey.values());
}
