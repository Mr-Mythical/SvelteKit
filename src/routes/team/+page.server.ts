import type { PageServerLoad } from './$types';
import { redirect } from '@sveltejs/kit';

// The team planner moved onto the calculator page. Keep old share links working.
export const load: PageServerLoad = ({ url }) => {
	const params = new URLSearchParams();
	for (const member of url.searchParams.getAll('m')) params.append('team', member);
	const level = url.searchParams.get('level');
	if (level) params.set('teamLevel', level);
	const query = params.toString();
	redirect(308, `/rating-calculator${query ? `?${query}` : ''}#team`);
};
