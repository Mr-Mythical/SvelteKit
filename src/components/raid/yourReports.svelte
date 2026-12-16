<script lang="ts">
	import { onMount, onDestroy } from 'svelte';
	import { page } from '$app/state';
	import { signIn } from '@auth/sveltekit/client';
	import { Card } from '$lib/components/ui/card';
	import { Button } from '$lib/components/ui/button';
	import {
		recentReports,
		type RecentReport,
		type RecentReportsSource
	} from '$lib/stores/recentReports';
	import Loader2 from '@lucide/svelte/icons/loader-2';
	import RefreshCw from '@lucide/svelte/icons/refresh-cw';
	import { logClientError } from '$lib/clientLog';
	import { track } from '$lib/analytics/client';

	interface CharacterReport {
		code: string;
		title: string;
		timestamp: number;
		guild: { name: string } | null;
		/** Warcraft Logs does not always name an uploader. */
		owner?: { name?: string } | null;
		sourceCharacter: { name: string; realm: string; region: string };
	}

	interface GuildSummary {
		name: string;
		count: number;
	}

	interface Props {
		onSelectReport: (code: string) => void;
	}

	const MAX_PERSONAL_GUILD_REPORTS_SHOWN = 6;

	let { onSelectReport }: Props = $props();

	let session = $derived(page.data.session);

	let recent: RecentReport[] = $state([]);
	let recentLoading = $state(true);
	let recentSource: RecentReportsSource = $state(null);
	let characterReports: CharacterReport[] = $state([]);
	let guilds: GuildSummary[] = $state([]);
	let characterLoading = $state(true);
	let characterError = $state(false);
	let guildFilter: string | null = $state(null);
	let showAllCharacterReports = $state(false);
	let isSigningIn = $state(false);
	/** True once the visitor has picked a chip, "All" included. */
	let filterChosen = false;

	const unsubscribeRecent = recentReports.subscribe((value) => {
		recent = value;
	});

	const unsubscribeRecentLoading = recentReports.loading.subscribe((value) => {
		recentLoading = value;
	});

	const unsubscribeRecentSource = recentReports.source.subscribe((value) => {
		recentSource = value;
	});

	const filteredCharacterReports = $derived(
		guildFilter
			? characterReports.filter((report) => report.guild?.name === guildFilter)
			: characterReports
	);

	const visibleCharacterReports = $derived(
		showAllCharacterReports
			? filteredCharacterReports
			: filteredCharacterReports.slice(0, MAX_PERSONAL_GUILD_REPORTS_SHOWN)
	);

	/** The uploader's name, or a stand-in when Warcraft Logs gave none. */
	function ownerName(owner: { name?: string } | null | undefined): string {
		return owner?.name || 'Unknown';
	}

	async function syncCharacterReports() {
		characterLoading = true;
		characterError = false;
		try {
			const response = await fetch('/api/character-reports');
			if (!response.ok) {
				characterError = true;
				logClientError(
					'yourReports',
					`character reports failed status=${response.status}`,
					new Error(`status ${response.status}`)
				);
				return;
			}
			const data = await response.json();
			characterReports = data.reports ?? [];
			guilds = data.guilds ?? [];
			// Start on the busiest guild, but keep a filter the visitor chose
			// ("All" included) across refreshes, unless that guild is gone.
			const chosenGuildGone =
				guildFilter !== null && !guilds.some((guild) => guild.name === guildFilter);
			if (!filterChosen || chosenGuildGone) {
				guildFilter =
					guilds.length > 0
						? guilds.reduce((best, current) => (current.count > best.count ? current : best)).name
						: null;
			}
		} catch (error) {
			characterError = true;
			logClientError('yourReports', 'Failed to load character reports', error);
		} finally {
			characterLoading = false;
		}
	}

	function chooseGuild(name: string | null) {
		filterChosen = true;
		guildFilter = name;
		showAllCharacterReports = false;
	}

	async function handleSignIn() {
		track('sign_in_click', 'raid_reports');
		isSigningIn = true;
		try {
			// Auth.js brings the visitor back to this page afterwards.
			await signIn('battlenet');
		} catch (error) {
			logClientError('yourReports', 'sign-in failed', error);
			isSigningIn = false;
		}
	}

	onMount(async () => {
		// Recent reports exist only for a signed-in player, and the signed-out
		// panel does not show them: asking would only earn a 401.
		if (!session) {
			characterLoading = false;
			recentLoading = false;
			return;
		}
		await Promise.all([recentReports.init(), syncCharacterReports()]);
	});

	onDestroy(() => {
		unsubscribeRecent();
		unsubscribeRecentLoading();
		unsubscribeRecentSource();
	});

	function formatTimestamp(timestamp: number): string {
		if (!timestamp) return '';
		return new Date(timestamp).toLocaleDateString('en-GB', {
			day: 'numeric',
			month: 'short',
			year: 'numeric'
		});
	}
</script>

<Card class="your-reports h-full border-none">
	<div class="p-2">
		{#if !session}
			<section class="reports-logged-out">
				<p class="report-note">Sign in to sync reports across devices and keep recent history.</p>
				<Button size="sm" class="h-8 w-full text-xs" onclick={handleSignIn} disabled={isSigningIn}>
					{#if isSigningIn}
						<Loader2 class="mr-1 h-3 w-3 animate-spin" aria-hidden="true" />
						Redirecting to Battle.net…
					{:else}
						Sign in with Battle.net
					{/if}
				</Button>
			</section>
		{:else}
			<div class="report-columns">
				<section class="report-column">
					<div class="flex items-center justify-between">
						<h3 class="report-title">From your characters</h3>
						<Button
							variant="ghost"
							size="icon"
							class="h-7 w-7"
							title="Sync character reports"
							onclick={syncCharacterReports}
							disabled={characterLoading}
						>
							<RefreshCw class={characterLoading ? 'h-4 w-4 animate-spin' : 'h-4 w-4'} />
							<span class="sr-only">Sync character reports</span>
						</Button>
					</div>

					{#if characterLoading}
						<div class="py-2 text-center">
							<Loader2 class="text-muted-foreground mx-auto h-4 w-4 animate-spin" />
						</div>
					{:else if characterError && characterReports.length === 0}
						<p class="report-note" role="alert">
							Reports could not be loaded. Try again with the sync button.
						</p>
					{:else if characterReports.length === 0}
						<p class="report-note">No reports found from your imported characters.</p>
					{:else}
						{#if characterError}
							<p class="report-note" role="alert">
								Reports could not be refreshed. Showing the last list.
							</p>
						{/if}
						{#if guilds.length > 0}
							<div class="guild-filters" role="group" aria-label="Filter by guild">
								<button
									type="button"
									class="guild-chip"
									class:guild-chip-active={guildFilter === null}
									aria-pressed={guildFilter === null}
									onclick={() => chooseGuild(null)}
								>
									All
								</button>
								{#each guilds as guild (guild.name)}
									<button
										type="button"
										class="guild-chip"
										class:guild-chip-active={guildFilter === guild.name}
										aria-pressed={guildFilter === guild.name}
										onclick={() => chooseGuild(guild.name)}
									>
										{guild.name}
										<span class="guild-chip-count">{guild.count}</span>
									</button>
								{/each}
							</div>
						{/if}

						{#if visibleCharacterReports.length === 0}
							<p class="report-note">No reports match that guild filter.</p>
						{:else}
							<div class="report-list">
								{#each visibleCharacterReports as report (report.code)}
									<Button
										variant="outline"
										class="h-auto w-full justify-start px-2.5 py-2 text-left"
										onclick={() => onSelectReport(report.code)}
									>
										<div class="w-full min-w-0">
											<div class="flex items-start justify-between gap-2">
												<span class="truncate text-sm font-medium">{report.title}</span>
												<span class="text-muted-foreground shrink-0 text-[10px]">
													{formatTimestamp(report.timestamp)}
												</span>
											</div>
											<div
												class="text-muted-foreground flex items-center justify-between gap-2 text-xs"
											>
												<span class="truncate">
													{#if report.guild?.name}
														Guild: {report.guild.name}
													{:else}
														Guild: -
													{/if}
												</span>
												<span class="shrink-0">By: {ownerName(report.owner)}</span>
											</div>
										</div>
									</Button>
								{/each}
							</div>
							{#if filteredCharacterReports.length > MAX_PERSONAL_GUILD_REPORTS_SHOWN}
								<Button
									variant="ghost"
									size="sm"
									class="h-7 text-xs"
									aria-expanded={showAllCharacterReports}
									onclick={() => (showAllCharacterReports = !showAllCharacterReports)}
								>
									{showAllCharacterReports
										? 'Show fewer'
										: `Show all ${filteredCharacterReports.length} reports`}
								</Button>
							{/if}
						{/if}
					{/if}
				</section>

				<section class="report-column">
					<h3 class="report-title">Recent reports</h3>
					{#if guilds.length > 0}
						<div class="guild-filters-spacer" aria-hidden="true"></div>
					{/if}

					{#if recentLoading}
						<div class="py-2 text-center">
							<Loader2 class="text-muted-foreground mx-auto h-4 w-4 animate-spin" />
						</div>
					{:else if recent.length === 0}
						<p class="report-note">No recent reports yet.</p>
					{:else}
						{#if recentSource === 'local-storage'}
							<p class="report-note">
								Offline copy: your saved list could not be reached, so this is the one kept in this
								browser.
							</p>
						{/if}
						<div class="report-list">
							{#each recent as report (report.code)}
								<Button
									variant="outline"
									class="h-auto w-full justify-start px-2.5 py-2 text-left"
									onclick={() => onSelectReport(report.code)}
								>
									<div class="w-full min-w-0">
										<div class="flex items-start justify-between gap-2">
											<span class="truncate text-sm font-medium">{report.title}</span>
											<span class="text-muted-foreground shrink-0 text-[10px]">
												{formatTimestamp(report.timestamp)}
											</span>
										</div>
										<div
											class="text-muted-foreground flex items-center justify-between gap-2 text-xs"
										>
											<span class="truncate">
												{#if report.guild?.name}
													Guild: {report.guild.name}
												{:else}
													Guild: -
												{/if}
											</span>
											<span class="shrink-0">By: {ownerName(report.owner)}</span>
										</div>
									</div>
								</Button>
							{/each}
						</div>
					{/if}
				</section>
			</div>
		{/if}
	</div>
</Card>

<style>
	.report-columns {
		display: grid;
		grid-template-columns: 1fr;
		gap: 0.625rem;
	}

	.report-column {
		display: flex;
		flex-direction: column;
		gap: 0.35rem;
		min-width: 0;
	}

	.report-title {
		font-size: 0.75rem;
		font-weight: 600;
		letter-spacing: 0.06em;
		text-transform: uppercase;
		color: hsl(var(--muted-foreground));
		margin: 0;
	}

	.report-note {
		font-size: 0.75rem;
		line-height: 1.4;
		color: hsl(var(--muted-foreground));
		margin: 0;
	}

	.reports-logged-out {
		display: flex;
		flex-direction: column;
		gap: 0.5rem;
	}

	.report-list {
		display: grid;
		grid-template-columns: 1fr;
		gap: 0.25rem;
	}

	.guild-filters {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.35rem;
	}

	.guild-filters-spacer {
		height: 1.65rem;
	}

	.guild-chip {
		display: inline-flex;
		align-items: center;
		gap: 0.35rem;
		padding: 0.22rem 0.6rem;
		border-radius: 999px;
		border: 1px solid hsl(var(--border));
		background: transparent;
		color: hsl(var(--foreground));
		font-size: 0.7rem;
		line-height: 1;
		cursor: pointer;
		transition:
			background-color 140ms ease-out,
			border-color 140ms ease-out,
			color 140ms ease-out;
	}

	.guild-chip:hover {
		background: hsl(var(--muted) / 0.4);
	}

	.guild-chip-active {
		background: hsl(var(--primary) / 0.12);
		border-color: hsl(var(--primary) / 0.5);
		color: hsl(var(--primary));
	}

	.guild-chip-count {
		font-variant-numeric: tabular-nums;
		font-size: 0.65rem;
		color: hsl(var(--muted-foreground));
	}

	.guild-chip-active .guild-chip-count {
		color: hsl(var(--primary));
	}

	@media (min-width: 860px) {
		.report-columns {
			grid-template-columns: repeat(2, minmax(0, 1fr));
			gap: 0.625rem;
		}
	}
</style>
