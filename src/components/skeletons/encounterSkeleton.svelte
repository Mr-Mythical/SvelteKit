<script lang="ts">
	import { Card } from '$lib/components/ui/card';

	interface Props {
		/**
		 * Read to screen readers while the skeleton shows. Leave it out when the
		 * page already has its own loading status, so it is not announced twice.
		 */
		status?: string;
	}

	let { status }: Props = $props();
</script>

{#if status}
	<p class="sr-only" role="status">{status}</p>
{/if}
<!-- The bars are only a picture of the layout to come. -->
<div class="mb-6 space-y-8 motion-safe:animate-pulse" aria-hidden="true">
	<div class="mb-6 text-center">
		<div class="bg-muted mx-auto h-8 w-full max-w-96 rounded-lg"></div>
		<div class="bg-muted mx-auto mt-2 h-4 w-full max-w-48 rounded-lg"></div>
		<div class="mt-4 flex justify-center gap-4">
			<div class="bg-muted h-10 w-32 rounded-lg"></div>
			<div class="bg-muted h-10 w-32 rounded-lg"></div>
		</div>
	</div>

	<div class="space-y-8">
		<div class="bg-muted h-[400px] rounded-lg"></div>

		<div class="mt-8">
			<div class="bg-muted mx-auto mb-6 h-8 w-full max-w-96 rounded-lg"></div>
			<Card class="mt-6">
				<div class="space-y-4 p-6">
					<div class="bg-muted h-10 rounded-lg"></div>
					<div class="space-y-3">
						{#each { length: 5 }, i (i)}
							<div class="bg-muted h-16 rounded-lg"></div>
						{/each}
					</div>
				</div>
			</Card>
		</div>
	</div>
</div>
