import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/svelte';

vi.mock('@auth/sveltekit/client', () => ({ signIn: vi.fn(async () => undefined) }));
vi.mock('$lib/analytics/client', () => ({ track: vi.fn() }));

import Page from '../+page.svelte';

const data = {
	session: { user: { id: 'user-1', name: 'Testplayer' } },
	configured: true,
	outcome: null,
	connected: true,
	isSupporter: false,
	showBadge: true
};

function renderSupport(form: Record<string, unknown> | null) {
	type Props = Parameters<typeof render<typeof Page>>[1];
	return render(Page, { props: { data, form } } as unknown as Props);
}

describe('/support page', () => {
	it('shows a recheck that found no pledge as a status, not an error', () => {
		const message = 'Patreon shows no active pledge on this account.';
		renderSupport({ rechecked: true, isSupporter: false, message });
		const note = screen.getByText(message);
		expect(note).toHaveAttribute('role', 'status');
		expect(note).not.toHaveClass('note--error');
		expect(screen.queryByRole('alert')).toBeNull();
	});

	it('shows a failed action as an error', () => {
		const message = 'Could not reach Patreon. Try again shortly.';
		renderSupport({ message });
		const note = screen.getByText(message);
		expect(note).toHaveAttribute('role', 'alert');
		expect(note).toHaveClass('note--error');
	});
});
