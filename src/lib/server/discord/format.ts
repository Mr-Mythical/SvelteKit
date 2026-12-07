/**
 * Pure message formatting for the Discord bot. No I/O here so the wording can
 * be unit-tested.
 */
import type { GoalPlan } from '$lib/calculations/goalPlan';
import type { KeystoneBreakdown } from '$lib/calculations/keystoneCalculations';
import { SITE_ORIGIN } from '$lib/seo';

const MAX_STEPS_SHOWN = 5;
const MAX_MESSAGE_LEN = 1900;

/** Remove anything that could ping or break formatting from user-typed text. */
export function cleanText(input: string, maxLength = 40): string {
	return input
		.replace(/[@`*_~|<>\\[\]()#:]/g, '')
		.trim()
		.slice(0, maxLength);
}

export function capitalize(name: string): string {
	return name.charAt(0).toUpperCase() + name.slice(1);
}

function realmLabel(slug: string): string {
	return slug.split('-').map(capitalize).join(' ');
}

export function calculatorUrl(params: Record<string, string | number>): string {
	const query = new URLSearchParams(
		Object.entries(params).map(([key, value]) => [key, String(value)])
	);
	return `${SITE_ORIGIN}/rating-calculator?${query}`;
}

export function formatScoreBreakdown(target: number, breakdown: KeystoneBreakdown[]): string {
	if (breakdown.length === 0) {
		return `No keys needed for a score of ${target}.`;
	}
	const keys = breakdown
		.slice()
		.sort((a, b) => b.level - a.level)
		.map((row) => `${row.count} × **+${row.level}**`)
		.join(', ');
	return (
		`**${target}** score: time ${keys} across the 8 dungeons.\n` +
		`Tune it per dungeon: <${calculatorUrl({ score: target })}>`
	);
}

export function formatPlanSteps(plan: GoalPlan): string {
	if (plan.steps.length === 0) return 'No higher keys to suggest.';
	const shown = plan.steps
		.slice(0, MAX_STEPS_SHOWN)
		.map((step) => `**+${step.toLevel}** ${step.shortName} (+${step.gain.toFixed(0)})`);
	const extra = plan.steps.length - shown.length;
	let line = shown.join(' · ');
	if (extra > 0) line += ` · and ${extra} more`;
	if (!plan.reachable) line += "\nThis target is beyond the planner's key range.";
	return line;
}

export interface GoalLine {
	characterName: string;
	realm: string;
	region: string;
	score: number;
	targetScore: number;
	/** Score gained over the comparison period, when known. */
	gain: number | null;
	/** Wording for the comparison period, e.g. "last week". */
	gainLabel: string;
	/** Null when runs could not be loaded. */
	plan: GoalPlan | null;
}

export function formatGoalLine(goal: GoalLine): string {
	const who = `**${capitalize(goal.characterName)}** · ${realmLabel(goal.realm)} ${goal.region.toUpperCase()}`;
	const gain =
		goal.gain !== null && goal.gain > 0 ? `, +${goal.gain.toFixed(0)} ${goal.gainLabel}` : '';
	const remaining = goal.targetScore - goal.score;

	if (remaining <= 0) {
		return `${who}: ${goal.score.toFixed(0)}, goal of ${goal.targetScore} reached${gain}.`;
	}

	const head = `${who}: ${goal.score.toFixed(0)} → ${goal.targetScore} (${Math.ceil(remaining)} to go${gain})`;
	const keys = goal.plan
		? `Keys to time: ${formatPlanSteps(goal.plan)}`
		: 'Runs unavailable right now.';
	return `${head}\n${keys}`;
}

export function formatGoalDigest(intro: string, goals: GoalLine[], footer: string): string {
	const parts = [intro, ...goals.map(formatGoalLine)];
	let message = parts.join('\n\n');
	// Drop goals from the end rather than cutting one in half.
	while (message.length + footer.length + 2 > MAX_MESSAGE_LEN && parts.length > 2) {
		parts.pop();
		message = parts.join('\n\n');
	}
	return `${message}\n\n${footer}`.slice(0, 2000);
}
