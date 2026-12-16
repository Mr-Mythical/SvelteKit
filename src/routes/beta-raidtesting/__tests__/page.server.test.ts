import { describe, expect, it } from 'vitest';
import { isRedirect } from '@sveltejs/kit';
import { load } from '../+page.server';

describe('/beta-raidtesting', () => {
	it('sends visitors to /raid for good', () => {
		let thrown: unknown;
		try {
			load({} as Parameters<typeof load>[0]);
		} catch (error) {
			thrown = error;
		}
		expect(isRedirect(thrown)).toBe(true);
		expect(thrown).toMatchObject({ status: 308, location: '/raid' });
	});
});
