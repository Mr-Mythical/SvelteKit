<script lang="ts">
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { onMount } from 'svelte';
	import SEO from '../../components/seo.svelte';
	import Footer from '../../components/layout/footer.svelte';
	import RealmCombobox from '../../components/combobox/realmCombobox.svelte';
	import { realmsForRegion, type Region } from '$lib/types/realms';
	import { myWowCharacters } from '$lib/data/myWowCharacters';
	import { classColorVar } from '$lib/ui/classColors';
	import { characterPath } from '$lib/calculations/characterProfile';
	import { PAGE_SEO } from '$lib/data/seoCopy';
	import { TOP_CHARACTERS_PATH } from '$lib/directory';
	import { MAX_CHARACTER_LEVEL } from '$lib/data/season';

	let region = $state<Region>('us');
	let realm = $state('');
	let name = $state('');
	let error = $state('');

	const signedIn = $derived(!!page.data.session?.user);
	const roster = $derived(
		$myWowCharacters.characters.filter((c) => c.level >= MAX_CHARACTER_LEVEL).slice(0, 12)
	);

	function open(e: SubmitEvent) {
		e.preventDefault();
		if (!realm || !name.trim()) {
			error = 'Pick a realm and enter a character name.';
			return;
		}
		error = '';
		void goto(characterPath(region, realm, name));
	}

	onMount(() => {
		if (signedIn) void myWowCharacters.init();
	});
</script>

<SEO title={PAGE_SEO.character.title} description={PAGE_SEO.character.description} />

<main class="container mx-auto px-4 py-8">
	<header class="page-header">
		<p class="page-eyebrow">Character lookup</p>
		<h1 class="page-title">What should this character do next?</h1>
		<p class="page-lede">
			Mythic+ score, the next keys to run, the biggest gear upgrade to farm, and missing enchants or
			gems, on one page you can share.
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
			<span class="field-label">Character</span>
			<input
				class="control"
				type="text"
				placeholder="Character name"
				maxlength="12"
				autocomplete="off"
				bind:value={name}
			/>
		</label>
		<button type="submit" class="btn-primary">Open character page</button>
	</form>
	{#if error}
		<p class="error" role="alert">{error}</p>
	{/if}

	{#if roster.length > 0}
		<section class="roster" aria-label="Your characters">
			<h2 class="field-label">Your characters</h2>
			<ul class="roster-list">
				{#each roster as c (c.region + c.realm + c.characterName)}
					<li>
						<a class="chip" href={characterPath(c.region, c.realm, c.characterName)}>
							<span
								class="class-dot"
								style={`background: ${classColorVar(c.className, 'currentColor')};`}
								aria-hidden="true"
							></span>
							{c.characterName}
						</a>
					</li>
				{/each}
			</ul>
		</section>
	{/if}

	<p class="browse">
		No name in mind? <a href={TOP_CHARACTERS_PATH}>Browse the top Mythic+ characters</a>, highest
		score first.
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

	.class-dot {
		width: 8px;
		height: 8px;
		margin-right: 6px;
		border-radius: 999px;
		box-shadow: 0 0 0 1px hsl(var(--border));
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
