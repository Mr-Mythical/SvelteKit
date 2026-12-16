/**
 * Mythic+ score colours on Raider.IO's scale: the colours players see in
 * game through the Raider.IO addon. Raider.IO publishes the scale as tiers
 * (a score and its colour, about every 25 points) and moves it up as the
 * season goes on, so a colour is looked up when a score is shown and never
 * stored with the score.
 */

/** One step of the scale: the lowest score with the colour, and the colour as `rrggbb`. */
export type ScoreTier = readonly [score: number, color: string];

/** The scale, highest tier first. */
export type ScoreTiers = readonly ScoreTier[];

const HEX = /^#?([0-9a-f]{6})$/i;

/**
 * Raider.IO's `score-tiers` answer (`[{ score, rgbHex }, …]`) as tiers,
 * highest first. Null when it holds no usable tier.
 */
export function parseScoreTiers(json: unknown): ScoreTier[] | null {
	if (!Array.isArray(json)) return null;
	const colors = new Map<number, string>();
	for (const entry of json) {
		const tier = entry as { score?: unknown; rgbHex?: unknown } | null;
		const hex = typeof tier?.rgbHex === 'string' ? HEX.exec(tier.rgbHex) : null;
		if (typeof tier?.score !== 'number' || !Number.isFinite(tier.score) || !hex) continue;
		if (!colors.has(tier.score)) colors.set(tier.score, hex[1].toLowerCase());
	}
	if (colors.size === 0) return null;
	return [...colors].sort((a, b) => b[0] - a[0]);
}

/** A colour as parseScoreTiers stores it: six lowercase hex digits, no '#'. */
const STORED_HEX = /^[0-9a-f]{6}$/;

/**
 * Whether a value is a scale as parseScoreTiers returns it, for copies read
 * back from a cache: finite scores, highest first with no repeats, and
 * colours as six lowercase hex digits without a '#'.
 */
export function isScoreTiers(value: unknown): value is ScoreTier[] {
	if (!Array.isArray(value) || value.length === 0) return false;
	let previous = Infinity;
	for (const tier of value) {
		if (!Array.isArray(tier) || tier.length !== 2) return false;
		const [score, color] = tier as unknown[];
		if (typeof score !== 'number' || !Number.isFinite(score) || score >= previous) return false;
		if (typeof color !== 'string' || !STORED_HEX.test(color)) return false;
		previous = score;
	}
	return true;
}

/**
 * The tier of a score. A score under the lowest tier takes the lowest
 * tier's colour, as on Raider.IO; no score (0 or unknown) has no tier.
 */
export function scoreTier(
	tiers: ScoreTiers | null | undefined,
	score: number | null | undefined
): ScoreTier | null {
	if (!tiers?.length || typeof score !== 'number' || !Number.isFinite(score) || score <= 0) {
		return null;
	}
	return tiers.find((tier) => score >= tier[0]) ?? tiers[tiers.length - 1];
}

/** Raider.IO's colour for a score as `#rrggbb`, for drawing on dark backgrounds. */
export function scoreColor(
	tiers: ScoreTiers | null | undefined,
	score: number | null | undefined
): string | null {
	const tier = scoreTier(tiers, score);
	return tier ? `#${tier[1]}` : null;
}

/**
 * Inline style carrying a score's colour for both themes: `--score` is
 * Raider.IO's colour, `--score-light` its shade for light backgrounds. The
 * ScoreColor component picks one by theme.
 */
export function scoreColorStyle(
	tiers: ScoreTiers | null | undefined,
	score: number | null | undefined
): string | undefined {
	const tier = scoreTier(tiers, score);
	return tier ? `--score:#${tier[1]};--score-light:#${shadeOnLight(tier[1])}` : undefined;
}

// --- Shades for light backgrounds -----------------------------------------
//
// Most of the scale is pale (white through light green up to about 2,500)
// and can't be read on a light page. Like the class colours in app.css, each
// colour is darkened in its own hue (OKLCH) until it reaches 4.5:1 on the
// light theme's card colour.
//
// A shade is worked out the first time its colour is shown and then kept, on
// the server inside a request with little CPU time to spare. So this part is
// written to be cheap: plain numbers, and no more search steps than 8-bit
// colours can show.

type Rgb = [number, number, number];

/** `--card` of the light theme in app.css: hsl(0 60% 95%). */
const LIGHT_CARD: Rgb = [0.98, 0.92, 0.92];
/** A little over 4.5, so rounding to 8 bits can't drop a shade below it. */
const CONTRAST = 4.6;
/** Halvings of the lightness range: to a thousandth, finer than 8 bits. */
const LIGHTNESS_STEPS = 10;
const CHROMA_STEPS = 8;

const toLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const fromLinear = (c: number) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);

/** WCAG relative luminance of a linear RGB colour. */
const luminance = (rgb: Rgb) => 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];

const CARD_LUMINANCE = luminance(LIGHT_CARD.map(toLinear) as Rgb);
/** The most luminance a colour can have and still reach the contrast on the card. */
const MAX_LUMINANCE = (CARD_LUMINANCE + 0.05) / CONTRAST - 0.05;

function hexToLinear(hex: string): Rgb {
	return [
		toLinear(parseInt(hex.slice(0, 2), 16) / 255),
		toLinear(parseInt(hex.slice(2, 4), 16) / 255),
		toLinear(parseInt(hex.slice(4, 6), 16) / 255)
	];
}

function channelToHex(linear: number): string {
	const value = Math.round(Math.min(1, Math.max(0, fromLinear(linear))) * 255);
	return (value < 16 ? '0' : '') + value.toString(16);
}

const linearToHex = (rgb: Rgb) =>
	channelToHex(rgb[0]) + channelToHex(rgb[1]) + channelToHex(rgb[2]);

/** Linear RGB of an OKLab colour. Outside 0 to 1 when sRGB can't show it. */
function fromOklab(lightness: number, a: number, b: number): Rgb {
	const l = lightness + 0.3963377774 * a + 0.2158037573 * b;
	const m = lightness - 0.1055613458 * a - 0.0638541728 * b;
	const s = lightness - 0.0894841775 * a - 1.291485548 * b;
	const l3 = l * l * l;
	const m3 = m * m * m;
	const s3 = s * s * s;
	return [
		4.0767416621 * l3 - 3.3077115913 * m3 + 0.2309699292 * s3,
		-1.2684380046 * l3 + 2.6097574011 * m3 - 0.3413193965 * s3,
		-0.0041960863 * l3 - 0.7034186147 * m3 + 1.707614701 * s3
	];
}

const SLACK = 1e-6;
const inGamut = (rgb: Rgb) =>
	rgb[0] >= -SLACK &&
	rgb[0] <= 1 + SLACK &&
	rgb[1] >= -SLACK &&
	rgb[1] <= 1 + SLACK &&
	rgb[2] >= -SLACK &&
	rgb[2] <= 1 + SLACK;

/**
 * The colour at a lightness in a hue (given as its cosine and sine), with as
 * much of the chroma as sRGB can show.
 */
function atLightness(lightness: number, chroma: number, cos: number, sin: number): Rgb {
	const full = fromOklab(lightness, chroma * cos, chroma * sin);
	if (inGamut(full)) return full;
	// Grey always fits; halve the way from it to the full chroma.
	let fits = fromOklab(lightness, 0, 0);
	let low = 0;
	let high = chroma;
	for (let i = 0; i < CHROMA_STEPS; i++) {
		const mid = (low + high) / 2;
		const rgb = fromOklab(lightness, mid * cos, mid * sin);
		if (inGamut(rgb)) {
			low = mid;
			fits = rgb;
		} else {
			high = mid;
		}
	}
	return fits;
}

/** Shades already worked out, by colour. The scale has well under 200 colours. */
const shades = new Map<string, string>();
const KEEP_SHADES = 2000;

/**
 * The lightest shade of a colour's hue that reads on the light card, as
 * `rrggbb`. A colour that already does is returned unchanged.
 */
export function shadeOnLight(color: string): string {
	let shade = shades.get(color);
	if (shade === undefined) {
		if (shades.size >= KEEP_SHADES) shades.clear();
		shade = darkenToRead(color);
		shades.set(color, shade);
	}
	return shade;
}

/** OKLab lightness, a and b of a linear RGB colour. */
function toOklab(r: number, g: number, b: number): Rgb {
	const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
	const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
	const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
	return [
		0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
		1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
		0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s
	];
}

/**
 * OKLab lightness, a and b of an `rrggbb` colour. The distance between two
 * colours there is close to how different they look.
 */
export function oklabOf(color: string): [number, number, number] {
	const [r, g, b] = hexToLinear(color);
	return toOklab(r, g, b);
}

function darkenToRead(color: string): string {
	const [r, g, b] = hexToLinear(color);
	if (luminance([r, g, b]) <= MAX_LUMINANCE) return color;

	// To OKLCH: lightness, chroma, and the hue as a direction.
	const [lightness, a, bb] = toOklab(r, g, b);
	const chroma = Math.hypot(a, bb);
	const cos = chroma > 0 ? a / chroma : 1;
	const sin = chroma > 0 ? bb / chroma : 0;

	// Darker always reads better, so halve the range until it is narrow.
	let dark = 0;
	let light = lightness;
	let shade: Rgb = [0, 0, 0];
	for (let i = 0; i < LIGHTNESS_STEPS; i++) {
		const mid = (dark + light) / 2;
		const rgb = atLightness(mid, chroma, cos, sin);
		if (luminance(rgb) <= MAX_LUMINANCE) {
			dark = mid;
			shade = rgb;
		} else {
			light = mid;
		}
	}
	return linearToHex(shade);
}

/** WCAG contrast of an `rrggbb` colour on the light theme's card, for tests. */
export function contrastOnLightCard(color: string): number {
	return (CARD_LUMINANCE + 0.05) / (luminance(hexToLinear(color)) + 0.05);
}
