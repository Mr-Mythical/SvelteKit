import type { PageServerLoad } from './$types';
import { error, redirect } from '@sveltejs/kit';
import { bosses, listedBossGuides } from '$lib/types/bossData';

export const load: PageServerLoad = ({ params }) => {
	const bossSlug = params.bossname;
	const difficultyParam = params.difficulty;
	const boss = bosses.find((entry) => entry.slug === bossSlug);

	if (!boss) {
		error(404, 'Boss not found');
	}

	if (difficultyParam === 'heroic') {
		redirect(301, `/raid/boss/${boss.slug}`);
	}

	// The same list the sitemap is built from, so the two cannot disagree on
	// which guide pages exist. The plain path shows the first guide (Heroic for
	// split bosses, the single Mythic guide otherwise); /mythic exists only when
	// the boss has a separate Mythic guide.
	const listed = listedBossGuides(boss);
	const shown = !difficultyParam
		? listed[0]
		: difficultyParam === 'mythic' && listed.length > 1
			? listed.find((entry) => entry.difficulty === 'mythic')
			: undefined;

	if (!shown) {
		error(404, 'Boss not found');
	}

	return { bossId: boss.id, boss, difficulty: shown.difficulty };
};
