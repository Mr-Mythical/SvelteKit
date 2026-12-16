/**
 * The Gradient Grinder leaderboard as the page shows it. The stored list
 * (`$lib/db/gradientLeaderboard`) is built again once it is
 * GRADIENT_LEADERBOARD_MS old or the score colours changed, after the
 * response; only the first view ever waits for it. The database does the
 * ranking, so a build costs the Worker about as much as a read.
 *
 * Only public profiles are listed, under their main character. An entry whose
 * profile went private, or whose main's page was hidden, leaves the list at
 * once, before the next build, and so does any character whose page was hidden.
 */
import { characterPath } from '$lib/calculations/characterProfile';
import type { GradientBar } from '$lib/calculations/gradient';
import { orderLeaderboard, stillPublic } from '$lib/calculations/gradientLeaderboard';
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
 * Null when there is nothing to show: the list was never built, or it could
 * not be read (before migration 0019, or the database failed), which is
 * logged. Without the score colours the stored list is shown as it was
 * built, and nothing is built.
 */
export async function loadGradientLeaderboard(opts: {
	bar: GradientBar | null;
	viewerId: string | null;
	waitUntil?: (promise: Promise<unknown>) => void;
	now?: Date;
	db?: UserDb;
}): Promise<GradientLeaderboard | null> {
	const { bar } = opts;
	const now = opts.now ?? new Date();
	const db = opts.db ?? getUserDb();

	try {
		let stamp = await leaderboardStamp(db);
		if (bar) {
			const colours = coloursKey(bar);
			const isCurrent = (at: LeaderboardStamp | null) =>
				at !== null &&
				at.colours === colours &&
				now.getTime() - at.builtAt.getTime() < GRADIENT_LEADERBOARD_MS;
			// The request's own client, which has two connections: the build runs in
			// a transaction that holds one of them, so the read below can use the
			// other instead of waiting for the build.
			const rebuild = () => rebuildLeaderboard({ isCurrent, bar, colours, now }, db);
			if (stamp === null) {
				// Never built: this view waits for it. A failed build is logged as
				// such, not as a failed read.
				try {
					await rebuild();
				} catch (error) {
					logServerError('gradient', 'leaderboard first build failed', error);
					return null;
				}
				stamp = await leaderboardStamp(db);
			} else if (!isCurrent(stamp)) {
				const build = rebuild().catch((error) =>
					logServerError('gradient', 'leaderboard rebuild failed', error)
				);
				if (opts.waitUntil) opts.waitUntil(build);
			}
		}
		if (stamp === null) return null;

		const shown = orderLeaderboard(
			(await readLeaderboard(db)).filter(
				(entry) => stillPublic(entry.preferences, entry.profileExists) && entry.characters.length
			),
			bar
		);
		const entries: LeaderboardEntry[] = shown.map((entry, i) => ({
			rank: i + 1,
			name: entry.main.name,
			className: entry.main.className,
			href: characterPath(entry.main.region, entry.main.realm, entry.main.keyName),
			scores: entry.characters.map((character) => character.score),
			you: opts.viewerId !== null && entry.userId === opts.viewerId
		}));
		return { entries, builtAt: stamp.builtAt };
	} catch (error) {
		logServerError('gradient', 'leaderboard could not be read', error);
		return null;
	}
}
