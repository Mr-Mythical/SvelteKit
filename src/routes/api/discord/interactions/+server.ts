import type { RequestHandler } from './$types';
import { json } from '@sveltejs/kit';
import { env } from '$env/dynamic/private';
import { apiError } from '$lib/server/apiResponses';
import { logServerError } from '$lib/server/logger';
import { recordUsageEvents } from '$lib/db/analytics';
import { isValidDiscordPublicKey, verifyDiscordSignature } from '$lib/server/discord/verify';
import { handleCommand, type Interaction } from '$lib/server/discord/handlers';
import { editOriginalResponse } from '$lib/server/discord/api';

const PING = 1;
const APPLICATION_COMMAND = 2;
const PONG = 1;
const CHANNEL_MESSAGE = 4;
const DEFERRED_CHANNEL_MESSAGE = 5;
const EPHEMERAL = 64;

/**
 * POST /api/discord/interactions
 *
 * Discord's "Interactions Endpoint URL". Every request is signature-checked;
 * slow commands are acknowledged at once and completed in the background.
 */
export const POST: RequestHandler = async ({ request, platform }) => {
	const publicKey = env.DISCORD_PUBLIC_KEY;
	const applicationId = env.DISCORD_APPLICATION_ID;
	if (!publicKey || !applicationId) return apiError('Discord bot is not configured', 503);
	// A key that can't be read would reject every request as badly signed, and
	// Discord's portal would only say the endpoint failed to verify.
	if (!isValidDiscordPublicKey(publicKey)) {
		logServerError('api/discord', 'DISCORD_PUBLIC_KEY is unusable', 'not 64 hex characters');
		return apiError('Discord bot is not configured', 503);
	}

	const body = await request.text();
	const valid = await verifyDiscordSignature(
		publicKey,
		request.headers.get('x-signature-ed25519'),
		request.headers.get('x-signature-timestamp'),
		body
	);
	if (!valid) return apiError('Invalid request signature', 401);

	let interaction: Interaction;
	try {
		interaction = JSON.parse(body) as Interaction;
	} catch {
		return apiError('Invalid request body', 400);
	}

	if (interaction.type === PING) return json({ type: PONG });
	if (interaction.type !== APPLICATION_COMMAND) return apiError('Unsupported interaction', 400);

	const result = handleCommand(interaction);
	if (!result) {
		return json({
			type: CHANNEL_MESSAGE,
			data: { content: 'Unknown command.', flags: EPHEMERAL, allowed_mentions: { parse: [] } }
		});
	}

	const background: Promise<unknown>[] = [
		recordUsageEvents([
			{ event: 'discord_command', path: '/discord', label: interaction.data?.name ?? '' }
		]).catch((error) => logServerError('api/discord', 'failed to count command', error))
	];

	let response: Response;
	if (result.kind === 'message') {
		response = json({
			type: CHANNEL_MESSAGE,
			data: { ...result.message, allowed_mentions: { parse: [] } }
		});
	} else {
		background.push(
			result
				.run()
				.catch((error) => {
					logServerError('api/discord', `command ${interaction.data?.name} failed`, error);
					return { content: 'Something went wrong. Try again shortly.' };
				})
				.then(async (message) => {
					// Discord answers a refused edit (an expired token, bad content, a rate
					// limit) without an error being thrown, and the user is left on "thinking".
					const result = await editOriginalResponse(applicationId, interaction.token, message);
					if (!result.ok) {
						logServerError(
							'api/discord',
							`follow-up refused (${result.status}) for ${interaction.data?.name}`,
							result.detail ?? ''
						);
					}
				})
				.catch((error) => logServerError('api/discord', 'failed to send follow-up', error))
		);
		response = json({
			type: DEFERRED_CHANNEL_MESSAGE,
			data: result.ephemeral ? { flags: EPHEMERAL } : {}
		});
	}

	// On Cloudflare the work must be registered or it is cancelled once we respond.
	const work = Promise.all(background);
	if (platform?.context?.waitUntil) platform.context.waitUntil(work);
	return response;
};
