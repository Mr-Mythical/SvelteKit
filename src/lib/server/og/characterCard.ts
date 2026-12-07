/**
 * The share image for a character page (1200×630 PNG, the size link previews
 * on Discord, X and others expect): name, score, weekly gain, rank and the
 * next key to run.
 */
import { Canvas, hexToRgb, type Rgb } from './raster';
import { encodePng } from './png';
import { fitText, fontStacks, layoutText, truncateText } from './text';
import { nextMilestone } from '$lib/calculations/characterProfile';
import { planKeysForGoal } from '$lib/calculations/goalPlan';
import { getClassColor } from '$lib/ui/classColors';
import { rankLine } from '$lib/calculations/characterRanks';
import { scoreColor, type ScoreTiers } from '$lib/calculations/scoreColor';
import type { CharacterProfile } from '../characterProfile';

export const CARD_WIDTH = 1200;
export const CARD_HEIGHT = 630;

export interface CardFacts {
	name: string;
	/** "EU · Tarren Mill" */
	eyebrow: string;
	/** "Fire Mage · <Guild> · 292 item level" */
	meta: string;
	classColor: string;
	score: number | null;
	/** Raider.IO's colour for the score, as #rrggbb. Null draws it in the text colour. */
	scoreColor: string | null;
	weekGain: number | null;
	rank: string | null;
	next: { dungeon: string; level: number; gain: number } | null;
}

export function cardFacts(profile: CharacterProfile, scoreTiers?: ScoreTiers | null): CardFacts {
	const { armory, score, runs, hasMythicPlus, ranks } = profile.data;
	const region = profile.key.region.toUpperCase();
	const spec = [armory.activeSpec, armory.characterClass].filter(Boolean).join(' ');
	const meta = [
		spec,
		armory.guild ? `<${armory.guild.name}>` : '',
		armory.equippedItemLevel ? `${armory.equippedItemLevel} item level` : ''
	].filter(Boolean);

	let next: CardFacts['next'] = null;
	if (hasMythicPlus) {
		const runTotal = runs.reduce((sum, r) => sum + r.score, 0);
		const step = planKeysForGoal(runs, runTotal + (nextMilestone(score) - score)).steps[0];
		if (step) next = { dungeon: step.dungeon, level: step.toLevel, gain: step.gain };
	}

	// The realm is in the eyebrow already, and the full line doesn't fit beside the next key.
	const rank =
		hasMythicPlus && ranks
			? rankLine(
					ranks,
					{
						region: profile.key.region,
						realmName: armory.realm,
						className: armory.characterClass
					},
					{ realm: false }
				)
			: null;

	return {
		name: armory.name,
		eyebrow: `${region} · ${armory.realm}`,
		meta: meta.join(' · '),
		classColor: getClassColor(armory.characterClass, '#fffaf5'),
		score: hasMythicPlus ? score : null,
		scoreColor: hasMythicPlus ? scoreColor(scoreTiers, score) : null,
		weekGain: profile.week && profile.week.gain !== 0 ? profile.week.gain : null,
		rank,
		next
	};
}

// Site palette, dark theme.
const BG: Rgb = hexToRgb('#110a0b');
const FG: Rgb = hexToRgb('#fffaf5');
const MUTED: Rgb = hexToRgb('#c2a3a3');
const ACCENT: Rgb = hexToRgb('#ed5e7b');
const RULE: Rgb = hexToRgb('#3b2326');

const PAD = 72;
const RIGHT_COL = 740;

/** True when every character of the name has a glyph in the bundled fonts. */
export function canRenderName(name: string): boolean {
	return layoutText(name, fontStacks().display, 32).complete;
}

export async function renderCharacterCard(facts: CardFacts): Promise<Uint8Array> {
	const { display, bold, regular } = fontStacks();
	const canvas = new Canvas(CARD_WIDTH, CARD_HEIGHT, BG);
	const classInk = canvas.ink(hexToRgb(facts.classColor));
	const fg = canvas.ink(FG);
	const muted = canvas.ink(MUTED);
	const accent = canvas.ink(ACCENT);
	const rule = canvas.ink(RULE);
	const contentWidth = CARD_WIDTH - PAD * 2;

	canvas.fillRect(0, 0, CARD_WIDTH, 10, classInk);

	layoutText(facts.eyebrow.toUpperCase(), bold, 24, 3).draw(canvas, PAD, 116, accent);
	fitText(facts.name, display, 112, 64, contentWidth).run.draw(canvas, PAD, 220, classInk);
	truncateText(facts.meta, regular, 30, contentWidth).draw(canvas, PAD, 274, muted);

	canvas.fillRect(PAD, 314, contentWidth, 2, rule);

	// Score in its Raider.IO colour (the card is dark, so the colour as it is),
	// with this week's gain beside it.
	layoutText('MYTHIC+ SCORE', bold, 22, 3).draw(canvas, PAD, 378, muted);
	const score = layoutText(facts.score === null ? '—' : facts.score.toFixed(0), display, 140);
	const scoreInk =
		facts.score !== null && facts.scoreColor ? canvas.ink(hexToRgb(facts.scoreColor)) : fg;
	score.draw(canvas, PAD, 505, scoreInk);
	if (facts.weekGain !== null) {
		const x = PAD + score.width + 28;
		const sign = facts.weekGain > 0 ? '+' : '';
		layoutText(`${sign}${facts.weekGain.toFixed(0)}`, bold, 40).draw(canvas, x, 458, accent);
		layoutText('this week', regular, 24).draw(canvas, x, 494, muted);
	}

	if (facts.rank) {
		truncateText(facts.rank, regular, 26, RIGHT_COL - PAD - 20).draw(canvas, PAD, 572, muted);
	}

	// The next key worth running.
	if (facts.next) {
		const width = CARD_WIDTH - PAD - RIGHT_COL;
		layoutText('NEXT KEY', bold, 22, 3).draw(canvas, RIGHT_COL, 378, muted);
		fitText(facts.next.dungeon, display, 50, 30, width).run.draw(canvas, RIGHT_COL, 440, fg);
		truncateText(
			`+${facts.next.level} for +${facts.next.gain.toFixed(0)} score`,
			bold,
			32,
			width
		).draw(canvas, RIGHT_COL, 490, accent);
	}

	const site = layoutText('mrmythical.com', bold, 24);
	site.draw(canvas, CARD_WIDTH - PAD - site.width, 572, muted);

	return encodePng(canvas);
}
