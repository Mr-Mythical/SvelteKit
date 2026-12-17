import { afterEach, describe, expect, it } from 'vitest';
import { loadWowheadTooltipsScript } from '../wowheadTooltips';

const SRC = 'https://wow.zamimg.com/js/tooltips.js';
type Flagged = Window & { __mrMythicalWowheadScript?: string; WH?: unknown };
const win = window as Flagged;

const scripts = () => document.querySelectorAll<HTMLScriptElement>(`script[src="${SRC}"]`);

afterEach(() => {
	for (const script of scripts()) script.remove();
	delete win.__mrMythicalWowheadScript;
	delete win.WH;
});

describe('loadWowheadTooltipsScript', () => {
	it('adds the script once while it loads', () => {
		loadWowheadTooltipsScript();
		loadWowheadTooltipsScript();
		expect(scripts()).toHaveLength(1);
		expect(win.__mrMythicalWowheadScript).toBe('pending');

		scripts()[0].dispatchEvent(new Event('load'));
		expect(win.__mrMythicalWowheadScript).toBe('loaded');
	});

	it('tries again after the script fails to load', () => {
		loadWowheadTooltipsScript();
		scripts()[0].dispatchEvent(new Event('error'));
		expect(scripts()).toHaveLength(0);
		expect(win.__mrMythicalWowheadScript).toBeUndefined();

		loadWowheadTooltipsScript();
		expect(scripts()).toHaveLength(1);
		expect(win.__mrMythicalWowheadScript).toBe('pending');
	});

	it('watches a script tag already on the page, and drops it when it fails', () => {
		const existing = document.createElement('script');
		existing.src = SRC;
		document.head.appendChild(existing);

		loadWowheadTooltipsScript();
		expect(scripts()).toHaveLength(1);
		existing.dispatchEvent(new Event('error'));
		expect(scripts()).toHaveLength(0);
		expect(win.__mrMythicalWowheadScript).toBeUndefined();
	});
});
