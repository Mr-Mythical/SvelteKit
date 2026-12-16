import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/svelte';
import { page } from '$app/state';
import Header from '../layout/header.svelte';

vi.mock('$lib/analytics/client', () => ({ track: vi.fn() }));

describe('Header', () => {
	beforeEach(() => {
		Element.prototype.scrollIntoView = vi.fn();
	});

	afterEach(() => {
		document.body.innerHTML = '';
		(page as unknown as { data: Record<string, unknown> }).data = {};
	});

	it('closes the phone menu on Escape and returns focus to its button', async () => {
		render(Header);
		const toggle = screen.getByRole('button', { name: 'Open menu' });
		await fireEvent.click(toggle);
		expect(document.getElementById('mobile-nav')).not.toBeNull();
		await fireEvent.keyDown(window, { key: 'Escape' });
		expect(document.getElementById('mobile-nav')).toBeNull();
		expect(document.activeElement).toBe(toggle);
	});

	it('lets the search field clear its text first, then closes the panel', async () => {
		render(Header);
		const toggle = screen.getByRole('button', { name: 'Search characters, guilds and teams' });
		await fireEvent.click(toggle);
		const panel = document.getElementById('mobile-search')!;
		const field = within(panel).getByRole('combobox');
		await fireEvent.input(field, { target: { value: 'x' } });

		// The field uses the first presses itself: closing its results, then clearing.
		await fireEvent.keyDown(field, { key: 'Escape' });
		await fireEvent.keyDown(field, { key: 'Escape' });
		expect(document.getElementById('mobile-search')).not.toBeNull();
		expect((field as HTMLInputElement).value).toBe('');

		await fireEvent.keyDown(field, { key: 'Escape' });
		expect(document.getElementById('mobile-search')).toBeNull();
		expect(document.activeElement).toBe(
			screen.getByRole('button', { name: 'Search characters, guilds and teams' })
		);
	});

	it('"/" focuses the phone search field even when the panel is already open', async () => {
		render(Header);
		await fireEvent.click(
			screen.getByRole('button', { name: 'Search characters, guilds and teams' })
		);
		const field = within(document.getElementById('mobile-search')!).getByRole('combobox');
		field.blur();
		expect(document.activeElement).not.toBe(field);
		await fireEvent.keyDown(document.body, { key: '/' });
		expect(document.activeElement).toBe(field);
	});

	it('names each list in the phone menu by its group', async () => {
		render(Header);
		await fireEvent.click(screen.getByRole('button', { name: 'Open menu' }));
		const menu = document.getElementById('mobile-nav')!;
		const lists = within(menu).getAllByRole('list');
		expect(lists.length).toBeGreaterThan(1);
		for (const list of lists) {
			const labelId = list.getAttribute('aria-labelledby');
			expect(labelId).toBeTruthy();
			expect(document.getElementById(labelId!)?.textContent).toBeTruthy();
		}
		expect(within(menu).getByRole('list', { name: 'More' })).toBeInTheDocument();
	});

	it('says what the theme button does and whether it is on', () => {
		render(Header);
		const button = screen.getByRole('button', { name: 'Dark theme' });
		expect(button.getAttribute('aria-pressed')).toMatch(/^(true|false)$/);
	});

	it('shows the profile menu with the BattleTag Auth.js keeps in user.name', () => {
		(page as unknown as { data: Record<string, unknown> }).data = {
			session: { user: { name: 'Tester#1234' }, expires: '2999-01-01T00:00:00.000Z' }
		};
		render(Header);
		expect(screen.getByRole('button', { name: 'Your profile: Tester#1234' })).toBeInTheDocument();
	});
});
