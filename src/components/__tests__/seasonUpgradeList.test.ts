import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/svelte';
import SeasonUpgradeList from '../gearing/seasonUpgradeList.svelte';
import { emptyStats } from '$lib/gearing/model';
import type { GearPiece } from '$lib/gearing/types';
import type { LoadoutSlotRow } from '$lib/gearing/loadout';

function piece(overrides: Partial<GearPiece>): GearPiece {
	return {
		key: 'k',
		link: 'item:1',
		itemId: 1,
		source: 'equipped',
		stats: emptyStats(),
		...overrides
	};
}

const madeUpOrb = piece({
	key: 'orb',
	link: 'item:990001',
	itemId: 990001,
	name: 'Orb of Pretend Wisdom',
	ilvl: 600,
	slotId: 17
});

describe('SeasonUpgradeList', () => {
	afterEach(() => cleanup());

	it('shows a season pick against the worn piece', () => {
		const rows: LoadoutSlotRow[] = [
			{
				slotId: 1,
				slotLabel: 'Head',
				chosen: piece({
					key: 'helm',
					link: 'item:990002',
					itemId: 990002,
					name: 'Imaginary Helm',
					sourceLabel: 'Some Boss'
				}),
				equipped: piece({ key: 'old', link: 'item:990003', itemId: 990003, name: 'Old Cap' }),
				isUpgrade: true
			}
		];
		render(SeasonUpgradeList, { rows });
		expect(screen.getByRole('link', { name: 'Imaginary Helm' })).toBeInTheDocument();
		expect(screen.getByRole('link', { name: 'Old Cap' })).toBeInTheDocument();
		expect(screen.getByText(/Some Boss · vs/)).toBeInTheDocument();
	});

	it('says the off-hand comes off when the best loadout takes it off', () => {
		const rows: LoadoutSlotRow[] = [
			{ slotId: 17, slotLabel: 'Off Hand', chosen: null, equipped: madeUpOrb, isUpgrade: true }
		];
		const { container } = render(SeasonUpgradeList, { rows });
		expect(screen.getByText('Remove (the two-hander uses both hands)')).toBeInTheDocument();
		// The worn orb is named as what comes off, not as something a season item beats.
		expect(screen.getByRole('link', { name: 'Orb of Pretend Wisdom' })).toBeInTheDocument();
		expect(container.textContent).toMatch(/was\s+Orb of Pretend Wisdom/);
		expect(container.textContent).not.toContain('Season');
		expect(container.textContent).not.toContain('vs');
	});
});
