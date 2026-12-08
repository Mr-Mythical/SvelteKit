/**
 * A response as Cloudflare's cache hands it out, for tests: its headers
 * refuse every change, with the error they raise in production.
 */
export function readOnly(response: Response): Response {
	const refuse = () => {
		throw new TypeError("Can't modify immutable headers.");
	};
	for (const change of ['set', 'append', 'delete'] as const) {
		Object.defineProperty(response.headers, change, { value: refuse });
	}
	return response;
}
