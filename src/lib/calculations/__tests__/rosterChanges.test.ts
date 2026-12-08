import { describe, expect, it } from 'vitest';
import { rosterChanges, type RosterEntry } from '../rosterChanges';

function member(name: string, changes: Partial<RosterEntry> = {}): RosterEntry {
	return {
		realm: 'tarren-mill',
		name: name.toLowerCase(),
		displayName: name,
		className: 'Mage',
		level: 90,
		rank: 3,
		...changes
	};
}

const roster = [member('Thrall'), member('Jaina', { rank: 1 }), member('Lowbie', { level: 40 })];

describe('rosterChanges', () => {
	it('writes nothing for a roster that is stored as fetched', () => {
		expect(rosterChanges(roster, roster.map((m) => ({ ...m })).reverse())).toEqual({
			changed: [],
			left: []
		});
	});

	it('stores every member of a guild seen for the first time', () => {
		expect(rosterChanges([], roster)).toEqual({ changed: roster, left: [] });
	});

	it('adds who joined and removes who left, and leaves the rest alone', () => {
		const fetched = [roster[0], roster[2], member('Anduin')];
		expect(rosterChanges(roster, fetched)).toEqual({
			changed: [member('Anduin')],
			left: [{ realm: 'tarren-mill', name: 'jaina' }]
		});
	});

	it.each<[string, Partial<RosterEntry>]>([
		['rank', { rank: 0 }],
		['level', { level: 89 }],
		['class', { className: 'Druid' }],
		['name as Battle.net writes it', { displayName: 'THRALL' }]
	])('writes a member again when their %s changed', (_what, change) => {
		const fetched = [{ ...roster[0], ...change }, roster[1], roster[2]];
		expect(rosterChanges(roster, fetched)).toEqual({ changed: [fetched[0]], left: [] });
	});

	it('writes a member again when Battle.net names a class it did not before', () => {
		const stored = [member('Thrall', { className: null })];
		expect(rosterChanges(stored, [member('Thrall')]).changed).toEqual([member('Thrall')]);
	});

	it('tells members with the same name on different realms apart', () => {
		const stored = [member('Thrall'), member('Thrall', { realm: 'draenor' })];
		expect(rosterChanges(stored, [stored[0]])).toEqual({
			changed: [],
			left: [{ realm: 'draenor', name: 'thrall' }]
		});
	});

	it('counts a member listed twice once, as listed last', () => {
		const fetched = [member('Thrall', { rank: 5 }), member('Thrall', { rank: 2 })];
		expect(rosterChanges([member('Thrall')], fetched)).toEqual({
			changed: [member('Thrall', { rank: 2 })],
			left: []
		});
	});

	it('removes everyone when Battle.net returns an empty roster', () => {
		expect(rosterChanges(roster, []).left).toHaveLength(3);
	});
});
