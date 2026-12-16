/**
 * "1 death", "2 deaths": a count with its noun in the right form.
 * Pass the plural for nouns that do not just add an s.
 */
export function plural(count: number, singular: string, pluralForm = `${singular}s`): string {
	return `${count.toLocaleString()} ${count === 1 ? singular : pluralForm}`;
}
