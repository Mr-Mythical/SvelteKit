import type { PageServerLoad } from './$types';
import { guildKeyFrom, guildPath } from '$lib/calculations/guildView';
import { getStoredCharacters, type StoredCharacter } from '$lib/data/myWow/userCharacters';
import { logServerError } from '$lib/server/logger';

export interface MyGuild {
	name: string;
	realmName: string;
	region: string;
	href: string;
}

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

	const guilds = new Map<string, MyGuild>();
	for (const c of characters) {
		if (!c.guildName || !c.guildRealm) continue;
		const region = c.guildRegion ?? c.region;
		const key = guildKeyFrom(region, c.guildRealm, c.guildName);
		if (!key) continue;
		const href = guildPath(key);
		if (guilds.has(href)) continue;
		guilds.set(href, {
			name: c.guildName,
			realmName: c.guildRealm === c.realmSlug ? c.realmName : c.guildRealm,
			region,
			href
		});
	}
	return { myGuilds: [...guilds.values()].slice(0, MAX_GUILDS) };
};
