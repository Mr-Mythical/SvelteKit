import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/svelte';
import SupporterBadge from '../supporterBadge.svelte';

describe('SupporterBadge', () => {
	it('links to the support page when given a link', () => {
		render(SupporterBadge, { href: '/support' });
		const link = screen.getByRole('link', { name: 'Supporter' });
		expect(link.getAttribute('href')).toBe('/support');
		expect(link.getAttribute('title')).toBe('Supports Mr. Mythical on Patreon');
	});

	it('is a plain label otherwise', () => {
		const { container } = render(SupporterBadge, { size: 'small' });
		expect(screen.queryByRole('link')).toBeNull();
		const badge = container.querySelector('.supporter-badge');
		expect(badge?.textContent?.trim()).toBe('Supporter');
		expect(badge?.classList.contains('small')).toBe(true);
		expect(badge?.classList.contains('icon-on-narrow')).toBe(false);
	});

	it('keeps the word for screen readers when it shows just the heart on phones', () => {
		const { container } = render(SupporterBadge, { size: 'small', iconOnNarrow: true });
		expect(container.querySelector('.icon-on-narrow .label')?.textContent).toBe('Supporter');
	});
});
