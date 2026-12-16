import { describe, expect, it } from 'vitest';
import { render, screen, within } from '@testing-library/svelte';
import Footer from '../layout/footer.svelte';

describe('Footer', () => {
	it('groups its links in named navigation landmarks', () => {
		render(Footer);
		for (const name of ['Tools', 'Site', 'Community']) {
			expect(screen.getByRole('navigation', { name })).toBeInTheDocument();
		}
	});

	it('links the privacy and cookie pages', () => {
		render(Footer);
		const site = screen.getByRole('navigation', { name: 'Site' });
		expect(within(site).getByRole('link', { name: 'Privacy' })).toHaveAttribute('href', '/privacy');
		expect(within(site).getByRole('link', { name: 'Cookies' })).toHaveAttribute('href', '/cookie');
	});

	it('opens outside links in a new tab without handing over the opener', () => {
		render(Footer);
		const community = screen.getByRole('navigation', { name: 'Community' });
		const links = within(community).getAllByRole('link');
		expect(links.length).toBeGreaterThan(0);
		for (const link of links) {
			expect(link).toHaveAttribute('target', '_blank');
			expect(link.getAttribute('rel')).toContain('noopener');
		}
	});

	it('keeps internal tool links in the same tab', () => {
		render(Footer);
		const tools = screen.getByRole('navigation', { name: 'Tools' });
		for (const link of within(tools).getAllByRole('link')) {
			expect(link.getAttribute('href')).toMatch(/^\//);
			expect(link).not.toHaveAttribute('target');
		}
	});

	it('says the site is not affiliated with Blizzard', () => {
		render(Footer);
		expect(screen.getByText(/not affiliated with or endorsed by Blizzard/)).toBeInTheDocument();
	});
});
