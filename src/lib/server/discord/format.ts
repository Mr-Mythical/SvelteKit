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

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "2 Dec", in UTC so the server's locale and zone don't matter. */
export function dayMonth(date: Date): string {
	return `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]}`;
}

function score(n: number): string {
	return Math.round(n).toLocaleString('en-US');
}

export interface GuildWeekly {
	guildName: string;
	realmName: string;
	region: string;
	/** Start of the week the gains are from. */
	weekOf: Date;
	gainers: { displayName: string; weekGain: number | null; score: number }[];
	top: { displayName: string; score: number }[];
	url: string;
}

/** The weekly guild leaderboard posted to a Discord channel after each reset. */
export function formatGuildWeekly(week: GuildWeekly): string {
	const lines = [
		`**${cleanText(week.guildName)}** · ${cleanText(week.realmName)} ${week.region.toUpperCase()} · Mythic+ week of ${dayMonth(week.weekOf)}`,
		'',
		'**Biggest gains**'
	];
	const gainers = week.gainers.filter((g) => g.weekGain !== null && g.weekGain > 0);
	if (gainers.length === 0) {
		lines.push('No score gained that week.');
	} else {
		gainers.forEach((g, i) =>
			lines.push(
				`${i + 1}. ${cleanText(g.displayName, 24)} **+${score(g.weekGain!)}** (${score(g.score)})`
			)
		);
	}
	lines.push('', '**Top scores**');
	if (week.top.length === 0) {
		lines.push('No member has a Mythic+ score yet.');
	} else {
		week.top.forEach((t, i) =>
			lines.push(`${i + 1}. ${cleanText(t.displayName, 24)} ${score(t.score)}`)
		);
	}
	const footer = `Full leaderboard and the keys that help the most members: <${week.url}>`;
	return `${lines.join('\n').slice(0, MAX_MESSAGE_LEN - footer.length - 2)}\n\n${footer}`;
}

export interface TeamWeek {
	teamName: string;
	level: number;
	/** True when the team's owner picked the level; otherwise it was suggested from the group's runs. */
	levelChosen: boolean;
	members: { name: string; score: number }[];
	/** Display names of characters that could not be looked up. */
	missing: string[];
	/** Dungeons ranked by total gain, best first, as from `teamGainsAtLevel`. */
	rows: { dungeon: string; total: number; gainers: number }[];
	url: string;
}

const TEAM_NEXT_SHOWN = 2;

function players(n: number): string {
	return n === 1 ? '1 player' : `${n} players`;
}

/** A saved team's best key for the week, for `/team`. */
export function formatTeamWeek(week: TeamWeek): string {
	const how = week.levelChosen ? '' : " (suggested from the group's runs)";
	const lines = [`**${cleanText(week.teamName)}** · best keys at **+${week.level}**${how}`];
	const gaining = week.rows.filter((row) => row.total > 0);
	if (gaining.length === 0) {
		lines.push(`Nobody gains score at +${week.level}. Try a higher key.`);
	} else {
		const [best, ...rest] = gaining;
		lines.push(
			`Run **${best.dungeon}** first: **+${score(best.total)}** score across ${players(best.gainers)}.`
		);
		const next = rest.slice(0, TEAM_NEXT_SHOWN);
		if (next.length > 0) {
			lines.push(
				`Then: ${next.map((row) => `${row.dungeon} +${score(row.total)} (${players(row.gainers)})`).join(' · ')}`
			);
		}
	}
	lines.push(
		`Team: ${week.members.map((m) => `${cleanText(m.name, 24)} ${score(m.score)}`).join(' · ')}`
	);
	if (week.missing.length > 0) {
		lines.push(
			`Not found right now: ${week.missing.map((name) => cleanText(name, 40)).join(', ')}`
		);
	}
	const footer = `Full plan: <${week.url}>`;
	return `${lines.join('\n').slice(0, MAX_MESSAGE_LEN - footer.length - 1)}\n${footer}`;
}
