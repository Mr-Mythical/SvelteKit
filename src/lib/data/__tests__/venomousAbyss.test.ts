import { describe, expect, it } from 'vitest';
import { venomousAbyssBosses } from '$lib/data/venomousAbyss';
import type { BossGuide } from '$lib/types/bossData';

const SPELL = /\[\[(\d+):([^\]]+)\]\]/g;

function spellIds(texts: (string | undefined)[]): Map<string, string> {
	const found = new Map<string, string>();
	for (const text of texts) {
		for (const match of (text ?? '').matchAll(SPELL)) found.set(match[1], match[2]);
	}
	return found;
}

/** Where a reader learns what an ability does. */
function walkthrough(guide: BossGuide): string[] {
	return [
		guide.intro,
		...(guide.overview ?? []),
		...(guide.changes ?? []),
		...(guide.phases ?? []).flatMap((phase) => phase.body)
	];
}

/** Short reminders that point back at the walkthrough. */
function reminders(guide: BossGuide): (string | undefined)[] {
	return [
		guide.kills,
		guide.quick?.tanks,
		guide.quick?.healers,
		guide.quick?.dps,
		...(guide.faqs ?? []).flatMap((faq) => [faq.question, faq.answer])
	];
}

const guides = venomousAbyssBosses.flatMap((boss) =>
	(['heroic', 'mythic'] as const).map((difficulty) => ({
		label: `${boss.slug} ${difficulty}`,
		guide: boss.guides![difficulty]
	}))
);

describe('Venomous Abyss guides', () => {
	it('explain in the walkthrough every ability the quick guide, kills and FAQ name', () => {
		let checked = 0;
		const missing = guides.flatMap(({ label, guide }) => {
			const explained = spellIds(walkthrough(guide));
			const named = [...spellIds(reminders(guide))];
			checked += named.length;
			return named.filter(([id]) => !explained.has(id)).map(([, name]) => `${label}: ${name}`);
		});
		expect(missing).toEqual([]);
		// The spell markers were found at all, so an empty list means something.
		expect(checked).toBeGreaterThan(100);
	});

	it('give Soulbinding one meaning on The Coiled Altar: the intermission and lust window', () => {
		const altar = venomousAbyssBosses.find((boss) => boss.slug === 'the-coiled-altar')!;
		for (const difficulty of ['heroic', 'mythic'] as const) {
			const copy = JSON.stringify(altar.guides![difficulty]);
			expect(copy, difficulty).not.toMatch(/before \[\[\d+:Soulbinding\]\] completes/);
			expect(copy, difficulty).not.toMatch(/\[\[\d+:Soulbinding\]\] finishing/);
			expect(copy, difficulty).not.toMatch(/last stretch/);
		}
	});

	it('use the ability names the abilities list uses', () => {
		for (const boss of venomousAbyssBosses) {
			const teasers = [boss.teaser, boss.guides?.heroic.teaser, boss.guides?.mythic.teaser];
			expect(teasers.join(' '), boss.slug).not.toContain('Twilight Veil');
		}
	});

	it('link the short spell forms in kills, quick tips and FAQ answers', () => {
		// "Injection" or "Crosswinds" on their own give the reader no tooltip, so
		// the reminders must use the spell marker. Strip markers before checking.
		const shortForms = /\b(?:Presence, Surge|Slam and Injection|Injection left|Crosswinds)\b/;
		for (const { label, guide } of guides) {
			for (const text of reminders(guide)) {
				const leftover = (text ?? '').replace(SPELL, '');
				expect(leftover, label).not.toMatch(shortForms);
			}
		}
	});

	it('use British spelling', () => {
		expect(JSON.stringify(venomousAbyssBosses)).not.toMatch(/\bcenter\b|off-center/);
	});
});
