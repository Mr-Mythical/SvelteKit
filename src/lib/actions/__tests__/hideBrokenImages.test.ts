import { describe, expect, it } from 'vitest';
import { hideBrokenImages } from '$lib/actions/hideBrokenImages';

function image(complete: boolean, naturalWidth: number) {
	const img = document.createElement('img');
	img.setAttribute('src', 'https://example.test/icon.jpg');
	Object.defineProperty(img, 'complete', { value: complete });
	Object.defineProperty(img, 'naturalWidth', { value: naturalWidth });
	return img;
}

function list(...images: HTMLImageElement[]) {
	const ul = document.createElement('ul');
	for (const img of images) ul.appendChild(document.createElement('li')).appendChild(img);
	return ul;
}

describe('hideBrokenImages', () => {
	it('hides images whose load failed before the action ran, and leaves loaded ones', () => {
		const broken = image(true, 0);
		const loaded = image(true, 40);
		hideBrokenImages(list(broken, loaded));
		expect(broken.hidden).toBe(true);
		expect(loaded.hidden).toBe(false);
	});

	it('hides an image whose load fails later, and stops once destroyed', () => {
		const pending = image(false, 0);
		const action = hideBrokenImages(list(pending));
		expect(pending.hidden).toBe(false);
		pending.dispatchEvent(new Event('error'));
		expect(pending.hidden).toBe(true);
		action.destroy();

		const other = image(false, 0);
		hideBrokenImages(list(other)).destroy();
		other.dispatchEvent(new Event('error'));
		expect(other.hidden).toBe(false);
	});
});
