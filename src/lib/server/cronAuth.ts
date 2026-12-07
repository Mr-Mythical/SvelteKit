/** Bearer-secret check for scheduled endpoints, compared in constant time. */
export function secretsMatch(given: string, expected: string): boolean {
	if (given.length !== expected.length) return false;
	let diff = 0;
	for (let i = 0; i < given.length; i++) diff |= given.charCodeAt(i) ^ expected.charCodeAt(i);
	return diff === 0;
}

/** True when the request carries `Authorization: Bearer <secret>`. */
export function hasCronSecret(request: Request, secret: string): boolean {
	const given = request.headers.get('authorization')?.replace(/^Bearer\s+/i, '') ?? '';
	return secretsMatch(given, secret);
}
