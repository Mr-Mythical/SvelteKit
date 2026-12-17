import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/svelte';
import { signIn } from '@auth/sveltekit/client';
import { track } from '$lib/analytics/client';
import AuthButton from '../authButton.svelte';

vi.mock('@auth/sveltekit/client', () => ({ signIn: vi.fn(() => new Promise(() => {})) }));
vi.mock('$lib/analytics/client', () => ({ track: vi.fn() }));

describe('AuthButton', () => {
	afterEach(() => {
		window.history.replaceState(null, '', '/');
		vi.clearAllMocks();
	});

	it('is not stuck on "Redirecting…" when the address has code or state in it', () => {
		window.history.replaceState(null, '', '/week?state=x&code=y');
		render(AuthButton);
		const button = screen.getByRole('button');
		expect(button).not.toBeDisabled();
		expect(button).not.toHaveTextContent('Redirecting');
	});

	it('counts header clicks as the header', async () => {
		render(AuthButton);
		await fireEvent.click(screen.getByRole('button'));
		expect(track).toHaveBeenCalledWith('sign_in_click', 'header');
		expect(signIn).toHaveBeenCalledWith('battlenet');
		expect(screen.getByRole('button')).toHaveTextContent('Redirecting…');
	});

	it('counts phone menu clicks apart from the header', async () => {
		render(AuthButton, { mobile: true });
		await fireEvent.click(screen.getByRole('button', { name: 'Sign in with Battle.net' }));
		expect(track).toHaveBeenCalledWith('sign_in_click', 'mobile_menu');
	});

	it('works again when the page comes back from the Back button', async () => {
		render(AuthButton);
		await fireEvent.click(screen.getByRole('button'));
		expect(screen.getByRole('button')).toBeDisabled();
		const event = new Event('pageshow') as PageTransitionEvent;
		Object.defineProperty(event, 'persisted', { value: true });
		await fireEvent(window, event);
		expect(screen.getByRole('button')).not.toBeDisabled();
	});
});
