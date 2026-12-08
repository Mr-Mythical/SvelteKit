/**
 * What the share images have in common: the size link previews on Discord, X
 * and others expect, and the site's dark palette.
 */
import { hexToRgb, type Rgb } from './raster';
import { fontStacks, layoutText } from './text';

export const CARD_WIDTH = 1200;
export const CARD_HEIGHT = 630;

// Site palette, dark theme.
export const BG: Rgb = hexToRgb('#110a0b');
export const FG: Rgb = hexToRgb('#fffaf5');
export const MUTED: Rgb = hexToRgb('#c2a3a3');
export const ACCENT: Rgb = hexToRgb('#ed5e7b');
export const RULE: Rgb = hexToRgb('#3b2326');

/** Room left free at the sides of a card. */
export const PAD = 72;

/** True when every character of the name has a glyph in the bundled fonts. */
export function canRenderName(name: string): boolean {
	return layoutText(name, fontStacks().display, 32).complete;
}
