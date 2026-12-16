<script module lang="ts">
	import type { BossAbility, CastEvent, DeathEvent, Player, Series } from '$lib/types/apiTypes';
	import { createFightCache } from '$lib/raid/fightCache';

	/** Everything the chart needs for one pull. */
	interface FightPayload {
		damageEvents: Series[];
		healingEvents: Series[];
		castEvents: CastEvent[];
		bossEvents: CastEvent[];
		bossAbilities: BossAbility[];
		deathEvents: DeathEvent[];
		allHealers: Player[];
	}

	// Kept in memory, not localStorage: a pull is hundreds of KB, and a few
	// of them used to fill the origin's storage quota for the whole site.
	// Module scope, so moving between reports in one visit keeps recent pulls.
	const fightCache = createFightCache<FightPayload>({ max: 6, ttlMs: 15 * 60 * 1000 });
</script>

<script lang="ts">
	import type {
		Fight,
		ReportOwner,
		ReportGuild,
		BrowsedLog,
		BrowseLogsParams
	} from '$lib/types/apiTypes';
	import DamageChart from '../../../components/charts/damageChart.svelte';
	import LogBrowserResults from '../../../components/raid/logBrowserResult.svelte';
	import SEO from '../../../components/seo.svelte';
	import Footer from '../../../components/layout/footer.svelte';
	import { Label } from '$lib/components/ui/label';
	import { Button } from '$lib/components/ui/button';
	import { Checkbox } from '$lib/components/ui/checkbox';
	import {
		Table,
		TableBody,
		TableCell,
		TableHead,
		TableHeader,
		TableRow
	} from '$lib/components/ui/table';
	import { recentReports as recentReportsStore } from '$lib/stores/recentReports';
	import { afterNavigate, goto } from '$app/navigation';
	import { page } from '$app/state';
	import { onMount } from 'svelte';
	import EncounterSkeleton from '../../../components/skeletons/encounterSkeleton.svelte';
	import { logClientError } from '$lib/clientLog';
	import { RaidDifficulty } from '$lib/raidDifficulty';
	import { extractWarcraftLogsReportCode } from '$lib/data/warcraftlogs';
	import { sweepLegacyFightCache } from '$lib/raid/fightCache';
	import { classColorVar } from '$lib/ui/classColors';
	import { PAGE_SEO } from '$lib/data/seoCopy';

	let fights: Fight[] = $state([]);
	let selectedFight: Fight | null = $state(null);
	let damageEvents: Series[] = $state([]);
	let healingEvents: Series[] = $state([]);
	let castEvents: CastEvent[] = $state([]);
	let bossEvents: CastEvent[] = $state([]);
	let deathEvents: DeathEvent[] = $state([]);
	let bossAbilities: BossAbility[] = $state([]);
	let allHealers: Player[] = $state([]);
	let error: string = $state('');
	let loadingData = $state(false);
	let loadingSimilarLogs = $state(false);
	let killsOnly = $state(false);
	// The report code is always in the address, so start on the skeleton: the
	// server render and the first client render would otherwise show an empty
	// "No report loaded" state before the report starts loading.
	let initializing = $state(Boolean(page.params.reportcode));
	let averageDamageTimeline: { time_seconds: number; avg: number }[] = $state([]);
	let similarLogs: BrowsedLog[] = $state([]);
	let totalSimilarLogs = $state(0);
	let currentSimilarPage = $state(1);
	const similarLogsItemsPerPage = 5;

	interface AverageRecord {
		time_seconds: number;
		avg: number;
		std: number;
		n: number;
		ci: number;
		encounter_id: number;
	}

	let reportTitle: string | undefined = $state();
	let reportOwner: ReportOwner | undefined = $state();
	let reportGuild: ReportGuild | undefined = $state();

	/** Warcraft Logs raid difficulty ids. */
	const difficultyMap: Record<number, string> = {
		1: 'Raid Finder',
		3: 'Normal',
		4: 'Heroic',
		5: 'Mythic'
	};

	function difficultyLabel(id: number | null | undefined): string {
		return (id != null && difficultyMap[id]) || 'Other difficulty';
	}

	// Plain variables, not state: they only guard against late answers and
	// against reacting to the page's own address updates.
	/** The report on screen (or loading). */
	let activeReportCode: string | null = null;
	/** A ?fight asked for while the report's fights were still loading. */
	let pendingFightId: number | null = null;
	let reportLoadId = 0;
	let fightLoadId = 0;
	let averageRequestId = 0;
	let similarRequestId = 0;
	/** The address this page last moved itself to, so that move is not handled as a new visit. */
	let selfNavigationHref: string | null = null;

	function getCache<T>(key: string): T | null {
		try {
			const raw = localStorage.getItem(key);
			if (!raw) return null;
			const parsed = JSON.parse(raw);
			if (!parsed || typeof parsed !== 'object') return null;
			const { ts, ttl, value } = parsed as { ts: number; ttl: number; value: T };
			if (!ts || !ttl) return null;
			if (Date.now() - ts > ttl) {
				localStorage.removeItem(key);
				return null;
			}
			return value;
		} catch {
			return null;
		}
	}

	function setCache<T>(key: string, value: T, ttlMs: number) {
		try {
			localStorage.setItem(key, JSON.stringify({ ts: Date.now(), ttl: ttlMs, value }));
		} catch {
			// Storage full or blocked: the next visit fetches again.
		}
	}

	function getFightHealerSpecs(players: Player[]): string[] {
		return [
			...new Set(
				players
					.map((player) => {
						const spec = player.specs?.[0]?.spec;
						return spec ? `${player.type}-${spec}` : null;
					})
					.filter((value): value is string => Boolean(value))
			)
		];
	}

	function buildBrowseLogsCacheKey(params: BrowseLogsParams) {
		const sortedSpecs = [...(params.healerSpecs ?? [])].sort();
		return `browse-logs:${params.bossId ?? 'any'}:${params.minDuration ?? 'none'}:${params.maxDuration ?? 'none'}:${params.page ?? 1}:${params.limit ?? similarLogsItemsPerPage}:${sortedSpecs.join(',')}`;
	}

	function formatRelativeTimestamp(timestamp: number) {
		if (!damageEvents[0]) return '0:00';
		const totalSeconds = Math.max(0, Math.round((timestamp - damageEvents[0].pointStart) / 1000));
		const minutes = Math.floor(totalSeconds / 60);
		const seconds = totalSeconds % 60;
		return `${minutes}:${seconds.toString().padStart(2, '0')}`;
	}

	/** A ?fight value, or null when it is missing or not a fight id. */
	function parseFightId(raw: string | null): number | null {
		if (!raw || !/^\d{1,9}$/.test(raw)) return null;
		return Number(raw);
	}

	let selectedFightHealerSpecs = $derived(selectedFight ? getFightHealerSpecs(allHealers) : []);
	let damageChartExtraProps = $derived({ averageDamageLine: averageDamageTimeline } as Record<
		string,
		{ time_seconds: number; avg: number }[]
	>);
	let sortedDeathEvents = $derived([...deathEvents].sort((a, b) => a.timestamp - b.timestamp));

	onMount(() => {
		// Whole fights used to be cached in localStorage and were never cleaned
		// up; give that space back.
		try {
			sweepLegacyFightCache(localStorage);
		} catch {
			// Storage blocked: nothing to sweep.
		}
	});

	// Runs on mount and after every later navigation, so the report and
	// ?fight in the address always decide what is on screen: "Analyse" on a
	// similar log and the browser's back and forward buttons go through here.
	afterNavigate((navigation) => {
		const to = navigation.to;
		if (!to) return;
		if (selfNavigationHref !== null && to.url.href === selfNavigationHref) {
			selfNavigationHref = null;
			return;
		}
		const code = (to.params as { reportcode?: string } | null)?.reportcode;
		void openFromUrl(code, parseFightId(to.url.searchParams.get('fight')));
	});

	/** Show the report and fight an address asks for, loading only what is not on screen yet. */
	async function openFromUrl(rawCode: string | undefined, fightId: number | null) {
		const code = rawCode ? extractWarcraftLogsReportCode(rawCode) : null;
		if (!code) {
			reportLoadId += 1;
			activeReportCode = null;
			resetForNewReport();
			error = 'This address does not contain a valid Warcraft Logs report code.';
			initializing = false;
			return;
		}

		if (code === activeReportCode) {
			if (initializing) {
				pendingFightId = fightId;
				return;
			}
			showFightFromUrl(fightId);
			return;
		}

		activeReportCode = code;
		pendingFightId = fightId;
		const loadId = ++reportLoadId;
		initializing = true;
		const loaded = await fetchFights(code, loadId);
		if (loadId !== reportLoadId) return;
		initializing = false;

		const wanted = pendingFightId;
		pendingFightId = null;
		if (!loaded || wanted == null) return;
		const fight = fights.find((entry) => entry.id === wanted);
		if (fight) {
			void handleFightSelection(fight);
		} else {
			// The report has no such fight: drop the ?fight rather than keep a dead link.
			updateUrlParams(code, null);
		}
	}

	function showFightFromUrl(fightId: number | null) {
		if (fightId == null) {
			if (selectedFight) showFightList();
			return;
		}
		if (selectedFight?.id === fightId) return;
		const fight = fights.find((entry) => entry.id === fightId);
		if (fight) void handleFightSelection(fight);
	}

	function resetForNewReport() {
		fightLoadId += 1;
		selectedFight = null;
		fights = [];
		loadingData = false;
		resetEvents();
		reportTitle = undefined;
		reportOwner = undefined;
		reportGuild = undefined;
	}

	/** Move the address to this report and fight without handling it as a new visit. */
	function updateUrlParams(reportCode: string, fightId: number | null) {
		const url = new URL(window.location.href);
		if (fightId != null) {
			url.searchParams.set('fight', fightId.toString());
		} else {
			url.searchParams.delete('fight');
		}
		const target = `/raid/logs=${reportCode}${url.search}`;
		const href = new URL(target, window.location.origin).href;
		if (href === window.location.href) return;
		selfNavigationHref = href;
		void goto(target, { replaceState: true });
	}

	/** Load a report's fights. Returns true when there is at least one fight to show. */
	async function fetchFights(code: string, loadId: number): Promise<boolean> {
		resetForNewReport();
		error = '';
		try {
			const response = await fetch('/api/fights', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ code })
			});
			const data = await response.json().catch(() => ({}));
			if (loadId !== reportLoadId) return false;

			if (!response.ok) {
				error = data.error || 'Could not load this report.';
				return false;
			}

			reportTitle = data.title;
			reportOwner = data.owner ?? undefined;
			reportGuild = data.guild ?? undefined;
			const usable = ((data.fights ?? []) as Fight[]).filter((fight) => fight.difficulty !== null);
			if (usable.length === 0) {
				error = 'This report has no raid boss fights to show.';
				return false;
			}
			fights = usable;
			// Not awaited: saving to the recent list must not hold up the fight
			// list, and both backends report their own failures. Warcraft Logs
			// can return no owner, and the list always shows one.
			void recentReportsStore.addReport(
				code,
				reportTitle ?? code,
				reportGuild,
				reportOwner?.name ? reportOwner : { name: 'Unknown' }
			);
			return true;
		} catch (err) {
			if (loadId !== reportLoadId) return false;
			logClientError('raid/logs', 'fights fetch failed', err);
			error = 'Could not load this report. Check your connection and try again.';
			return false;
		}
	}

	function postFightEndpoint(path: string, body: Record<string, unknown>) {
		return fetch(path, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify(body)
		});
	}

	function applyFightPayload(payload: FightPayload) {
		damageEvents = payload.damageEvents;
		healingEvents = payload.healingEvents;
		castEvents = payload.castEvents;
		bossEvents = payload.bossEvents;
		bossAbilities = payload.bossAbilities;
		deathEvents = payload.deathEvents;
		allHealers = payload.allHealers;
	}

	async function handleFightSelection(fight: Fight) {
		const code = activeReportCode;
		if (!code) return;
		const loadId = ++fightLoadId;
		const cacheKey = `${code}:${fight.id}`;

		selectedFight = fight;
		resetEvents();
		currentSimilarPage = 1;
		error = '';
		loadingData = true;
		loadingSimilarLogs = true;
		updateUrlParams(code, fight.id);

		try {
			let payload = fightCache.get(cacheKey);
			if (!payload) {
				const range = {
					fightID: fight.id,
					code,
					startTime: fight.startTime,
					endTime: fight.endTime
				};
				const responses = await Promise.all([
					postFightEndpoint('/api/damage-events', range),
					postFightEndpoint('/api/healing-events', range),
					postFightEndpoint('/api/cast-events', range),
					postFightEndpoint('/api/boss-events', range),
					postFightEndpoint('/api/death-events', range),
					postFightEndpoint('/api/player-details', { code, fightID: fight.id })
				]);
				const [damageData, healingData, castData, bossData, deathData, playerDetailsData] =
					await Promise.all(responses.map((response) => response.json().catch(() => ({}))));
				// The visitor picked another pull (or went back) while this loaded.
				if (loadId !== fightLoadId) return;

				const names = [
					'damage-events',
					'healing-events',
					'cast-events',
					'boss-events',
					'death-events',
					'player-details'
				];
				const failed = names.filter((_, index) => !responses[index].ok);
				if (failed.length > 0) {
					error = 'Failed to fetch some data for the selected fight.';
					logClientError('raid/logs', `fight fetch failed: ${failed.join(', ')}`, {
						fightId: fight.id,
						report: code
					});
					return;
				}

				payload = {
					damageEvents: damageData.seriesData || [],
					healingEvents: healingData.seriesData || [],
					castEvents: castData.castEvents || [],
					bossEvents: bossData.castEvents || [],
					bossAbilities: bossData.abilities || [],
					deathEvents: deathData.deathEvents || [],
					allHealers: playerDetailsData.healerData || []
				};
				fightCache.set(cacheKey, payload);
			}

			applyFightPayload(payload);
			if (
				damageEvents.length === 0 &&
				healingEvents.length === 0 &&
				castEvents.length === 0 &&
				bossEvents.length === 0
			) {
				error = 'No data found for the selected fight.';
			}

			void fetchAverageDamageTimeline(fight);
			void fetchSimilarLogs({
				bossId: fight.encounterID,
				healerSpecs: getFightHealerSpecs(payload.allHealers),
				page: 1,
				limit: similarLogsItemsPerPage
			});
		} catch (err) {
			if (loadId !== fightLoadId) return;
			logClientError('raid/logs', 'fight fetch failed', err);
			error = 'An unexpected error occurred while fetching fight data.';
		} finally {
			if (loadId === fightLoadId) loadingData = false;
		}
	}

	/** Back to the report's fight list, dropping anything still loading for the old pull. */
	function showFightList() {
		fightLoadId += 1;
		selectedFight = null;
		loadingData = false;
		error = '';
		resetEvents();
	}

	function goBackToFightSelection() {
		showFightList();
		if (activeReportCode) updateUrlParams(activeReportCode, null);
	}

	function goBackToReportInput() {
		goto('/raid');
	}

	function groupFightsByNameAndDifficulty(fights: Fight[]) {
		return fights.reduce(
			(grouped, fight) => {
				grouped[fight.name] = grouped[fight.name] || {};
				grouped[fight.name][fight.difficulty] = grouped[fight.name][fight.difficulty] || [];
				grouped[fight.name][fight.difficulty].push(fight);
				return grouped;
			},
			{} as Record<string, Record<number, Fight[]>>
		);
	}

	function formatDuration(start: number, end: number): string {
		const duration = Math.floor((end - start) / 1000);
		const minutes = Math.floor(duration / 60);
		const seconds = duration % 60;
		return `${minutes}:${seconds < 10 ? '0' : ''}${seconds}`;
	}

	/** Clear the pull's data, and make any average or similar-log answer still on its way stale. */
	function resetEvents() {
		damageEvents = [];
		healingEvents = [];
		castEvents = [];
		bossEvents = [];
		deathEvents = [];
		bossAbilities = [];
		allHealers = [];
		averageDamageTimeline = [];
		similarLogs = [];
		totalSimilarLogs = 0;
		loadingSimilarLogs = false;
		averageRequestId += 1;
		similarRequestId += 1;
	}

	async function fetchAverageDamageTimeline(fight: Fight) {
		const requestId = ++averageRequestId;
		// Averages exist only for Heroic and Mythic. A Normal or Raid Finder
		// pull gets no average line rather than Mythic's.
		const difficulty = RaidDifficulty.fromId(fight.difficulty);
		if (!difficulty) {
			averageDamageTimeline = [];
			return;
		}
		try {
			const cacheKey = `damage-average:${fight.encounterID}:${RaidDifficulty.id(difficulty)}`;
			let records = getCache<AverageRecord[]>(cacheKey);
			if (!records) {
				const response = await fetch(
					`/api/damage-average?${RaidDifficulty.query(fight.encounterID, difficulty)}`
				);
				const apiData: unknown = response.ok ? await response.json() : null;
				if (requestId !== averageRequestId) return;
				if (!Array.isArray(apiData)) {
					averageDamageTimeline = [];
					return;
				}
				records = apiData as AverageRecord[];
				setCache(cacheKey, records, 24 * 60 * 60 * 1000);
			}

			averageDamageTimeline = records
				.filter((record) => record.n >= 5)
				.map((record) => ({ time_seconds: record.time_seconds, avg: record.avg }));
		} catch (err) {
			if (requestId !== averageRequestId) return;
			logClientError('raid/logs', 'damage-average fetch failed', err);
			averageDamageTimeline = [];
		}
	}

	async function fetchSimilarLogs(params: BrowseLogsParams) {
		const requestId = ++similarRequestId;
		loadingSimilarLogs = true;
		currentSimilarPage = params.page ?? 1;
		const cacheKey = buildBrowseLogsCacheKey(params);
		try {
			const cached = getCache<{ logs: BrowsedLog[]; total: number; page: number; limit: number }>(
				cacheKey
			);
			if (cached) {
				similarLogs = cached.logs;
				totalSimilarLogs = cached.total;
				currentSimilarPage = cached.page;
				return;
			}

			const response = await fetch('/api/browse-logs', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify(params)
			});
			const data = await response.json();
			if (requestId !== similarRequestId) return;
			if (response.ok && data.logs) {
				similarLogs = data.logs;
				totalSimilarLogs = data.total ?? 0;
				currentSimilarPage = data.page ?? params.page ?? 1;
				setCache(cacheKey, data, 10 * 60 * 1000);
			} else {
				similarLogs = [];
				totalSimilarLogs = 0;
			}
		} catch (err) {
			if (requestId !== similarRequestId) return;
			logClientError('raid/logs', 'browse-logs fetch failed', err);
			similarLogs = [];
			totalSimilarLogs = 0;
		} finally {
			if (requestId === similarRequestId) loadingSimilarLogs = false;
		}
	}

	async function handleSimilarLogsPageChange(detail: { page: number }) {
		await fetchSimilarLogs({
			bossId: selectedFight?.encounterID,
			healerSpecs: selectedFightHealerSpecs,
			page: detail.page,
			limit: similarLogsItemsPerPage
		});
	}

	function analyzeLogFromBrowse(log: BrowsedLog) {
		// A new history entry, so Back returns to this pull. afterNavigate
		// then opens the log, or just the fight when it is in this report.
		goto(`/raid/logs=${log.log_code}?fight=${log.fight_id}`);
	}

	let groupedFights = $derived(
		groupFightsByNameAndDifficulty(killsOnly ? fights.filter((fight) => fight.kill) : fights)
	);
</script>

<SEO
	title={PAGE_SEO.raidLog.title}
	description={PAGE_SEO.raidLog.description}
	keywords="Raid visualization, Warcraft Logs, World of Warcraft, cooldown planning, damage graphs"
	robots="noindex"
/>

<main class="container mx-auto px-4 py-8">
	{#if initializing || (selectedFight && loadingData)}
		<p class="sr-only" role="status">Loading the report…</p>
		<EncounterSkeleton />
	{:else if !selectedFight && fights.length > 0}
		<div class="mt-8 flex flex-col gap-8">
			<div class="mt-4 flex items-center justify-between">
				<div>
					<h1 class="text-2xl font-bold">{reportTitle || 'Report details'}</h1>
					{#if reportGuild?.name}
						<h2 class="text-muted-foreground text-xl font-semibold">Guild: {reportGuild.name}</h2>
					{/if}
					{#if reportOwner?.name}
						<p class="text-muted-foreground text-sm">Uploaded by: {reportOwner.name}</p>
					{/if}
				</div>
				<div class="flex items-center gap-4">
					<div class="flex items-center gap-2">
						<Checkbox id="kills-only" bind:checked={killsOnly} />
						<Label for="kills-only" class="text-sm">Kills only</Label>
					</div>
					<Button onclick={goBackToReportInput} variant="outline">Load a different report</Button>
				</div>
			</div>

			{#each Object.entries(groupedFights) as [name, difficulties] (name)}
				<div class="bg-card mb-8 overflow-hidden rounded-xl border shadow-lg">
					<div class="bg-muted/30 border-b px-6 py-4">
						<h2 class="text-2xl font-bold tracking-tight">{name}</h2>
					</div>
					{#each Object.entries(difficulties) as [difficulty, difficultyFights] (difficulty)}
						<div class="p-4">
							<h3 class="text-primary mb-4 flex items-center gap-2 text-lg font-semibold">
								<span class="bg-primary flex h-2 w-2 rounded-full"></span>
								{difficultyLabel(Number(difficulty))}
							</h3>
							<div class="grid gap-3 md:grid-cols-2">
								{#each difficultyFights.filter((f) => f.kill === true || f.kill === null) as fight (fight.id)}
									<Button
										onclick={() => handleFightSelection(fight)}
										variant="outline"
										class="hover:bg-accent relative flex h-auto w-full flex-col items-start gap-2 rounded-lg border p-4 text-left transition-all hover:scale-[1.02] hover:shadow-md"
									>
										<span class="flex-grow">
											{fight.kill ? 'Kill' : fight.bossPercentage != null ? 'Wipe' : 'Attempt'} - {formatDuration(
												fight.startTime,
												fight.endTime
											)}
										</span>
										{#if fight.bossPercentage != null}
											<div
												class="bg-muted mx-2 flex h-2 w-1/4 flex-shrink-0 overflow-hidden rounded-md"
											>
												<div
													class="h-full {fight.kill ? 'bg-green-500' : 'bg-red-500'}"
													style="width: {100 - fight.bossPercentage}%;"
												></div>
											</div>
											<span class="w-10 flex-shrink-0 text-right text-sm">
												{fight.kill ? `0%` : `${fight.bossPercentage}%`}
											</span>
										{/if}
									</Button>
								{/each}
								{#if !killsOnly}
									{#each difficultyFights.filter((f) => f.kill === false) as fight, index (fight.id)}
										<Button
											onclick={() => handleFightSelection(fight)}
											variant="outline"
											class="hover:bg-accent relative flex w-full items-center justify-between rounded-md p-3 text-left shadow-sm"
										>
											<span class="flex-grow">
												Wipe {index + 1} - {formatDuration(fight.startTime, fight.endTime)}
											</span>
											{#if fight.bossPercentage != null}
												<div
													class="bg-muted mx-2 flex h-2 w-1/4 flex-shrink-0 overflow-hidden rounded-md"
												>
													<div
														class="bg-destructive h-full"
														style="width: {100 - fight.bossPercentage}%;"
													></div>
												</div>
												<span class="w-10 flex-shrink-0 text-right text-sm">
													{fight.bossPercentage}%
												</span>
											{/if}
										</Button>
									{/each}
								{/if}
							</div>
						</div>
					{/each}
				</div>
			{:else}
				<p class="text-muted-foreground py-6 text-center">
					No kills in this report. Turn off "Kills only" to see the wipes.
				</p>
			{/each}
		</div>
	{:else if selectedFight}
		<div class="mb-6 space-y-8">
			<!-- Sticks below the site header (also sticky at the top) rather than over it. -->
			<div
				class="bg-background/80 sticky top-[var(--site-header-height)] z-40 -mx-4 mb-6 px-4 py-4 backdrop-blur-lg md:-mx-6 md:px-6 lg:-mx-8 lg:px-8"
			>
				<div class="flex flex-col items-center justify-between gap-4 md:flex-row">
					<div class="text-center md:text-left">
						<div class="flex items-center gap-3">
							<h1 class="text-3xl font-bold tracking-tight">
								{selectedFight.name}
							</h1>
							<span class="bg-primary/10 text-primary rounded-full px-3 py-1 text-sm font-medium">
								{difficultyLabel(selectedFight.difficulty)}
							</span>
							<span
								class={`rounded-full px-3 py-1 text-sm font-medium ${selectedFight.kill ? 'bg-green-500/10 text-green-500' : 'bg-destructive/10 text-destructive'}`}
							>
								{selectedFight.kill ? 'Kill' : `${selectedFight.bossPercentage}% wipe`}
							</span>
						</div>
						<p class="text-muted-foreground mt-1 text-sm">
							Duration: {formatDuration(selectedFight.startTime, selectedFight.endTime)}
						</p>
					</div>
					<div class="flex gap-4">
						<Button onclick={goBackToFightSelection} variant="outline" class="gap-2">
							<svg
								xmlns="http://www.w3.org/2000/svg"
								class="h-4 w-4"
								viewBox="0 0 20 20"
								fill="currentColor"
								aria-hidden="true"
							>
								<path
									fill-rule="evenodd"
									d="M9.707 16.707a1 1 0 01-1.414 0l-6-6a1 1 0 010-1.414l6-6a1 1 0 011.414 1.414L5.414 9H17a1 1 0 110 2H5.414l4.293 4.293a1 1 0 010 1.414z"
									clip-rule="evenodd"
								/>
							</svg>
							Back to fights
						</Button>
						<Button onclick={goBackToReportInput} variant="outline" class="gap-2">
							<svg
								xmlns="http://www.w3.org/2000/svg"
								class="h-4 w-4"
								viewBox="0 0 20 20"
								fill="currentColor"
								aria-hidden="true"
							>
								<path
									fill-rule="evenodd"
									d="M4.293 4.293a1 1 0 011.414 0L10 8.586l4.293-4.293a1 1 0 111.414 1.414L11.414 10l4.293 4.293a1 1 0 01-1.414 1.414L10 11.414l-4.293 4.293a1 1 0 01-1.414-1.414L8.586 10 4.293 5.707a1 1 0 010-1.414z"
									clip-rule="evenodd"
								/>
							</svg>
							Back to start
						</Button>
					</div>
				</div>
			</div>

			{#if damageEvents.length > 0 || healingEvents.length > 0}
				<div class="space-y-6">
					<DamageChart
						{damageEvents}
						{healingEvents}
						{castEvents}
						{bossEvents}
						{deathEvents}
						{bossAbilities}
						{...damageChartExtraProps}
						{allHealers}
						encounterId={selectedFight.encounterID}
						difficulty={RaidDifficulty.fromId(selectedFight.difficulty) ?? undefined}
						showDeathsSection={false}
					/>

					<div class="grid gap-6 lg:grid-cols-[1fr_1fr]">
						<!-- Deaths section on the left -->
						<section class="border-border bg-card/80 rounded-xl border p-4 md:p-6">
							<div class="flex flex-col gap-1 sm:flex-row sm:items-end sm:justify-between">
								<div>
									<h3 class="text-xl font-semibold">Deaths in this pull</h3>
									<p class="text-muted-foreground text-sm">
										Each row shows when the death happened and which player died.
									</p>
								</div>
								<p class="text-muted-foreground text-sm">
									{deathEvents.length}
									{deathEvents.length === 1 ? 'death' : 'deaths'} in total
								</p>
							</div>

							{#if deathEvents.length > 0}
								<div class="mt-4 overflow-x-auto">
									<Table>
										<TableHeader>
											<TableRow>
												<TableHead>Time</TableHead>
												<TableHead>Player</TableHead>
											</TableRow>
										</TableHeader>
										<TableBody>
											{#each sortedDeathEvents as event (event.timestamp + '-' + event.targetID)}
												<TableRow>
													<TableCell class="font-medium"
														>{formatRelativeTimestamp(event.timestamp)}</TableCell
													>
													<TableCell style={`color: ${classColorVar(event.targetClass)};`}>
														{event.targetName}
													</TableCell>
												</TableRow>
											{/each}
										</TableBody>
									</Table>
								</div>
							{:else}
								<p class="text-muted-foreground mt-4 text-sm">
									No death events were reported for this pull.
								</p>
							{/if}
						</section>

						<!-- Similar healer comps on the right -->
						<section class="border-border bg-card/80 self-start rounded-xl border p-4 md:p-6">
							<LogBrowserResults
								logs={similarLogs}
								loading={loadingSimilarLogs}
								totalLogs={totalSimilarLogs}
								currentPage={currentSimilarPage}
								itemsPerPage={similarLogsItemsPerPage}
								title="Similar healer comps"
								description="Public kills for this boss, seeded with the healers present in your selected pull."
								titleClass="text-xl font-semibold"
								bare={true}
								searched={true}
								onpageChange={handleSimilarLogsPageChange}
								onanalyzeLog={(log) => analyzeLogFromBrowse(log)}
							/>
						</section>
					</div>
				</div>
			{:else}
				<p class="text-destructive py-10 text-center" role="alert">
					{error || 'No chart data was found for this fight.'}
				</p>
			{/if}
		</div>
	{:else}
		<div class="mb-6 text-center">
			{#if error}
				<h1 class="mb-2 text-4xl font-bold">Could not open this report</h1>
				<p class="text-destructive text-lg" role="alert">{error}</p>
			{:else}
				<h1 class="mb-2 text-4xl font-bold">No report loaded</h1>
				<p class="text-muted-foreground text-lg">
					Open a report from the raid hub to see its fights.
				</p>
			{/if}
			<Button class="mt-4" href="/raid">Go to the raid hub</Button>
		</div>
	{/if}
</main>

<Footer />
