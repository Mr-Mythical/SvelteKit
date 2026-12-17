/**
 * Slash command logic. Each command returns either a message to send at once,
 * or deferred work for commands that call the database or Raider.IO (Discord
 * requires the first reply within three seconds).
 */
import { calculateKeystoneBreakdown } from '$lib/calculations/keystoneCalculations';
import { MAX_TARGET_SCORE, MIN_TARGET_SCORE } from '$lib/calculations/calculatorState';
import { planKeysForGoal, weekStartFor } from '$lib/calculations/goalPlan';
import { dungeonCount } from '$lib/types/dungeons';
import { SITE_ORIGIN } from '$lib/seo';
import {
	createLinkCode,
	getLinkByDiscordUser,
	setReminders,
	unlinkDiscordUser
} from '$lib/db/discordLinks';
import { fetchCharacterRuns, planTargetFor } from '$lib/server/characterRuns';
import { characterKeyFrom } from '$lib/server/characterProfile';
import { ownsCharacter } from '$lib/server/characterViewer';
import { isCharacterHidden, type CharacterKey } from '$lib/db/characterSnapshots';
import { getStoredCharacters } from '$lib/data/myWow/userCharacters';
import { canonicalRealmSlug } from '$lib/server/realmSlug';
import { realmSlug } from '$lib/realm';
import { guildKeyFrom, guildPath } from '$lib/calculations/guildView';
import { getGuild } from '$lib/db/guilds';
import { MAX_POSTS_PER_SERVER, removeGuildPost, setGuildPost } from '$lib/db/discordGuildPosts';
import { loadGuild } from '$lib/server/guildService';
import { getSavedTeam } from '$lib/db/savedTeams';
import { parseTeamCode, teamPath } from '$lib/calculations/savedTeam';
import { parseMemberKey, suggestTeamLevel, teamGainsAtLevel } from '$lib/calculations/teamPlan';
import { loadTeamMembers } from '$lib/server/teamMembers';
import { isTitleRegion, titleOutlook, type TitleRegion } from '$lib/calculations/titleCutoff';
import { accountRegion } from '$lib/server/dashboard';
import { getRegionTitle } from '$lib/server/raiderioSeason';
import { loadWeekSummary } from '$lib/server/weekSummary';
import { logServerError } from '$lib/server/logger';
import type { DiscordMessage } from './api';
import { buildGoalDigest } from './digest';
import {
	calculatorUrl,
	capitalize,
	cleanText,
	formatGoalDigest,
	formatPlanSteps,
	formatScoreBreakdown,
	formatTeamWeek,
	formatTitleLine,
	formatWeek,
	wholeScore
} from './format';

export interface Interaction {
	type: number;
	token: string;
	/** The invoking user's Discord language, e.g. "en-GB". */
	locale?: string;
	/** Set when the command runs in a server. */
	guild_id?: string;
	channel_id?: string;
	data?: {
		name?: string;
		options?: CommandOption[];
	};
	/** In a server: the member, with their permissions in the channel as a bit set. */
	member?: { user?: DiscordUser; permissions?: string };
	user?: DiscordUser;
}

interface CommandOption {
	name: string;
	/** 1 = subcommand, whose own options are in `options`. */
	type?: number;
	value?: string | number | boolean;
	options?: CommandOption[];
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
const NOT_LINKED =
	'Your Discord account is not linked yet. Run `/link` to connect it to your mrmythical.com account.';

function option<T extends string | number | boolean>(
	interaction: Interaction,
	name: string
): T | undefined {
	return interaction.data?.options?.find((o) => o.name === name)?.value as T | undefined;
}

function subOption<T extends string | number | boolean>(
	sub: CommandOption | undefined,
	name: string
): T | undefined {
	return sub?.options?.find((o) => o.name === name)?.value as T | undefined;
}

function privateReply(content: string): CommandResult {
	return { kind: 'message', message: { content, flags: EPHEMERAL } };
}

const MANAGE_GUILD = 0x20;
const ADMINISTRATOR = 0x8;

/** Whether a member's channel permissions (a decimal bit set) include Manage Server. */
export function canManageServer(permissions: string | undefined): boolean {
	if (!permissions || !/^\d{1,30}$/.test(permissions)) return false;
	return (BigInt(permissions) & BigInt(MANAGE_GUILD | ADMINISTRATOR)) !== BigInt(0);
}

/** The same goal range as the site's score-goals API and character page. */
function validTarget(value: unknown): value is number {
	return (
		typeof value === 'number' &&
		Number.isInteger(value) &&
		value >= MIN_TARGET_SCORE &&
		value <= MAX_TARGET_SCORE
	);
}

const TARGET_RANGE = `between ${MIN_TARGET_SCORE} and ${MAX_TARGET_SCORE}`;

function scoreCommand(interaction: Interaction): CommandResult {
	const target = option<number>(interaction, 'target');
	if (!validTarget(target)) {
		return {
			kind: 'message',
			message: { content: `Give a target ${TARGET_RANGE}.`, flags: EPHEMERAL }
		};
	}
	return {
		kind: 'message',
		message: {
			content: formatScoreBreakdown(target, calculateKeystoneBreakdown(target, dungeonCount))
		}
	};
}

/**
 * Whether a character may be shown to this Discord user: yes unless its owner
 * hid its page, and then only to the owner (a linked account with the
 * character on its Battle.net roster). Throws when it can't tell, so the
 * caller fails closed.
 */
async function mayShowCharacter(key: CharacterKey, discordUserId: string | undefined) {
	if (!(await isCharacterHidden(key))) return true;
	if (!discordUserId) return false;
	const link = await getLinkByDiscordUser(discordUserId);
	if (!link) return false;
	return ownsCharacter(await getStoredCharacters(link.userId), key);
}

function planCommand(interaction: Interaction, user: DiscordUser | undefined): CommandResult {
	const name = cleanText(String(option<string>(interaction, 'character') ?? ''), 24);
	const realm = cleanText(String(option<string>(interaction, 'realm') ?? ''), 40);
	const region = String(option<string>(interaction, 'region') ?? '').toLowerCase();
	const target = option<number>(interaction, 'target');
	// The realm as Battle.net spells its slug, from any spelling the site accepts
	// ("Mal Ganis", "malganis", "Mal'Ganis").
	const key = isTitleRegion(region) && name && realm ? characterKeyFrom(region, realm, name) : null;
	if (!key || !validTarget(target)) {
		return {
			kind: 'message',
			message: {
				content: `Give a character, realm, region and a target ${TARGET_RANGE}.`,
				flags: EPHEMERAL
			}
		};
	}

	return {
		kind: 'deferred',
		ephemeral: false,
		run: async () => {
			const [allowed, character, title] = await Promise.all([
				mayShowCharacter(key, user?.id).catch((error) => {
					logServerError('discord', 'hidden check failed', error);
					return null;
				}),
				fetchCharacterRuns(key.region, key.realm, key.name),
				getRegionTitle(key.region as TitleRegion).catch(() => null)
			]);
			if (allowed === null) {
				return { content: 'Could not look that character up right now. Try again in a minute.' };
			}
			// A hidden page reads like a name that isn't found, as everywhere else.
			if (!character || !allowed) {
				return {
					content: `Could not find ${capitalize(name)} on ${realm} (${region.toUpperCase()}). Check the spelling, or try again shortly.`
				};
			}
			const who = `**${cleanText(character.name)}** · ${realm} ${region.toUpperCase()}`;
			const link = calculatorUrl({ char: name, region, realm: key.realm });
			const titleLine = title
				? `${formatTitleLine(region, titleOutlook(character.score, title.trend))}\n`
				: '';
			const shown = wholeScore(character.score);
			if (character.score >= target) {
				const reached = shown > target ? `already past ${target}` : 'target reached';
				return {
					content: `${who} is at ${shown}, ${reached}.\n${titleLine}<${link}>`
				};
			}
			const plan = planKeysForGoal(
				character.runs,
				planTargetFor(character.runs, character.score, target)
			);
			return {
				content:
					`${who}: ${shown} → ${target} (${Math.ceil(target - character.score)} to go)\n` +
					`Keys to time: ${formatPlanSteps(plan)}\n` +
					titleLine +
					`Save this as a goal to track it each week: <${link}>`
			};
		}
	};
}

/** European Discord languages: their speakers mostly play on the EU realms. */
const EU_LOCALES = new Set([
	'bg',
	'cs',
	'da',
	'de',
	'el',
	'en-GB',
	'es-ES',
	'fi',
	'fr',
	'hr',
	'hu',
	'it',
	'lt',
	'nl',
	'no',
	'pl',
	'ro',
	'ru',
	'sv-SE',
	'tr',
	'uk'
]);

/** The region a Discord user most likely plays in, from the language of their Discord app. */
export function regionForLocale(locale: string | undefined): TitleRegion {
	if (locale === 'ko') return 'kr';
	if (locale === 'zh-TW') return 'tw';
	return locale && EU_LOCALES.has(locale) ? 'eu' : 'us';
}

/** The region of a linked player's account, if they linked one. */
async function linkedRegion(discordUserId: string): Promise<TitleRegion | null> {
	try {
		const link = await getLinkByDiscordUser(discordUserId);
		return link ? await accountRegion(link.userId) : null;
	} catch (error) {
		logServerError('discord', 'linked region lookup failed', error);
		return null;
	}
}

function weekCommand(interaction: Interaction, user: DiscordUser | undefined): CommandResult {
	const chosen = String(option<string>(interaction, 'region') ?? '').toLowerCase();
	if (chosen && !isTitleRegion(chosen)) return privateReply('Pick a region: US, EU, KR or TW.');

	return {
		kind: 'deferred',
		ephemeral: false,
		run: async () => {
			// The region asked for, else the player's own, else a guess from their Discord language.
			const region: TitleRegion =
				(isTitleRegion(chosen) ? chosen : null) ??
				(user?.id ? await linkedRegion(user.id) : null) ??
				regionForLocale(interaction.locale);
			const summary = await loadWeekSummary(region);
			return { content: formatWeek(summary, `${SITE_ORIGIN}/week?region=${region}`) };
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
			const { goals, total } = await buildGoalDigest(link.userId, { compare: 'this-week' });
			if (goals.length === 0) {
				return {
					content: `You have no score goals yet. Set one on the calculator: <${SITE_ORIGIN}/rating-calculator>`
				};
			}
			return {
				content: formatGoalDigest(
					'Your score goals:',
					goals,
					`Manage goals: <${SITE_ORIGIN}/rating-calculator>`,
					total - goals.length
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
					`Once linked, \`/goals\` shows your saved goals, and after each weekly reset I DM you the next keys for any goal you haven't reached. \`/remind\` turns that message off.`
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

function guildPostCommand(interaction: Interaction, user: DiscordUser): CommandResult {
	const channelId = interaction.channel_id;
	const discordGuildId = interaction.guild_id;
	if (!channelId || !discordGuildId) return privateReply('Use this command in a server channel.');
	if (!canManageServer(interaction.member?.permissions)) {
		return privateReply('You need the Manage Server permission to change the weekly guild post.');
	}

	const sub = interaction.data?.options?.[0];
	if (sub?.name === 'stop') {
		return {
			kind: 'deferred',
			ephemeral: true,
			run: async () => {
				const removed = await removeGuildPost(channelId);
				if (!removed) return { content: 'This channel has no weekly guild leaderboard.' };
				const guild = await getGuild(removed.key);
				return {
					content: `Stopped. This channel no longer gets the weekly leaderboard of ${cleanText(guild?.name ?? removed.key.slug)}.`
				};
			}
		};
	}
	if (sub?.name !== 'set') return privateReply('Use `/guild-post set` or `/guild-post stop`.');

	const guildName = cleanText(String(subOption<string>(sub, 'guild') ?? ''), 40);
	const realm = cleanText(String(subOption<string>(sub, 'realm') ?? ''), 40);
	const region = String(subOption<string>(sub, 'region') ?? '').toLowerCase();
	const key = isTitleRegion(region)
		? guildKeyFrom(region, canonicalRealmSlug(region, realmSlug(realm)), guildName)
		: null;
	if (!key) return privateReply('Give the guild name, its realm and its region.');

	return {
		kind: 'deferred',
		ephemeral: false,
		run: async () => {
			let loaded = await loadGuild(key).catch(() => null);
			// A typed name Battle.net knows by another slug (apostrophes).
			if (loaded?.kind === 'moved') loaded = await loadGuild(loaded.key).catch(() => null);
			if (!loaded) {
				return { content: 'Battle.net is not responding right now. Try again in a minute.' };
			}
			if (loaded.kind !== 'ok') {
				return {
					content: `Could not find ${guildName} on ${realm} (${region.toUpperCase()}). Check the spelling and the realm.`
				};
			}
			const { guild } = loaded;
			const guildKey = { region: guild.region, realm: guild.realm, slug: guild.slug };
			const saved = await setGuildPost(
				{ channelId, discordGuildId, key: guildKey, createdBy: user.id },
				weekStartFor(region, new Date())
			);
			if (saved === 'limit-reached') {
				return {
					content: `This server already has ${MAX_POSTS_PER_SERVER} weekly guild posts. Run \`/guild-post stop\` in one of those channels first.`
				};
			}
			return {
				content:
					`Done. After each weekly reset I'll post the Mythic+ leaderboard of **${cleanText(guild.name)}** ` +
					`(${cleanText(guild.realmName)} ${region.toUpperCase()}) here: last week's biggest gains and the top scores. ` +
					`Make sure I can send messages in this channel.\n<${SITE_ORIGIN}${guildPath(guildKey)}>`
			};
		}
	};
}

function teamCommand(interaction: Interaction): CommandResult {
	const code = parseTeamCode(String(option<string>(interaction, 'code') ?? ''));
	if (!code) {
		return privateReply(
			`Give the code of a saved team, like \`k7m2qp\`, or its link. Save a team at <${SITE_ORIGIN}/team>.`
		);
	}

	return {
		kind: 'deferred',
		ephemeral: false,
		run: async () => {
			const team = await getSavedTeam(code);
			if (!team) {
				return {
					content: `No saved team has the code \`${code}\`. It may have been deleted. Save one at <${SITE_ORIGIN}/team>.`
				};
			}
			const url = `${SITE_ORIGIN}${teamPath(team.code)}`;
			const characters = team.members.map(parseMemberKey).filter((member) => member !== null);
			const { members, missing, failed } = await loadTeamMembers(characters);
			// Failed keys are in `missing` too: list them apart, as "try again"
			// rather than "not found".
			const failedSet = new Set(failed);
			const displayName = (key: string) => {
				const parsed = parseMemberKey(key);
				return parsed ? capitalize(parsed.name) : key;
			};
			if (members.length === 0) {
				// Only a failed lookup is worth trying again; a team whose characters
				// are all gone (or hidden) would get the same answer in a minute.
				if (failed.length === 0) {
					return {
						content: `None of the characters on **${cleanText(team.name)}** could be found. They may have been renamed, moved or deleted.\n<${url}>`
					};
				}
				return {
					content: `Could not look up anyone on **${cleanText(team.name)}** right now. Try again in a minute.\n<${url}>`
				};
			}
			const level = team.level ?? suggestTeamLevel(members);
			return {
				content: formatTeamWeek({
					teamName: team.name,
					level,
					levelChosen: team.level !== null,
					members: members.map((m) => ({ name: m.name, score: m.score })),
					missing: missing.filter((key) => !failedSet.has(key)).map(displayName),
					failed: failed.map(displayName),
					rows: teamGainsAtLevel(members, level),
					url
				})
			};
		}
	};
}

/** Route an application command. Returns null for commands this bot doesn't know. */
export function handleCommand(interaction: Interaction): CommandResult | null {
	const user = interaction.member?.user ?? interaction.user;
	const name = interaction.data?.name;

	if (name === 'score') return scoreCommand(interaction);
	if (name === 'plan') return planCommand(interaction, user);
	if (name === 'team') return teamCommand(interaction);
	if (name === 'week') return weekCommand(interaction, user);
	if (!user?.id) return null;
	if (name === 'goals') return goalsCommand(user);
	if (name === 'link') return linkCommand(user);
	if (name === 'remind') return remindCommand(interaction, user);
	if (name === 'unlink') return unlinkCommand(user);
	if (name === 'guild-post') return guildPostCommand(interaction, user);
	return null;
}
