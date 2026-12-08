/**
 * The Gradient Grinder leaderboard as the page shows it. The stored list
 * (`$lib/db/gradientLeaderboard`) is built again once it is
 * GRADIENT_LEADERBOARD_MS old or the score colours changed. The first view
 * ever waits for the build; after that a view is served the stored list and
 * the build runs after the response.
 *
 * Only public profiles are listed, under their main character. An entry whose
 * profile went private, or whose main's page was hidden, leaves the list at
 * once, before the next build.
 */
import { characterPath } from '$lib/calculations/characterProfile';
import type { GradientBar } from '$lib/calculations/gradient';
import { rankProfiles, stillPublic } from '$lib/calculations/gradientLeaderboard';
import { shortHash } from '$lib/calculations/shortHash';
import type { UserDb } from '$lib/db/characterSnapshots';
import {
	leaderboardStamp,
	readLeaderboard,
	rebuildLeaderboard,
	type LeaderboardStamp
} from '$lib/db/gradientLeaderboard';
import { getUserDb } from '$lib/db/userDb';
import { logServerError } from '$lib/server/logger';

/** The list is built again once it is this old. */
export const GRADIENT_LEADERBOARD_MS = 3 * 60 * 60 * 1000;

export interface LeaderboardEntry {
	/** 1 for the highest gradient, counting only the entries shown. */
	rank: number;
	name: string;
	className: string | null;
	href: string;
	/** Whole scores, highest first: the page draws the gradient from them. */
	scores: number[];
	/** The viewer's own profile. */
	you: boolean;
}

export interface GradientLeaderboard {
	entries: LeaderboardEntry[];
	/** When the list was built. */
	builtAt: Date;
}

/** A key of the colours a gradient is worked out with: a list built with others is rebuilt. */
export const coloursKey = (bar: GradientBar) => shortHash(bar.colors.join(''));

/**
 * Null when there is nothing to show: no score colours, or the list could not
 * be read (before migration 0019, or the database failed), which is logged.
 */
export async function loadGradientLeaderboard(opts: {
	bar: GradientBar | null;
	viewerId: string | null;
	waitUntil?: (promise: Promise<unknown>) => void;
	now?: Date;
	db?: UserDb;
}): Promise<GradientLeaderboard | null> {
	const { bar } = opts;
	if (!bar) return null;
	const now = opts.now ?? new Date();
	const db = opts.db ?? getUserDb();
	const colours = coloursKey(bar);
	const isCurrent = (stamp: LeaderboardStamp | null) =>
		stamp !== null &&
		stamp.colours === colours &&
		now.getTime() - stamp.builtAt.getTime() < GRADIENT_LEADERBOARD_MS;
	const rebuild = () =>
		rebuildLeaderboard(
			{ isCurrent, colours, now, rank: ({ rows, hidden }) => rankProfiles(rows, hidden, bar) },
			db
		);

	try {
		let stamp = await leaderboardStamp(db);
		if (stamp === null) {
			// Never built: this view waits for it.
			await rebuild();
			stamp = await leaderboardStamp(db);
		} else if (!isCurrent(stamp)) {
			const build = rebuild().catch((error) =>
				logServerError('gradient', 'leaderboard rebuild failed', error)
			);
			if (opts.waitUntil) opts.waitUntil(build);
		}
		if (stamp === null) return null;

		const entries: LeaderboardEntry[] = [];
		for (const entry of await readLeaderboard(db)) {
			if (!stillPublic(entry.preferences, entry.profileExists)) continue;
			entries.push({
				rank: entries.length + 1,
				name: entry.main.name,
				className: entry.main.className,
				href: characterPath(entry.main.region, entry.main.realm, entry.main.keyName),
				scores: entry.scores,
				you: opts.viewerId !== null && entry.userId === opts.viewerId
			});
		}
		return { entries, builtAt: stamp.builtAt };
	} catch (error) {
		logServerError('gradient', 'leaderboard could not be read', error);
		return null;
	}
}
