/**
 * Bearer-secret check for scheduled endpoints. The loop always runs over the
 * longer of the two strings and never stops early, so the time taken does not
 * show how many leading characters matched. (A guess shorter than the secret
 * still takes time in proportion to the secret's length; that is fine, as the
 * length alone does not help anyone guess the secret.)
 */
export function secretsMatch(given: string, expected: string): boolean {
	let diff = given.length ^ expected.length;
	const n = Math.max(given.length, expected.length);
	for (let i = 0; i < n; i++) {
		// charCodeAt past the end is NaN; `|| 0` keeps the XOR a number.
		diff |= (given.charCodeAt(i) || 0) ^ (expected.charCodeAt(i) || 0);
	}
	return diff === 0;
}

/**
 * True when the request carries `Authorization: Bearer <secret>`. An empty
 * secret never matches, so a route whose secret is unset stays closed even
 * if it forgets to check for that itself.
 */
export function hasCronSecret(request: Request, secret: string): boolean {
	if (!secret) return false;
	const match = request.headers.get('authorization')?.match(/^Bearer\s+(.+)$/i);
	if (!match) return false;
	return secretsMatch(match[1], secret);
}
