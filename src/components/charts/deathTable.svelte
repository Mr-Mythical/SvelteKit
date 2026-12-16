<script lang="ts">
	import type { DeathEvent } from '$lib/types/apiTypes';
	import { classColorVar } from '$lib/ui/classColors';
	import { plural } from '$lib/ui/plural';
	import {
		Table,
		TableBody,
		TableCell,
		TableHead,
		TableHeader,
		TableRow
	} from '$lib/components/ui/table';

	interface Props {
		deathEvents: DeathEvent[];
		/** Timestamp the pull started at; times in the table count from here. */
		pullStart?: number;
		class?: string;
	}

	let { deathEvents, pullStart, class: className = '' }: Props = $props();

	let rows = $derived([...deathEvents].sort((left, right) => left.timestamp - right.timestamp));

	function formatRelativeTimestamp(timestamp: number) {
		if (pullStart === undefined) return '0:00';
		const totalSeconds = Math.max(0, Math.round((timestamp - pullStart) / 1000));
		const minutes = Math.floor(totalSeconds / 60);
		const seconds = totalSeconds % 60;
		return `${minutes}:${seconds.toString().padStart(2, '0')}`;
	}
</script>

<section class="border-border bg-card/80 rounded-xl border p-4 md:p-6 {className}">
	<div class="flex flex-col gap-1 sm:flex-row sm:items-end sm:justify-between">
		<div>
			<h3 class="text-xl font-semibold">Deaths in this pull</h3>
			<p class="text-muted-foreground text-sm">
				Each row shows when the death happened and which player died.
			</p>
		</div>
		<p class="text-muted-foreground text-sm">{plural(rows.length, 'death')} in total</p>
	</div>

	{#if rows.length > 0}
		<div class="mt-4 overflow-x-auto">
			<Table>
				<TableHeader>
					<TableRow>
						<TableHead>Time</TableHead>
						<TableHead>Player</TableHead>
					</TableRow>
				</TableHeader>
				<TableBody>
					{#each rows as event, index (`${event.timestamp}-${event.targetID}-${index}`)}
						<TableRow>
							<TableCell class="font-medium">{formatRelativeTimestamp(event.timestamp)}</TableCell>
							<TableCell style={`color: ${classColorVar(event.targetClass)};`}>
								{event.targetName}
							</TableCell>
						</TableRow>
					{/each}
				</TableBody>
			</Table>
		</div>
	{:else}
		<p class="text-muted-foreground mt-4 text-sm">No death events were reported for this pull.</p>
	{/if}
</section>
