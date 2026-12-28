<script lang="ts">
	import { resolve } from '$app/paths';
	import SEO from '../../components/seo.svelte';
	import Footer from '../../components/layout/footer.svelte';
	import { PAGE_SEO } from '$lib/data/seoCopy';

	// Help pages for clearing cookies, one per major browser. Locale-free
	// addresses where the vendor has one, so each visitor gets their own language.
	const BROWSER_HELP = [
		{ name: 'Chrome', href: 'https://support.google.com/accounts/answer/32050' },
		{ name: 'Safari', href: 'https://support.apple.com/guide/safari/sfri11471/mac' },
		{
			name: 'Firefox',
			href: 'https://support.mozilla.org/kb/clear-cookies-and-site-data-firefox'
		},
		{
			name: 'Microsoft Edge',
			href: 'https://support.microsoft.com/microsoft-edge/delete-cookies-in-microsoft-edge-63947406-40ac-c3b8-57b9-2a946a29ae09'
		}
	];
</script>

<SEO title={PAGE_SEO.cookie.title} description={PAGE_SEO.cookie.description} />

<main class="container mx-auto px-4 py-8">
	<article class="mx-auto max-w-4xl">
		<h1 class="mb-2 text-4xl font-bold">Cookie Policy</h1>
		<p class="mb-4 text-sm italic">Updated: 16-Dec-2026</p>

		<h2 class="mt-4 mb-4 text-xl font-bold">What are Cookies?</h2>
		<p>
			Cookies are small text files a website stores in your browser. Sites use them to keep you
			signed in, to protect forms from forged requests, and, in the case of advertisers, to choose
			and measure ads.
		</p>

		<h2 class="mt-4 mb-4 text-xl font-bold">Cookies We Set</h2>
		<p>
			Mr. Mythical sets only the cookies it needs to work. None of them is used for ads or to follow
			you around the web. The sign-in cookies' names start with <code>__Secure-</code> or
			<code>__Host-</code>, which tells the browser to accept them only from a secure connection to
			this site, so no other site or insecure page can set or replace them.
		</p>
		<ul class="mt-2 ml-6 list-disc space-y-2">
			<li>
				<strong>Sign-in protection</strong> (<code>__Host-authjs.csrf-token</code> and
				<code>__Secure-authjs.callback-url</code>): set by our sign-in system on your first visit,
				whether or not you sign in. One holds a random token that stops other sites from submitting
				the sign-in form for you, the other the page to come back to after signing in. They last
				until you close your browser.
			</li>
			<li>
				<strong>Sign-in session</strong> (<code>__Secure-authjs.session-token</code>): set when you
				sign in with Battle.net, so you stay signed in. It lasts 30 days from your last visit and is
				deleted when you sign out.
			</li>
			<li>
				<strong>Battle.net sign-in checks</strong> (<code>__Secure-authjs.pkce.code_verifier</code>,
				<code>__Secure-authjs.state</code>
				and <code>__Secure-authjs.nonce</code>): set while you sign in, so the answer from
				Battle.net can be checked. They are removed once the sign-in finishes; if it is never
				finished, they expire after 15 minutes.
			</li>
			<li>
				<strong>Patreon connection check</strong> (<code>patreon_oauth_state</code>): set while you
				connect Patreon on the Support page, for the same reason. It is removed when Patreon sends
				you back, or after 10 minutes.
			</li>
		</ul>
		<p class="mt-4">
			The site also keeps a few things in your browser's local storage, which is never sent to us on
			its own: your light or dark theme choice, a copy of raid chart data for up to a day and of
			public log search results for ten minutes, so boss charts and log searches load faster, the
			crest counts and addon export you enter on a character page, and, while you are signed in and
			our server cannot be reached, a copy of your recent characters and reports.
		</p>
		<p class="mt-4">
			The anonymous daily usage totals described in our
			<a class="text-link font-semibold" href={resolve('/privacy')}>Privacy Policy</a> use no cookie.
		</p>

		<h2 class="mt-4 mb-4 text-xl font-bold">Advertising Cookies</h2>
		<p>
			Unless you are a supporter, pages show ads from Google AdSense. Google and its partners may
			set their own cookies to serve relevant ads, measure ad performance, and prevent fraud. We do
			not control these cookies and cannot read them. Supporters get no ads, and the AdSense script
			is not loaded for them.
		</p>

		<h2 class="mt-4 mb-4 text-xl font-bold">Managing Cookies</h2>
		<p>
			You can turn off personalised ads on
			<a
				class="text-link font-semibold"
				href="https://adssettings.google.com"
				target="_blank"
				rel="noopener noreferrer"
			>
				Google's Ad Settings page
			</a>
			or with the
			<a
				class="text-link font-semibold"
				href="https://optout.networkadvertising.org"
				target="_blank"
				rel="noopener noreferrer"
			>
				Network Advertising Initiative opt-out
			</a>.
		</p>
		<p class="mt-4">
			You can also block or delete cookies in your browser's settings. Blocking our own cookies
			stops sign-in from working; the rest of the site still works without them. These pages explain
			how in each major browser:
		</p>
		<ul class="mt-2 ml-6 list-disc">
			{#each BROWSER_HELP as browser (browser.name)}
				<li>
					<a
						class="text-link font-semibold"
						href={browser.href}
						target="_blank"
						rel="noopener noreferrer"
					>
						{browser.name}
					</a>
				</li>
			{/each}
		</ul>

		<h2 class="mt-4 mb-4 text-xl font-bold">Third-Party Policies</h2>
		<ul class="ml-6 list-disc">
			<li>
				<a
					class="text-link font-semibold"
					href="https://policies.google.com/technologies/ads"
					target="_blank"
					rel="noopener noreferrer"
				>
					Google Advertising Privacy Policy
				</a>
			</li>
		</ul>

		<h2 class="mt-4 mb-4 text-xl font-bold">Cookie Policy Contact</h2>
		<p>
			If you have questions about our cookie policy, contact us at
			<a class="text-link font-semibold" href="mailto:mythical@mrmythical.com">
				mythical@mrmythical.com
			</a>.
		</p>
	</article>
</main>

<Footer />
