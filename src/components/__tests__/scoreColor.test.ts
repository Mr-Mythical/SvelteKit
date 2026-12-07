import { afterEach, describe, expect, it } from 'vitest';
import { render } from '@testing-library/svelte';
import { createRawSnippet } from 'svelte';
import { page } from '$app/state';
import { shadeOnLight, type ScoreTiers } from '$lib/calculations/scoreColor';
import ScoreColor from '../scoreColor.svelte';

const tiers: ScoreTiers = [
	[3000, '256ede'],
	[2100, '40ff27'],
	[200, 'ffffff']
];
const children = createRawSnippet(() => ({ render: () => '<b>3,034</b>' }));

afterEach(() => {
	delete page.data.scoreTiers;
});

describe('ScoreColor', () => {
	it("carries the score's colour and its shade for light pages", () => {
		page.data.scoreTiers = tiers;
		const { container } = render(ScoreColor, { score: 3034.4, children });
		const span = container.querySelector<HTMLElement>('.score-color');
		expect(span?.style.getPropertyValue('--score')).toBe('#256ede');
		expect(span?.style.getPropertyValue('--score-light')).toBe(`#${shadeOnLight('256ede')}`);
		expect(span?.textContent).toBe('3,034');
	});

	it('uses the colour of the tier the score has reached', () => {
		page.data.scoreTiers = tiers;
		const { container } = render(ScoreColor, { score: 2999.9, children });
		const span = container.querySelector<HTMLElement>('.score-color');
		expect(span?.style.getPropertyValue('--score')).toBe('#40ff27');
	});

	it('leaves the content plain without a score', () => {
		page.data.scoreTiers = tiers;
		for (const score of [0, null, undefined]) {
			const { container } = render(ScoreColor, { score, children });
			expect(container.querySelector('.score-color')).toBeNull();
			expect(container.querySelector('b')?.textContent).toBe('3,034');
		}
	});

	it('leaves the content plain when the page has no colours', () => {
		const { container } = render(ScoreColor, { score: 3034, children });
		expect(container.querySelector('.score-color')).toBeNull();
		expect(container.querySelector('b')?.textContent).toBe('3,034');
	});
});
