import { describe, expect, it } from 'vitest';
import { render, screen, within } from '@testing-library/svelte';
import Pager from '../directory/pager.svelte';

describe('Pager', () => {
	it('renders nothing for a list that fits on one page', () => {
		const { container } = render(Pager, {
			base: '/character/top',
			page: 1,
			pages: 1,
			label: 'Top characters'
		});
		expect(container.querySelector('nav')).toBeNull();
	});

	it('links every page, marks the current one, and uses the bare path for page 1', () => {
		render(Pager, { base: '/character/top', page: 2, pages: 3, label: 'Top characters' });

		const nav = screen.getByRole('navigation', { name: 'Top characters, pages' });
		const current = within(nav).getByRole('link', { name: 'Page 2' });
		expect(current).toHaveAttribute('aria-current', 'page');
		expect(within(nav).getByRole('link', { name: 'Page 1' })).toHaveAttribute(
			'href',
			'/character/top'
		);
		expect(within(nav).getByRole('link', { name: 'Page 3' })).toHaveAttribute(
			'href',
			'/character/top/3'
		);
		expect(within(nav).getByRole('link', { name: 'Page 1' })).not.toHaveAttribute('aria-current');
	});

	it('offers Previous and Next only where there is a page to go to', () => {
		const first = render(Pager, { base: '/guild/top', page: 1, pages: 2, label: 'Top guilds' });
		expect(screen.queryByRole('link', { name: 'Previous' })).toBeNull();
		expect(screen.getByRole('link', { name: 'Next' })).toHaveAttribute('href', '/guild/top/2');
		first.unmount();

		render(Pager, { base: '/guild/top', page: 2, pages: 2, label: 'Top guilds' });
		expect(screen.getByRole('link', { name: 'Previous' })).toHaveAttribute('href', '/guild/top');
		expect(screen.queryByRole('link', { name: 'Next' })).toBeNull();
	});
});
