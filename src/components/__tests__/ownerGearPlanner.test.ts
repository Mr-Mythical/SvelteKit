import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/svelte';

const plans = vi.hoisted(() => ({
	characterScoring: vi.fn(() => ({ spec: 'frost' })),
	crestCurrencies: vi.fn(() => [{ id: 7, name: 'Gilded Mistcrest' }]),
	crestPlan: vi.fn(() => ({ steps: [], warnings: [], totalDps: 0 })),
	vaultPlan: vi.fn(() => ({ kind: 'ok', rows: [], warnings: [] })),
	unmodelledSpecReason: vi.fn(() => 'Not modelled.')
}));
vi.mock('$lib/gearing/characterPlans', () => plans);

import OwnerGearPlanner from '../character/ownerGearPlanner.svelte';

const character = { name: 'Aldwyn' } as never;
const gameData = {} as never;

const crestBox = () => screen.getByRole('spinbutton') as HTMLInputElement;
const exportBox = () => screen.getByPlaceholderText('Paste the export') as HTMLTextAreaElement;

beforeEach(() => {
	localStorage.clear();
	localStorage.setItem('mm:crests:eu/tarren-mill/aldwyn', JSON.stringify({ 7: 40 }));
	localStorage.setItem('mm:export:eu/tarren-mill/aldwyn', 'export of aldwyn');
	localStorage.setItem('mm:crests:eu/tarren-mill/brisa', JSON.stringify({ 7: 90 }));
	localStorage.setItem('mm:export:eu/tarren-mill/brisa', 'export of brisa');
});

afterEach(() => {
	vi.clearAllMocks();
	localStorage.clear();
});

describe('the owner gear planner', () => {
	it('shows the saved inputs of the character it is given', async () => {
		render(OwnerGearPlanner, {
			props: { gameData, character, storageKey: 'eu/tarren-mill/aldwyn' }
		});
		await vi.waitFor(() => expect(crestBox().value).toBe('40'));
		expect(exportBox().value).toBe('export of aldwyn');
	});

	it("loads the next character's inputs, and never saves one character's under another", async () => {
		const { rerender } = render(OwnerGearPlanner, {
			props: { gameData, character, storageKey: 'eu/tarren-mill/aldwyn' }
		});
		await vi.waitFor(() => expect(crestBox().value).toBe('40'));

		await rerender({ gameData, character, storageKey: 'eu/tarren-mill/brisa' });
		expect(crestBox().value).toBe('90');
		expect(exportBox().value).toBe('export of brisa');

		await fireEvent.submit(
			screen.getByRole('button', { name: 'Plan crest upgrades' }).closest('form')!
		);
		expect(plans.crestPlan).toHaveBeenLastCalledWith(gameData, { spec: 'frost' }, { 7: 90 });
		expect(localStorage.getItem('mm:crests:eu/tarren-mill/brisa')).toBe(JSON.stringify({ 7: 90 }));
		expect(localStorage.getItem('mm:crests:eu/tarren-mill/aldwyn')).toBe(JSON.stringify({ 7: 40 }));
	});

	it('leaves an emptied crest box empty, and plans it as no crests', async () => {
		render(OwnerGearPlanner, {
			props: { gameData, character, storageKey: 'eu/tarren-mill/aldwyn' }
		});
		await vi.waitFor(() => expect(crestBox().value).toBe('40'));
		await fireEvent.input(crestBox(), { target: { value: '' } });
		expect(crestBox().value).toBe('');

		await fireEvent.submit(
			screen.getByRole('button', { name: 'Plan crest upgrades' }).closest('form')!
		);
		expect(plans.crestPlan).toHaveBeenLastCalledWith(gameData, { spec: 'frost' }, {});
	});
});
