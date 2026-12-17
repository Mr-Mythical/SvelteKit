/**
 * Saved teams: a named group of up to five characters with its own short
 * link (`/t/<code>`), so the same group keeps one link all season.
 *
 * Pure helpers shared by the pages, the API and the Discord bot.
 */
import { MAX_TEAM_SIZE, memberKey, parseMemberKey } from './teamPlan';
import { KEYSTONE_SCORING } from './keystoneCalculations';

/** Saved teams per account. */
export const MAX_SAVED_TEAMS = 20;
export const TEAM_NAME_MAX = 40;
/** No 0/o, 1/l/i: codes are read aloud and typed into Discord. */
const CODE_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';
export const CODE_LENGTH = 6;
const CODE_PATTERN = new RegExp(`^[${CODE_ALPHABET}]{${CODE_LENGTH}}$`);
/**
 * Characters that show as nothing or change how the rest of the line is laid
 * out: control characters, the soft hyphen, zero-width spaces, word joiners,
 * the byte-order mark and the bidi marks, embeddings, overrides and isolates.
 * A name of only these would look blank, and a right-to-left override would
 * flip the text after it wherever the name is shown. The zero-width joiner and
 * non-joiner (U+200C, U+200D) stay: emoji sequences and Persian and Indic
 * scripts need them.
 */
const INVISIBLE_CHARS =
	// eslint-disable-next-line no-control-regex
	/[\u0000-\u001f\u007f-\u009f\u00ad\u061c\u180e\u200b\u200e\u200f\u202a-\u202e\u2060-\u2064\u2066-\u2069\ufeff]/g;

export interface SavedTeam {
	code: string;
	userId: string;
	name: string;
	/** Member keys, `region:realm:name`. */
	members: string[];
	/** A level the owner picked, or null to use the suggested level each time. */
	level: number | null;
	createdAt: Date;
	updatedAt: Date;
}

/** What pages and the API show of a team: no owner id. */
export interface SavedTeamSummary {
	code: string;
	name: string;
	members: string[];
	level: number | null;
	/** Short link path, `/t/<code>`. */
	path: string;
}

export function teamPath(code: string): string {
	return `/t/${code}`;
}

export function teamSummary(team: SavedTeam): SavedTeamSummary {
	return {
		code: team.code,
		name: team.name,
		members: team.members,
		level: team.level,
		path: teamPath(team.code)
	};
}

export function isTeamCode(value: string): boolean {
	return CODE_PATTERN.test(value);
}

export function randomTeamCode(): string {
	const bytes = crypto.getRandomValues(new Uint8Array(CODE_LENGTH));
	// 256 is not a multiple of 31; the slight bias does not matter for links.
	return Array.from(bytes, (b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join('');
}

/** The code in a team code or a link to one (`https://mrmythical.com/t/x7k2mq`). */
export function parseTeamCode(input: string): string | null {
	const value = input.trim().toLowerCase();
	const fromLink = value.match(/\/t\/([a-z0-9]+)\/?(?:[?#].*)?$/);
	const code = fromLink ? fromLink[1] : value;
	return isTeamCode(code) ? code : null;
}

/**
 * Trimmed name without invisible characters or angle brackets, or null when
 * empty or too long. Every page escapes the name when it shows it; dropping
 * `<` and `>` as well means a name can never carry a tag into a page, a
 * share image or a Discord post that forgets to.
 */
export function cleanTeamName(value: unknown): string | null {
	if (typeof value !== 'string') return null;
	const name = value.replace(INVISIBLE_CHARS, '').replace(/[<>]/g, '').replace(/\s+/g, ' ').trim();
	return name.length >= 1 && name.length <= TEAM_NAME_MAX ? name : null;
}

/** Canonical, de-duplicated member keys; null when any is invalid or there are none or too many. */
export function cleanMembers(value: unknown): string[] | null {
	// A list far longer than a team is refused before any key is parsed. Some
	// room is left for the same member written twice in different case.
	if (!Array.isArray(value) || value.length === 0 || value.length > MAX_TEAM_SIZE * 4) return null;
	const keys: string[] = [];
	const seen = new Set<string>();
	for (const raw of value) {
		const parsed = typeof raw === 'string' ? parseMemberKey(raw) : null;
		if (!parsed) return null;
		const key = memberKey(parsed);
		if (seen.has(key)) continue;
		seen.add(key);
		keys.push(key);
		if (keys.length > MAX_TEAM_SIZE) return null;
	}
	return keys;
}

/** A key level, null for "suggest one", or undefined when the value is neither. */
export function cleanLevel(value: unknown): number | null | undefined {
	if (value === null) return null;
	if (
		typeof value === 'number' &&
		Number.isInteger(value) &&
		value >= KEYSTONE_SCORING.MIN_TIMED_LEVEL &&
		value <= KEYSTONE_SCORING.MAX_LEVEL_SEARCH
	) {
		return value;
	}
	return undefined;
}

/** Same members in the same order, and the same level. */
export function sameTeam(
	a: { members: string[]; level: number | null },
	b: { members: string[]; level: number | null }
): boolean {
	return (
		a.level === b.level &&
		a.members.length === b.members.length &&
		a.members.every((key, i) => key === b.members[i])
	);
}
