<script lang="ts">
	import { signIn } from '@auth/sveltekit/client';
	import { page } from '$app/state';
	import Button from '$lib/components/ui/button/button.svelte';
	import LogIn from '@lucide/svelte/icons/log-in';
	import Loader2 from '@lucide/svelte/icons/loader-2';
	import { logClientError } from '$lib/clientLog';
	import { track } from '$lib/analytics/client';

	// Sign-in button for the header and the phone menu. Signed-in visitors get
	// the profile menu instead (layout/profileMenu.svelte).

	interface Props {
		mobile?: boolean;
	}

	let { mobile = false }: Props = $props();

	let isSigningIn = $state(false);
	const signedIn = $derived(Boolean(page.data.session?.user));

	// Returning from Battle.net: show the spinner until the session arrives.
	$effect(() => {
		const params = new URLSearchParams(window.location.search);
		if (params.has('code') || params.has('state')) isSigningIn = true;
		if (signedIn && isSigningIn) isSigningIn = false;
	});

	async function handleSignIn() {
		track('sign_in_click', 'header');
		isSigningIn = true;
		try {
			// Redirects to Battle.net, so this only returns if the redirect failed.
			await signIn('battlenet');
		} catch (error) {
			logClientError('authButton', 'Sign in failed before redirect', error);
			isSigningIn = false;
		}
	}
</script>

{#if !signedIn}
	<Button
		variant="default"
		size="sm"
		onclick={handleSignIn}
		disabled={isSigningIn}
		class={mobile
			? 'w-full justify-center'
			: 'flex items-center gap-2 disabled:cursor-not-allowed disabled:opacity-70'}
	>
		{#if isSigningIn}
			<Loader2 class="h-4 w-4 animate-spin" />
			Redirecting…
		{:else}
			<LogIn class="h-4 w-4" />
			{#if mobile}
				Sign in with Battle.net
			{:else}
				<span class="hidden xl:inline">Sign in with Battle.net</span>
				<span class="xl:hidden">Sign in</span>
			{/if}
		{/if}
	</Button>
{/if}
