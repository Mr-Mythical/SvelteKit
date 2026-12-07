/**
 * The Mythic+ week: this week's affixes, when each region resets, the
 * season's dates (Raider.IO), how many upgrades a key earned, and a
 * character's keys this week with their Great Vault slots. Pure helpers.
 */
import { weekStartFor } from './goalPlan';
import { WEEK_MS, type TitleRegion } from './titleCutoff';

type Obj = Record<string, unknown>;

function obj(value: unknown): Obj | null {
	return value && typeof value === 'object' && !Array.isArray(value) ? (value as Obj) : null;
}

function list(value: unknown): unknown[] {
	return Array.isArray(value) ? value : [];
}

function num(value: unknown): number | null {
	return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function str(value: unknown): string | null {
	return typeof value === 'string' && value.trim() ? value.trim() : null;
}

/** Only links and images on these hosts are passed on to pages. */
function httpsUrl(value: unknown, hosts: string[]): string | null {
	const raw = str(value);
	if (!raw) return null;
	try {
		const url = new URL(raw);
		return url.protocol === 'https:' && hosts.includes(url.hostname) ? url.toString() : null;
	} catch {
		return null;
	}
}

export interface WeekAffix {
	id: number;
	name: string;
	description: string;
	iconUrl: string | null;
	wowheadUrl: string | null;
}

export interface WeekAffixes {
	region: string;
	affixes: WeekAffix[];
}

/** `/api/v1/mythic-plus/affixes` → this week's affixes; null when there are none. */
export function parseAffixes(json: unknown, region: string): WeekAffixes | null {
	const affixes = list(obj(json)?.affix_details).flatMap((raw) => {
		const affix = obj(raw);
		const id = num(affix?.id);
		const name = str(affix?.name);
		if (id === null || !name) return [];
		return [
			{
				id,
				name,
				description: str(affix?.description) ?? '',
				iconUrl: httpsUrl(affix?.icon_url, ['cdn.raiderio.net']),
				wowheadUrl: httpsUrl(affix?.wowhead_url, ['wowhead.com', 'www.wowhead.com'])
			}
		];
	});
	return affixes.length ? { region, affixes } : null;
}

export interface SeasonInfo {
	slug: string;
	name: string;
	/** ISO start per region. */
	starts: Record<string, string>;
	/** ISO end per region, including Raider.IO's placeholders. */
	ends: Record<string, string>;
}

function dates(value: unknown): Record<string, string> {
	const out: Record<string, string> = {};
	for (const [region, raw] of Object.entries(obj(value) ?? {})) {
		const time = Date.parse(String(raw ?? ''));
		if (Number.isFinite(time)) out[region] = new Date(time).toISOString();
	}
	return out;
}

/** `/api/v1/mythic-plus/static-data` → the season with this slug; null when it isn't listed. */
export function parseSeasonInfo(json: unknown, slug: string): SeasonInfo | null {
	const season = list(obj(json)?.seasons)
		.map(obj)
		.find((s) => s?.slug === slug);
	if (!season) return null;
	return {
		slug,
		name: str(season.name) ?? slug,
		starts: dates(season.starts),
		ends: dates(season.ends)
	};
}

/** Raider.IO lists an unannounced season end as a date years away. */
const MAX_ANNOUNCED_END_MS = 365 * 24 * 60 * 60 * 1000;

/** The announced end of the season in a region, or null while it isn't known. */
export function seasonEndFor(info: SeasonInfo | null, region: string, now: Date): Date | null {
	const raw = info?.ends[region];
	if (!raw) return null;
	const end = new Date(raw);
	const ahead = end.getTime() - now.getTime();
	return ahead > 0 && ahead <= MAX_ANNOUNCED_END_MS ? end : null;
}

export const RESET_REGIONS = ['us', 'eu', 'kr', 'tw'] as const;

/** Countries outside Europe and Africa whose players mostly use the EU realms. */
const EU_ELSEWHERE = new Set([
	'AE',
	'AM',
	'AZ',
	'BH',
	'CY',
	'GE',
	'IL',
	'IQ',
	'JO',
	'KW',
	'KZ',
	'LB',
	'OM',
	'PS',
	'QA',
	'SA',
	'TR'
]);

/**
 * The region a visitor most likely plays in, from the country and continent
 * Cloudflare gives for their IP. The Americas, Oceania and the rest of Asia
 * play on the US realms.
 */
export function regionForVisitor(country?: string | null, continent?: string | null): TitleRegion {
	const code = country?.toUpperCase() ?? '';
	if (code === 'KR') return 'kr';
	if (code === 'TW' || code === 'HK' || code === 'MO') return 'tw';
	const area = continent?.toUpperCase();
	if (area === 'EU' || area === 'AF' || EU_ELSEWHERE.has(code)) return 'eu';
	return 'us';
}

/** Next weekly reset in a region. */
export function nextResetFor(region: string, now: Date): Date {
	return new Date(weekStartFor(region, now).getTime() + WEEK_MS);
}

/** Time left until a moment: "2d 4h", "4h 12m", "12m". */
export function countdownText(ms: number): string {
	if (ms <= 0) return 'now';
	const minutes = Math.ceil(ms / 60_000);
	const days = Math.floor(minutes / 1440);
	const hours = Math.floor((minutes % 1440) / 60);
	const mins = minutes % 60;
	if (days > 0) return `${days}d ${hours}h`;
	if (hours > 0) return `${hours}h ${mins}m`;
	return `${mins}m`;
}

/** A key's time as minutes and seconds: 1_302_000 → "21:42". */
export function clockTime(ms: number): string {
	const seconds = Math.round(ms / 1000);
	return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

/** Timed upgrades for a key: +3 within 60% of the timer, +2 within 80%, +1 in time. */
export function keystoneUpgrades(durationMs: number, timerMs: number): number {
	if (timerMs <= 0) return 0;
	if (durationMs <= timerMs * 0.6) return 3;
	if (durationMs <= timerMs * 0.8) return 2;
	return durationMs <= timerMs ? 1 : 0;
}

export interface WeekRun {
	dungeon: string;
	shortName: string;
	level: number;
	/** 0 = over time, 1 to 3 = timed. */
	upgrades: number;
	/** ISO. */
	completedAt: string;
}

/** Great Vault Mythic+ row: a slot at 1, 4 and 8 keys in the week. */
export const VAULT_THRESHOLDS = [1, 4, 8] as const;
/** Raider.IO lists at most this many of a character's keys for the week. */
export const WEEK_RUNS_LISTED = 10;

export interface WeekProgress {
	/** Keys finished this week (timed or not). */
	keys: number;
	/** True when Raider.IO's list was full, so there may be more. */
	more: boolean;
	/** Highest key this week. */
	best: number | null;
	/** Great Vault slots unlocked, 0 to 3. */
	vaultSlots: number;
	/** Key level each unlocked slot is based on: the 1st, 4th and 8th highest key. */
	vaultLevels: number[];
}

/**
 * Keys a character finished since this week's reset. Runs from before the
 * reset are dropped, so a copy stored last week shows an empty week.
 */
export function weekProgress(runs: WeekRun[], weekStart: Date): WeekProgress {
	const since = weekStart.getTime();
	const thisWeek = runs.filter((run) => Date.parse(run.completedAt) >= since);
	const levels = thisWeek.map((run) => run.level).sort((a, b) => b - a);
	const vaultLevels = VAULT_THRESHOLDS.filter((n) => levels.length >= n).map((n) => levels[n - 1]);
	return {
		keys: levels.length,
		more: runs.length >= WEEK_RUNS_LISTED && thisWeek.length === runs.length,
		best: levels[0] ?? null,
		vaultSlots: vaultLevels.length,
		vaultLevels
	};
}
