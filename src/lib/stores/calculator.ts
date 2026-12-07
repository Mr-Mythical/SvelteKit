import { writable } from 'svelte/store';
import { Dungeons } from '$lib/types/dungeons';
import type { BlizzardCharacterFull } from '$lib/types/blizzardFull';

export const wowSummaryStore = writable<BlizzardCharacterFull | null>(null);
/** Identity of the character currently loaded in the calculator, if any. */
export const activeCharacter = writable<{
	characterName: string;
	region: string;
	realm: string;
} | null>(null);
export const apiPopup = writable(false);
export const dungeonData = writable(new Dungeons());
