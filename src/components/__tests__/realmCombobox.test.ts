import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/svelte';
import RealmCombobox from '../combobox/realmCombobox.svelte';

const options = [
	{ value: 'silvermoon', label: 'Silvermoon' },
	{ value: 'stormrage', label: 'Stormrage' }
];

afterEach(() => {
	cleanup();
	document.body.innerHTML = '';
});

describe('RealmCombobox', () => {
	it('shows the placeholder with a real ellipsis', () => {
		render(RealmCombobox, { options, onSelect: vi.fn(), triggerId: 'realm-a' });
		expect(screen.getByText('Pick a realm…')).toBeInTheDocument();
	});

	it("keeps the page's <label for> as the field's name, then the value", async () => {
		const label = document.createElement('label');
		label.htmlFor = 'realm-b';
		label.textContent = 'Realm';
		document.body.appendChild(label);
		render(RealmCombobox, {
			options,
			selectedValue: 'stormrage',
			onSelect: vi.fn(),
			triggerId: 'realm-b'
		});
		await Promise.resolve();
		const trigger = screen.getByRole('button', { name: 'Realm Stormrage' });
		expect(trigger.getAttribute('aria-labelledby')).toBe('realm-b-field-label realm-b-label');
		expect(trigger).not.toHaveTextContent('Toggle dropdown');
	});

	it('uses a label id it is given', () => {
		const heading = document.createElement('span');
		heading.id = 'my-realm-heading';
		heading.textContent = 'Home realm';
		document.body.appendChild(heading);
		render(RealmCombobox, {
			options,
			selectedValue: 'silvermoon',
			onSelect: vi.fn(),
			triggerId: 'realm-c',
			labelId: 'my-realm-heading'
		});
		expect(screen.getByRole('button', { name: 'Home realm Silvermoon' })).toBeInTheDocument();
	});

	it('points aria-describedby at the description it is given, and sets none otherwise', () => {
		const hint = document.createElement('p');
		hint.id = 'realm-hint';
		hint.textContent = 'The realm your character is on.';
		document.body.appendChild(hint);
		render(RealmCombobox, {
			options,
			onSelect: vi.fn(),
			triggerId: 'realm-d',
			label: 'Realm',
			describedBy: 'realm-hint'
		});
		render(RealmCombobox, { options, onSelect: vi.fn(), triggerId: 'realm-e', label: 'Other' });
		expect(document.getElementById('realm-d')).toHaveAccessibleDescription(
			'The realm your character is on.'
		);
		expect(document.getElementById('realm-e')).not.toHaveAttribute('aria-describedby');
	});
});
