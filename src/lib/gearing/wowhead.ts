/**
 * Build Wowhead item URLs / data-wowhead attrs for GearPiece previews.
 * Works with the global tooltips.js loaded by WowheadScripts.
 */

import type { GearPiece } from './types';

export type WowheadItemRef = {
	itemId: number;
	bonusIds?: number[];
	ilvl?: number;
	name?: string;
};

/** Pull bonus IDs from `item:123:1,2,3` or a truncated WoW item link when present. */
export function bonusIdsFromLink(link: string | undefined | null): number[] {
	if (!link) return [];
	const compact = link.match(/^item:(\d+)(?::([\d,:]+))?$/i);
	if (compact) {
		const rest = compact[2];
		if (!rest) return [];
		return rest
			.split(/[,:]/)
			.map((p) => Number(p))
			.filter((n) => Number.isFinite(n) && n > 0);
	}
	// |Hitem:itemID:enchant:gem1:gem2:gem3:gem4:suffix:unique:linkLevel:specialization:modifiersMask:itemContext:numBonusIDs:bonusID1:...
	const wow = link.match(/\|Hitem:(\d+)(?::([^|]*))?\|h/i);
	if (wow?.[2]) {
		const parts = wow[2].split(':');
		// With the item ID stripped: enchant 0, gems 1-4, suffix 5, unique 6,
		// linkLevel 7, specialization 8, modifiersMask 9, itemContext 10, then
		// the bonus ID count at 11 and the bonus IDs after it.
		const countIdx = 11;
		const count = Number(parts[countIdx] ?? 0);
		if (Number.isFinite(count) && count > 0 && count < 64) {
			const out: number[] = [];
			for (let i = 0; i < count; i++) {
				const n = Number(parts[countIdx + 1 + i]);
				if (Number.isFinite(n) && n > 0) out.push(n);
			}
			return out;
		}
	}
	return [];
}

export function wowheadItemRefFromPiece(
	piece: Pick<GearPiece, 'itemId' | 'link' | 'ilvl' | 'name'>
): WowheadItemRef | null {
	const itemId = Number(piece.itemId);
	if (!Number.isFinite(itemId) || itemId <= 0) return null;
	const bonusIds = bonusIdsFromLink(piece.link);
	return {
		itemId,
		bonusIds: bonusIds.length ? bonusIds : undefined,
		ilvl: piece.ilvl,
		name: piece.name
	};
}

export function wowheadItemHref(ref: WowheadItemRef): string {
	const params = new URLSearchParams();
	if (ref.bonusIds?.length) params.set('bonus', ref.bonusIds.join(':'));
	if (ref.ilvl && ref.ilvl > 0) params.set('ilvl', String(Math.round(ref.ilvl)));
	const qs = params.toString();
	return `https://www.wowhead.com/item=${ref.itemId}${qs ? `&${qs}` : ''}`;
}

/** data-wowhead attribute value for power/tooltips.js */
export function wowheadItemDataAttr(ref: WowheadItemRef): string {
	const parts = [`item=${ref.itemId}`];
	if (ref.bonusIds?.length) parts.push(`bonus=${ref.bonusIds.join(':')}`);
	if (ref.ilvl && ref.ilvl > 0) parts.push(`ilvl=${Math.round(ref.ilvl)}`);
	return parts.join('&');
}

/** Wowhead CDN icon JPG (large). */
export function wowheadIconJpgUrl(iconName: string): string {
	const safe = iconName.replace(/[^a-zA-Z0-9_-]/g, '').toLowerCase();
	return `https://wow.zamimg.com/images/wow/icons/large/${safe || 'inv_misc_questionmark'}.jpg`;
}

const iconNameCache = new Map<number, string>();
/** Items whose lookup found no icon, with when to ask again. */
const iconMissUntil = new Map<number, number>();
const iconInflight = new Map<number, Promise<string | null>>();
/**
 * How long a miss is remembered. Every lookup is a server request, so an item
 * with no icon (one is missing from the Item DB) should not be asked for on
 * every mount; the server also answers 404 when Wowhead is briefly down.
 */
const ICON_MISS_TTL_MS = 10 * 60_000;

/** Resolve an item's icon name via the same-origin API (cached, misses included). */
export async function resolveItemIconName(itemId: number): Promise<string | null> {
	if (!Number.isFinite(itemId) || itemId <= 0) return null;
	const cached = iconNameCache.get(itemId);
	if (cached) return cached;
	const missUntil = iconMissUntil.get(itemId);
	if (missUntil != null && missUntil > Date.now()) return null;
	const pending = iconInflight.get(itemId);
	if (pending) return pending;

	const job = (async (): Promise<string | null> => {
		try {
			const res = await fetch(`/api/gearing/item-icon/${itemId}?v=2`);
			const data = res.ok ? ((await res.json()) as { icon?: unknown }) : null;
			const icon = typeof data?.icon === 'string' ? data.icon.trim() : '';
			if (icon) {
				iconNameCache.set(itemId, icon);
				return icon;
			}
			// A 5xx may pass on its own, so only a real "no icon" answer is kept.
			if (res.ok || res.status === 404) iconMissUntil.set(itemId, Date.now() + ICON_MISS_TTL_MS);
			return null;
		} catch {
			return null;
		} finally {
			iconInflight.delete(itemId);
		}
	})();
	iconInflight.set(itemId, job);
	return job;
}

export function refreshWowheadLinks(tooltipOptions?: Record<string, unknown>): void {
	if (typeof window === 'undefined') return;
	const w = window as Window & {
		$WowheadPower?: { refreshLinks?: () => void };
		WH?: { refreshLinks?: () => void };
		whTooltips?: Record<string, unknown>;
	};
	w.whTooltips = {
		...(w.whTooltips ?? {}),
		iconizeLinks: false,
		...tooltipOptions
	};
	try {
		if (w.$WowheadPower?.refreshLinks) w.$WowheadPower.refreshLinks();
		else w.WH?.refreshLinks?.();
	} catch {
		/* ignore */
	}
}
