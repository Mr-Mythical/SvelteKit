import { describe, expect, it } from 'vitest';
import { specById, specRole } from '$lib/data/specIds';

describe('specRole', () => {
	it('gives every tank spec the tank role', () => {
		// Protection Paladin, Protection Warrior, Guardian, Blood, Brewmaster, Vengeance.
		for (const id of [66, 73, 104, 250, 268, 581]) expect(specRole(id), String(id)).toBe('tank');
	});

	it('gives every healer spec the healer role', () => {
		// Holy Paladin, Restoration Druid, Discipline, Holy Priest, Restoration Shaman,
		// Mistweaver, Preservation.
		for (const id of [65, 105, 256, 257, 264, 270, 1468]) {
			expect(specRole(id), String(id)).toBe('healer');
		}
	});

	it('gives the other known specs the dps role, Augmentation included', () => {
		for (const id of [62, 70, 72, 102, 251, 253, 258, 262, 269, 577, 1480, 1467, 1473]) {
			expect(specRole(id), String(id)).toBe('dps');
		}
	});

	it('has a role for every spec it knows, and none for an unknown id', () => {
		for (let id = 0; id < 2000; id++) {
			expect(specRole(id) === null, String(id)).toBe(specById(id) === null);
		}
		expect(specRole(null)).toBeNull();
		expect(specRole(undefined)).toBeNull();
	});
});
