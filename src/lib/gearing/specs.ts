/**
 * Spec profile key helpers for the Gearing Dashboard.
 * Keys match the model's `spec_keys` and the addon profiles, which are named
 * `MIDn_<Class>_<Spec>[_<Hero>]` (e.g. `MID2_Mage_Frost_Frostfire`).
 */

const MULTI_WORD_CLASSES = ['Death_Knight', 'Demon_Hunter'] as const;

/** Spec bodies whose key spelling is not the in-game name. */
const SPEC_LABELS: Record<string, string> = {
	Survival_PL_DW: 'Survival (Pack Leader, dual wield)'
};

/** Hero talent trees that profile keys shorten. */
const HERO_LABELS: Record<string, string> = {
	Rider: 'Rider of the Apocalypse',
	San: "San'layn"
};

function titleCaseWords(raw: string): string {
	return raw
		.split('_')
		.filter(Boolean)
		.map((part) => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase())
		.join(' ');
}

export type SpecLabel = {
	profileKey: string;
	className: string;
	specName: string;
	heroTalent: string | null;
	label: string;
};

/** Turn `MID2_Mage_Frost_Frostfire` into class / spec / hero labels. */
export function formatProfileKey(profileKey: string): SpecLabel {
	let rest = profileKey.replace(/^MID\d+_/, '');
	let className = '';
	for (const multi of MULTI_WORD_CLASSES) {
		if (rest === multi || rest.startsWith(multi + '_')) {
			className = titleCaseWords(multi);
			rest = rest.slice(multi.length).replace(/^_/, '');
			break;
		}
	}
	if (!className) {
		const first = rest.split('_')[0] ?? '';
		className = titleCaseWords(first);
		rest = rest.slice(first.length).replace(/^_/, '');
	}

	const parts = rest.split('_').filter(Boolean);
	// Multi-token base specs (match slots.ts MULTI_TOKEN_SPECS).
	let specTokens = 1;
	const joined = parts.join('_');
	if (joined === 'Beast_Mastery' || joined.startsWith('Beast_Mastery_')) specTokens = 2;
	else if (joined === 'Survival_PL_DW' || joined.startsWith('Survival_PL_DW_')) specTokens = 3;

	const specKey = parts.slice(0, specTokens).join('_');
	const specName = SPEC_LABELS[specKey] ?? titleCaseWords(specKey);
	const heroKey = parts.slice(specTokens).join('_');
	const heroTalent = heroKey ? (HERO_LABELS[heroKey] ?? titleCaseWords(heroKey)) : null;
	const label = heroTalent
		? `${className} ${specName} (${heroTalent})`
		: `${className} ${specName}`;

	return { profileKey, className, specName, heroTalent, label };
}

export function labeledSpecs(specKeys: string[]): SpecLabel[] {
	return specKeys.map(formatProfileKey).sort((a, b) => {
		const byClass = a.className.localeCompare(b.className);
		if (byClass !== 0) return byClass;
		const bySpec = a.specName.localeCompare(b.specName);
		if (bySpec !== 0) return bySpec;
		return (a.heroTalent ?? '').localeCompare(b.heroTalent ?? '');
	});
}

/** Specs for one class only (e.g. Armory `characterClass` = "Death Knight"). */
export function labeledSpecsForClass(
	specKeys: string[],
	characterClass: string | null | undefined
): SpecLabel[] {
	const want = normalizeToken(characterClass);
	if (!want) return [];
	const wantForms = new Set(classTokenForms(want));
	return labeledSpecs(specKeys).filter((s) => {
		const classNorm = normalizeToken(s.className);
		return wantForms.has(classNorm) || classTokenForms(classNorm).some((f) => wantForms.has(f));
	});
}

/** Compact label when class is already known: `Frost (Frostfire)` or `Beast Mastery`. */
export function classRelativeSpecLabel(spec: SpecLabel): string {
	return spec.heroTalent ? `${spec.specName} (${spec.heroTalent})` : spec.specName;
}

/** Class names that take two tokens in a profile key. */
const MULTI_WORD_CLASS_TOKENS = ['death_knight', 'demon_hunter'];

/**
 * Best-effort match of class / spec / hero tokens (Battle.net names) to a
 * profile key. Tokens are compared whole, so "fire" never matches "frost"
 * through "frostfire". With no hero token the base spec key wins.
 */
export function matchSpecKey(
	specKeys: string[],
	opts: { classToken?: string; specToken?: string; heroToken?: string }
): string | null {
	const classNorm = normalizeToken(opts.classToken);
	const specNorm = normalizeToken(opts.specToken);
	const heroNorm = normalizeToken(opts.heroToken);
	if (!classNorm && !specNorm) return null;
	const classForms = classNorm ? classTokenForms(classNorm) : [];
	const specParts = specNorm ? specNorm.split('_').filter(Boolean) : [];

	const scored: { key: string; score: number; extraTokens: number }[] = [];
	for (const key of specKeys) {
		const body = normalizeToken(key.replace(/^MID\d+_/, ''));
		const tokens = body.split('_').filter(Boolean);
		const classLen =
			MULTI_WORD_CLASS_TOKENS.find((m) => body === m || body.startsWith(m + '_'))?.split('_')
				.length ?? 1;
		const classPart = tokens.slice(0, classLen).join('_');
		let rest = tokens.slice(classLen);
		let score = 0;

		if (classNorm) {
			if (!classForms.includes(classPart)) continue;
			score += 3;
		}
		if (specParts.length) {
			if (!specParts.every((part, i) => rest[i] === part)) continue;
			score += 2;
			rest = rest.slice(specParts.length);
		}
		if (heroNorm && rest.join('') === heroNorm.replace(/_/g, '')) score += 1;
		scored.push({ key, score, extraTokens: rest.length });
	}

	// Highest score first; on a tie, the key with the fewest leftover tokens
	// (the base spec rather than a hero variant).
	scored.sort((a, b) => b.score - a.score || a.extraTokens - b.extraTokens);
	return scored[0]?.key ?? null;
}

function normalizeToken(value?: string | null): string {
	return (value ?? '')
		.trim()
		.toLowerCase()
		.replace(/['’]/g, '')
		.replace(/[\s-]+/g, '_')
		.replace(/[^a-z0-9_]/g, '');
}

function classTokenForms(token: string): string[] {
	const t = token.replace(/_/g, '');
	const forms = [token];
	if (t === 'deathknight' || token === 'death_knight') forms.push('death_knight', 'deathknight');
	if (t === 'demonhunter' || token === 'demon_hunter') forms.push('demon_hunter', 'demonhunter');
	return [...new Set(forms.map((f) => f.replace(/__/g, '_')))];
}
