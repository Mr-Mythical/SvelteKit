import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/svelte';
import DungeonCombobox from '../combobox/dungeonCombobox.svelte';

describe('DungeonCombobox', () => {
	const mockDungeons = [
		{ value: 'dungeon1', label: 'Mythic+ Dungeon 1', short_name: 'MD1' },
		{ value: 'dungeon2', label: 'Mythic+ Dungeon 2', short_name: 'MD2' },
		{ value: 'dungeon3', label: 'Raid Dungeon 1', short_name: 'RD1' }
	];

	afterEach(() => {
		cleanup();
	});

	it('should render with placeholder text when no selection', () => {
		const mockOnSelect = vi.fn();

		render(DungeonCombobox, {
			props: {
				dungeons: mockDungeons,
				selectedValue: '',
				onSelect: mockOnSelect,
				triggerId: 'test-trigger-1'
			}
		});

		// Use getAllByText to handle multiple elements (desktop and mobile versions)
		const elements = screen.getAllByText('Pick a dungeon…');
		expect(elements.length).toBeGreaterThan(0);
	});

	it('should display selected dungeon label', () => {
		const mockOnSelect = vi.fn();

		render(DungeonCombobox, {
			props: {
				dungeons: mockDungeons,
				selectedValue: 'dungeon1',
				onSelect: mockOnSelect,
				triggerId: 'test-trigger-2'
			}
		});

		expect(screen.getByText('Mythic+ Dungeon 1')).toBeDefined();
	});

	it('renders a button that opens the list', () => {
		const mockOnSelect = vi.fn();

		render(DungeonCombobox, {
			props: {
				dungeons: mockDungeons,
				selectedValue: '',
				onSelect: mockOnSelect,
				triggerId: 'test-trigger-3'
			}
		});

		const trigger = screen.getByRole('button');
		expect(trigger.getAttribute('id')).toBe('test-trigger-3');
		// A popover button, not a combobox that promises a listbox of its own.
		expect(trigger.getAttribute('role')).toBeNull();
		expect(trigger.getAttribute('aria-haspopup')).not.toBe('listbox');
	});

	it('should handle empty dungeons array gracefully', () => {
		const mockOnSelect = vi.fn();

		render(DungeonCombobox, {
			props: {
				dungeons: [],
				selectedValue: '',
				onSelect: mockOnSelect,
				triggerId: 'test-trigger-4'
			}
		});

		const elements = screen.getAllByText('Pick a dungeon…');
		expect(elements.length).toBeGreaterThan(0);
	});

	it('is named by the label it is given, then its value', () => {
		render(DungeonCombobox, {
			props: {
				dungeons: mockDungeons,
				selectedValue: 'dungeon2',
				onSelect: vi.fn(),
				triggerId: 'row-2-dungeon',
				label: 'Dungeon for row 2'
			}
		});
		const trigger = screen.getByRole('button');
		expect(trigger.getAttribute('aria-labelledby')).toBe('row-2-dungeon-name row-2-dungeon-label');
		expect(document.getElementById('row-2-dungeon-name')?.textContent).toBe('Dungeon for row 2');
	});

	it('puts its options in a listbox the search box controls', async () => {
		render(DungeonCombobox, {
			props: {
				dungeons: mockDungeons,
				selectedValue: '',
				onSelect: vi.fn(),
				triggerId: 'test-trigger-5'
			}
		});
		// jsdom has no scrollIntoView; the command menu calls it on the highlighted item.
		Element.prototype.scrollIntoView = vi.fn();
		await fireEvent.click(screen.getByRole('button'));
		const listbox = await screen.findByRole('listbox');
		expect(listbox.querySelectorAll('[role="option"]')).toHaveLength(3);
		const input = screen.getByLabelText('Search dungeons');
		const controlled = document.getElementById(input.getAttribute('aria-controls') ?? '');
		expect(controlled).not.toBeNull();
		expect(listbox.contains(controlled)).toBe(true);
	});
});
