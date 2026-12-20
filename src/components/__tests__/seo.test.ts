import { afterEach, describe, expect, it } from 'vitest';
import { render } from '@testing-library/svelte';
import { page } from '$app/state';
import { SCORE_CALCULATOR } from '$lib/data/siteNav';
import SEO from '../seo.svelte';

function jsonLdText(): string {
	return [...document.head.querySelectorAll('script[type="application/ld+json"]')]
		.map((el) => el.textContent ?? '')
		.join('\n');
}

function setPageUrl(href: string) {
	(page as unknown as { url: URL }).url = new URL(href);
}

describe('SEO component', () => {
	afterEach(() => {
		setPageUrl('http://localhost/');
		document.head.innerHTML = '';
	});

	it('emits stable site JSON-LD without SearchAction on the homepage', () => {
		setPageUrl('https://mrmythical.com/');
		render(SEO, { props: { title: 'Home', description: 'Desc' } });

		const blobs = jsonLdText();
		expect(blobs).not.toContain('SearchAction');
		expect(blobs).toContain('"@type":"WebSite"');
		expect(blobs).toContain('"name":"Mr. Mythical"');
		expect(blobs).toContain('"url":"https://mrmythical.com"');
		expect(blobs).not.toContain('BreadcrumbList');
		expect(document.querySelector('link[rel="canonical"]')?.getAttribute('href')).toBe(
			'https://mrmythical.com/'
		);
		expect(document.querySelector('meta[property="og:site_name"]')?.getAttribute('content')).toBe(
			'Mr. Mythical'
		);
	});

	it('keeps numeric score on canonical and adds breadcrumbs on nested routes', () => {
		setPageUrl('https://mrmythical.com/rating-calculator?score=1500&utm_source=x');
		render(SEO, {
			props: { title: '1500 Mythic+ Rating | Mr. Mythical', description: 'Plan.' }
		});

		expect(document.querySelector('link[rel="canonical"]')?.getAttribute('href')).toBe(
			'https://mrmythical.com/rating-calculator?score=1500'
		);
		expect(jsonLdText()).toContain('BreadcrumbList');
		// The breadcrumb follows the nav label, so read it from the same place.
		expect(jsonLdText()).toContain(`"name":"${SCORE_CALCULATOR.label}"`);
	});

	it('keeps a title holding </script> inside its JSON-LD block', () => {
		setPageUrl('https://mrmythical.com/t/abc123');
		const title = '</script><b>x</b><script>window.hacked = 1</script>: Mythic+ team plan';
		render(SEO, { props: { title, description: 'A <team> & more' } });

		const scripts = [...document.head.querySelectorAll('script')];
		const ldScripts = scripts.filter((el) => el.getAttribute('type') === 'application/ld+json');
		// Every script in the head is one of our JSON-LD blocks: nothing broke out.
		expect(scripts.length).toBe(ldScripts.length);
		expect(document.head.querySelector('b')).toBeNull();
		for (const el of ldScripts) expect(() => JSON.parse(el.textContent ?? '')).not.toThrow();
		const webPage = ldScripts
			.map((el) => JSON.parse(el.textContent ?? '') as { '@type'?: string; name?: string })
			.find((block) => block['@type'] === 'WebPage');
		expect(webPage?.name).toBe(title);
		expect(jsonLdText()).not.toContain('</script>');
	});

	it('uses the small summary card when the page only has the site logo', () => {
		setPageUrl('https://mrmythical.com/week');
		render(SEO, { props: { title: 'Week', description: 'Desc' } });
		expect(document.querySelector('meta[name="twitter:card"]')?.getAttribute('content')).toBe(
			'summary'
		);
	});

	it('uses the large image card when the page passes its own image', () => {
		setPageUrl('https://mrmythical.com/addons');
		render(SEO, {
			props: { title: 'Addons', description: 'Desc', image: 'https://mrmythical.com/addon.png' }
		});
		expect(document.querySelector('meta[name="twitter:card"]')?.getAttribute('content')).toBe(
			'summary_large_image'
		);
	});
});
