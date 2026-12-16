import { describe, it, expect, vi, beforeAll, afterAll, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/svelte';
import { toast } from 'svelte-sonner';

vi.mock('svelte-sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

import TeamNameDialog from '../calculator/teamNameDialog.svelte';

// jsdom has no modal dialogs; enough of one for the component's open/close logic.
const proto = HTMLElement.prototype as unknown as Record<string, unknown>;
beforeAll(() => {
	Object.defineProperty(HTMLElement.prototype, 'open', {
		configurable: true,
		get(this: HTMLElement) {
			return this.hasAttribute('open');
		}
	});
	proto.showModal = function (this: HTMLElement) {
		this.setAttribute('open', '');
	};
	proto.close = function (this: HTMLElement) {
		if (!this.hasAttribute('open')) return;
		this.removeAttribute('open');
		this.dispatchEvent(new Event('close'));
	};
});

afterAll(() => {
	delete (HTMLElement.prototype as unknown as { open?: unknown }).open;
	delete proto.showModal;
	delete proto.close;
});

afterEach(() => {
	cleanup();
	vi.mocked(toast.error).mockClear();
});

function deferred<T>() {
	let resolve: (value: T) => void = () => {};
	const promise = new Promise<T>((r) => (resolve = r));
	return { promise, resolve };
}

describe('TeamNameDialog', () => {
	function setup() {
		const result = deferred<string | null>();
		const onsubmit = vi.fn(() => result.promise);
		const { container } = render(TeamNameDialog, {
			props: { open: true, title: 'Save team', submitLabel: 'Save', onsubmit }
		});
		const dialog = container.querySelector('dialog') as HTMLElement;
		return { dialog, onsubmit, result };
	}

	it('keeps the dialog open when Escape is pressed while saving', async () => {
		const { dialog, result } = setup();
		await fireEvent.input(screen.getByPlaceholderText('Tuesday crew'), {
			target: { value: 'Test team' }
		});
		await fireEvent.click(screen.getByRole('button', { name: 'Save' }));

		const cancel = new Event('cancel', { cancelable: true });
		dialog.dispatchEvent(cancel);
		expect(cancel.defaultPrevented).toBe(true);

		result.resolve(null);
	});

	it('shows a failed save as a toast when the dialog was closed meanwhile', async () => {
		const { dialog, result } = setup();
		await fireEvent.input(screen.getByPlaceholderText('Tuesday crew'), {
			target: { value: 'Test team' }
		});
		await fireEvent.click(screen.getByRole('button', { name: 'Save' }));

		// A second Escape gets through the browser's cancel guard and closes it.
		(dialog as unknown as { close: () => void }).close();
		result.resolve('That name is taken.');
		await vi.waitFor(() => expect(toast.error).toHaveBeenCalledWith('That name is taken.'));
	});

	it('shows a failed save inside the dialog when it is still open', async () => {
		const { result } = setup();
		await fireEvent.input(screen.getByPlaceholderText('Tuesday crew'), {
			target: { value: 'Test team' }
		});
		await fireEvent.click(screen.getByRole('button', { name: 'Save' }));
		result.resolve('That name is taken.');
		expect(await screen.findByRole('alert')).toHaveTextContent('That name is taken.');
		expect(toast.error).not.toHaveBeenCalled();
	});
});
