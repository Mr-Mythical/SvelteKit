<script lang="ts">
	import { goto } from '$app/navigation';
	import SEO from '../../components/seo.svelte';
	import Footer from '../../components/layout/footer.svelte';
	import RealmCombobox from '../../components/combobox/realmCombobox.svelte';
	import { realmsForRegion, type Region } from '$lib/types/realms';
	import { guildKeyFrom, guildPath } from '$lib/calculations/guildView';
	import { PAGE_SEO } from '$lib/data/seoCopy';
	import { ALL_GUILDS_PATH } from '$lib/directory';

	let { data } = $props();

	let region = $state<Region>('us');
	let realm = $state('');
	let name = $state('');
	let error = $state('');

	function open(e: SubmitEvent) {
		e.preventDefault();
		if (!realm || !name.trim()) {
			error = 'Pick a realm and enter a guild name.';
			return;
		}
		const key = guildKeyFrom(region, realm, name);
		if (!key) {
			error = 'That does not look like a guild name.';
			return;
		}
		error = '';
		void goto(guildPath(key));
	}
</script>

<SEO title={PAGE_SEO.guild.title} description={PAGE_SEO.guild.description} />

<main class="container mx-auto px-4 py-8">
	<header class="page-header">
		<p class="page-eyebrow">Guild lookup</p>
		<h1 class="page-title">Who in your guild pushed most this week?</h1>
		<p class="page-lede">
			A Mythic+ leaderboard for every max-level member and this week's biggest gains, on one page
			you can share.
		</p>
	</header>

	<form class="lookup" onsubmit={open}>
		<label class="field">
			<span class="field-label">Region</span>
			<select
				class="control"
				bind:value={region}
				onchange={() => {
					realm = '';
				}}
			>
				<option value="us">US</option>
				<option value="eu">EU</option>
				<option value="kr">KR</option>
				<option value="tw">TW</option>
			</select>
		</label>
		<div class="field field--grow">
			<label class="field-label" for="lookup-realm">Realm</label>
			<RealmCombobox
				options={realmsForRegion(region)}
				selectedValue={realm}
				triggerId="lookup-realm"
				onSelect={(value) => {
					realm = value;
				}}
			/>
		</div>
		<label class="field field--grow">
			<span class="field-label">Guild</span>
			<input
				class="control"
				type="text"
				placeholder="Guild name"
				maxlength="40"
				autocomplete="off"
				bind:value={name}
			/>
		</label>
		<button type="submit" class="btn-primary">Open guild</button>
	</form>
	{#if error}
		<p class="error" role="alert">{error}</p>
	{/if}

	{#if data.myGuilds.length > 0}
		<section class="roster" aria-label="Your guilds">
			<h2 class="field-label">Your guilds</h2>
			<ul class="roster-list">
				{#each data.myGuilds as g (g.href)}
					<li>
						<a class="chip" href={g.href}>
							{g.name}
							<span class="chip-meta">{g.region.toUpperCase()} · {g.realmName}</span>
						</a>
					</li>
				{/each}
			</ul>
		</section>
	{/if}

	<p class="note">
		The first visit loads the roster from Battle.net and then each member's score, a few at a time,
		so a large guild takes a minute to fill in. Weekly gains count from the weekly reset, using the
		time Battle.net records for each key. A member who had already improved a best key that week
		before they were first checked here counts from that first check, so a guild looked up mid-week
		can show small gains until the next reset.
	</p>

	<p class="browse">
		No guild in mind? <a href={ALL_GUILDS_PATH}>Browse guild leaderboards</a>, most recently viewed
		first.
	</p>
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

	.page-eyebrow,
	.field-label {
		font-family: var(--font-body);
		font-size: 0.75rem;
		font-weight: 500;
		letter-spacing: 0.1em;
		text-transform: uppercase;
		color: hsl(var(--muted-foreground));
		margin: 0;
	}

	.page-eyebrow {
		color: hsl(var(--link));
	}

	.page-title {
		font-family: var(--font-heading);
		font-size: clamp(1.75rem, 4vw, 2.5rem);
		font-weight: 700;
		line-height: 1.08;
		letter-spacing: -0.02em;
		margin: 0;
	}

	.page-lede {
		font-size: 0.9375rem;
		line-height: 1.45;
		color: hsl(var(--muted-foreground));
		margin: 0;
	}

	.lookup {
		display: flex;
		align-items: flex-end;
		gap: 12px;
		flex-wrap: wrap;
		max-width: 880px;
	}

	.field {
		display: flex;
		flex-direction: column;
		gap: 6px;
	}

	.field--grow {
		flex: 1 1 200px;
	}

	.control {
		min-height: 44px;
		padding: 8px 12px;
		border: 1px solid hsl(var(--border));
		border-radius: 6px;
		background: hsl(var(--background));
		color: hsl(var(--foreground));
		font-size: 0.9375rem;
	}

	.btn-primary {
		min-height: 44px;
		padding: 10px 16px;
		border: none;
		border-radius: 6px;
		background: hsl(var(--primary));
		color: hsl(var(--primary-foreground));
		font-size: 0.875rem;
		font-weight: 500;
		cursor: pointer;
	}

	.btn-primary:hover {
		background: hsl(var(--primary) / 0.9);
	}

	.control:focus-visible,
	.btn-primary:focus-visible,
	.chip:focus-visible {
		outline: 2px solid hsl(var(--ring));
		outline-offset: 2px;
	}

	.browse {
		margin: 28px 0 0;
		font-size: 0.9375rem;
		color: hsl(var(--muted-foreground));
	}

	.browse a {
		color: hsl(var(--foreground));
		font-weight: 600;
	}

	.error {
		margin: 10px 0 0;
		font-size: 0.875rem;
		color: hsl(var(--destructive));
	}

	.roster {
		margin-top: 28px;
	}

	.roster-list {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
		list-style: none;
		margin: 10px 0 0;
		padding: 0;
	}

	.chip {
		display: inline-flex;
		align-items: center;
		min-height: 36px;
		padding: 6px 12px;
		border: 1px solid hsl(var(--border));
		border-radius: 999px;
		font-size: 0.875rem;
		font-weight: 600;
		text-decoration: none;
	}

	.chip-meta {
		margin-left: 8px;
		font-weight: 400;
		color: hsl(var(--muted-foreground));
	}

	.note {
		margin: 28px 0 0;
		max-width: 68ch;
		font-size: 0.875rem;
		line-height: 1.5;
		color: hsl(var(--muted-foreground));
	}

	.chip:hover {
		border-color: hsl(var(--foreground));
	}

	@media (max-width: 560px) {
		.lookup > * {
			flex-basis: 100%;
		}
	}
</style>
