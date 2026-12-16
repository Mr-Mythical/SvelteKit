import { z } from 'zod';
import { MAX_REALM_SLUG_LENGTH, REALM_SLUG_PATTERN } from '$lib/realm';

// The regions the import form offers. China has no realm list here and the
// rest of the site does not accept it either.
const regionSchema = z.enum(['us', 'eu', 'tw', 'kr']);

export const formSchema = z.object({
	region: regionSchema,
	// Warcraft names are at most 12 letters. Trimmed so a pasted " Name" still
	// finds the character and is not stored with the space.
	characterName: z.string().trim().min(1).max(12),
	// Some realm slugs are longer than 20 characters, and seven EU slugs keep
	// their accents, so use the shared slug rules.
	realm: z.string().min(1).max(MAX_REALM_SLUG_LENGTH).regex(REALM_SLUG_PATTERN)
});

export type FormSchema = typeof formSchema;
