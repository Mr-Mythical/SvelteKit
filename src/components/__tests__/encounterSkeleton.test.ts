import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/svelte';
import EncounterSkeleton from '../skeletons/encounterSkeleton.svelte';

describe('EncounterSkeleton', () => {
	it('tells screen readers what is loading when asked to', () => {
		render(EncounterSkeleton, { status: 'Loading the fight…' });
		expect(screen.getByRole('status')).toHaveTextContent('Loading the fight…');
	});

	it('stays silent when the page announces loading itself', () => {
		const { container } = render(EncounterSkeleton);
		expect(screen.queryByRole('status')).toBeNull();
		expect(container.querySelector('[aria-hidden="true"]')).not.toBeNull();
	});

	it('fits narrow phones and only pulses when motion is welcome', () => {
		const { container } = render(EncounterSkeleton);
		expect(container.querySelector('.w-96')).toBeNull();
		expect(container.querySelectorAll('.max-w-96')).toHaveLength(2);
		const bars = container.querySelector('[aria-hidden="true"]')!;
		expect(bars.className).toContain('motion-safe:animate-pulse');
		expect(bars.className.split(' ')).not.toContain('animate-pulse');
	});
});
