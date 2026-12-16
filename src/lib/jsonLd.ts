/**
 * Turns structured data into text that is safe to put inside an HTML
 * <script type="application/ld+json"> element.
 *
 * JSON.stringify leaves '<', '>' and '&' alone, so a string holding
 * '</script>' (a team or guild name typed by a player, say) would end the
 * script element early and let the rest run as HTML. Writing those characters
 * as JSON \u escapes keeps the meaning the same for any JSON reader while the
 * HTML parser never sees a tag. U+2028 and U+2029 are escaped too, because some
 * older script parsers treat them as line breaks inside a string.
 */
export function serializeJsonLd(value: unknown): string {
	// JSON.stringify gives undefined for undefined and functions; write null then.
	return (JSON.stringify(value) ?? 'null')
		.replace(/</g, '\\u003c')
		.replace(/>/g, '\\u003e')
		.replace(/&/g, '\\u0026')
		.replace(/\u2028/g, '\\u2028')
		.replace(/\u2029/g, '\\u2029');
}
