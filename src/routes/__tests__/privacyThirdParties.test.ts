import { describe, expect, it } from 'vitest';
import { render } from '@testing-library/svelte';
import PrivacyPage from '../privacy/+page.svelte';

/** The article's text with runs of whitespace folded, as a reader sees it. */
function articleText(container: HTMLElement): string {
	return (container.querySelector('article')?.textContent ?? '').replace(/\s+/g, ' ');
}

describe('privacy page: third parties and the addon export', () => {
	it('names Wowhead, whose tooltip script the raid and gearing pages load', () => {
		const text = articleText(render(PrivacyPage).container);
		expect(text).toMatch(/Wowhead's tooltip script from wow\.zamimg\.com/);
		expect(text).toMatch(/Wowhead receives your IP address and browser details/);
		// Fonts are self-hosted, so Google Fonts has nothing to receive.
		expect(text).not.toMatch(/Google Fonts/);
	});

	it('names Raider.IO, whose server the This Week page loads affix icons from', () => {
		// mythicWeek.ts only lets affix icons come from cdn.raiderio.net.
		const text = articleText(render(PrivacyPage).container);
		expect(text).toMatch(/affix icons straight from Raider\.IO's server \(cdn\.raiderio\.net\)/);
		expect(text).toMatch(/likewise receives your IP address and browser details/);
	});

	it('says the RestedXP banner is an affiliate link sent without a referrer', () => {
		const text = articleText(render(PrivacyPage).container);
		expect(text).toMatch(/not supporters also see a banner that is a RestedXP affiliate/);
		expect(text).toMatch(/may earn a commission/);
		expect(text).toMatch(/shop\.restedxp\.com in a new tab/);
		expect(text).toMatch(/sent without a referrer/);
	});

	it('says what the daily addon export holds and that copies cannot be recalled', () => {
		const text = articleText(render(PrivacyPage).container);
		expect(text).toMatch(/once a day the public profiles/);
		expect(text).toMatch(/region, realm, name and Mythic\+ score of each of your characters/);
		expect(text).toMatch(/Characters whose page you hid are left out/);
		expect(text).toMatch(/we cannot recall them/);
	});
});
