<script module lang="ts">
	import type { Run } from '$lib/types/dungeons';

	/**
	 * The rows the last character load put on the table. The calculator's
	 * stores outlive the page, so when the player comes back by a client-side
	 * link the table writes `?char=` again only while these rows are still the
	 * ones on screen. Every edit makes a new array, so an edited plan is
	 * written as runs instead and the share link keeps the edits.
	 */
	let importedRuns: Run[] | null = null;
</script>

<script lang="ts">
	import DungeonCombobox from '../combobox/dungeonCombobox.svelte';
	import ArrowUp from '@lucide/svelte/icons/chevron-up';
	import ArrowDown from '@lucide/svelte/icons/chevron-down';
	import Star from '@lucide/svelte/icons/star';
	import UserRound from '@lucide/svelte/icons/user-round';
	import LinkIcon from '@lucide/svelte/icons/link';
	import RotateCcw from '@lucide/svelte/icons/rotate-ccw';
	import { Dungeons, dungeonCount, dungeons } from '$lib/types/dungeons';
	import { apiPopup, dungeonData, wowSummaryStore, activeCharacter } from '$lib/stores/calculator';
	import { track } from '$lib/analytics/client';
	import { scoreFormula, computeRunLevelsForScore } from '$lib/calculations/keystoneCalculations';
	import {
		MAX_KEY_LEVEL,
		MAX_PLANNABLE_SCORE,
		assignDungeon,
		encodeRuns,
		goalDelta,
		parseScoreInput,
		parseTargetParam,
		rowsFromParam,
		withTeamParamsFrom,
		withoutTeamParams
	} from '$lib/calculations/calculatorState';
	import { logClientError } from '$lib/clientLog';
	import { characterPath } from '$lib/calculations/characterProfile';
	import { memberKey } from '$lib/calculations/teamPlan';
	import { fetchRuns, fetchWowSummary } from '$lib/data/characterData';
	import type { BlizzardCharacterFull } from '$lib/types/blizzardFull';
	import { recentCharacters } from '$lib/stores/recentCharacters';
	import RecentCharacters from './recentCharacters.svelte';
	import GoalPrompt, { type SaveGoal } from './goalPrompt.svelte';
	import type { ScoreGoal } from '$lib/db/scoreGoals';
	import ScoreColor from '../scoreColor.svelte';
	import { afterNavigate } from '$app/navigation';
	import { latestUrl, replaceUrl } from '$lib/ui/replaceUrl';
	import { page } from '$app/state';
	import { currentState } from '$lib/data/currentState';
	import { onDestroy, onMount } from 'svelte';
	import { toast } from 'svelte-sonner';

	interface Props {
		/** The signed-in player's goals. */
		goals?: ScoreGoal[];
		/** Saves a goal for the character on the table; without it none is offered. */
		onSaveGoal?: SaveGoal;
	}

	let { goals = [], onSaveGoal }: Props = $props();

	type CharacterRef = { characterName: string; region: string; realm: string };

	const scoreOf = (runs: Run[]) => runs.reduce((sum, run) => sum + run.score, 0);
	/** The character's own score: the table's total follows every edit and target. */
	let importedScore = $state(importedRuns ? scoreOf(importedRuns) : null);

	let scoreGoal: number | undefined = $state();
	/** True when the typed target was above the highest score the planner can lay out. */
	let scoreCapped = $state(false);
	let totalScore: number = $derived($dungeonData.runs.reduce((sum, r) => sum + r.score, 0));
	/** A character's runs are being fetched; the table keeps its rows until they arrive. */
	let loadingRuns = $state(false);
	let isResetting = false; // Flag to prevent URL updates during reset
	let isLoadingFromUrl = false;

	let feedbackRow = $state<number | null>(null);
	let totalPulse = $state(false);
	let listPulse = $state(false);
	let rowFeedbackTimeout: ReturnType<typeof setTimeout> | undefined;
	let totalPulseTimeout: ReturnType<typeof setTimeout> | undefined;
	let listPulseTimeout: ReturnType<typeof setTimeout> | undefined;

	let lastUrlCharacter = '';
	let lastUrlScore = '';
	/**
	 * Every character load gets a number. Only the latest load may write the
	 * table, so two quick picks never show one character's runs under the
	 * other's name, whichever fetch answers last.
	 */
	let loadSeq = 0;

	// Each saved-state write is a request and a database write, so typing a
	// target or clicking a stepper several times saves once, after a pause.
	// The URL itself still updates at once.
	const SAVE_DELAY_MS = 1200;
	let saveTimer: ReturnType<typeof setTimeout> | undefined;
	let pendingSave: string | null = null;

	function cancelSave() {
		if (saveTimer) clearTimeout(saveTimer);
		saveTimer = undefined;
		pendingSave = null;
	}

	function flushSave() {
		const params = pendingSave;
		cancelSave();
		if (params !== null) currentState.save(params);
	}

	function scheduleSave(params: string) {
		if (saveTimer) clearTimeout(saveTimer);
		pendingSave = params;
		saveTimer = setTimeout(flushSave, SAVE_DELAY_MS);
	}

	// Leaving the page should not drop the last change. onDestroy covers
	// client-side navigation; closing or reloading the tab, or going to another
	// site, only fires pagehide, and a phone that switches apps may only report
	// the page as hidden.
	function flushWhenHidden() {
		if (document.visibilityState === 'hidden') flushSave();
	}
	onMount(() => {
		window.addEventListener('pagehide', flushSave);
		document.addEventListener('visibilitychange', flushWhenHidden);
		return () => {
			window.removeEventListener('pagehide', flushSave);
			document.removeEventListener('visibilitychange', flushWhenHidden);
		};
	});
	onDestroy(flushSave);

	function updateAndSaveUrl(currentUrl: URL, context: string) {
		replaceUrl(currentUrl).catch((err) =>
			logClientError('keystoneTable', `Failed to update URL for ${context}`, err)
		);

		// An empty state is saved too, so clearing every row by hand is not
		// undone by the next visit.
		if (page.data.session?.user) {
			scheduleSave(withoutTeamParams(currentUrl.search));
		}
	}

	function characterKey(char: CharacterRef): string {
		return `${char.characterName}-${char.region}-${char.realm}`;
	}

	function characterFromParams(params: Pick<URLSearchParams, 'get'>): CharacterRef | null {
		const characterName = params.get('char');
		const region = params.get('region');
		const realm = params.get('realm');
		return characterName && region && realm ? { characterName, region, realm } : null;
	}

	/** A character picked from the recent or Battle.net list. */
	function loadCharacter(char: CharacterRef) {
		track('character_import');
		updateUrlWithCharacter(char);
		void loadCharacterData(char);
	}

	async function loadCharacterData(char: CharacterRef) {
		const seq = ++loadSeq;
		const { characterName: name, region, realm } = char;
		loadingRuns = true;

		const [runsResult, summaryResult] = await Promise.all([
			fetchRuns(region, realm, name),
			fetchWowSummary<BlizzardCharacterFull>(region, realm, name)
		]);

		// A newer load (or a reset) started while this one waited.
		if (seq !== loadSeq) return;
		loadingRuns = false;

		if (runsResult.kind === 'error') {
			// Keep the table, character, portrait and target as they were, so a
			// failed fetch does not wipe the player's plan. The URL already names
			// the new character; point it back at what is on screen, so the
			// share link, a reload and the saved state do not load that one.
			logClientError('keystoneTable', 'Failed to fetch runs', runsResult.status);
			toast.error('Could not load runs from Battle.net. Try again shortly.');
			keepCurrentStateInUrl();
			return;
		}

		setScoreGoal(undefined);
		activeCharacter.set({ characterName: name, region, realm });
		// fetchRuns already gives the dungeons not run their own rows.
		const loaded = runsResult.kind === 'ok' ? { runs: runsResult.runs } : new Dungeons();
		dungeonData.set(loaded);
		importedRuns = loaded.runs;
		importedScore = scoreOf(loaded.runs);
		if (runsResult.kind === 'ok') {
			toast.success('Runs loaded.');
		} else {
			toast.error('No runs found for this character.');
		}

		if (summaryResult.kind === 'ok') {
			wowSummaryStore.set(summaryResult.summary);
		} else {
			// Never leave the previous character's portrait above these runs.
			wowSummaryStore.set(null);
			// A 404 is a character that does not exist (usually a typo), not a
			// fault worth logging.
			if (summaryResult.status !== 404) {
				logClientError(
					'keystoneTable',
					'Failed to fetch WoW character summary',
					summaryResult.status
				);
			}
		}

		const characterExists = runsResult.kind === 'ok' || summaryResult.kind === 'ok';
		if (characterExists && page.data.session?.user) {
			try {
				const result = await recentCharacters.add({ characterName: name, region, realm });
				// The runs are loaded either way; say why the character was not kept
				// in the recent list (for example a character below max level).
				if (result.status === 'rejected' && result.message) toast.info(result.message);
			} catch (error) {
				logClientError('keystoneTable', 'Failed to add character to recent list', error);
			}
		}
	}

	function setScoreGoal(score: number | undefined) {
		scoreCapped = score !== undefined && score > MAX_PLANNABLE_SCORE;
		scoreGoal = score === undefined ? undefined : Math.min(score, MAX_PLANNABLE_SCORE);
	}

	// Load score goal from URL parameters
	function loadScoreFromUrl() {
		const score = parseTargetParam(page.url.searchParams.get('score'));
		if (score !== null) {
			setScoreGoal(score);
			calculateScore();
		}
	}

	// Update URL with character information (clears runs and score)
	function updateUrlWithCharacter(char: CharacterRef) {
		if (isLoadingFromUrl || isResetting || typeof window === 'undefined') return;

		try {
			const currentUrl = latestUrl();
			// Clear other parameters
			currentUrl.searchParams.delete('runs');
			currentUrl.searchParams.delete('score');
			// Set character parameters
			currentUrl.searchParams.set('char', char.characterName);
			currentUrl.searchParams.set('region', char.region);
			currentUrl.searchParams.set('realm', char.realm);

			// Update tracking variables BEFORE URL change so afterNavigate sees no change
			lastUrlScore = '';
			lastUrlCharacter = characterKey(char);

			updateAndSaveUrl(currentUrl, 'character data');
		} catch (err) {
			logClientError('keystoneTable', 'Failed to update URL with character', err);
		}
	}

	/** Puts a share-link value on the table: one row per dungeon. */
	function loadRunsFromParam(runsParam: string) {
		if (!runsParam) return;
		dungeonData.set({ runs: rowsFromParam(runsParam) });
	}

	function updateUrlWithCurrentData() {
		if (isLoadingFromUrl || isResetting || typeof window === 'undefined') return;

		try {
			const compactData = encodeRuns($dungeonData.runs);

			const currentUrl = latestUrl();

			// Clear other parameters when switching to runs mode (single parameter constraint)
			currentUrl.searchParams.delete('char');
			currentUrl.searchParams.delete('region');
			currentUrl.searchParams.delete('realm');
			currentUrl.searchParams.delete('score');

			// Update tracking variables for cleared parameters
			lastUrlCharacter = '';
			lastUrlScore = '';

			if (compactData.length > 0) {
				currentUrl.searchParams.set('runs', compactData);
			} else {
				currentUrl.searchParams.delete('runs');
			}

			updateAndSaveUrl(currentUrl, 'runs data');
		} catch (err) {
			logClientError('keystoneTable', 'Failed to update URL', err);
		}
	}

	// Update URL with score goal and include generated runs breakdown when available.
	// A score of 0 removes the target and keeps the runs.
	function updateUrlWithScore(score: number) {
		if (isLoadingFromUrl || isResetting || typeof window === 'undefined') return;

		try {
			const currentUrl = latestUrl();
			// Clear character parameters when switching to score mode
			currentUrl.searchParams.delete('char');
			currentUrl.searchParams.delete('region');
			currentUrl.searchParams.delete('realm');

			if (score && score > 0) {
				currentUrl.searchParams.set('score', score.toString());
				lastUrlScore = score.toString();
			} else {
				currentUrl.searchParams.delete('score');
				lastUrlScore = '';
			}

			const compactData = encodeRuns($dungeonData.runs);
			if (compactData.length > 0) {
				currentUrl.searchParams.set('runs', compactData);
			} else {
				currentUrl.searchParams.delete('runs');
			}

			// Update tracking variables BEFORE URL change to prevent reactive interference
			lastUrlCharacter = '';

			updateAndSaveUrl(currentUrl, 'score data');
		} catch (err) {
			logClientError('keystoneTable', 'Failed to update URL with score', err);
		}
	}

	/**
	 * Writes what is on screen into the URL, so the share link, a reload and
	 * the saved state keep it. Used when the player comes back by a
	 * client-side link (the stores outlive the page) and after a failed import.
	 * A character's own runs are written as the character; edited rows or a
	 * planned target are written as runs, so the edits are not swapped for the
	 * character's Battle.net runs.
	 */
	function keepCurrentStateInUrl() {
		if (isLoadingFromUrl || isResetting || typeof window === 'undefined') return;
		const runs = $dungeonData.runs;
		if ($activeCharacter && runs === importedRuns) {
			updateUrlWithCharacter($activeCharacter);
		} else if (scoreGoal !== undefined) {
			updateUrlWithScore(scoreGoal);
		} else if (runs.some((r) => r.mythic_level > 0) || hasCalculatorParams()) {
			// An empty table clears a character the URL names but the screen does not show.
			updateUrlWithCurrentData();
		}
	}

	function hasCalculatorParams(): boolean {
		const params = latestUrl().searchParams;
		return ['char', 'region', 'realm', 'runs', 'score'].some((name) => params.has(name));
	}

	async function restoreSavedState() {
		if (page.data.session?.user) {
			try {
				const savedState = await currentState.load();
				const savedParams = savedState?.urlParams ?? '';
				// An empty saved state (after Reset) is nothing to restore.
				if (savedParams) {
					isLoadingFromUrl = true;
					try {
						const search = withTeamParamsFrom(savedParams, latestUrl().search);
						await replaceUrl(`${window.location.pathname}?${search}`);

						const params = new URLSearchParams(savedParams);
						const char = characterFromParams(params);
						if (char) {
							lastUrlCharacter = characterKey(char);
							await loadCharacterData(char);
						}

						const runs = params.get('runs');
						if (runs) loadRunsFromParam(runs);

						const score = parseTargetParam(params.get('score'));
						if (score !== null) {
							setScoreGoal(score);
							lastUrlScore = String(score);
						}

						toast.success('Restored saved state');
					} finally {
						// Clear loading flag after a delay to ensure everything is settled
						setTimeout(() => {
							isLoadingFromUrl = false;
						}, 200);
					}
					return;
				}
			} catch (error) {
				logClientError('keystoneTable', 'Failed to load saved state', error);
				toast.error('Failed to load saved state');
			}
		}
		keepCurrentStateInUrl();
	}

	onMount(async () => {
		// URL parameters take priority over saved state.
		const urlChar = characterFromParams(page.url.searchParams);
		const urlRuns = page.url.searchParams.get('runs');
		const urlScore = page.url.searchParams.get('score');

		if (urlChar || urlRuns || urlScore) {
			isLoadingFromUrl = true;

			try {
				if (urlChar) {
					lastUrlCharacter = characterKey(urlChar);
					await loadCharacterData(urlChar);
				} else {
					// A link without a character must not show one left from earlier.
					activeCharacter.set(null);
					wowSummaryStore.set(null);
				}
				if (urlRuns) {
					loadRunsFromParam(urlRuns);
				}
				if (urlScore) {
					lastUrlScore = urlScore;
					loadScoreFromUrl();
				}
			} catch (error) {
				logClientError('keystoneTable', 'Failed to load from URL', error);
			} finally {
				setTimeout(() => {
					isLoadingFromUrl = false;
				}, 200);
			}
			return;
		}

		await restoreSavedState();
	});

	async function shareRuns() {
		try {
			await navigator.clipboard.writeText(latestUrl().href);
			track('share_link');
			toast.success('Link copied.');
		} catch (err) {
			logClientError('keystoneTable', 'Failed to copy shareable URL', err);
			toast.error('Could not copy the link.');
		}
	}

	function triggerRowFeedback(i: number) {
		feedbackRow = i;
		totalPulse = true;
		if (rowFeedbackTimeout) clearTimeout(rowFeedbackTimeout);
		if (totalPulseTimeout) clearTimeout(totalPulseTimeout);
		rowFeedbackTimeout = setTimeout(() => {
			feedbackRow = null;
		}, 180);
		totalPulseTimeout = setTimeout(() => {
			totalPulse = false;
		}, 200);
	}

	function triggerPlanFeedback() {
		listPulse = true;
		totalPulse = true;
		if (listPulseTimeout) clearTimeout(listPulseTimeout);
		if (totalPulseTimeout) clearTimeout(totalPulseTimeout);
		listPulseTimeout = setTimeout(() => {
			listPulse = false;
		}, 220);
		totalPulseTimeout = setTimeout(() => {
			totalPulse = false;
		}, 220);
	}

	function incrementKeyLevel(i: number) {
		const run = $dungeonData.runs[i];
		if (!run || run.mythic_level >= MAX_KEY_LEVEL) return;
		dungeonData.update((data) => {
			const current = data.runs[i];
			const newLevel =
				current.mythic_level === 0 ? 2 : Math.min(MAX_KEY_LEVEL, current.mythic_level + 1);
			data.runs[i] = {
				...current,
				mythic_level: newLevel,
				score: scoreFormula(newLevel, current.num_keystone_upgrades)
			};
			data.runs = [...data.runs];
			return data;
		});
		triggerRowFeedback(i);
		setScoreGoal(undefined);
		updateUrlWithCurrentData();
	}

	function decrementKeyLevel(i: number) {
		dungeonData.update((data) => {
			const run = data.runs[i];
			let newLevel = run.mythic_level;
			if (run.mythic_level === 2) newLevel = 0;
			else if (run.mythic_level > 0) newLevel = run.mythic_level - 1;
			data.runs[i] = {
				...run,
				mythic_level: newLevel,
				score: newLevel > 0 ? scoreFormula(newLevel, run.num_keystone_upgrades) : 0
			};
			data.runs = [...data.runs];
			return data;
		});
		triggerRowFeedback(i);
		setScoreGoal(undefined);
		updateUrlWithCurrentData();
	}

	function setStars(i: number, newStars: number) {
		dungeonData.update((data) => {
			const run = data.runs[i];
			const stars = newStars + 1;
			data.runs[i] = {
				...run,
				num_keystone_upgrades: stars,
				score: scoreFormula(run.mythic_level, stars)
			};
			data.runs = [...data.runs];
			return data;
		});
		triggerRowFeedback(i);
		setScoreGoal(undefined);
		updateUrlWithCurrentData();
	}

	function selectDungeon(i: number, value: string) {
		dungeonData.update((data) => {
			data.runs = assignDungeon(data.runs, i, value);
			return data;
		});
		triggerRowFeedback(i);
		setScoreGoal(undefined);
		updateUrlWithCurrentData();
	}

	function resetRuns() {
		// Set flags to prevent URL updates while the table is cleared
		isLoadingFromUrl = true;
		isResetting = true;

		// Drop a character load still in flight and a save still waiting, so
		// neither brings the old state back after the reset.
		loadSeq++;
		loadingRuns = false;
		cancelSave();

		dungeonData.set(new Dungeons());
		activeCharacter.set(null);
		wowSummaryStore.set(null);
		setScoreGoal(undefined);

		lastUrlCharacter = '';
		lastUrlScore = '';

		if (typeof window !== 'undefined') {
			const currentUrl = latestUrl();
			currentUrl.searchParams.delete('runs');
			currentUrl.searchParams.delete('char');
			currentUrl.searchParams.delete('region');
			currentUrl.searchParams.delete('realm');
			currentUrl.searchParams.delete('score');
			replaceUrl(currentUrl).catch((err) =>
				logClientError('keystoneTable', 'Failed to update URL after reset', err)
			);

			// Persist a cleared state so saved-state restore doesn't resurrect
			// previous runs/character after reset.
			if (page.data.session?.user) {
				currentState.save('');
			}
		}

		setTimeout(() => {
			isLoadingFromUrl = false;
			isResetting = false;
		}, 100);
	}

	function calculateScore() {
		const target = scoreGoal;
		if (target === undefined || !Number.isFinite(target) || target <= 0) return;

		// The calculator plans no higher than MAX_PLANNABLE_SCORE (every dungeon at +29).
		// That is this page's choice, not a planner limit; setScoreGoal caps the goal there too.
		const runLevels = computeRunLevelsForScore(Math.min(target, MAX_PLANNABLE_SCORE), dungeonCount);

		// Apply everything in a single store update so Svelte notifies subscribers once
		dungeonData.update((data) => {
			const newRuns = [];
			for (let i = 0; i < dungeonCount; i++) {
				const lvl = runLevels[i] ?? 0;
				newRuns.push({
					...data.runs[i],
					dungeon: dungeons[i].value,
					short_name: dungeons[i].short_name,
					mythic_level: lvl,
					num_keystone_upgrades: 1,
					score: lvl > 0 ? scoreFormula(lvl, 1) : 0
				});
			}
			data.runs = newRuns;
			return data;
		});
		triggerPlanFeedback();

		updateUrlWithScore(target);
	}

	function onTargetInput(e: Event) {
		setScoreGoal(parseScoreInput((e.currentTarget as HTMLInputElement).value) ?? undefined);
		if (scoreGoal === undefined) {
			// Clearing the target also clears it from the URL and the saved
			// state, so it does not come back on reload. The runs stay.
			updateUrlWithScore(0);
			return;
		}
		calculateScore();
	}

	/**
	 * Score-target pills plan in place, so the team planner's params stay in
	 * the URL. The href stays for crawlers, new tabs and middle-clicks.
	 */
	function pickTarget(e: MouseEvent, score: number) {
		if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
		e.preventDefault();
		setScoreGoal(score);
		calculateScore();
	}

	// React to client-side navigation that names a character or a score.
	afterNavigate(({ to, type }) => {
		if (!to || type === 'enter') return;

		// `?char=…&region=…&realm=…` comes from the import form (a goto), from
		// the goal names in the goal tracker and from links on character pages.
		// The import form asks for a load even when the character is already
		// shown, so importing again fetches fresh runs.
		const char = characterFromParams(to.url.searchParams);
		if (char && (characterKey(char) !== lastUrlCharacter || type === 'goto')) {
			updateUrlWithCharacter(char);
			lastUrlCharacter = characterKey(char);
			void loadCharacterData(char);
		}

		const scoreParam = to.url.searchParams.get('score') ?? '';
		if (scoreParam === lastUrlScore) return;
		lastUrlScore = scoreParam;
		if (isLoadingFromUrl) return;
		const parsed = parseTargetParam(scoreParam);
		if (parsed !== null) {
			setScoreGoal(parsed);
			calculateScore();
		} else if (!scoreParam && scoreGoal !== undefined) {
			// Navigated away from a score target; clear the goal.
			setScoreGoal(undefined);
		}
	});

	// Derived UI state
	const delta = $derived(
		scoreGoal === undefined || !Number.isFinite(scoreGoal) ? null : goalDelta(totalScore, scoreGoal)
	);
	const hasCharacter = $derived(!!$wowSummaryStore);
	/** "<Guild>, Realm", or just the realm. */
	const characterPlace = $derived(
		$wowSummaryStore
			? [
					$wowSummaryStore.guild?.name ? `<${$wowSummaryStore.guild.name}>` : null,
					$wowSummaryStore.realm.name
				]
					.filter(Boolean)
					.join(', ')
			: ''
	);
	/** Where else on the site the loaded character can be taken. */
	const characterLinks = $derived.by(() => {
		if (!$activeCharacter) return null;
		const { region, realm, characterName: name } = $activeCharacter;
		return {
			character: characterPath(region, realm, name),
			gearing: `/gearing?${new URLSearchParams({ region, realm, name })}`,
			team: `/team?m=${encodeURIComponent(memberKey({ region, realm, name }))}`
		};
	});
	const activeRunCount = $derived($dungeonData.runs.filter((r) => r.mythic_level > 0).length);
	const hasAnyRun = $derived(activeRunCount > 0);
	const keyLevelSummary = $derived.by(() => {
		const levels = $dungeonData.runs.map((r) => r.mythic_level).filter((level) => level > 0);
		return levels
			.filter((level, i) => levels.indexOf(level) === i)
			.sort((a, b) => b - a)
			.map((level) => ({ level, count: levels.filter((l) => l === level).length }));
	});
	const portrait = $derived(
		$wowSummaryStore?.media?.assets?.find((asset) => asset.key === 'inset')?.value
	);

	const SCORE_TARGETS = [
		{ score: 1500, tier: 'Keystone Conqueror' },
		{ score: 2000, tier: 'Keystone Master' },
		{ score: 2500, tier: 'Keystone Hero' },
		{ score: 3000, tier: 'Keystone Legend' },
		{ score: 3400, tier: 'Keystone Myth' }
	];
</script>

<section class="workspace" aria-label="Score calculator">
	<!-- LEFT: table -->
	<div class="table-column">
		<div class="table-head">
			<h2 class="col-label">Dungeon plan</h2>
			<span class="loading-note" role="status">{loadingRuns ? 'Loading runs…' : ''}</span>
		</div>

		<div class="row-labels" aria-hidden="true">
			<span>Dungeon</span>
			<span>Level</span>
			<span>Stars</span>
			<span>Score</span>
		</div>

		<div class="rows" role="list" class:list-pulse={listPulse}>
			{#each $dungeonData.runs as run, i (i)}
				{@const active = run.mythic_level > 0}
				{@const rowName = run.dungeon || 'this row'}
				<div
					class="row"
					class:active
					class:feedback={feedbackRow === i}
					style={`--row-index: ${i};`}
					role="listitem"
				>
					<div class="row-dungeon">
						<DungeonCombobox
							{dungeons}
							selectedValue={run.dungeon}
							triggerId={`dungeon-combobox-trigger-${i}`}
							label={`Dungeon for row ${i + 1}`}
							onSelect={(newValue) => selectDungeon(i, newValue)}
						/>
					</div>

					<div class="row-stepper">
						<button
							type="button"
							class="step-btn"
							onclick={() => decrementKeyLevel(i)}
							aria-label={`Lower ${rowName} key level`}
							disabled={run.mythic_level === 0}
						>
							<ArrowDown class="h-5 w-5" />
						</button>
						<span class="step-value tabular">
							{#if run.mythic_level > 0}+{run.mythic_level}{:else}—{/if}
						</span>
						<button
							type="button"
							class="step-btn"
							onclick={() => incrementKeyLevel(i)}
							aria-label={`Raise ${rowName} key level`}
							disabled={run.mythic_level >= MAX_KEY_LEVEL}
						>
							<ArrowUp class="h-5 w-5" />
						</button>
					</div>

					<div class="row-stars" role="group" aria-label={`${rowName} stars`}>
						{#each Array(3) as _, j (j)}
							<button
								type="button"
								class="star-btn"
								class:filled={j < run.num_keystone_upgrades && active}
								onclick={() => setStars(i, j)}
								aria-label={j === 0 ? '1 star' : `${j + 1} stars`}
								aria-pressed={active && run.num_keystone_upgrades === j + 1}
								disabled={!active}
							>
								<Star class="h-5 w-5" />
							</button>
						{/each}
					</div>

					<div class="row-score tabular">
						{(run.score ?? 0).toFixed(0)}
					</div>
				</div>
			{/each}
		</div>

		<nav class="reward-targets" aria-label="Common score targets">
			<span class="reward-targets-label">Score targets</span>
			<ol class="reward-targets-list">
				{#each SCORE_TARGETS as target (target.score)}
					<li>
						<a
							href={`/rating-calculator?score=${target.score}`}
							onclick={(e) => pickTarget(e, target.score)}
						>
							<span class="tabular">{target.score}</span>
							<span class="reward-targets-tier">{target.tier}</span>
						</a>
					</li>
				{/each}
			</ol>
		</nav>
	</div>

	<!-- RIGHT: readout + controls -->
	<aside class="readout">
		<div class="readout-sticky">
			<div class="score-block" class:pulse={totalPulse}>
				<div class="score-top">
					<div class="score-main">
						<div class="score-label-row">
							<span class="field-label">Total score</span>
						</div>
						<div class="score-value tabular">
							<ScoreColor score={totalScore}>{totalScore.toFixed(0)}</ScoreColor>
						</div>
						{#if delta !== null && hasAnyRun}
							<div
								class="score-delta"
								class:positive={delta.reached}
								class:negative={!delta.reached}
							>
								{delta.text}
							</div>
						{/if}
					</div>

					{#if keyLevelSummary.length > 0}
						<div class="score-breakdown" role="group" aria-label="Keystone breakdown">
							{#each keyLevelSummary as item (`${item.level}-${item.count}`)}
								<div class="score-breakdown-row">
									<span class="score-breakdown-level tabular">+{item.level}</span>
									<span class="score-breakdown-bar" aria-hidden="true">
										{#each Array(item.count) as _, j (j)}
											<span class="score-breakdown-tick"></span>
										{/each}
									</span>
									<span class="score-breakdown-count tabular">x {item.count}</span>
								</div>
							{/each}
						</div>
					{/if}
				</div>
			</div>

			<div class="target-block">
				<label for="scoreTarget" class="field-label">Target score</label>
				<input
					class="target-input tabular"
					type="text"
					inputmode="numeric"
					id="scoreTarget"
					placeholder="e.g. 3200"
					value={scoreGoal ?? ''}
					oninput={onTargetInput}
					aria-describedby="scoreTargetHint"
				/>
				<p id="scoreTargetHint" class="field-hint">
					{#if scoreCapped}
						Highest plan is {MAX_PLANNABLE_SCORE}.
					{:else if scoreGoal === undefined && !hasAnyRun && !hasCharacter}
						Set a target or import a character to begin.
					{:else if scoreGoal !== undefined}
						Plan auto-generated for the current dungeon pool.
					{:else}
						Edit rows to tune, or set a target to auto-plan.
					{/if}
				</p>
			</div>

			<div class="actions">
				<button type="button" class="btn btn-primary" onclick={() => ($apiPopup = !$apiPopup)}>
					<UserRound class="h-4 w-4" />
					{hasCharacter ? 'Re-import character' : 'Import character'}
				</button>
				<button type="button" class="btn btn-ghost" onclick={shareRuns}>
					<LinkIcon class="h-4 w-4" />
					Copy share link
				</button>
				<button type="button" class="btn btn-quiet" onclick={resetRuns}>
					<RotateCcw class="h-4 w-4" />
					Reset
				</button>
			</div>

			<div class="character-panel">
				{#if $wowSummaryStore}
					<div class="character">
						{#if portrait}
							<img
								src={portrait}
								alt={`${$wowSummaryStore.name} character portrait`}
								class="character-portrait"
							/>
						{/if}
						<div class="character-meta">
							<div class="character-name">{$wowSummaryStore.name}</div>
							<div class="character-sub">
								{$wowSummaryStore.race.name}
								{$wowSummaryStore.active_spec?.name}
								{$wowSummaryStore.character_class.name}
							</div>
							<div class="character-sub">
								{characterPlace}
							</div>
						</div>
					</div>
					{#if characterLinks}
						<nav class="character-links" aria-label="More for this character">
							<a
								class="character-link"
								href={characterLinks.character}
								data-track-label="character"
							>
								Character page
							</a>
							<a class="character-link" href={characterLinks.gearing} data-track-label="gearing">
								Gear to farm
							</a>
							<a class="character-link" href={characterLinks.team} data-track-label="team">
								Plan with my group
							</a>
						</nav>
					{/if}
					{#if onSaveGoal && $activeCharacter && importedScore !== null}
						<GoalPrompt
							character={{ ...$activeCharacter, className: $wowSummaryStore.character_class.name }}
							score={importedScore}
							target={scoreGoal}
							{goals}
							onSave={onSaveGoal}
						/>
					{/if}
				{:else}
					<RecentCharacters {loadCharacter} />
				{/if}
			</div>
		</div>
	</aside>
</section>

<style>
	.workspace {
		display: grid;
		grid-template-columns: minmax(0, 1fr) minmax(280px, 360px);
		gap: clamp(24px, 3vw, 48px);
		align-items: start;
	}

	@media (max-width: 960px) {
		.workspace {
			grid-template-columns: 1fr;
		}

		.readout {
			order: -1;
		}
	}

	/* ---- Table column ---- */

	.table-column {
		min-width: 0;
		--level-col: 128px;
		--timer-col: 118px;
		--score-col: 72px;
	}

	.table-head {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: 16px;
		padding-bottom: 12px;
		border-bottom: 1px solid hsl(var(--border));
		margin-bottom: 8px;
	}

	.loading-note {
		font-family: var(--font-body);
		font-size: 0.8125rem;
		color: hsl(var(--muted-foreground));
	}

	.col-label {
		font-family: var(--font-body);
		font-size: 0.75rem;
		font-weight: 500;
		letter-spacing: 0.14em;
		text-transform: uppercase;
		color: hsl(var(--muted-foreground));
		margin: 0;
	}

	.row-labels {
		display: grid;
		grid-template-columns: minmax(0, 1fr) var(--level-col) var(--timer-col) var(--score-col);
		align-items: center;
		gap: clamp(10px, 1.4vw, 16px);
		padding: 8px 0 4px;
		font-family: var(--font-body);
		font-size: 0.6875rem;
		font-weight: 500;
		letter-spacing: 0.12em;
		text-transform: uppercase;
		color: hsl(var(--muted-foreground));
	}

	.row-labels span:not(:first-child) {
		text-align: center;
	}

	.row-labels span:last-child {
		text-align: right;
	}

	.rows {
		display: flex;
		flex-direction: column;
	}

	.reward-targets {
		margin-top: clamp(12px, 2vw, 18px);
		display: flex;
		flex-direction: column;
		gap: 8px;
	}

	.reward-targets-label {
		font-family: var(--font-body);
		font-size: 0.6875rem;
		font-weight: 500;
		letter-spacing: 0.14em;
		text-transform: uppercase;
		color: hsl(var(--muted-foreground));
	}

	.reward-targets-list {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
		list-style: none;
		margin: 0;
		padding: 0;
	}

	.reward-targets-list a {
		display: inline-flex;
		align-items: baseline;
		gap: 8px;
		padding: 8px 14px;
		border: 1px solid hsl(var(--border));
		border-radius: 999px;
		font-family: var(--font-body);
		font-size: 0.875rem;
		color: hsl(var(--foreground));
		text-decoration: none;
		transition:
			border-color 120ms ease,
			background-color 120ms ease;
	}

	.reward-targets-list a:hover,
	.reward-targets-list a:focus-visible {
		border-color: hsl(var(--primary));
		background: hsl(var(--primary) / 0.08);
		outline: none;
	}

	.reward-targets-tier {
		font-size: 0.75rem;
		color: hsl(var(--muted-foreground));
	}

	.row {
		display: grid;
		grid-template-columns: minmax(0, 1fr) var(--level-col) var(--timer-col) var(--score-col);
		align-items: center;
		gap: clamp(10px, 1.4vw, 16px);
		padding: 9px 0;
		border-bottom: 1px solid hsl(var(--border));
		transition:
			background-color 120ms cubic-bezier(0.25, 1, 0.5, 1),
			border-color 180ms cubic-bezier(0.25, 1, 0.5, 1);
	}

	.row.active {
		background-color: transparent;
	}

	.row.feedback {
		border-bottom-color: hsl(var(--primary) / 0.35);
	}

	.rows.list-pulse .row {
		border-bottom-color: hsl(var(--primary) / 0.22);
	}

	@media (max-width: 560px) {
		.table-head {
			align-items: flex-start;
			flex-direction: column;
			gap: 4px;
		}

		.row-labels {
			display: none;
		}

		.row {
			grid-template-columns: minmax(0, 1fr) auto;
			grid-template-areas:
				'dungeon score'
				'stepper stars';
			gap: 10px 16px;
			padding: 12px 0;
		}
		.row-dungeon {
			grid-area: dungeon;
		}
		.row-score {
			grid-area: score;
		}
		.row-stepper {
			grid-area: stepper;
		}
		.row-stars {
			grid-area: stars;
			justify-self: end;
		}
	}

	.row-dungeon :global(button) {
		width: 100%;
		justify-content: flex-start;
	}

	.row-stepper {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		padding: 2px;
		border: 1px solid hsl(var(--border));
		border-radius: 6px;
		background: hsl(var(--muted) / 0.28);
	}

	.step-btn {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 38px;
		height: 38px;
		border: none;
		background: transparent;
		color: hsl(var(--muted-foreground));
		border-radius: 4px;
		cursor: pointer;
		transition:
			background-color 120ms cubic-bezier(0.25, 1, 0.5, 1),
			color 120ms cubic-bezier(0.25, 1, 0.5, 1);
	}

	.step-btn:hover:not(:disabled) {
		background: hsl(var(--muted));
		color: hsl(var(--foreground));
	}

	.step-btn:focus-visible {
		outline: 2px solid hsl(var(--ring));
		outline-offset: 2px;
	}

	.step-btn:disabled {
		opacity: 0.35;
		cursor: not-allowed;
	}

	.step-value {
		min-width: 38px;
		text-align: center;
		font-family: var(--font-heading);
		font-size: 1.2rem;
		font-weight: 700;
		color: hsl(var(--foreground));
		font-variant-numeric: tabular-nums;
	}

	.row-stars {
		display: inline-flex;
		gap: 2px;
	}

	.star-btn {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 38px;
		height: 38px;
		border: none;
		background: transparent;
		color: hsl(var(--muted-foreground));
		cursor: pointer;
		border-radius: 4px;
		transition:
			color 120ms cubic-bezier(0.25, 1, 0.5, 1),
			transform 160ms cubic-bezier(0.16, 1, 0.3, 1);
	}

	.star-btn:hover:not(:disabled) {
		color: hsl(var(--foreground));
	}

	.star-btn.filled {
		color: hsl(var(--primary));
	}

	.star-btn.filled :global(svg) {
		fill: hsl(var(--primary));
	}

	.star-btn:focus-visible {
		outline: 2px solid hsl(var(--ring));
		outline-offset: 2px;
	}

	.star-btn:disabled {
		opacity: 0.3;
		cursor: not-allowed;
	}

	.row-score {
		font-family: var(--font-heading);
		font-weight: 700;
		font-size: 1.25rem;
		color: hsl(var(--foreground));
		text-align: right;
		font-variant-numeric: tabular-nums;
		transition: color 180ms cubic-bezier(0.25, 1, 0.5, 1);
	}

	.row:not(.active) .row-score {
		color: hsl(var(--muted-foreground));
		font-weight: 500;
	}

	/* ---- Readout column ---- */

	.readout {
		position: relative;
	}

	.readout-sticky {
		position: sticky;
		top: calc(var(--site-header-height) + 16px);
		display: flex;
		flex-direction: column;
		gap: 20px;
		padding: clamp(20px, 2.5vw, 28px);
		border: 1px solid hsl(var(--border));
		border-radius: 8px;
		background: hsl(var(--card));
		transition: border-color 180ms cubic-bezier(0.25, 1, 0.5, 1);
	}

	.readout-sticky:focus-within {
		border-color: hsl(var(--primary) / 0.4);
	}

	@media (max-width: 960px) {
		.readout-sticky {
			position: static;
		}
	}

	.character-panel {
		padding-top: 16px;
		border-top: 1px solid hsl(var(--border));
	}

	.character {
		display: flex;
		gap: 12px;
		align-items: center;
	}

	.character-portrait {
		width: 56px;
		height: 56px;
		border-radius: 6px;
		object-fit: cover;
	}

	.character-meta {
		display: flex;
		flex-direction: column;
		gap: 2px;
		min-width: 0;
	}

	.character-name {
		font-family: var(--font-heading);
		font-size: 1.125rem;
		font-weight: 700;
		color: hsl(var(--foreground));
		line-height: 1.1;
	}

	.character-sub {
		font-family: var(--font-body);
		font-size: 0.8125rem;
		color: hsl(var(--muted-foreground));
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.character-links {
		display: flex;
		flex-wrap: wrap;
		gap: 6px 16px;
		margin-top: 12px;
	}

	.character-link {
		font-family: var(--font-body);
		font-size: 0.8125rem;
		font-weight: 600;
		color: hsl(var(--link));
		text-decoration: underline;
		text-underline-offset: 3px;
		white-space: nowrap;
	}

	.score-block {
		display: flex;
		flex-direction: column;
		gap: 4px;
	}

	.score-top {
		display: grid;
		grid-template-columns: minmax(0, 1fr) minmax(0, 180px);
		align-items: start;
		gap: 12px;
	}

	.score-main {
		display: flex;
		flex-direction: column;
		gap: 4px;
		min-width: 0;
	}

	.score-label-row {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: 12px;
	}

	.field-label {
		font-family: var(--font-body);
		font-size: 0.75rem;
		font-weight: 500;
		letter-spacing: 0.08em;
		text-transform: uppercase;
		color: hsl(var(--muted-foreground));
	}

	.score-value {
		font-family: var(--font-heading);
		font-size: clamp(2.4rem, 4.5vw, 3rem);
		font-weight: 700;
		line-height: 1;
		letter-spacing: 0;
		color: hsl(var(--foreground));
		font-variant-numeric: tabular-nums;
		transform-origin: left center;
	}

	.score-delta {
		font-family: var(--font-body);
		font-size: 0.875rem;
		font-weight: 500;
		margin-top: 4px;
	}

	.score-delta.positive {
		color: hsl(var(--primary));
	}

	.score-delta.negative {
		color: hsl(var(--muted-foreground));
	}

	.score-block.pulse .score-value,
	.score-block.pulse .score-delta {
		color: hsl(var(--primary));
	}

	.score-breakdown {
		display: flex;
		flex-direction: column;
		gap: 4px;
		padding-top: 2px;
	}

	.score-breakdown-row {
		display: grid;
		grid-template-columns: 40px 1fr auto;
		align-items: center;
		gap: 10px;
	}

	.score-breakdown-level {
		font-family: var(--font-heading);
		font-size: 0.95rem;
		font-weight: 700;
		color: hsl(var(--foreground));
	}

	.score-breakdown-bar {
		display: inline-flex;
		gap: 3px;
		flex-wrap: wrap;
	}

	.score-breakdown-tick {
		display: inline-block;
		width: 14px;
		height: 7px;
		border-radius: 2px;
		background: hsl(var(--primary));
	}

	.score-breakdown-count {
		font-family: var(--font-body);
		font-size: 0.75rem;
		color: hsl(var(--muted-foreground));
		white-space: nowrap;
	}

	@media (max-width: 1180px) {
		.score-top {
			grid-template-columns: 1fr;
			gap: 10px;
		}
	}

	.target-block {
		display: flex;
		flex-direction: column;
		gap: 6px;
		padding-top: 16px;
		border-top: 1px solid hsl(var(--border));
	}

	.target-input {
		font-family: var(--font-heading);
		font-size: 1.75rem;
		font-weight: 700;
		line-height: 1;
		letter-spacing: 0;
		color: hsl(var(--foreground));
		background: transparent;
		border: none;
		border-bottom: 2px solid hsl(var(--border));
		min-height: 44px;
		padding: 6px 0;
		width: 100%;
		outline: none;
		transition: border-color 150ms cubic-bezier(0.25, 1, 0.5, 1);
		font-variant-numeric: tabular-nums;
	}

	.target-input:focus-visible {
		border-bottom-color: hsl(var(--primary));
	}

	.target-input::placeholder {
		color: hsl(var(--muted-foreground));
		font-weight: 500;
	}

	.field-hint {
		font-family: var(--font-body);
		font-size: 0.8125rem;
		color: hsl(var(--muted-foreground));
		margin: 0;
		line-height: 1.4;
	}

	.actions {
		display: flex;
		flex-direction: column;
		gap: 8px;
		padding-top: 16px;
		border-top: 1px solid hsl(var(--border));
	}

	.btn {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 8px;
		min-height: 44px;
		padding: 10px 14px;
		border-radius: 6px;
		font-family: var(--font-body);
		font-size: 0.875rem;
		font-weight: 500;
		cursor: pointer;
		border: 1px solid transparent;
		transition:
			background-color 150ms cubic-bezier(0.25, 1, 0.5, 1),
			color 150ms cubic-bezier(0.25, 1, 0.5, 1),
			border-color 150ms cubic-bezier(0.25, 1, 0.5, 1);
	}

	.btn:focus-visible {
		outline: 2px solid hsl(var(--ring));
		outline-offset: 2px;
	}

	.btn-primary {
		background: hsl(var(--primary));
		color: hsl(var(--primary-foreground));
	}

	.btn-primary:hover {
		background: hsl(var(--primary) / 0.9);
	}

	.btn-ghost {
		background: transparent;
		color: hsl(var(--foreground));
		border-color: hsl(var(--border));
	}

	.btn-ghost:hover {
		border-color: hsl(var(--foreground));
	}

	.btn-quiet {
		background: transparent;
		color: hsl(var(--muted-foreground));
		padding: 8px 10px;
		font-size: 0.8125rem;
	}

	.btn-quiet:hover {
		color: hsl(var(--foreground));
	}

	.tabular {
		font-variant-numeric: tabular-nums;
	}

	@media (prefers-reduced-motion: reduce) {
		.row,
		.readout-sticky,
		.step-btn,
		.star-btn,
		.btn,
		.target-input,
		.row-score {
			transition: none;
		}
	}
</style>
