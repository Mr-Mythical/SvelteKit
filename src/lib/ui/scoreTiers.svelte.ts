/**
 * Raider.IO's score colours for the page on screen (see
 * $lib/calculations/scoreColor). Every page carries them in its data. The
 * server waits only a moment for them, so once in a while a page comes
 * without; the browser then asks for them and the scores take their colours
 * a little later.
 */
import { page } from '$app/state';
import { isScoreTiers, type ScoreTiers } from '$lib/calculations/scoreColor';

/** Loaded by the browser after a page came without colours. */
let loadedLater = $state.raw<ScoreTiers | null>(null);
let asked = false;

/** By then the server has usually finished loading them. */
const ASK_AFTER_MS = [1500, 8000];

/** The colours to draw scores with. Null when there are none: scores then stay plain. */
export function currentScoreTiers(): ScoreTiers | null {
	return page.data.scoreTiers ?? loadedLater;
}

/**
 * Browser only, once the page is on screen. Does nothing when the page came
 * with its colours; otherwise asks for them, twice at most.
 */
export async function loadMissingScoreTiers(): Promise<void> {
	if (asked || page.data.scoreTiers) return;
	asked = true;
	for (const wait of ASK_AFTER_MS) {
		await new Promise((resolve) => setTimeout(resolve, wait));
		try {
			const response = await fetch('/api/score-tiers');
			const tiers: unknown = response.ok ? await response.json() : null;
			if (isScoreTiers(tiers)) {
				loadedLater = tiers;
				return;
			}
		} catch {
			// Offline or a failed request: the next try may work.
		}
	}
}

/** Tests only. */
export function resetScoreTiers(): void {
	loadedLater = null;
	asked = false;
}
