import { describe, expect, it } from 'vitest';
import {
	CODE_LENGTH,
	cleanLevel,
	cleanMembers,
	cleanTeamName,
	isTeamCode,
	parseTeamCode,
	randomTeamCode,
	sameTeam,
	teamSummary,
	TEAM_NAME_MAX
} from '../savedTeam';

describe('team codes', () => {
	it('makes codes of the readable alphabet that pass the check', () => {
		for (let i = 0; i < 200; i++) {
			const code = randomTeamCode();
			expect(code).toHaveLength(CODE_LENGTH);
			expect(code).not.toMatch(/[01ilo]/);
			expect(isTeamCode(code)).toBe(true);
		}
	});

	it('rejects codes of the wrong length or with look-alike characters', () => {
		expect(isTeamCode('k7m2q')).toBe(false);
		expect(isTeamCode('k7m2qpp')).toBe(false);
		expect(isTeamCode('k7m2q0')).toBe(false);
		expect(isTeamCode('K7M2QP')).toBe(false);
	});

	it('reads a code from the code itself or a link to the team', () => {
		expect(parseTeamCode(' K7M2QP ')).toBe('k7m2qp');
		expect(parseTeamCode('https://mrmythical.com/t/k7m2qp')).toBe('k7m2qp');
		expect(parseTeamCode('mrmythical.com/t/k7m2qp/?ref=discord')).toBe('k7m2qp');
		expect(parseTeamCode('https://mrmythical.com/team')).toBeNull();
		expect(parseTeamCode('')).toBeNull();
	});
});

describe('cleaning input', () => {
	it('trims names, folds whitespace and drops control characters', () => {
		expect(cleanTeamName('  Tuesday \n crew\u0007 ')).toBe('Tuesday crew');
		expect(cleanTeamName('   ')).toBeNull();
		expect(cleanTeamName('x'.repeat(TEAM_NAME_MAX + 1))).toBeNull();
		expect(cleanTeamName(42)).toBeNull();
	});

	it('drops angle brackets, so a name never carries a tag', () => {
		expect(cleanTeamName('</title><script>alert(1)</script>')).toBe('/titlescriptalert(1)/script');
		expect(cleanTeamName('Tuesday <3 crew')).toBe('Tuesday 3 crew');
		expect(cleanTeamName('<>')).toBeNull();
	});

	it('drops zero-width and bidi characters but keeps joiners', () => {
		expect(cleanTeamName('\u200b')).toBeNull();
		expect(cleanTeamName('\u2060\ufeff\u00ad')).toBeNull();
		expect(cleanTeamName('\u202eabc')).toBe('abc');
		expect(cleanTeamName('Tues\u200bday \u2067crew\u2069')).toBe('Tuesday crew');
		// A family emoji is people joined by U+200D; it must stay one emoji.
		const family = '\u{1F468}\u200d\u{1F469}\u200d\u{1F467}';
		expect(cleanTeamName(`Crew ${family}`)).toBe(`Crew ${family}`);
		// Persian needs the zero-width non-joiner.
		expect(cleanTeamName('\u0645\u06cc\u200c\u0631\u0648\u06cc\u0645')).toBe(
			'\u0645\u06cc\u200c\u0631\u0648\u06cc\u0645'
		);
	});

	it('canonicalises and de-duplicates members, and refuses bad or too many', () => {
		expect(
			cleanMembers(['EU:Tarren-Mill:Thrall', 'eu:tarren-mill:thrall', 'us:area-52:jaina'])
		).toEqual(['eu:tarren-mill:thrall', 'us:area-52:jaina']);
		expect(cleanMembers([])).toBeNull();
		expect(cleanMembers(['eu:tarren-mill:th'])).toEqual(['eu:tarren-mill:th']);
		expect(cleanMembers(['eu:tarren-mill:t'])).toBeNull();
		expect(cleanMembers(['xx:tarren-mill:thrall'])).toBeNull();
		expect(cleanMembers('eu:tarren-mill:thrall')).toBeNull();
		const six = ['aa', 'bb', 'cc', 'dd', 'ee', 'ff'].map((n) => `eu:tarren-mill:${n}`);
		expect(cleanMembers(six)).toBeNull();
	});

	it('accepts members on realms whose slugs keep their accents', () => {
		expect(cleanMembers(['EU:Chants-Éternels:Thrall'])).toEqual(['eu:chants-éternels:thrall']);
	});

	it('refuses a list far longer than a team before reading it all', () => {
		const repeated = Array(5 * 4).fill('eu:tarren-mill:thrall');
		expect(cleanMembers(repeated)).toEqual(['eu:tarren-mill:thrall']);
		expect(cleanMembers([...repeated, 'eu:tarren-mill:thrall'])).toBeNull();
		// Stops at the sixth distinct member even when later entries are junk.
		const names = ['aa', 'bb', 'cc', 'dd', 'ee', 'ff'].map((n) => `eu:tarren-mill:${n}`);
		expect(cleanMembers([...names, 'not a key'])).toBeNull();
	});

	it('keeps null as "suggest a level" and refuses levels out of range', () => {
		expect(cleanLevel(null)).toBeNull();
		expect(cleanLevel(12)).toBe(12);
		expect(cleanLevel(1)).toBeUndefined();
		expect(cleanLevel(12.5)).toBeUndefined();
		expect(cleanLevel('12')).toBeUndefined();
		expect(cleanLevel(undefined)).toBeUndefined();
	});
});

describe('teamSummary and sameTeam', () => {
	const team = {
		code: 'k7m2qp',
		userId: 'u1',
		name: 'Tuesday crew',
		members: ['eu:tarren-mill:thrall', 'us:area-52:jaina'],
		level: null,
		createdAt: new Date(),
		updatedAt: new Date()
	};

	it('leaves the owner out and adds the short link', () => {
		expect(teamSummary(team)).toEqual({
			code: 'k7m2qp',
			name: 'Tuesday crew',
			members: team.members,
			level: null,
			path: '/t/k7m2qp'
		});
	});

	it('compares members in order and the level', () => {
		expect(sameTeam(team, { members: [...team.members], level: null })).toBe(true);
		expect(sameTeam(team, { members: [...team.members].reverse(), level: null })).toBe(false);
		expect(sameTeam(team, { members: team.members, level: 12 })).toBe(false);
		expect(sameTeam(team, { members: team.members.slice(1), level: null })).toBe(false);
	});
});
