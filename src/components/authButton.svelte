<script lang="ts">
	import { signIn, signOut } from '@auth/sveltekit/client';
	import { page } from '$app/state';
	import { fly, fade, scale } from 'svelte/transition';
	import { quintOut } from 'svelte/easing';
	import Button from '$lib/components/ui/button/button.svelte';
	import LogIn from '@lucide/svelte/icons/log-in';
	import LogOut from '@lucide/svelte/icons/log-out';
	import User from '@lucide/svelte/icons/user';
	import Loader2 from '@lucide/svelte/icons/loader-2';
	import { logClientError } from '$lib/clientLog';
	import { track } from '$lib/analytics/client';
	import type { Session } from '@auth/core/types';

	type AppSession = Session & {
		accessToken?: string;
		user?: { battletag?: string } & NonNullable<Session['user']>;
	};

	interface Props {
		mobile?: boolean;
	}

	let { mobile = false }: Props = $props();

	let isSigningIn = $state(false);
	let isSigningOut = $state(false);

	let session = $derived(page.data.session as AppSession | undefined);
	let userBattletag = $derived(session?.user?.battletag ?? null);
	let isLoading = $derived(isSigningIn || isSigningOut);

	// Check if we're in the middle of an OAuth flow
	$effect(() => {
		if (typeof window !== 'undefined') {
			const urlParams = new URLSearchParams(window.location.search);
			// If we have OAuth callback parameters, we're returning from Battle.net
			if (urlParams.has('code') || urlParams.has('state')) {
				isSigningIn = true;
			}
			// Reset loading state once we have a session (sign-in complete)
			if (session?.user && isSigningIn) {
				isSigningIn = false;
			}
			// Reset loading state once session is cleared (sign-out complete)
			if (!session?.user && isSigningOut) {
				isSigningOut = false;
			}
		}
	});

	async function handleSignIn() {
		track('sign_in_click', 'header');
		isSigningIn = true;
		try {
			// Note: signIn redirects to Battle.net, so this won't return until page reload
			await signIn('battlenet');
		} catch (error) {
			logClientError('authButton', 'Sign in failed before redirect', error);
			// Only reset loading state if there's an error (redirect failed)
			isSigningIn = false;
		}
		// Don't reset isSigningIn here - the page will redirect/reload
	}

	async function handleSignOut() {
		isSigningOut = true;
		try {
			// Note: signOut may redirect/reload, so this might not return
			await signOut();
		} catch (error) {
			logClientError('authButton', 'Sign out failed', error);
			// Only reset loading state if there's an error
			isSigningOut = false;
		}
		// Don't reset isSigningOut here - let the session reactivity handle it
	}
</script>

{#if mobile}
	<!-- Mobile menu styling -->
	{#if session?.user}
		<div
			class="border-border flex flex-col gap-2 border-t px-4 py-2"
			in:fly={{ y: -10, duration: 300, easing: quintOut }}
			out:fly={{ y: -10, duration: 200 }}
		>
			<div class="text-muted-foreground flex items-center gap-2 text-sm">
				<div class="relative">
					<User class="h-4 w-4" />
				</div>
				<span class="animate-fade-in">{userBattletag || session.user.name}</span>
			</div>
			<Button
				variant="destructive"
				size="sm"
				onclick={handleSignOut}
				disabled={isSigningOut}
				class="w-full justify-center transition-all duration-200 hover:scale-[0.98] active:scale-95"
			>
				{#if isSigningOut}
					<Loader2 class="mr-2 h-4 w-4 animate-spin" />
					Signing out...
				{:else}
					<LogOut class="mr-2 h-4 w-4" />
					Sign Out
				{/if}
			</Button>
		</div>
	{:else}
		<div
			class="border-border border-t px-4 py-2"
			in:fly={{ y: 10, duration: 300, easing: quintOut }}
			out:fly={{ y: 10, duration: 200 }}
		>
			<Button
				variant="default"
				size="sm"
				onclick={handleSignIn}
				disabled={isSigningIn}
				class="w-full justify-center"
			>
				{#if isSigningIn}
					<Loader2 class="mr-2 h-4 w-4 animate-spin" />
					Redirecting to Battle.net...
				{:else}
					<LogIn class="mr-2 h-4 w-4" />
					Sign in with Battle.net
				{/if}
			</Button>
		</div>
	{/if}
{:else}
	<!-- Desktop styling -->
	<div class="flex items-center gap-3">
		{#if session?.user}
			<div
				class="flex items-center gap-3"
				in:fly={{ x: 20, duration: 400, easing: quintOut }}
				out:fly={{ x: 20, duration: 200 }}
			>
				<div class="hidden items-center gap-2 text-sm md:flex">
					<div class="relative">
						<User class="text-muted-foreground h-4 w-4" />
					</div>
					<span class="animate-fade-in text-foreground">
						<span class="text-primary font-semibold">{userBattletag || session.user.name}</span>
					</span>
				</div>
				<div class="animate-fade-in text-muted-foreground text-xs md:hidden">
					{userBattletag || session.user.name}
				</div>
				<Button
					variant="destructive"
					size="sm"
					onclick={handleSignOut}
					disabled={isSigningOut}
					class="flex items-center gap-1.5 transition-all duration-200 hover:scale-[0.98] active:scale-95"
				>
					{#if isSigningOut}
						<Loader2 class="h-4 w-4 animate-spin" />
						<span class="hidden md:inline">Signing out...</span>
					{:else}
						<LogOut class="h-4 w-4" />
						<span class="hidden md:inline">Sign Out</span>
					{/if}
				</Button>
			</div>
		{:else}
			<div in:fly={{ x: -20, duration: 400, easing: quintOut }} out:fly={{ x: -20, duration: 200 }}>
				<Button
					variant="default"
					size="sm"
					onclick={handleSignIn}
					disabled={isSigningIn}
					class="flex items-center gap-2 disabled:cursor-not-allowed disabled:opacity-70"
				>
					{#if isSigningIn}
						<Loader2 class="h-4 w-4 animate-spin" />
						<span class="hidden md:inline">Redirecting to Battle.net...</span>
						<span class="md:hidden">Redirecting...</span>
					{:else}
						<LogIn class="h-4 w-4" />
						<span class="hidden md:inline">Sign in with Battle.net</span>
						<span class="md:hidden">Sign In</span>
					{/if}
				</Button>
			</div>
		{/if}
	</div>
{/if}

<style>
	@keyframes fade-in {
		from {
			opacity: 0;
			transform: translateY(-5px);
		}
		to {
			opacity: 1;
			transform: translateY(0);
		}
	}

	.animate-fade-in {
		animation: fade-in 0.3s ease-out;
	}
</style>
