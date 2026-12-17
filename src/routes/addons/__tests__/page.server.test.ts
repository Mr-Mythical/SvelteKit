import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ValidationExport } from '$lib/data/validation';
import { ADDONS } from '$lib/data/addons';

const validation = vi.hoisted(() => ({ loadDpsValidation: vi.fn() }));
vi.mock('$lib/server/dpsValidation', async (importOriginal) => ({
	...(await importOriginal<object>()),
	loadDpsValidation: validation.loadDpsValidation
}));

import * as indexRoute from '../+page.server';
import * as detailRoute from '../[id]/+page.server';

const EXPORT: ValidationExport = {
	has_data: true,
	run_id: 'run-1',
	checked_at: '2026-12-01T00:00:00Z',
	checked_label: '1 Dec 2026',
	status: 'ok',
	is_full_run: true,
	is_current: true,
	overall: {
		upgrade_picks_pct: 96.4,
		upgrade_size_error_pct: 0.123,
		dps_read_error_pct: 1.2,
		scored_pairs: 12345,
		spec_count: 2
	},
	by_spec: {
		mage_frost: {
			upgrade_picks_pct: 97,
			upgrade_size_error_pct: 0.1,
			dps_read_error_pct: 1,
			n_scored_pairs: 6000,
			n_tie_pairs: 3
		},
		priest_shadow: {
			upgrade_picks_pct: 95,
			upgrade_size_error_pct: 0.2,
			dps_read_error_pct: 1.4,
			n_scored_pairs: 6345,
			n_tie_pairs: 1
		}
	}
};

type DetailEvent = Parameters<typeof detailRoute.load>[0];
type IndexEvent = Parameters<typeof indexRoute.load>[0];

type DetailData = {
	others: { id: string }[];
	validation: ValidationExport | null;
	validationSpecs: { profileKey: string }[];
};

function loadDetail(id: string) {
	return detailRoute.load({
		params: { id },
		platform: undefined
	} as unknown as DetailEvent) as Promise<DetailData>;
}

beforeEach(() => {
	validation.loadDpsValidation.mockReset();
	validation.loadDpsValidation.mockResolvedValue(EXPORT);
});

describe('/addons/[id] load', () => {
	it('answers 404 for an unknown addon', async () => {
		await expect(loadDetail('no-such-addon')).rejects.toMatchObject({ status: 404 });
	});

	it('lists the other addons without the current one, and only what the list shows', async () => {
		const result = await loadDetail('dashboard');
		expect(result.others.map((o) => o.id)).toEqual(
			ADDONS.filter((a) => a.id !== 'dashboard').map((a) => a.id)
		);
		for (const other of result.others) {
			expect(Object.keys(other).sort()).toEqual(['ctaLabel', 'headline', 'id', 'name']);
		}
	});

	it('loads validation only for an addon that has it', async () => {
		const plain = await loadDetail('gear-check');
		expect(plain.validation).toBeNull();
		expect(plain.validationSpecs).toEqual([]);
		expect(validation.loadDpsValidation).not.toHaveBeenCalled();
	});

	it('sends the per-spec rows once, as validationSpecs', async () => {
		const result = await loadDetail('dps-predictor');
		expect(validation.loadDpsValidation).toHaveBeenCalledTimes(1);
		expect(result.validation?.overall).toEqual(EXPORT.overall);
		expect(result.validation?.checked_label).toBe('1 Dec 2026');
		expect(result.validation?.by_spec).toEqual({});
		expect(result.validationSpecs.map((s) => s.profileKey).sort()).toEqual([
			'mage_frost',
			'priest_shadow'
		]);
	});

	it('has no prerender entries, since nothing is prerendered', () => {
		expect('entries' in detailRoute).toBe(false);
	});
});

describe('/addons load', () => {
	it('cuts features to four and keeps the store and GitHub links', async () => {
		const result = (await indexRoute.load({ platform: undefined } as unknown as IndexEvent)) as {
			addons: { id: string; features: string[]; links: Record<string, unknown> }[];
			validation: { upgrade_size_error_pct: number } | null;
		};
		expect(result.addons.map((a) => a.id)).toEqual(ADDONS.map((a) => a.id));
		for (const addon of result.addons) {
			expect(addon.features.length).toBeLessThanOrEqual(4);
			expect(Object.keys(addon.links).sort()).toEqual(['curseforge', 'github', 'wago']);
		}
		// An addon that is only on GitHub keeps its download link.
		const githubOnly = ADDONS.find((a) => !a.links.curseforge && !a.links.wago && a.links.github);
		expect(githubOnly).toBeDefined();
		expect(result.addons.find((a) => a.id === githubOnly!.id)?.links.github).toBe(
			githubOnly!.links.github
		);
		expect(result.validation?.upgrade_size_error_pct).toBe(0.123);
	});

	it('still renders the list when validation is not available', async () => {
		validation.loadDpsValidation.mockResolvedValue(null);
		const result = (await indexRoute.load({ platform: undefined } as unknown as IndexEvent)) as {
			validation: unknown;
		};
		expect(result.validation).toBeNull();
	});
});
