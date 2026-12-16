/**
 * Shared request body parsers for POST handlers.
 *
 * The route handlers under `src/routes/api/*` accept JSON bodies that come
 * straight from the client. Parsing them with a bare `await request.json()`
 * (a) throws on non-JSON input, surfacing as an unhandled 500 instead of a
 * 400, and (b) leaves the runtime shape of the body unchecked, so values
 * flow into DB writes / string templating without ever being narrowed.
 *
 * Helpers here own the "parse + shape-check" seam so handlers can return
 * `apiError('Invalid request body', 400)` consistently.
 */
import { apiError } from './apiResponses';
import { realmSlug } from '$lib/realm';
import { isRegion, type Region } from '$lib/calculations/regions';
import { MAX_TARGET_SCORE } from '$lib/calculations/calculatorState';
import { canonicalRealmSlug } from './realmSlug';

// One cap for the goal form, the calculator and this API.
export { MAX_TARGET_SCORE };

/**
 * The largest JSON body accepted by default. The biggest real body (a batch
 * of usage events) is well under this; anything larger is refused before it
 * is parsed, since JSON.parse of a few megabytes alone would use up the
 * request's CPU time.
 */
export const MAX_JSON_BODY_BYTES = 32 * 1024;

/**
 * The body as text, or null when it is larger than `maxBytes`. Reads the
 * stream itself, so a body sent without a Content-Length is cut off too.
 */
export async function readBodyText(request: Request, maxBytes: number): Promise<string | null> {
	const declared = Number(request.headers.get('content-length'));
	if (Number.isFinite(declared) && declared > maxBytes) return null;
	if (!request.body) return '';
	const reader = request.body.getReader();
	const chunks: Uint8Array[] = [];
	let size = 0;
	for (;;) {
		const { done, value } = await reader.read();
		if (done) break;
		size += value.byteLength;
		if (size > maxBytes) {
			await reader.cancel().catch(() => {});
			return null;
		}
		chunks.push(value);
	}
	const bytes = new Uint8Array(size);
	let offset = 0;
	for (const chunk of chunks) {
		bytes.set(chunk, offset);
		offset += chunk.byteLength;
	}
	return new TextDecoder().decode(bytes);
}

/**
 * Read a JSON body and run a shape validator over it. A body over `maxBytes`
 * gets a 413; a parse or validation failure gets the standard 400 `{error}`
 * response, so callers can do `if (parsed instanceof Response) return parsed;`.
 */
export async function parseJsonBody<T>(
	request: Request,
	validate: (body: unknown) => T | null,
	options: { invalidMessage?: string; maxBytes?: number } = {}
): Promise<T | Response> {
	const invalid = () => apiError(options.invalidMessage ?? 'Invalid request body', 400);
	let raw: unknown;
	try {
		const text = await readBodyText(request, options.maxBytes ?? MAX_JSON_BODY_BYTES);
		if (text === null) return apiError('Request body too large', 413);
		raw = JSON.parse(text);
	} catch {
		return invalid();
	}
	const validated = validate(raw);
	if (validated === null) return invalid();
	return validated;
}

export interface RecentCharacterBody {
	characterName: string;
	realm: string;
	/** Lowercased, and always one of the site's regions. */
	region: Region;
}

const MAX_FIELD_LEN = 64;

function isNonEmptyString(value: unknown, max = MAX_FIELD_LEN): value is string {
	return typeof value === 'string' && value.length > 0 && value.length <= max;
}

export function parseRecentCharacterBody(body: unknown): RecentCharacterBody | null {
	if (!body || typeof body !== 'object') return null;
	const { characterName, realm, region } = body as Record<string, unknown>;
	if (!isNonEmptyString(characterName) || !isNonEmptyString(realm) || !isNonEmptyString(region)) {
		return null;
	}
	// The region goes into a Battle.net host name, so only a known one passes.
	const regionLc = region.trim().toLowerCase();
	if (!isRegion(regionLc)) return null;
	return { characterName, realm, region: regionLc };
}

export interface RecentReportBody {
	code: string;
	title: string;
	guild?: { name: string };
	owner?: { name: string };
}

export function parseRecentReportBody(body: unknown): RecentReportBody | null {
	if (!body || typeof body !== 'object') return null;
	const { code, title, guild, owner } = body as Record<string, unknown>;
	if (!isNonEmptyString(code, 32) || !isNonEmptyString(title, 256)) return null;

	let parsedGuild: { name: string } | undefined;
	if (guild !== undefined && guild !== null) {
		if (typeof guild !== 'object') return null;
		const guildName = (guild as Record<string, unknown>).name;
		if (guildName !== undefined && !isNonEmptyString(guildName, 128)) return null;
		parsedGuild = guildName ? { name: guildName as string } : undefined;
	}

	let parsedOwner: { name: string } | undefined;
	if (owner !== undefined && owner !== null) {
		if (typeof owner !== 'object') return null;
		const ownerName = (owner as Record<string, unknown>).name;
		if (ownerName !== undefined && !isNonEmptyString(ownerName, 128)) return null;
		parsedOwner = ownerName ? { name: ownerName as string } : undefined;
	}

	return { code, title, guild: parsedGuild, owner: parsedOwner };
}

export interface CurrentStateBody {
	urlParams: string;
}

const MAX_URL_PARAMS_LEN = 4096;

export function parseCurrentStateBody(body: unknown): CurrentStateBody | null {
	if (!body || typeof body !== 'object') return null;
	const { urlParams } = body as Record<string, unknown>;
	if (typeof urlParams !== 'string' || urlParams.length > MAX_URL_PARAMS_LEN) return null;
	return { urlParams };
}

export interface ScoreGoalBody {
	characterName: string;
	realm: string;
	region: Region;
	targetScore: number;
	className: string | null;
}

/**
 * Normalizes identity fields: region lowercased, realm as its slug (a name or
 * a squashed spelling like "tarrenmill" becomes "tarren-mill"), name
 * lowercased. One character then has one goal, whatever spelling was typed.
 */
export function parseScoreGoalBody(body: unknown): ScoreGoalBody | null {
	if (!body || typeof body !== 'object') return null;
	const {
		characterName,
		realm: realmText,
		region,
		targetScore,
		className
	} = body as Record<string, unknown>;
	if (
		!isNonEmptyString(characterName) ||
		!isNonEmptyString(realmText) ||
		!isNonEmptyString(region)
	) {
		return null;
	}
	const regionLc = region.trim().toLowerCase();
	if (!isRegion(regionLc)) return null;
	if (
		typeof targetScore !== 'number' ||
		!Number.isInteger(targetScore) ||
		targetScore < 1 ||
		targetScore > MAX_TARGET_SCORE
	) {
		return null;
	}
	const name = characterName.trim().toLowerCase();
	const realm = canonicalRealmSlug(regionLc, realmSlug(realmText));
	if (!name || !realm) return null;
	return {
		characterName: name,
		realm,
		region: regionLc,
		targetScore,
		className: isNonEmptyString(className) ? className : null
	};
}
