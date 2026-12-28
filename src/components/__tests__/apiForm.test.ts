import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup, waitFor } from '@testing-library/svelte';
import { superValidate } from 'sveltekit-superforms';
import { zod4 } from 'sveltekit-superforms/adapters';
import { get } from 'svelte/store';

vi.mock('$lib/analytics/client', () => ({ track: vi.fn() }));
// SvelteKit's form enhancement needs the client router, which tests do not have.
vi.mock('$app/forms', () => ({
	enhance: () => ({ destroy: () => {} }),
	applyAction: vi.fn(),
	deserialize: vi.fn()
}));

// Keep the real superForm but remember the options the form passes it, so the
// test can run onUpdated the way a submitted form would.
const superFormOptions = vi.hoisted(() => ({ current: undefined as unknown }));
vi.mock('sveltekit-superforms', async (importOriginal) => {
	const original = await importOriginal<typeof import('sveltekit-superforms')>();
	return {
		...original,
		superForm: ((data: unknown, options: unknown) => {
			superFormOptions.current = options;
			return (original.superForm as (d: unknown, o: unknown) => unknown)(data, options);
		}) as typeof original.superForm
	};
});

import ApiForm from '../calculator/apiForm.svelte';
import { formSchema } from '../../routes/rating-calculator/schema';
import { apiPopup } from '$lib/stores/calculator';
import { track } from '$lib/analytics/client';
import { goto } from '$app/navigation';

type OnUpdated = (event: {
	form: { valid: boolean; data: { region: string; realm: string; characterName: string } };
}) => void;

describe('ApiForm', () => {
	afterEach(() => {
		cleanup();
		apiPopup.set(false);
	});

	it('opens as a labelled modal dialog and closes on Escape', async () => {
		const data = await superValidate(zod4(formSchema));
		apiPopup.set(true);
		render(ApiForm, { props: { data } });

		const dialog = await screen.findByRole('dialog', { name: 'Import character' });
		expect(dialog).toHaveAttribute('aria-modal', 'true');

		dialog.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
		await waitFor(() => expect(get(apiPopup)).toBe(false));
	});

	it('counts the import once, closes, and hands the character to the table by URL', async () => {
		window.history.replaceState(
			null,
			'',
			'/rating-calculator?runs=AOF121&score=2000&team=us:test-realm:testchar&teamLevel=12'
		);
		vi.mocked(track).mockClear();
		vi.mocked(goto).mockClear();
		const data = await superValidate(zod4(formSchema));
		apiPopup.set(true);
		render(ApiForm, { props: { data } });

		const options = superFormOptions.current as { onUpdated: OnUpdated; invalidateAll: boolean };
		expect(options.invalidateAll).toBe(false);
		options.onUpdated({
			form: {
				valid: true,
				data: { region: 'eu', realm: 'test-realm', characterName: 'Testchar' }
			}
		});

		expect(track).toHaveBeenCalledTimes(1);
		expect(track).toHaveBeenCalledWith('character_import');
		expect(get(apiPopup)).toBe(false);
		expect(goto).toHaveBeenCalledTimes(1);
		const [target, gotoOptions] = vi.mocked(goto).mock.calls[0];
		const url = new URL(String(target), 'http://localhost');
		expect(url.pathname).toBe('/rating-calculator');
		expect(url.searchParams.get('char')).toBe('Testchar');
		expect(url.searchParams.get('region')).toBe('eu');
		expect(url.searchParams.get('realm')).toBe('test-realm');
		expect(url.searchParams.has('runs')).toBe(false);
		expect(url.searchParams.has('score')).toBe(false);
		expect(url.searchParams.get('team')).toBe('us:test-realm:testchar');
		expect(url.searchParams.get('teamLevel')).toBe('12');
		expect(gotoOptions).toMatchObject({ replace: true, reset: false });
		window.history.replaceState(null, '', '/');
	});

	it('neither counts nor navigates when the form is invalid', async () => {
		vi.mocked(track).mockClear();
		vi.mocked(goto).mockClear();
		const data = await superValidate(zod4(formSchema));
		apiPopup.set(true);
		render(ApiForm, { props: { data } });
		(superFormOptions.current as { onUpdated: OnUpdated }).onUpdated({
			form: { valid: false, data: { region: 'us', realm: '', characterName: '' } }
		});
		expect(track).not.toHaveBeenCalled();
		expect(goto).not.toHaveBeenCalled();
		expect(get(apiPopup)).toBe(true);
	});

	it('names the realm picker with its visible label', async () => {
		const data = await superValidate(zod4(formSchema));
		apiPopup.set(true);
		render(ApiForm, { props: { data } });
		await screen.findByRole('dialog', { name: 'Import character' });

		const label = screen.getByText('Realm', { selector: 'label' });
		const trigger = document.getElementById(label.getAttribute('for') ?? '');
		expect(trigger).not.toBeNull();
		await waitFor(() => expect(trigger).toHaveAccessibleName(/^Realm\b/));
	});

	it("reads the realm field's description with the picker", async () => {
		const data = await superValidate(zod4(formSchema));
		apiPopup.set(true);
		render(ApiForm, { props: { data } });
		await screen.findByRole('dialog', { name: 'Import character' });

		const label = screen.getByText('Realm', { selector: 'label' });
		const trigger = document.getElementById(label.getAttribute('for') ?? '');
		await waitFor(() =>
			expect(trigger).toHaveAccessibleDescription('The realm your character is on.')
		);
	});

	it('renders nothing while closed', async () => {
		const data = await superValidate(zod4(formSchema));
		render(ApiForm, { props: { data } });
		expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
	});
});
