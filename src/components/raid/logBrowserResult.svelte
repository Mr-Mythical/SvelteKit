<script lang="ts">
	import type { BrowsedLog } from '$lib/types/apiTypes';
	import { Button } from '$lib/components/ui/button';
	import {
		Card,
		CardContent,
		CardDescription,
		CardHeader,
		CardTitle
	} from '$lib/components/ui/card';
	import {
		Table,
		TableBody,
		TableCell,
		TableHead,
		TableHeader,
		TableRow
	} from '$lib/components/ui/table';
	import { Badge } from '$lib/components/ui/badge';
	import { plural } from '$lib/ui/plural';

	interface Props {
		logs?: BrowsedLog[];
		loading?: boolean;
		totalLogs?: number;
		currentPage?: number;
		itemsPerPage?: number;
		title?: string;
		description?: string;
		cardClass?: string;
		titleClass?: string;
		bare?: boolean;
		/** False until a search has run, so the empty message is not shown before one. */
		searched?: boolean;
		/** Set when the last search failed, so it is not reported as "no logs found". */
		error?: string;
		/**
		 * What an answered search with no logs says. The default suits the
		 * search form above it; a list with no filters of its own (the log
		 * page's similar comps) has nothing to broaden and says so plainly.
		 */
		emptyText?: string;
		onpageChange?: (detail: { page: number }) => void;
		onanalyzeLog?: (log: BrowsedLog) => void;
	}

	let {
		logs = [],
		loading = false,
		totalLogs = 0,
		currentPage = 1,
		itemsPerPage = 10,
		title,
		description,
		cardClass = 'mt-6',
		titleClass = '',
		bare = false,
		searched = true,
		error = '',
		emptyText = 'No logs found matching your criteria. Try broadening your search.',
		onpageChange,
		onanalyzeLog
	}: Props = $props();

	// The count only means something once a search has answered: before the
	// first search, while one runs or after one fails it would read as
	// "found nothing" and contradict the prompt or error underneath.
	let heading = $derived(
		title ?? (searched && !loading && !error ? `Found logs (${totalLogs})` : 'Search results')
	);
	let totalPages = $derived(Math.ceil(totalLogs / itemsPerPage));
	let countLabel = $derived(`${plural(totalLogs, 'log')} in total`);

	function formatDuration(seconds: number): string {
		const minutes = Math.floor(seconds / 60);
		const remainingSeconds = seconds % 60;
		return `${minutes}m ${remainingSeconds}s`;
	}

	function handlePageChange(newPage: number) {
		if (newPage > 0 && newPage <= totalPages) {
			onpageChange?.({ page: newPage });
		}
	}

	function analyzeLog(log: BrowsedLog) {
		onanalyzeLog?.(log);
	}
</script>

{#snippet ResultsContent()}
	{#if loading}
		<p class="py-4 text-center" role="status">Loading results…</p>
	{:else if error}
		<p class="text-destructive py-4 text-center" role="alert">{error}</p>
	{:else if logs.length > 0}
		<Table>
			<TableHeader>
				<TableRow>
					<TableHead>Boss</TableHead>
					<TableHead>Duration</TableHead>
					<TableHead>Healer comp</TableHead>
					<TableHead class="text-right">Actions</TableHead>
				</TableRow>
			</TableHeader>
			<TableBody>
				{#each logs as log (log.log_code + log.fight_id)}
					{@const pull = `${log.boss_name} pull (${formatDuration(log.duration_seconds)})`}
					<TableRow>
						<TableCell>{log.boss_name}</TableCell>
						<TableCell>{formatDuration(log.duration_seconds)}</TableCell>
						<TableCell class="space-x-1">
							{#each log.healer_composition as spec, index (spec + index)}
								<Badge variant="outline">{spec.replace('-', ' ')}</Badge>
							{/each}
						</TableCell>
						<TableCell class="space-x-2 text-right">
							<Button
								variant="outline"
								size="sm"
								aria-label={`Analyse ${pull} here`}
								onclick={() => analyzeLog(log)}
							>
								Analyse
							</Button>
							{#if log.log_url}
								<Button
									href={log.log_url}
									target="_blank"
									rel="noopener noreferrer"
									variant="link"
									size="sm"
									aria-label={`Open ${pull} on Warcraft Logs (opens in a new tab)`}
								>
									Warcraft Logs
								</Button>
							{/if}
						</TableCell>
					</TableRow>
				{/each}
			</TableBody>
		</Table>
		{#if totalLogs > itemsPerPage}
			<div class="mt-6 flex items-center justify-center space-x-2">
				<Button onclick={() => handlePageChange(currentPage - 1)} disabled={currentPage === 1}>
					Previous
				</Button>
				<span>Page {currentPage} of {totalPages}</span>
				<Button
					onclick={() => handlePageChange(currentPage + 1)}
					disabled={currentPage * itemsPerPage >= totalLogs}
				>
					Next
				</Button>
			</div>
		{/if}
	{:else if searched}
		<p class="text-muted-foreground py-4 text-center">{emptyText}</p>
	{:else}
		<p class="text-muted-foreground py-4 text-center">
			Pick a boss, a pull length or healers above, then search.
		</p>
	{/if}
{/snippet}

{#if bare}
	<div class="flex flex-col gap-1 sm:flex-row sm:items-end sm:justify-between">
		<div>
			<h3 class={titleClass || 'text-xl font-semibold'}>{heading}</h3>
			{#if description}
				<p class="text-muted-foreground text-sm">{description}</p>
			{/if}
		</div>
		{#if !loading && !error}
			<p class="text-muted-foreground text-sm">{countLabel}</p>
		{/if}
	</div>
	<div class="mt-4">
		{@render ResultsContent()}
	</div>
{:else}
	<Card class={cardClass}>
		<CardHeader>
			<CardTitle class={titleClass}>{heading}</CardTitle>
			{#if description}
				<CardDescription>{description}</CardDescription>
			{/if}
		</CardHeader>
		<CardContent>
			{@render ResultsContent()}
		</CardContent>
	</Card>
{/if}
