import type {
	ValidationExport,
	ValidationOverall,
	ValidationSpecDisplay,
	ValidationSpecRow
} from '$lib/data/validation';
import { formatProfileKey } from '$lib/gearing/specs';
import { logServerWarn } from '$lib/server/logger';
import { memoryCacheGet, memoryCacheSet, shareInFlight } from '$lib/server/memoryCache';
import { parseValidationLua } from '$lib/server/parseValidationLua';
import { fetchWithTimeout } from '$lib/server/scoreSources';

const GITHUB_VALIDATION_URL =
	'https://raw.githubusercontent.com/Mr-Mythical/MrMythicalDpsPredictor/main/ValidationData.lua';

/** Synthetic URL used as the Cloudflare Cache API key (not fetched). */
const CF_CACHE_KEY = 'https://mrmythical.com/__cache/dps-validation.lua';

/** Edge + isolate TTL. Validation ships with daily model publishes; hourly is plenty. */
const CACHE_TTL_SECONDS = 60 * 60;
const MEMORY_TTL_MS = CACHE_TTL_SECONDS * 1000;
const MEMORY_KEY = 'dps-validation:export';
/**
 * How long a failed load (GitHub down or slow, or a file that does not parse)
 * is remembered, so an outage costs one GitHub request per isolate every few
 * minutes instead of one per page view.
 */
const FAILURE_TTL_MS = 5 * 60_000;
/** The home and add-on pages wait on this during SSR, so give up quickly. */
const GITHUB_TIMEOUT_MS = 3000;

/** Remembered "no usable export" answer; the memory cache treats undefined as a miss. */
const NO_EXPORT = { noExport: true } as const;
type CachedValidation = ValidationExport | typeof NO_EXPORT;

function asNumber(value: unknown, fallback = 0): number {
	const n = typeof value === 'number' ? value : Number(value);
	return Number.isFinite(n) ? n : fallback;
}

function asString(value: unknown, fallback = ''): string {
	return typeof value === 'string' ? value : fallback;
}

function asBool(value: unknown): boolean {
	return value === true;
}

function normalizeOverall(raw: unknown): ValidationOverall {
	const row = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
	return {
		upgrade_picks_pct: asNumber(row.upgrade_picks_pct),
		upgrade_size_error_pct: asNumber(row.upgrade_size_error_pct),
		dps_read_error_pct: asNumber(row.dps_read_error_pct),
		scored_pairs: asNumber(row.scored_pairs),
		spec_count: asNumber(row.spec_count)
	};
}

function normalizeSpecRow(raw: unknown): ValidationSpecRow {
	const row = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
	return {
		upgrade_picks_pct: asNumber(row.upgrade_picks_pct),
		upgrade_size_error_pct: asNumber(row.upgrade_size_error_pct),
		dps_read_error_pct: asNumber(row.dps_read_error_pct),
		n_scored_pairs: asNumber(row.n_scored_pairs),
		n_tie_pairs: asNumber(row.n_tie_pairs)
	};
}

function normalizeExport(fields: Record<string, unknown>): ValidationExport | null {
	const overall = fields.overall;
	const bySpecRaw = fields.by_spec;
	if (!overall || typeof overall !== 'object' || !bySpecRaw || typeof bySpecRaw !== 'object') {
		return null;
	}

	const by_spec: Record<string, ValidationSpecRow> = {};
	for (const [key, value] of Object.entries(bySpecRaw as Record<string, unknown>)) {
		by_spec[key] = normalizeSpecRow(value);
	}

	return {
		has_data: asBool(fields.has_data),
		run_id: asString(fields.run_id),
		checked_at: asString(fields.checked_at),
		checked_label: asString(fields.checked_label),
		status: asString(fields.status, 'validated'),
		confirmed_at: fields.confirmed_at != null ? asString(fields.confirmed_at) : undefined,
		confirmed_label: fields.confirmed_label != null ? asString(fields.confirmed_label) : undefined,
		is_full_run: asBool(fields.is_full_run),
		is_current: asBool(fields.is_current),
		overall: normalizeOverall(overall),
		by_spec
	};
}

export function specsForDisplay(data: ValidationExport): ValidationSpecDisplay[] {
	return Object.entries(data.by_spec)
		.map(([profileKey, row]) => ({ ...formatProfileKey(profileKey), ...row }))
		.sort((a, b) => {
			const byClass = a.className.localeCompare(b.className);
			if (byClass !== 0) return byClass;
			const bySpec = a.specName.localeCompare(b.specName);
			if (bySpec !== 0) return bySpec;
			return (a.heroTalent ?? '').localeCompare(b.heroTalent ?? '');
		});
}

/**
 * Load the latest shipped validation export from the addon GitHub repo.
 * Cached for 1h in-isolate and in Cloudflare's edge Cache API. A failed or
 * empty load is remembered too (failures only briefly), so pages that show
 * the export do not ask GitHub or re-parse the file on every view.
 *
 * Concurrent calls share one load only within a request (shareInFlight). On
 * Workers the GitHub fetch belongs to the request that started it, so another
 * request waiting on it could hang if that visitor went away. Across requests
 * the memory cache, failures included, stops repeat GitHub requests once the
 * first load finishes.
 */
export async function loadDpsValidation(platform?: App.Platform): Promise<ValidationExport | null> {
	const memHit = memoryCacheGet<CachedValidation>(MEMORY_KEY);
	if (memHit) return 'noExport' in memHit ? null : memHit;
	return shareInFlight('dps-validation:load', () =>
		loadUncached(platform).catch((error: unknown) => {
			// The pages that show the export render without it.
			logServerWarn('dpsValidation', 'load failed', error);
			return null;
		})
	);
}

async function loadUncached(platform?: App.Platform): Promise<ValidationExport | null> {
	const cache = platform?.caches?.default;
	const cacheKey = new Request(CF_CACHE_KEY);

	let lua: string | null = null;
	let fromEdge = false;
	if (cache) {
		try {
			const hit = await cache.match(cacheKey);
			if (hit?.ok) {
				lua = await hit.text();
				fromEdge = true;
			}
		} catch {
			// Cache API unavailable in some local/dev contexts — continue to origin.
		}
	}

	if (lua == null) {
		try {
			const res = await fetchWithTimeout(
				GITHUB_VALIDATION_URL,
				{ headers: { Accept: 'text/plain' } },
				GITHUB_TIMEOUT_MS
			);
			if (!res.ok) {
				// Free the connection; the body is not needed.
				await res.body?.cancel().catch(() => {});
				logServerWarn('dpsValidation', `GitHub answered ${res.status}`);
				memoryCacheSet(MEMORY_KEY, NO_EXPORT, FAILURE_TTL_MS);
				return null;
			}
			lua = await res.text();
		} catch (error) {
			logServerWarn('dpsValidation', 'GitHub request failed', error);
			memoryCacheSet(MEMORY_KEY, NO_EXPORT, FAILURE_TTL_MS);
			return null;
		}
	}

	let parsed: ValidationExport | null = null;
	try {
		parsed = lua ? normalizeExport(parseValidationLua(lua)) : null;
	} catch (error) {
		logServerWarn('dpsValidation', 'could not parse ValidationData.lua', error);
	}
	if (!parsed) {
		// A file that does not parse is not kept at the edge, so a fixed file is
		// picked up within minutes rather than after the hour.
		if (fromEdge && cache) {
			platform?.context?.waitUntil?.(cache.delete(cacheKey).catch(() => false));
		}
		memoryCacheSet(MEMORY_KEY, NO_EXPORT, FAILURE_TTL_MS);
		return null;
	}

	if (cache && !fromEdge) {
		const put = cache
			.put(
				cacheKey,
				new Response(lua, {
					status: 200,
					headers: {
						'Content-Type': 'text/plain; charset=utf-8',
						'Cache-Control': `public, max-age=${CACHE_TTL_SECONDS}`
					}
				})
			)
			.catch(() => {});
		platform?.context?.waitUntil?.(put);
	}

	// No validation run yet: a real answer that holds until the file changes.
	if (!parsed.has_data) {
		memoryCacheSet(MEMORY_KEY, NO_EXPORT, MEMORY_TTL_MS);
		return null;
	}
	memoryCacheSet(MEMORY_KEY, parsed, MEMORY_TTL_MS);
	return parsed;
}
