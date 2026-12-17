import type { PageServerLoad, Actions } from './$types.js';
import { fail } from '@sveltejs/kit';
import { superValidate } from 'sveltekit-superforms';
import { zod4 } from 'sveltekit-superforms/adapters';
import { formSchema } from './schema.js';
import { scoreLandingSeo } from '$lib/data/seoCopy';
import { listScoreGoals, type ScoreGoal } from '$lib/db/scoreGoals';
import { logServerError } from '$lib/server/logger';
import { visibleGoals } from '$lib/server/visibleGoals';
import { parseScoreParam } from '$lib/calculations/calculatorState';

export const load: PageServerLoad = async (event) => {
	const form = await superValidate(zod4(formSchema));

	// The score only feeds the server-rendered title and description. Reading
	// it untracked means a score-target click in the calculator does not re-run
	// this load (and its goals query); the calculator plans the score itself.
	const score = parseScoreParam(event.untrack(() => event.url.searchParams.get('score')));
	let seoTitle: string | undefined;
	let seoDescription: string | undefined;
	let seoKeywords: string | undefined;

	if (score !== null) {
		const seo = scoreLandingSeo(score);
		seoTitle = seo.title;
		seoDescription = seo.description;
		seoKeywords = `mythic+ calculator, mythic rating calculator, mythic score calculator, ${score} mythic+ rating`;
	}

	// Saved goals render above the calculator for signed-in players, so load the
	// stored rows here (no score refresh) to avoid a layout shift on arrival.
	let goals: ScoreGoal[] = [];
	const { session } = await event.parent();
	if (session?.user?.id) {
		try {
			// A goal on another player's character hidden since is left out, as everywhere else.
			goals = await visibleGoals(session.user.id, await listScoreGoals(session.user.id));
		} catch (error) {
			logServerError('rating-calculator', 'failed to load score goals', error);
		}
	}

	return {
		form,
		goals,
		// The page compares this with the live URL: the load does not re-run
		// when ?score= changes, so its title only fits while the score is the same.
		seoScore: score,
		seoTitle,
		seoDescription,
		seoKeywords
	};
};

export const actions: Actions = {
	default: async (event) => {
		const form = await superValidate(event, zod4(formSchema));
		if (!form.valid) {
			return fail(400, {
				form
			});
		}
		return {
			form
		};
	}
};
