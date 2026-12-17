<script lang="ts">
	// Stands in for svelte-chartjs's <Chart> in the preview chart tests and
	// writes the data it was given out as JSON, so each dataset's points and
	// line width can be checked.
	let { data }: { data?: unknown; [key: string]: unknown } = $props();
</script>

<canvas data-testid="chart" data-chart={JSON.stringify(data ?? null)}></canvas>
