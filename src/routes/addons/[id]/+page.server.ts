import { error } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';
import { ADDONS, getAddonById } from '$lib/data/addons';
import { loadDpsValidation, specsForDisplay } from '$lib/server/dpsValidation';

// No `entries` export: nothing is prerendered (the load reads live validation
// data through platform), so SvelteKit would never call it.

export const load: PageServerLoad = async ({ params, platform }) => {
	const addon = getAddonById(params.id);
	if (!addon) {
		error(404, 'Addon not found');
	}

	// Only what the "Other addons" list renders, to keep the page data small.
	const others = ADDONS.filter((a) => a.id !== addon.id).map(
		({ id, name, headline, ctaLabel }) => ({
			id,
			name,
			headline,
			ctaLabel
		})
	);

	if (!addon.hasValidation) {
		return { addon, others, validation: null, validationSpecs: [] };
	}

	const validation = await loadDpsValidation(platform);
	return {
		addon,
		others,
		// by_spec goes to the page once, as validationSpecs with labels added;
		// the validation section only reads the overall figures from this.
		validation: validation ? { ...validation, by_spec: {} } : null,
		validationSpecs: validation ? specsForDisplay(validation) : []
	};
};
