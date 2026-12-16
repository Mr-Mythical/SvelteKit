<script lang="ts">
	import { page } from '$app/state';
	import { base } from '$app/paths';
	import { afterNavigate } from '$app/navigation';
	import { mode, toggleMode } from 'mode-watcher';
	import type { Session } from '@auth/core/types';
	import Sun from '@lucide/svelte/icons/sun';
	import Moon from '@lucide/svelte/icons/moon';
	import Menu from '@lucide/svelte/icons/menu';
	import X from '@lucide/svelte/icons/x';
	import Search from '@lucide/svelte/icons/search';
	import ChevronDown from '@lucide/svelte/icons/chevron-down';
	import AuthButton from '../authButton.svelte';
	import SiteSearch from './siteSearch.svelte';
	import ProfileMenu from './profileMenu.svelte';
	import { DISCORD_URL } from '$lib/data/addons';
	import { isNavActive, NAV_GROUPS, NAV_LINKS, type NavGroup } from '$lib/data/siteNav';

	type AppSession = Session & { user?: { battletag?: string } & NonNullable<Session['user']> };

	/** Matches the CSS breakpoint where the desktop nav and search field show. */
	const DESKTOP = '(min-width: 1024px)';

	let menuOpen = $state(false);
	let searchOpen = $state(false);
	let openGroup = $state<number | null>(null);
	let nav: HTMLElement | undefined = $state();
	let desktopSearch: ReturnType<typeof SiteSearch> | undefined = $state();
	let panelSearch: ReturnType<typeof SiteSearch> | undefined = $state();
	let searchButton: HTMLButtonElement | undefined = $state();
	let menuButton: HTMLButtonElement | undefined = $state();

	const pathname = $derived(page.url.pathname);
	const session = $derived(page.data.session as AppSession | null | undefined);
	const battletag = $derived(session?.user?.battletag ?? session?.user?.name ?? null);
	const supporter = $derived(Boolean(page.data.supporter));

	const groupActive = (group: NavGroup) =>
		group.links.some((link) => isNavActive(link.href, pathname));

	afterNavigate(() => {
		menuOpen = false;
		searchOpen = false;
		openGroup = null;
	});

	function closeAll() {
		menuOpen = false;
		searchOpen = false;
		openGroup = null;
	}

	function toggleMenu() {
		menuOpen = !menuOpen;
		searchOpen = false;
	}

	function toggleSearch() {
		searchOpen = !searchOpen;
		menuOpen = false;
	}

	function onWindowPointerDown(event: PointerEvent) {
		if (openGroup !== null && nav && !nav.contains(event.target as Node)) openGroup = null;
	}

	function onWindowKeydown(event: KeyboardEvent) {
		if (event.key === 'Escape' && openGroup !== null) {
			const button = document.getElementById(`nav-group-button-${openGroup}`);
			openGroup = null;
			button?.focus();
			return;
		}
		// The search field takes the first Escape to clear its text; once it is
		// empty (or focus is elsewhere), Escape closes the phone panel and puts
		// focus back on the button that opened it.
		if (event.key === 'Escape' && (menuOpen || searchOpen) && !event.defaultPrevented) {
			const button = searchOpen ? searchButton : menuButton;
			menuOpen = false;
			searchOpen = false;
			button?.focus();
			return;
		}
		// "/" jumps to the search, as on many sites, unless you are typing.
		if (event.key !== '/' || event.metaKey || event.ctrlKey || event.altKey) return;
		const target = event.target as HTMLElement | null;
		if (target?.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target?.tagName ?? '')) {
			return;
		}
		event.preventDefault();
		if (window.matchMedia(DESKTOP).matches) {
			desktopSearch?.focus();
		} else if (searchOpen) {
			// Already open: autofocus only runs when the panel opens, so focus it here.
			panelSearch?.focus();
		} else {
			searchOpen = true;
			menuOpen = false;
		}
	}

	function onNavFocusOut(event: FocusEvent) {
		if (openGroup !== null && !nav?.contains(event.relatedTarget as Node | null)) openGroup = null;
	}
</script>

<svelte:window onpointerdown={onWindowPointerDown} onkeydown={onWindowKeydown} />

<header class="site-header" class:is-open={menuOpen || searchOpen}>
	<div class="bar">
		<a href="/" class="brand" aria-label="Mr. Mythical home" onclick={closeAll}>
			<img
				src={`${base}/Logo64x64.webp`}
				srcset={`${base}/Logo40x40.webp 40w, ${base}/Logo64x64.webp 64w, ${base}/Logo128x128.webp 128w`}
				sizes="32px"
				alt=""
				width="32"
				height="32"
				class="brand-mark"
				loading="eager"
				decoding="async"
			/>
			<span class="brand-name">Mr. Mythical</span>
		</a>

		<nav class="nav-desktop" aria-label="Primary" bind:this={nav} onfocusout={onNavFocusOut}>
			<ul>
				{#each NAV_GROUPS as group, g (group.label)}
					<li class="group">
						<button
							type="button"
							id="nav-group-button-{g}"
							class="nav-link"
							class:is-active={groupActive(group)}
							aria-expanded={openGroup === g}
							aria-controls="nav-group-{g}"
							onclick={() => (openGroup = openGroup === g ? null : g)}
						>
							{group.label}
							<ChevronDown size={14} class="chevron" aria-hidden="true" />
						</button>
						<div class="group-pop" id="nav-group-{g}" hidden={openGroup !== g}>
							<ul>
								{#each group.links as link (link.href)}
									<li>
										<a
											href={link.href}
											class="group-link"
											class:is-active={isNavActive(link.href, pathname)}
											aria-current={isNavActive(link.href, pathname) ? 'page' : undefined}
											onclick={() => (openGroup = null)}
										>
											<span class="group-link-label">{link.label}</span>
											{#if link.description}
												<span class="group-link-description">{link.description}</span>
											{/if}
										</a>
									</li>
								{/each}
							</ul>
						</div>
					</li>
				{/each}
				{#each NAV_LINKS as link (link.href)}
					<li>
						<a
							href={link.href}
							class="nav-link"
							class:is-active={isNavActive(link.href, pathname)}
							aria-current={isNavActive(link.href, pathname) ? 'page' : undefined}
						>
							{link.label}
						</a>
					</li>
				{/each}
			</ul>
		</nav>

		<div class="bar-actions">
			<div class="search-desktop">
				<SiteSearch bind:this={desktopSearch} variant="header" />
			</div>

			<button
				bind:this={searchButton}
				type="button"
				class="icon-btn icon-btn--search"
				onclick={toggleSearch}
				aria-label={searchOpen ? 'Close search' : 'Search characters, guilds and teams'}
				aria-expanded={searchOpen}
				aria-controls="mobile-search"
			>
				{#if searchOpen}
					<X size={18} aria-hidden="true" />
				{:else}
					<Search size={18} aria-hidden="true" />
				{/if}
			</button>

			<a href={DISCORD_URL} class="discord-cta" target="_blank" rel="noopener noreferrer">
				Discord
			</a>

			<!-- A toggle named for one state, so "Dark theme, pressed" says what is on
			     and what pressing it does. -->
			<button
				type="button"
				class="icon-btn"
				onclick={toggleMode}
				aria-label="Dark theme"
				aria-pressed={mode.current === 'dark'}
			>
				<span class="icon-wrap icon-sun"><Sun size={18} aria-hidden="true" /></span>
				<span class="icon-wrap icon-moon"><Moon size={18} aria-hidden="true" /></span>
			</button>

			{#if session?.user && battletag}
				<div class="profile-slot">
					<ProfileMenu
						{battletag}
						{supporter}
						onopen={() => {
							menuOpen = false;
							searchOpen = false;
						}}
					/>
				</div>
			{:else}
				<div class="auth-slot">
					<AuthButton />
				</div>
			{/if}

			<button
				bind:this={menuButton}
				type="button"
				class="icon-btn icon-btn--menu"
				onclick={toggleMenu}
				aria-label={menuOpen ? 'Close menu' : 'Open menu'}
				aria-expanded={menuOpen}
				aria-controls="mobile-nav"
			>
				{#if menuOpen}
					<X size={18} aria-hidden="true" />
				{:else}
					<Menu size={18} aria-hidden="true" />
				{/if}
			</button>
		</div>
	</div>

	{#if searchOpen}
		<div class="mobile-panel" id="mobile-search">
			<SiteSearch bind:this={panelSearch} variant="panel" autofocus onnavigate={closeAll} />
		</div>
	{/if}

	{#if menuOpen}
		<div class="mobile-panel mobile" id="mobile-nav">
			<nav aria-label="Primary">
				{#each NAV_GROUPS as group, g (group.label)}
					<p class="mobile-group" id="mobile-group-{g}">{group.label}</p>
					<ul aria-labelledby="mobile-group-{g}">
						{#each group.links as link (link.href)}
							<li>
								<a
									href={link.href}
									class="mobile-link"
									class:is-active={isNavActive(link.href, pathname)}
									aria-current={isNavActive(link.href, pathname) ? 'page' : undefined}
									onclick={closeAll}
								>
									{link.label}
								</a>
							</li>
						{/each}
					</ul>
				{/each}
				<p class="mobile-group" id="mobile-group-more">More</p>
				<ul aria-labelledby="mobile-group-more">
					{#each [...NAV_LINKS, { href: '/about', label: 'About' }] as link (link.href)}
						<li>
							<a
								href={link.href}
								class="mobile-link"
								class:is-active={isNavActive(link.href, pathname)}
								aria-current={isNavActive(link.href, pathname) ? 'page' : undefined}
								onclick={closeAll}
							>
								{link.label}
							</a>
						</li>
					{/each}
					<li>
						<a
							href={DISCORD_URL}
							class="mobile-link mobile-link--discord"
							target="_blank"
							rel="noopener noreferrer"
							onclick={closeAll}
						>
							Join Discord
						</a>
					</li>
				</ul>
			</nav>
			{#if !session?.user}
				<div class="mobile-auth">
					<AuthButton mobile />
				</div>
			{/if}
		</div>
	{/if}
</header>

<style>
	.site-header {
		position: sticky;
		top: 0;
		z-index: 50;
		background: hsl(var(--background));
		border-bottom: 1px solid hsl(var(--border));
	}

	.bar {
		max-width: 1400px;
		margin: 0 auto;
		padding: 0 24px;
		height: 56px;
		display: grid;
		grid-template-columns: auto 1fr auto;
		align-items: center;
		gap: 24px;
	}

	@media (max-width: 720px) {
		.bar {
			padding: 0 16px;
			gap: 12px;
		}
	}

	/* ---- Brand ---- */

	.brand {
		display: inline-flex;
		align-items: center;
		gap: 10px;
		text-decoration: none;
		color: hsl(var(--foreground));
		border-radius: 6px;
		padding: 4px 6px;
		margin-left: -6px;
		min-width: 0;
	}

	.brand:focus-visible {
		outline: 2px solid hsl(var(--ring));
		outline-offset: 2px;
	}

	.brand-mark {
		width: 28px;
		height: 28px;
		border-radius: 6px;
		display: block;
		flex-shrink: 0;
	}

	.brand-name {
		font-family: var(--font-heading);
		font-weight: 700;
		font-size: 1.125rem;
		letter-spacing: -0.01em;
		line-height: 1;
		white-space: nowrap;
	}

	@media (max-width: 360px) {
		.brand-name {
			display: none;
		}
	}

	/* ---- Desktop nav ---- */

	.nav-desktop {
		justify-self: center;
	}

	.nav-desktop > ul {
		display: flex;
		gap: 2px;
		list-style: none;
		margin: 0;
		padding: 0;
	}

	.nav-link {
		appearance: none;
		background: transparent;
		border: 0;
		cursor: pointer;
		font-family: var(--font-body);
		font-size: 0.875rem;
		font-weight: 500;
		color: hsl(var(--muted-foreground));
		text-decoration: none;
		padding: 8px 12px;
		border-radius: 6px;
		display: inline-flex;
		align-items: center;
		gap: 4px;
		position: relative;
		transition: color 150ms cubic-bezier(0.25, 1, 0.5, 1);
	}

	.nav-link:hover,
	.nav-link[aria-expanded='true'] {
		color: hsl(var(--foreground));
	}

	.nav-link.is-active {
		color: hsl(var(--foreground));
		font-weight: 700;
	}

	.nav-link.is-active::after {
		content: '';
		position: absolute;
		left: 12px;
		right: 12px;
		bottom: 2px;
		height: 2px;
		background: hsl(var(--link));
		border-radius: 2px;
	}

	.nav-link:focus-visible {
		outline: 2px solid hsl(var(--ring));
		outline-offset: 2px;
	}

	.nav-link :global(.chevron) {
		transition: transform 150ms cubic-bezier(0.25, 1, 0.5, 1);
	}

	.nav-link[aria-expanded='true'] :global(.chevron) {
		transform: rotate(180deg);
	}

	.group {
		position: relative;
	}

	.group-pop {
		position: absolute;
		top: calc(100% + 8px);
		left: 0;
		z-index: 60;
		min-width: 270px;
		padding: 6px;
		background: hsl(var(--popover));
		border: 1px solid hsl(var(--border));
		border-radius: 10px;
		box-shadow: 0 12px 32px -12px hsl(0 0% 0% / 0.35);
	}

	.group-pop[hidden] {
		display: none;
	}

	.group-pop ul {
		list-style: none;
		margin: 0;
		padding: 0;
	}

	.group-link {
		display: flex;
		flex-direction: column;
		gap: 2px;
		padding: 8px 10px;
		border-radius: 6px;
		text-decoration: none;
		color: hsl(var(--foreground));
	}

	.group-link:hover,
	.group-link:focus-visible {
		background: hsl(var(--secondary));
	}

	/* The tint alone is too faint to find (about 1.3:1), so focus gets the ring too. */
	.group-link:focus-visible {
		outline: 2px solid hsl(var(--ring));
		outline-offset: -2px;
	}

	.group-link-label {
		font-size: 0.9rem;
		font-weight: 600;
	}

	.group-link.is-active .group-link-label {
		color: hsl(var(--link));
	}

	.group-link-description {
		font-size: 0.78rem;
		color: hsl(var(--muted-foreground));
	}

	/* ---- Right cluster ---- */

	.bar-actions {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		justify-self: end;
	}

	.search-desktop {
		width: 210px;
		margin-right: 4px;
	}

	@media (min-width: 1280px) {
		.search-desktop {
			width: 250px;
		}
	}

	.discord-cta {
		font-family: var(--font-body);
		font-size: 0.8125rem;
		font-weight: 600;
		color: hsl(var(--background));
		background: hsl(var(--link));
		text-decoration: none;
		padding: 7px 12px;
		border-radius: 6px;
		line-height: 1;
		transition:
			background-color 150ms cubic-bezier(0.25, 1, 0.5, 1),
			opacity 150ms cubic-bezier(0.25, 1, 0.5, 1);
	}

	.discord-cta:hover {
		opacity: 0.9;
	}

	.discord-cta:focus-visible {
		outline: 2px solid hsl(var(--ring));
		outline-offset: 2px;
	}

	@media (max-width: 480px) {
		.discord-cta {
			display: none;
		}
	}

	.icon-btn {
		appearance: none;
		background: transparent;
		border: 1px solid transparent;
		width: 36px;
		height: 36px;
		border-radius: 6px;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		color: hsl(var(--foreground));
		cursor: pointer;
		padding: 0;
		transition:
			background-color 150ms cubic-bezier(0.25, 1, 0.5, 1),
			color 150ms cubic-bezier(0.25, 1, 0.5, 1);
	}

	.icon-btn:hover,
	.icon-btn[aria-expanded='true'] {
		background: hsl(var(--secondary));
	}

	.icon-btn:focus-visible {
		outline: 2px solid hsl(var(--ring));
		outline-offset: 2px;
	}

	.icon-wrap {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		line-height: 0;
	}

	.icon-moon {
		display: none;
	}

	:global(.dark) .icon-sun {
		display: none;
	}

	:global(.dark) .icon-moon {
		display: inline-flex;
	}

	/* Desktop shows the nav, search field and profile menu; smaller screens get
	   the search button and the menu instead. */
	@media (min-width: 1024px) {
		.icon-btn--search,
		.icon-btn--menu,
		.mobile-panel {
			display: none;
		}

		.auth-slot,
		.profile-slot {
			margin-left: 4px;
		}
	}

	@media (max-width: 1023.98px) {
		.nav-desktop,
		.search-desktop,
		.auth-slot {
			display: none;
		}
	}

	/* ---- Phone search and menu ---- */

	.mobile-panel {
		border-top: 1px solid hsl(var(--border));
		background: hsl(var(--background));
		padding: 12px 16px 16px;
		max-height: calc(100dvh - 57px);
		overflow-y: auto;
		overscroll-behavior: contain;
	}

	.mobile ul {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
	}

	.mobile-group {
		margin: 12px 8px 2px;
		font-family: var(--font-body);
		font-size: 0.7rem;
		font-weight: 600;
		letter-spacing: 0.12em;
		text-transform: uppercase;
		color: hsl(var(--muted-foreground));
	}

	.mobile-group:first-child {
		margin-top: 0;
	}

	.mobile-link {
		font-family: var(--font-body);
		font-size: 1rem;
		font-weight: 500;
		color: hsl(var(--foreground));
		text-decoration: none;
		padding: 11px 10px;
		border-radius: 6px;
		display: block;
	}

	.mobile-link:hover,
	.mobile-link:focus-visible {
		background: hsl(var(--secondary));
	}

	/* A ring, so focus never looks like the current-page tint. */
	.mobile-link:focus-visible {
		outline: 2px solid hsl(var(--ring));
		outline-offset: -2px;
	}

	/* The page you're on: a bar and a tint, not the Discord link's colour. */
	.mobile-link.is-active {
		font-weight: 700;
		background: hsl(var(--secondary));
		box-shadow: inset 3px 0 0 hsl(var(--link));
	}

	.mobile-link--discord {
		font-weight: 700;
		color: hsl(var(--link));
	}

	.mobile-auth {
		margin-top: 12px;
		padding-top: 4px;
		border-top: 1px solid hsl(var(--border));
	}

	@media (prefers-reduced-motion: reduce) {
		.nav-link,
		.nav-link :global(.chevron),
		.icon-btn,
		.discord-cta {
			transition: none;
		}
	}
</style>
