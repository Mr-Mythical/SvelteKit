import { describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/svelte';
import { ADDONS, getAddonById } from '$lib/data/addons';

vi.mock('../../../components/addons/screenshotCarousel.svelte', async () => ({
	default: (await import('../../../components/__tests__/stubs/emptyStub.svelte')).default
}));

import IndexPage from '../+page.svelte';
import DetailPage from '../[id]/+page.svelte';

// What the root layout adds to every page's data.
const layoutData = { session: null, supporter: false, scoreTiers: null };

const indexData = {
	...layoutData,
	addons: ADDONS.map(({ id, name, headline, blurb, features, links, hasValidation, ctaLabel }) => ({
		id,
		name,
		headline,
		blurb,
		features: features.slice(0, 4),
		links: { curseforge: links.curseforge, wago: links.wago, github: links.github },
		hasValidation: !!hasValidation,
		ctaLabel,
		screenshots: []
	})),
	validation: {
		upgrade_picks_pct: 96.4,
		upgrade_size_error_pct: 0.1234,
		dps_read_error_pct: 1.2,
		spec_count: 30,
		checked_label: '1 Dec 2026'
	}
};

function renderIndex() {
	type Props = Parameters<typeof render<typeof IndexPage>>[1];
	return render(IndexPage, { props: { data: indexData } } as Props);
}

function renderDetail(id: string) {
	const addon = getAddonById(id)!;
	const others = ADDONS.filter((a) => a.id !== id).map(({ id, name, headline, ctaLabel }) => ({
		id,
		name,
		headline,
		ctaLabel
	}));
	type Props = Parameters<typeof render<typeof DetailPage>>[1];
	return render(DetailPage, {
		props: { data: { ...layoutData, addon, others, validation: null, validationSpecs: [] } }
	} as Props);
}

describe('/addons page', () => {
	it('names the addon in each store link, after the visible words', () => {
		renderIndex();
		// textContent, not the accessible name: jsdom's name calculation trims the
		// space inside the hidden span, which browsers keep.
		const text = (href: string) =>
			document.querySelector(`a[href="${href}"]`)?.textContent?.replace(/\s+/g, ' ').trim();
		for (const addon of ADDONS.filter((a) => a.links.curseforge)) {
			expect(text(addon.links.curseforge!)).toBe(`Download on CurseForge (${addon.name})`);
		}
		for (const addon of ADDONS.filter((a) => a.links.wago)) {
			expect(text(addon.links.wago!)).toBe(`Get it on Wago (${addon.name})`);
		}
	});

	it('shows "coming soon" as plain text, not styled like a link', () => {
		renderIndex();
		const soon = screen.getAllByText('Coming soon to CurseForge and Wago');
		expect(soon.length).toBe(ADDONS.filter((a) => !a.links.curseforge && !a.links.wago).length);
		for (const el of soon) {
			expect(el.closest('a')).toBeNull();
			expect(el).not.toHaveClass('addon-link');
		}
	});

	it('links the GitHub download for an addon not on the stores yet', () => {
		const unlisted = ADDONS.filter((a) => !a.links.curseforge && !a.links.wago && a.links.github);
		expect(unlisted.length).toBeGreaterThan(0);
		renderIndex();
		for (const addon of unlisted) {
			const link = document.querySelector(`a[href="${addon.links.github}"]`);
			expect(link?.textContent?.replace(/\s+/g, ' ').trim()).toBe(
				`Get it on GitHub (${addon.name})`
			);
			// Still says it is coming to the stores, next to the download.
			expect(link?.parentElement).toHaveTextContent('Coming soon to CurseForge and Wago');
		}
		// Addons on a store keep their store links only.
		for (const addon of ADDONS.filter((a) => a.links.curseforge || a.links.wago)) {
			expect(document.querySelector(`a[href="${addon.links.github}"]`)).toBeNull();
		}
	});

	it('mentions Gradient Grinder in the lede', () => {
		renderIndex();
		expect(screen.getByText(/colour gradient for your alts' scores/)).toBeInTheDocument();
	});

	it('shows the gap error with the same precision as the addon page', () => {
		renderIndex();
		expect(screen.getByText('0.123%')).toBeInTheDocument();
	});
});

describe('/addons/[id] page', () => {
	it('keeps the upgrade-call wording for the DPS Predictor', () => {
		renderDetail('dps-predictor');
		const addon = getAddonById('dps-predictor')!;
		expect(
			screen.getByRole('heading', { name: `What ${addon.name} does not do` })
		).toBeInTheDocument();
		expect(
			screen.getByText('Read this before you trust a close upgrade call.')
		).toBeInTheDocument();
	});

	it('uses neutral wording for other addons with notes', () => {
		const withNotes = ADDONS.filter((a) => a.id !== 'dps-predictor' && a.limitations?.length);
		expect(withNotes.length).toBeGreaterThan(0);
		for (const addon of withNotes) {
			const { unmount } = renderDetail(addon.id);
			expect(screen.getByRole('heading', { name: 'Good to know' })).toBeInTheDocument();
			expect(screen.queryByText(/close upgrade call/)).toBeNull();
			unmount();
		}
	});

	it('says when the SimulationCraft checks cannot be loaded', () => {
		const validated = ADDONS.find((a) => a.hasValidation)!;
		const { unmount } = renderDetail(validated.id);
		expect(
			screen.getByText('Checks against SimulationCraft are not available right now.')
		).toBeInTheDocument();
		unmount();

		// Addons without validation have no such section at all.
		const other = ADDONS.find((a) => !a.hasValidation)!;
		renderDetail(other.id);
		expect(screen.queryByText(/Checks against SimulationCraft/)).toBeNull();
	});

	it('links each other addon once', () => {
		renderDetail('dashboard');
		const list = document.querySelector('.addon-list') as HTMLElement;
		for (const other of ADDONS.filter((a) => a.id !== 'dashboard')) {
			const links = within(list)
				.getAllByRole('link')
				.filter((a) => a.getAttribute('href') === `/addons/${other.id}`);
			expect(links).toHaveLength(1);
			expect(links[0]).toHaveTextContent(other.ctaLabel);
		}
	});
});
