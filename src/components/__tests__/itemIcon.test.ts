import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/svelte';
import { isInaccessible } from '@testing-library/dom';

const refresh = vi.hoisted(() => ({ scheduleWowheadRefresh: vi.fn() }));
vi.mock('$lib/gearing/wowheadRefresh', () => refresh);
vi.mock('$lib/gearing/wowhead', async (importOriginal) => ({
	...(await importOriginal<typeof import('$lib/gearing/wowhead')>()),
	resolveItemIconName: vi.fn(async () => null)
}));

import ItemIcon from '../gearing/itemIcon.svelte';

const PIECE = { itemId: 212345, link: 'item:212345', ilvl: 680, name: 'Test Blade' };

describe('ItemIcon', () => {
	beforeEach(() => {
		refresh.scheduleWowheadRefresh.mockClear();
	});

	afterEach(() => {
		cleanup();
	});

	it('is a plain Wowhead link when it is not selectable, and a click is left to the link', async () => {
		const { container } = render(ItemIcon, { piece: PIECE, delta: 1234 });
		const link = screen.getByRole('link');
		expect(link).toHaveAttribute('href', expect.stringContaining('item=212345'));
		expect(link).toHaveAccessibleName('Test Blade, estimated +1,234 DPS (Wowhead)');
		expect(screen.queryByRole('button')).toBeNull();
		// Not part of any selection: no green "in" or red "out" border.
		const icon = container.querySelector('.item-icon');
		expect(icon).not.toHaveClass('is-selected');
		expect(icon).not.toHaveClass('is-deselected');

		const click = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
		link.dispatchEvent(click);
		expect(click.defaultPrevented).toBe(false);
	});

	it('lets an equipped icon open Wowhead', () => {
		render(ItemIcon, { piece: PIECE, equipped: true, selectable: true, onclick: vi.fn() });
		const link = screen.getByRole('link');
		expect(link).toHaveAccessibleName('Equipped Test Blade (Wowhead)');
		const click = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
		link.dispatchEvent(click);
		expect(click.defaultPrevented).toBe(false);
	});

	it('is a toggle button with its state, name and gain when selectable', async () => {
		const onclick = vi.fn();
		render(ItemIcon, {
			piece: PIECE,
			selectable: true,
			selected: false,
			delta: -50,
			title: 'Click to select · Test Blade',
			onclick
		});
		const toggle = screen.getByRole('button');
		expect(toggle).toHaveAttribute('aria-pressed', 'false');
		expect(toggle).toHaveAccessibleName('Test Blade, estimated -50 DPS');
		expect(toggle).toHaveAccessibleDescription('Click to select · Test Blade');
		// The link stays for the mouse and the tooltip, out of the keyboard's way.
		expect(screen.queryByRole('link')).toBeNull();

		await fireEvent.click(toggle);
		expect(onclick).toHaveBeenCalledTimes(1);
	});

	it('keeps the description out of browse mode, so it is read once, not twice', () => {
		const { container } = render(ItemIcon, {
			piece: PIECE,
			delta: 10,
			title: 'Upgrade from the season catalogue'
		});
		const link = screen.getByRole('link');
		expect(link).toHaveAccessibleDescription('Upgrade from the season catalogue');
		// Only reachable through aria-describedby, never as loose text after the icon.
		const id = link.getAttribute('aria-describedby');
		const description = container.querySelector(`[id="${id}"]`);
		expect(description).toHaveAttribute('hidden');
		expect(isInaccessible(description as Element)).toBe(true);
	});

	it('marks a deselected toggle with a cross, not colour alone', () => {
		const { container } = render(ItemIcon, { piece: PIECE, selectable: true, selected: false });
		expect(container.querySelector('.item-icon-cross')).not.toBeNull();
	});

	it('toggles on a plain click of the link, and leaves modified clicks to the link', () => {
		const onclick = vi.fn();
		const { container } = render(ItemIcon, { piece: PIECE, selectable: true, onclick });
		const link = container.querySelector('a.item-icon-tip') as HTMLAnchorElement;

		const plain = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
		link.dispatchEvent(plain);
		expect(plain.defaultPrevented).toBe(true);
		expect(onclick).toHaveBeenCalledTimes(1);

		const ctrl = new MouseEvent('click', {
			bubbles: true,
			cancelable: true,
			button: 0,
			ctrlKey: true
		});
		link.dispatchEvent(ctrl);
		expect(ctrl.defaultPrevented).toBe(false);
		expect(onclick).toHaveBeenCalledTimes(1);
	});

	it('does not switch a disabled toggle', async () => {
		const onclick = vi.fn();
		render(ItemIcon, {
			piece: PIECE,
			selectable: true,
			selected: false,
			toggleDisabled: true,
			title: 'Same item as equipped, not in search',
			onclick
		});
		const toggle = screen.getByRole('button');
		expect(toggle).toHaveAttribute('aria-disabled', 'true');
		expect(toggle).toHaveAccessibleDescription('Same item as equipped, not in search');
		await fireEvent.click(toggle);
		expect(onclick).not.toHaveBeenCalled();
	});

	it('names a BiS pick as such and hides the badge text from screen readers', () => {
		const { container } = render(ItemIcon, {
			piece: PIECE,
			selectable: true,
			bis: true,
			delta: 10,
			deltaIsActual: true
		});
		expect(screen.getByRole('button')).toHaveAccessibleName(
			'Test Blade, actual gain +10 DPS, in the BiS loadout'
		);
		expect(container.querySelector('.item-icon-delta')).toHaveAttribute('aria-hidden', 'true');
		expect(container.querySelector('.item-icon-star')).not.toBeNull();
	});

	it('asks for one shared Wowhead refresh instead of running its own', () => {
		render(ItemIcon, { piece: PIECE });
		render(ItemIcon, { piece: { ...PIECE, itemId: 212346 } });
		expect(refresh.scheduleWowheadRefresh).toHaveBeenCalledTimes(2);
	});
});
