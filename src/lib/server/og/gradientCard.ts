/**
 * The share image for a player profile (1200×630 PNG): the BattleTag and the
 * gradient the account's characters light on Raider.IO's score colours.
 */
import { Canvas, type Rgb } from './raster';
import { encodePng } from './png';
import { fitText, fontStacks, layoutText, truncateText } from './text';
import { ACCENT, BG, CARD_HEIGHT, CARD_WIDTH, FG, MUTED, PAD } from './theme';
import { rgbAtPlace, type GradientBar } from '$lib/calculations/gradient';
import { gradientShape, points, type GradientShape } from '$lib/calculations/gradientView';
import { parseBattletag } from '$lib/calculations/publicProfile';
import { shortHash } from '$lib/calculations/shortHash';

export interface GradientCardFacts {
	/** "Thrall" of Thrall#1234. */
	name: string;
	/** "#1234", drawn beside the name in the soft colour. */
	number: string;
	/** "9 max-level characters · highest score 3,412 · main Thrall" */
	meta: string;
	/** The gradient score as points: "42.7". */
	score: string;
	bar: GradientBar;
	shape: GradientShape;
}

interface ProfileCharacter {
	name: string;
	href: string;
	score: number | null;
}

/**
 * What the card says about a profile. Null for a BattleTag that can't be
 * read. The characters come as the profile has them: highest score first.
 */
export function gradientCardFacts(
	profile: {
		battletag: string;
		characters: readonly ProfileCharacter[];
		/** The page of the main character the player picked. */
		main: string | null;
	},
	bar: GradientBar
): GradientCardFacts | null {
	const tag = parseBattletag(profile.battletag);
	if (!tag) return null;

	// Whole scores, as the profile page shows them.
	const scores = profile.characters
		.filter((c) => c.score !== null && c.score > 0)
		.map((c) => Math.round(c.score ?? 0));
	const shape = gradientShape(bar, scores);
	const total = profile.characters.length;
	const main = profile.characters.find((c) => c.href === profile.main);
	const meta = total
		? [
				`${total} max-level ${total === 1 ? 'character' : 'characters'}`,
				scores.length
					? `highest score ${Math.max(...scores).toLocaleString('en-US')}`
					: 'no Mythic+ score this season yet',
				main ? `main ${main.name}` : ''
			].filter(Boolean)
		: ['No max-level characters yet'];

	return {
		name: tag.name,
		number: `#${tag.number}`,
		meta: meta.join(' · '),
		score: points(shape.score),
		bar,
		shape
	};
}

/** Raised when the drawing changes, so images kept from before are not served. */
const DRAWING = 1;

/**
 * A short key that changes whenever the picture would: finished images are
 * kept under it, so a kept image never shows more than the profile does now.
 */
export function gradientCardKey(facts: GradientCardFacts): string {
	return shortHash(
		JSON.stringify([
			DRAWING,
			facts.name,
			facts.number,
			facts.meta,
			facts.score,
			facts.shape.parts,
			facts.shape.seams,
			facts.shape.marks.map((mark) => mark.place),
			facts.bar.colors.join('')
		])
	);
}

const BAR_TOP = 456;
const BAR_HEIGHT = 84;
const MARK_WIDTH = 4;
const MARK_HEIGHT = 14;
/** The break between two characters' stretches, in pixels. */
const SEAM_WIDTH = 4;

/**
 * The bar is drawn in steps of one flat colour each, because a card has 256
 * colours and the text needs half of them: the background, three inks of 42
 * levels, and 96 + 32 steps make 255. The bar is laid out by colour, so every
 * step is the same small change.
 */
const LIT_STEPS = 96;
/** What is not lit keeps this share of its colour, and so needs fewer steps. */
const UNLIT_STEPS = 32;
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
	// Three inks for the text; the rest of the palette is the bar's.
	const fg = canvas.ink(FG);
	const muted = canvas.ink(MUTED);
	const accent = canvas.ink(ACCENT);
	const contentWidth = CARD_WIDTH - PAD * 2;

	layoutText('MYTHIC+ PROFILE', bold, 24, 3).draw(canvas, PAD, 96, accent);

	// The BattleTag at one size, its number in the soft colour.
	const { size } = fitText(`${facts.name}${facts.number}`, display, 104, 56, contentWidth);
	const name = layoutText(facts.name, display, size);
	name.draw(canvas, PAD, 196, fg);
	layoutText(facts.number, display, size).draw(canvas, PAD + name.width, 196, muted);
	truncateText(facts.meta, regular, 30, contentWidth).draw(canvas, PAD, 248, muted);

	layoutText('GRADIENT SCORE', bold, 22, 3).draw(canvas, PAD, 322, muted);
	const score = layoutText(facts.score, display, 96);
	score.draw(canvas, PAD, 414, fg);
	layoutText('of 100', regular, 36).draw(canvas, PAD + score.width + 18, 414, muted);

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

	layoutText('Each character lights a stretch of Raider.IO’s score colours.', regular, 24).draw(
		canvas,
		PAD,
		584,
		muted
	);
	const site = layoutText('mrmythical.com', bold, 24);
	site.draw(canvas, CARD_WIDTH - PAD - site.width, 584, muted);

	return encodePng(canvas);
}
