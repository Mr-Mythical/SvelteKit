import { browser } from '$app/environment';

/** The calculator's last query string, saved per signed-in user. */
export interface CurrentState {
	/** The whole query string, e.g. "runs=AOF152BV121" or "char=Player&region=us&realm=stormrage". */
	urlParams: string;
	timestamp: number;
}

/** The saved calculator state, or null when there is none or the request fails. */
async function loadCurrentState(): Promise<CurrentState | null> {
	if (!browser) return null;

	try {
		const response = await fetch('/api/current-state');
		if (response.ok) {
			const state = await response.json();
			return state ? (state as CurrentState) : null;
		}
		console.error('Failed to load state:', response.status, response.statusText);
	} catch (error) {
		console.error('Error loading current state from API:', error);
	}
	return null;
}

/**
 * Saves the calculator's query string in the background, even while the page
 * unloads. Failures are only logged.
 */
function saveCurrentState(urlParams: string): void {
	if (!browser) return;

	void (async () => {
		try {
			const response = await fetch('/api/current-state', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ urlParams }),
				// The calculator flushes a waiting save when the tab is hidden or
				// closed; keepalive lets that request finish after the page is
				// gone. The body is one short query string, far under the
				// browser's 64 KB keepalive limit.
				keepalive: true
			});

			if (!response.ok) {
				const errorText = await response.text();
				console.error('Failed to save current state:', {
					status: response.status,
					statusText: response.statusText,
					error: errorText
				});
			}
		} catch (error) {
			console.error('Error saving current state:', error);
		}
	})();
}

/**
 * Load and save the calculator state. Nothing subscribes to it, so it is two
 * plain functions rather than a store.
 */
export const currentState = { load: loadCurrentState, save: saveCurrentState };
