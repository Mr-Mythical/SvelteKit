/**
 * Slash command logic. Each command returns either a message to send at once,
 * or deferred work for commands that call the database or Raider.IO (Discord
 * requires the first reply within three seconds).
 */
import { calculateKeystoneBreakdown } from '$lib/calculations/keystoneCalculations';
import { planKeysForGoal } from '$lib/calculations/goalPlan';
import { dungeonCount } from '$lib/types/dungeons';
import { SITE_ORIGIN } from '$lib/seo';
import {
	createLinkCode,
	getLinkByDiscordUser,
	setReminders,
	unlinkDiscordUser
} from '$lib/db/discordLinks';
import { fetchCharacterRuns, planTargetFor, realmSlug } from '$lib/server/characterRuns';
import type { DiscordMessage } from './api';
import { buildGoalDigest } from './digest';
import {
	calculatorUrl,
	capitalize,
	cleanText,
	formatGoalDigest,
	formatPlanSteps,
	formatScoreBreakdown
} from './format';

export interface Interaction {
	type: number;
	token: string;
	data?: {
		name?: string;
		options?: { name: string; value: string | number | boolean }[];
	};
	member?: { user?: DiscordUser };
	user?: DiscordUser;
}

interface DiscordUser {
	id: string;
	username?: string;
	global_name?: string | null;
}

export type CommandResult =
	| { kind: 'message'; message: DiscordMessage }
	| { kind: 'deferred'; ephemeral: boolean; run: () => Promise<DiscordMessage> };

const EPHEMERAL = 64;
const REGIONS = new Set(['us', 'eu', 'kr', 'tw']);
const NOT_LINKED =
	'Your Discord account is not linked yet. Run `/link` to connect it to your mrmythical.com account.';

function option<T extends string | number | boolean>(
	interaction: Interaction,
	name: string
): T | undefined {
	return interaction.data?.options?.find((o) => o.name === name)?.value as T | undefined;
}

function validTarget(value: unknown): value is number {
	return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 5000;
}

function scoreCommand(interaction: Interaction): CommandResult {
	const target = option<number>(interaction, 'target');
	if (!validTarget(target)) {
		return {
			kind: 'message',
			message: { content: 'Give a target between 1 and 5000.', flags: EPHEMERAL }
		};
	}
	return {
		kind: 'message',
		message: {
			content: formatScoreBreakdown(target, calculateKeystoneBreakdown(target, dungeonCount))
		}
	};
}

function planCommand(interaction: Interaction): CommandResult {
	const name = cleanText(String(option<string>(interaction, 'character') ?? ''), 24);
	const realm = cleanText(String(option<string>(interaction, 'realm') ?? ''), 40);
	const region = String(option<string>(interaction, 'region') ?? '').toLowerCase();
	const target = option<number>(interaction, 'target');
	if (!name || !realm || !REGIONS.has(region) || !validTarget(target)) {
		return {
			kind: 'message',
			message: {
				content: 'Give a character, realm, region and a target between 1 and 5000.',
				flags: EPHEMERAL
			}
		};
	}

	return {
		kind: 'deferred',
		ephemeral: false,
		run: async () => {
			const character = await fetchCharacterRuns(region, realm, name);
			if (!character) {
				return {
					content: `Could not find ${capitalize(name)} on ${realm} (${region.toUpperCase()}). Check the spelling, or try again shortly.`
				};
			}
			const who = `**${cleanText(character.name)}** · ${realm} ${region.toUpperCase()}`;
			const link = calculatorUrl({ char: name, region, realm: realmSlug(realm) });
			if (character.score >= target) {
				return {
					content: `${who} is at ${character.score.toFixed(0)}, already past ${target}.\n<${link}>`
				};
			}
			const plan = planKeysForGoal(
				character.runs,
				planTargetFor(character.runs, character.score, target)
			);
			return {
				content:
					`${who}: ${character.score.toFixed(0)} → ${target} (${Math.ceil(target - character.score)} to go)\n` +
					`Keys to time: ${formatPlanSteps(plan)}\n` +
					`Save this as a goal to track it each week: <${link}>`
			};
		}
	};
}

function goalsCommand(user: DiscordUser): CommandResult {
	return {
		kind: 'deferred',
		ephemeral: true,
		run: async () => {
			const link = await getLinkByDiscordUser(user.id);
			if (!link) return { content: NOT_LINKED };
			const goals = await buildGoalDigest(link.userId, { compare: 'this-week' });
			if (goals.length === 0) {
				return {
					content: `You have no score goals yet. Set one on the calculator: <${SITE_ORIGIN}/rating-calculator>`
				};
			}
			return {
				content: formatGoalDigest(
					'Your score goals:',
					goals,
					`Manage goals: <${SITE_ORIGIN}/rating-calculator>`
				)
			};
		}
	};
}

function linkCommand(user: DiscordUser): CommandResult {
	return {
		kind: 'deferred',
		ephemeral: true,
		run: async () => {
			const code = await createLinkCode(user.id, user.global_name || user.username || 'Discord');
			return {
				content:
					`Open this link and confirm while signed in with Battle.net (valid for 15 minutes):\n` +
					`<${SITE_ORIGIN}/discord/link?link=${code}>\n` +
					`Once linked, \`/goals\` shows your saved goals and you get your plan by DM at each weekly reset. \`/remind\` turns that message off.`
			};
		}
	};
}

function remindCommand(interaction: Interaction, user: DiscordUser): CommandResult {
	const enabled = option<boolean>(interaction, 'enabled') === true;
	return {
		kind: 'deferred',
		ephemeral: true,
		run: async () => {
			const updated = await setReminders(user.id, enabled);
			if (!updated) return { content: NOT_LINKED };
			return {
				content: enabled
					? 'Weekly reset messages are on. I need to share a server with you and be allowed to DM you.'
					: 'Weekly reset messages are off.'
			};
		}
	};
}

function unlinkCommand(user: DiscordUser): CommandResult {
	return {
		kind: 'deferred',
		ephemeral: true,
		run: async () => {
			const removed = await unlinkDiscordUser(user.id);
			return {
				content: removed
					? 'Your Discord account is no longer linked. Your goals stay on mrmythical.com.'
					: 'Your Discord account was not linked.'
			};
		}
	};
}

/** Route an application command. Returns null for commands this bot doesn't know. */
export function handleCommand(interaction: Interaction): CommandResult | null {
	const user = interaction.member?.user ?? interaction.user;
	const name = interaction.data?.name;

	if (name === 'score') return scoreCommand(interaction);
	if (name === 'plan') return planCommand(interaction);
	if (!user?.id) return null;
	if (name === 'goals') return goalsCommand(user);
	if (name === 'link') return linkCommand(user);
	if (name === 'remind') return remindCommand(interaction, user);
	if (name === 'unlink') return unlinkCommand(user);
	return null;
}
