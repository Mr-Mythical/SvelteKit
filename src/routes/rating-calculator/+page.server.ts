import type { PageServerLoad, Actions } from './$types.js';
import { fail } from '@sveltejs/kit';
import { superValidate } from 'sveltekit-superforms';
import { zod4 } from 'sveltekit-superforms/adapters';
import { formSchema } from './schema.js';
import { scoreLandingSeo } from '$lib/data/seoCopy';
import { listScoreGoals, type ScoreGoal } from '$lib/db/scoreGoals';
import { logServerError } from '$lib/server/logger';

export const load: PageServerLoad = async (event) => {
	const form = await superValidate(zod4(formSchema));

	const urlScore = event.url.searchParams.get('score');
	const score = urlScore ? Number(urlScore) : undefined;
	let seoTitle: string | undefined;
	let seoDescription: string | undefined;
	let seoKeywords: string | undefined;

	if (score && Number.isFinite(score) && score > 0) {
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
			goals = await listScoreGoals(session.user.id);
		} catch (error) {
			logServerError('rating-calculator', 'failed to load score goals', error);
		}
	}

	return {
		form,
		goals,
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
