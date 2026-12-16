import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/svelte';
import ValidationSection from '../addons/validationSection.svelte';
import type { ValidationSpecDisplay } from '$lib/data/validation';

const DATA = {
	checked_label: '3 Dec 2026',
	is_full_run: true,
	overall: {
		upgrade_picks_pct: 96.44,
		upgrade_size_error_pct: 0.0123,
		dps_read_error_pct: 0.456,
		scored_pairs: 12345,
		spec_count: 2
	}
};

function spec(overrides: Partial<ValidationSpecDisplay>): ValidationSpecDisplay {
	return {
		profileKey: 'mage_fire',
		className: 'Mage',
		specName: 'Fire',
		heroTalent: null,
		label: 'Fire Mage',
		upgrade_picks_pct: 97.2,
		upgrade_size_error_pct: 0.01,
		dps_read_error_pct: 0.3,
		n_scored_pairs: 1500,
		n_tie_pairs: 0,
		...overrides
	};
}

const SPECS = [
	spec({}),
	spec({
		profileKey: 'warrior_arms',
		className: 'Warrior',
		specName: 'Arms',
		label: 'Arms Warrior',
		upgrade_picks_pct: 80,
		n_scored_pairs: 980,
		n_tie_pairs: 1200
	})
];

describe('ValidationSection', () => {
	afterEach(() => cleanup());

	it('shows the overall figures with thousands separators', () => {
		render(ValidationSection, { data: DATA, specs: SPECS });
		expect(
			screen.getByRole('heading', { name: 'How close is the DPS model to SimC?' })
		).toBeInTheDocument();
		const meta = document.querySelector('.meta');
		expect(meta).toHaveTextContent('Last checked 3 Dec 2026');
		expect(meta).toHaveTextContent('2 specs · 12,345 scored pairs');

		const values = [...document.querySelectorAll('.metric-value')].map((el) =>
			el.textContent?.trim()
		);
		expect(values).toEqual(['96.4%', '0.012%', '0.46%']);
		// 96.4% is in the "good" band.
		expect(document.querySelector('.metric-value')).toHaveAttribute('data-tone', 'good');
	});

	it('marks a full run, and leaves the marker out otherwise', () => {
		const { unmount } = render(ValidationSection, { data: DATA, specs: SPECS });
		expect(document.querySelector('.meta')).toHaveTextContent('full run');
		unmount();

		render(ValidationSection, { data: { ...DATA, is_full_run: false }, specs: SPECS });
		expect(document.querySelector('.meta')).not.toHaveTextContent('full run');
	});

	it('lists one table row per spec, with its own figures and ties', () => {
		render(ValidationSection, { data: DATA, specs: SPECS });
		expect(screen.getByText('Per-spec results (2)')).toBeInTheDocument();

		const rows = within(screen.getByRole('table')).getAllByRole('row').slice(1);
		expect(rows).toHaveLength(2);

		const fire = within(rows[0]).getAllByRole('cell');
		expect(fire.map((c) => c.textContent?.trim())).toEqual([
			'Fire Mage',
			'97.2%',
			'0.010%',
			'0.30%',
			'1,500'
		]);
		expect(fire[1]).toHaveAttribute('data-tone', 'good');

		const arms = within(rows[1]).getAllByRole('cell');
		expect(arms[0]).toHaveTextContent('Arms Warrior');
		expect(arms[1]).toHaveAttribute('data-tone', 'low');
		expect(arms[4]).toHaveTextContent('980');
		expect(arms[4]).toHaveTextContent('+1,200 ties');
	});
});
