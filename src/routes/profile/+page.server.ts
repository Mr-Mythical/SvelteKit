import type { PageServerLoad } from './$types';
import { env } from '$lib/server/privateEnv';
import { loadAccountSummary } from '$lib/server/account';
import { discordInstallUrl } from '$lib/server/discord/api';
import { logServerError } from '$lib/server/logger';
import type { AccountSummary } from '$lib/account/types';

/** Signed in: everything on the account. Signed out: the page asks you to sign in. */
export const load: PageServerLoad = async ({ parent, depends }) => {
	depends('app:account');
	const { session } = await parent();
	const installUrl = discordInstallUrl(env.DISCORD_APPLICATION_ID);
	const userId = session?.user?.id;
	if (!userId) {
		return {
			account: null as AccountSummary | null,
			loadFailed: false,
			discordInstallUrl: installUrl
		};
	}
	try {
		return {
			account: await loadAccountSummary(userId),
			loadFailed: false,
			discordInstallUrl: installUrl
		};
	} catch (error) {
		logServerError('profile', 'account load failed', error);
		return {
			account: null as AccountSummary | null,
			loadFailed: true,
			discordInstallUrl: installUrl
		};
	}
};
