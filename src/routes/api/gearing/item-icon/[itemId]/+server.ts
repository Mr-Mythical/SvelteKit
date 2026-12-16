import type { RequestHandler } from '@sveltejs/kit';
import { json } from '@sveltejs/kit';
import { keptResponse } from '$lib/server/edgeCache';

type Preview = { icon: string; name?: string; tooltip?: string };

/** What Wowhead said: the preview, no such item (or no icon), or no answer. */
type Lookup = { preview: Preview } | 'missing' | 'failed';

/**
 * A positive whole number with no sign, exponent, fraction, hex prefix or
 * leading zero, so every item has exactly one URL and one cache entry.
 * Item ids are six digits today; nine leaves room.
 */
const ITEM_ID_PATTERN = /^[1-9]\d{0,8}$/;

/** What the browser keeps. The client also adds `?v=2` to drop copies kept before tooltips. */
const BROWSER_CACHE = 'public, max-age=86400, stale-while-revalidate=604800';
/** Item icons almost never change, so Cloudflare's copy is kept for 30 days. */
const EDGE_CACHE_S = 30 * 86400;
/** An item Wowhead does not know may be added soon, so "missing" is kept for an hour. */
const MISSING_CACHE_S = 3600;
/** Bump to drop every copy in Cloudflare's cache when the answer's shape changes. */
const CACHE_VERSION = 1;

const previewCache = new Map<number, Preview>();
const MAX_PREVIEW_CACHE = 2048;

function cachePreview(itemId: number, preview: Preview): void {
	if (previewCache.size >= MAX_PREVIEW_CACHE) {
		const oldest = previewCache.keys().next().value;
		if (oldest != null) previewCache.delete(oldest);
	}
	previewCache.set(itemId, preview);
}

async function resolvePreview(itemId: number): Promise<Lookup> {
	const cached = previewCache.get(itemId);
	if (cached) return { preview: cached };
	try {
		const res = await fetch(`https://nether.wowhead.com/tooltip/item/${itemId}?dataEnv=1`, {
			headers: { Accept: 'application/json' }
		});
		if (res.status === 404) return 'missing';
		if (!res.ok) return 'failed';
		const text = await res.text();
		const jsonStart = text.indexOf('{');
		const jsonEnd = text.lastIndexOf('}');
		if (jsonStart < 0 || jsonEnd <= jsonStart) return 'failed';
		const data = JSON.parse(text.slice(jsonStart, jsonEnd + 1)) as {
			icon?: string;
			name?: string;
			tooltip?: string;
		};
		const icon = typeof data.icon === 'string' ? data.icon.trim() : '';
		if (!icon) return 'missing';
		const preview: Preview = {
			icon,
			name: typeof data.name === 'string' ? data.name : undefined,
			tooltip: typeof data.tooltip === 'string' ? data.tooltip : undefined
		};
		cachePreview(itemId, preview);
		return { preview };
	} catch {
		return 'failed';
	}
}

/**
 * GET /api/gearing/item-icon/[itemId]
 * Returns `{ icon, name?, tooltip? }` from Wowhead (server-side; avoids browser CORS).
 * - 400 for an id that is not a plain positive whole number.
 * - 404 when Wowhead has no such item or no icon for it.
 * - 502 when Wowhead did not answer; not cached, so the next request tries again.
 *
 * The season grid shows hundreds of icons, so answers (misses included) are
 * kept in Cloudflare's cache: a new visitor's icons then cost no Wowhead
 * fetch and almost no CPU.
 */
export const GET: RequestHandler = async ({ params, url, platform }) => {
	const raw = params.itemId ?? '';
	if (!ITEM_ID_PATTERN.test(raw)) {
		return json({ error: 'Bad item id' }, { status: 400 });
	}
	const itemId = Number(raw);

	// This isolate already looked it up: no cache call needed.
	const remembered = previewCache.get(itemId);
	if (remembered) {
		return json(remembered, { headers: { 'cache-control': BROWSER_CACHE } });
	}

	const cache = platform?.caches?.default;
	// One key per item, whatever query string the client sent.
	const key = `${url.origin}/api/gearing/item-icon/${itemId}?cache=${CACHE_VERSION}`;
	const kept = await keptResponse(cache, key);
	if (kept) {
		// The cache's own lifetime is not for the browser.
		kept.headers.set(
			'cache-control',
			kept.ok ? BROWSER_CACHE : `public, max-age=${MISSING_CACHE_S}`
		);
		return kept;
	}

	const lookup = await resolvePreview(itemId);
	if (lookup === 'failed') {
		return json({ error: 'Wowhead did not answer' }, { status: 502 });
	}

	const found = lookup !== 'missing';
	const body = found ? lookup.preview : { error: 'Icon not found' };
	const status = found ? 200 : 404;
	if (cache) {
		const copy = json(body, {
			status,
			headers: {
				'cache-control': `public, max-age=${found ? EDGE_CACHE_S : MISSING_CACHE_S}`
			}
		});
		const put = cache.put(key, copy).catch(() => undefined);
		(platform?.ctx ?? platform?.context)?.waitUntil(put);
	}
	return json(body, {
		status,
		headers: { 'cache-control': found ? BROWSER_CACHE : `public, max-age=${MISSING_CACHE_S}` }
	});
};
