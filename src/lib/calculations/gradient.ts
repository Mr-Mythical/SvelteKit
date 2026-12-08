/**
 * Gradient Grinder: how much of Raider.IO's score colours an account's
 * characters light.
 *
 * The bar is Raider.IO's scale laid out by colour: every visible change
 * takes the same room, so the pale lower half of the score range (white to
 * green) is about a fifth of the bar. Each character lights one stretch of
 * the bar, ending at its own colour. A full bar takes FULL_BAR_CHARACTERS of
 * them.
 *
 * A character whose stretch a better character already lit takes the highest
 * free stretch below it. So two characters never count for the same colour,
 * and a higher score never makes a gradient worse.
 *
 * Colour is worth more further up the bar: 1 at the lowest colour, rising
 * evenly to TOP_WORTH at the highest. The gradient score is the worth of
 * everything lit as a share of the whole bar.
 */
import { oklabOf, type ScoreTiers } from './scoreColor';

/** Characters it takes to light the whole bar. */
export const FULL_BAR_CHARACTERS = 13;
/** How many times more the highest colour is worth than the lowest. */
export const TOP_WORTH = 5;

/** The share of the bar one character lights. */
export const STRETCH = 1 / FULL_BAR_CHARACTERS;
/** What rounding leaves at the bottom of a full bar; less than this is not lit. */
export const LEFTOVER = 1e-9;

export interface GradientBar {
	/** Tier scores, lowest first. */
	readonly scores: readonly number[];
	/** Tier colours as `rrggbb`, lowest first. */
	readonly colors: readonly string[];
	/** Where each tier stands on the bar: 0 at the lowest colour, 1 at the highest. */
	readonly places: readonly number[];
}

const bars = new WeakMap<ScoreTiers, GradientBar | null>();

/**
 * The bar for a colour scale: each tier placed by how far its colour is
 * along the scale (OKLab distance). Null without a scale of two colours or
 * more.
 */
export function gradientBar(tiers: ScoreTiers | null | undefined): GradientBar | null {
	if (!tiers || tiers.length < 2) return null;
	const known = bars.get(tiers);
	if (known !== undefined) return known;

	const sorted = [...tiers].sort((a, b) => a[0] - b[0]);
	const labs = sorted.map((tier) => oklabOf(tier[1]));
	const along = [0];
	for (let i = 1; i < labs.length; i++) {
		const step = Math.hypot(
			labs[i][0] - labs[i - 1][0],
			labs[i][1] - labs[i - 1][1],
			labs[i][2] - labs[i - 1][2]
		);
		along.push(along[i - 1] + step);
	}
	const length = along[along.length - 1];
	const bar: GradientBar | null =
		length > 0
			? {
					scores: sorted.map((tier) => tier[0]),
					colors: sorted.map((tier) => tier[1]),
					places: along.map((distance) => distance / length)
				}
			: null;
	bars.set(tiers, bar);
	return bar;
}

/** Index of the last entry that is not above `value` (the list rises; the first entry is not above it). */
function lastNotAbove(list: readonly number[], value: number): number {
	let low = 0;
	let high = list.length - 1;
	while (low < high) {
		const mid = (low + high + 1) >> 1;
		if (list[mid] <= value) low = mid;
		else high = mid - 1;
	}
	return low;
}

/** Where a score stands on the bar. A score under the scale stands at 0, one above it at 1. */
export function placeOf(bar: GradientBar, score: number): number {
	const { scores, places } = bar;
	const last = scores.length - 1;
	if (!(score > scores[0])) return 0;
	if (score >= scores[last]) return 1;
	const i = lastNotAbove(scores, score);
	const part = (score - scores[i]) / (scores[i + 1] - scores[i]);
	return places[i] + part * (places[i + 1] - places[i]);
}

/** The score that stands at a place on the bar. */
export function scoreAtPlace(bar: GradientBar, place: number): number {
	const { scores, places } = bar;
	const last = scores.length - 1;
	if (!(place > 0)) return scores[0];
	if (place >= 1) return scores[last];
	const i = Math.min(lastNotAbove(places, place), last - 1);
	const room = places[i + 1] - places[i];
	const part = room > 0 ? (place - places[i]) / room : 0;
	return scores[i] + part * (scores[i + 1] - scores[i]);
}

/** The colour at a place on the bar, as `rrggbb`. */
export function colorAtPlace(bar: GradientBar, place: number): string {
	return bar.colors[lastNotAbove(bar.places, Math.min(1, Math.max(0, place)))];
}

/**
 * The colour at a place on the bar as red, green and blue, blended between
 * the tiers around it the way the CSS gradient blends them.
 */
export function rgbAtPlace(bar: GradientBar, place: number): [number, number, number] {
	const { places, colors } = bar;
	const at = Math.min(1, Math.max(0, place));
	const i = Math.min(lastNotAbove(places, at), places.length - 2);
	const room = places[i + 1] - places[i];
	const part = room > 0 ? Math.min(1, (at - places[i]) / room) : 0;
	const low = parseInt(colors[i], 16);
	const high = parseInt(colors[i + 1], 16);
	const blend = (shift: number) => {
		const from = (low >> shift) & 255;
		return Math.round(from + (((high >> shift) & 255) - from) * part);
	};
	return [blend(16), blend(8), blend(0)];
}

/**
 * The bar, or the part of it between two places, as a CSS gradient that
 * fills an element from left to right.
 */
export function barGradient(bar: GradientBar, from = 0, to = 1): string {
	const stops = [`#${colorAtPlace(bar, from)} 0%`];
	const room = to - from;
	if (room > 0) {
		for (let i = 0; i < bar.places.length; i++) {
			const place = bar.places[i];
			if (place <= from || place >= to) continue;
			stops.push(`#${bar.colors[i]} ${(((place - from) / room) * 100).toFixed(2)}%`);
		}
	}
	stops.push(`#${colorAtPlace(bar, to)} 100%`);
	return `linear-gradient(90deg, ${stops.join(', ')})`;
}

const worthUpTo = (place: number) => place + ((TOP_WORTH - 1) * place * place) / 2;

/** The share of the whole bar's worth that lies between two places. */
export function worthBetween(from: number, to: number): number {
	return (worthUpTo(to) - worthUpTo(from)) / worthUpTo(1);
}

export interface Stretch {
	/** Position of the character in the list of scores given. */
	index: number;
	score: number;
	/** Where the character itself stands on the bar. */
	own: number;
	/** The part of the bar it lights. Empty (`from` equals `to`) when none is left for it. */
	from: number;
	to: number;
	/** The share of the bar's worth it lights. */
	worth: number;
}

type Scores = readonly (number | null | undefined)[];

/**
 * What each character lights, highest score first. Characters without a
 * score are left out.
 */
export function stretches(bar: GradientBar, scores: Scores): Stretch[] {
	const ranked: { score: number; index: number }[] = [];
	scores.forEach((score, index) => {
		if (typeof score === 'number' && Number.isFinite(score) && score > 0) {
			ranked.push({ score, index });
		}
	});
	ranked.sort((a, b) => b.score - a.score || a.index - b.index);

	// The top of the bar that is still free for the next character.
	let free = 1;
	return ranked.map(({ score, index }) => {
		const own = placeOf(bar, score);
		// What rounding leaves at the bottom of a full bar is not a stretch.
		const top = Math.min(own, free);
		const to = top > LEFTOVER ? top : 0;
		const from = Math.max(0, to - STRETCH);
		free = top - STRETCH;
		return { index, score, own, from, to, worth: worthBetween(from, to) };
	});
}

/** The lit parts of the bar, lowest first, with stretches that touch joined. */
export function litParts(lit: readonly Stretch[]): [from: number, to: number][] {
	const parts: [number, number][] = [];
	const rising = lit.filter((s) => s.to > s.from).sort((a, b) => a.from - b.from);
	for (const stretch of rising) {
		const last = parts[parts.length - 1];
		if (last && stretch.from <= last[1] + 1e-9) last[1] = Math.max(last[1], stretch.to);
		else parts.push([stretch.from, stretch.to]);
	}
	return parts;
}

/** The gradient score of a list of character scores: 0 with nothing lit, 1 for the whole bar. */
export function gradientScore(bar: GradientBar, scores: Scores): number {
	return stretches(bar, scores).reduce((sum, stretch) => sum + stretch.worth, 0);
}

export interface LadderStep {
	from: number;
	to: number;
	fromScore: number;
	/** A character at this score or above lights the whole step. */
	toScore: number;
	worth: number;
}

/** The stretches of a full bar, highest first: one character at the top of each lights it all. */
export function ladder(bar: GradientBar): LadderStep[] {
	return Array.from({ length: FULL_BAR_CHARACTERS }, (_, i) => {
		const from = (FULL_BAR_CHARACTERS - 1 - i) * STRETCH;
		const to = i === 0 ? 1 : from + STRETCH;
		return {
			from,
			to,
			fromScore: scoreAtPlace(bar, from),
			toScore: scoreAtPlace(bar, to),
			worth: worthBetween(from, to)
		};
	});
}

/** What the gradient gains when the character at `index` reaches `score`. */
export function gainAt(bar: GradientBar, scores: Scores, index: number, score: number): number {
	const after = scores.slice();
	after[index] = score;
	return gradientScore(bar, after) - gradientScore(bar, scores);
}

/** What the gradient gains from one more character with this score. */
export function gainFromNew(bar: GradientBar, scores: Scores, score: number): number {
	return gradientScore(bar, [...scores, score]) - gradientScore(bar, scores);
}

export interface Push {
	/** Position of the character in the list of scores given. */
	index: number;
	from: number;
	to: number;
	gain: number;
}

/** Scores a push is tried at: every PUSH_STEP points, up to PUSH_REACH above the character. */
const PUSH_STEP = 20;
const PUSH_REACH = 400;
/** A push goes as far as its gain per point stays at this share of the character's best. */
const PUSH_KEEPS = 0.9;
/**
 * The best gain per point is read this far from the character or further:
 * closer by, one step of the colour scale sways it.
 */
const PUSH_STEADY = 60;

/**
 * The push that pays best for each point of score: which character to take
 * to which score. A character's target is as far as its points keep paying
 * about as well as they do at their best. They pay less once the character
 * under it has its own colour, and nothing while it climbs through the
 * colour of the character above it. The character with the most gain per
 * point wins. Null when no push within reach adds anything.
 */
export function bestPush(bar: GradientBar, scores: Scores): Push | null {
	const top = bar.scores[bar.scores.length - 1];
	const now = gradientScore(bar, scores);
	let best: Push | null = null;
	let bestRate = 0;

	for (let index = 0; index < scores.length; index++) {
		const score = scores[index];
		if (typeof score !== 'number' || !Number.isFinite(score) || score <= 0 || score >= top)
			continue;
		const targets: number[] = [];
		const first = (Math.floor(score / PUSH_STEP) + 1) * PUSH_STEP;
		for (let target = first; target <= score + PUSH_REACH && target < top; target += PUSH_STEP) {
			targets.push(target);
		}
		if (score + PUSH_REACH >= top) targets.push(top);

		const after = scores.slice();
		const gains = targets.map((target) => {
			after[index] = target;
			return gradientScore(bar, after) - now;
		});
		// Gain per point from where the character stands to each target.
		const rates = gains.map((gain, k) => gain / (targets[k] - score));
		const steady = rates.filter((_, k) => targets[k] - score >= PUSH_STEADY);
		const fastest = Math.max(...(steady.length ? steady : rates));
		if (!(fastest > 1e-9)) continue;
		let end = rates.length - 1;
		while (rates[end] < fastest * PUSH_KEEPS) end--;
		if (rates[end] > bestRate) {
			bestRate = rates[end];
			best = { index, from: score, to: targets[end], gain: gains[end] };
		}
	}
	return best;
}
