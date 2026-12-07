import { classSpecAbilities } from '$lib/types/classData';

export const classColors: Record<string, string> = {
	DeathKnight: '#C41E3A',
	DemonHunter: '#A330C9',
	Druid: '#FF7D0A',
	Evoker: '#33937F',
	Hunter: '#AAD372',
	Mage: '#3FC7EB',
	Monk: '#00FF96',
	Paladin: '#F48CBA',
	Priest: '#FFFFFF',
	Rogue: '#FFF468',
	Shaman: '#0070DD',
	Warlock: '#8788EE',
	Warrior: '#C69B6D'
};

/** The `classColors` key for a class name in any spelling ("Death Knight", "death-knight", "DEATHKNIGHT"). */
function classKey(className?: string | null): string | null {
	if (!className) return null;
	const compact = className.replace(/[\s_-]/g, '').toLowerCase();
	return Object.keys(classColors).find((name) => name.toLowerCase() === compact) ?? null;
}

/**
 * The official class colour. For canvas charts and the share image, which
 * always draw on a dark background. Page text and dots use `classColorVar`.
 */
export function getClassColor(className?: string | null, fallback = 'inherit'): string {
	const key = classKey(className);
	return key ? classColors[key] : fallback;
}

/** `DeathKnight` → `death-knight`, the suffix of the class's CSS variable. */
export function classSlug(key: string): string {
	return key.replace(/([a-z])([A-Z])/g, '$1-$2').toLowerCase();
}

/**
 * Class colour for names and dots on the page: a CSS variable from app.css
 * that is the official colour in dark mode and a darker shade of the same
 * hue in light mode, where the official yellows, greens and white can't be read.
 */
export function classColorVar(className?: string | null, fallback = 'inherit'): string {
	const key = classKey(className);
	return key ? `var(--class-${classSlug(key)})` : fallback;
}

export const abilityColors: Record<number, string> = {};

Object.entries(classSpecAbilities).forEach(([className, specs]) => {
	Object.values(specs).forEach((spec) => {
		const { Major, Minor } = spec;

		[...Major, ...Minor].forEach((ability: { name: string; id: number }) => {
			if (ability.id) {
				abilityColors[ability.id] = classColors[className];
			}
		});
	});
});

// Extract class name from spec icon and return the class color
// Format: "ClassName-SpecName" (e.g., "Mage-Arcane", "Priest-Shadow")
export function getClassColorFromSpec(specIcon: string): string {
	if (!specIcon) return '#808080';

	// Split by '-' and take the first part (the class name)
	const parts = specIcon.split('-');
	if (parts.length < 1) return '#808080';

	const classNamePart = parts[0]; // First part is the class name

	// Map icon class names to our classColors keys
	const classMap: Record<string, string> = {
		DeathKnight: 'DeathKnight',
		DemonHunter: 'DemonHunter',
		Druid: 'Druid',
		Evoker: 'Evoker',
		Hunter: 'Hunter',
		Mage: 'Mage',
		Monk: 'Monk',
		Paladin: 'Paladin',
		Priest: 'Priest',
		Rogue: 'Rogue',
		Shaman: 'Shaman',
		Warlock: 'Warlock',
		Warrior: 'Warrior'
	};

	const className = classMap[classNamePart];
	return className ? getClassColor(className, '#808080') : getClassColor(classNamePart, '#808080');
}
