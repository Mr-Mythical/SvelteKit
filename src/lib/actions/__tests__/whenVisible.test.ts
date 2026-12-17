import { describe, it, expect, vi, afterEach } from 'vitest';
import { whenVisible } from '../whenVisible';

type ObserverCallback = (entries: { isIntersecting: boolean }[]) => void;

function stubObserver() {
	const instances: { callback: ObserverCallback; observed: Element[]; disconnected: boolean }[] =
		[];
	class FakeObserver {
		record: (typeof instances)[number];
		constructor(callback: ObserverCallback) {
			this.record = { callback, observed: [], disconnected: false };
			instances.push(this.record);
		}
		observe(node: Element) {
			this.record.observed.push(node);
		}
		disconnect() {
			this.record.disconnected = true;
		}
	}
	vi.stubGlobal('IntersectionObserver', FakeObserver);
	return instances;
}

describe('whenVisible', () => {
	afterEach(() => vi.unstubAllGlobals());

	it('calls back once, when the element first comes into view', () => {
		const instances = stubObserver();
		const onVisible = vi.fn();
		const node = document.createElement('div');
		whenVisible(onVisible)(node);

		expect(instances[0].observed).toEqual([node]);
		instances[0].callback([{ isIntersecting: false }]);
		expect(onVisible).not.toHaveBeenCalled();

		instances[0].callback([{ isIntersecting: true }]);
		instances[0].callback([{ isIntersecting: true }]);
		expect(onVisible).toHaveBeenCalledTimes(1);
		expect(instances[0].disconnected).toBe(true);
	});

	it('stops watching when the element is removed', () => {
		const instances = stubObserver();
		const cleanup = whenVisible(vi.fn())(document.createElement('div'));
		expect(typeof cleanup).toBe('function');
		(cleanup as () => void)();
		expect(instances[0].disconnected).toBe(true);
	});

	it('calls back at once without IntersectionObserver', () => {
		vi.stubGlobal('IntersectionObserver', undefined);
		const onVisible = vi.fn();
		whenVisible(onVisible)(document.createElement('div'));
		expect(onVisible).toHaveBeenCalledTimes(1);
	});
});
