<script lang="ts">
	import { recentCharacters, type RecentCharacter } from '$lib/stores/recentCharacters';
	import { onMount, onDestroy } from 'svelte';
	import { page } from '$app/state';
	import { signIn } from '@auth/sveltekit/client';
	import {
		usRealmOptions,
		euRealmOptions,
		krRealmOptions,
		twRealmOptions
	} from '$lib/types/realms';
	import { Card } from '$lib/components/ui/card';
	import { Button } from '$lib/components/ui/button';
	import Loader2 from '@lucide/svelte/icons/loader-2';
	import LogIn from '@lucide/svelte/icons/log-in';
	import RefreshCw from '@lucide/svelte/icons/refresh-cw';
	import { toast } from 'svelte-sonner';
	import { myWowCharacters, type MyWowCharacter } from '$lib/data/myWowCharacters';
	import { classColorVar } from '$lib/ui/classColors';
	import ScoreColor from '../scoreColor.svelte';
	import { track } from '$lib/analytics/client';

	let characters: RecentCharacter[] = $state([]);
	let isLoading = $state(true);
	let bnetCharacters: MyWowCharacter[] = $state([]);
	let bnetLoading = $state(false);
	let bnetLoaded = $state(false);
	let bnetHasAccount = $state(false);
	let bnetHasScope = $state(false);
	let isSigningIn = $state(false);

	// Minimum level for Battle.net characters to show
	const MIN_BNET_LEVEL = 90;

	// Helper to create a unique key for a character
	function characterKey(region: string, realm: string, name: string): string {
		return `${region.toLowerCase()}-${realm.toLowerCase()}-${name.toLowerCase()}`;
	}

	function getCharacterNameColor(className?: string | null): string {
		return classColorVar(className, 'inherit');
	}

	function getBattleNetCharacterClassName(character: MyWowCharacter): string | null {
		if (character.className) return character.className;

		const match = characters.find(
			(recent) =>
				characterKey(recent.region, recent.realm, recent.characterName) ===
				characterKey(character.region, character.realm, character.characterName)
		);

		return match?.className ?? null;
	}

	// Battle.net characters below the level floor are hidden.
	let visibleBnetCharacters = $derived(
		bnetCharacters
			.filter((character) => character.level >= MIN_BNET_LEVEL)
			.sort((a, b) => b.level - a.level)
	);

	// A recent that matches any Battle.net character is hidden: one at the
	// level floor already shows in the Battle.net list, and one below it is
	// hidden there on purpose, so it stays hidden here too.
	let visibleRecentCharacters = $derived.by(() => {
		const bnetKeys = new Set(
			bnetCharacters.map((character) =>
				characterKey(character.region, character.realm, character.characterName)
			)
		);
		return characters.filter(
			(character) =>
				!bnetKeys.has(characterKey(character.region, character.realm, character.characterName))
		);
	});

	function visibleBnetKeys(): Set<string> {
		return new Set(
			visibleBnetCharacters.map((character) =>
				characterKey(character.region, character.realm, character.characterName)
			)
		);
	}

	// Handler to load a Battle.net character as a recent
	function loadFromBnet(character: MyWowCharacter) {
		loadCharacter({
			characterName: character.characterName,
			realm: character.realm,
			region: character.region,
			className: character.className
		});
	}

	const unsubscribe = recentCharacters.subscribe((value) => {
		characters = value;
	});

	const unsubscribeLoading = recentCharacters.loading.subscribe((value) => {
		isLoading = value;
	});

	const unsubscribeBnet = myWowCharacters.subscribe((state) => {
		bnetCharacters = state.characters;
		bnetLoaded = state.loaded;
		bnetHasAccount = state.hasAccount;
		bnetHasScope = state.hasScope;
	});

	const unsubscribeBnetLoading = myWowCharacters.loading.subscribe((value) => {
		bnetLoading = value;
	});

	let session = $derived(page.data.session);

	onMount(async () => {
		// Load Battle.net characters first to ensure deduplication is correct on first render
		await myWowCharacters.init();
		await recentCharacters.init();
	});

	onDestroy(() => {
		unsubscribe();
		unsubscribeLoading();
		unsubscribeBnet();
		unsubscribeBnetLoading();
	});

	async function syncBnet() {
		const beforeVisibleRecentKeys = new Set(
			visibleRecentCharacters.map((character) =>
				characterKey(character.region, character.realm, character.characterName)
			)
		);
		try {
			await myWowCharacters.refresh();
		} catch (error) {
			// refresh() rejects with a message fit for a toast when the roster
			// could not be refreshed; anything else gets the generic one.
			const message =
				error instanceof Error && error.name === 'RosterRefreshError'
					? error.message
					: 'Failed to refresh Battle.net roster.';
			console.error('recentCharacters: bnet sync failed', error);
			toast.error(message);
			return;
		}

		// $derived values recompute when read, so these see the new roster.
		const afterVisibleRecentKeys = new Set(
			visibleRecentCharacters.map((character) =>
				characterKey(character.region, character.realm, character.characterName)
			)
		);
		const afterBnetKeys = visibleBnetKeys();

		let movedToBnetCount = 0;
		for (const key of beforeVisibleRecentKeys) {
			if (!afterVisibleRecentKeys.has(key) && afterBnetKeys.has(key)) {
				movedToBnetCount += 1;
			}
		}

		if (movedToBnetCount > 0) {
			const noun = movedToBnetCount === 1 ? 'character' : 'characters';
			toast.success(
				`Battle.net roster refreshed. ${movedToBnetCount} recent ${noun} moved to Battle.net characters.`
			);
			return;
		}

		toast.success('Battle.net roster refreshed.');
	}

	async function loginWithBattleNet() {
		track('sign_in_click', 'quick_import');
		isSigningIn = true;
		try {
			await signIn('battlenet');
		} catch (error) {
			console.error('recentCharacters: sign-in failed', error);
			toast.error('Failed to start Battle.net sign-in.');
			isSigningIn = false;
		}
	}

	function getRealmLabel(region: string, realmValue: string): string {
		const realmOptions =
			region === 'us'
				? usRealmOptions
				: region === 'eu'
					? euRealmOptions
					: region === 'kr'
						? krRealmOptions
						: twRealmOptions;

		const realm = realmOptions.find((r) => r.value === realmValue);
		return realm ? realm.label : realmValue;
	}

	interface Props {
		loadCharacter: (character: RecentCharacter) => void;
	}

	let { loadCharacter }: Props = $props();
</script>

{#if !session || (session && bnetHasAccount) || visibleRecentCharacters.length > 0}
	<Card class="recent-characters space-y-4 p-4">
		{#if !session}
			<section class="space-y-3">
				<h3 class="text-lg font-semibold">Quick import with Battle.net</h3>
				<p class="text-muted-foreground text-sm">
					Sign in to quickly access your own characters and import without typing each one.
				</p>
				<Button
					variant="default"
					onclick={loginWithBattleNet}
					disabled={isSigningIn}
					class="w-full sm:w-auto"
				>
					{#if isSigningIn}
						<Loader2 class="mr-2 h-4 w-4 animate-spin" />
						Redirecting to Battle.net…
					{:else}
						<LogIn class="mr-2 h-4 w-4" />
						Quick import with Battle.net
					{/if}
				</Button>
			</section>
		{/if}

		{#if session && bnetHasAccount}
			<section class="space-y-2">
				<header class="flex items-center justify-between">
					<h3 class="text-lg font-semibold">Battle.net characters</h3>
					<Button
						variant="ghost"
						size="icon"
						class="h-7 w-7"
						title="Sync from Battle.net"
						onclick={syncBnet}
						disabled={bnetLoading}
					>
						<RefreshCw class={bnetLoading ? 'h-4 w-4 animate-spin' : 'h-4 w-4'} />
						<span class="sr-only">Sync from Battle.net</span>
					</Button>
				</header>
				{#if bnetLoading && !bnetLoaded}
					<div class="py-4 text-center">
						<Loader2 class="text-muted-foreground mx-auto h-6 w-6 animate-spin" />
						<p class="text-muted-foreground mt-2 text-sm">Loading Battle.net characters…</p>
					</div>
				{:else if !bnetHasScope}
					<p class="text-muted-foreground text-sm">
						Re-link Battle.net with the WoW profile scope to see your characters here.
					</p>
				{:else if visibleBnetCharacters.length === 0}
					<p class="text-muted-foreground text-sm">
						No Battle.net characters are synced yet. Use the sync button to refresh your roster.
					</p>
				{:else}
					<div class="space-y-2">
						{#each visibleBnetCharacters as char (characterKey(char.region, char.realm, char.characterName))}
							<div class="animate-in fade-in-0 slide-in-from-top-2 duration-300">
								<Button
									variant="outline"
									class="w-full justify-between text-left"
									onclick={() => loadFromBnet(char)}
								>
									<div class="min-w-0">
										<span
											class="font-medium"
											style={`color: ${getCharacterNameColor(getBattleNetCharacterClassName(char))};`}
										>
											{char.characterName.charAt(0).toUpperCase() + char.characterName.slice(1)}
										</span>
										<span class="text-muted-foreground">
											- {char.realmName || getRealmLabel(char.region, char.realm)}
										</span>
									</div>
									{#if typeof char.score === 'number'}
										<span class="shrink-0 text-sm font-semibold">
											<ScoreColor score={char.score}>{char.score.toFixed(1)}</ScoreColor>
										</span>
									{:else}
										<span class="text-muted-foreground shrink-0 text-sm">-</span>
									{/if}
								</Button>
							</div>
						{/each}
					</div>
				{/if}
			</section>
		{/if}
		{#if visibleRecentCharacters.length > 0}
			<section class="space-y-2">
				<header class="flex items-center justify-between">
					<h3 class="text-lg font-semibold">Recent imports</h3>
				</header>
				<div class="space-y-2">
					{#each visibleRecentCharacters as char (char.characterName + char.realm + char.region)}
						<div class="animate-in fade-in-0 slide-in-from-top-2 duration-300">
							<Button
								variant="outline"
								class="w-full justify-between text-left"
								onclick={() => loadCharacter(char)}
							>
								<div>
									<span
										class="font-medium"
										style={`color: ${getCharacterNameColor(char.className)};`}
									>
										{char.characterName.charAt(0).toUpperCase() + char.characterName.slice(1)}
									</span>
									<span class="text-muted-foreground">
										- {getRealmLabel(char.region, char.realm)}</span
									>
								</div>
							</Button>
						</div>
					{/each}
				</div>
			</section>
		{/if}
	</Card>
{/if}
