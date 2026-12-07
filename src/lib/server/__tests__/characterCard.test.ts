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
			hasMythicPlus: true,
			ranks: {
				overall: { world: 5210, region: 1204, realm: 31 },
				spec: { specName: 'Fire', world: 12, region: 3, realm: 1 }
			}
		},
		fetchedAt: '2026-12-07T10:00:00.000Z',
		stale: false,
		week: { gain: 43, since: '2026-12-02T04:00:00.000Z', fromReset: true },
		history: []
	};
}

describe('cardFacts', () => {
	it('summarises the character for the share image', () => {
		const facts = cardFacts(profile());
		expect(facts).toMatchObject({
			name: 'Thrall',
			eyebrow: 'EU · Tarren Mill',
			meta: 'Fire Mage · <Pugs Anonymous> · 292 item level',
			classColor: '#3FC7EB',
			scoreColor: null,
			weekGain: 43,
			rank: '#1,204 in EU · #3 Fire Mage in EU'
		});
		expect(facts.next?.gain).toBeGreaterThan(0);
	});

	it('takes the colour of the score from Raider.IO’s scale', () => {
		const tiers = [
			[300, '40ff27'],
			[200, 'ffffff']
		] as const;
		expect(cardFacts(profile(), tiers).scoreColor).toBe('#40ff27');
		const noRuns = profile();
		noRuns.data.hasMythicPlus = false;
		expect(cardFacts(noRuns, tiers).scoreColor).toBeNull();
	});
});

describe('renderCharacterCard', () => {
	/** Decode the palette PNG into its palette and one palette index per pixel. */
	function decode(png: Uint8Array) {
		const view = new DataView(png.buffer, png.byteOffset);
		const chunks = new Map<string, Uint8Array>();
		for (let offset = 8; offset < png.length; ) {
			const length = view.getUint32(offset);
			const type = String.fromCharCode(...png.subarray(offset + 4, offset + 8));
			chunks.set(type, png.subarray(offset + 8, offset + 8 + length));
			offset += 12 + length;
		}
		return {
			width: view.getUint32(16),
			height: view.getUint32(20),
			colourType: png[25],
			palette: chunks.get('PLTE')!,
			rows: inflateSync(chunks.get('IDAT')!)
		};
	}

	it('draws a valid 1200×630 palette PNG', async () => {
		const png = await renderCharacterCard(cardFacts(profile()));
		expect([...png.subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
		const image = decode(png);
		expect(image).toMatchObject({ width: 1200, height: 630, colourType: 3 });
		expect(image.palette.length % 3).toBe(0);
		expect(image.palette.length).toBeLessThanOrEqual(256 * 3);
		expect(image.rows.length).toBe((1200 + 1) * 630);

		// The name is drawn in the class colour, on the dark background.
		const colourAt = (x: number, y: number) => {
			const index = image.rows[y * 1201 + 1 + x];
			return [...image.palette.subarray(index * 3, index * 3 + 3)];
		};
		expect(colourAt(1100, 300)).toEqual([0x11, 0x0a, 0x0b]);
		let classPixels = 0;
		for (let y = 150; y < 230; y++) {
			for (let x = 72; x < 400; x++) {
				const [r, g, b] = colourAt(x, y);
				if (r === 0x3f && g === 0xc7 && b === 0xeb) classPixels++;
			}
		}
		expect(classPixels).toBeGreaterThan(1000);
	});

	it('draws the score in its colour, and in the text colour without one', async () => {
		const scorePixels = async (scoreColor: string | null, [r, g, b]: number[]) => {
			const image = decode(await renderCharacterCard({ ...cardFacts(profile()), scoreColor }));
			expect(image.palette.length).toBeLessThanOrEqual(256 * 3);
			let count = 0;
			for (let y = 400; y < 510; y++) {
				for (let x = 72; x < 500; x++) {
					const index = image.rows[y * 1201 + 1 + x];
					const colour = image.palette.subarray(index * 3, index * 3 + 3);
					if (colour[0] === r && colour[1] === g && colour[2] === b) count++;
				}
			}
			return count;
		};
		expect(await scorePixels('#40ff27', [0x40, 0xff, 0x27])).toBeGreaterThan(1000);
		expect(await scorePixels('#40ff27', [0xff, 0xfa, 0xf5])).toBe(0);
		expect(await scorePixels(null, [0xff, 0xfa, 0xf5])).toBeGreaterThan(1000);
	});

	it('draws names in extended Latin, Cyrillic and Greek', async () => {
		for (const name of ['Ålvä', 'Гордунни', 'Ωμέγα']) {
			const png = await renderCharacterCard({ ...cardFacts(profile()), name });
			expect(png.length).toBeGreaterThan(5000);
		}
	});

	it('knows which names the bundled fonts can draw', () => {
		expect(canRenderName('Thrall')).toBe(true);
		expect(canRenderName('Ålvä')).toBe(true);
		expect(canRenderName('Гордунни')).toBe(true);
		expect(canRenderName('하늘')).toBe(false);
	});
});
