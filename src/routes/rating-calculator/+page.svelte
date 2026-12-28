<script lang="ts">
	import { untrack } from 'svelte';
	import KeystoneTable from '../../components/calculator/keystoneTable.svelte';
	import ScoreExplanation from '../../components/calculator/scoreExplanation.svelte';
	import ApiForm from '../../components/calculator/apiForm.svelte';
	import GoalTracker from '../../components/calculator/goalTracker.svelte';
	import type { SaveGoal } from '../../components/calculator/goalPrompt.svelte';
	import TeamPlanner from '../../components/calculator/teamPlanner.svelte';
	import SEO from '../../components/seo.svelte';
	import Footer from '../../components/layout/footer.svelte';
	import { Toaster } from 'svelte-sonner';
	import type { PageData } from './$types.js';
	import * as Accordion from '$lib/components/ui/accordion';
	import { PAGE_SEO } from '$lib/data/seoCopy';
	import { SITE_ORIGIN } from '$lib/seo';
	import { page } from '$app/state';
	import { parseScoreParam } from '$lib/calculations/calculatorState';

	interface Props {
		data: PageData;
	}

	let { data }: Props = $props();

	const defaultDescription = PAGE_SEO.calculator.description;
	const defaultKeywords =
		'mythic+ calculator, mythic rating calculator, mythic score calculator, mythic+ score calculator, mythic plus rating calculator, mythic+ rating calculator, mythic plus calculator, mythic planner, mythic dungeon planner, m+ calculator';

	const faqItems = [
		{
			question: 'How is Mythic+ score calculated?',
			answer:
				"Your Mythic+ score adds up your best run in each of the season's 8 dungeons. Each run scores by key level, plus a bonus for beating the timer. Higher keys and faster clears score more."
		},
		{
			question: 'What does a keystone upgrade do?',
			answer:
				'A keystone upgrade increases the level of a keystone run, making it harder but rewarding more score and higher ilvl loot. You earn upgrades by completing runs in time. The calculator shows you the exact levels needed to hit your score target.'
		},
		{
			question: 'Can I import my character into the calculator?',
			answer:
				'Yes. Click "Import character" in the calculator to load your World of Warcraft character. Your best runs fill the table, and you can then change them to see exactly which levels you need.'
		},
		{
			question: 'How do I share my calculator setup with friends?',
			answer:
				'Once you have set your keystones in the calculator, click "Copy share link", or copy the address from the address bar. Anyone who opens the link sees the same dungeons and keystone levels.'
		},
		{
			question: "What's the difference between rating and score?",
			answer:
				'Rating and score are often used interchangeably in Mythic+. Both refer to the numerical value earned from your keystone runs. Higher scores reflect better performance and higher keystone levels completed.'
		},
		{
			question: 'Does the calculator account for affix bonuses?',
			answer:
				'Yes. The calculator uses the exact WoW formula including base score increments for each keystone level and affix breakpoint bonuses at levels 5, 7, 10, and 12.'
		},
		{
			question: 'Can I use the API to query specific scores?',
			answer:
				'Yes. The calculator has a public API at /api/calculate-runs?score=XXXX that returns the keystone levels needed for a target score as JSON.'
		},
		{
			question: 'Can I generate a shareable link for a specific score?',
			answer:
				'Visit /rating-calculator?score=XXXX (replace XXXX with your target score) to see the keystones needed. The page plans the dungeons for you and puts the breakdown in the address, so you can share it with your guild.'
		}
	];

	// The load reads ?score= untracked, so it does not run again when an import
	// (a goto that drops ?score=) or a link changes the score. Its score title
	// is only used while the address still has the score it was built for;
	// otherwise the page falls back to the plain calculator title.
	const scoreSeo = $derived(
		data.seoScore !== null && parseScoreParam(page.url.searchParams.get('score')) === data.seoScore
			? data
			: null
	);

	const appSchema = $derived({
		'@context': 'https://schema.org',
		'@type': 'SoftwareApplication',
		name: 'Mythic+ Score Calculator',
		applicationCategory: 'Calculator',
		operatingSystem: 'Web',
		url: SITE_ORIGIN + '/rating-calculator',
		description: scoreSeo?.seoDescription ?? defaultDescription,
		offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' }
	});

	// Saved goals go above the calculator. The order is fixed when the page
	// opens: if it followed data.goals, a reload of the page data after the
	// first goal is saved (or the last removed) would unmount and rebuild both
	// components, losing the table and re-fetching every goal.
	const goalsFirst = untrack(() => data.goals.length > 0);
	// Shared by the tracker, which changes them, and the calculator, which
	// offers a goal for the character it loaded.
	let goals = $state(untrack(() => data.goals));
	let tracker = $state<GoalTracker>();
	const saveGoal: SaveGoal = async (character, target) =>
		(await tracker?.trackGoal(character, target, 'after_import')) ?? false;

	const faqSchema = {
		'@context': 'https://schema.org',
		'@type': 'FAQPage',
		mainEntity: faqItems.map((item) => ({
			'@type': 'Question',
			name: item.question,
			acceptedAnswer: { '@type': 'Answer', text: item.answer }
		}))
	};
</script>

<SEO
	title={scoreSeo?.seoTitle ?? PAGE_SEO.calculator.title}
	description={scoreSeo?.seoDescription ?? defaultDescription}
	image="https://mrmythical.com/Logo.png"
	keywords={scoreSeo?.seoKeywords ?? defaultKeywords}
	schemas={[appSchema, faqSchema]}
/>
<main class="container mx-auto px-4 py-8">
	<header class="page-header">
		<p class="page-eyebrow">Score calculator</p>
		<h1 class="page-title">Mythic+ score calculator.</h1>
		<p class="page-lede">
			Calculate the keystones to reach your target Mythic+ score, plan dungeon runs, and share your
			setup by URL. Playing as a group?
			<a class="page-link" href="#team">Plan keys for your team.</a>
		</p>
	</header>
	{#if goalsFirst}
		<GoalTracker bind:goals bind:this={tracker} />
		<KeystoneTable {goals} onSaveGoal={saveGoal} />
	{:else}
		<KeystoneTable {goals} onSaveGoal={saveGoal} />
		<GoalTracker bind:goals bind:this={tracker} />
	{/if}
	<TeamPlanner />
	<ScoreExplanation />
	<ApiForm data={data.form} />
	<section class="mt-12">
		<h2 class="mb-6 text-2xl font-bold">Frequently asked questions</h2>
		<Accordion.Root type="multiple" value={[]} class="w-full">
			{#each faqItems as item, i (i)}
				<Accordion.Item value={`faq-${i}`}>
					<Accordion.Trigger>{item.question}</Accordion.Trigger>
					<Accordion.Content>{item.answer}</Accordion.Content>
				</Accordion.Item>
			{/each}
		</Accordion.Root>
	</section>
	<Toaster richColors />
</main>
<Footer />

<style>
	.page-header {
		display: flex;
		flex-direction: column;
		gap: 6px;
		max-width: 72ch;
		padding-bottom: clamp(20px, 3vw, 32px);
	}

	.page-eyebrow {
		font-family: var(--font-body);
		font-size: 0.75rem;
		font-weight: 500;
		letter-spacing: 0.12em;
		text-transform: uppercase;
		color: hsl(var(--link));
		margin: 0;
	}

	.page-title {
		font-family: var(--font-heading);
		font-size: clamp(1.75rem, 4vw, 2.5rem);
		font-weight: 700;
		line-height: 1.08;
		letter-spacing: -0.02em;
		color: hsl(var(--foreground));
		margin: 0;
	}

	.page-link {
		color: hsl(var(--link));
		text-decoration: underline;
		text-underline-offset: 3px;
	}

	.page-lede {
		font-family: var(--font-body);
		font-size: 0.9375rem;
		line-height: 1.45;
		color: hsl(var(--muted-foreground));
		margin: 0;
	}
</style>
