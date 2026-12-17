import { describe, expect, it } from 'vitest';
import { render, screen, within } from '@testing-library/svelte';
import {
	BOSS_GUIDES,
	CHARACTER_LOOKUP,
	GEARING,
	GRADIENT_GRINDER,
	GUILD_LOOKUP,
	LOG_VISUALIZER,
	SCORE_CALCULATOR,
	TEAM_PLANNER,
	THIS_WEEK
} from '$lib/data/siteNav';
import { ADDONS, FLAGSHIP_ADDON } from '$lib/data/addons';
import AboutPage from '../about/+page.svelte';
import CookiePage from '../cookie/+page.svelte';
import PrivacyPage from '../privacy/+page.svelte';

const EMAIL = 'mythical@mrmythical.com';

/** Queries inside the page's own text, leaving out the shared footer's links. */
function inArticle() {
	return within(screen.getByRole('article'));
}

/** The article's text with runs of whitespace folded, as a reader sees it. */
function articleText(container: HTMLElement): string {
	return (container.querySelector('article')?.textContent ?? '').replace(/\s+/g, ' ');
}

function expectEmailLink(container: HTMLElement) {
	const links = [...container.querySelectorAll('article a')].filter(
		(a) => a.textContent?.trim() === EMAIL
	);
	expect(links.length).toBeGreaterThan(0);
	for (const link of links) expect(link.getAttribute('href')).toBe(`mailto:${EMAIL}`);
}

/**
 * Links inside the policy text are plain anchors: a shadcn Button is an
 * inline-flex, nowrap, unselectable box that breaks the paragraph around it.
 */
function expectNoButtons(container: HTMLElement) {
	const article = container.querySelector('article')!;
	expect(article.querySelectorAll('button')).toHaveLength(0);
	for (const link of article.querySelectorAll('a')) {
		expect(link.className).not.toMatch(/inline-flex|whitespace-nowrap|select-none/);
	}
}

describe('About page', () => {
	it('describes the usage counting and ads instead of claiming there is no tracking', () => {
		const { container } = render(AboutPage);
		const text = articleText(container);

		expect(text).not.toMatch(/no tracking or analytics/i);
		expect(text).toMatch(/anonymous daily totals of page views/);
		expect(text).toMatch(/Google AdSense, which uses cookies; supporters see no ads/);
		expect(inArticle().getByRole('link', { name: 'Privacy Policy' })).toHaveAttribute(
			'href',
			'/privacy'
		);
		expect(inArticle().getByRole('link', { name: 'Cookie Policy' })).toHaveAttribute(
			'href',
			'/cookie'
		);
	});

	it('lists every web tool from the site navigation, with its link', () => {
		render(AboutPage);
		const tools = [
			SCORE_CALCULATOR,
			TEAM_PLANNER,
			THIS_WEEK,
			GRADIENT_GRINDER,
			CHARACTER_LOOKUP,
			GUILD_LOOKUP,
			GEARING,
			LOG_VISUALIZER,
			BOSS_GUIDES
		];
		for (const tool of tools) {
			// An addon can share a tool's name (Gradient Grinder), so look for the
			// tool's own link among those with the name.
			const hrefs = inArticle()
				.getAllByRole('link', { name: tool.label })
				.map((link) => link.getAttribute('href'));
			expect(hrefs).toContain(tool.href);
		}
	});

	it('says boss profiles come from Heroic and Mythic kills', () => {
		const { container } = render(AboutPage);
		const text = articleText(container);

		expect(text).toMatch(/public Heroic and Mythic kills/);
		expect(text).not.toMatch(/public Mythic kills/);
	});

	it('puts the comma straight after the flagship addon link', () => {
		const { container } = render(AboutPage);

		expect(articleText(container)).toContain(`${FLAGSHIP_ADDON.name}, then pick up the others`);
	});

	it('describes the affix bonuses the calculator has, not an affix control', () => {
		const { container } = render(AboutPage);
		const text = articleText(container);

		expect(text).toContain('Affix bonuses at +5, +7, +10 and +12 are built in.');
		expect(text).not.toMatch(/adjust for affixes/);
	});

	it('links each addon download that exists, and GitHub when no store has it yet', () => {
		const { container } = render(AboutPage);
		expect(ADDONS.some((addon) => !addon.links.curseforge && !addon.links.wago)).toBe(true);

		for (const addon of ADDONS) {
			const item = container
				.querySelector(`article li a[href$="/addons/${addon.id}"]`)
				?.closest('li') as HTMLElement;
			expect(item, addon.id).toBeTruthy();
			const hrefs = (name: string) =>
				within(item)
					.queryAllByRole('link', { name })
					.map((link) => link.getAttribute('href'));
			const { curseforge, wago, github } = addon.links;
			const onStore = Boolean(curseforge || wago);

			expect(hrefs('CurseForge')).toEqual(curseforge ? [curseforge] : []);
			expect(hrefs('Wago')).toEqual(wago ? [wago] : []);
			expect(hrefs('GitHub')).toEqual(!onStore && github ? [github] : []);
			if (onStore || github) expect(item.textContent).not.toContain('coming soon');
			else expect(item.textContent).toContain('(coming soon)');
		}
	});

	it('uses the same Patreon address as the rest of the site', () => {
		render(AboutPage);

		expect(inArticle().getByRole('link', { name: 'Patreon' })).toHaveAttribute(
			'href',
			'https://www.patreon.com/MrMythical'
		);
	});

	it('uses plain links in its text, the e-mail address included', () => {
		const { container } = render(AboutPage);

		expectNoButtons(container);
		expectEmailLink(container);
	});
});

describe('Cookie policy', () => {
	it("lists the site's own cookies, not only AdSense's", () => {
		const { container } = render(CookiePage);
		const text = articleText(container);

		// The names Auth.js gives its cookies on the live (HTTPS) site.
		for (const name of [
			'__Secure-authjs.session-token',
			'__Host-authjs.csrf-token',
			'__Secure-authjs.callback-url',
			'__Secure-authjs.pkce.code_verifier',
			'__Secure-authjs.state',
			'__Secure-authjs.nonce',
			'patreon_oauth_state'
		]) {
			expect(text).toContain(name);
		}
		expect(text).toMatch(/names start with\s+__Secure-\s+or\s+__Host-/);
		expect(text).toMatch(/None of them is used for ads/);
		expect(text).toMatch(/local storage/);
		expect(text).toMatch(/public log search results for ten minutes/);
	});

	it('says the Battle.net sign-in checks all expire after 15 minutes', () => {
		const { container } = render(CookiePage);
		const text = articleText(container);

		// @auth/core seals pkce, state and nonce with the same 15-minute expiry.
		expect(text).toMatch(/if it is never finished, they expire after 15 minutes/);
		expect(text).not.toMatch(/when you close your browser/);
	});

	it('links the ad opt-outs', () => {
		render(CookiePage);

		expect(inArticle().getByRole('link', { name: "Google's Ad Settings page" })).toHaveAttribute(
			'href',
			'https://adssettings.google.com'
		);
		expect(
			inArticle().getByRole('link', { name: 'Network Advertising Initiative opt-out' })
		).toHaveAttribute('href', 'https://optout.networkadvertising.org');
	});

	it('links Edge instead of Internet Explorer, and Safari help without a fixed locale', () => {
		const { container } = render(CookiePage);

		expect(articleText(container)).not.toMatch(/Internet Explorer/);
		expect(inArticle().getByRole('link', { name: 'Microsoft Edge' }).getAttribute('href')).toMatch(
			/^https:\/\/support\.microsoft\.com\/microsoft-edge\//
		);
		expect(inArticle().getByRole('link', { name: 'Safari' })).toHaveAttribute(
			'href',
			'https://support.apple.com/guide/safari/sfri11471/mac'
		);
	});

	it('carries the date of this revision', () => {
		render(CookiePage);

		expect(screen.getByText('Updated: 16-Dec-2026')).toBeInTheDocument();
	});

	it('uses plain links, the contact address included', () => {
		const { container } = render(CookiePage);

		expectNoButtons(container);
		expectEmailLink(container);
	});
});

describe('Privacy policy', () => {
	it('says the addons carry the public profiles with every scored character', () => {
		const { container } = render(PrivacyPage);
		const text = articleText(container);

		expect(text).toMatch(/2,000 highest gradients are written into the addons' data files/);
		expect(text).toMatch(/each of your characters that has a score/);
		expect(text).toMatch(/copies people have already downloaded stay as they are/);
		// Going private only clears the site, not files already shipped.
		expect(text).toMatch(/removes all of this from the site at once/);
	});

	it('limits the Do Not Track promise to what the browser counts, and names the server counts', () => {
		const { container } = render(PrivacyPage);
		const text = articleText(container);

		// optedOut() in the analytics client drops every count the browser sends.
		expect(text).toMatch(/Global Privacy Control, it sends us none of these counts/);
		expect(text).not.toMatch(/your visits are not counted/);
		expect(text).not.toMatch(/your page views and clicks are not counted/);
		expect(text).toMatch(/sign-ins and new accounts, linked Discord and Patreon accounts/);
	});

	it('names the feature uses the browser counts, not only page views and clicks', () => {
		const { container } = render(PrivacyPage);
		const text = articleText(container);

		for (const use of [
			'importing a character',
			'saving or removing a goal',
			'planning or saving a team',
			'opening a search result',
			'copying a share link',
			"changing your profile's visibility"
		]) {
			expect(text).toContain(use);
		}
	});

	it('says how long leaderboard runs and the characters in them are kept', () => {
		const { container } = render(PrivacyPage);
		const text = articleText(container);

		expect(text).toMatch(/runs listed there for about eight weeks/);
		expect(text).toMatch(/kept with no time limit/);
	});

	it('mentions the recents, the last visit and the Discord link code', () => {
		const { container } = render(PrivacyPage);
		const text = articleText(container);

		expect(text).toMatch(/last six Warcraft Logs reports you opened/);
		expect(text).toMatch(/when you last visited/);
		expect(text).toMatch(
			/stored with your Discord user ID and username; it stops working after 15/
		);
		// createLinkCode only clears expired codes and the asker's own earlier one.
		expect(text).toMatch(/deleted when you use it or ask for a new one/);
		expect(text).toMatch(/an expired code is deleted the next time anyone asks for a code/);
		expect(text).not.toMatch(/an unused code is deleted/);
	});

	it('ties the advertising uses to AdSense, not to account data', () => {
		const { container } = render(PrivacyPage);
		const text = articleText(container);

		expect(text).not.toMatch(/This information is used to:/);
		expect(text).toMatch(/Google AdSense uses its own cookies to:/);
		expect(text).toMatch(/It is never used for ads or for profiling or tracking you across/);
		// The no-profiling promise covers the site's own data; AdSense is said to personalise ads.
		expect(text).not.toMatch(/We do not use any of this for personal profiling/);
		expect(text).toMatch(/Google may use these cookies to personalise ads/);
		expect(inArticle().getByRole('link', { name: "Google's Ad Settings" })).toHaveAttribute(
			'href',
			'https://adssettings.google.com'
		);
	});

	it('promises no consent tool the site does not have, and says how to use your rights', () => {
		const { container } = render(PrivacyPage);
		const text = articleText(container);

		expect(text).not.toMatch(/Withdraw consent/i);
		expect(text).not.toMatch(/manage your preferences/i);
		expect(text).toMatch(/does not ask for cookie consent/);
		expect(text).toMatch(/run \/unlink in Discord, disconnect Patreon on the Support page/);
	});

	it("names the site's own cookies in its cookie section", () => {
		const { container } = render(PrivacyPage);

		expect(articleText(container)).toMatch(/sets its own cookies only to protect sign-in/);
	});

	it('uses plain links, the contact address included', () => {
		const { container } = render(PrivacyPage);

		expectNoButtons(container);
		expectEmailLink(container);
	});
});
