<script lang="ts">
	import { resolve } from '$app/paths';
	import SEO from '../../components/seo.svelte';
	import Footer from '../../components/layout/footer.svelte';
	import { ADDONS, DISCORD_URL, FLAGSHIP_ADDON, PATREON_URL } from '$lib/data/addons';
	import { PAGE_SEO } from '$lib/data/seoCopy';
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

	// Names and links come from the site navigation, so this list calls each
	// tool what the header and footer call it.
	const WEB_TOOLS = [
		{
			link: SCORE_CALCULATOR,
			text: 'Set a target rating and see which keystones get you there. You can import characters and share plans with a link. Affix bonuses at +5, +7, +10 and +12 are built in.'
		},
		{
			link: TEAM_PLANNER,
			text: 'Add up to five characters and see which dungeons give your group the most score at a key level. Share the plan by link.'
		},
		{
			link: THIS_WEEK,
			text: "This week's affixes, reset times for every region, the season title cutoff with its trend, and the highest keys timed this week."
		},
		{
			link: GRADIENT_GRINDER,
			text: "All your alts' Mythic+ scores as one colour gradient, with the push that adds the most."
		},
		{
			link: CHARACTER_LOOKUP,
			text: "Any character's Mythic+ score, runs and ranks, the next keys to run, and the biggest gear upgrade to farm."
		},
		{
			link: GUILD_LOOKUP,
			text: "A guild's Mythic+ leaderboard for every max-level member, with best timed keys and this week's biggest gains."
		},
		{
			link: GEARING,
			text: 'Load equipped gear from Battle.net, then rank Midnight Season 2 dungeon and raid loot by what to farm first. Typical farm scans finish immediately.'
		},
		{
			link: LOG_VISUALIZER,
			text: 'Paste a Warcraft Logs report to see damage and healing per second on one timeline, with ability overlays. You can also browse public logs when you want comps and pull lengths for a boss.'
		},
		{
			link: BOSS_GUIDES,
			text: 'Quick boss guides, plus averaged damage taken and death hotspots from public Heroic and Mythic kills, so you can see the spikes that tend to wipe pulls.'
		}
	];
</script>

<SEO title={PAGE_SEO.about.title} description={PAGE_SEO.about.description} />

<main class="container mx-auto px-4 py-8">
	<article class="mx-auto max-w-4xl">
		<h1 class="mb-6 text-4xl font-bold">About Mr. Mythical</h1>

		<p class="mb-6">
			Mr. Mythical helps you get useful answers out of Warcraft Logs and Mythic+ score math between
			runs. If you need a score plan, a clearer look at a pull, or a sense of how hard a boss hits,
			this is built for that. The website tools and the in-game addons are meant to show the numbers
			that actually change what you do next.
		</p>

		<h2 class="mt-8 mb-4 text-2xl font-bold">Web tools</h2>
		<ul class="mb-6 ml-6 list-disc space-y-2">
			{#each WEB_TOOLS as tool (tool.link.href)}
				<li>
					<a class="text-link font-semibold" href={tool.link.href}>{tool.link.label}</a>:
					{tool.text}
				</li>
			{/each}
		</ul>

		<h2 class="mt-8 mb-4 text-2xl font-bold">In-game addons</h2>
		<p class="mb-4">
			There is also an addon suite for World of Warcraft. Start with
			<a class="text-link font-semibold" href={resolve('/addons/[id]', { id: FLAGSHIP_ADDON.id })}>
				{FLAGSHIP_ADDON.name}
			</a>, then pick up the others if you need them, or browse the full
			<a class="text-link font-semibold" href={resolve('/addons')}>addons page</a>:
		</p>
		<ul class="mb-6 ml-6 list-disc space-y-2">
			{#each ADDONS as addon (addon.id)}
				<li>
					<a class="text-link font-semibold" href={resolve('/addons/[id]', { id: addon.id })}>
						{addon.name}
					</a>:
					{addon.tagline}
					<!-- Each store link that exists; GitHub when the addon is not on a store yet. -->
					{#if addon.links.curseforge}
						<a
							class="text-link font-semibold"
							href={addon.links.curseforge}
							target="_blank"
							rel="noopener noreferrer"
						>
							CurseForge
						</a>
					{/if}
					{#if addon.links.curseforge && addon.links.wago}
						·
					{/if}
					{#if addon.links.wago}
						<a
							class="text-link font-semibold"
							href={addon.links.wago}
							target="_blank"
							rel="noopener noreferrer"
						>
							Wago
						</a>
					{/if}
					{#if !addon.links.curseforge && !addon.links.wago}
						{#if addon.links.github}
							<a
								class="text-link font-semibold"
								href={addon.links.github}
								target="_blank"
								rel="noopener noreferrer"
							>
								GitHub
							</a>
						{:else}
							(coming soon)
						{/if}
					{/if}
				</li>
			{/each}
		</ul>

		<h2 class="mt-8 mb-4 text-2xl font-bold">Why it exists</h2>
		<p class="mb-6">
			Jumping between half a dozen sites between keys gets old fast. Mr. Mythical started as one
			player's attempt to put score planning, log reading, and boss timing in one place that stays
			accurate and quick to use. It is still shaped by feedback from people who play with it.
		</p>

		<h2 class="mt-8 mb-4 text-2xl font-bold">How it is built</h2>
		<ul class="mb-6 ml-6 list-disc space-y-2">
			<li>
				<strong>Accuracy:</strong> Score math and encounter data are checked against what happens in-game
			</li>
			<li>
				<strong>Speed:</strong> You should get an answer right away, without a long tutorial first
			</li>
			<li>
				<strong>Clarity:</strong> Keep the numbers that change a decision, and cut the rest
			</li>
		</ul>

		<h2 class="mt-8 mb-4 text-2xl font-bold">Community and open source</h2>
		<p class="mb-6">
			Join the
			<a
				class="text-link font-semibold"
				href={DISCORD_URL}
				target="_blank"
				rel="noopener noreferrer"
			>
				Discord
			</a>
			for feedback, bug reports, and addon talk, or contribute on
			<a
				class="text-link font-semibold"
				href="https://github.com/Mr-Mythical/SvelteKit"
				target="_blank"
				rel="noopener noreferrer"
			>
				GitHub
			</a>. Code, issues, and suggestions are welcome.
		</p>

		<h2 class="mt-8 mb-4 text-2xl font-bold">Support</h2>
		<p class="mb-6">
			The site and addons stay free. If they help your keys or your raid, you can support
			development on
			<a
				class="text-link font-semibold"
				href={PATREON_URL}
				target="_blank"
				rel="noopener noreferrer"
			>
				Patreon
			</a>.
		</p>

		<h2 class="mt-8 mb-4 text-2xl font-bold">Privacy</h2>
		<p class="mb-6">
			To see which tools get used, the site keeps anonymous daily totals of page views, of clicks on
			some buttons and links, and of events such as sign-ins. They hold no cookie, IP address or
			visitor ID. Page views and clicks from a browser that sends Do Not Track or Global Privacy
			Control are not counted. Ads come from Google AdSense, which uses cookies; supporters see no
			ads. Visitors who are not supporters also see a RestedXP affiliate banner: we may earn a
			commission on purchases made through it, and the link opens shop.restedxp.com in a new tab
			without a referrer. What is stored when you sign in, and the rest, is in the
			<a class="text-link font-semibold" href={resolve('/privacy')}>Privacy Policy</a> and the
			<a class="text-link font-semibold" href={resolve('/cookie')}>Cookie Policy</a>.
		</p>

		<h2 class="mt-8 mb-4 text-2xl font-bold">Get in touch</h2>
		<p class="mb-6">
			Got an idea, some feedback, or a bug? Join the
			<a
				class="text-link font-semibold"
				href={DISCORD_URL}
				target="_blank"
				rel="noopener noreferrer"
			>
				Discord
			</a>
			or email
			<a class="text-link font-semibold" href="mailto:mythical@mrmythical.com">
				mythical@mrmythical.com
			</a>.
		</p>
	</article>
</main>

<Footer />
