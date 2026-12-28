<script lang="ts">
	import { enhance } from '$app/forms';
	import SEO from '../../../../../components/seo.svelte';
	import Footer from '../../../../../components/layout/footer.svelte';
	import ScoreColor from '../../../../../components/scoreColor.svelte';
	import { classColorVar } from '$lib/ui/classColors';
	import { characterGradientSeo, characterSeoTitle } from '$lib/data/seoCopy';
	import { characterPath, gradientSharePath } from '$lib/calculations/characterProfile';
	import { shortHash } from '$lib/calculations/shortHash';
	import { memberKey } from '$lib/calculations/teamPlan';
	import { SITE_ORIGIN } from '$lib/seo';
	import CharacterView from './CharacterView.svelte';

	let { data, form } = $props();

	let loading = $state(false);
	/** Set when the request to load the page got no answer at all; empty otherwise. */
	let unreachable = $state('');
</script>

{#if data.pending}
	{@const character = data.pending}
	<!-- Only crawlers see this: a character with no stored profile, which a
	     crawler may not have fetched. Kept out of search results. -->
	{@const path = characterPath(character.key.region, character.key.realm, character.key.name)}
	{#if character.gradientScores}
		<!-- A gradient link: its preview shows the account's gradient. -->
		{@const seo = characterGradientSeo({
			name: character.displayName,
			realm: character.realmName,
			region: character.key.region,
			characters: character.gradientScores.length
		})}
		<SEO
			title={seo.title}
			description={seo.description}
			image={`${SITE_ORIGIN}${path}/gradient.png?v=${shortHash(character.gradientScores.join(','))}`}
			imageSize={{ width: 1200, height: 630 }}
			shareUrl={`${SITE_ORIGIN}${gradientSharePath(path)}`}
			robots="noindex"
		/>
	{:else}
		<SEO
			title={characterSeoTitle(
				character.displayName,
				character.realmName,
				character.key.region.toUpperCase()
			)}
			description={`Mythic+ profile of ${character.displayName}.`}
			robots="noindex"
		/>
	{/if}
	<main class="container mx-auto px-4 py-8">
		<p class="eyebrow">{character.key.region.toUpperCase()} · {character.realmName}</p>
		<h1 class="name" style={`color: ${classColorVar(character.className, 'inherit')};`}>
			{character.displayName}
		</h1>
		<p class="meta">
			{[character.specName, character.className].filter(Boolean).join(' ') || 'Unknown spec'}
			{#if character.level}· level {character.level}{/if}
			{#if character.score}
				· <ScoreColor score={character.score}>
					<span class="tabular">{Math.round(character.score).toLocaleString('en-US')}</span>
				</ScoreColor> Mythic+ score
			{/if}
		</p>
		<p class="note">This character's full page has not been loaded yet.</p>
		<form
			method="POST"
			action="?/refresh"
			use:enhance={() => {
				loading = true;
				unreachable = '';
				return async ({ result, update }) => {
					// No answer (offline, or the server failed): say so here rather
					// than swap the page for the error page.
					if (result.type === 'error') {
						loading = false;
						unreachable = 'Could not load the page. Try again in a minute.';
						return;
					}
					await update({ navigate: false });
					loading = false;
				};
			}}
		>
			<button class="load" type="submit" disabled={loading}>
				{loading ? 'Loading…' : 'Load the full page'}
			</button>
		</form>
		{#if unreachable}
			<p class="error" role="alert">{unreachable}</p>
		{:else if form && 'message' in form && form.message}
			<p class="error" role="alert">{form.message}</p>
		{/if}
	</main>
	<Footer />
{:else}
	<!-- A new view for each character: moving between characters (alts, played
	     with) must not carry one character's gear picks, goal box or planner
	     inputs over to the next. A refresh of the same character keeps it. -->
	{#key memberKey(data.profile.key)}
		<CharacterView {data} />
	{/key}
{/if}

<style>
	.eyebrow {
		font-family: var(--font-body);
		font-size: 0.75rem;
		font-weight: 600;
		letter-spacing: 0.06em;
		text-transform: uppercase;
		color: hsl(var(--link));
		margin: 0 0 6px;
	}

	.name {
		font-family: var(--font-heading);
		font-size: clamp(2rem, 5vw, 3rem);
		font-weight: 700;
		line-height: 1.05;
		letter-spacing: -0.02em;
		margin: 0 0 8px;
	}

	.meta {
		margin: 0;
		font-size: 0.9375rem;
		color: hsl(var(--muted-foreground));
	}

	.note {
		margin: 24px 0 12px;
	}

	.load {
		padding: 8px 16px;
		border-radius: 6px;
		border: 1px solid hsl(var(--border));
		background: hsl(var(--secondary));
		font-weight: 600;
	}

	.error {
		margin-top: 8px;
		color: hsl(var(--destructive));
	}

	.load:disabled {
		opacity: 0.6;
	}
</style>
