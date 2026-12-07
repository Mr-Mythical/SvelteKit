/** Thin wrappers over the few Discord REST calls the bot needs. */

const API = 'https://discord.com/api/v10';

export interface DiscordMessage {
	content: string;
	/** 64 = ephemeral (only the invoking user sees it). */
	flags?: number;
}

/** Never let message text ping anyone, whatever it contains. */
function body(message: DiscordMessage): string {
	return JSON.stringify({ ...message, allowed_mentions: { parse: [] } });
}

/** Fill in a deferred interaction response. */
export async function editOriginalResponse(
	applicationId: string,
	interactionToken: string,
	message: DiscordMessage
): Promise<boolean> {
	const response = await fetch(
		`${API}/webhooks/${applicationId}/${interactionToken}/messages/@original`,
		{ method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: body(message) }
	);
	return response.ok;
}

/**
 * Send a direct message as the bot. Returns false when Discord refuses, which
 * is normal when the user blocks DMs or shares no server with the bot.
 */
export async function sendDirectMessage(
	botToken: string,
	discordUserId: string,
	message: DiscordMessage
): Promise<boolean> {
	const headers = { 'Content-Type': 'application/json', Authorization: `Bot ${botToken}` };
	const channelResponse = await fetch(`${API}/users/@me/channels`, {
		method: 'POST',
		headers,
		body: JSON.stringify({ recipient_id: discordUserId })
	});
	if (!channelResponse.ok) return false;
	const channel = (await channelResponse.json()) as { id?: string };
	if (!channel.id) return false;

	const messageResponse = await fetch(`${API}/channels/${channel.id}/messages`, {
		method: 'POST',
		headers,
		body: body(message)
	});
	return messageResponse.ok;
}

/**
 * Post to a server channel as the bot. Returns Discord's status: 403 when the
 * bot may not post there, 404 when the channel (or the bot's access) is gone.
 */
export async function sendChannelMessage(
	botToken: string,
	channelId: string,
	message: DiscordMessage
): Promise<{ ok: boolean; status: number }> {
	const response = await fetch(`${API}/channels/${channelId}/messages`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json', Authorization: `Bot ${botToken}` },
		body: body(message)
	});
	return { ok: response.ok, status: response.status };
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
