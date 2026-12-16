/** Thin wrappers over the few Discord REST calls the bot needs. */

const API = 'https://discord.com/api/v10';

/**
 * Discord asks every HTTP API client to name itself this way, and may block
 * requests that don't. Workers' fetch sends no User-Agent of its own.
 */
const USER_AGENT = 'DiscordBot (https://mrmythical.com, 1.0)';

/**
 * How long one Discord call may take, its answer included. A hung call would
 * otherwise hold a scheduled job or an interaction follow-up until the
 * platform kills it; a timeout throws, and callers count it as "no answer"
 * (status 0) and try again later.
 */
const DISCORD_TIMEOUT_MS = 8000;

/** How much of Discord's error answer to keep for the logs. */
const MAX_ERROR_DETAIL = 200;

export interface DiscordMessage {
	content: string;
	/** 64 = ephemeral (only the invoking user sees it). */
	flags?: number;
}

/**
 * What Discord answered. `status` is 0 when the request never got an answer.
 * `detail` holds the start of Discord's error text when it refused.
 */
export interface DiscordResult {
	ok: boolean;
	status: number;
	detail?: string;
}

/** Never let message text ping anyone, whatever it contains. */
function body(message: DiscordMessage): string {
	return JSON.stringify({ ...message, allowed_mentions: { parse: [] } });
}

function headers(botToken?: string): Record<string, string> {
	return {
		'Content-Type': 'application/json',
		'User-Agent': USER_AGENT,
		...(botToken ? { Authorization: `Bot ${botToken}` } : {})
	};
}

/** Read the answer to an end, so the connection is not left waiting on an unread body. */
async function finish(response: Response): Promise<DiscordResult> {
	if (response.ok) {
		await response.body?.cancel();
		return { ok: true, status: response.status };
	}
	const detail = await response.text().catch(() => '');
	return { ok: false, status: response.status, detail: detail.slice(0, MAX_ERROR_DETAIL) };
}

/**
 * True when Discord's refusal may pass if the same request is sent later: a
 * rate limit (429), an outage (5xx) or no answer at all (0). Anything else
 * (403 when DMs are closed, 404 when a channel is gone) will fail again.
 */
export function isRetryableDiscordStatus(status: number): boolean {
	return status === 0 || status === 429 || status >= 500;
}

/** Fill in a deferred interaction response. */
export async function editOriginalResponse(
	applicationId: string,
	interactionToken: string,
	message: DiscordMessage
): Promise<DiscordResult> {
	const response = await fetch(
		`${API}/webhooks/${applicationId}/${interactionToken}/messages/@original`,
		{
			method: 'PATCH',
			headers: headers(),
			body: body(message),
			signal: AbortSignal.timeout(DISCORD_TIMEOUT_MS)
		}
	);
	return finish(response);
}

/**
 * Send a direct message as the bot: open the DM channel, then post to it.
 * The status is from whichever step failed. 403 is normal when the user blocks
 * DMs or shares no server with the bot.
 */
export async function sendDirectMessage(
	botToken: string,
	discordUserId: string,
	message: DiscordMessage
): Promise<DiscordResult> {
	const channelResponse = await fetch(`${API}/users/@me/channels`, {
		method: 'POST',
		headers: headers(botToken),
		body: JSON.stringify({ recipient_id: discordUserId }),
		signal: AbortSignal.timeout(DISCORD_TIMEOUT_MS)
	});
	if (!channelResponse.ok) return finish(channelResponse);
	const channel = (await channelResponse.json()) as { id?: string };
	if (!channel.id) return { ok: false, status: channelResponse.status, detail: 'no channel id' };

	const messageResponse = await fetch(`${API}/channels/${channel.id}/messages`, {
		method: 'POST',
		headers: headers(botToken),
		body: body(message),
		signal: AbortSignal.timeout(DISCORD_TIMEOUT_MS)
	});
	return finish(messageResponse);
}

/**
 * Post to a server channel as the bot. Returns Discord's status: 403 when the
 * bot may not post there, 404 when the channel (or the bot's access) is gone.
 */
export async function sendChannelMessage(
	botToken: string,
	channelId: string,
	message: DiscordMessage
): Promise<DiscordResult> {
	const response = await fetch(`${API}/channels/${channelId}/messages`, {
		method: 'POST',
		headers: headers(botToken),
		body: body(message),
		signal: AbortSignal.timeout(DISCORD_TIMEOUT_MS)
	});
	return finish(response);
}

/** View channels, send messages, embed links: what posting a leaderboard needs. */
const INSTALL_PERMISSIONS = 1024 + 2048 + 16384;

/** "Add to Discord" link for server admins; null when the bot is not configured. */
export function discordInstallUrl(applicationId: string | undefined): string | null {
	if (!applicationId || !/^\d{5,25}$/.test(applicationId)) return null;
	const params = new URLSearchParams({
		client_id: applicationId,
		scope: 'bot applications.commands',
		permissions: String(INSTALL_PERMISSIONS)
	});
	return `https://discord.com/oauth2/authorize?${params}`;
}
