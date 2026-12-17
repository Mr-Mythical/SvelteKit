import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ADDONS } from '$lib/data/addons';
import { SITE_ROUTES } from '$lib/data/siteRoutes';
import { bossGuidePath, bosses, RAIDS } from '$lib/types/bossData';

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function route(path: string) {
	const found = SITE_ROUTES.find((entry) => entry.path === path);
	if (!found) throw new Error(`${path} is not in the sitemap`);
	return found;
}

describe('sitemap routes', () => {
	it('date every page with a real day', () => {
		for (const entry of SITE_ROUTES) {
			expect(entry.lastmod, entry.path).toMatch(ISO_DATE);
			expect(Number.isNaN(Date.parse(entry.lastmod)), entry.path).toBe(false);
		}
	});

	it('date each addon page by its own last change, not one shared date', () => {
		for (const addon of ADDONS) {
			expect(route(`/addons/${addon.id}`).lastmod, addon.id).toBe(addon.lastmod);
		}
		// Gradient Grinder was added on 2026-12-12, so its page cannot be older.
		expect(route('/addons/gradient-grinder').lastmod >= '2026-12-12').toBe(true);
	});

	it('do not date the policy and about pages before their last edits', () => {
		// Both policy pages show "Updated: 16-Dec-2026", so the sitemap must not be older.
		expect(route('/privacy').lastmod >= '2026-12-16').toBe(true);
		expect(route('/cookie').lastmod >= '2026-12-16').toBe(true);
		expect(route('/about').lastmod >= '2026-12-16').toBe(true);
		expect(route('/').lastmod >= '2026-12-12').toBe(true);
	});

	it("rank the current raid's guides above older raids' guides", () => {
		for (const boss of bosses) {
			const priority = route(bossGuidePath(boss.slug, 'heroic')).priority;
			if (RAIDS[boss.raidId].current) expect(priority, boss.slug).toBeGreaterThan(0.7);
			else expect(priority, boss.slug).toBe(0.7);
		}
	});

	it("use a boss's own lastmod when it has one", () => {
		for (const boss of bosses.filter((entry) => entry.lastmod)) {
			expect(route(bossGuidePath(boss.slug, 'heroic')).lastmod, boss.slug).toBe(boss.lastmod);
		}
	});

	it('do not date the Venomous Abyss guides before their 2026-12-16 copy edits', () => {
		// The guide's "Updated" line and its Article dateModified read this date too.
		const edited = [
			'vashnik-the-malignant',
			'sszorak',
			'the-twin-fangs',
			'the-coiled-altar',
			'ulatek'
		];
		for (const slug of edited) {
			expect(
				bosses.some((boss) => boss.slug === slug),
				slug
			).toBe(true);
			const heroic = bossGuidePath(slug, 'heroic');
			expect(route(heroic).lastmod >= '2026-12-16', heroic).toBe(true);
			const mythic = SITE_ROUTES.find((entry) => entry.path === bossGuidePath(slug, 'mythic'));
			if (mythic) expect(mythic.lastmod >= '2026-12-16', mythic.path).toBe(true);
		}
	});
});

describe('addon screenshots', () => {
	// Cloudflare Pages sends the type from the extension, so it has to match the bytes.
	const SIGNATURES: Record<string, number[]> = {
		'.png': [0x89, 0x50, 0x4e, 0x47],
		'.jpg': [0xff, 0xd8, 0xff]
	};

	it('exist and are the image type their extension says', () => {
		for (const addon of ADDONS) {
			for (const shot of addon.screenshots ?? []) {
				const file = join(process.cwd(), 'static', shot.src);
				expect(existsSync(file), shot.src).toBe(true);
				const extension = shot.src.slice(shot.src.lastIndexOf('.'));
				const signature = SIGNATURES[extension];
				expect(signature, shot.src).toBeDefined();
				const head = [...readFileSync(file).subarray(0, signature.length)];
				expect(head, shot.src).toEqual(signature);
			}
		}
	});
});
