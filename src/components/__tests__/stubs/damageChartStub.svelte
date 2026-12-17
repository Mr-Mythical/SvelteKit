<script lang="ts">
	// Stands in for the chart.js damage chart in page tests: it shows the
	// props a test needs to check and nothing else.
	interface Props {
		averageDamageLine?: unknown[];
		difficulty?: string | number;
		encounterId?: number;
		[key: string]: unknown;
	}

	let { averageDamageLine = [], difficulty, encounterId }: Props = $props();
</script>

<div
	data-testid="damage-chart"
	data-average-points={averageDamageLine.length}
	data-difficulty={difficulty ?? 'none'}
	data-encounter={encounterId}
></div>
