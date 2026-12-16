import { describe, expect, it } from 'vitest';
import { render, screen, within } from '@testing-library/svelte';
import type { GradientView } from '$lib/calculations/gradientView';
import GradientLights from '../gradient/gradientLights.svelte';

const characters = [
	{
		name: 'Brightmoss',
		href: '/character/eu/silvermoon/brightmoss',
		realmName: 'Silvermoon',
		region: 'eu',
		className: 'Druid',
		score: 3100
	},
	{
		name: 'Duskpetal',
		href: '/character/eu/silvermoon/duskpetal',
		realmName: 'Silvermoon',
		region: 'eu',
		className: 'Priest',
		score: 2900
	},
	{
		name: 'Ashroot',
		href: '/character/eu/silvermoon/ashroot',
		realmName: 'Silvermoon',
		region: 'eu',
		className: 'Mage',
		score: 400
	}
];

const lit = (index: number, from: number, to: number, worth: number) => ({
	index,
	score: characters[index].score,
	lights: { from, to, css: 'linear-gradient(red, blue)' },
	worth,
	below: false,
	next: 0.01
});

const view: GradientView = {
	score: 0.3,
	parts: [],
	seams: [],
	marks: [],
	characters: [
		lit(0, 2900, 3100, 0.2),
		lit(1, 2700, 2900, 0.1),
		{ index: 2, score: 400, lights: null, worth: 0, below: false, next: 0 }
	],
	lighting: 2,
	push: null,
	added: []
};

describe('GradientLights', () => {
	it('lists only the characters that light something', () => {
		render(GradientLights, { characters, view });
		const rows = within(screen.getByRole('table')).getAllByRole('row');
		// The header row, then one row per lit character.
		expect(rows).toHaveLength(3);
		expect(screen.queryByText('Ashroot')).toBeNull();
		expect(screen.queryByText('No colour left')).toBeNull();
	});

	it('keeps table roles so the phone layout still reads as a table', () => {
		render(GradientLights, { characters, view });
		expect(screen.getAllByRole('columnheader').map((th) => th.textContent?.trim())).toEqual([
			'Character',
			'Score',
			'Lights',
			'Worth'
		]);
		expect(screen.getAllByRole('rowheader')).toHaveLength(2);
		const firstRow = screen.getAllByRole('row')[1];
		expect(within(firstRow).getAllByRole('cell')).toHaveLength(3);
		expect(within(firstRow).getByText('2,900 to 3,100')).toBeInTheDocument();
	});
});
