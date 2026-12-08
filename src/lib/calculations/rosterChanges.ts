/**
 * What to write so a stored guild roster becomes the one just fetched. Most of
 * a roster is the same from one day to the next, so only the difference is
 * written. Pure, so it is tested without a database.
 */

export interface RosterEntry {
	/** The member's own realm slug. */
	realm: string;
	/** Lowercase. */
	name: string;
	displayName: string;
	className: string | null;
	level: number;
	rank: number;
}

export interface RosterChanges {
	/** Members who joined, and members whose name, class, level or rank is different. */
	changed: RosterEntry[];
	/** Members who are no longer on the roster. */
	left: { realm: string; name: string }[];
}

const idOf = (member: { realm: string; name: string }) => `${member.realm}/${member.name}`;

/** A member listed twice in `fetched` counts once, as listed last. */
export function rosterChanges(stored: RosterEntry[], fetched: RosterEntry[]): RosterChanges {
	const before = new Map(stored.map((member) => [idOf(member), member]));
	const now = new Map(fetched.map((member) => [idOf(member), member]));

	const changed: RosterEntry[] = [];
	for (const [id, member] of now) {
		const old = before.get(id);
		if (
			!old ||
			old.displayName !== member.displayName ||
			old.className !== member.className ||
			old.level !== member.level ||
			old.rank !== member.rank
		) {
			changed.push(member);
		}
	}
	const left = stored
		.filter((member) => !now.has(idOf(member)))
		.map(({ realm, name }) => ({ realm, name }));
	return { changed, left };
}
