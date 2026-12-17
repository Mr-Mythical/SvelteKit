import { describe, expect, it } from 'vitest';
import { isBotUserAgent } from '../bots';

describe('isBotUserAgent', () => {
	it('spots crawlers and tools, and lets browsers through', () => {
		expect(
			isBotUserAgent(
				'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; Googlebot/2.1; +http://www.google.com/bot.html) Chrome/120.0 Safari/537.36'
			)
		).toBe(true);
		expect(
			isBotUserAgent('Mozilla/5.0 (compatible; Discordbot/2.0; +https://discordapp.com)')
		).toBe(true);
		expect(isBotUserAgent('curl/8.5.0')).toBe(true);
		expect(isBotUserAgent('')).toBe(true);
		expect(isBotUserAgent(null)).toBe(true);
		expect(
			isBotUserAgent(
				'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
			)
		).toBe(false);
		expect(
			isBotUserAgent(
				'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1'
			)
		).toBe(false);
	});

	it('spots AI crawlers that do not call themselves bots', () => {
		expect(
			isBotUserAgent(
				'meta-externalagent/1.1 (+https://developers.facebook.com/docs/sharing/webmasters/crawler)'
			)
		).toBe(true);
		expect(isBotUserAgent('cohere-ai')).toBe(true);
	});

	it('lets Cubot phones through, whose model names contain "bot"', () => {
		expect(
			isBotUserAgent(
				'Mozilla/5.0 (Linux; Android 11; CUBOT KINGKONG 5 Pro) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36'
			)
		).toBe(false);
		expect(isBotUserAgent('Slackbot-LinkExpanding 1.0 (+https://api.slack.com/robots)')).toBe(true);
		// Running twice checks the global flag on the brand pattern keeps no state between calls.
		expect(isBotUserAgent('Mozilla/5.0 (Linux; Android 13; Cubot P80) Mobile Safari/537.36')).toBe(
			false
		);
		expect(isBotUserAgent('Mozilla/5.0 (Linux; Android 13; Cubot P80) Mobile Safari/537.36')).toBe(
			false
		);
	});
});
