import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/svelte';
import DeathTable from '../charts/deathTable.svelte';

const pullStart = 1_000_000;

describe('DeathTable', () => {
	it('lists deaths in time order with the time since the pull started', () => {
		render(DeathTable, {
			props: {
				pullStart,
				deathEvents: [
					{ timestamp: pullStart + 95_000, targetID: 2, targetName: 'Emberquill' },
					{ timestamp: pullStart + 4_000, targetID: 1, targetName: 'Thornweave' }
				]
			}
		});

		const rows = screen.getAllByRole('row').slice(1);
		expect(rows[0]).toHaveTextContent('0:04');
		expect(rows[0]).toHaveTextContent('Thornweave');
		expect(rows[1]).toHaveTextContent('1:35');
		expect(screen.getByText('2 deaths in total')).toBeInTheDocument();
	});

	it('uses the singular for one death', () => {
		render(DeathTable, {
			props: {
				pullStart,
				deathEvents: [{ timestamp: pullStart, targetID: 1, targetName: 'Thornweave' }]
			}
		});
		expect(screen.getByText('1 death in total')).toBeInTheDocument();
	});

	it('says when nobody died', () => {
		render(DeathTable, { props: { deathEvents: [] } });
		expect(screen.getByText('No death events were reported for this pull.')).toBeInTheDocument();
	});
});
