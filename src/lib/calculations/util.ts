/**
 * Small helpers shared by the calculation modules: rounding the way scores
 * are shown, and guards for reading untyped JSON from outside services.
 */

/** Rounded to one decimal, the precision scores are shown with. */
export function round1(n: number): number {
	return Math.round(n * 10) / 10;
}

export type JsonObject = Record<string, unknown>;

/** The value as a plain object, or null for arrays, null and other types. */
export function obj(value: unknown): JsonObject | null {
	return value && typeof value === 'object' && !Array.isArray(value) ? (value as JsonObject) : null;
}

/** The value as an array, or an empty one. */
export function list(value: unknown): unknown[] {
	return Array.isArray(value) ? value : [];
}

/** The value as a finite number, or null. */
export function num(value: unknown): number | null {
	return typeof value === 'number' && Number.isFinite(value) ? value : null;
}
