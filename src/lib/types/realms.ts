// Realm option lists for the four Battle.net regions. Each value is the
// Battle.net realm slug (the one the Blizzard profile API takes); the labels
// are display strings.
//
// The data lives in `realms.json` so that adding/removing realms is a pure
// data change with no code review of import statements or array brackets.
// Update path: edit `realms.json` (a tool can regenerate from Blizzard's
// GameData /data/wow/realm/index endpoint per region).
import realmsData from './realms.json';

export interface RealmOption {
	value: string;
	label: string;
}

interface RealmsJson {
	us: RealmOption[];
	eu: RealmOption[];
	tw: RealmOption[];
	kr: RealmOption[];
}

const data = realmsData as RealmsJson;

export type Region = keyof RealmsJson;

export function realmsForRegion(region: Region): RealmOption[] {
	return data[region];
}
