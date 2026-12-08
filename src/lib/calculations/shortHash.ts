/**
 * A short fingerprint of a text (FNV-1a, 32 bits, written in base 36): for
 * addresses that must change when what they show changes. Not for secrets.
 */
export function shortHash(text: string): string {
	let hash = 2166136261;
	for (let i = 0; i < text.length; i++) {
		hash = Math.imul(hash ^ text.charCodeAt(i), 16777619);
	}
	return (hash >>> 0).toString(36);
}
