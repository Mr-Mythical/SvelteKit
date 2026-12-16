/**
 * The id of the visible <label for> that names a combobox trigger, giving the
 * label one if it has none.
 *
 * The trigger names itself with aria-labelledby so the current value is read
 * out, and aria-labelledby wins over <label for>. Putting the label's id first
 * in that list keeps the field's name ("Realm") as well as its value.
 */
export function fieldLabelId(triggerId: string): string | undefined {
	if (!triggerId) return undefined;
	const trigger = document.getElementById(triggerId) as HTMLButtonElement | null;
	const label = trigger?.labels?.[0];
	if (!label) return undefined;
	if (!label.id) label.id = `${triggerId}-field-label`;
	return label.id;
}
