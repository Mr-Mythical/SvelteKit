import type { PageServerLoad } from './$types';
import { getStoredCharacters, type StoredCharacter } from '$lib/data/myWow/userCharacters';
import { guildsOf } from '$lib/server/account';
import { logServerError } from '$lib/server/logger';
import type { AccountGuild } from '$lib/account/types';

export type MyGuild = AccountGuild;

const MAX_GUILDS = 12;

/** Guilds of the visitor's own characters, from their stored Battle.net roster. */
export const load: PageServerLoad = async ({ parent }) => {
	const { session } = await parent();
	const userId = session?.user?.id;
	if (!userId) return { myGuilds: [] as MyGuild[] };

	let characters: StoredCharacter[];
	try {
		characters = await getStoredCharacters(userId);
	} catch (error) {
		logServerError('guild', 'stored characters failed', error);
		return { myGuilds: [] as MyGuild[] };
	}
	return { myGuilds: guildsOf(characters).slice(0, MAX_GUILDS) };
};
