import { beforeEach, describe, expect, it, vi } from 'vitest';

const snapshots = vi.hoisted(() => ({ isCharacterHidden: vi.fn() }));
const roster = vi.hoisted(() => ({ getStoredCharacters: vi.fn() }));
const db = vi.hoisted(() => ({ connection: 'one' }));
vi.mock('$lib/db/characterSnapshots', () => snapshots);
vi.mock('$lib/data/myWow/userCharacters', () => roster);
vi.mock('$lib/db/userDb', () => ({ getUserDb: () => db }));
vi.mock('$lib/server/characterViewer', () => ({
	ownsCharacter: (
		stored: { region: string; realmSlug: string; characterName: string }[],
		key: { region: string; realm: string; name: string }
	) =>
		stored.some(
			(c) =>
				c.region === key.region &&
				c.realmSlug === key.realm &&
				c.characterName.toLowerCase() === key.name
		)
}));

import { hiddenFromVisitor, sessionUserId } from '../hiddenCharacter';

const KEY = { region: 'eu', realm: 'test-realm', name: 'testchar' };
const OWNED = [{ region: 'eu', realmSlug: 'test-realm', characterName: 'Testchar' }];

beforeEach(() => {
	vi.clearAllMocks();
	snapshots.isCharacterHidden.mockResolvedValue(false);
	roster.getStoredCharacters.mockResolvedValue([]);
});

describe('hiddenFromVisitor', () => {
	it('lets everyone see a character that is not hidden, without reading the session', async () => {
		const visitor = vi.fn(async () => null);
		expect(await hiddenFromVisitor(KEY, visitor)).toBe(false);
		expect(snapshots.isCharacterHidden).toHaveBeenCalledWith(KEY, db);
		expect(visitor).not.toHaveBeenCalled();
		expect(roster.getStoredCharacters).not.toHaveBeenCalled();
	});

	it('hides a hidden character from signed-out visitors', async () => {
		snapshots.isCharacterHidden.mockResolvedValue(true);
		expect(await hiddenFromVisitor(KEY, async () => null)).toBe(true);
	});

	it('hides a hidden character from signed-in visitors who do not own it', async () => {
		snapshots.isCharacterHidden.mockResolvedValue(true);
		roster.getStoredCharacters.mockResolvedValue([
			{ region: 'eu', realmSlug: 'test-realm', characterName: 'Otherchar' }
		]);
		expect(await hiddenFromVisitor(KEY, async () => 'user-2')).toBe(true);
		expect(roster.getStoredCharacters).toHaveBeenCalledWith('user-2', db);
	});

	it('shows a hidden character to its owner', async () => {
		snapshots.isCharacterHidden.mockResolvedValue(true);
		roster.getStoredCharacters.mockResolvedValue(OWNED);
		expect(await hiddenFromVisitor(KEY, async () => 'user-1')).toBe(false);
	});

	it('throws when the check cannot be made, so callers fail closed', async () => {
		snapshots.isCharacterHidden.mockRejectedValue(new Error('database down'));
		await expect(hiddenFromVisitor(KEY, async () => null)).rejects.toThrow('database down');
	});
});

describe('sessionUserId', () => {
	it("reads the signed-in user's id, and null when signed out", async () => {
		const signedIn = { auth: async () => ({ user: { id: 'user-1' }, expires: '' }) };
		expect(await sessionUserId(signedIn as unknown as App.Locals)).toBe('user-1');
		expect(await sessionUserId({ auth: async () => null } as unknown as App.Locals)).toBeNull();
		expect(await sessionUserId({} as App.Locals)).toBeNull();
	});
});
