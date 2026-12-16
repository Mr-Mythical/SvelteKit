import { afterEach, describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/svelte';
import { page } from '$app/state';
import ErrorPage from '../+error.svelte';

// The shared $app/state mock is a plain object, so each test sets what it needs.
const mutablePage = page as unknown as {
	status: number;
	error: { message: string } | null;
	url: URL;
};

function showError(status: number, message: string | null) {
	mutablePage.status = status;
	mutablePage.error = message === null ? null : { message };
	return render(ErrorPage);
}

afterEach(() => {
	mutablePage.status = 200;
	mutablePage.error = null;
});

describe('error page', () => {
	it("replaces SvelteKit's 'Internal Error' with plain English", () => {
		showError(500, 'Internal Error');
		expect(screen.getByText('Something went wrong.')).toBeInTheDocument();
		expect(screen.getByText('The page failed to load. Try again in a minute.')).toBeInTheDocument();
		expect(screen.queryByText('Internal Error')).toBeNull();
	});

	it('shows a message a page passed on purpose', () => {
		showError(502, 'Battle.net is not answering right now.');
		expect(screen.getByText('Battle.net is not answering right now.')).toBeInTheDocument();
	});

	it("replaces the framework's 'Not Found' but keeps a page's own 404 reason", () => {
		const first = showError(404, 'Not Found');
		expect(
			screen.getByText('That URL is missing. Try one of the tools below.')
		).toBeInTheDocument();
		first.unmount();
		showError(404, 'No character with that name on this realm.');
		expect(screen.getByText('No character with that name on this realm.')).toBeInTheDocument();
	});
});
