// Builds static/gearing/item-icons-v1.json: the Wowhead icon name of every item the
// /gearing season grid can show (season loot and tier set pieces). The page loads this
// once with the other game data, so its item icons need no /api/gearing/item-icon
// request each (every such request is a Pages Functions call, which the free plan
// counts). Items missing from the file, such as a player's older gear, still use that
// endpoint.
//
// Run it again after a new season-loot or tier-sets file is published:
//   node scripts/build-item-icons.mjs
// It asks Wowhead's tooltip service for one item at a time, a little apart, and
// keeps the icons the old file already has, so a rerun only asks for new items.

import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const ICONS_FILE_VERSION = 1;

/** Icon names Wowhead uses: letters, digits, underscores and hyphens. */
const ICON_NAME_PATTERN = /^[a-z0-9_-]{1,100}$/i;

/** Pause between Wowhead requests, to stay a polite client. */
const REQUEST_GAP_MS = 250;

/**
 * Every item id the season grid can show, sorted: season loot items and tier set pieces.
 * @param {{ items?: { itemId?: unknown }[] } | null | undefined} seasonLoot
 * @param {{ pieces?: Record<string, unknown> } | null | undefined} tierSets
 * @returns {number[]}
 */
export function itemIdsFromArtifacts(seasonLoot, tierSets) {
	const ids = new Set();
	for (const item of seasonLoot?.items ?? []) {
		const id = Number(item?.itemId);
		if (Number.isInteger(id) && id > 0) ids.add(id);
	}
	for (const key of Object.keys(tierSets?.pieces ?? {})) {
		const id = Number(key);
		if (Number.isInteger(id) && id > 0) ids.add(id);
	}
	return [...ids].sort((a, b) => a - b);
}

/**
 * The icon name in a Wowhead tooltip answer, or null when it has none.
 * @param {string} text
 * @returns {string | null}
 */
export function iconFromTooltip(text) {
	const start = text.indexOf('{');
	const end = text.lastIndexOf('}');
	if (start < 0 || end <= start) return null;
	try {
		const data = JSON.parse(text.slice(start, end + 1));
		const icon = typeof data?.icon === 'string' ? data.icon.trim() : '';
		return ICON_NAME_PATTERN.test(icon) ? icon.toLowerCase() : null;
	} catch {
		return null;
	}
}

/**
 * The file's contents: icons keyed by item id, in id order so a rerun gives a small diff.
 * @param {Map<number, string>} icons
 * @param {string} generatedAt
 */
export function iconsFile(icons, generatedAt) {
	const sorted = [...icons].sort(([a], [b]) => a - b);
	return {
		version: ICONS_FILE_VERSION,
		generatedAt,
		source: 'Wowhead tooltips (nether.wowhead.com)',
		itemCount: sorted.length,
		icons: Object.fromEntries(sorted.map(([id, icon]) => [String(id), icon]))
	};
}

async function readJson(url) {
	try {
		return JSON.parse(await readFile(url, 'utf8'));
	} catch {
		return null;
	}
}

async function fetchIcon(itemId) {
	const res = await fetch(`https://nether.wowhead.com/tooltip/item/${itemId}?dataEnv=1`, {
		headers: { Accept: 'application/json' }
	});
	if (!res.ok) return null;
	return iconFromTooltip(await res.text());
}

async function main() {
	const dir = new URL('../static/gearing/', import.meta.url);
	const outUrl = new URL(`item-icons-v${ICONS_FILE_VERSION}.json`, dir);
	const [seasonLoot, tierSets, previous] = await Promise.all([
		readJson(new URL('season-loot-v1.json', dir)),
		readJson(new URL('tier-sets-v1.json', dir)),
		readJson(outUrl)
	]);
	const ids = itemIdsFromArtifacts(seasonLoot, tierSets);
	const icons = new Map();
	for (const [key, icon] of Object.entries(previous?.icons ?? {})) {
		const id = Number(key);
		if (ids.includes(id) && typeof icon === 'string' && ICON_NAME_PATTERN.test(icon)) {
			icons.set(id, icon);
		}
	}

	const missing = ids.filter((id) => !icons.has(id));
	console.log(`${ids.length} items, ${missing.length} to look up.`);
	let failed = 0;
	for (const id of missing) {
		const icon = await fetchIcon(id).catch(() => null);
		if (icon) icons.set(id, icon);
		else failed += 1;
		await new Promise((resolve) => setTimeout(resolve, REQUEST_GAP_MS));
	}

	const file = iconsFile(icons, new Date().toISOString());
	await writeFile(outUrl, `${JSON.stringify(file)}\n`);
	console.log(
		`Wrote ${file.itemCount} icons to ${fileURLToPath(outUrl)}` +
			(failed ? ` (${failed} items had no icon; the page asks the server for those).` : '.')
	);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
	main().catch((error) => {
		console.error(error);
		process.exit(1);
	});
}
