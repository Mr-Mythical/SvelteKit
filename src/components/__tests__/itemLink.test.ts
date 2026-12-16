import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/svelte';
import ItemLink from '../gearing/itemLink.svelte';

describe('ItemLink', () => {
	afterEach(() => cleanup());

	it('links to Wowhead with the bonus IDs and item level, in a new tab', () => {
		render(ItemLink, {
			piece: { itemId: 212345, link: 'item:212345:10390:6652', ilvl: 678.4, name: 'Test Blade' },
			class: 'extra'
		});
		const link = screen.getByRole('link', { name: 'Test Blade' });
		expect(link).toHaveAttribute(
			'href',
			'https://www.wowhead.com/item=212345&bonus=10390%3A6652&ilvl=678'
		);
		expect(link).toHaveAttribute('data-wowhead', 'item=212345&bonus=10390:6652&ilvl=678');
		expect(link).toHaveAttribute('target', '_blank');
		expect(link).toHaveAttribute('rel', 'noopener noreferrer');
		expect(link).toHaveClass('item-link', 'extra');
	});

	it('falls back to the item ID when the piece has no name', () => {
		render(ItemLink, { piece: { itemId: 212345, link: '', ilvl: 0, name: '' } });
		const link = screen.getByRole('link', { name: '212345' });
		// No bonus IDs and no item level: a bare item URL.
		expect(link).toHaveAttribute('href', 'https://www.wowhead.com/item=212345');
		expect(link).toHaveAttribute('data-wowhead', 'item=212345');
	});

	it('shows plain text, not a link, when there is no usable item', () => {
		const { container } = render(ItemLink, { piece: null, class: 'muted' });
		expect(screen.queryByRole('link')).toBeNull();
		const span = container.querySelector('span');
		expect(span).toHaveTextContent('—');
		expect(span).toHaveClass('muted');
	});

	it('uses the given fallback for a piece with an invalid item ID', () => {
		render(ItemLink, {
			piece: { itemId: 0, link: '', ilvl: 600, name: 'Nothing' },
			fallback: 'Empty slot'
		});
		expect(screen.queryByRole('link')).toBeNull();
		expect(screen.getByText('Empty slot')).toBeInTheDocument();
	});
});
