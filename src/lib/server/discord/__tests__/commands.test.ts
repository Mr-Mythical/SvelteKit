import { describe, expect, it } from 'vitest';
import commands from '../commands.json';
import { MAX_TARGET_SCORE, MIN_TARGET_SCORE } from '$lib/calculations/calculatorState';

type Option = { name: string; min_value?: number; max_value?: number };

describe('Discord command definitions', () => {
	// commands.json is plain JSON sent to Discord as is, so it cannot import the
	// limits. This keeps a goal valid in Discord exactly when the site accepts it.
	it('allows the same target scores as the site', () => {
		const targets = (commands as { options?: Option[] }[])
			.flatMap((command) => command.options ?? [])
			.filter((option) => option.name === 'target');
		expect(targets.length).toBeGreaterThan(0);
		for (const option of targets) {
			expect(option.min_value).toBe(MIN_TARGET_SCORE);
			expect(option.max_value).toBe(MAX_TARGET_SCORE);
		}
	});
});
