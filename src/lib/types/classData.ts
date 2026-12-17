import type { Ability } from '$lib/types/bossData';

/** A healer spec's raid cooldowns, drawn as overlays on the damage chart. */
export interface SpecCooldowns {
	Major: Ability[];
	Minor: Ability[];
}

/**
 * Healer cooldowns by class, then spec. Typed so an empty Minor list is still
 * an Ability list, and callers need no casts.
 */
export const classSpecAbilities: Record<string, Record<string, SpecCooldowns>> = {
	Druid: {
		Restoration: {
			Major: [
				{ name: 'Tranquility', id: 740 },
				{ name: 'Incarnation: Tree of Life', id: 33891 }
			],
			Minor: [
				{ name: 'Flourish', id: 197721 },
				{ name: 'Convoke the Spirits', id: 323764 }
			]
		}
	},
	Evoker: {
		Preservation: {
			Major: [
				{ name: 'Dream Flight', id: 359816 },
				{ name: 'Rewind', id: 363534 }
			],
			Minor: [
				{ name: 'Emerald Communion', id: 370984 },
				{ name: 'Stasis', id: 370537 }
			]
		}
	},
	Monk: {
		Mistweaver: {
			Major: [
				{ name: 'Revival', id: 115310 },
				{ name: 'Restoral', id: 388615 },
				{ name: "Invoke Yu'lon", id: 322118 },
				{ name: 'Invoke Chi-Ji', id: 325197 },
				{ name: 'Celestial Conduit', id: 443028 }
			],
			Minor: []
		}
	},
	Paladin: {
		Holy: {
			Major: [
				{ name: 'Avenging Wrath', id: 31884 },
				{ name: 'Aura Mastery', id: 31821 }
			],
			Minor: [{ name: 'Avenging Crusader', id: 216331 }]
		}
	},
	Priest: {
		Holy: {
			Major: [
				{ name: 'Divine Hymn', id: 64843 },
				{ name: 'Apotheosis', id: 200183 },
				{ name: 'Holy Word: Salvation', id: 265202 }
			],
			Minor: [
				{ name: 'Halo', id: 120517 },
				{ name: 'Lightwell', id: 372835 }
			]
		},
		Discipline: {
			Major: [
				{ name: 'Rapture', id: 47536 },
				{ name: 'Evangelism', id: 246287 },
				{ name: 'Power Word: Barrier', id: 62618 }
			],
			Minor: [{ name: 'Ultimate Penitence', id: 421453 }]
		}
	},
	Shaman: {
		Restoration: {
			Major: [
				{ name: 'Healing Tide Totem', id: 108280 },
				{ name: 'Spirit Link Totem', id: 98008 },
				{ name: 'Ascendance', id: 114052 }
			],
			Minor: []
		}
	}
};
