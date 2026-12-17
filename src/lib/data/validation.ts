/** Types for SimC-factory validation export (ValidationData.lua / snapshot JSON). */

export type ValidationOverall = {
	upgrade_picks_pct: number;
	upgrade_size_error_pct: number;
	dps_read_error_pct: number;
	scored_pairs: number;
	spec_count: number;
};

export type ValidationSpecRow = {
	upgrade_picks_pct: number;
	upgrade_size_error_pct: number;
	dps_read_error_pct: number;
	n_scored_pairs: number;
	n_tie_pairs: number;
};

export type ValidationExport = {
	has_data: boolean;
	run_id: string;
	checked_at: string;
	checked_label: string;
	status: string;
	confirmed_at?: string;
	confirmed_label?: string;
	is_full_run: boolean;
	is_current: boolean;
	overall: ValidationOverall;
	by_spec: Record<string, ValidationSpecRow>;
};

export type ValidationSpecDisplay = ValidationSpecRow & {
	profileKey: string;
	className: string;
	specName: string;
	heroTalent: string | null;
	label: string;
};

export const VALIDATION_METRIC_COPY = {
	upgrade_picks: {
		label: 'Upgrade picks',
		hint: 'On a real gear swap, does the addon pick the same winner as a full SimulationCraft sim? Tiny gaps that the sim cannot call are skipped.'
	},
	gap_error: {
		label: 'Gap error',
		hint: 'How far off the predicted DPS difference is from the sim. That is the +X DPS you see when comparing two items, as a percentage of your DPS.'
	},
	dps_read_error: {
		label: 'DPS read error',
		hint: 'At one gear set with no swap, how far off is the predicted DPS number from a full sim?'
	}
} as const;

/**
 * One place for how many decimals each validation figure shows, so the home
 * page, the addons page and the validation section cannot drift apart.
 * Gap errors are tiny (often under 0.1%), so they need three decimals to
 * tell runs apart; the other two figures read fine with fewer.
 */
export const VALIDATION_DIGITS = {
	upgradePicks: 1,
	gapError: 3,
	dpsRead: 2
} as const;

function formatPct(value: number, digits: number): string {
	return `${value.toFixed(digits)}%`;
}

/** Upgrade picks agreement, e.g. 97.3%. */
export function formatUpgradePicks(value: number): string {
	return formatPct(value, VALIDATION_DIGITS.upgradePicks);
}

/** Gap (upgrade size) error, e.g. 0.042%. */
export function formatGapError(value: number): string {
	return formatPct(value, VALIDATION_DIGITS.gapError);
}

/** DPS read error, e.g. 0.85%. */
export function formatDpsReadError(value: number): string {
	return formatPct(value, VALIDATION_DIGITS.dpsRead);
}
