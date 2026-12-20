<script lang="ts" module>
	import type { SearchResult } from '$lib/calculations/siteSearch';

	// Results per query for this visit, shared by every search box on the page.
	// A plain Map on purpose: nothing renders from it directly, so it needs no
	// reactivity.
	// eslint-disable-next-line svelte/prefer-svelte-reactivity -- a cache, not state
	const cache = new Map<string, SearchResult[]>();
</script>

<script lang="ts">
	import { goto } from '$app/navigation';
	import Search from '@lucide/svelte/icons/search';
	import X from '@lucide/svelte/icons/x';
	import Shield from '@lucide/svelte/icons/shield';
	import Users from '@lucide/svelte/icons/users';
	import Loader2 from '@lucide/svelte/icons/loader-2';
	import { classColorVar } from '$lib/ui/classColors';
	import ScoreColor from '../scoreColor.svelte';
	import { regionForTimeZone, type SearchResponse } from '$lib/calculations/siteSearch';
	import { track } from '$lib/analytics/client';

	interface Props {
		/** header: compact field; panel: full width with results in place (phones). */
		variant?: 'header' | 'panel';
		autofocus?: boolean;
		/** Called when a result is opened, e.g. to close the phone panel. */
		onnavigate?: () => void;
	}

	let { variant = 'header', autofocus = false, onnavigate }: Props = $props();

	const uid = $props.id();
	const inputId = `${uid}-input`;
	const listId = `${uid}-list`;
	const statusId = `${uid}-status`;
	const optionId = (i: number) => `${uid}-option-${i}`;

	const placeholders = {
		header: 'Character or guild',
		panel: 'Character, guild or Raider.IO link'
	};

	let input: HTMLInputElement | undefined = $state();
	let root: HTMLDivElement | undefined = $state();
	let query = $state('');
	let results = $state<SearchResult[]>([]);
	/** The query `results` answer. */
	let answered = $state('');
	let loading = $state(false);
	let failed = $state(false);
	let open = $state(false);
	let active = $state(-1);
	/**
	 * The query Enter was pressed for while its results were still loading.
	 * Only that query's results are opened, never a later one's.
	 */
	let enterFor: string | null = null;
	let timer: ReturnType<typeof setTimeout> | undefined;
	let controller: AbortController | null = null;

	const trimmed = $derived(query.trim());
	const current = $derived(trimmed.length >= 2 && answered === trimmed);
	const region =
		typeof Intl !== 'undefined'
			? regionForTimeZone(Intl.DateTimeFormat().resolvedOptions().timeZone)
			: null;

	export function focus(): void {
		input?.focus();
	}

	$effect(() => {
		if (autofocus) input?.focus();
	});

	$effect(() => {
		const q = trimmed;
		clearTimeout(timer);
		timer = undefined;
		if (q.length < 2) {
			controller?.abort();
			loading = false;
			enterFor = null;
			return;
		}
		const cached = cache.get(q.toLowerCase());
		if (cached) {
			show(q, cached);
			return;
		}
		// A new query gets a fresh try: an earlier failure says nothing about it.
		failed = false;
		loading = true;
		timer = setTimeout(() => {
			timer = undefined;
			void run(q);
		}, 160);
		return () => clearTimeout(timer);
	});

	$effect(() => {
		if (active >= 0)
			document.getElementById(optionId(active))?.scrollIntoView({ block: 'nearest' });
	});

	function show(q: string, list: SearchResult[]): void {
		results = list;
		answered = q;
		failed = false;
		loading = false;
		active = list.length ? 0 : -1;
		if (enterFor !== null) {
			const confirmed = enterFor === q;
			enterFor = null;
			if (confirmed && list[0]) choose(list[0]);
		}
	}

	async function run(q: string): Promise<void> {
		controller?.abort();
		controller = new AbortController();
		// Built and read once here to make the URL; it is not state.
		// eslint-disable-next-line svelte/prefer-svelte-reactivity -- a local value
		const params = new URLSearchParams({ q });
		if (region) params.set('r', region);
		try {
			const response = await fetch(`/api/search?${params}`, { signal: controller.signal });
			if (!response.ok) throw new Error(`search failed: ${response.status}`);
			const body = (await response.json()) as SearchResponse;
			cache.set(q.toLowerCase(), body.results);
			if (trimmed === q) show(q, body.results);
		} catch (error) {
			if ((error as Error).name === 'AbortError' || trimmed !== q) return;
			results = [];
			answered = q;
			failed = true;
			loading = false;
			enterFor = null;
		}
	}

	function choose(result: SearchResult): void {
		track('site_search', `${result.type}:${variant}`);
		open = false;
		query = '';
		results = [];
		answered = '';
		input?.blur();
		onnavigate?.();
		void goto(result.href);
	}

	function onkeydown(event: KeyboardEvent): void {
		if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
			event.preventDefault();
			open = true;
			if (!current || !results.length) return;
			const step = event.key === 'ArrowDown' ? 1 : -1;
			active = (active + step + results.length) % results.length;
		} else if (event.key === 'Enter') {
			event.preventDefault();
			if (current && results.length) {
				choose(results[Math.max(active, 0)]);
			} else if (trimmed.length >= 2 && !failed) {
				// Still searching: open the first result once it arrives.
				enterFor = trimmed;
				if (timer) {
					clearTimeout(timer);
					timer = undefined;
					void run(trimmed);
				}
			}
		} else if (event.key === 'Escape') {
			if (open && trimmed) {
				event.preventDefault();
				open = false;
				// Escape cancels: an Enter pressed while results loaded no longer counts.
				enterFor = null;
			} else if (query) {
				event.preventDefault();
				query = '';
				enterFor = null;
			} else {
				input?.blur();
			}
		}
	}

	function onOptionClick(event: MouseEvent, result: SearchResult): void {
		// Let the browser open new tabs and windows itself.
		if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
			return;
		event.preventDefault();
		choose(result);
	}

	function onfocusout(event: FocusEvent): void {
		if (!root?.contains(event.relatedTarget as Node | null)) {
			open = false;
			// Leaving the search drops a pending Enter, so a late answer can't
			// pull the visitor away from wherever they went next.
			enterFor = null;
		}
	}

	function onWindowPointerDown(event: PointerEvent): void {
		if (open && root && !root.contains(event.target as Node)) open = false;
	}

	function clear(): void {
		enterFor = null;
		query = '';
		results = [];
		answered = '';
		input?.focus();
	}

	function detail(result: SearchResult): string {
		const where = [result.realmName, result.region?.toUpperCase()].filter(Boolean).join(' · ');
		if (result.type === 'guild') return `Guild · ${where}`;
		if (result.type === 'team') {
			return `Saved team · ${result.members} ${result.members === 1 ? 'player' : 'players'}`;
		}
		return where;
	}

	const showPopup = $derived(open && (variant === 'panel' || trimmed.length > 0));
</script>

<svelte:window onpointerdown={onWindowPointerDown} />

<div class="site-search site-search--{variant}" bind:this={root} {onfocusout}>
	<form role="search" class="field" onsubmit={(event) => event.preventDefault()}>
		<label class="sr-only" for={inputId}>Search characters, guilds and saved teams</label>
		<Search size={16} class="field-icon" aria-hidden="true" />
		<input
			bind:this={input}
			bind:value={query}
			id={inputId}
			type="search"
			role="combobox"
			aria-autocomplete="list"
			aria-expanded={showPopup && current && results.length > 0}
			aria-controls={listId}
			aria-activedescendant={showPopup && current && active >= 0 ? optionId(active) : undefined}
			aria-describedby={statusId}
			placeholder={placeholders[variant]}
			autocomplete="off"
			autocapitalize="off"
			spellcheck={false}
			enterkeyhint="go"
			maxlength={200}
			onfocus={() => (open = true)}
			oninput={() => (open = true)}
			{onkeydown}
		/>
		{#if loading && trimmed.length >= 2}
			<Loader2 size={16} class="field-spin" aria-hidden="true" />
		{:else if query}
			<button type="button" class="field-clear" aria-label="Clear search" onclick={clear}>
				<X size={14} aria-hidden="true" />
			</button>
		{:else if variant === 'header'}
			<kbd class="field-key" aria-hidden="true" title="Press / to search">/</kbd>
		{/if}
	</form>

	<!-- Clicking in the popup must not take focus from the field: Safari does not
	     focus a plain link on mousedown, so the field's focusout would close the
	     popup before the click reached the character or guild lookup link. -->
	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<div class="popup" class:is-open={showPopup} onmousedown={(event) => event.preventDefault()}>
		<ul id={listId} role="listbox" aria-label="Search results" class="options">
			{#if showPopup && current}
				{#each results as result, i (result.href)}
					<li role="presentation">
						<a
							id={optionId(i)}
							role="option"
							aria-selected={i === active}
							href={result.href}
							class="option"
							class:is-active={i === active}
							tabindex="-1"
							onclick={(event) => onOptionClick(event, result)}
							onpointermove={() => (active = i)}
						>
							<span class="option-icon" aria-hidden="true">
								{#if result.type === 'character'}
									<span
										class="dot"
										style:background={classColorVar(
											result.className,
											'hsl(var(--muted-foreground))'
										)}
									></span>
								{:else if result.type === 'guild'}
									<Shield size={14} />
								{:else}
									<Users size={14} />
								{/if}
							</span>
							<span class="option-main">
								<span
									class="option-name"
									style:color={result.type === 'character'
										? classColorVar(result.className, 'inherit')
										: undefined}
								>
									{result.name}
								</span>
								<span class="option-detail">{detail(result)}</span>
							</span>
							{#if result.score}
								<span class="option-score">
									<ScoreColor score={result.score}>
										{Math.round(result.score).toLocaleString('en-US')}
									</ScoreColor>
								</span>
							{:else if result.lookup}
								<span class="option-tag">Look up</span>
							{/if}
						</a>
					</li>
				{/each}
			{/if}
		</ul>
		<p id={statusId} class="status" aria-live="polite">
			{#if !showPopup}
				<!-- Nothing to announce while closed. -->
			{:else if trimmed.length < 2}
				Type a character or guild name, or paste a team link. <span class="status-example">
					Thrall-TarrenMill, Pugs Anonymous, or a Raider.IO or Armory link.
				</span>
			{:else if failed && current}
				Search isn't available right now. Try again in a moment.
			{:else if current && results.length === 0}
				Nothing found for “{trimmed}”. Add the realm, like Name-Realm.
			{:else if !current}
				Searching…
			{/if}
		</p>
		{#if showPopup}
			<p class="foot">
				By realm: <a href="/character" onclick={() => (open = false)}>character lookup</a> ·
				<a href="/guild" onclick={() => (open = false)}>guild lookup</a>
			</p>
		{/if}
	</div>
</div>

<style>
	.site-search {
		position: relative;
		min-width: 0;
	}

	.field {
		position: relative;
		display: flex;
		align-items: center;
	}

	.field :global(.field-icon) {
		position: absolute;
		left: 10px;
		color: hsl(var(--muted-foreground));
		pointer-events: none;
	}

	input {
		width: 100%;
		height: 36px;
		padding: 0 34px 0 32px;
		border: 1px solid hsl(var(--border));
		border-radius: 8px;
		background: hsl(var(--background));
		color: hsl(var(--foreground));
		font-family: var(--font-body);
		font-size: 0.875rem;
		transition:
			border-color 150ms cubic-bezier(0.25, 1, 0.5, 1),
			box-shadow 150ms cubic-bezier(0.25, 1, 0.5, 1);
	}

	input::placeholder {
		color: hsl(var(--muted-foreground));
	}

	input::-webkit-search-cancel-button {
		appearance: none;
	}

	input:focus {
		outline: none;
		border-color: hsl(var(--ring));
		box-shadow: 0 0 0 2px hsl(var(--ring) / 0.25);
	}

	.field :global(.field-spin) {
		position: absolute;
		right: 10px;
		color: hsl(var(--muted-foreground));
		animation: spin 1s linear infinite;
	}

	.field-clear {
		position: absolute;
		right: 6px;
		width: 24px;
		height: 24px;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		border: 0;
		border-radius: 6px;
		background: transparent;
		color: hsl(var(--muted-foreground));
		cursor: pointer;
	}

	.field-clear:hover {
		background: hsl(var(--secondary));
		color: hsl(var(--foreground));
	}

	.field-key {
		position: absolute;
		right: 8px;
		min-width: 20px;
		padding: 1px 6px;
		border: 1px solid hsl(var(--border));
		border-radius: 4px;
		font-family: var(--font-body);
		font-size: 0.75rem;
		line-height: 1.3;
		text-align: center;
		color: hsl(var(--muted-foreground));
		pointer-events: none;
	}

	input:focus ~ .field-key {
		display: none;
	}

	/* ---- Results ---- */

	.popup {
		display: none;
	}

	.popup.is-open {
		display: block;
	}

	.site-search--header .popup {
		position: absolute;
		top: calc(100% + 6px);
		right: 0;
		width: min(400px, calc(100vw - 32px));
		z-index: 60;
		background: hsl(var(--popover));
		border: 1px solid hsl(var(--border));
		border-radius: 10px;
		box-shadow: 0 12px 32px -12px hsl(0 0% 0% / 0.35);
		padding: 6px;
	}

	.site-search--panel .popup {
		margin-top: 8px;
	}

	.options {
		list-style: none;
		margin: 0;
		padding: 0;
		max-height: min(420px, 60vh);
		overflow-y: auto;
	}

	.site-search--panel .options {
		max-height: none;
	}

	.option {
		display: flex;
		align-items: center;
		gap: 10px;
		padding: 8px 10px;
		border-radius: 6px;
		color: hsl(var(--foreground));
		text-decoration: none;
	}

	.option.is-active {
		background: hsl(var(--secondary));
	}

	.option-icon {
		flex: 0 0 16px;
		display: inline-flex;
		justify-content: center;
		color: hsl(var(--muted-foreground));
	}

	.dot {
		width: 9px;
		height: 9px;
		border-radius: 50%;
	}

	.option-main {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
	}

	.option-name {
		font-weight: 600;
		font-size: 0.9rem;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.option-detail {
		font-size: 0.75rem;
		color: hsl(var(--muted-foreground));
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.option-score {
		font-variant-numeric: tabular-nums;
		font-size: 0.85rem;
		font-weight: 600;
	}

	.option-tag {
		font-size: 0.7rem;
		font-weight: 600;
		text-transform: uppercase;
		letter-spacing: 0.04em;
		color: hsl(var(--muted-foreground));
		border: 1px solid hsl(var(--border));
		border-radius: 4px;
		padding: 1px 5px;
	}

	.status {
		margin: 0;
		padding: 6px 10px;
		font-size: 0.8rem;
		color: hsl(var(--muted-foreground));
	}

	.status:empty {
		display: none;
	}

	.status-example {
		display: block;
		margin-top: 2px;
	}

	.foot {
		margin: 4px 0 0;
		padding: 8px 10px 4px;
		border-top: 1px solid hsl(var(--border));
		font-size: 0.75rem;
		color: hsl(var(--muted-foreground));
	}

	.foot a {
		color: hsl(var(--link));
		text-decoration: none;
		font-weight: 600;
	}

	.foot a:hover {
		text-decoration: underline;
	}

	/* ---- Variants ---- */

	.site-search--panel input {
		height: 44px;
		font-size: 1rem;
	}

	@keyframes spin {
		to {
			transform: rotate(360deg);
		}
	}

	@media (prefers-reduced-motion: reduce) {
		input {
			transition: none;
		}

		.field :global(.field-spin) {
			animation: none;
		}
	}
</style>
