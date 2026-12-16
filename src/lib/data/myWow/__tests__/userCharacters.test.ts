import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PgDialect } from 'drizzle-orm/pg-core';
import type { SQL } from 'drizzle-orm';

const calls = vi.hoisted(() => ({ steps: [] as Array<{ kind: string; value: unknown }> }));

vi.mock('$lib/db/userDb', () => {
	const tx = {
		insert: () => ({
			values: (rows: unknown[]) => ({
				onConflictDoUpdate: async (config: unknown) => {
					calls.steps.push({ kind: 'upsert', value: { rows, config } });
				}
			})
		}),
		delete: () => ({
			where: async (condition: SQL) => {
				calls.steps.push({ kind: 'delete', value: condition });
			}
		})
	};
	return {
		getUserDb: () => ({ transaction: async (fn: (t: typeof tx) => Promise<void>) => fn(tx) })
	};
});

import { replaceStoredCharacters, type CharacterUpsertInput } from '../userCharacters';

const dialect = new PgDialect();

function character(name: string, region: CharacterUpsertInput['region']): CharacterUpsertInput {
	return {
		region,
		realmSlug: 'test-realm',
		realmName: 'Test Realm',
		characterName: name,
		level: 90,
		className: 'Mage',
		raceName: 'Human',
		faction: 'ALLIANCE',
		guildName: null,
		guildRealm: null,
		guildRegion: null
	};
}

beforeEach(() => {
	calls.steps = [];
});

describe('replaceStoredCharacters', () => {
	it('upserts first and then deletes only the older rows, so overlapping refreshes do not collide', async () => {
		await replaceStoredCharacters('user-1', [character('Mage', 'eu'), character('Priest', 'us')]);

		expect(calls.steps.map((s) => s.kind)).toEqual(['upsert', 'delete']);
		const { rows } = calls.steps[0].value as { rows: Array<{ fetchedAt: Date }> };
		expect(rows).toHaveLength(2);
		const query = dialect.sqlToQuery(calls.steps[1].value as SQL);
		expect(query.sql).toContain('"fetched_at" <');
		expect(query.sql).not.toContain('"region" in');
		expect(query.params).toContain('user-1');
	});

	it('limits the delete to the regions that were refreshed', async () => {
		await replaceStoredCharacters('user-1', [character('Priest', 'us')], ['us', 'kr']);

		const query = dialect.sqlToQuery(calls.steps[1].value as SQL);
		expect(query.sql).toContain('"region" in');
		expect(query.params).toEqual(expect.arrayContaining(['us', 'kr']));
		expect(query.params).not.toContain('eu');
	});

	it('deletes a refreshed region that has no characters left', async () => {
		await replaceStoredCharacters('user-1', [], ['eu']);
		expect(calls.steps.map((s) => s.kind)).toEqual(['delete']);
	});

	it('touches nothing when no region was refreshed', async () => {
		await replaceStoredCharacters('user-1', [], []);
		expect(calls.steps).toEqual([]);
	});
});
