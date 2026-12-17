import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/svelte';
import ScorePlanner from '../calculator/scorePlanner.svelte';

describe('ScorePlanner', () => {
	afterEach(() => cleanup());

	function typeScore(value: string) {
		return fireEvent.input(screen.getByLabelText('Type your target score'), {
			target: { value }
		});
	}

	it('names the input by its visible label', () => {
		render(ScorePlanner);
		expect(screen.getByLabelText('Type your target score')).toBeInTheDocument();
		expect(screen.queryByLabelText('Target Mythic+ score')).not.toBeInTheDocument();
	});

	it('takes the typed score to the full calculator', async () => {
		render(ScorePlanner);
		await typeScore('2800');
		expect(screen.getByRole('link', { name: /Open full calculator/ })).toHaveAttribute(
			'href',
			'/rating-calculator?score=2800'
		);
	});

	it('rounds a decimal score instead of joining its digits', async () => {
		render(ScorePlanner);
		await typeScore('2500.5');
		expect(screen.getByRole('link', { name: /Open full calculator/ })).toHaveAttribute(
			'href',
			'/rating-calculator?score=2501'
		);
	});

	it('caps the target at the highest plan and says so', async () => {
		render(ScorePlanner);
		await typeScore('4999');
		expect(screen.getByText('Highest plan is 4960.')).toBeInTheDocument();
		expect(screen.getByText('× 8')).toBeInTheDocument();
		expect(screen.getByText('Plan for 4960: 8 at +29.')).toBeInTheDocument();
	});

	it('does not promise an affix control', () => {
		render(ScorePlanner);
		expect(screen.queryByText(/affix/i)).not.toBeInTheDocument();
	});
});
