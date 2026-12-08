/**
 * The share image for a character page's gradient link (`?gradient`,
 * 1200×630 PNG): the character, and the gradient the Mythic+ scores of the
 * characters on its account light on Raider.IO's score colours. Drawn only for
 * an account whose player did not make their profile private.
 */
import { Canvas, hexToRgb, type Rgb } from './raster';
import { encodePng } from './png';
import { fitText, fontStacks, layoutText, truncateText } from './text';
import { ACCENT, BG, CARD_HEIGHT, CARD_WIDTH, FG, MUTED, PAD } from './theme';
import { rgbAtPlace, type GradientBar } from '$lib/calculations/gradient';
import { gradientShape, points, type GradientShape } from '$lib/calculations/gradientView';
import { shortHash } from '$lib/calculations/shortHash';

export interface GradientCardFacts {
	/** The character: "EU · Tarren Mill", its name and class colour (#rrggbb). */
	eyebrow: string;
	name: string;
	classColor: string;
	/** "5 characters · Mythic+ scores from 1,900 to 3,250" */
	meta: string;
	/** The gradient score as points: "42.7". */
	score: string;
	bar: GradientBar;
	shape: GradientShape;
}

/** What the card says about this character's account. Null without a score to draw. */
export function gradientCardFacts(
	character: { eyebrow: string; name: string; classColor: string },
	scores: readonly number[],
	bar: GradientBar
): GradientCardFacts | null {
	// Whole scores, as the page shows them.
	const whole = scores.filter((score) => score > 0).map((score) => Math.round(score));
	if (whole.length === 0) return null;

	const shape = gradientShape(bar, whole);
	const text = (score: number) => score.toLocaleString('en-US');
	const lowest = Math.min(...whole);
	const highest = Math.max(...whole);
	const meta =
		whole.length === 1
			? `One character · Mythic+ score ${text(highest)}`
			: lowest === highest
				? `${whole.length} characters · Mythic+ score ${text(highest)} each`
				: `${whole.length} characters · Mythic+ scores from ${text(lowest)} to ${text(highest)}`;
	return { ...character, meta, score: points(shape.score), bar, shape };
}

/** Raised when the drawing changes, so images kept from before are not served. */
const DRAWING = 3;

/**
 * A short key that changes whenever the picture would: finished images are
 * kept under it. The colours are part of it, because Raider.IO moves them as
 * a season goes on.
 */
export function gradientCardKey(facts: GradientCardFacts): string {
	return shortHash(
		JSON.stringify([
			DRAWING,
			facts.eyebrow,
			facts.name,
			facts.classColor,
			facts.meta,
			facts.score,
			facts.shape.parts,
			facts.shape.seams,
			facts.shape.marks.map((mark) => mark.place),
			facts.bar.colors.join('')
		])
	);
}

const BAR_TOP = 432;
const BAR_HEIGHT = 88;
const MARK_WIDTH = 4;
const MARK_HEIGHT = 14;
/** The break between two characters' stretches, in pixels. */
const SEAM_WIDTH = 4;

/**
 * The bar is drawn in steps of one flat colour each, because a card has 256
 * colours and the text needs most of them: the background, four inks of 42
 * levels, and 64 + 20 steps make 253. The bar is laid out by colour, so every
 * step is the same small change.
 */
const LIT_STEPS = 64;
/** What is not lit keeps this share of its colour, and so needs fewer steps. */
const UNLIT_STEPS = 20;
const UNLIT_SHOWS = 0.16;

const unlit = (color: Rgb): Rgb => [
	Math.round(BG[0] + (color[0] - BG[0]) * UNLIT_SHOWS),
	Math.round(BG[1] + (color[1] - BG[1]) * UNLIT_SHOWS),
	Math.round(BG[2] + (color[2] - BG[2]) * UNLIT_SHOWS)
];

/** One row of the bar: a palette index for each pixel. */
function barLine(canvas: Canvas, bar: GradientBar, shape: GradientShape, width: number) {
	const line = new Uint8Array(width);
	const litSwatches: number[] = [];
	const unlitSwatches: number[] = [];
	let part = 0;
	for (let x = 0; x < width; x++) {
		const place = (x + 0.5) / width;
		while (part < shape.parts.length && shape.parts[part][1] <= place) part++;
		if (part < shape.parts.length && shape.parts[part][0] <= place) {
			const step = Math.floor(place * LIT_STEPS);
			line[x] = litSwatches[step] ??= canvas.swatch(rgbAtPlace(bar, (step + 0.5) / LIT_STEPS));
		} else {
			const step = Math.floor(place * UNLIT_STEPS);
			line[x] = unlitSwatches[step] ??= canvas.swatch(
				unlit(rgbAtPlace(bar, (step + 0.5) / UNLIT_STEPS))
			);
		}
	}
	for (const seam of shape.seams) {
		const from = Math.round(seam * width - SEAM_WIDTH / 2);
		line.fill(0, Math.max(0, from), Math.min(width, from + SEAM_WIDTH));
	}
	return line;
}

export async function renderGradientCard(facts: GradientCardFacts): Promise<Uint8Array> {
	const { display, bold, regular } = fontStacks();
	const canvas = new Canvas(CARD_WIDTH, CARD_HEIGHT, BG);
	// Four inks for the text; the rest of the palette is the bar's.
	const classInk = canvas.ink(hexToRgb(facts.classColor));
	const fg = canvas.ink(FG);
	const muted = canvas.ink(MUTED);
	const accent = canvas.ink(ACCENT);
	const contentWidth = CARD_WIDTH - PAD * 2;

	canvas.fillRect(0, 0, CARD_WIDTH, 10, classInk);
	layoutText(facts.eyebrow.toUpperCase(), bold, 24, 3).draw(canvas, PAD, 100, accent);
	fitText(facts.name, display, 96, 56, contentWidth).run.draw(canvas, PAD, 188, classInk);

	// The gradient score is the headline.
	layoutText('ACCOUNT GRADIENT', bold, 22, 3).draw(canvas, PAD, 250, muted);
	const score = layoutText(facts.score, display, 112);
	score.draw(canvas, PAD, 352, fg);
	layoutText('of 100', regular, 44).draw(canvas, PAD + score.width + 20, 352, muted);
	truncateText(facts.meta, regular, 28, contentWidth).draw(canvas, PAD, 396, muted);

	// A mark above the bar for each character, at its own colour.
	for (const mark of facts.shape.marks) {
		const x = Math.round(mark.place * contentWidth - MARK_WIDTH / 2);
		canvas.fillRect(
			PAD + Math.min(contentWidth - MARK_WIDTH, Math.max(0, x)),
			BAR_TOP - 4 - MARK_HEIGHT,
			MARK_WIDTH,
			MARK_HEIGHT,
			fg
		);
	}
	canvas.fillRows(PAD, BAR_TOP, barLine(canvas, facts.bar, facts.shape, contentWidth), BAR_HEIGHT);

	layoutText(
		'Each character on the account lights a stretch of Raider.IO’s score colours.',
		regular,
		24
	).draw(canvas, PAD, 584, muted);
	const site = layoutText('mrmythical.com', bold, 24);
	site.draw(canvas, CARD_WIDTH - PAD - site.width, 584, muted);

	return encodePng(canvas);
}
