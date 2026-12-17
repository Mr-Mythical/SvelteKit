import { describe, expect, it } from 'vitest';
import {
	VALIDATION_METRIC_COPY,
	formatDpsReadError,
	formatGapError,
	formatUpgradePicks
} from '../validation';

describe('validation figure formatters', () => {
	it('show upgrade picks with one decimal', () => {
		expect(formatUpgradePicks(97.34)).toBe('97.3%');
		expect(formatUpgradePicks(100)).toBe('100.0%');
	});

	it('show the gap error with three decimals so small errors stay visible', () => {
		expect(formatGapError(0.0423)).toBe('0.042%');
		expect(formatGapError(0)).toBe('0.000%');
	});

	it('show the DPS read error with two decimals', () => {
		expect(formatDpsReadError(0.854)).toBe('0.85%');
	});
});

describe('validation metric copy', () => {
	it('uses British wording', () => {
		expect(VALIDATION_METRIC_COPY.gap_error.hint).toContain('as a percentage of your DPS');
		expect(VALIDATION_METRIC_COPY.gap_error.hint).not.toMatch(/\bpercent\b/);
	});
});
