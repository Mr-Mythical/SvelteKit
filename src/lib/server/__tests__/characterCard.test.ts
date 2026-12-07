import { describe, expect, it } from 'vitest';
import { inflateSync } from 'node:zlib';
import { canRenderName, cardFacts, renderCharacterCard } from '../og/characterCard';
import { scoreFormula } from '$lib/calculations/keystoneCalculations';
import type { CharacterProfile } from '../characterProfile';

function profile(overrides: Partial<CharacterProfile['data']['armory']> = {}): CharacterProfile {
	return {
		key: { region: 'eu', realm: 'tarren-mill', name: 'thrall' },
		data: {
			armory: {
				name: 'Thrall',
				realm: 'Tarren Mill',
				realmSlug: 'tarren-mill',
				region: 'eu',
				level: 90,
				characterClass: 'Mage',
				activeSpec: 'Fire',
				guild: { name: 'Pugs Anonymous', realmSlug: 'tarren-mill' },
				equippedItemLevel: 292,
				equipped: [],
				paperDoll: null,
				notes: [],
				...overrides
			} as CharacterProfile['data']['armory'],
			score: scoreFormula(12, 1),
			runs: [
				{
					dungeon: 'Altar of Fangs',
					mythic_level: 12,
					num_keystone_upgrades: 1,
					score: scoreFormula(12, 1)
				}
			],
			hasMythicPlus: true
		},
		fetchedAt: '2026-12-07T10:00:00.000Z',
		stale: false,
		week: { gain: 43, since: '2026-12-02T04:00:00.000Z' },
		history: []
	};
}

describe('cardFacts', () => {
	it('summarises the character for the share image', () => {
		const facts = cardFacts(profile(), {
			realm: { rank: 1204, of: 5000 },
			spec: { rank: 3, of: 90, className: 'Mage', specName: 'Fire' }
		});
		expect(facts).toMatchObject({
			name: 'Thrall',
			eyebrow: 'EU · Tarren Mill',
			meta: 'Fire Mage · <Pugs Anonymous> · 292 item level',
			classColor: '#3FC7EB',
			weekGain: 43,
			rank: '#1,204 on Tarren Mill · #3 Fire Mage EU'
		});
		expect(facts.next?.gain).toBeGreaterThan(0);
	});
});

describe('renderCharacterCard', () => {
	it('draws a valid 1200×630 PNG', async () => {
		const started = performance.now();
		const png = await renderCharacterCard(cardFacts(profile(), null));
		const ms = performance.now() - started;
		expect([...png.subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
		const view = new DataView(png.buffer, png.byteOffset);
		expect(view.getUint32(16)).toBe(1200);
		expect(view.getUint32(20)).toBe(630);

		// The decompressed image has the expected size and the name is drawn in the class colour.
		const idatLength = view.getUint32(33);
		const raw = inflateSync(png.subarray(41, 41 + idatLength));
		expect(raw.length).toBe((1200 * 3 + 1) * 630);
		let classPixels = 0;
		for (let y = 150; y < 230; y++) {
			for (let x = 72; x < 400; x++) {
				const i = y * 3601 + 1 + x * 3;
				if (raw[i] === 0x3f && raw[i + 1] === 0xc7 && raw[i + 2] === 0xeb) classPixels++;
			}
		}
		expect(classPixels).toBeGreaterThan(1000);
		console.log(`card rendered in ${ms.toFixed(0)} ms, ${png.length} bytes`);
	});

	it('knows which names the bundled fonts can draw', () => {
		expect(canRenderName('Thrall')).toBe(true);
		expect(canRenderName('Ålvä')).toBe(true);
		expect(canRenderName('Гордунни')).toBe(true);
		expect(canRenderName('하늘')).toBe(false);
	});
});
