import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/svelte';
import { forgetAccount } from '$lib/account/accountStore.svelte';
import ProfileMenu from '../layout/profileMenu.svelte';

vi.mock('@auth/sveltekit/client', () => ({ signOut: vi.fn() }));

const emptyAccount = {
	characters: [],
	teams: [],
	guilds: [],
	discordLinked: false,
	profile: null
};

describe('ProfileMenu', () => {
	beforeEach(() => {
		vi.mocked(fetch).mockImplementation(async () => new Response(JSON.stringify(emptyAccount)));
	});

	afterEach(() => {
		forgetAccount();
		vi.mocked(fetch).mockReset();
	});

	function trigger() {
		return screen.getByRole('button', { name: 'Your profile: Tester#1234' });
	}

	it('shows the name without the BattleTag number on the button', () => {
		render(ProfileMenu, { battletag: 'Tester#1234', supporter: false });
		expect(trigger()).toHaveTextContent('Tester');
		expect(trigger()).not.toHaveTextContent('#1234');
		expect(trigger()).toHaveAttribute('aria-expanded', 'false');
	});

	it('opens the account panel and tells the header it opened', async () => {
		const onopen = vi.fn();
		render(ProfileMenu, { battletag: 'Tester#1234', supporter: false, onopen });

		await fireEvent.click(trigger());

		expect(trigger()).toHaveAttribute('aria-expanded', 'true');
		const panelId = trigger().getAttribute('aria-controls');
		expect(panelId && document.getElementById(panelId)).toBeTruthy();
		expect(onopen).toHaveBeenCalledTimes(1);
	});

	it('closes on Escape and gives focus back to its button', async () => {
		render(ProfileMenu, { battletag: 'Tester#1234', supporter: false });
		await fireEvent.click(trigger());

		await fireEvent.keyDown(window, { key: 'Escape' });

		expect(trigger()).toHaveAttribute('aria-expanded', 'false');
		expect(document.activeElement).toBe(trigger());
	});

	it('closes when the visitor presses outside it', async () => {
		render(ProfileMenu, { battletag: 'Tester#1234', supporter: false });
		await fireEvent.click(trigger());

		await fireEvent.pointerDown(document.body);

		expect(trigger()).toHaveAttribute('aria-expanded', 'false');
	});

	it('starts loading the account when the button is hovered or focused', async () => {
		render(ProfileMenu, { battletag: 'Tester#1234', supporter: false });
		await fireEvent.focus(trigger());
		expect(vi.mocked(fetch).mock.calls.map(([input]) => String(input))).toContain('/api/account');
	});
});
