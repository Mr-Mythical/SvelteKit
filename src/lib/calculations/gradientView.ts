/**
 * What the Gradient Grinder page shows for a list of scores, worked out with
 * the rules in ./gradient. Points are shares of the bar's worth times 100: a
 * full bar is 100 points.
 */
import {
	barGradient,
	bestPush,
	gainAt,
	gainFromNew,
	litParts,
	placeOf,
	scoreAtPlace,
	stretches,
	type GradientBar,
	type Stretch
} from './gradient';
import { KEYSTONE_ACHIEVEMENTS } from './titleCutoff';

/** Scores read from a text field or a link, at most. */
export const MAX_TYPED_SCORES = 40;
const MAX_SCORE = 9999;

/**
 * The scores in typed text: "3250, 2900 2,650" gives 3250, 2900 and 2650. A
 * comma between one digit and three is read as a thousands separator.
 */
export function parseScores(text: string | null | undefined): number[] {
	if (!text) return [];
	// The character before the digit is taken along instead of looked behind
	// at: Safari before 16.4 cannot parse a lookbehind at all.
	const plain = text.replace(/(^|[^\d.])(\d),(\d{3})(?!\d)/g, '$1$2$3');
	return (plain.match(/\d+(?:\.\d+)?/g) ?? [])
		.map(Number)
		.filter((score) => score > 0 && score <= MAX_SCORE)
		.slice(0, MAX_TYPED_SCORES);
}

/** Scores as they go in a link or a text field: whole numbers with commas between. */
export function scoresText(
	scores: readonly (number | null | undefined)[],
	separator = ', '
): string {
	return scores
		.filter((score): score is number => typeof score === 'number' && score > 0)
		.map((score) => Math.round(score))
		.join(separator);
}

/** A worth or a gain as points: 0.0664 is "6.6". */
export function points(share: number): string {
	return (Math.round(share * 1000) / 10).toFixed(1);
}

/** A gain as points with its sign: "+6.6". */
export function gainPoints(share: number): string {
	return `+${points(Math.max(0, share))}`;
}

export interface CharacterLight {
	/** Position in the list of scores given. */
	index: number;
	score: number;
	/** What it lights, as scores. Null when no colour was left for it. */
	lights: { from: number; to: number; css: string } | null;
	/** The share of the bar's worth it lights. */
	worth: number;
	/** A higher character lit its own colours, so it lights the next free ones below. */
	below: boolean;
	/** What 100 more score would add to the gradient. */
	next: number;
}

export interface NewCharacter {
	label: string;
	score: number;
	gain: number;
}

/** The picture of a gradient: what is lit and what that is worth. */
export interface GradientShape {
	/** The gradient score as a share: 0 with nothing lit, 1 for the whole bar. */
	score: number;
	/** Lit parts of the bar, lowest first. */
	parts: [from: number, to: number][];
	/** Places inside a lit part where one character's stretch ends and the next begins. */
	seams: number[];
	/** Where each character with a score stands, with its position in the list. */
	marks: { index: number; place: number }[];
}

export interface GradientView extends GradientShape {
	/** One entry per score given, in that order; null where there is no score. */
	characters: (CharacterLight | null)[];
	/** How many characters light something. */
	lighting: number;
	/** The push that pays best per point of score, if any adds something. */
	push: { index: number; from: number; to: number; gain: number } | null;
	/** What another character at each of these scores would add. */
	added: NewCharacter[];
}

/** The Keystone achievements a new character is measured at, lowest first. */
const NEW_CHARACTER_ACHIEVEMENTS = ['Keystone Master', 'Keystone Hero', 'Keystone Legend'];

/**
 * Their scores, from the one list in titleCutoff, so a season that moves a
 * threshold is a change in one place.
 */
export const NEW_CHARACTER_SCORES: readonly Omit<NewCharacter, 'gain'>[] =
	NEW_CHARACTER_ACHIEVEMENTS.flatMap((name) => {
		const achievement = KEYSTONE_ACHIEVEMENTS.find((a) => a.name === name);
		return achievement ? [{ label: name, score: achievement.score }] : [];
	});

const STEP = 100;
const TOUCH = 1e-9;

function shapeOf(lit: readonly Stretch[]): GradientShape {
	const parts = litParts(lit);
	const seams: number[] = [];
	let score = 0;
	for (const stretch of lit) {
		score += stretch.worth;
		// The bottom of a stretch is a seam when the lit part goes on under it.
		if (
			stretch.to > stretch.from &&
			parts.some(([from, to]) => stretch.from > from + TOUCH && stretch.from < to)
		) {
			seams.push(stretch.from);
		}
	}
	return {
		score,
		parts,
		seams,
		marks: lit.map((stretch) => ({ index: stretch.index, place: stretch.own }))
	};
}

/**
 * The picture alone, without what each character lights and the advice: for
 * the places that only draw a gradient, such as a share image or a list of
 * players.
 */
export function gradientShape(
	bar: GradientBar,
	scores: readonly (number | null | undefined)[]
): GradientShape {
	return shapeOf(stretches(bar, scores));
}

export function gradientView(
	bar: GradientBar,
	scores: readonly (number | null | undefined)[]
): GradientView {
	const lit = stretches(bar, scores);
	const characters: (CharacterLight | null)[] = scores.map(() => null);
	let lighting = 0;
	for (const stretch of lit) {
		const lights = stretch.to > stretch.from;
		if (lights) lighting += 1;
		characters[stretch.index] = {
			index: stretch.index,
			score: stretch.score,
			lights: lights
				? {
						from: scoreAtPlace(bar, stretch.from),
						to: scoreAtPlace(bar, stretch.to),
						css: barGradient(bar, stretch.from, stretch.to)
					}
				: null,
			worth: stretch.worth,
			below: stretch.to < stretch.own - TOUCH,
			next: gainAt(bar, scores, stretch.index, stretch.score + STEP)
		};
	}
	return {
		...shapeOf(lit),
		characters,
		lighting,
		push: bestPush(bar, scores),
		added: NEW_CHARACTER_SCORES.map((target) => ({
			...target,
			gain: gainFromNew(bar, scores, target.score)
		}))
	};
}

/** The unlit parts of the bar, lowest first: what is left between the lit ones. */
export function unlitParts(parts: readonly [number, number][]): [from: number, to: number][] {
	const unlit: [number, number][] = [];
	let from = 0;
	for (const [start, end] of parts) {
		if (start > from + TOUCH) unlit.push([from, start]);
		from = Math.max(from, end);
	}
	if (from < 1 - TOUCH) unlit.push([from, 1]);
	return unlit;
}

export interface AxisMark {
	score: number;
	place: number;
	/** Also shown on a narrow bar, where fewer labels fit. */
	narrow: boolean;
}

const AXIS_STEP = 500;
/** Least room between two labels, as a share of the bar. */
const AXIS_GAP = 0.07;
const AXIS_GAP_NARROW = 0.16;

/**
 * Score labels under the bar: both ends of the scale and the round scores
 * between them that have room, the higher ones first.
 */
export function axisMarks(bar: GradientBar): AxisMark[] {
	const bottom = bar.scores[0];
	const top = bar.scores[bar.scores.length - 1];
	const round: number[] = [];
	for (let score = Math.floor(top / AXIS_STEP) * AXIS_STEP; score > bottom; score -= AXIS_STEP) {
		if (score < top) round.push(score);
	}
	const pick = (gap: number) => {
		const kept = [0, 1];
		const scores = new Set([bottom, top]);
		for (const score of round) {
			const place = placeOf(bar, score);
			if (kept.every((other) => Math.abs(other - place) >= gap)) {
				kept.push(place);
				scores.add(score);
			}
		}
		return scores;
	};
	const wide = pick(AXIS_GAP);
	const narrow = pick(AXIS_GAP_NARROW);
	return [...wide]
		.sort((a, b) => a - b)
		.map((score) => ({ score, place: placeOf(bar, score), narrow: narrow.has(score) }));
}
