import { describe, expect, it, vi, beforeEach } from 'vitest';
import realmsData from '$lib/types/realms.json';

vi.mock('$lib/db/scoreGoals', () => ({ listScoreGoals: vi.fn(async () => []) }));
vi.mock('$lib/server/logger', () => ({ logServerError: vi.fn() }));

import { formSchema } from '../schema';
import { load } from '../+page.server';
import { listScoreGoals } from '$lib/db/scoreGoals';

describe('rating calculator form schema', () => {
	const regions = ['us', 'eu', 'tw', 'kr'] as const;

	it('accepts every realm in the realm lists', () => {
		const data = realmsData as Record<(typeof regions)[number], { value: string }[]>;
		for (const region of regions) {
			for (const realm of data[region]) {
				const result = formSchema.safeParse({
					region,
					realm: realm.value,
					characterName: 'Testchar'
				});
				expect(result.success, `${region}/${realm.value}`).toBe(true);
			}
		}
	});

	it('accepts long and accented realm slugs', () => {
		for (const realm of [
			'order-of-the-cloud-serpent',
			'culte-de-la-rive-noire',
			'chants-éternels'
		]) {
			expect(formSchema.safeParse({ region: 'eu', realm, characterName: 'Testchar' }).success).toBe(
				true
			);
		}
	});

	it('rejects China, which the form does not offer', () => {
		expect(
			formSchema.safeParse({ region: 'cn', realm: 'some-realm', characterName: 'Testchar' }).success
		).toBe(false);
	});

	it('trims the character name', () => {
		const result = formSchema.safeParse({
			region: 'us',
			realm: 'some-realm',
			characterName: '  Testchar '
		});
		expect(result.success && result.data.characterName).toBe('Testchar');
	});

	it('rejects names longer than Warcraft allows and realms that are not slugs', () => {
		expect(
			formSchema.safeParse({ region: 'us', realm: 'some-realm', characterName: 'a'.repeat(13) })
				.success
		).toBe(false);
		expect(
			formSchema.safeParse({ region: 'us', realm: 'not a slug', characterName: 'Testchar' }).success
		).toBe(false);
	});
});

describe('rating calculator load', () => {
	beforeEach(() => {
		vi.mocked(listScoreGoals).mockClear();
	});

	function event(search: string, userId?: string) {
		const url = new URL(`https://example.test/rating-calculator${search}`);
		const untrack = vi.fn(<T>(fn: () => T) => fn());
		return {
			url,
			untrack,
			parent: async () => ({ session: userId ? { user: { id: userId } } : null })
		};
	}

	async function run(search: string, userId?: string) {
		const e = event(search, userId);
		const result = (await load(e as never)) as Record<string, unknown>;
		return { result, e };
	}

	it('builds the score title from a whole score and reads it untracked', async () => {
		const { result, e } = await run('?score=2000');
		expect(result.seoTitle).toContain('2000');
		// The page shows this title only while the live URL still has this score.
		expect(result.seoScore).toBe(2000);
		expect(e.untrack).toHaveBeenCalled();
	});

	it('ignores scores the calculator does not read the same way', async () => {
		for (const search of ['?score=1e3', '?score=1500.7', '?score=99999999', '?score=0']) {
			const { result } = await run(search);
			expect(result.seoTitle, search).toBeUndefined();
			expect(result.seoScore, search).toBeNull();
		}
	});

	it('loads goals only for a signed-in player', async () => {
		await run('');
		expect(listScoreGoals).not.toHaveBeenCalled();
		await run('', 'user-1');
		expect(listScoreGoals).toHaveBeenCalledWith('user-1');
	});
});
